begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.start_company_brain_generation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_brain_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  brain_record app.company_brains%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  created_brain_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  request_hash text;
  prior_outcome text;
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if p_company_id is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update;

  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'action', 'legacy_start', 'companyId', company_record.id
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
    'company_brain_start:' || company_record.id::text,
    p_idempotency_key::text,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company_brain_start:' || company_record.id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  prior_outcome := idempotency_record.response_json ->> 'outcome';
  if idempotency_record.status = 'completed' and prior_outcome = 'created' then
    return query select
      'replayed'::text,
      (idempotency_record.response_json ->> 'companyBrainId')::uuid,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      true;
    return;
  elsif idempotency_record.status = 'failed'
    and prior_outcome = 'already_exists' then
    return query select 'already_exists'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id
  for update;

  if brain_record.id is not null and (
    brain_record.current_version_id is not null
    or exists (
      select 1 from app.job_runs as job_row
      where job_row.job_type = 'generate-company-brain-v1'
        and job_row.subject_type = 'company_brain'
        and job_row.subject_id = brain_record.id
    )
  ) then
    update app.idempotency_records as record_row
    set status = 'failed', response_json = '{"outcome":"already_exists"}'::jsonb,
      completed_at = pg_catalog.transaction_timestamp()
    where record_row.id = idempotency_record.id;
    return query select 'already_exists'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if brain_record.id is null then
    insert into app.company_brains (id, company_id)
    values (created_brain_id, company_record.id)
    returning * into brain_record;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id, 'company_brain', brain_record.id,
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', created_outbox_id,
      'companyId', company_record.id, 'roleId', null,
      'candidacyId', null, 'recordId', created_job_id
    ),
    1, 'company-brain.generate.legacy-start.v1:' || created_job_id::text,
    p_correlation_id
  );

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, workflow_outbox_event_id
  ) values (
    created_job_id, 'generate-company-brain-v1', 'interactive',
    'company_brain', brain_record.id, 'pending'::app.work_status, 1,
    'company-brain.legacy-start:' || created_job_id::text,
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id, 'companyBrainId', brain_record.id
    ),
    p_correlation_id, 'legacy_start', created_outbox_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'company_brain.generation_started', 'company_brain', brain_record.id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id, 'jobId', created_job_id,
      'outboxEventId', created_outbox_id, 'triggerKind', 'legacy_start'
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'job_run',
    resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'companyBrainId', brain_record.id,
      'jobId', created_job_id, 'outboxEventId', created_outbox_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, brain_record.id, created_job_id,
    created_outbox_id, false;
end
$function$;

create function private.retry_company_brain_generation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_lock_version bigint,
  p_expected_terminal_job_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_brain_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  brain_record app.company_brains%rowtype;
  terminal_job app.job_runs%rowtype;
  latest_job_id uuid;
  idempotency_record app.idempotency_records%rowtype;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  request_hash text;
  prior_outcome text;
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if p_company_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_expected_terminal_job_id is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = p_company_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update;

  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'action', 'manual_initial_retry', 'companyId', company_record.id,
          'expectedLockVersion', p_expected_lock_version,
          'expectedTerminalJobId', p_expected_terminal_job_id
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
    'company_brain_initial_retry:' || company_record.id::text,
    p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope =
      'company_brain_initial_retry:' || company_record.id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  prior_outcome := idempotency_record.response_json ->> 'outcome';
  if idempotency_record.status = 'completed' and prior_outcome = 'created' then
    return query select
      'replayed'::text,
      (idempotency_record.response_json ->> 'companyBrainId')::uuid,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      true;
    return;
  elsif idempotency_record.status = 'failed' and prior_outcome in (
    'active_job_exists', 'conflict', 'not_found', 'not_retryable'
  ) then
    return query select prior_outcome, null::uuid, null::uuid, null::uuid,
      false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id
  for update;

  if brain_record.id is null then
    prior_outcome := 'not_found';
  elsif brain_record.lock_version is distinct from p_expected_lock_version
    or brain_record.current_version_id is not null then
    prior_outcome := 'conflict';
  elsif exists (
    select 1 from app.job_runs as active_job
    where active_job.job_type = 'generate-company-brain-v1'
      and active_job.subject_type = 'company_brain'
      and active_job.subject_id = brain_record.id
      and active_job.status in ('pending', 'processing')
  ) then
    prior_outcome := 'active_job_exists';
  end if;

  if prior_outcome is null then
    select job_row.* into terminal_job
    from app.job_runs as job_row
    where job_row.id = p_expected_terminal_job_id
      and job_row.job_type = 'generate-company-brain-v1'
      and job_row.subject_type = 'company_brain'
      and job_row.subject_id = brain_record.id
    for update;

    select job_row.id into latest_job_id
    from app.job_runs as job_row
    where job_row.job_type = 'generate-company-brain-v1'
      and job_row.subject_type = 'company_brain'
      and job_row.subject_id = brain_record.id
    order by job_row.created_at desc, job_row.id desc
    limit 1;

    if terminal_job.id is null
      or terminal_job.id is distinct from latest_job_id
      or terminal_job.status not in (
        'failed'::app.work_status, 'dead_lettered'::app.work_status
      )
      or terminal_job.trigger_kind not in (
        'initial', 'legacy_start', 'manual_initial_retry'
      ) then
      prior_outcome := 'not_retryable';
    end if;
  end if;

  if prior_outcome is not null then
    update app.idempotency_records as record_row
    set status = 'failed',
      response_json = pg_catalog.jsonb_build_object('outcome', prior_outcome),
      completed_at = pg_catalog.transaction_timestamp()
    where record_row.id = idempotency_record.id;
    return query select prior_outcome, null::uuid, null::uuid, null::uuid,
      false;
    return;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'company_brain', brain_record.id,
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', terminal_job.workflow_outbox_event_id,
      'outboxEventId', created_outbox_id, 'companyId', company_record.id,
      'roleId', null, 'candidacyId', null, 'recordId', created_job_id
    ),
    1, 'company-brain.generate.manual-initial-retry.v1:'
      || created_job_id::text,
    p_correlation_id, terminal_job.workflow_outbox_event_id
  );

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, workflow_outbox_event_id
  ) values (
    created_job_id, 'generate-company-brain-v1', 'interactive',
    'company_brain', brain_record.id, 'pending'::app.work_status, 1,
    'company-brain.manual-initial-retry:' || created_job_id::text,
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id, 'companyBrainId', brain_record.id
    ),
    p_correlation_id, 'manual_initial_retry', created_outbox_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'company_brain.generation_retried', 'company_brain', brain_record.id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object('terminalJobId', terminal_job.id),
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id, 'jobId', created_job_id,
      'outboxEventId', created_outbox_id,
      'triggerKind', 'manual_initial_retry'
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'job_run',
    resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'companyBrainId', brain_record.id,
      'jobId', created_job_id, 'outboxEventId', created_outbox_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, brain_record.id, created_job_id,
    created_outbox_id, false;
end
$function$;

revoke all privileges on function
  private.start_company_brain_generation(uuid, uuid, uuid, uuid, uuid),
  private.retry_company_brain_generation(
    uuid, uuid, uuid, bigint, uuid, uuid, uuid
  )
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.start_company_brain_generation(uuid, uuid, uuid, uuid, uuid),
  private.retry_company_brain_generation(
    uuid, uuid, uuid, bigint, uuid, uuid, uuid
  )
to provena_web;

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260904010000', '20260827114317', null);

reset search_path;
reset role;

commit;
