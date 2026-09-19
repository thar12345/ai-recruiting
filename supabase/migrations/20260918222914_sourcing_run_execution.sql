begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- F6: one bounded search, persisted candidates, a real results table
-- ---------------------------------------------------------------------------

-- PRO-256. `app.sourcing_runs` and `app.sourcing_run_results` are the same
-- precreated empty shells F2 left (20260917042941 restored their exact
-- baseline column set): a table existing did not make this live. This
-- migration adds three columns request_sourcing_run needs -- the job it
-- owns, the correlation it was requested under, and the credits a completed
-- or failed run spent -- and one keyset/idempotency index on results. No new
-- table.
--
-- Never-retry rule: `execute-sourcing-run-v1` runs with no Inngest retry
-- budget, because the paid `POST /person/search` call must never be issued
-- twice for the same run. `claim_sourcing_run` moves pending -> processing
-- only; a processing job whose lease has expired is never reclaimed here --
-- claim (finding that job again), dead_letter_sourcing_run (the worker's own
-- onFailure), or a later request's lazy recovery are the only three doors
-- that settle it failed, and all three write the same terminal state so
-- whichever reaches it first wins.

-- app.sourcing_runs has never had a writer (F6 is the first), so these two
-- NOT NULL columns can be added directly with no backfill and no default.
alter table app.sourcing_runs
  add column credits_used_milli bigint,
  add column job_run_id uuid not null,
  add column correlation_id uuid not null;

alter table app.sourcing_runs
  add constraint sourcing_runs_credits_check check (
    credits_used_milli is null or credits_used_milli >= 0
  ),
  add constraint sourcing_runs_job_run_id_key unique (job_run_id),
  add constraint sourcing_runs_job_run_id_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  add constraint sourcing_runs_failure_code_check check (
    failure_code is null or failure_code in (
      'configuration_unavailable',
      'provider_authentication_failed',
      'provider_credits_exhausted',
      'provider_not_entitled',
      'provider_rate_limited',
      'provider_invalid_request',
      'provider_unavailable',
      'provider_timeout',
      'provider_response_invalid',
      'sourcing_search_outcome_unknown',
      'sourcing_run_spec_invalid',
      'workflow_retries_exhausted'
    )
  ),
  add constraint sourcing_runs_failure_code_status_check check (
    (status = 'failed'::app.run_status) = (failure_code is not null)
  );

comment on column app.sourcing_runs.credits_used_milli is
  'Milli-credits the provider search reported spent. Null means unknown -- an ambiguous or unresolved outcome that never confirmed a debit.';
comment on column app.sourcing_runs.job_run_id is
  'The one job_runs row execute-sourcing-run-v1 claims for this run. Unique: a run and its worker attempt are the same lifecycle.';
comment on column app.sourcing_runs.correlation_id is
  'The request''s correlation id, carried onto the outbox row and the worker''s claim so a run''s whole path can be traced.';

-- The keyset the results page pages on, and the idempotency key a replayed
-- chunk write is fenced by: a chunk retried after a crash re-inserts nothing,
-- because every row it carries already exists at its own provider_rank.
create unique index sourcing_run_results_run_provider_rank_key
  on app.sourcing_run_results (sourcing_run_id, provider_rank);

comment on index app.sourcing_run_results_run_provider_rank_key is
  'The results page''s keyset and persist_sourcing_run_chunk''s idempotency fence: a replayed chunk write finds every row already at its provider_rank and writes nothing twice.';

-- ---------------------------------------------------------------------------
-- Requesting a run
-- ---------------------------------------------------------------------------

