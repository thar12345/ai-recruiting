begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create table app.client_connect_invitations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid,
  proposed_company_name text,
  proposed_training_use text,
  contact_email extensions.citext not null,
  contact_name text,
  token_hash text not null,
  status text not null default 'pending',
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '7 days',
  opened_at timestamptz,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_by_member_id uuid not null,
  correlation_id uuid not null,
  lock_version bigint not null default 0,
  constraint client_connect_invitations_pkey primary key (id),
  constraint client_connect_invitations_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint client_connect_invitations_member_fkey foreign key (created_by_member_id)
    references app.members (id) on delete restrict,
  constraint client_connect_invitations_token_key unique (token_hash),
  constraint client_connect_invitations_token_check check (token_hash ~ '^[a-f0-9]{64}$'),
  constraint client_connect_invitations_email_check check (
    contact_email::text = pg_catalog.lower(pg_catalog.btrim(contact_email::text))
    and contact_email::text ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and pg_catalog.char_length(contact_email::text) <= 254),
  constraint client_connect_invitations_name_check check (
    contact_name is null or (
      contact_name = pg_catalog.normalize(contact_name, 'NFKC')
      and contact_name = pg_catalog.btrim(contact_name)
      and pg_catalog.char_length(contact_name) between 1 and 200
      and contact_name !~ '[[:cntrl:]]'
      and contact_name !~ '[[:space:]]{2,}')),
  constraint client_connect_invitations_proposed_name_check check (
    proposed_company_name is null or (
      proposed_company_name = pg_catalog.normalize(proposed_company_name, 'NFKC')
      and proposed_company_name = pg_catalog.btrim(proposed_company_name)
      and pg_catalog.char_length(proposed_company_name) between 1 and 200
      and proposed_company_name !~ '[[:cntrl:]]'
      and proposed_company_name !~ '[[:space:]]{2,}')),
  constraint client_connect_invitations_training_use_check check (
    proposed_training_use is null or proposed_training_use in ('allowed', 'denied')),
  constraint client_connect_invitations_company_choice check (
    ((company_id is not null) <> (proposed_company_name is not null))
    and ((proposed_company_name is not null) = (proposed_training_use is not null))),
  constraint client_connect_invitations_status_check check (
    status in ('pending', 'opened', 'accepted', 'needs_review', 'revoked', 'expired')),
  constraint client_connect_invitations_expiry_check check (
    expires_at = created_at + interval '7 days'),
  constraint client_connect_invitations_revoked check (
    (status = 'revoked') = (revoked_at is not null)),
  constraint client_connect_invitations_opened check (
    status not in ('opened', 'accepted', 'needs_review') or opened_at is not null),
  constraint client_connect_invitations_accepted check (
    (status in ('accepted', 'needs_review')) = (accepted_at is not null)),
  constraint client_connect_invitations_lock_version_check check (lock_version >= 0)
);

-- One live invite per contact and company key. A proposed company is keyed by
-- the same identity private.create_company compares, so a re-typed name
-- supersedes instead of stacking.
create unique index client_connect_invitations_live_key
  on app.client_connect_invitations (
    contact_email,
    (coalesce(company_id::text, 'new:' || private.inline_company_name_identity(proposed_company_name))))
  where status in ('pending', 'opened');
create index client_connect_invitations_company_idx
  on app.client_connect_invitations (company_id, created_at desc);
create index client_connect_invitations_member_idx
  on app.client_connect_invitations (created_by_member_id);

comment on table app.client_connect_invitations is
  'Seven-day private link a Member sends one client contact so they can connect Provena to Claude. Names an existing Company or a proposed new one. Holds the contact email and name (personal data). Only the SHA-256 of the bearer token is stored. Written only by the three private.*_client_connect_invitation doors.';
comment on column app.client_connect_invitations.company_id is
  'The existing Company the client connects for. Null when a new company is proposed; exactly one of company_id and proposed_company_name is set.';
comment on column app.client_connect_invitations.proposed_company_name is
  'Name of a company that does not exist yet. The Company is created only at consent, so an unused invite creates nothing.';
comment on column app.client_connect_invitations.proposed_training_use is
  'The data-use choice for a proposed company, allowed or denied, with no default so a missing value is never consent. Same vocabulary as private.create_company.';
