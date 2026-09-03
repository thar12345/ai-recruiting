begin;

select plan(30);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260902230000'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'Company Brain recovery records an additive schema revision'
);

create temporary table expected_company_brain_recovery_functions (
  signature text primary key
) on commit drop;

insert into expected_company_brain_recovery_functions (signature)
values
  ('private.start_company_brain_generation(uuid,uuid,uuid,uuid,uuid)'),
  ('private.retry_company_brain_generation(uuid,uuid,uuid,bigint,uuid,uuid,uuid)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_company_brain_recovery_functions as expected
    join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.provolatile = 'v'
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  2,
  'both recovery commands are volatile empty-path migrator definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_company_brain_recovery_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_web', expected.signature, 'EXECUTE'
    )
  ),
  2,
  'the web runtime reaches both recovery commands'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_backup', 'provena_worker'
    ]) as role_names(role_name)
    cross join expected_company_brain_recovery_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches web recovery commands'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.job_runs', 'INSERT')
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.outbox_events', 'INSERT'
  )
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.company_brains', 'INSERT'
  ),
  'the web runtime receives no direct recovery-table writes'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000003001'),
  ('00000000-0000-4000-8000-000000003002');

set local role provena_migrator;

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values
  (
    '00000000-0000-4000-8000-000000003011',
    '00000000-0000-4000-8000-000000003001',
    'a3-recovery@example.com', 'A3 Recovery Member', 'active', null
  ),
  (
    '00000000-0000-4000-8000-000000003012',
    '00000000-0000-4000-8000-000000003002',
    'a3-recovery-revoked@example.com', null, 'revoked',
    '2026-09-02 00:00:00+00'
  );

insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id, archived_at
)
values
  (
    '00000000-0000-4000-8000-000000003021', 'Rootless Research',
    'rootless-research', 'active', 'UTC',
    '00000000-0000-4000-8000-000000003011', null
  ),
  (
    '00000000-0000-4000-8000-000000003022', 'Failed Research',
    'failed-research', 'active', 'UTC',
    '00000000-0000-4000-8000-000000003011', null
  ),
  (
    '00000000-0000-4000-8000-000000003023', 'Conflicted Research',
    'conflicted-research', 'active', 'UTC',
    '00000000-0000-4000-8000-000000003011', null
  );

insert into app.company_brains (id, company_id)
values
  (
    '00000000-0000-4000-8000-000000003031',
    '00000000-0000-4000-8000-000000003022'
  ),
  (
    '00000000-0000-4000-8000-000000003032',
    '00000000-0000-4000-8000-000000003023'
  );

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id,
  status, published_at
)
values
  (
    '00000000-0000-4000-8000-000000003041', 'company_brain',
    '00000000-0000-4000-8000-000000003031',
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', '00000000-0000-4000-8000-000000003043',
      'causationId', null,
      'outboxEventId', '00000000-0000-4000-8000-000000003041',
      'companyId', '00000000-0000-4000-8000-000000003022',
      'roleId', null, 'candidacyId', null,
      'recordId', '00000000-0000-4000-8000-000000003042'
    ),
    1, 'a3-recovery-terminal-one',
    '00000000-0000-4000-8000-000000003043',
    'succeeded', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000003051', 'company_brain',
    '00000000-0000-4000-8000-000000003032',
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', '00000000-0000-4000-8000-000000003053',
      'causationId', null,
      'outboxEventId', '00000000-0000-4000-8000-000000003051',
      'companyId', '00000000-0000-4000-8000-000000003023',
      'roleId', null, 'candidacyId', null,
      'recordId', '00000000-0000-4000-8000-000000003052'
    ),
    1, 'a3-recovery-terminal-two',
    '00000000-0000-4000-8000-000000003053',
    'succeeded', pg_catalog.transaction_timestamp()
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, completed_at, error_code,
  correlation_id, trigger_kind, workflow_outbox_event_id
)
values
  (
    '00000000-0000-4000-8000-000000003042',
    'generate-company-brain-v1', 'bulk', 'company_brain',
    '00000000-0000-4000-8000-000000003031', 'failed', 1,
    'a3-recovery-failed-one',
    '{"companyId":"00000000-0000-4000-8000-000000003022","companyBrainId":"00000000-0000-4000-8000-000000003031"}',
    pg_catalog.transaction_timestamp(), 'provider_refused',
    '00000000-0000-4000-8000-000000003043', 'initial',
    '00000000-0000-4000-8000-000000003041'
  ),
  (
    '00000000-0000-4000-8000-000000003052',
    'generate-company-brain-v1', 'bulk', 'company_brain',
    '00000000-0000-4000-8000-000000003032', 'failed', 1,
    'a3-recovery-failed-two',
    '{"companyId":"00000000-0000-4000-8000-000000003023","companyBrainId":"00000000-0000-4000-8000-000000003032"}',
    pg_catalog.transaction_timestamp(), 'provider_refused',
    '00000000-0000-4000-8000-000000003053', 'legacy_start',
    '00000000-0000-4000-8000-000000003051'
  );

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003012',
      '00000000-0000-4000-8000-000000003002',
      '00000000-0000-4000-8000-000000003021',
      '00000000-0000-4000-8000-000000003061',
      '00000000-0000-4000-8000-000000003071'
    )
  ),
  'actor_forbidden',
  'a revoked Member cannot start Company research'
);

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003002',
      '00000000-0000-4000-8000-000000003021',
      '00000000-0000-4000-8000-000000003062',
      '00000000-0000-4000-8000-000000003072'
    )
  ),
  'actor_forbidden',
  'a mismatched active-Member pair cannot start Company research'
);

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003099',
      '00000000-0000-4000-8000-000000003063',
      '00000000-0000-4000-8000-000000003073'
    )
  ),
  'not_found',
  'an unknown Company cannot start research'
);

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003021',
      '00000000-0000-4000-8000-000000003064',
      '00000000-0000-4000-8000-000000003074'
    )
  ),
  'created',
  'an active Member starts one rootless legacy Company research job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.company_brains
    where company_id = '00000000-0000-4000-8000-000000003021'
  ),
  1,
  'legacy start creates exactly one Company Brain root'
);

