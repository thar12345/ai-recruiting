begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.client_connect_invitations
  add column review_reason text,
  add column review_company_id uuid,
  add column confirmed_company_name text;

alter table app.client_connect_invitations
  add constraint client_connect_invitations_review_reason_check check (
    review_reason is null or review_reason in ('company_name_collision', 'inviter_inactive')),
  add constraint client_connect_invitations_review_company_fkey foreign key (review_company_id)
    references app.companies (id) on delete restrict,
  add constraint client_connect_invitations_confirmed_name_check check (
    confirmed_company_name is null or (
      confirmed_company_name = pg_catalog.normalize(confirmed_company_name, 'NFKC')
      and confirmed_company_name = pg_catalog.btrim(confirmed_company_name)
      and pg_catalog.char_length(confirmed_company_name) between 1 and 200
      and confirmed_company_name !~ '[[:cntrl:]]'
      and confirmed_company_name !~ '[[:space:]]{2,}')),
  add constraint client_connect_invitations_review check (
    (status = 'needs_review') = (review_reason is not null)),
  add constraint client_connect_invitations_review_company check (
    review_company_id is null or review_reason = 'company_name_collision'),
  add constraint client_connect_invitations_confirmed_name check (
    (confirmed_company_name is not null) = (review_reason is not distinct from 'company_name_collision'));

create index client_connect_invitations_review_company_idx
  on app.client_connect_invitations (review_company_id) where review_company_id is not null;

comment on column app.client_connect_invitations.status is
  'pending until first opened, then opened. accepted when the client allowed the connection, needs_review when consent could not attach it (see review_reason). revoked and expired are written when a door touches the row.';
comment on column app.client_connect_invitations.lock_version is
  'Incremented by every state change so a stale reader can compare and set.';
comment on column app.client_connect_invitations.review_reason is
  'Why consent stopped for a Member to resolve: company_name_collision when the confirmed new-company name matches another Company, inviter_inactive when the inviting Member is no longer active. Set exactly when status is needs_review.';
comment on column app.client_connect_invitations.review_company_id is
  'The existing Company a confirmed new-company name matched. Set only for company_name_collision, so a Member can attach the client to that Company after checking who they are.';
comment on column app.client_connect_invitations.confirmed_company_name is
  'The company name the client confirmed on the consent page, kept only for company_name_collision so a Member can see what was typed. Same shape as proposed_company_name.';

create table app.client_connections (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  invitation_id uuid not null,
  oauth_client_id uuid not null,
  contact_email extensions.citext not null,
  contact_name text not null,
  contact_title text not null,
  assistant text not null,
  status text not null default 'active',
  connected_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_seen_at timestamptz,
  ended_at timestamptz,
  end_reason text,
  company_domain_mismatch boolean not null,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint client_connections_pkey primary key (id),
  constraint client_connections_id_company_key unique (id, company_id),
  constraint client_connections_invitation_key unique (invitation_id),
  constraint client_connections_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint client_connections_invitation_fkey foreign key (invitation_id)
    references app.client_connect_invitations (id) on delete restrict,
  constraint client_connections_oauth_client_fkey foreign key (oauth_client_id)
    references app.mcp_oauth_clients (id) on delete restrict,
  constraint client_connections_email_check check (
    contact_email::text = pg_catalog.lower(pg_catalog.btrim(contact_email::text))
    and contact_email::text ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and pg_catalog.char_length(contact_email::text) <= 254),
  constraint client_connections_name_check check (
    contact_name = pg_catalog.normalize(contact_name, 'NFKC')
    and contact_name = pg_catalog.btrim(contact_name)
    and pg_catalog.char_length(contact_name) between 1 and 200
    and contact_name !~ '[[:cntrl:]]'
    and contact_name !~ '[[:space:]]{2,}'),
  constraint client_connections_title_check check (
    contact_title = pg_catalog.normalize(contact_title, 'NFKC')
    and contact_title = pg_catalog.btrim(contact_title)
    and pg_catalog.char_length(contact_title) between 1 and 200
    and contact_title !~ '[[:cntrl:]]'
    and contact_title !~ '[[:space:]]{2,}'),
  constraint client_connections_assistant_check check (assistant in ('claude', 'chatgpt', 'other')),
  constraint client_connections_status_check check (status in ('active', 'inactive')),
  constraint client_connections_end_reason_check check (
    end_reason is null or end_reason in (
      'member_disconnect', 'client_revocation', 'authorization_code_reuse',
      'refresh_token_reuse', 'refresh_token_expired')),
  constraint client_connections_ended check ((status = 'inactive') = (ended_at is not null)),
  constraint client_connections_end_reason_pair check ((ended_at is null) = (end_reason is null)),
  constraint client_connections_lock_version_check check (lock_version >= 0)
);

