begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A hiring manager's cal.com is a per-person, per-Company connection. The
-- generic company scope keys a connection by the Company alone, so cal.com
-- gets its own `<company_id>:<email>` key under the same scope type.
alter table app.provider_connections
  drop constraint provider_connections_provider_check,
  add constraint provider_connections_provider_check check (
    provider in ('slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola', 'exa', 'calcom')),
  drop constraint provider_connections_scope_ownership_check,
  add constraint provider_connections_scope_ownership_check check (
    (scope_type = 'global' and company_id is null and scope_key = 'global')
    or (scope_type = 'company' and company_id is not null and provider <> 'calcom'
      and scope_key = company_id::text)
    or (scope_type = 'company' and company_id is not null and provider = 'calcom'
      and pg_catalog.starts_with(scope_key, company_id::text || ':')
      and pg_catalog.length(scope_key) > 38)
    or (scope_type = 'workspace' and provider <> 'calcom'));

alter table app.oauth_states
  drop constraint oauth_states_provider_check,
  add constraint oauth_states_provider_check check (
    provider in ('slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola', 'calcom'));

create function private.calcom_envelope_is_valid(p_value text)
returns boolean language sql immutable security definer set search_path = '' as $function$
  select p_value is not null and pg_catalog.length(p_value) <= 8300
    and p_value ~ '^v1[.][0-9]{1,4}[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22,}$'
$function$;
comment on function private.calcom_envelope_is_valid(text) is
  'Shape check for an app-side encrypted envelope. The database never sees the key, so it checks only that a value is ciphertext rather than a pasted secret.';

create table app.calcom_connect_invitations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  email text not null,
  token_hash text not null,
  status text not null default 'pending',
  provider_connection_id uuid,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  expires_at timestamptz not null default pg_catalog.transaction_timestamp() + interval '7 days',
  revoked_at timestamptz,
  correlation_id uuid not null,
  constraint calcom_connect_invitations_pkey primary key (id),
  constraint calcom_connect_invitations_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint calcom_connect_invitations_member_fkey foreign key (created_by_member_id)
    references app.members (id) on delete restrict,
  constraint calcom_connect_invitations_connection_fkey foreign key (provider_connection_id)
    references app.provider_connections (id) on delete restrict,
  constraint calcom_connect_invitations_token_key unique (token_hash),
  constraint calcom_connect_invitations_token_check check (token_hash ~ '^[a-f0-9]{64}$'),
  constraint calcom_connect_invitations_email_check check (
    email = pg_catalog.lower(pg_catalog.btrim(email))
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and pg_catalog.length(email) <= 254),
  constraint calcom_connect_invitations_status_check check (
    status in ('pending', 'connecting', 'connected', 'failed', 'revoked')),
  constraint calcom_connect_invitations_revoked_check check (
    (status = 'revoked') = (revoked_at is not null)),
  constraint calcom_connect_invitations_connection_check check (
    status not in ('connecting', 'connected') or provider_connection_id is not null),
  constraint calcom_connect_invitations_expiry_check check (
    expires_at = created_at + interval '7 days')
);
create index calcom_connect_invitations_company_idx
  on app.calcom_connect_invitations (company_id, email, created_at desc);
create index calcom_connect_invitations_connection_idx
  on app.calcom_connect_invitations (provider_connection_id)
  where provider_connection_id is not null;
comment on table app.calcom_connect_invitations is
  'Seven-day private link a Member sends a hiring manager so they can connect their cal.com for one Company. Only the SHA-256 of the bearer token is stored.';

alter table app.oauth_states
  add column calcom_invitation_id uuid,
  add constraint oauth_states_calcom_invitation_fkey foreign key (calcom_invitation_id)
    references app.calcom_connect_invitations (id) on delete restrict,
  add constraint oauth_states_calcom_invitation_check check (
    (provider = 'calcom') = (calcom_invitation_id is not null));
comment on column app.oauth_states.calcom_invitation_id is
  'The cal.com connect invitation a public OAuth start belongs to. cal.com states carry no Member session; initiated_by_member_id is the inviting Member.';