select ok(
  exists (
    select 1
    from app.company_brains as brain_row
    join app.job_runs as job_row on job_row.subject_id = brain_row.id
    where brain_row.company_id = '00000000-0000-4000-8000-000000003021'
      and job_row.job_type = 'generate-company-brain-v1'
      and job_row.subject_type = 'company_brain'
      and job_row.status = 'pending'
      and job_row.workload_lane = 'interactive'
      and job_row.trigger_kind = 'legacy_start'
      and job_row.execution_attempt_count = 0
      and brain_row.current_version_id is null
  ),
  'legacy start appends the exact pending initial-job shape'
);

select ok(
  exists (
    select 1
    from app.company_brains as brain_row
    join app.job_runs as job_row on job_row.subject_id = brain_row.id
    join app.outbox_events as event_row
      on event_row.id = job_row.workflow_outbox_event_id
    where brain_row.company_id = '00000000-0000-4000-8000-000000003021'
      and event_row.event_type =
        'provena/company-brain.generate.requested.v1'
      and event_row.aggregate_id = brain_row.id
      and event_row.payload_json ->> 'companyId' = brain_row.company_id::text
      and event_row.payload_json ->> 'recordId' = job_row.id::text
      and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
      and event_row.payload_json -> 'roleId' = 'null'::jsonb
      and event_row.payload_json -> 'candidacyId' = 'null'::jsonb
  ),
  'legacy start appends one strict IDs-only Company event'
);

select ok(
  exists (
    select 1 from app.audit_events as audit_row
    join app.company_brains as brain_row
      on brain_row.id = audit_row.resource_id
    where brain_row.company_id = '00000000-0000-4000-8000-000000003021'
      and audit_row.action = 'company_brain.generation_started'
      and audit_row.member_id = '00000000-0000-4000-8000-000000003011'
      and audit_row.before_json is null
      and not audit_row.after_json ?| array[
        'companyName', 'companyDomain', 'email', 'prompt', 'content'
      ]
  ),
  'legacy start audit is attributed and content-free'
);

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003021',
      '00000000-0000-4000-8000-000000003064',
      '00000000-0000-4000-8000-000000003074'
    )
  ),
  'replayed',
  'replaying a legacy start returns the original logical request'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.company_brains as brain_row
    join app.job_runs as job_row on job_row.subject_id = brain_row.id
    where brain_row.company_id = '00000000-0000-4000-8000-000000003021'
  ),
  1,
  'legacy-start replay appends no second job'
);

select is(
  (
    select outcome from private.start_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003021',
      '00000000-0000-4000-8000-000000003065',
      '00000000-0000-4000-8000-000000003075'
    )
  ),
  'already_exists',
  'a different start key cannot append work after a logical job exists'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003022', 0,
      '00000000-0000-4000-8000-000000003042',
      '00000000-0000-4000-8000-000000003066',
      '00000000-0000-4000-8000-000000003076'
    )
  ),
  'created',
  'an exact terminal initial failure appends a new bounded logical job'
);