create index client_connections_company_idx
  on app.client_connections (company_id, connected_at desc);
create index client_connections_oauth_client_idx
  on app.client_connections (oauth_client_id);

comment on table app.client_connections is
  'One client contact''s consent to let their assistant send context to one Company. Several may exist per Company. Holds the contact email, name and title (personal data). Created only by private.accept_client_connection.';
comment on column app.client_connections.invitation_id is
  'The invitation the client consented through. Unique, so one link yields at most one connection.';
comment on column app.client_connections.oauth_client_id is
  'The assistant client that was authorized. Many connections may share one client.';
comment on column app.client_connections.contact_email is
  'Copied from the invitation: the person the Member invited. Personal data. Never written to audit events, outbox events, idempotency records or logs.';
comment on column app.client_connections.contact_name is
  'The name the client typed on the consent page. Personal data.';
comment on column app.client_connections.contact_title is
  'The job title the client typed on the consent page. Personal data.';
comment on column app.client_connections.assistant is
  'claude, chatgpt or other, derived from the host of the metadata document client id, or from the redirect host for a registered client. A label for Members, never an authority.';
comment on column app.client_connections.company_domain_mismatch is
  'True when the Company has a primary domain and the contact''s email domain is neither that domain nor a subdomain of it. The connection is allowed; Members see a warning.';
comment on column app.client_connections.end_reason is
  'Why the connection ended. Set together with ended_at: member_disconnect, client_revocation, authorization_code_reuse, refresh_token_reuse or refresh_token_expired.';
comment on column app.client_connections.lock_version is
  'Incremented by every state change so a later narrowing or disconnect can compare and set.';

create table app.client_connection_source_grants (
  connection_id uuid not null,
  source_group text not null,
  granted boolean not null,
  changed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  changed_by_kind text not null,
  changed_by_member_id uuid,
  constraint client_connection_source_grants_pkey primary key (connection_id, source_group),
  constraint client_connection_source_grants_connection_fkey foreign key (connection_id)
    references app.client_connections (id) on delete restrict,
  constraint client_connection_source_grants_member_fkey foreign key (changed_by_member_id)
    references app.members (id) on delete restrict,
  constraint client_connection_source_grants_group_check check (
    source_group in ('slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents')),
  constraint client_connection_source_grants_kind_check check (changed_by_kind in ('client', 'member')),
  constraint client_connection_source_grants_member_pair check (
    (changed_by_kind = 'member') = (changed_by_member_id is not null))
);

create index client_connection_source_grants_member_idx
  on app.client_connection_source_grants (changed_by_member_id) where changed_by_member_id is not null;

comment on table app.client_connection_source_grants is
  'The second authorization: which kinds of source a client allowed Provena to ask for. Six rows per connection, one per source group, each granted or not, so a later narrowing is an update and a widening is refused. Holds no personal data.';
comment on column app.client_connection_source_grants.source_group is
  'slack, google_drive, gmail, notion, meeting_notes or other_documents. The set is closed here and in the domain package.';
comment on column app.client_connection_source_grants.changed_by_kind is
  'client for the consent page choice, member when a Member narrowed it later.';
comment on column app.client_connection_source_grants.changed_by_member_id is
  'The Member who narrowed the grant. Null when the client made the choice.';

alter table app.mcp_oauth_grants
  add constraint mcp_oauth_grants_connection_fkey foreign key (connection_id, company_id)
    references app.client_connections (id, company_id) on delete restrict;

comment on column app.mcp_oauth_grants.connection_id is
  'The client connection this grant acts through. Together with company_id it references client_connections (id, company_id), so a grant can never pair a Company with another Company''s connection.';