create table app.calcom_accounts (
  provider_connection_id uuid not null,
  company_id uuid not null,
  hiring_manager_email text not null,
  auth_kind text not null,
  work_operation text,
  work_status text not null default 'idle',
  claim_token uuid,
  claimed_at timestamptz,
  attempt_count integer not null default 0,
  next_attempt_at timestamptz,
  last_error_code text,
  setup_generation integer not null default 1,
  pending_credential_envelope text,
  pending_verifier_envelope text,
  access_token_envelope text,
  refresh_token_envelope text,
  access_token_expires_at timestamptz,
  calcom_user_id bigint,
  calcom_email text,
  webhook_id text,
  webhook_secret_envelope text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint calcom_accounts_pkey primary key (provider_connection_id),
  constraint calcom_accounts_connection_fkey foreign key (provider_connection_id)
    references app.provider_connections (id) on delete restrict,
  constraint calcom_accounts_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint calcom_accounts_company_email_key unique (company_id, hiring_manager_email),
  constraint calcom_accounts_email_check check (
    hiring_manager_email = pg_catalog.lower(pg_catalog.btrim(hiring_manager_email))
    and pg_catalog.length(hiring_manager_email) <= 254),
  constraint calcom_accounts_auth_kind_check check (auth_kind in ('api_key', 'oauth')),
  constraint calcom_accounts_work_check check (
    (work_status = 'idle' and work_operation is null and claim_token is null and claimed_at is null)
    or (work_status = 'pending' and work_operation in ('setup', 'teardown')
      and claim_token is null and claimed_at is null and next_attempt_at is not null)
    or (work_status = 'claimed' and work_operation in ('setup', 'teardown')
      and claim_token is not null and claimed_at is not null)),
  constraint calcom_accounts_attempt_check check (attempt_count >= 0),
  constraint calcom_accounts_generation_check check (setup_generation > 0),
  constraint calcom_accounts_error_check check (
    last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  constraint calcom_accounts_envelope_check check (
    (pending_credential_envelope is null or private.calcom_envelope_is_valid(pending_credential_envelope))
    and (pending_verifier_envelope is null or private.calcom_envelope_is_valid(pending_verifier_envelope))
    and (access_token_envelope is null or private.calcom_envelope_is_valid(access_token_envelope))
    and (refresh_token_envelope is null or private.calcom_envelope_is_valid(refresh_token_envelope))
    and (webhook_secret_envelope is null or private.calcom_envelope_is_valid(webhook_secret_envelope))),
  constraint calcom_accounts_verifier_check check (
    pending_verifier_envelope is null or auth_kind = 'oauth'),
  constraint calcom_accounts_calcom_email_check check (
    calcom_email is null or (pg_catalog.length(calcom_email) <= 254
      and calcom_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')),
  constraint calcom_accounts_webhook_check check (
    (webhook_id is null) = (webhook_secret_envelope is null)
    and (webhook_id is null or webhook_id ~ '^[A-Za-z0-9_-]{1,128}$'))
);
create index calcom_accounts_due_idx on app.calcom_accounts (next_attempt_at)
  where work_status = 'pending';
comment on table app.calcom_accounts is
  'cal.com detail for one hiring manager connection. Every secret is an app-side AES-256-GCM envelope (v1.<key version>.<nonce>.<ciphertext and tag>) under CALCOM_TOKEN_ENCRYPTION_KEY; the database and backups never hold a readable token. A pending setup or teardown is durable intent the worker claims before calling cal.com.';
comment on column app.calcom_accounts.pending_credential_envelope is
  'The pasted API key or the one-time OAuth authorization code, until the worker validates or exchanges it. A code is cleared on settlement whatever the outcome.';
comment on column app.calcom_accounts.setup_generation is
  'Incremented on every reconnect, so each setup request carries a distinct outbox idempotency key.';

do $tables$
declare t text;
begin
  foreach t in array array['calcom_connect_invitations', 'calcom_accounts'] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

-- Shared by the API-key and OAuth paths: binds the invitation to one
-- connection per hiring manager per Company, stores the encrypted credential
-- and writes the setup intent the worker claims before calling cal.com.
create function private.request_calcom_connection_setup(
  p_invitation_id uuid, p_auth_kind text, p_credential_envelope text, p_verifier_envelope text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  invite app.calcom_connect_invitations%rowtype;
  connection_id uuid;
  account app.calcom_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  scope_value text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select * into invite from app.calcom_connect_invitations where id = p_invitation_id for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= now_value
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  scope_value := invite.company_id::text || ':' || invite.email;
  insert into app.provider_connections (
    provider, scope_type, scope_key, company_id, display_name, status,
    config_json, capabilities_json, created_by_member_id)
  values ('calcom', 'company', scope_value, invite.company_id, 'cal.com', 'pending',
    '{}'::jsonb, '{}'::jsonb, invite.created_by_member_id)
  on conflict (provider, scope_type, scope_key) do nothing;
  select id into connection_id from app.provider_connections
  where provider = 'calcom' and scope_type = 'company' and scope_key = scope_value
  for update;

  select * into account from app.calcom_accounts where provider_connection_id = connection_id for update;
  if account.provider_connection_id is not null and account.work_status = 'claimed' then
    return pg_catalog.jsonb_build_object('outcome', 'pending');
  end if;
  if account.provider_connection_id is null then
    insert into app.calcom_accounts (
      provider_connection_id, company_id, hiring_manager_email, auth_kind,
      work_operation, work_status, next_attempt_at,
      pending_credential_envelope, pending_verifier_envelope)
    values (connection_id, invite.company_id, invite.email, p_auth_kind,
      'setup', 'pending', now_value, p_credential_envelope, p_verifier_envelope);
  else
    -- A reconnect keeps the earlier tokens and webhook until the new
    -- credential proves itself; the worker replaces the webhook.
    update app.calcom_accounts set
      auth_kind = p_auth_kind, work_operation = 'setup', work_status = 'pending',
      next_attempt_at = now_value, attempt_count = 0, last_error_code = null,
      setup_generation = setup_generation + 1,
      pending_credential_envelope = p_credential_envelope,
      pending_verifier_envelope = p_verifier_envelope,
      updated_at = now_value
    where provider_connection_id = connection_id
    returning * into account;
  end if;
  update app.provider_connections set
    status = case when status = 'connected' then status else 'pending'::app.connection_status end,
    revoked_at = case when status = 'connected' then revoked_at else null end,
    updated_at = now_value
  where id = connection_id;
  update app.calcom_connect_invitations set status = 'connecting', provider_connection_id = connection_id
  where id = invite.id;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (
    outbox_id, 'provider_connection', connection_id,
    'provena/calcom.connection.setup.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', invite.correlation_id, 'causationId', null,
      'outboxEventId', outbox_id, 'companyId', invite.company_id, 'roleId', null,
      'candidacyId', null, 'recordId', connection_id),
    1,
    'calcom.connection.setup.requested.v1:' || connection_id::text || ':'
      || coalesce(account.setup_generation, 1)::text,
    invite.correlation_id, null);
  return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', outbox_id,
    'correlationId', invite.correlation_id);
end
$function$;
comment on function private.request_calcom_connection_setup(uuid, text, text, text) is
  'Internal. Binds a valid invitation to its hiring manager connection, stores the encrypted credential and writes calcom.connection.setup.requested.v1 in the same transaction. No grant.';

create function private.create_calcom_connect_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_email text,
  p_token_hash text, p_idempotency_key uuid, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  idem app.idempotency_records%rowtype;
  command_hash text;
  created_id uuid := pg_catalog.gen_random_uuid();
  receipt jsonb;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_idempotency_key is null or p_correlation_id is null
    or normalized_email is null or pg_catalog.length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  perform 1 from app.companies where id = p_company_id and status = 'active' for update;
  if not found then return pg_catalog.jsonb_build_object('outcome', 'not_found'); end if;
  -- Only a hiring manager already named on one of this Company's live Roles can
  -- be invited, so a typo cannot open a connection for a stranger.
  if not exists (select 1 from app.roles where company_id = p_company_id
    and status <> 'archived' and pg_catalog.lower(hiring_manager_email::text) = normalized_email) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('command', 'create_calcom_connect_invitation',
      'actorMemberId', p_actor_member_id, 'companyId', p_company_id,
      'email', normalized_email, 'tokenHash', p_token_hash)::text, 'UTF8'), 'sha256'), 'hex');
  select * into idem from app.idempotency_records
  where scope = 'calcom-invitation:' || p_company_id::text
    and idempotency_key = p_idempotency_key::text for update;
  if idem.id is not null then
    if idem.request_hash <> command_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return idem.response_json;
  end if;
  update app.calcom_connect_invitations set status = 'revoked', revoked_at = now_value
  where company_id = p_company_id and email = normalized_email and status in ('pending', 'failed');
  insert into app.calcom_connect_invitations (
    id, company_id, email, token_hash, created_by_member_id, correlation_id)
  values (created_id, p_company_id, normalized_email, p_token_hash, p_actor_member_id, p_correlation_id);
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('calcom.invitation_created', 'calcom_connect_invitation', created_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', p_company_id), now_value);
  receipt := pg_catalog.jsonb_build_object('outcome', 'accepted', 'invitationId', created_id,
    'expiresAt', now_value + interval '7 days');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at)
  values ('calcom-invitation:' || p_company_id::text, p_idempotency_key::text, command_hash,
    'completed', 'calcom_connect_invitation', created_id, receipt, now_value, now_value,
    now_value + interval '24 hours');
  return receipt;