comment on column app.client_connect_invitations.contact_email is
  'The client contact the link was made for. Personal data. Never written to audit events, outbox events, idempotency records or logs.';
comment on column app.client_connect_invitations.token_hash is
  'SHA-256 hex of the 32-byte base64url bearer token. The raw token exists only in the link and the visitor''s cookie.';
comment on column app.client_connect_invitations.status is
  'pending until first opened, then opened. accepted and needs_review are written by the consent step, not here. revoked and expired are written when a door touches the row.';
comment on column app.client_connect_invitations.lock_version is
  'Incremented by every state change so the consent step can compare and set.';

do $tables$
declare t text;
begin
  foreach t in array array['client_connect_invitations'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.create_client_connect_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_proposed_company_name text, p_proposed_training_use text, p_contact_email text,
  p_contact_name text, p_token_hash text, p_idempotency_key uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  space_pattern constant text :=
    U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+';
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(p_contact_email));
  normalized_name text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_contact_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_company text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_proposed_company_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  company_key text;
  idem app.idempotency_records%rowtype;
  command_hash text;
  created_id uuid := pg_catalog.gen_random_uuid();
  receipt jsonb;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;

  if p_idempotency_key is null or p_correlation_id is null
    or normalized_email is null or pg_catalog.char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or (normalized_name is not null and (pg_catalog.char_length(normalized_name) > 200
      or normalized_name ~ '[[:cntrl:]]'))
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or ((p_company_id is not null) = (normalized_company is not null))
    or (normalized_company is null and p_proposed_company_name is not null)
    or (p_company_id is not null and p_proposed_training_use is not null)
    or (normalized_company is not null and (pg_catalog.char_length(normalized_company) > 200
      or normalized_company ~ '[[:cntrl:]]'
      or p_proposed_training_use is null
      or p_proposed_training_use not in ('allowed', 'denied'))) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  if p_company_id is not null then
    perform 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
    for update;
    if not found then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    company_key := p_company_id::text;
  else
    if exists (select 1 from app.companies as company_row
      where private.inline_company_name_identity(company_row.name)
        = private.inline_company_name_identity(normalized_company)
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null) then
      return pg_catalog.jsonb_build_object('outcome', 'company_exists');
    end if;
    company_key := 'new:' || private.inline_company_name_identity(normalized_company);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'client-connect:' || normalized_email || ':' || company_key, 0));

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('command', 'create_client_connect_invitation',
      'actorMemberId', p_actor_member_id, 'companyId', p_company_id,
      'proposedCompanyName', normalized_company, 'proposedTrainingUse', p_proposed_training_use,
      'contactEmail', normalized_email, 'contactName', normalized_name,
      'tokenHash', p_token_hash)::text, 'UTF8'), 'sha256'), 'hex');
  select record_row.* into idem from app.idempotency_records as record_row
  where record_row.scope = 'client-connect-invitation:' || p_actor_member_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idem.id is not null then
    if idem.request_hash is distinct from command_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return idem.response_json;
  end if;

  update app.client_connect_invitations as live
  set status = case when live.expires_at > now_value then 'revoked' else 'expired' end,
    revoked_at = case when live.expires_at > now_value then now_value else null end,
    lock_version = live.lock_version + 1
  where live.contact_email::text = normalized_email
    and live.status in ('pending', 'opened')
    and coalesce(live.company_id::text,
      'new:' || private.inline_company_name_identity(live.proposed_company_name)) = company_key;

  insert into app.client_connect_invitations (
    id, company_id, proposed_company_name, proposed_training_use, contact_email,
    contact_name, token_hash, created_at, expires_at, created_by_member_id, correlation_id)
  values (created_id, p_company_id, normalized_company, p_proposed_training_use,
    normalized_email::extensions.citext, normalized_name, p_token_hash, now_value,
    now_value + interval '7 days', p_actor_member_id, p_correlation_id);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('client_connect.invitation_created', 'client_connect_invitation', created_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    case when p_company_id is not null
      then pg_catalog.jsonb_build_object('companyId', p_company_id)
      else pg_catalog.jsonb_build_object('proposedCompany', true) end,
    now_value);

  receipt := pg_catalog.jsonb_build_object('outcome', 'accepted', 'invitationId', created_id,
    'expiresAt', now_value + interval '7 days', 'lockVersion', 0);
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at)
  values ('client-connect-invitation:' || p_actor_member_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'client_connect_invitation', created_id, receipt,
    now_value, now_value, now_value + interval '24 hours');
  return receipt;