do $tables$
declare t text;
begin
  foreach t in array array['client_connections', 'client_connection_source_grants'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.client_connection_resumable(p_connection_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from app.client_connections as connection_row
      where connection_row.id = p_connection_id and connection_row.status = 'active')
    and not exists (select 1 from app.mcp_oauth_tokens as token_row
      join app.mcp_oauth_grants as grant_row on grant_row.id = token_row.grant_id
      where grant_row.connection_id = p_connection_id)
$function$;
comment on function private.client_connection_resumable(uuid) is
  'Internal helper, no runtime grant. True while a connection is active and none of its grants has ever had a token pair issued, which is when the client may allow again from a new sign-in handle because the first code was never redeemed.';

create function private.load_client_connect_consent(p_handle_hash text, p_invite_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  request_row app.mcp_oauth_authorization_requests%rowtype;
  client_row app.mcp_oauth_clients%rowtype;
  invite app.client_connect_invitations%rowtype;
  connection_row app.client_connections%rowtype;
  company_name text;
  inviter_name text;
begin
  if p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select request_candidate.* into request_row
  from app.mcp_oauth_authorization_requests as request_candidate
  where request_candidate.handle_hash = p_handle_hash;
  if request_row.id is null or request_row.consumed_at is not null
    or request_row.expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.id = request_row.oauth_client_id;
  if client_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  if p_invite_token_hash is null or p_invite_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;
  select invite_row.* into invite from app.client_connect_invitations as invite_row
  where invite_row.token_hash = p_invite_token_hash;
  if invite.id is null or invite.expires_at <= pg_catalog.statement_timestamp()
    or invite.status not in ('pending', 'opened', 'accepted') then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;
  if invite.status = 'accepted' then
    select connection_candidate.* into connection_row
    from app.client_connections as connection_candidate
    where connection_candidate.invitation_id = invite.id;
    if connection_row.id is null
      or connection_row.oauth_client_id <> request_row.oauth_client_id
      or not private.client_connection_resumable(connection_row.id) then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    select company_row.name into company_name from app.companies as company_row
    where company_row.id = connection_row.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null;
    if company_name is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
  elsif invite.company_id is not null then
    select company_row.name into company_name from app.companies as company_row
    where company_row.id = invite.company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null;
    if company_name is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
  else
    company_name := invite.proposed_company_name;
  end if;
  select coalesce(nullif(pg_catalog.btrim(member_row.display_name), ''), member_row.email::text)
  into inviter_name from app.members as member_row
  where member_row.id = invite.created_by_member_id;

  return pg_catalog.jsonb_build_object('outcome', 'ready',
    'clientKind', client_row.kind,
    'cimdClientId', case when client_row.kind = 'cimd' then client_row.client_id else null end,
    'redirectUri', request_row.redirect_uri,
    'handleExpiresAt', request_row.expires_at,
    'contactEmail', invite.contact_email::text,
    'contactName', coalesce(connection_row.contact_name, invite.contact_name),
    'companyMode', case when invite.company_id is not null or connection_row.id is not null
      then 'existing' else 'new' end,
    'companyName', company_name,
    'inviterName', inviter_name);
end
$function$;
comment on function private.load_client_connect_consent(text, text) is
  'Public bearer door for the consent page. Two capabilities bind one read: the sign-in handle hash and the hash of the invite link token the browser carries. A bad, unknown, consumed or expired handle is unavailable. A live handle with a missing, unknown, closed, expired or inactive-Company invite is invite_required. An accepted invite counts as live only while its connection is active, belongs to the same client as the handle and has never had a token pair issued, so a client whose first code was never redeemed can allow again; the page then shows the existing Company. Otherwise returns what the page shows: the client kind, the metadata document id for such a client, the redirect URI, the handle expiry, the invite''s contact email and name, the Company mode and name, and the inviter. Never returns the client''s self-reported name, the state, a hash or an id. Writes nothing. Web only.';

create function private.accept_client_connection(
  p_handle_hash text, p_invite_token_hash text, p_contact_name text, p_contact_title text,
  p_company_name text, p_company_domain text, p_source_groups text[], p_code_hash text,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  space_pattern constant text :=
    U&'[ \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF]+';
  all_source_groups constant text[] :=
    array['slack', 'google_drive', 'gmail', 'notion', 'meeting_notes', 'other_documents'];
  request_row app.mcp_oauth_authorization_requests%rowtype;
  client_row app.mcp_oauth_clients%rowtype;
  invite app.client_connect_invitations%rowtype;
  inviter app.members%rowtype;
  connection_row app.client_connections%rowtype;
  company_row app.companies%rowtype;
  matched app.companies%rowtype;
  created record;
  issued jsonb;
  normalized_name text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_contact_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_title text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_contact_title, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_company text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(p_company_name, 'NFKC'), space_pattern, ' ', 'g')), '');
  normalized_domain text := nullif(pg_catalog.lower(pg_catalog.btrim(
    pg_catalog.normalize(p_company_domain, 'NFKC'))), '');
  resuming boolean := false;
  stop_reason text;
  stop_company_id uuid;
  target_company_id uuid;
  new_connection_id uuid := pg_catalog.gen_random_uuid();
  company_created boolean := false;
  outbox_event uuid;
  email_domain text;
  company_domain text;
  client_host text;
  assistant_label text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if p_invite_token_hash is null or p_invite_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;

  select request_candidate.* into request_row
  from app.mcp_oauth_authorization_requests as request_candidate
  where request_candidate.handle_hash = p_handle_hash for update;
  if request_row.id is null or request_row.consumed_at is not null
    or request_row.expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;

  select invite_row.* into invite from app.client_connect_invitations as invite_row
  where invite_row.token_hash = p_invite_token_hash for update;
  if invite.id is null or invite.expires_at <= pg_catalog.statement_timestamp()
    or invite.status not in ('pending', 'opened', 'accepted') then
    return pg_catalog.jsonb_build_object('outcome', 'invite_required');
  end if;
  if invite.status = 'accepted' then
    select connection_candidate.* into connection_row
    from app.client_connections as connection_candidate
    where connection_candidate.invitation_id = invite.id for update;
    if connection_row.id is null
      or connection_row.oauth_client_id <> request_row.oauth_client_id
      or not private.client_connection_resumable(connection_row.id) then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    resuming := true;
  end if;

  if normalized_name is null or pg_catalog.char_length(normalized_name) > 200
    or normalized_name ~ '[[:cntrl:]]' or normalized_name ~ '[[:space:]]{2,}'
    or normalized_title is null or pg_catalog.char_length(normalized_title) > 200
    or normalized_title ~ '[[:cntrl:]]' or normalized_title ~ '[[:space:]]{2,}'
    or p_source_groups is null
    or pg_catalog.cardinality(p_source_groups) not between 1 and 6
    or exists (select 1 from pg_catalog.unnest(p_source_groups) as chosen(source_group)
      where chosen.source_group is null or chosen.source_group <> all (all_source_groups))
    or (select pg_catalog.count(distinct chosen.source_group)
      from pg_catalog.unnest(p_source_groups) as chosen(source_group))
      <> pg_catalog.cardinality(p_source_groups)
    or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
    or p_correlation_id is null
    or ((resuming or invite.company_id is not null)
      and (p_company_name is not null or p_company_domain is not null))
    or (not resuming and invite.company_id is null and (normalized_company is null
      or pg_catalog.char_length(normalized_company) > 200
      or normalized_company ~ '[[:cntrl:]]' or normalized_company ~ '[[:space:]]{2,}'
      or (normalized_domain is not null and (
        pg_catalog.char_length(normalized_domain) > 253
        or normalized_domain ~ '^[0-9]+([.][0-9]+){3}$'
        or normalized_domain !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$')))) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  if resuming then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = connection_row.company_id
      and company_candidate.status = 'active'::app.company_status
      and company_candidate.archived_at is null
    for share;
    if company_row.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    target_company_id := company_row.id;
  else
    select member_row.* into inviter from app.members as member_row
    where member_row.id = invite.created_by_member_id for share;
  end if;
  if resuming then
    null;
  elsif inviter.id is null or inviter.status <> 'active'::app.member_status then
    stop_reason := 'inviter_inactive';
  elsif invite.company_id is not null then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = invite.company_id
      and company_candidate.status = 'active'::app.company_status
      and company_candidate.archived_at is null
    for share;
    if company_row.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'invite_required');
    end if;
    target_company_id := company_row.id;
  else
    select creation.outcome, creation.company_id, creation.outbox_event_id into created
    from private.create_company(inviter.id, inviter.auth_user_id, normalized_company,
      normalized_domain, invite.proposed_training_use, invite.id, p_correlation_id) as creation;
    if created.outcome = 'created' then
      target_company_id := created.company_id;
      company_created := true;
      outbox_event := created.outbox_event_id;
    elsif created.outcome in ('company_already_exists', 'company_inactive') then
      stop_reason := 'company_name_collision';
      select matched_candidate.* into matched from app.companies as matched_candidate
      where private.inline_company_name_identity(matched_candidate.name)
        = private.inline_company_name_identity(normalized_company)
      order by (matched_candidate.status = 'active'::app.company_status
        and matched_candidate.archived_at is null) desc,
        matched_candidate.created_at, matched_candidate.id
      limit 1 for share;
      stop_company_id := matched.id;
    else
      raise exception 'client connect company creation failed' using errcode = 'P0001';
    end if;
  end if;

  if stop_reason is not null then
    update app.mcp_oauth_authorization_requests set consumed_at = now_value
    where id = request_row.id;
    update app.client_connect_invitations
    set status = 'needs_review', accepted_at = now_value, opened_at = coalesce(opened_at, now_value),
      review_reason = stop_reason, review_company_id = stop_company_id,
      confirmed_company_name = case when stop_reason = 'company_name_collision'
        then normalized_company else null end,
      lock_version = lock_version + 1
    where id = invite.id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
    values ('client_connect.invitation_needs_review', 'client_connect_invitation', invite.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object('invitationId', invite.id, 'reason', stop_reason,
        'matchedCompanyId', stop_company_id), now_value);
    return pg_catalog.jsonb_build_object('outcome', 'needs_review');
  end if;

  if resuming then
    update app.client_connections
    set contact_name = normalized_name, contact_title = normalized_title,
      lock_version = lock_version + 1
    where id = connection_row.id;
    update app.client_connection_source_grants as grant_row
    set granted = grant_row.source_group = any (p_source_groups),
      changed_at = case
        when grant_row.granted is distinct from (grant_row.source_group = any (p_source_groups))
          then now_value else grant_row.changed_at end
    where grant_row.connection_id = connection_row.id and grant_row.changed_by_kind = 'client';
    issued := private.issue_mcp_authorization_code(
      p_handle_hash, target_company_id, connection_row.id, p_code_hash);
    if issued->>'outcome' is distinct from 'issued' then
      raise exception 'client connect code issue failed' using errcode = 'P0001';
    end if;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
    values ('client_connect.connection_resumed', 'client_connection', connection_row.id,
      'system'::app.actor_kind, p_correlation_id,
      pg_catalog.jsonb_build_object('connectionId', connection_row.id, 'companyId', target_company_id,
        'invitationId', invite.id,
        'sourceGroups', pg_catalog.to_jsonb((
          select pg_catalog.array_agg(chosen.source_group order by chosen.source_group)
          from pg_catalog.unnest(p_source_groups) as chosen(source_group)))),
      now_value);
    return pg_catalog.jsonb_build_object('outcome', 'connected',
      'redirectUri', issued->>'redirectUri', 'state', issued->>'state',
      'outboxEventId', null);
  end if;

  if company_row.id is distinct from target_company_id then
    select company_candidate.* into company_row from app.companies as company_candidate
    where company_candidate.id = target_company_id;
  end if;
  select client_candidate.* into client_row from app.mcp_oauth_clients as client_candidate
  where client_candidate.id = request_row.oauth_client_id;
  client_host := pg_catalog.lower(coalesce(pg_catalog.substring(
    case when client_row.kind = 'cimd' then client_row.client_id else request_row.redirect_uri end,
    '^https?://([^/?#:]+)'), ''));
  assistant_label := case
    when client_host in ('claude.ai', 'claude.com') then 'claude'
    when client_host in ('chatgpt.com', 'chat.openai.com') then 'chatgpt'
    else 'other' end;
  email_domain := pg_catalog.lower(pg_catalog.split_part(invite.contact_email::text, '@', 2));
  company_domain := pg_catalog.lower(company_row.primary_domain::text);

  insert into app.client_connections (
    id, company_id, invitation_id, oauth_client_id, contact_email, contact_name, contact_title,
    assistant, status, connected_at, company_domain_mismatch, correlation_id, created_at)
  values (new_connection_id, target_company_id, invite.id, request_row.oauth_client_id,
    invite.contact_email, normalized_name, normalized_title, assistant_label, 'active', now_value,
    company_domain is not null and email_domain <> company_domain
      and pg_catalog.right(email_domain, pg_catalog.char_length(company_domain) + 1)
        <> '.' || company_domain,
    p_correlation_id, now_value);

  insert into app.client_connection_source_grants (
    connection_id, source_group, granted, changed_at, changed_by_kind)
  select new_connection_id, every_group.source_group,
    every_group.source_group = any (p_source_groups), now_value, 'client'
  from pg_catalog.unnest(all_source_groups) as every_group(source_group);

  update app.client_connect_invitations
  set status = 'accepted', accepted_at = now_value, opened_at = coalesce(opened_at, now_value),
    lock_version = lock_version + 1
  where id = invite.id;

  issued := private.issue_mcp_authorization_code(
    p_handle_hash, target_company_id, new_connection_id, p_code_hash);
  if issued->>'outcome' is distinct from 'issued' then
    raise exception 'client connect code issue failed' using errcode = 'P0001';
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at)
  values ('client_connect.connection_created', 'client_connection', new_connection_id,
    'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object('connectionId', new_connection_id, 'companyId', target_company_id,
      'invitationId', invite.id, 'companyCreated', company_created,
      'sourceGroups', pg_catalog.to_jsonb((
        select pg_catalog.array_agg(chosen.source_group order by chosen.source_group)
        from pg_catalog.unnest(p_source_groups) as chosen(source_group)))),
    now_value);

  return pg_catalog.jsonb_build_object('outcome', 'connected',
    'redirectUri', issued->>'redirectUri', 'state', issued->>'state',
    'outboxEventId', outbox_event);
end
$function$;
comment on function private.accept_client_connection(text, text, text, text, text, text, text[], text, uuid) is
  'Public bearer door behind the consent page Allow button. The sign-in handle hash and the invite link token hash are the two capabilities; no Member session is read. One transaction locks the authorization request, then the invitation, then the connection of an accepted invitation, then the inviting Member and the Company, and either connects or stops for review. Connects: creates the Company when the invite proposed one (private.create_company with the inviting Member as actor and the invite id as idempotency key), creates the connection and its six source grant rows, marks the invite accepted, issues the single-use authorization code and writes a system audit row without personal data. Stops for review (needs_review, handle consumed, nothing attached, no code) when the inviting Member is no longer active or the confirmed name matches another Company. An invitation already accepted resumes instead: while its connection is active, belongs to the same client as the handle and has never had a token pair issued, a new handle reuses that connection and its Company, replaces the source choices and name with the ones submitted, issues a fresh code and writes a system audit row. Once any token pair exists the invitation is finished and the door answers invite_required. Outcomes: connected, needs_review, unavailable, invite_required, invalid_request. Web only.';

create function private.decline_client_connect_consent(p_handle_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  request_row app.mcp_oauth_authorization_requests%rowtype;
begin
  if p_handle_hash is null or p_handle_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select request_candidate.* into request_row
  from app.mcp_oauth_authorization_requests as request_candidate
  where request_candidate.handle_hash = p_handle_hash for update;
  if request_row.id is null or request_row.consumed_at is not null
    or request_row.expires_at <= pg_catalog.statement_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  update app.mcp_oauth_authorization_requests
  set consumed_at = pg_catalog.transaction_timestamp()
  where id = request_row.id;
  return pg_catalog.jsonb_build_object('outcome', 'declined',
    'redirectUri', request_row.redirect_uri, 'state', request_row.state);
end
$function$;
comment on function private.decline_client_connect_consent(text) is
  'Public handle door behind the consent page Deny button. Consumes a live authorization request so it can never be allowed afterwards, and returns the redirect URI and state for the access_denied redirect. Changes nothing else and writes no audit row. Outcomes: declined, unavailable (bad, unknown, consumed or expired handle). Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.load_client_connect_consent(text,text)',
    'private.accept_client_connection(text,text,text,text,text,text,text[],text,uuid)',
    'private.decline_client_connect_consent(text)',
    'private.client_connection_resumable(uuid)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.load_client_connect_consent(text, text),
  private.accept_client_connection(text, text, text, text, text, text, text[], text, uuid),
  private.decline_client_connect_consent(text)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.client_connect_invitations') is null
    or pg_catalog.to_regclass('app.mcp_oauth_grants') is null
    or pg_catalog.to_regclass('app.mcp_oauth_authorization_requests') is null
    or pg_catalog.to_regclass('app.mcp_oauth_clients') is null
    or pg_catalog.to_regprocedure('private.create_company(uuid,uuid,text,text,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.issue_mcp_authorization_code(text,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.inline_company_name_identity(text)') is null
    or pg_catalog.to_regclass('app.mcp_oauth_tokens') is null then
    raise exception 'client connect consent prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133839', '20261130074140', null);

reset search_path;
reset role;

commit;