end
$function$;
comment on function private.create_calcom_connect_invitation(uuid, uuid, uuid, text, text, uuid, uuid) is
  'Active-Member door. Creates a seven-day cal.com connect link for a hiring manager named on a live Role of an active Company and revokes their earlier unused links. Outcomes: accepted, actor_forbidden, invalid_request, not_found, idempotency_conflict. Web only.';

create function private.load_calcom_connections(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or not exists (select 1 from app.companies where id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', p_company_id,
    'hiringManagers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'email', person.email,
        'roleTitles', coalesce((select pg_catalog.jsonb_agg(r.title order by r.title, r.id)
          from app.roles r where r.company_id = p_company_id and r.status <> 'archived'
            and pg_catalog.lower(r.hiring_manager_email::text) = person.email), '[]'::jsonb),
        'connection', (
          select pg_catalog.jsonb_build_object('id', c.id, 'status', c.status::text,
            'workOperation', a.work_operation, 'lastErrorCode', a.last_error_code,
            'connectedAt', c.connected_at,
            'emailMismatch', a.calcom_email is not null and pg_catalog.lower(a.calcom_email) <> a.hiring_manager_email)
          from app.calcom_accounts a join app.provider_connections c on c.id = a.provider_connection_id
          where a.company_id = p_company_id and a.hiring_manager_email = person.email),
        'invitation', (
          select pg_catalog.jsonb_build_object('id', v.id,
            'status', case when v.status in ('pending', 'failed') and v.expires_at <= pg_catalog.statement_timestamp()
              then 'expired' else v.status end,
            'expiresAt', v.expires_at)
          from app.calcom_connect_invitations v
          where v.company_id = p_company_id and v.email = person.email and v.status <> 'revoked'
          order by v.created_at desc, v.id limit 1))
        order by person.email)
      from (
        select pg_catalog.lower(r.hiring_manager_email::text) as email from app.roles r
        where r.company_id = p_company_id and r.status <> 'archived' and r.hiring_manager_email is not null
        union
        select a.hiring_manager_email from app.calcom_accounts a where a.company_id = p_company_id
      ) as person), '[]'::jsonb));