-- Locks roles (share), then role_brains (share), then strategies (for
-- update) -- the same order and the same app.strategies row lock
-- set_sourcing_strategy_approval takes, so a run request and an approval
-- withdraw serialize against each other rather than racing.
create function private.request_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  active_run_id uuid;
  active_run_job_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  request_hash text;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if p_role_id is null
    or p_version_id is null
    or p_batch_size is null
    or p_batch_size not in (100, 200, 300, 400, 500)
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query) <> 'object')
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_run:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_run:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id,
      company_record.id,
      true,
      -- A replay's outbox row, if it still exists, was already dispatched
      -- or is already due its own periodic sweep; there is no new event to
      -- wake for.
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null
    or strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid;
    return;
  end if;

  -- One active crust_search run per Role. A stale one -- a job that never
  -- got claimed, or a claimed one whose lease has silently expired -- is
  -- recovered here rather than left to block every future request; a
  -- genuinely live one is reported as run_active.
  select run_row.id, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_run_id, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for update of run_row, job_row;

  if active_run_id is not null then
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_run_job_id;

    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = active_run_id;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  -- job_runs first: sourcing_runs.job_run_id references it.
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, requested_by_member_id, job_run_id,
    correlation_id
  ) values (
    new_run_id, role_record.id, next_run_number, 'crust_search'::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    p_batch_size, 'queued'::app.run_status, p_provider_query,
    p_actor_member_id, new_job_id, p_correlation_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    'provena/sourcing-run.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-run.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  -- The compiled filters are client-confidential; the audit records that a
  -- run was requested and never what it searches for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_requested', 'sourcing_run', new_run_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'jobId', new_job_id,
      'batchSize', p_batch_size, 'runNumber', next_run_number
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id, 'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_run_id, new_job_id, next_run_number,
    role_record.id, company_record.id, false, new_outbox_id;
end
$function$;

comment on function private.request_sourcing_run(
  uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid
) is
  'Requests one bounded provider search: writes the run, its job run and one outbox row atomically and contacts no provider. Refuses a Role Brain or strategy that is not approved-and-current, a stale lock/version, and a second run while one is genuinely active, recovering a stale one first.';

-- ---------------------------------------------------------------------------
-- Internal: settle a run and its job failed. Never granted to any runtime
-- role -- callable only from another provena_migrator-owned function in this
-- file, following `apply_reply_stop_cascade`'s "no runtime role can call it
-- directly" shape.
-- ---------------------------------------------------------------------------

create function private.settle_sourcing_run_failed(
  p_job_id uuid,
  p_run_id uuid,
  p_failure_code text,
  p_credits_used_milli bigint
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  update app.job_runs as job_row
  set status = 'failed'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_failure_code,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_id;

  update app.sourcing_runs as run_row
  set status = 'failed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    failure_code = p_failure_code,
    credits_used_milli = coalesce(p_credits_used_milli, run_row.credits_used_milli)
  where run_row.id = p_run_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Claiming a run
-- ---------------------------------------------------------------------------

-- Worker-only. Moves pending -> processing under a 180-second lease and an
-- exact claim token, and never reclaims a processing job whose lease has
-- expired: the paid search call may already have been dispatched for that
-- attempt, so this settles it failed (abandoned) instead of trying again.
create function private.claim_sourcing_run(p_job_id uuid)
returns table (
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  requested_batch_size smallint,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  admission jsonb;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '180 seconds';
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-run-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::smallint, null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::smallint, null::jsonb, null::uuid,
      null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::smallint, null::jsonb, null::uuid,
      job_record.lease_expires_at;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if job_record.status = 'processing'::app.work_status then
    -- The lease is null or expired: the prior attempt may already have
    -- dispatched the paid call, so this is settled failed rather than
    -- reclaimed.
    perform private.settle_sourcing_run_failed(
      job_record.id, run_record.id, 'workflow_retries_exhausted', null
    );
    return query select 'abandoned'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::smallint, null::jsonb, null::uuid,
      null::timestamptz;
    return;
  end if;

  if run_record.id is null or run_record.status <> 'queued'::app.run_status
  then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::smallint, null::jsonb, null::uuid,
      null::timestamptz;
    return;
  end if;

  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = job_record.id;

  update app.sourcing_runs as run_row
  set status = 'running'::app.run_status,
    started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
  where run_row.id = run_record.id;

  -- p_consume=true: this is the one call per run permitted to actually
  -- debit the account-wide token pace. `waiting` means a discovery probe or
  -- another endpoint currently owns the pace budget; the run fails closed
  -- rather than calling the provider late or out of turn.
  admission := private.admit_crust_token_rate(job_record.id, 'search', null, true);
  if admission ->> 'outcome' <> 'admitted' then
    perform private.settle_sourcing_run_failed(
      job_record.id, run_record.id, 'provider_rate_limited', null
    );
    return query select 'rate_limited'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::smallint, null::jsonb, null::uuid,
      null::timestamptz;
    return;
  end if;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  return query
  select 'claimed'::text, job_record.id, run_record.id, run_record.role_id,
    role_row.company_id, run_record.requested_batch_size,
    version_record.filters_json, new_claim_token, new_lease_expires_at
  from app.roles as role_row
  where role_row.id = run_record.role_id;
end
$function$;

comment on function private.claim_sourcing_run(uuid) is
  'Worker-only claim: a 180-second leased, claim-token-fenced attempt to run one search. Never reclaims an expired processing job -- it settles that run failed (abandoned) instead, because the paid call it guarded may already have been dispatched.';

-- ---------------------------------------------------------------------------
-- Persisting one chunk of normalized rows
-- ---------------------------------------------------------------------------

-- Worker-only, at most 100 rows, fenced by the exact claim token and a live
-- lease, extending the lease on every call so a long search response's
-- several chunks do not starve their own lease. Idempotent per row on
-- (sourcing_run_id, provider_rank): a replayed chunk finds every row already
-- there and does no further work for it.
create function private.persist_sourcing_run_chunk(
  p_job_id uuid,
  p_claim_token uuid,
  p_rows jsonb
)
returns table (
  outcome text,
  persisted_count integer,
  identity_conflict_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  connection_id_value uuid;
  row_value jsonb;
  provider_rank_value integer;
  provider_person_id_value text;
  linkedin_normalized_value text;
  first_name_value text;
  last_name_value text;
  full_name_value text;
  headline_value text;
  title_value text;
  company_name_value text;
  photo_url_value text;
  profile_json_value jsonb;
  checksum_value text;
  external_profile_id_value text;
  already_persisted boolean;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_id_value uuid;
  existing_candidacy_id uuid;
  candidacy_id_value uuid;
  suppression_id_value uuid;
  eligibility_value text;
  exclusion_reason_value text;
  opened_outcome text;
  opened_candidacy_id uuid;
  result_id_value uuid;
  observed_at_value timestamptz;
  persisted_delta integer := 0;
  identity_conflict_delta integer := 0;
begin
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array'
    or pg_catalog.jsonb_array_length(p_rows) = 0
    or pg_catalog.jsonb_array_length(p_rows) > 100
  then
    raise exception using errcode = '22023',
      message = 'Sourcing run chunk must carry between one and one hundred rows.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::integer, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
  then
    return query select 'stale'::text, null::integer, null::integer;
    return;
  end if;

  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '180 seconds'
  where job_row.id = job_record.id;

  insert into app.provider_connections (
    provider, scope_type, scope_key, display_name, status, config_json,
    capabilities_json
  ) values (
    'crust', 'global', 'global', 'Crust Data', 'pending'::app.connection_status,
    '{}'::jsonb, '{}'::jsonb
  )
  on conflict (provider, scope_type, scope_key) do nothing;

  select connection_row.id into connection_id_value
  from app.provider_connections as connection_row
  where connection_row.provider = 'crust'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global';

  observed_at_value := pg_catalog.transaction_timestamp();

  for row_value in select value from pg_catalog.jsonb_array_elements(p_rows)
  loop
    provider_rank_value := (row_value ->> 'providerRank')::integer;
    provider_person_id_value := row_value ->> 'providerPersonId';
    linkedin_normalized_value := row_value ->> 'linkedinUrl';
    first_name_value := row_value ->> 'firstName';
    last_name_value := row_value ->> 'lastName';
    full_name_value := row_value ->> 'fullName';
    headline_value := row_value ->> 'headline';
    title_value := row_value ->> 'currentTitle';
    company_name_value := row_value ->> 'currentCompanyName';
    photo_url_value := row_value ->> 'photoUrl';
    profile_json_value := row_value -> 'profileJson';
    checksum_value := row_value ->> 'contentChecksum';

    if provider_rank_value is null or provider_rank_value <= 0
      or full_name_value is null or pg_catalog.btrim(full_name_value) = ''
      or profile_json_value is null or checksum_value is null
      or (provider_person_id_value is null and linkedin_normalized_value is null)
    then
      raise exception using errcode = '22023',
        message = 'Sourcing run chunk row is missing a required field.';
    end if;

    select exists (
      select 1 from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_record.id
        and result_row.provider_rank = provider_rank_value
    ) into already_persisted;

    if already_persisted then
      continue;
    end if;

    provider_identifier := null;
    if provider_person_id_value is not null then
      select identifier_row.* into provider_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_id_value
        and identifier_row.normalized_value = provider_person_id_value
      for update;
    end if;

    network_identifier := null;
    if linkedin_normalized_value is not null then
      select identifier_row.* into network_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value = linkedin_normalized_value
      for update;
    end if;

    if provider_identifier.id is not null and network_identifier.id is not null
      and provider_identifier.person_id <> network_identifier.person_id
    then
      identity_conflict_delta := identity_conflict_delta + 1;
      continue;
    end if;

    person_id_value := coalesce(provider_identifier.person_id, network_identifier.person_id);

    if person_id_value is null then
      person_id_value := pg_catalog.gen_random_uuid();
      insert into app.people (
        id, first_name, last_name, full_name, current_headline,
        current_company_name, current_title, photo_url
      ) values (
        person_id_value, first_name_value, last_name_value, full_name_value,
        headline_value, company_name_value, title_value, photo_url_value
      );
    else
      perform 1 from app.people where id = person_id_value for update;
    end if;

    if provider_person_id_value is not null and provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_id_value,
        provider_person_id_value, provider_person_id_value, true,
        observed_at_value, observed_at_value
      );
    end if;

    if linkedin_normalized_value is not null and network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value, true, observed_at_value, observed_at_value
      );
    end if;

    external_profile_id_value := coalesce(
      provider_person_id_value,
      'linkedin:' || pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(coalesce(linkedin_normalized_value, ''), 'UTF8'),
          'sha256'
        ), 'hex'
      )
    );

    insert into app.person_profile_snapshots (
      person_id, provider_connection_id, external_profile_id,
      profile_schema_version, first_name, last_name, full_name,
      current_headline, current_company_name, current_title, country_code,
      photo_url, evidence_scope, profile_json, content_checksum, observed_at
    ) values (
      person_id_value, connection_id_value, external_profile_id_value, 1,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, 'search',
      profile_json_value, checksum_value, observed_at_value
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    update app.people as person_row
    set first_name = coalesce(first_name_value, person_row.first_name),
      last_name = coalesce(last_name_value, person_row.last_name),
      full_name = full_name_value,
      current_headline = coalesce(headline_value, person_row.current_headline),
      current_company_name = coalesce(company_name_value, person_row.current_company_name),
      current_title = coalesce(title_value, person_row.current_title),
      photo_url = coalesce(photo_url_value, person_row.photo_url),
      current_profile_snapshot_id = (
        select snapshot_row.id from app.person_profile_snapshots as snapshot_row
        where snapshot_row.provider_connection_id = connection_id_value
          and snapshot_row.external_profile_id = external_profile_id_value
          and snapshot_row.content_checksum = checksum_value
      ),
      updated_at = observed_at_value
    where person_row.id = person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots as current_snapshot
          where current_snapshot.id = person_row.current_profile_snapshot_id
            and current_snapshot.observed_at <= observed_at_value
        )
      );

    -- Eligibility precedence: an existing Candidacy always wins (duplicate),
    -- then an active Company suppression (suppressed), and only then does
    -- this open a fresh one. Recent-contact checks stay out of scope (F7).
    -- result_id_value is generated fresh every iteration -- it must never
    -- carry a prior row's id into a branch that does not reassign it.
    -- sourcing_run_results_candidacy_check requires candidacy_id on the row
    -- itself only when this exact row is the one that opened it: a
    -- pre-existing or raced-open candidacy is recorded as a duplicate with
    -- candidacy_id left null, never re-pointed at someone else's row.
    result_id_value := pg_catalog.gen_random_uuid();
    candidacy_id_value := null;
    select candidacy_row.id into existing_candidacy_id
    from app.candidacies as candidacy_row
    where candidacy_row.role_id = run_record.role_id
      and candidacy_row.person_id = person_id_value
    for update;

    if existing_candidacy_id is not null then
      eligibility_value := 'duplicate';
      exclusion_reason_value := 'existing_candidacy';
    else
      suppression_id_value := private.find_person_suppression(
        (select role_row.company_id from app.roles as role_row where role_row.id = run_record.role_id),
        person_id_value
      );
      if suppression_id_value is not null then
        eligibility_value := 'suppressed';
        exclusion_reason_value := 'company_suppressed';
      else
        select opened.outcome, opened.candidacy_id
        into opened_outcome, opened_candidacy_id
        from private.open_candidacy(
          run_record.role_id, person_id_value, 'system'::app.actor_kind,
          null, null, null, null, 'sourcing_run_result', result_id_value,
          observed_at_value, run_record.correlation_id,
          pg_catalog.jsonb_build_object(
            'schemaVersion', 1, 'sourcingRunId', run_record.id
          )
        ) as opened;

        if opened_outcome = 'opened' then
          eligibility_value := 'eligible';
          exclusion_reason_value := null;
          candidacy_id_value := opened_candidacy_id;
        elsif opened_outcome = 'already_open' then
          eligibility_value := 'duplicate';
          exclusion_reason_value := 'existing_candidacy';
        else
          raise exception using errcode = '23514',
            message = 'Sourcing run result could not open its Candidacy.';
        end if;
      end if;
    end if;

    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, is_net_new,
      eligibility, exclusion_reason, review_disposition, created_at
    ) values (
      result_id_value, run_record.id,
      run_record.role_id, run_record.strategy_version_id, person_id_value,
      candidacy_id_value,
      (select snapshot_row.id from app.person_profile_snapshots as snapshot_row
        where snapshot_row.provider_connection_id = connection_id_value
          and snapshot_row.external_profile_id = external_profile_id_value
          and snapshot_row.content_checksum = checksum_value),
      provider_rank_value, eligibility_value = 'eligible', eligibility_value,
      exclusion_reason_value,
      case when eligibility_value = 'eligible' then 'pending' else 'not_reviewable' end,
      observed_at_value
    );

    persisted_delta := persisted_delta + 1;
  end loop;

  return query select 'persisted'::text, persisted_delta, identity_conflict_delta;
