begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- The A2 Role Brain slices introduced the outbox dispatch functions pinned to
-- their two event names. The dispatcher is shared infrastructure, so the pin
-- moves out of SQL: the caller passes the registry it validates against and the
-- database checks only that the list is well formed. Signatures are unchanged,
-- so the worker-only grants issued with the originals survive the replacement.
create or replace function private.claim_outbox_events(
  batch_size integer,
  lease_seconds integer,
  worker_id text,
  claim_token uuid,
  dispatchable_event_types text[]
)
returns table (
  id uuid, event_type text, payload_json jsonb,
  payload_schema_version integer, correlation_id uuid, causation_id uuid,
  attempt_count integer, first_eligible_at timestamptz,
  returned_claim_token uuid, lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  expired_event_id uuid;
begin
  -- The list must be a non-empty set of distinct registry-shaped names. The
  -- database does not know the registry; it refuses a list that could not have
  -- come from one, so an empty or malformed allowlist cannot silently claim
  -- nothing or claim rows no consumer validates.
  if batch_size is null or batch_size < 1 or batch_size > 50
    or lease_seconds is distinct from 300
    or worker_id is null
    or worker_id !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'
    or claim_token is null
    or dispatchable_event_types is null
    or coalesce(pg_catalog.cardinality(dispatchable_event_types), 0) < 1
    or exists (
      select 1
      from pg_catalog.unnest(dispatchable_event_types) as name(value)
      where name.value is null
        or name.value !~ '^provena/[a-z0-9-]+(\.[a-z0-9-]+)*\.v[0-9]+$'
    )
    or (
      select pg_catalog.count(distinct name.value)
      from pg_catalog.unnest(dispatchable_event_types) as name(value)
    ) <> pg_catalog.cardinality(dispatchable_event_types) then
    raise exception using errcode = '22023',
      message = 'Outbox claim input is invalid.';
  end if;
  for expired_event_id in
    select event_row.id from app.outbox_events as event_row
    where event_row.event_type = any (dispatchable_event_types)
      and (event_row.status = 'pending'::app.work_status or (
        event_row.status = 'processing'::app.work_status
        and event_row.lease_expires_at <= pg_catalog.transaction_timestamp()
      ))
      and event_row.first_eligible_at <=
        pg_catalog.transaction_timestamp() - interval '24 hours'
    order by event_row.first_eligible_at, event_row.created_at, event_row.id
    for update skip locked limit batch_size
  loop
    insert into app.operator_tasks (type, status, dedupe_key)
    values ('provider_failure', 'open', 'outbox_event:' || expired_event_id::text)
    on conflict (dedupe_key) where status = 'open' do nothing;
    update app.outbox_events as event_row
    set status = 'dead_lettered'::app.work_status,
      claimed_by = null, claim_token = null, lease_expires_at = null,
      last_error_code = 'outbox_eligibility_window_exhausted'
    where event_row.id = expired_event_id;
  end loop;
  return query
  with claimable as (
    select event_row.id from app.outbox_events as event_row
    where event_row.event_type = any (dispatchable_event_types)
      and ((event_row.status = 'pending'::app.work_status
        and event_row.available_at <= pg_catalog.transaction_timestamp()) or (
        event_row.status = 'processing'::app.work_status
        and event_row.lease_expires_at <= pg_catalog.transaction_timestamp()
      ))
      and event_row.first_eligible_at >
        pg_catalog.transaction_timestamp() - interval '24 hours'
    order by event_row.available_at, event_row.created_at, event_row.id
    for update skip locked limit batch_size
  ), claimed as (
    update app.outbox_events as event_row
    set status = 'processing'::app.work_status, claimed_by = worker_id,
      claim_token = claim_outbox_events.claim_token,
      lease_expires_at = pg_catalog.transaction_timestamp()
        + pg_catalog.make_interval(secs => lease_seconds)
    from claimable where event_row.id = claimable.id returning event_row.*
  )
  select claimed.id, claimed.event_type, claimed.payload_json,
    claimed.payload_schema_version, claimed.correlation_id,
    claimed.causation_id, claimed.attempt_count, claimed.first_eligible_at,
    claimed.claim_token, claimed.lease_expires_at
  from claimed order by claimed.available_at, claimed.created_at, claimed.id;
end
$function$;

-- The claim token, the `processing` status and the live lease are the whole
-- guard: a row this worker holds is a row it may finalize, whatever its event.
create or replace function private.mark_outbox_published(
  p_id uuid, p_claim_token uuid, p_external_event_id uuid, p_now timestamptz
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.outbox_events%rowtype;
begin
  if p_id is null or p_claim_token is null
    or p_external_event_id is distinct from p_id or p_now is null then
    raise exception using errcode = '22023',
      message = 'Outbox publication identity is invalid.';
  end if;
  select event_row.* into target from app.outbox_events as event_row
  where event_row.id = p_id for update;
  if target.id is null
    or target.status <> 'processing'::app.work_status
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text;
    return;
  end if;
  update app.outbox_events as event_row
  set status = 'succeeded'::app.work_status,
    published_at = pg_catalog.transaction_timestamp(),
    last_attempt_at = pg_catalog.transaction_timestamp(),
    claimed_by = null, claim_token = null, lease_expires_at = null,
    last_error_code = null
  where event_row.id = target.id;
  return query select 'finalized'::text;
end
$function$;

create or replace function private.fail_outbox_event(
  p_id uuid, p_claim_token uuid, p_error_code text, p_now timestamptz,
  p_attempt_count integer, p_decision text, p_available_at timestamptz,
  p_reason text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.outbox_events%rowtype;
begin
  if p_id is null or p_claim_token is null
    or p_error_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'
    or p_now is null or p_attempt_count is null or p_attempt_count < 1
    or p_decision not in ('retry', 'dead_letter')
    or (p_decision = 'retry' and (
      p_available_at is null or p_reason is not null or p_available_at <= p_now
    ))
    or (p_decision = 'dead_letter' and (
      p_available_at is not null or p_reason not in (
        'outbox_attempt_budget_exhausted',
        'outbox_eligibility_window_exhausted', 'outbox_permanent_failure'
      )
    )) then
    raise exception using errcode = '22023',
      message = 'Outbox failure input is invalid.';
  end if;
  select event_row.* into target from app.outbox_events as event_row
  where event_row.id = p_id for update;
  if target.id is null
    or target.status <> 'processing'::app.work_status
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text;
    return;
  end if;
  -- The retry plan is computed in the domain layer; the database enforces it.
  if p_attempt_count is distinct from target.attempt_count + 1
    or (p_decision = 'retry' and (
      p_available_at < target.first_eligible_at
      or p_available_at > target.first_eligible_at + interval '24 hours'
    )) then
    raise exception using errcode = '22023',
      message = 'Outbox failure plan is invalid.';
  end if;
  if p_decision = 'dead_letter' then
    insert into app.operator_tasks (type, status, dedupe_key)
    values ('provider_failure', 'open', 'outbox_event:' || target.id::text)
    on conflict (dedupe_key) where status = 'open' do nothing;
    update app.outbox_events as event_row
    set status = 'dead_lettered'::app.work_status,
      attempt_count = p_attempt_count,
      last_attempt_at = pg_catalog.transaction_timestamp(),
      claimed_by = null, claim_token = null, lease_expires_at = null,
      last_error_code = p_error_code
    where event_row.id = target.id;
  else
    update app.outbox_events as event_row
    set status = 'pending'::app.work_status, available_at = p_available_at,
      attempt_count = p_attempt_count,
      last_attempt_at = pg_catalog.transaction_timestamp(),
      claimed_by = null, claim_token = null, lease_expires_at = null,
      last_error_code = p_error_code
    where event_row.id = target.id;
  end if;
  return query select 'finalized'::text;
end
$function$;

-- A worker-side alert for anything the dispatcher or a provider workflow needs
-- an operator to look at. `app.operator_tasks` carries no subject or reason
-- column yet, so the subject and reason are validated (a reason code cannot
-- carry free text, and therefore cannot carry personal data) and the dedupe key
-- is the identity: one open task per key, and a repeat returns the open task
-- rather than a second row. `role_request_alert` is refused because that type
-- requires a `role_request_id` this function does not take. A2's narrower
-- `raise_operator_alert` stays for its existing callers.
create function private.raise_operator_task(
  p_type text,
  p_dedupe_key text,
  p_subject_type text,
  p_subject_id uuid,
  p_reason_code text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id uuid;
begin
  if p_type is null
    or p_type not in (
      'post_approval_intro', 'pending_client_chase', 'manual_triage',
      'provider_failure'
    )
    or p_dedupe_key is null
    or pg_catalog.btrim(p_dedupe_key) = ''
    or pg_catalog.length(p_dedupe_key) > 200
    or p_subject_type is null
    or p_subject_type not in (
      'outbox_event', 'provider_effect', 'sending_domain', 'sending_inbox'
    )
    or p_subject_id is null
    or p_reason_code is null
    or p_reason_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Operator task input is invalid.';
  end if;
  insert into app.operator_tasks (type, status, dedupe_key)
  values (p_type, 'open', p_dedupe_key)
  on conflict (dedupe_key) where status = 'open' do nothing
  returning app.operator_tasks.id into task_id;
  if task_id is null then
    select task_row.id into task_id
    from app.operator_tasks as task_row
    where task_row.dedupe_key = p_dedupe_key
      and task_row.status = 'open';
  end if;
  return task_id;
end
$function$;

-- The setup event now carries the registered name and the registry envelope, so
-- the shared dispatcher can validate and publish it. The outbox id is generated
-- before the insert so the payload's `outboxEventId` is the row's own id. The
-- mailbox ids are not in the payload; the consumer loads them by domain.
create or replace function private.setup_role_sending(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_domain_name extensions.citext,
  p_inboxes jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  sending_domain_id uuid,
  campaign_id uuid,
  outbox_event_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  existing_event app.outbox_events%rowtype;
  new_domain_id uuid := pg_catalog.gen_random_uuid();
  new_campaign_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_event_id uuid := pg_catalog.gen_random_uuid();
  inbox_count integer;
  created_inbox_ids uuid[];
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or p_correlation_id is null
    or p_domain_name is null
    or p_inboxes is null
    or pg_catalog.jsonb_typeof(p_inboxes) <> 'array'
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Re-running the same confirmation returns the first result rather than
  -- ordering a second domain. The outbox key is the identity of the intent.
  select event_row.*
  into existing_event
  from app.outbox_events as event_row
  where event_row.idempotency_key = p_idempotency_key;

  if existing_event.id is not null then
    if existing_event.event_type <> 'provena/role-sending.setup.requested.v1' then
      return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
      return;
    end if;
    return query
    select
      'already_set_up'::text,
      existing_event.aggregate_id,
      (
        select campaign_row.id
        from app.campaigns as campaign_row
        where campaign_row.role_id = p_role_id
      ),
      existing_event.id;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- A Role owns one domain, so a Role that has one has nothing to set up.
  if exists (
    select 1
    from app.sending_domains as domain_row
    where domain_row.role_id = p_role_id
      and domain_row.retired_at is null
  ) then
    return query
    select 'role_already_set_up'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select pg_catalog.count(*)::integer into inbox_count
  from pg_catalog.jsonb_array_elements(p_inboxes) as entry;

  if inbox_count < 1 then
    return query select 'inbox_required'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if inbox_count > 3 then
    return query select 'too_many_inboxes'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  -- Every entry must name a person. A blank display name would produce mail
  -- from nobody, which the column check refuses anyway; refusing here names the
  -- problem instead of raising a constraint violation the caller must decode.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_inboxes) as entry
    where coalesce(pg_catalog.btrim(entry.value ->> 'localPart'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'senderDisplayName'), '') = ''
      or coalesce(pg_catalog.btrim(entry.value ->> 'signatureText'), '') = ''
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  if exists (
    select 1
    from app.sending_domains as domain_row
    where domain_row.domain_name = p_domain_name
  ) then
    return query
    select 'domain_already_ordered'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  insert into app.sending_domains (
    id, company_id, role_id, domain_name, status, ordered_at, created_by_member_id
  )
  values (
    new_domain_id,
    role_record.company_id,
    p_role_id,
    p_domain_name,
    'requested'::app.domain_status,
    pg_catalog.transaction_timestamp(),
    p_actor_member_id
  );

  -- Warm-up has not started, so there is no clock, no health score and no
  -- provider-reported cap. Slow ramp is written on explicitly rather than left
  -- to the column default, because PRD V1-OUT-5 requires it enabled.
  insert into app.sending_inboxes (
    sending_domain_id, company_id, local_part, email,
    sender_display_name, signature_text,
    warmup_status, warmup_enabled, slow_ramp_enabled
  )
  select
    new_domain_id,
    role_record.company_id,
    pg_catalog.btrim(entry.value ->> 'localPart'),
    (
      pg_catalog.btrim(entry.value ->> 'localPart')
      || '@' || p_domain_name::text
    )::extensions.citext,
    pg_catalog.btrim(entry.value ->> 'senderDisplayName'),
    pg_catalog.btrim(entry.value ->> 'signatureText'),
    'not_started'::app.inbox_warmup_status,
    true,
    true
  from pg_catalog.jsonb_array_elements(p_inboxes) as entry;

  select pg_catalog.array_agg(inbox_row.id order by inbox_row.local_part collate pg_catalog."C")
  into created_inbox_ids
  from app.sending_inboxes as inbox_row
  where inbox_row.sending_domain_id = new_domain_id;

  select campaign_row.id into new_campaign_id
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  -- The campaign version carries the sequence only. Who the mail comes from is
  -- a property of the mailbox it leaves through.
  if new_campaign_id is null then
    new_campaign_id := pg_catalog.gen_random_uuid();

    insert into app.campaigns (
      id, company_id, role_id, status, current_version_id, created_by_member_id
    )
    values (
      new_campaign_id, role_record.company_id, p_role_id,
      'draft'::app.campaign_status, new_version_id, p_actor_member_id
    );

    insert into app.campaign_versions (
      id, campaign_id, company_id, version_number, schema_version, created_by_member_id
    )
    values (
      new_version_id, new_campaign_id, role_record.company_id, 1, 1, p_actor_member_id
    );
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  )
  values (
    new_event_id,
    'sending_domain',
    new_domain_id,
    'provena/role-sending.setup.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_event_id,
      'companyId', role_record.company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_domain_id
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
    'role_sending.set_up',
    'sending_domain',
    new_domain_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'status', 'requested',
      'inboxCount', pg_catalog.array_length(created_inbox_ids, 1)
    ),
    pg_catalog.transaction_timestamp()
  );

  return query
  select 'set_up'::text, new_domain_id, new_campaign_id, new_event_id;
end
$function$;

-- Rows written under the bare legacy names are not registered and never will
-- be: their payload is immutable by trigger, so they cannot be renamed in place,
-- and a generalized dispatcher would only dead-letter them with an operator
-- task. No production row exists; local and CI rows are disposable fixtures.
delete from app.outbox_events
where event_type in ('role_sending.setup_requested', 'sending_domain.order_requested');

revoke all privileges on function
  private.raise_operator_task(text, text, text, uuid, text),
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.raise_operator_task(text, text, text, uuid, text)
to provena_worker;

grant execute on function
  private.setup_role_sending(uuid, uuid, uuid, extensions.citext, jsonb, text, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260903000639', '20260827114317', null);

reset search_path;
reset role;

commit;