end
$function$;
comment on function private.load_calcom_connections(uuid, uuid, uuid) is
  'Active-Member read of a Company''s hiring managers and their cal.com connection state. Never returns a token hash, ciphertext or cal.com identifier. Web only.';

create function private.load_calcom_connect_invitation(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare invite app.calcom_connect_invitations%rowtype; account app.calcom_accounts%rowtype; status_value text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.calcom_connect_invitations where token_hash = p_token_hash;
  if invite.id is null or invite.status = 'revoked' or invite.expires_at <= pg_catalog.statement_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into account from app.calcom_accounts where provider_connection_id = invite.provider_connection_id;
  status_value := invite.status;
  if invite.status = 'connected' and not exists (select 1 from app.provider_connections
    where id = invite.provider_connection_id and status = 'connected') then
    status_value := 'disconnected';
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitationId', invite.id,
    'companyName', (select name from app.companies where id = invite.company_id),
    'email', invite.email, 'expiresAt', invite.expires_at, 'status', status_value,
    'errorCode', case when invite.status = 'failed' then account.last_error_code else null end);
end
$function$;
comment on function private.load_calcom_connect_invitation(text) is
  'Public bearer read. The token hash binds exactly one invitation; unknown, expired and revoked links are indistinguishable. Web only.';

create function private.submit_calcom_api_key(p_token_hash text, p_key_envelope text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare invite_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or not private.calcom_envelope_is_valid(p_key_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select id into invite_id from app.calcom_connect_invitations where token_hash = p_token_hash;
  if invite_id is null then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  return private.request_calcom_connection_setup(invite_id, 'api_key', p_key_envelope, null);
end
$function$;
comment on function private.submit_calcom_api_key(text, text) is
  'Public bearer command. Stores an encrypted cal.com API key and the setup intent; the worker validates it against cal.com. Web only.';

create function private.begin_calcom_oauth(p_token_hash text, p_state_hash text, p_verifier_envelope text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare invite app.calcom_connect_invitations%rowtype;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_state_hash = p_token_hash
    or not private.calcom_envelope_is_valid(p_verifier_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.calcom_connect_invitations where token_hash = p_token_hash for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= pg_catalog.transaction_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  insert into app.oauth_states (provider, state_hash, pkce_verifier_ciphertext_or_secret_ref,
    initiated_by_member_id, return_path, expires_at, calcom_invitation_id)
  values ('calcom', p_state_hash, p_verifier_envelope, invite.created_by_member_id,
    '/connect/calcom', pg_catalog.transaction_timestamp() + interval '10 minutes', invite.id);
  return pg_catalog.jsonb_build_object('outcome', 'accepted');
end
$function$;
comment on function private.begin_calcom_oauth(text, text, text) is
  'Public bearer command. Records a ten-minute hashed OAuth state and its encrypted PKCE verifier for one invitation. Web only.';

create function private.complete_calcom_oauth(p_state_hash text, p_code_envelope text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare state_row app.oauth_states%rowtype;
begin
  if p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$'
    or not private.calcom_envelope_is_valid(p_code_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into state_row from app.oauth_states
  where state_hash = p_state_hash and provider = 'calcom' for update;
  if state_row.id is null or state_row.consumed_at is not null
    or state_row.expires_at <= pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  update app.oauth_states set consumed_at = pg_catalog.transaction_timestamp(),
    pkce_verifier_ciphertext_or_secret_ref = null
  where id = state_row.id;
  return private.request_calcom_connection_setup(state_row.calcom_invitation_id, 'oauth',
    p_code_envelope, state_row.pkce_verifier_ciphertext_or_secret_ref);
end
$function$;
comment on function private.complete_calcom_oauth(text, text) is
  'Public OAuth callback command. Consumes the state once and stores the encrypted authorization code for the worker to exchange; web never calls cal.com. Web only.';

-- Disconnecting keeps the encrypted credential only until the worker has
-- deleted Provena's webhook in cal.com; the teardown settlement clears it.
create function private.request_calcom_teardown(p_connection_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  account app.calcom_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select * into account from app.calcom_accounts where provider_connection_id = p_connection_id for update;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if account.provider_connection_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (select 1 from app.provider_connections where id = p_connection_id and status = 'disconnected')
    and account.work_operation is distinct from 'setup' then
    return pg_catalog.jsonb_build_object('outcome', 'already_disconnected');
  end if;
  update app.provider_connections set status = 'disconnected', updated_at = now_value
  where id = p_connection_id;
  update app.calcom_connect_invitations set status = 'revoked', revoked_at = now_value
  where provider_connection_id = p_connection_id and status <> 'revoked';
  update app.calcom_accounts set
    pending_credential_envelope = null, pending_verifier_envelope = null,
    work_operation = case when access_token_envelope is null then null else 'teardown' end,
    work_status = case when access_token_envelope is null then 'idle'
      when work_status = 'claimed' then 'claimed' else 'pending' end,
    next_attempt_at = case when access_token_envelope is null then null else now_value end,
    attempt_count = 0, setup_generation = setup_generation + 1, updated_at = now_value
  where provider_connection_id = p_connection_id
  returning * into account;
  if account.work_operation = 'teardown' then
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id)
    values (outbox_id, 'provider_connection', p_connection_id,
      'provena/calcom.connection.setup.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
        'outboxEventId', outbox_id, 'companyId', account.company_id, 'roleId', null,
        'candidacyId', null, 'recordId', p_connection_id),
      1, 'calcom.connection.setup.requested.v1:' || p_connection_id::text || ':'
        || account.setup_generation::text,
      p_correlation_id, null);
    return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', outbox_id,
      'correlationId', p_correlation_id);
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', null,
    'correlationId', p_correlation_id);
end
$function$;
comment on function private.request_calcom_teardown(uuid, uuid) is
  'Internal. Marks a cal.com connection disconnected at once (intake refuses it from this moment) and writes the teardown intent. No grant.';

create function private.disconnect_calcom_connection(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_connection_id uuid, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare result jsonb;
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_connection_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.provider_connections where id = p_connection_id and provider = 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  result := private.request_calcom_teardown(p_connection_id, p_correlation_id);
  if result->>'outcome' = 'accepted' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, occurred_at)
    values ('calcom.connection_disconnected', 'provider_connection', p_connection_id,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id, pg_catalog.transaction_timestamp());
  end if;
  return result;
end
$function$;
comment on function private.disconnect_calcom_connection(uuid, uuid, uuid, uuid) is
  'Active-Member door. Disconnects a hiring manager''s cal.com connection and queues removal of Provena''s webhook. Outcomes: accepted, already_disconnected, actor_forbidden, invalid_request, not_found. Web only.';

create function private.disconnect_calcom_connection_by_invitation(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare invite app.calcom_connect_invitations%rowtype; result jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.calcom_connect_invitations where token_hash = p_token_hash for update;
  if invite.id is null or invite.provider_connection_id is null or invite.status not in ('connected', 'connecting')
    or invite.expires_at <= pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  result := private.request_calcom_teardown(invite.provider_connection_id, invite.correlation_id);
  if result->>'outcome' <> 'accepted' then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, occurred_at)
  values ('calcom.connection_disconnected', 'provider_connection', invite.provider_connection_id,
    'system'::app.actor_kind, invite.correlation_id, pg_catalog.transaction_timestamp());
  return result;
end
$function$;
comment on function private.disconnect_calcom_connection_by_invitation(text) is
  'Public bearer command for the hiring manager while their link is valid. Same effect as the Member disconnect. Web only.';

create function private.claim_calcom_connection_work(p_connection_id uuid, p_claim_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare account app.calcom_accounts%rowtype; connection app.provider_connections%rowtype;
begin
  if p_claim_token is null then return null; end if;
  -- A claim older than the five-minute lease was interrupted. Setup may have
  -- created a webhook, so the retry replaces any webhook at Provena's URL.
  update app.calcom_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
    next_attempt_at = pg_catalog.transaction_timestamp()
  where work_status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '5 minutes';
  select * into account from app.calcom_accounts
  where work_status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
    and (p_connection_id is null or provider_connection_id = p_connection_id)
  order by next_attempt_at, provider_connection_id limit 1 for update skip locked;
  if account.provider_connection_id is null then return null; end if;
  select * into connection from app.provider_connections where id = account.provider_connection_id;
  update app.calcom_accounts set work_status = 'claimed', claim_token = p_claim_token,
    claimed_at = pg_catalog.transaction_timestamp(), attempt_count = attempt_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = account.provider_connection_id;
  return pg_catalog.jsonb_build_object(
    'connectionId', account.provider_connection_id, 'publicId', connection.public_id,
    'operation', account.work_operation, 'authKind', account.auth_kind,
    'attempt', account.attempt_count + 1,
    'credentialEnvelope', account.pending_credential_envelope,
    'verifierEnvelope', account.pending_verifier_envelope,
    'accessTokenEnvelope', account.access_token_envelope,
    'refreshTokenEnvelope', account.refresh_token_envelope,
    'accessTokenExpiresAt', account.access_token_expires_at,
    'webhookId', account.webhook_id);
end
$function$;
comment on function private.claim_calcom_connection_work(uuid, uuid) is
  'Worker claim of one due cal.com setup or teardown, optionally a named connection. Returns encrypted envelopes only; the worker decrypts them inside the step that calls cal.com.';

create function private.settle_calcom_connection_work(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text language plpgsql security definer set search_path = '' as $function$
declare
  account app.calcom_accounts%rowtype;
  outcome_value text := p_result->>'outcome';
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
  calcom_user bigint;
begin
  select * into account from app.calcom_accounts
  where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.work_status <> 'claimed'
    or account.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'calcom settlement error code is invalid';
  end if;

  if account.work_operation = 'setup' and outcome_value = 'connected' then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope')
      or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope')
      or (p_result->>'refreshTokenEnvelope' is not null
        and not private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope'))
      or coalesce(p_result->>'webhookId', '') !~ '^[A-Za-z0-9_-]{1,128}$'
      or coalesce(p_result->>'calcomUserId', '') !~ '^[0-9]{1,18}$' then
      raise exception 'calcom settlement is malformed';
    end if;
    calcom_user := (p_result->>'calcomUserId')::bigint;
    update app.calcom_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0, last_error_code = null,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = p_result->>'refreshTokenEnvelope',
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      calcom_user_id = calcom_user,
      calcom_email = nullif(pg_catalog.lower(pg_catalog.btrim(p_result->>'calcomEmail')), ''),
      webhook_id = p_result->>'webhookId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', connected_at = now_value,
      revoked_at = null, last_health_check_at = now_value, last_error_code = null, updated_at = now_value
    where id = p_connection_id;
    update app.calcom_connect_invitations set status = 'connected'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;

  -- A disconnect that arrived while setup was in flight: keep what setup
  -- created so the teardown can remove it, then let the teardown run.
  if account.work_operation = 'teardown' and outcome_value = 'connected' then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope')
      or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope')
      or coalesce(p_result->>'webhookId', '') !~ '^[A-Za-z0-9_-]{1,128}$' then
      raise exception 'calcom settlement is malformed';
    end if;
    update app.calcom_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = now_value, attempt_count = 0,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = case when private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else null end,
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      webhook_id = p_result->>'webhookId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope', updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'teardown' and outcome_value in ('torn_down', 'failed') then
    if outcome_value = 'failed' and coalesce((p_result->>'retryable')::boolean, false)
      and account.attempt_count < 5 then
      update app.calcom_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 5 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    -- After the last attempt the secrets go regardless: the hiring manager can
    -- still revoke the key or app in cal.com, and Provena keeps nothing usable.
    update app.calcom_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0,
      last_error_code = case when outcome_value = 'failed' then 'teardown_incomplete' else null end,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = null, refresh_token_envelope = null, access_token_expires_at = null,
      webhook_id = null, webhook_secret_envelope = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'setup' and outcome_value = 'failed' then
    -- A consumed OAuth code cannot be exchanged twice, so only an untouched
    -- credential is retried.
    if coalesce((p_result->>'retryable')::boolean, false) and account.attempt_count < 5
      and not coalesce((p_result->>'credentialConsumed')::boolean, false) then
      update app.calcom_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 2 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    update app.calcom_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, last_error_code = coalesce(error_code, 'setup_failed'),
      pending_credential_envelope = null, pending_verifier_envelope = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set
      -- A rejected new credential leaves an earlier working connection as it
      -- was: its own token and webhook are untouched.
      status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
        else status end,
      revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
      last_health_check_at = now_value, last_error_code = coalesce(error_code, 'setup_failed'),
      updated_at = now_value
    where id = p_connection_id;
    update app.calcom_connect_invitations set status = 'failed'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;
  raise exception 'calcom settlement outcome does not match the claimed work';
end
$function$;
comment on function private.settle_calcom_connection_work(uuid, uuid, jsonb) is
  'Worker settlement fenced on the claim token. Stores only encrypted envelopes, clears a one-time authorization code whatever the outcome, and moves the connection and its invitation. Returns settled or claim_lost.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.calcom_envelope_is_valid(text)',
    'private.request_calcom_connection_setup(uuid,text,text,text)',
    'private.request_calcom_teardown(uuid,uuid)',
    'private.create_calcom_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)',
    'private.load_calcom_connections(uuid,uuid,uuid)',
    'private.load_calcom_connect_invitation(text)',
    'private.submit_calcom_api_key(text,text)',
    'private.begin_calcom_oauth(text,text,text)',
    'private.complete_calcom_oauth(text,text)',
    'private.disconnect_calcom_connection(uuid,uuid,uuid,uuid)',
    'private.disconnect_calcom_connection_by_invitation(text)',
    'private.claim_calcom_connection_work(uuid,uuid)',
    'private.settle_calcom_connection_work(uuid,uuid,jsonb)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.create_calcom_connect_invitation(uuid, uuid, uuid, text, text, uuid, uuid),
  private.load_calcom_connections(uuid, uuid, uuid),
  private.load_calcom_connect_invitation(text),
  private.submit_calcom_api_key(text, text),
  private.begin_calcom_oauth(text, text, text),
  private.complete_calcom_oauth(text, text),
  private.disconnect_calcom_connection(uuid, uuid, uuid, uuid),
  private.disconnect_calcom_connection_by_invitation(text)
to provena_web;
grant execute on function
  private.claim_calcom_connection_work(uuid, uuid),
  private.settle_calcom_connection_work(uuid, uuid, jsonb)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.provider_connections') is null
    or pg_catalog.to_regclass('app.oauth_states') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)') is null then
    raise exception 'cal.com connection prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126213800', '20261117030958', null);

reset search_path;
reset role;
commit;