end
$function$;

comment on function private.persist_sourcing_run_chunk(uuid, uuid, jsonb) is
  'Worker-only, at most one hundred already-normalized rows per call. Idempotent per (sourcing_run_id, provider_rank): a replayed chunk re-derives the same identity and writes no row twice.';

-- ---------------------------------------------------------------------------
-- Completing and failing a run
-- ---------------------------------------------------------------------------

create function private.complete_sourcing_run(
  p_job_id uuid,
  p_claim_token uuid,
  p_returned_count integer,
  p_quarantined_count integer,
  p_credits_used_milli bigint
)
returns table (
  outcome text,
  run_id uuid,
  net_new_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  computed_net_new_count integer;
begin
  if p_returned_count is null or p_returned_count < 0
    or p_quarantined_count is null or p_quarantined_count < 0
    or (p_credits_used_milli is not null and p_credits_used_milli < 0)
  then
    raise exception using errcode = '22023',
      message = 'Sourcing run completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    select run_row.id, run_row.net_new_count into run_record.id, computed_net_new_count
    from app.sourcing_runs as run_row
    where run_row.job_run_id = job_record.id;
    return query select 'replayed'::text, run_record.id, computed_net_new_count;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text, null::uuid, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or run_record.status <> 'running'::app.run_status
    or job_record.status <> 'processing'::app.work_status
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  select pg_catalog.count(*)::integer into computed_net_new_count
  from app.sourcing_run_results as result_row
  where result_row.sourcing_run_id = run_record.id
    and result_row.is_net_new;

  update app.sourcing_runs as run_row
  set status = 'completed'::app.run_status,
    completed_at = pg_catalog.transaction_timestamp(),
    returned_count = p_returned_count,
    net_new_count = computed_net_new_count,
    qualified_count = 0,
    credits_used_milli = p_credits_used_milli
  where run_row.id = run_record.id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'returnedCount', p_returned_count,
      'quarantinedCount', p_quarantined_count,
      'netNewCount', computed_net_new_count
    )
  where job_row.id = job_record.id;

  return query select 'completed'::text, run_record.id, computed_net_new_count;