select ok(
  exists (
    select 1 from app.job_runs as job_row
    where job_row.subject_id = '00000000-0000-4000-8000-000000003031'
      and job_row.status = 'pending'
      and job_row.trigger_kind = 'manual_initial_retry'
      and job_row.workload_lane = 'interactive'
      and job_row.execution_attempt_count = 0
      and job_row.base_company_brain_version_id is null
      and job_row.base_company_brain_lock_version is null
  ),
  'manual initial retry cannot smuggle refresh metadata'
);

select ok(
  exists (
    select 1 from app.job_runs as job_row
    join app.outbox_events as event_row
      on event_row.id = job_row.workflow_outbox_event_id
    where job_row.subject_id = '00000000-0000-4000-8000-000000003031'
      and job_row.trigger_kind = 'manual_initial_retry'
      and event_row.causation_id =
        '00000000-0000-4000-8000-000000003041'
      and event_row.payload_json ->> 'causationId' =
        '00000000-0000-4000-8000-000000003041'
  ),
  'manual retry causally links only the prior durable outbox intent'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003022', 0,
      '00000000-0000-4000-8000-000000003042',
      '00000000-0000-4000-8000-000000003066',
      '00000000-0000-4000-8000-000000003076'
    )
  ),
  'replayed',
  'manual retry replay returns the original logical request'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.job_runs
    where subject_id = '00000000-0000-4000-8000-000000003031'
  ),
  2,
  'manual retry replay appends no third job'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003022', 0,
      '00000000-0000-4000-8000-000000003042',
      '00000000-0000-4000-8000-000000003067',
      '00000000-0000-4000-8000-000000003077'
    )
  ),
  'active_job_exists',
  'a crafted retry cannot append a successor beside an active job'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003023', 1,
      '00000000-0000-4000-8000-000000003052',
      '00000000-0000-4000-8000-000000003068',
      '00000000-0000-4000-8000-000000003078'
    )
  ),
  'conflict',
  'a stale Brain lock cannot queue a retry'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003011',
      '00000000-0000-4000-8000-000000003001',
      '00000000-0000-4000-8000-000000003023', 2,
      '00000000-0000-4000-8000-000000003052',
      '00000000-0000-4000-8000-000000003068',
      '00000000-0000-4000-8000-000000003078'
    )
  ),
  'idempotency_conflict',
  'the same retry key cannot be reused with a different request hash'
);

select is(
  (
    select outcome from private.retry_company_brain_generation(
      '00000000-0000-4000-8000-000000003012',
      '00000000-0000-4000-8000-000000003002',
      '00000000-0000-4000-8000-000000003023', 0,
      '00000000-0000-4000-8000-000000003052',
      '00000000-0000-4000-8000-000000003069',
      '00000000-0000-4000-8000-000000003079'
    )
  ),
  'actor_forbidden',
  'a revoked Member cannot retry Company research'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.ai_runs
    where capability = 'company_brain_generation'
      and job_run_id in (
        select job_row.id from app.job_runs as job_row
        join app.company_brains as brain_row
          on brain_row.id = job_row.subject_id
        where brain_row.company_id in (
          '00000000-0000-4000-8000-000000003021',
          '00000000-0000-4000-8000-000000003022',
          '00000000-0000-4000-8000-000000003023'
        )
      )
  ),
  0,
  'web recovery persists intent without making or claiming a provider run'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.audit_events
    where action in (
      'company_brain.generation_started', 'company_brain.generation_retried'
    )
      and member_id = '00000000-0000-4000-8000-000000003011'
  ),
  2,
  'each created logical recovery request appends one audit event'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.idempotency_records
    where resource_type = 'job_run'
      and status = 'completed'
      and scope like 'company_brain_%'
  ),
  2,
  'created start and retry requests complete one durable replay record each'
);

select ok(
  not exists (
    select 1 from app.job_runs as job_row
    where job_row.subject_id in (
      '00000000-0000-4000-8000-000000003031',
      '00000000-0000-4000-8000-000000003032'
    )
      and job_row.trigger_kind in (
        'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
      )
  ),
  'initial recovery commands cannot create a refresh job'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.outbox_events as event_row
    where event_row.aggregate_id in (
      select brain_row.id from app.company_brains as brain_row
      where brain_row.company_id =
        '00000000-0000-4000-8000-000000003021'
    )
      and event_row.event_type =
        'provena/company-brain.generate.requested.v1'
  ),
  1,
  'legacy-start conflicts and replay preserve one durable event'
);

select * from finish();

rollback;
