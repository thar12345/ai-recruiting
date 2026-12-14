begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regprocedure('private.normalize_member_email(text)') is null then
    raise exception 'update_role_hiring_manager: private.normalize_member_email(text) is missing';
  end if;
  if pg_catalog.to_regprocedure('private.load_booking_connect_invitation(text)') is null
    or pg_catalog.to_regprocedure('private.begin_booking_oauth(text,text,text,text)') is null
    or pg_catalog.to_regprocedure(
      'private.request_booking_connection_setup(uuid,text,text,text,text)') is null
  then
    raise exception 'update_role_hiring_manager: a booking link door this migration replaces is missing';
  end if;
end
$check$;

-- Adds a web-only door, and replaces three booking link doors with the same signatures and
-- outcomes; they refuse more often, with an outcome every deployed caller already handles.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212201451', '20261130133859', null);

create function private.update_role_hiring_manager(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_hiring_manager_name text,
  p_expected_hiring_manager_email text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_correlation_id uuid
)
returns table(outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  name_value text;
  email_value text;
  changed_fields jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  -- The same rules as Role intake (private.normalize_inline_company_role_intent):
  -- both fields are optional, a blank value clears the field.
  name_value := nullif(
    pg_catalog.btrim(p_hiring_manager_name, E' \t\n\r\f\x0B'),
    ''
  );
  if p_hiring_manager_email is null
    or pg_catalog.btrim(p_hiring_manager_email, E' \t\n\r\f\x0B') = ''
  then
    email_value := null;
  else
    email_value := private.normalize_member_email(p_hiring_manager_email);
  end if;

  if p_role_id is null or p_correlation_id is null
    or (
      name_value is not null
      and (
        pg_catalog.char_length(name_value) > 200
        or name_value ~ '[[:cntrl:]]'
      )
    )
    or (
      p_hiring_manager_email is not null
      and pg_catalog.btrim(p_hiring_manager_email, E' \t\n\r\f\x0B') <> ''
      and email_value is null
    )
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
  for no key update;
  if role_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  -- A repeated save of the value already stored is a replay, not a conflict.
  if role_record.hiring_manager_name is not distinct from name_value
    and role_record.hiring_manager_email::text is not distinct from email_value
  then
    return query select 'updated'::text;
    return;
  end if;

  if role_record.hiring_manager_name is distinct from p_expected_hiring_manager_name
    or role_record.hiring_manager_email::text
      is distinct from p_expected_hiring_manager_email
  then
    return query select 'conflict'::text;
    return;
  end if;

  if role_record.hiring_manager_name is distinct from name_value then
    changed_fields := changed_fields || '["hiringManagerName"]'::jsonb;
  end if;
  if role_record.hiring_manager_email::text is distinct from email_value then
    changed_fields := changed_fields || '["hiringManagerEmail"]'::jsonb;
  end if;

  update app.roles as role_row
  set hiring_manager_name = name_value,
      hiring_manager_email = email_value::extensions.citext,
      lock_version = role_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
  where role_row.id = p_role_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role.hiring_manager_updated', 'role', p_role_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    null, pg_catalog.jsonb_build_object('changedFields', changed_fields),
    pg_catalog.transaction_timestamp()
  );

  return query select 'updated'::text;
end
$function$;

comment on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid) is
  'Active-Member edit of a live Role''s optional hiring manager name and email, compare-and-set on the stored pair. The audit row names the changed fields, never the values. Web only.';

revoke all on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
    provena_web, provena_worker, provena_backup;
grant execute on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid)
  to provena_web;

create or replace function private.request_booking_connection_setup(
  p_invitation_id uuid, p_provider text, p_auth_kind text, p_credential_envelope text, p_verifier_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  invite app.booking_connect_invitations%rowtype;
  connection_id uuid;
  account app.booking_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  scope_value text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_auth_kind is null or p_auth_kind not in ('oauth', 'api_key')
    or (p_auth_kind = 'api_key' and p_provider <> 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where id = p_invitation_id for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= now_value
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- A link starts a connection only while a live Role at its Company names its
  -- address, so a replaced or archived hiring manager's link stops working
  -- for every provider. private.load_booking_connect_invitation and
  -- private.begin_booking_oauth apply the same rule earlier on the page.
  if not exists (select 1 from app.roles as role_row
    where role_row.company_id = invite.company_id
      and role_row.status <> 'archived'::app.role_status
      and pg_catalog.lower(role_row.hiring_manager_email::text) = invite.email) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- Serialises setups for one Company and hiring manager across providers, so
  -- two providers racing never both pass the check below. No two-session CI
  -- lane covers it yet: only cal.com can reach this door until the Calendly
  -- adapter ships, and PRO-828 adds the lane with its workflow steps.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'booking-connection:' || invite.company_id::text || ':' || invite.email, 0));
  if private.booking_pair_is_held_by_other_provider(invite.company_id, invite.email, p_provider) then
    return pg_catalog.jsonb_build_object('outcome', 'already_connected_other_provider');
  end if;
  scope_value := invite.company_id::text || ':' || invite.email;
  insert into app.provider_connections (
    provider, scope_type, scope_key, company_id, display_name, status,
    config_json, capabilities_json, created_by_member_id)
  values (p_provider, 'company', scope_value, invite.company_id,
    case p_provider when 'calcom' then 'cal.com' when 'calendly' then 'Calendly' else 'Google Calendar' end,
    'pending', '{}'::jsonb, '{}'::jsonb, invite.created_by_member_id)
  on conflict (provider, scope_type, scope_key) do nothing;
  select id into connection_id from app.provider_connections
  where provider = p_provider and scope_type = 'company' and scope_key = scope_value
  for update;

  select * into account from app.booking_accounts where provider_connection_id = connection_id for update;
  if account.provider_connection_id is not null and account.work_status = 'claimed' then
    return pg_catalog.jsonb_build_object('outcome', 'pending');
  end if;
  if account.provider_connection_id is null then
    insert into app.booking_accounts (
      provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
      work_operation, work_status, next_attempt_at,
      pending_credential_envelope, pending_verifier_envelope)
    values (connection_id, p_provider, invite.company_id, invite.email, p_auth_kind,
      'setup', 'pending', now_value, p_credential_envelope, p_verifier_envelope);
  else
    -- A reconnect keeps the earlier tokens and subscription until the new
    -- credential proves itself; the worker replaces the subscription.
    update app.booking_accounts set
      auth_kind = p_auth_kind, work_operation = 'setup', work_status = 'pending',
      next_attempt_at = now_value, attempt_count = 0, last_error_code = null,
      setup_generation = setup_generation + 1,
      pending_credential_envelope = p_credential_envelope,
      pending_verifier_envelope = p_verifier_envelope,
      retired_at = null,
      updated_at = now_value
    where provider_connection_id = connection_id
    returning * into account;
  end if;
  update app.provider_connections set
    status = case when status = 'connected' then status else 'pending'::app.connection_status end,
    revoked_at = case when status = 'connected' then revoked_at else null end,
    updated_at = now_value
  where id = connection_id;
  update app.booking_connect_invitations set status = 'connecting', provider_connection_id = connection_id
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