end
$function$;

comment on function private.complete_sourcing_run(uuid, uuid, integer, integer, bigint) is
  'Settles a run completed: net_new_count is derived from the persisted result rows themselves, never trusted from the worker. qualified_count stays zero -- scoring is F7.';

create function private.fail_sourcing_run(
  p_job_id uuid,
  p_claim_token uuid,
  p_failure_code text,
  p_credits_used_milli bigint
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
begin
  if p_failure_code is null or p_failure_code not in (
    'configuration_unavailable',
    'provider_authentication_failed',
    'provider_credits_exhausted',
    'provider_not_entitled',
    'provider_rate_limited',
    'provider_invalid_request',
    'provider_unavailable',
    'provider_timeout',
    'provider_response_invalid',
    'sourcing_search_outcome_unknown',
    'sourcing_run_spec_invalid'
  ) or (p_credits_used_milli is not null and p_credits_used_milli < 0) then
    raise exception using errcode = '22023',
      message = 'Sourcing run failure input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'replayed'::text;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'lease_expired'::text;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null or job_record.status <> 'processing'::app.work_status
  then
    return query select 'not_found'::text;
    return;
  end if;

  perform private.settle_sourcing_run_failed(
    job_record.id, run_record.id, p_failure_code, p_credits_used_milli
  );

  return query select 'failed'::text;
end
$function$;

comment on function private.fail_sourcing_run(uuid, uuid, text, bigint) is
  'Records a named, allow-listed terminal failure. execute-sourcing-run-v1 has no retry budget, so every failure this writes is terminal -- there is no retryable arm.';

create function private.dead_letter_sourcing_run(p_job_id uuid)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-run-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  update app.job_runs as job_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = 'workflow_retries_exhausted',
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_id;

  if run_record.id is not null
    and run_record.status in (
      'queued'::app.run_status, 'running'::app.run_status
    )
  then
    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = run_record.id;
  end if;

  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

comment on function private.dead_letter_sourcing_run(uuid) is
  'Terminalizes a run whose worker delivery is exhausted -- the sole writer of workflow_retries_exhausted outside a later request''s own lazy recovery. Idempotent: replays an already-settled job and waits on a genuinely live lease instead of racing it.';

-- ---------------------------------------------------------------------------
-- Reading a Role's strategy: the run placeholder is now a real newest run
-- ---------------------------------------------------------------------------

drop function private.load_sourcing_workspace(uuid, uuid, uuid);

create function private.load_sourcing_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_brain_approved boolean,
  strategy_id uuid,
  lock_version bigint,
  current_version_id uuid,
  latest_approved_version_id uuid,
  current_version_json jsonb,
  turns_json jsonb,
  latest_run_json jsonb,
  approval_json jsonb,
  run_active boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.role_id = p_role_id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  active_run := exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  );

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read: the Role''s current strategy version, its newest twenty chat turns, whether a search is currently active, who approved which version, and the newest crust_search run of any status.';