end
$function$;
comment on function private.create_client_connect_invitation(uuid, uuid, uuid, text, text, text, text, text, uuid, uuid) is
  'Active-Member door. Creates a seven-day client connect link for an active Company or a proposed new company with an explicit data-use choice, and supersedes the same contact''s earlier live link for the same company key. Never reads connections, so another contact or an existing connection never blocks it. Outcomes: accepted, actor_forbidden, invalid_request, not_found, company_exists, idempotency_conflict. Web only.';

create function private.revoke_client_connect_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_invitation_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  invite app.client_connect_invitations%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_invitation_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select invite_row.* into invite from app.client_connect_invitations as invite_row
  where invite_row.id = p_invitation_id for update;
  if invite.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if invite.status not in ('pending', 'opened') then
    return pg_catalog.jsonb_build_object('outcome', 'already_closed');
  end if;
  if invite.expires_at <= now_value then
    update app.client_connect_invitations
    set status = 'expired', lock_version = lock_version + 1
    where id = invite.id;
    return pg_catalog.jsonb_build_object('outcome', 'already_closed');
  end if;
  update app.client_connect_invitations
  set status = 'revoked', revoked_at = now_value, lock_version = lock_version + 1
  where id = invite.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('client_connect.invitation_revoked', 'client_connect_invitation', invite.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('previousStatus', invite.status), now_value);
  return pg_catalog.jsonb_build_object('outcome', 'accepted',
    'invitationId', invite.id, 'lockVersion', invite.lock_version + 1);
end
$function$;
comment on function private.revoke_client_connect_invitation(uuid, uuid, uuid, uuid) is
  'Active-Member door. Revokes a pending or opened client connect link. Monotonic: it takes no expected lock version, and a link already closed returns already_closed. A link past its expiry is recorded as expired. Outcomes: accepted, actor_forbidden, invalid_request, not_found, already_closed. Web only.';

create function private.open_client_connect_invitation(p_token_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  invite app.client_connect_invitations%rowtype;
  company_name text;
  inviter_name text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select invite_row.* into invite from app.client_connect_invitations as invite_row
  where invite_row.token_hash = p_token_hash for update;
  if invite.id is null or invite.status not in ('pending', 'opened')
    or invite.expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if invite.company_id is not null then
    select company_row.name into company_name from app.companies as company_row
    where company_row.id = invite.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null;
    if company_name is null then
      return pg_catalog.jsonb_build_object('outcome', 'unavailable');
    end if;
  else
    company_name := invite.proposed_company_name;
  end if;
  select coalesce(nullif(pg_catalog.btrim(member_row.display_name), ''), member_row.email::text)
  into inviter_name from app.members as member_row
  where member_row.id = invite.created_by_member_id;

  if invite.opened_at is null then
    update app.client_connect_invitations
    set opened_at = now_value, status = 'opened', lock_version = lock_version + 1
    where id = invite.id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
    values ('client_connect.invitation_opened', 'client_connect_invitation', invite.id,
      'system'::app.actor_kind, invite.correlation_id,
      pg_catalog.jsonb_build_object('firstOpen', true), now_value);
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitationId', invite.id,
    'invitedByName', inviter_name, 'companyName', company_name,
    'contactName', invite.contact_name, 'expiresAt', invite.expires_at);
end
$function$;
comment on function private.open_client_connect_invitation(text) is
  'Public bearer door. The token hash binds exactly one invitation. Unknown, malformed, expired, revoked and inactive-Company links are indistinguishable and write nothing. The first open of a live link records opened_at and a system audit row; later opens change nothing. Never returns the token hash, contact email or Company id. Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.create_client_connect_invitation(uuid,uuid,uuid,text,text,text,text,text,uuid,uuid)',
    'private.revoke_client_connect_invitation(uuid,uuid,uuid,uuid)',
    'private.open_client_connect_invitation(text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.create_client_connect_invitation(uuid, uuid, uuid, text, text, text, text, text, uuid, uuid),
  private.revoke_client_connect_invitation(uuid, uuid, uuid, uuid),
  private.open_client_connect_invitation(text)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.inline_company_name_identity(text)') is null then
    raise exception 'client connect invitation prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133837', '20261130074140', null);

reset search_path;
reset role;

commit;