comment on function private.request_booking_connection_setup(uuid, text, text, text, text) is
  'Internal. Binds a valid invitation to its hiring manager connection for one booking provider, stores the encrypted credential and writes provena/calcom.connection.setup.requested.v1 in the same transaction. Refuses with unavailable when no live Role at the Company names the invited address, and with already_connected_other_provider while another provider is live for the Company and hiring manager. Outcomes: accepted, pending, unavailable, already_connected_other_provider. No grant.';

create or replace function private.load_booking_connect_invitation(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  invite app.booking_connect_invitations%rowtype;
  account app.booking_accounts%rowtype;
  status_value text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where token_hash = p_token_hash;
  if invite.id is null or invite.status = 'revoked' or invite.expires_at <= pg_catalog.statement_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- A link not yet used is only for a live Role's hiring manager; one already
  -- connecting or connected keeps its page so its holder can still disconnect.
  if invite.status in ('pending', 'failed') and not exists (select 1 from app.roles as role_row
    where role_row.company_id = invite.company_id
      and role_row.status <> 'archived'::app.role_status
      and pg_catalog.lower(role_row.hiring_manager_email::text) = invite.email) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = invite.provider_connection_id;
  status_value := invite.status;
  if invite.status = 'connected' and not exists (select 1 from app.provider_connections
    where id = invite.provider_connection_id and status = 'connected') then
    status_value := 'disconnected';
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitationId', invite.id,
    'companyName', (select name from app.companies where id = invite.company_id),
    'email', invite.email, 'expiresAt', invite.expires_at, 'status', status_value,
    'errorCode', case when invite.status = 'failed' then account.last_error_code else null end,
    'provider', account.provider,
    'liveProvider', (select a.provider from app.booking_accounts a where a.company_id = invite.company_id
      and a.hiring_manager_email = invite.email and a.retired_at is null));
end
$function$;

comment on function private.load_booking_connect_invitation(text) is
  'Public bearer read. The token hash binds exactly one invitation; unknown, expired and revoked links, and unused links whose address no live Role at the Company names, are indistinguishable. Also names the provider the link connected and the provider live for the hiring manager, if any. Web only.';

create or replace function private.begin_booking_oauth(p_provider text, p_token_hash text, p_state_hash text, p_verifier_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare invite app.booking_connect_invitations%rowtype;
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_state_hash = p_token_hash
    or not private.calcom_envelope_is_valid(p_verifier_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where token_hash = p_token_hash for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= pg_catalog.transaction_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if not exists (select 1 from app.roles as role_row
    where role_row.company_id = invite.company_id
      and role_row.status <> 'archived'::app.role_status
      and pg_catalog.lower(role_row.hiring_manager_email::text) = invite.email) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if private.booking_pair_is_held_by_other_provider(invite.company_id, invite.email, p_provider) then
    return pg_catalog.jsonb_build_object('outcome', 'already_connected_other_provider');
  end if;
  insert into app.oauth_states (provider, state_hash, pkce_verifier_ciphertext_or_secret_ref,
    initiated_by_member_id, return_path, expires_at, booking_invitation_id)
  values (p_provider, p_state_hash, p_verifier_envelope, invite.created_by_member_id,
    case p_provider when 'calcom' then '/connect/calcom' else '/connect/calendar' end,
    pg_catalog.transaction_timestamp() + interval '10 minutes', invite.id);
  return pg_catalog.jsonb_build_object('outcome', 'accepted');
end
$function$;

comment on function private.begin_booking_oauth(text, text, text, text) is
  'Public bearer door. Records a ten-minute sign-in state for the chosen booking provider against a usable link. Outcomes: accepted, unavailable, already_connected_other_provider. Web only.';

reset search_path;
reset role;
commit;