-- ---------------------------------------------------------------------------
-- The results page
-- ---------------------------------------------------------------------------

-- Web-only, stable: the newest **completed** run's summary plus a keyset page
-- of its results on `provider_rank`, in provider order. A run that is still
-- queued, running or failed contributes nothing here; `latest_run_json` above
-- is what reports its own status. Rows are aggregated into an array rather
-- than a temporary table, because this function is stable and read-only.
create function private.load_sourcing_run_results_page(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_after_rank integer,
  p_before_rank integer,
  p_limit integer
)
returns table (
  outcome text,
  run_id uuid,
  run_number integer,
  run_status app.run_status,
  requested_batch_size smallint,
  returned_count integer,
  net_new_count integer,
  failure_code text,
  run_created_at timestamptz,
  run_completed_at timestamptz,
  row_json jsonb,
  has_previous boolean,
  has_next boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_rows jsonb[];
  fetched_count integer;
  has_previous_value boolean;
  has_next_value boolean;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::jsonb,
      null::boolean, null::boolean;
    return;
  end if;

  if p_limit is null or p_limit not between 1 and 50
    or (p_after_rank is not null and p_before_rank is not null)
  then
    raise exception using errcode = '22023',
      message = 'Invalid sourcing run results page request.';
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::jsonb,
      null::boolean, null::boolean;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status = 'completed'::app.run_status
  order by run_row.run_number desc
  limit 1;

  if run_record.id is null then
    return query select 'no_completed_run'::text, null::uuid, null::integer,
      null::app.run_status, null::smallint, null::integer, null::integer,
      null::text, null::timestamptz, null::timestamptz, null::jsonb,
      null::boolean, null::boolean;
    return;
  end if;

  -- Fetch limit-plus-one rows deep in the scan direction the cursor implies,
  -- aggregated ascending. The probe row beyond the page, when present, is
  -- what proves a further page exists in that direction.
  if p_before_rank is not null then
    select pg_catalog.array_agg(probe.row_json order by probe.provider_rank asc),
      pg_catalog.count(*)
    into page_rows, fetched_count
    from (
      select
        pg_catalog.jsonb_build_object(
          'fullName', person_row.full_name,
          'currentTitle', person_row.current_title,
          'currentCompanyName', person_row.current_company_name,
          'headline', person_row.current_headline,
          'linkedinUrl', identifier_row.normalized_value,
          'eligibility', result_row.eligibility,
          'candidacyId', result_row.candidacy_id,
          'providerRank', result_row.provider_rank
        ) as row_json,
        result_row.provider_rank
      from app.sourcing_run_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id
      left join app.person_identifiers as identifier_row
        on identifier_row.person_id = result_row.person_id
        and identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
      where result_row.sourcing_run_id = run_record.id
        and result_row.provider_rank < p_before_rank
      order by result_row.provider_rank desc
      limit p_limit + 1
    ) as probe;

    fetched_count := coalesce(fetched_count, 0);
    has_previous_value := fetched_count > p_limit;
    has_next_value := true;
    -- Ascending order puts the furthest-from-cursor probe row first; that is
    -- the one to drop when a further previous page exists.
    if has_previous_value then
      page_rows := page_rows[2:fetched_count];
    end if;
  else
    select pg_catalog.array_agg(probe.row_json order by probe.provider_rank asc),
      pg_catalog.count(*)
    into page_rows, fetched_count
    from (
      select
        pg_catalog.jsonb_build_object(
          'fullName', person_row.full_name,
          'currentTitle', person_row.current_title,
          'currentCompanyName', person_row.current_company_name,
          'headline', person_row.current_headline,
          'linkedinUrl', identifier_row.normalized_value,
          'eligibility', result_row.eligibility,
          'candidacyId', result_row.candidacy_id,
          'providerRank', result_row.provider_rank
        ) as row_json,
        result_row.provider_rank
      from app.sourcing_run_results as result_row
      join app.people as person_row on person_row.id = result_row.person_id
      left join app.person_identifiers as identifier_row
        on identifier_row.person_id = result_row.person_id
        and identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
      where result_row.sourcing_run_id = run_record.id
        and (p_after_rank is null or result_row.provider_rank > p_after_rank)
      order by result_row.provider_rank asc
      limit p_limit + 1
    ) as probe;

    fetched_count := coalesce(fetched_count, 0);
    has_previous_value := p_after_rank is not null;
    has_next_value := fetched_count > p_limit;
    -- Ascending order puts the extra probe row last; drop it when present.
    if has_next_value then
      page_rows := page_rows[1:p_limit];
    end if;
  end if;

  if page_rows is null or pg_catalog.array_length(page_rows, 1) is null then
    return query select 'loaded'::text, run_record.id, run_record.run_number,
      run_record.status, run_record.requested_batch_size,
      run_record.returned_count, run_record.net_new_count,
      run_record.failure_code, run_record.created_at, run_record.completed_at,
      null::jsonb, has_previous_value, has_next_value;
    return;
  end if;

  return query
  select 'loaded'::text, run_record.id, run_record.run_number,
    run_record.status, run_record.requested_batch_size,
    run_record.returned_count, run_record.net_new_count,
    run_record.failure_code, run_record.created_at, run_record.completed_at,
    row_value, has_previous_value, has_next_value
  from pg_catalog.unnest(page_rows) as row_value;
end
$function$;

comment on function private.load_sourcing_run_results_page(
  uuid, uuid, uuid, integer, integer, integer
) is
  'The Sourcing tab''s results table: the newest completed crust_search run''s summary plus up to fifty rows keyset on provider_rank, in provider order. no_completed_run is an honest empty state, distinct from a completed run with zero eligible rows.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.request_sourcing_run(
    uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid
  ),
  private.load_sourcing_run_results_page(uuid, uuid, uuid, integer, integer, integer)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_sourcing_run(
    uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid
  ),
  private.load_sourcing_run_results_page(uuid, uuid, uuid, integer, integer, integer)
to provena_web;

revoke all privileges on function
  private.claim_sourcing_run(uuid),
  private.persist_sourcing_run_chunk(uuid, uuid, jsonb),
  private.complete_sourcing_run(uuid, uuid, integer, integer, bigint),
  private.fail_sourcing_run(uuid, uuid, text, bigint),
  private.dead_letter_sourcing_run(uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.claim_sourcing_run(uuid),
  private.persist_sourcing_run_chunk(uuid, uuid, jsonb),
  private.complete_sourcing_run(uuid, uuid, integer, integer, bigint),
  private.fail_sourcing_run(uuid, uuid, text, bigint),
  private.dead_letter_sourcing_run(uuid)
to provena_worker;

revoke all privileges on function
  private.settle_sourcing_run_failed(uuid, uuid, text, bigint)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.load_sourcing_workspace(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sourcing_workspace(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260918222914', '20260918180000', null);

reset search_path;
reset role;

commit;
