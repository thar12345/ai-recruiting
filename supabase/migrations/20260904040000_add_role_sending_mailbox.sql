begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- A Role's sending is set up once, with its domain and first mailboxes ordered
-- together. A second or third mailbox can be wanted later, once the domain is
-- already with the provider, and that is a different order: an extra account
-- on a domain the provider already holds, placed without touching the domain
-- or the mailboxes already on it. This command records that intent as one
-- `not_started` mailbox and one outbox row, and contacts no provider.
--
-- The mailbox is accepted only while the domain is in a state the provider
-- can add an account to: `provisioning`, `warming` or `ready`. A domain still
-- `requested` has no provider-side object to attach to, and a `failed` or
-- retired one is not going to get one. Everything else mirrors
-- `setup_role_sending`: the active-Member actor pair, the outbox idempotency
-- key as the identity of the intent, a PII-free envelope, and a redacted audit.
create function private.add_role_sending_mailbox(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_local_part extensions.citext,
  p_first_name text,
  p_last_name text,
  p_signature_text text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  sending_inbox_id uuid,
  outbox_event_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  domain_record app.sending_domains%rowtype;
  existing_event app.outbox_events%rowtype;
  normalized_local_part text;
  live_inbox_count integer;
  new_inbox_id uuid := pg_catalog.gen_random_uuid();
  new_event_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid;
    return;
  end if;

  normalized_local_part := pg_catalog.lower(
    pg_catalog.btrim(coalesce(p_local_part::text, ''))
  );

  -- The column checks would refuse a bad local part or name anyway; refusing
  -- here names the problem instead of raising a constraint violation the
  -- caller must decode. The local-part shape is the one the column enforces.
  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or p_correlation_id is null
    or p_role_id is null
    or normalized_local_part = ''
    or pg_catalog.char_length(normalized_local_part) > 64
    or normalized_local_part !~ '^[a-z0-9]+([._-][a-z0-9]+)*$'
    or coalesce(pg_catalog.btrim(p_first_name), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_first_name)) > 60
    or coalesce(pg_catalog.btrim(p_last_name), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_last_name)) > 60
    or coalesce(pg_catalog.btrim(p_signature_text), '') = ''
    or pg_catalog.char_length(pg_catalog.btrim(p_signature_text)) > 2000
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second account. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.mailbox.requested.v1' then
      return query select 'invalid_request'::text, null::uuid, null::uuid;
      return;
    end if;
    return query
    select 'already_added'::text, existing_event.aggregate_id, existing_event.id;
    return;
  end if;

  -- An archived Role has stopped sending, and its domain stays attached only
  -- so that un-archiving restores it; it is not a Role a mailbox can be added
  -- to, so it is reported as absent rather than as a domain problem.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_record.id is null
    or role_record.status = 'archived'::app.role_status
  then
    return query select 'role_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Locked so that two operators adding a mailbox at once are counted one
  -- after the other; the deferred table trigger would refuse a fourth at
  -- commit anyway, but a named outcome is the contract and the lock keeps it.
  select domain_row.* into domain_record
  from app.sending_domains as domain_row
  where domain_row.role_id = p_role_id
    and domain_row.retired_at is null
  for update;

  if domain_record.id is null
    or domain_record.status not in (
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )
  then
    return query select 'domain_not_ready'::text, null::uuid, null::uuid;
    return;
  end if;

  select pg_catalog.count(*)::integer into live_inbox_count
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = domain_record.id
    and inbox_row.retired_at is null;

  if live_inbox_count >= 3 then
    return query select 'too_many_inboxes'::text, null::uuid, null::uuid;
    return;
  end if;

  -- `email` is unique across every row, retired ones included, so a retired
  -- mailbox still holds its address and the local part is taken.
  if exists (
    select 1
    from app.sending_inboxes as inbox_row
    where inbox_row.sending_domain_id = domain_record.id
      and inbox_row.local_part = normalized_local_part
  ) then
    return query select 'local_part_taken'::text, null::uuid, null::uuid;
    return;
  end if;

  -- The connection is copied from the domain so the mailbox is addressable by
  -- `app.messages` from its first send; the mapping arrives with the sync once
  -- the provider has created the account. Warm-up has not started, so there is
  -- no clock, no score and no provider-reported cap. Slow ramp is written on
  -- explicitly rather than left to the column default, because PRD V1-OUT-5
  -- requires it enabled.
  insert into app.sending_inboxes (
    id, sending_domain_id, company_id, local_part, email,
    first_name, last_name, signature_text,
    warmup_status, warmup_enabled, slow_ramp_enabled, provider_connection_id
  )
  values (
    new_inbox_id,
    domain_record.id,
    domain_record.company_id,
    normalized_local_part,
    (normalized_local_part || '@' || domain_record.domain_name::text)::extensions.citext,
    pg_catalog.btrim(p_first_name),
    pg_catalog.btrim(p_last_name),
    pg_catalog.btrim(p_signature_text),
    'not_started'::app.inbox_warmup_status,
    true,
    true,
    domain_record.provider_connection_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  )
  values (
    new_event_id,
    'sending_inbox',
    new_inbox_id,
    'provena/role-sending.mailbox.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_event_id,
      'companyId', domain_record.company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_inbox_id
    ),
    1,
    p_idempotency_key,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'role_sending.mailbox_added',
    'sending_inbox',
    new_inbox_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'sendingDomainId', domain_record.id,
      'domainStatus', domain_record.status,
      'warmupStatus', 'not_started',
      'liveInboxCount', live_inbox_count + 1
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'added'::text, new_inbox_id, new_event_id;
end
$function$;

comment on function private.add_role_sending_mailbox(
  uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
) is
  'Adds one not_started mailbox to a Role''s already-ordered domain and appends the provena/role-sending.mailbox.requested.v1 outbox row that later orders it as an extra provider account. Refused while the domain is requested, failed or retired, at three live mailboxes, and for a taken local part; contacts no provider.';

revoke all privileges on function
  private.add_role_sending_mailbox(
    uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
  )
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.add_role_sending_mailbox(
    uuid, uuid, uuid, extensions.citext, text, text, text, text, uuid
  )
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904040000', '20260827114317', null);

reset search_path;
reset role;

commit;
