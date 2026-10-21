-- PRO-454: stopping a sourcing run. The revision and the door's grants, every
-- refusal, a queued search stopped before its first page, a running search
-- stopped with a claimed page and with a dispatched page (every worker door
-- then refuses it and the credits already recorded are kept), an evaluating
-- search stopped with a judgement batch in flight, the reads that leave a
-- cancelled run out so the previous run stays current and Find more stays
-- available on it, and a run that finished first being left alone.
begin;

select plan(62);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261021162623'
      and revision.minimum_runtime_revision = '20261021042258'
      and revision.release_sha is null
  ),
  'the run stop revision keeps the previous runtime floor'
);

select has_function(
  'private', 'stop_sourcing_run',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'the stop door exists'
);

select function_privs_are(
  'private', 'stop_sourcing_run',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the web runtime can stop a run'
);

select function_privs_are(
  'private', 'stop_sourcing_run',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot stop a run'
);

select function_privs_are(
  'private', 'stop_sourcing_run',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'authenticated', array[]::text[],
  'the browser role cannot stop a run'
);

select function_privs_are(
  'private', 'stop_sourcing_run',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'anon', array[]::text[],
  'the anonymous role cannot stop a run'
);

-- ---------------------------------------------------------------------------
-- Fixtures. Role 31 has one approved checklist thread and a completed first
-- search with more of the pool to find. Role 32 has a rescore in flight, Role
-- 33 (of a Company that is archived later) and Role 34 (archived later) each
-- a queued search, and Role 35 a thread whose spec is not a checklist.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000232001'),
  ('00000000-0000-4000-8000-000000232002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-000000232001',
  'stop-run-fixture@example.test',
  'Stop Run CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000232012',
  '00000000-0000-4000-8000-000000232002',
  'stop-run-revoked@example.test',
  'Stop Run Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000232021',
    'Stop Run Fixture',
    'stop-run-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232022',
    'Stop Run Closing Fixture',
    'stop-run-closing-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  );

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000232031',
    '00000000-0000-4000-8000-000000232021',
    'Head of Growth', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232032',
    '00000000-0000-4000-8000-000000232021',
    'Other Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232033',
    '00000000-0000-4000-8000-000000232022',
    'Closing Company Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232034',
    '00000000-0000-4000-8000-000000232021',
    'Closing Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232035',
    '00000000-0000-4000-8000-000000232021',
    'Legacy Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000232011'
  );

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000232041', '00000000-0000-4000-8000-000000232031'),
  ('00000000-0000-4000-8000-000000232042', '00000000-0000-4000-8000-000000232032'),
  ('00000000-0000-4000-8000-000000232043', '00000000-0000-4000-8000-000000232033'),
  ('00000000-0000-4000-8000-000000232044', '00000000-0000-4000-8000-000000232034'),
  ('00000000-0000-4000-8000-000000232045', '00000000-0000-4000-8000-000000232035');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
select version_id, brain_id, 1, 'human_edit'::app.brain_version_source, 1,
  'stop-run-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000232011'
from (
  values
    ('00000000-0000-4000-8000-000000232051'::uuid, '00000000-0000-4000-8000-000000232041'::uuid),
    ('00000000-0000-4000-8000-000000232052'::uuid, '00000000-0000-4000-8000-000000232042'::uuid),
    ('00000000-0000-4000-8000-000000232053'::uuid, '00000000-0000-4000-8000-000000232043'::uuid),
    ('00000000-0000-4000-8000-000000232054'::uuid, '00000000-0000-4000-8000-000000232044'::uuid),
    ('00000000-0000-4000-8000-000000232055'::uuid, '00000000-0000-4000-8000-000000232045'::uuid)
) as fixture_versions(version_id, brain_id);

update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    ('00000000-0000-4000-8000-000000232041'::uuid, '00000000-0000-4000-8000-000000232051'::uuid),
    ('00000000-0000-4000-8000-000000232042'::uuid, '00000000-0000-4000-8000-000000232052'::uuid),
    ('00000000-0000-4000-8000-000000232043'::uuid, '00000000-0000-4000-8000-000000232053'::uuid),
    ('00000000-0000-4000-8000-000000232044'::uuid, '00000000-0000-4000-8000-000000232054'::uuid),
    ('00000000-0000-4000-8000-000000232045'::uuid, '00000000-0000-4000-8000-000000232055'::uuid)
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

insert into app.strategies (id, role_id, thread_number)
values
  ('00000000-0000-4000-8000-000000232061', '00000000-0000-4000-8000-000000232031', 1),
  ('00000000-0000-4000-8000-000000232062', '00000000-0000-4000-8000-000000232032', 1),
  ('00000000-0000-4000-8000-000000232063', '00000000-0000-4000-8000-000000232033', 1),
  ('00000000-0000-4000-8000-000000232064', '00000000-0000-4000-8000-000000232034', 1),
  ('00000000-0000-4000-8000-000000232065', '00000000-0000-4000-8000-000000232035', 1);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000232071',
    '00000000-0000-4000-8000-000000232061', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000232051',
    '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
    'Title includes Growth', 'No preferences yet', 'Synthetic stop-run fixture.',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232073',
    '00000000-0000-4000-8000-000000232062', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000232052',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
    'No filters', 'No ranking criteria', 'Synthetic rescore fixture.',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232074',
    '00000000-0000-4000-8000-000000232063', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000232053',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
    'No filters', 'No ranking criteria', 'Synthetic closing-company fixture.',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232076',
    '00000000-0000-4000-8000-000000232064', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000232054',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
    'No filters', 'No ranking criteria', 'Synthetic closing-role fixture.',
    '00000000-0000-4000-8000-000000232011'
  ),
  (
    '00000000-0000-4000-8000-000000232075',
    '00000000-0000-4000-8000-000000232065', 1,
    'human_edit'::app.strategy_version_source,
    '00000000-0000-4000-8000-000000232055',
    '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
    'No filters', 'No ranking criteria', 'Synthetic legacy fixture.',
    '00000000-0000-4000-8000-000000232011'
  );

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values (
  '00000000-0000-4000-8000-000000232072',
  '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232011',
  pg_catalog.transaction_timestamp()
);

update app.strategies
set current_version_id = '00000000-0000-4000-8000-000000232071',
  latest_approved_version_id = '00000000-0000-4000-8000-000000232071'
where id = '00000000-0000-4000-8000-000000232061';

update app.strategies
set current_version_id = versions.version_id
from (
  values
    ('00000000-0000-4000-8000-000000232062'::uuid, '00000000-0000-4000-8000-000000232073'::uuid),
    ('00000000-0000-4000-8000-000000232063'::uuid, '00000000-0000-4000-8000-000000232074'::uuid),
    ('00000000-0000-4000-8000-000000232064'::uuid, '00000000-0000-4000-8000-000000232076'::uuid),
    ('00000000-0000-4000-8000-000000232065'::uuid, '00000000-0000-4000-8000-000000232075'::uuid)
) as versions(strategy_id, version_id)
where app.strategies.id = versions.strategy_id;

-- Run 1: the completed first search. It stopped on its target with more of
-- the pool to find, so the thread can Find more on it.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002320c1', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d1',
  'succeeded'::app.work_status, 1, 'stop-run-job-1', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f1', pg_catalog.transaction_timestamp()
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at, requested_match_count, page_size,
  credit_cap_milli, scanned_count, match_count, near_miss_count, hidden_count,
  pool_total_count, credits_used_milli, stop_reason, provider_query_json,
  provider_cursor_json, pool_as_of_date
)
values (
  '00000000-0000-4000-8000-0000002320d1',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 1,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'completed'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c1',
  '00000000-0000-4000-8000-0000002320f1',
  pg_catalog.transaction_timestamp(), 50, 100, 250000, 100, 5, 3, 92, 4000,
  3000, 'target_reached', '{"filters":[]}'::jsonb,
  '{"schemaVersion":1,"cursor":"cursor-after-page-1","state":"more_available","afterPageOrdinal":1}'::jsonb,
  current_date
);

insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, returned_count, credits_used_milli,
  cursor_out, cursor_state, settled_at, requirement_pass_counts_json
)
values (
  '00000000-0000-4000-8000-0000002320d1', 1, 'persisted', 100, 3000,
  'cursor-after-page-1', 'more_available',
  pg_catalog.transaction_timestamp(), '[]'::jsonb
);

-- Run 2: a queued search that continues run 1; its scan job has not started.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002320c2', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d2',
  'pending'::app.work_status, 1, 'stop-run-job-2', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f2'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, requested_match_count, page_size,
  credit_cap_milli, provider_query_json, provider_cursor_json, pool_as_of_date,
  parent_run_id, lineage_kind, lineage_root_run_id
)
values (
  '00000000-0000-4000-8000-0000002320d2',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 2,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'queued'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c2',
  '00000000-0000-4000-8000-0000002320f2', 50, 100, 250000,
  '{"filters":[]}'::jsonb,
  '{"schemaVersion":1,"cursor":"cursor-after-page-1","state":"more_available","afterPageOrdinal":1}'::jsonb,
  current_date,
  '00000000-0000-4000-8000-0000002320d1', 'continuation',
  '00000000-0000-4000-8000-0000002320d1'
);

-- Role 32: a completed search and a rescore of it, which spends no credit.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002320c3', 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d3',
  'succeeded'::app.work_status, 1, 'stop-run-job-3', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f3', pg_catalog.transaction_timestamp()
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002320c4', 'rescore-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d4',
  'pending'::app.work_status, 1, 'stop-run-job-4', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f4'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002320d3',
  '00000000-0000-4000-8000-000000232032',
  '00000000-0000-4000-8000-000000232062', 1,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232073',
  '00000000-0000-4000-8000-000000232052', 100, 'completed'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c3',
  '00000000-0000-4000-8000-0000002320f3',
  pg_catalog.transaction_timestamp()
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, parent_run_id, lineage_kind, lineage_root_run_id
)
values (
  '00000000-0000-4000-8000-0000002320d4',
  '00000000-0000-4000-8000-000000232032',
  '00000000-0000-4000-8000-000000232062', 2,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232073',
  '00000000-0000-4000-8000-000000232052', 100, 'queued'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c4',
  '00000000-0000-4000-8000-0000002320f4',
  '00000000-0000-4000-8000-0000002320d3', 'rescore',
  '00000000-0000-4000-8000-0000002320d3'
);

-- Roles 33 and 34: a queued search each, stopped after their scope changes.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values
  (
    '00000000-0000-4000-8000-0000002320c5', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000002320d5',
    'pending'::app.work_status, 1, 'stop-run-job-5', '{}'::jsonb,
    '00000000-0000-4000-8000-0000002320f5'
  ),
  (
    '00000000-0000-4000-8000-0000002320c6', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000002320d6',
    'pending'::app.work_status, 1, 'stop-run-job-6', '{}'::jsonb,
    '00000000-0000-4000-8000-0000002320f6'
  );

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id
)
values
  (
    '00000000-0000-4000-8000-0000002320d5',
    '00000000-0000-4000-8000-000000232033',
    '00000000-0000-4000-8000-000000232063', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232074',
    '00000000-0000-4000-8000-000000232053', 100, 'queued'::app.run_status,
    '00000000-0000-4000-8000-000000232011',
    '00000000-0000-4000-8000-0000002320c5',
    '00000000-0000-4000-8000-0000002320f5'
  ),
  (
    '00000000-0000-4000-8000-0000002320d6',
    '00000000-0000-4000-8000-000000232034',
    '00000000-0000-4000-8000-000000232064', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232076',
    '00000000-0000-4000-8000-000000232054', 100, 'queued'::app.run_status,
    '00000000-0000-4000-8000-000000232011',
    '00000000-0000-4000-8000-0000002320c6',
    '00000000-0000-4000-8000-0000002320f6'
  );

-- ---------------------------------------------------------------------------
-- Refusals, as the web runtime
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232012',
      '00000000-0000-4000-8000-000000232002',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'actor_forbidden',
  'a revoked Member cannot stop a run'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232002',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'actor_forbidden',
  'a Member id paired with another Member''s auth user cannot stop a run'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      null,
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'invalid_request',
  'a stop that names no run is refused'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-0000002320ff',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'role_not_found',
  'a Role that does not exist has no run to stop'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232032',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'not_found',
  'another Role''s run id cannot be stopped under this Role'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320ee',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'not_found',
  'a run that does not exist is not found'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232032',
      '00000000-0000-4000-8000-0000002320d4',
      '00000000-0000-4000-8000-0000002320e1'
    ) as stopped
  ),
  'not_stoppable',
  'a rescore, which spends no credit, is not stoppable'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(
      run_row.status::text || ':' || job_row.status::text,
      ',' order by run_row.run_number, run_row.role_id
    )
    from app.sourcing_runs as run_row
    join app.job_runs as job_row on job_row.id = run_row.job_run_id
    where run_row.id in (
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320d4'
    )
  ),
  'queued:pending,queued:pending',
  'no refusal changed a run or its job'
);

-- ---------------------------------------------------------------------------
-- Stopping the queued run 2
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome || ':' || stopped.run_id::text
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e2'
    ) as stopped
  ),
  'stopped:00000000-0000-4000-8000-0000002320d2',
  'a queued search is stopped'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.status::text || ':' || (run_row.completed_at is not null)::text
      || ':' || coalesce(run_row.failure_code, 'none')
      || ':' || coalesce(run_row.stop_reason, 'none')
      || ':' || job_row.status::text || ':' || (job_row.claim_token is null)::text
      || ':' || (job_row.lease_expires_at is null)::text
      || ':' || (job_row.completed_at is not null)::text
      || ':' || coalesce(job_row.error_code, 'none')
    from app.sourcing_runs as run_row
    join app.job_runs as job_row on job_row.id = run_row.job_run_id
    where run_row.id = '00000000-0000-4000-8000-0000002320d2'
  ),
  'cancelled:true:none:none:cancelled:true:true:true:none',
  'the run and its job are cancelled with no failure and no stop reason'
);

select is(
  (
    select audit_row.action || ':' || (audit_row.before_json ->> 'status')
      || ':' || (audit_row.after_json ->> 'jobId')
      || ':' || (audit_row.after_json ->> 'runNumber')
    from app.audit_events as audit_row
    where audit_row.resource_id = '00000000-0000-4000-8000-0000002320d2'
      and audit_row.action = 'sourcing.run_stopped'
  ),
  'sourcing.run_stopped:queued:00000000-0000-4000-8000-0000002320c2:2',
  'the stop is audited with identifiers'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d2',
      '00000000-0000-4000-8000-0000002320e3'
    ) as stopped
  ),
  'already_stopped',
  'stopping it again is the same as once'
);

reset role;
set local role provena_worker;

select is(
  (
    select claimed.outcome
    from private.claim_sourcing_run_page(
      '00000000-0000-4000-8000-0000002320c2', 1
    ) as claimed
  ),
  'already_settled',
  'a worker that picks the stopped scan up is refused its first page'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.audit_events as audit_row
    where audit_row.resource_id = '00000000-0000-4000-8000-0000002320d2'
      and audit_row.action = 'sourcing.run_stopped'
  ),
  1,
  'the second stop wrote no second audit record'
);

-- The previous search is current again everywhere a read picks a newest run.
select is(
  (
    select (loaded.latest_run_json ->> 'id') || ':' || loaded.run_active::text
      || ':' || (loaded.active_run_json is null)::text
      || ':' || (loaded.latest_run_json -> 'findMore' ->> 'available')
    from private.load_sourcing_workspace(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-000000232061'
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000002320d1:false:true:true',
  'the workspace names the previous run as the newest and no search as active, and Find more stays available'
);

select is(
  (
    select (status_row.thread_run_id)::text || ':' || status_row.thread_run_status
      || ':' || (status_row.active_run_id is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-000000232061',
      null
    ) as status_row
  ),
  '00000000-0000-4000-8000-0000002320d1:completed:true',
  'the status read follows the previous run too'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-000000232061',
      '00000000-0000-4000-8000-0000002320d2'
    ) as pinned
    where pinned.run_status = 'cancelled'
  ),
  1,
  'a run named outright still reads as cancelled'
);

-- Find more on run 1 is still accepted: the stopped run 2 is not the newest.
create temporary table run_3 on commit drop as
select requested.*
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-000000232001',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232071',
  null::bigint,
  100,
  '{"filters":[]}'::jsonb,
  'stop-run-find-more',
  '00000000-0000-4000-8000-0000002320e4',
  50,
  250000,
  '00000000-0000-4000-8000-0000002320d1',
  current_date,
  '00000000-0000-4000-8000-000000232061'
) as requested;

grant select on run_3 to provena_web;

select is(
  (select outcome || ':' || (select run_number::text from run_3) from run_3),
  'created:3',
  'Find more on the previous run is accepted after a stopped continuation'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      (select run_id from run_3),
      '00000000-0000-4000-8000-0000002320e5'
    ) as stopped
  ),
  'stopped',
  'the new search can be stopped too'
);

-- ---------------------------------------------------------------------------
-- Stopping run 4 while a worker holds a claimed page
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, started_at,
  heartbeat_at, claim_token, lease_expires_at, execution_attempt_count
)
values (
  '00000000-0000-4000-8000-0000002320c7', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d7',
  'processing'::app.work_status, 1, 'stop-run-job-7', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f7', pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp(),
  '00000000-0000-4000-8000-0000002320b7',
  pg_catalog.transaction_timestamp() + interval '180 seconds', 1
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, started_at, requested_match_count, page_size,
  credit_cap_milli, scanned_count, match_count, near_miss_count, hidden_count,
  credits_used_milli, provider_query_json, pool_as_of_date
)
values (
  '00000000-0000-4000-8000-0000002320d7',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 4,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'running'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c7',
  '00000000-0000-4000-8000-0000002320f7',
  pg_catalog.transaction_timestamp(), 50, 100, 250000, 100, 2, 1, 97, 2500,
  '{"filters":[]}'::jsonb, current_date
);

insert into app.sourcing_run_pages (
  id, sourcing_run_id, page_ordinal, status, returned_count, credits_used_milli,
  cursor_out, cursor_state, settled_at, requirement_pass_counts_json
)
values (
  '00000000-0000-4000-8000-0000002320a1',
  '00000000-0000-4000-8000-0000002320d7', 1, 'persisted', 100, 2500,
  'cursor-run-4-page-1', 'more_available',
  pg_catalog.transaction_timestamp(), '[]'::jsonb
);

insert into app.sourcing_run_pages (
  id, sourcing_run_id, page_ordinal, status, cursor_in
)
values (
  '00000000-0000-4000-8000-0000002320a2',
  '00000000-0000-4000-8000-0000002320d7', 2, 'claimed',
  'cursor-run-4-page-1'
);

do $claim_page_effect$
begin
  perform private.claim_provider_effect(
    'provider_effect:crust',
    'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a2',
    'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a2',
    180
  );
end
$claim_page_effect$;

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d7',
      '00000000-0000-4000-8000-0000002320e6'
    ) as stopped
  ),
  'stopped',
  'a running search with a claimed page is stopped'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.status::text || ':' || run_row.credits_used_milli::text
      || ':' || run_row.scanned_count::text || ':' || run_row.match_count::text
      || ':' || job_row.status::text || ':' || (job_row.claim_token is null)::text
    from app.sourcing_runs as run_row
    join app.job_runs as job_row on job_row.id = run_row.job_run_id
    where run_row.id = '00000000-0000-4000-8000-0000002320d7'
  ),
  'cancelled:2500:100:2:cancelled:true',
  'the credits and counts already recorded are kept, and the claim is cleared'
);

select is(
  (
    select pg_catalog.string_agg(
      page_row.page_ordinal::text || '=' || page_row.status
        || ':' || (page_row.settled_at is not null)::text
        || ':' || coalesce(page_row.failure_code, 'none'),
      ',' order by page_row.page_ordinal
    )
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = '00000000-0000-4000-8000-0000002320d7'
  ),
  '1=persisted:true:none,2=failed:true:sourcing_run_cancelled',
  'the persisted page stays and the claimed page is failed'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:crust'
      and effect_row.idempotency_key
        = 'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a2'
  ),
  0,
  'the claimed page''s provider effect is released'
);

reset role;
set local role provena_worker;

select is(
  (
    select dispatched.outcome
    from private.mark_sourcing_run_page_dispatched(
      '00000000-0000-4000-8000-0000002320c7',
      '00000000-0000-4000-8000-0000002320b7',
      '00000000-0000-4000-8000-0000002320a2'
    ) as dispatched
  ),
  'stale',
  'the worker cannot dispatch the claimed page after the stop'
);

select is(
  (
    select settled.outcome
    from private.settle_sourcing_run_page(
      '00000000-0000-4000-8000-0000002320c7',
      '00000000-0000-4000-8000-0000002320b7',
      '00000000-0000-4000-8000-0000002320a2',
      'persisted', 100, 3000, 'cursor-run-4-page-2', 'more_available', 4000,
      null, '[]'::jsonb
    ) as settled
  ),
  'stale',
  'the worker cannot settle a page after the stop'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.credits_used_milli::text || ':'
      || page_row.status || ':' || coalesce(page_row.credits_used_milli::text, 'none')
    from app.sourcing_runs as run_row
    join app.sourcing_run_pages as page_row
      on page_row.id = '00000000-0000-4000-8000-0000002320a2'
    where run_row.id = '00000000-0000-4000-8000-0000002320d7'
  ),
  '2500:failed:none',
  'a page the stop failed unissued records no spend from a late settlement'
);

reset role;
set local role provena_worker;

select is(
  (
    select persisted.outcome
    from private.persist_sourcing_run_chunk(
      '00000000-0000-4000-8000-0000002320c7',
      '00000000-0000-4000-8000-0000002320b7',
      '[{"providerRank":1}]'::jsonb
    ) as persisted
  ),
  'stale',
  'the worker cannot persist people into the stopped run'
);

select is(
  (
    select completed.outcome
    from private.complete_sourcing_run(
      '00000000-0000-4000-8000-0000002320c7',
      '00000000-0000-4000-8000-0000002320b7',
      100, 0, 3000, 'target_reached'
    ) as completed
  ),
  'stale',
  'the worker cannot complete the stopped run'
);

select is(
  (
    select claimed.outcome
    from private.claim_sourcing_run_page(
      '00000000-0000-4000-8000-0000002320c7', 3
    ) as claimed
  ),
  'already_settled',
  'the worker cannot claim the next page of the stopped run'
);

-- ---------------------------------------------------------------------------
-- Stopping run 5 while a page's provider call may be in flight
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, started_at,
  heartbeat_at, claim_token, lease_expires_at, execution_attempt_count
)
values (
  '00000000-0000-4000-8000-0000002320c8', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d8',
  'processing'::app.work_status, 1, 'stop-run-job-8', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f8', pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp(),
  '00000000-0000-4000-8000-0000002320b8',
  pg_catalog.transaction_timestamp() + interval '180 seconds', 1
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, started_at, requested_match_count, page_size,
  credit_cap_milli, provider_query_json, pool_as_of_date
)
values (
  '00000000-0000-4000-8000-0000002320d8',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 5,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'running'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c8',
  '00000000-0000-4000-8000-0000002320f8',
  pg_catalog.transaction_timestamp(), 50, 100, 250000,
  '{"filters":[]}'::jsonb, current_date
);

insert into app.sourcing_run_pages (id, sourcing_run_id, page_ordinal, status)
values (
  '00000000-0000-4000-8000-0000002320a3',
  '00000000-0000-4000-8000-0000002320d8', 1, 'dispatched'
);

do $dispatch_page_effect$
begin
  perform private.claim_provider_effect(
    'provider_effect:crust',
    'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a3',
    'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a3',
    180
  );
end
$dispatch_page_effect$;

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d8',
      '00000000-0000-4000-8000-0000002320e7'
    ) as stopped
  ),
  'stopped',
  'a running search with a dispatched page is stopped'
);

reset role;
set local role provena_migrator;

select is(
  (
    select page_row.status || ':' || (page_row.settled_at is not null)::text
      || ':' || page_row.failure_code
    from app.sourcing_run_pages as page_row
    where page_row.id = '00000000-0000-4000-8000-0000002320a3'
  ),
  'ambiguous:true:sourcing_search_outcome_unknown',
  'the dispatched page is left ambiguous so it is never issued again'
);

select is(
  (
    select (effect_row.response_json ->> 'state') || ':'
      || (effect_row.response_json ->> 'reasonCode')
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:crust'
      and effect_row.idempotency_key
        = 'v1|sourcing_scan_page|00000000-0000-4000-8000-0000002320a3'
  ),
  'ambiguous:run_cancelled',
  'its provider effect is marked ambiguous'
);

reset role;
set local role provena_worker;

select is(
  (
    select settled.outcome
    from private.settle_sourcing_run_page(
      '00000000-0000-4000-8000-0000002320c8',
      '00000000-0000-4000-8000-0000002320b8',
      '00000000-0000-4000-8000-0000002320a3',
      'persisted', 100, 3000, 'cursor-run-5-page-1', 'more_available', 4000,
      null, '[]'::jsonb
    ) as settled
  ),
  'stale',
  'the page that returns after the stop is not settled'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.status::text || ':' || run_row.credits_used_milli::text
      || ':' || page_row.status || ':' || page_row.credits_used_milli::text
      || ':' || (page_row.returned_count is null)::text
      || ':' || coalesce(page_row.failure_code, 'none')
    from app.sourcing_runs as run_row
    join app.sourcing_run_pages as page_row
      on page_row.id = '00000000-0000-4000-8000-0000002320a3'
    where run_row.id = '00000000-0000-4000-8000-0000002320d8'
  ),
  'cancelled:3000:ambiguous:3000:true:sourcing_search_outcome_unknown',
  'the credits the in-flight page reports reach the stopped run without changing any status'
);

reset role;
set local role provena_worker;

select is(
  (
    select settled.outcome
    from private.settle_sourcing_run_page(
      '00000000-0000-4000-8000-0000002320c8',
      '00000000-0000-4000-8000-0000002320b8',
      '00000000-0000-4000-8000-0000002320a3',
      'persisted', 100, 9000, 'cursor-run-5-page-1', 'more_available', 4000,
      null, '[]'::jsonb
    ) as settled
  ),
  'stale',
  'a replayed settlement is still stale'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.credits_used_milli::text || ':' || page_row.credits_used_milli::text
    from app.sourcing_runs as run_row
    join app.sourcing_run_pages as page_row
      on page_row.id = '00000000-0000-4000-8000-0000002320a3'
    where run_row.id = '00000000-0000-4000-8000-0000002320d8'
  ),
  '3000:3000',
  'a replayed settlement does not record the spend twice'
);

reset role;
set local role provena_worker;

select is(
  (
    select recorded::text
    from private.record_company_credits_used(
      '00000000-0000-4000-8000-0000002320c8',
      '00000000-0000-4000-8000-0000002320b8',
      '00000000-0000-4000-8000-0000002320a3',
      700
    ) as recorded
  ),
  'false',
  'the company-facts record is refused for the stopped run'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.company_credits_used_milli::text
      || ':' || page_row.company_credits_used_milli::text
    from app.sourcing_runs as run_row
    join app.sourcing_run_pages as page_row
      on page_row.id = '00000000-0000-4000-8000-0000002320a3'
    where run_row.id = '00000000-0000-4000-8000-0000002320d8'
  ),
  '700:700',
  'but the company-facts spend still reaches the stopped run'
);

reset role;
set local role provena_worker;

select is(
  (
    select recorded::text
    from private.record_company_credits_used(
      '00000000-0000-4000-8000-0000002320c8',
      '00000000-0000-4000-8000-0000002320b8',
      '00000000-0000-4000-8000-0000002320a3',
      900
    ) as recorded
  ),
  'false',
  'a repeated company-facts record is refused too'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.company_credits_used_milli::text
    from app.sourcing_runs as run_row
    where run_row.id = '00000000-0000-4000-8000-0000002320d8'
  ),
  '700',
  'and records nothing more'
);

reset role;
set local role provena_worker;

-- ---------------------------------------------------------------------------
-- Stopping run 6 while a judgement batch is in flight
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002320c9', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d9',
  'succeeded'::app.work_status, 1, 'stop-run-job-9', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320f9', pg_catalog.transaction_timestamp()
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, started_at,
  heartbeat_at, execution_attempt_count
)
values (
  '00000000-0000-4000-8000-0000002320ca', 'evaluate-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320d9',
  'processing'::app.work_status, 1, 'stop-run-evaluate-job-9', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320fa', pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp(), 1
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, started_at, requested_match_count, page_size,
  credit_cap_milli, scanned_count, match_count, near_miss_count, hidden_count,
  credits_used_milli, provider_query_json, pool_as_of_date
)
values (
  '00000000-0000-4000-8000-0000002320d9',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 6,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'evaluating'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320c9',
  '00000000-0000-4000-8000-0000002320f9',
  pg_catalog.transaction_timestamp(), 50, 100, 250000, 100, 6, 2, 92, 3000,
  '{"filters":[]}'::jsonb, current_date
);

insert into app.ai_runs (
  id, capability, prompt_version_id, provider, model, status,
  idempotency_key, input_manifest_json, started_at
)
select '00000000-0000-4000-8000-0000002320a4', prompt_row.capability,
  prompt_row.id, prompt_row.provider, prompt_row.model_default,
  'processing'::app.work_status, 'stop-run-judgement-attempt-1', '{}'::jsonb,
  pg_catalog.transaction_timestamp()
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'sourcing_profile_judgement'
  and prompt_row.activated_at is not null
  and prompt_row.retired_at is null
limit 1;

insert into app.sourcing_judgement_batches (
  evaluation_job_id, batch_index, run_id, original_result_ids, status,
  attempt_count, current_ai_run_id, claim_token, lease_expires_at
)
values (
  '00000000-0000-4000-8000-0000002320ca', 0,
  '00000000-0000-4000-8000-0000002320d9',
  array['00000000-0000-4000-8000-0000002320a5'::uuid], 'processing', 1,
  '00000000-0000-4000-8000-0000002320a4',
  '00000000-0000-4000-8000-0000002320b9',
  pg_catalog.transaction_timestamp() + interval '120 seconds'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d9',
      '00000000-0000-4000-8000-0000002320e8'
    ) as stopped
  ),
  'stopped',
  'an evaluating search is stopped'
);

reset role;
set local role provena_migrator;

select is(
  (
    select run_row.status::text
      || ':' || scan_job.status::text || ':' || evaluate_job.status::text
      || ':' || (evaluate_job.completed_at is not null)::text
    from app.sourcing_runs as run_row
    join app.job_runs as scan_job on scan_job.id = run_row.job_run_id
    join app.job_runs as evaluate_job on evaluate_job.id = '00000000-0000-4000-8000-0000002320ca'
    where run_row.id = '00000000-0000-4000-8000-0000002320d9'
  ),
  'cancelled:succeeded:cancelled:true',
  'the evaluation job is cancelled and the finished scan job is left as it was'
);

select is(
  (
    select batch_row.status || ':' || (batch_row.claim_token is null)::text
      || ':' || (batch_row.current_ai_run_id is null)::text
      || ':' || ai_row.status::text || ':' || (ai_row.completed_at is not null)::text
    from app.sourcing_judgement_batches as batch_row
    join app.ai_runs as ai_row on ai_row.id = '00000000-0000-4000-8000-0000002320a4'
    where batch_row.evaluation_job_id = '00000000-0000-4000-8000-0000002320ca'
      and batch_row.batch_index = 0
  ),
  'pending:true:true:cancelled:true',
  'the judgement batch is given back and its attempt is cancelled'
);

reset role;
set local role provena_worker;

select is(
  (
    select begun.outcome
    from private.begin_sourcing_judgement_batch(
      '00000000-0000-4000-8000-0000002320ca', 0
    ) as begun
  ),
  'stale',
  'no further judgement batch is admitted'
);

select is(
  (
    select begun.outcome
    from private.begin_sourcing_run_evaluation(
      '00000000-0000-4000-8000-0000002320ca'
    ) as begun
  ),
  'already_settled',
  'the evaluation cannot be begun again'
);

select is(
  (
    select finalized.outcome
    from private.finalize_sourcing_run_evaluation(
      '00000000-0000-4000-8000-0000002320ca'
    ) as finalized
  ),
  'already_settled',
  'the evaluation cannot be finalized into a completed run'
);

-- ---------------------------------------------------------------------------
-- A search that finished first is left alone
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at,
  error_code
)
values (
  '00000000-0000-4000-8000-0000002320cb', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320da',
  'failed'::app.work_status, 1, 'stop-run-job-10', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320fb', pg_catalog.transaction_timestamp(),
  'provider_timeout'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at, failure_code, requested_match_count,
  page_size, credit_cap_milli, stop_reason, provider_query_json,
  pool_as_of_date
)
values (
  '00000000-0000-4000-8000-0000002320da',
  '00000000-0000-4000-8000-000000232031',
  '00000000-0000-4000-8000-000000232061', 7,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232071',
  '00000000-0000-4000-8000-000000232051', 100, 'failed'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320cb',
  '00000000-0000-4000-8000-0000002320fb',
  pg_catalog.transaction_timestamp(), 'provider_timeout', 50, 100, 250000,
  'failed', '{"filters":[]}'::jsonb, current_date
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d1',
      '00000000-0000-4000-8000-0000002320e9'
    ) as stopped
  ),
  'already_finished',
  'a search that completed first is not stopped'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320da',
      '00000000-0000-4000-8000-0000002320ea'
    ) as stopped
  ),
  'already_finished',
  'a search that failed first is not stopped'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(
      run_row.run_number::text || '=' || run_row.status::text,
      ',' order by run_row.run_number
    )
    from app.sourcing_runs as run_row
    where run_row.role_id = '00000000-0000-4000-8000-000000232031'
  ),
  '1=completed,2=cancelled,3=cancelled,4=cancelled,5=cancelled,6=cancelled,7=failed',
  'only the searches that were stopped are cancelled'
);

-- ---------------------------------------------------------------------------
-- The single-shot runner a non-checklist search uses
-- ---------------------------------------------------------------------------

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, started_at,
  heartbeat_at, claim_token, lease_expires_at, execution_attempt_count
)
values (
  '00000000-0000-4000-8000-0000002320cc', 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320db',
  'processing'::app.work_status, 1, 'stop-run-job-11', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320fc', pg_catalog.transaction_timestamp(),
  pg_catalog.transaction_timestamp(),
  '00000000-0000-4000-8000-0000002320ba',
  pg_catalog.transaction_timestamp() + interval '180 seconds', 1
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, started_at
)
values (
  '00000000-0000-4000-8000-0000002320db',
  '00000000-0000-4000-8000-000000232035',
  '00000000-0000-4000-8000-000000232065', 1,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232075',
  '00000000-0000-4000-8000-000000232055', 300, 'running'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320cc',
  '00000000-0000-4000-8000-0000002320fc',
  pg_catalog.transaction_timestamp()
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232035',
      '00000000-0000-4000-8000-0000002320db',
      '00000000-0000-4000-8000-0000002320eb'
    ) as stopped
  ),
  'not_stoppable',
  'a single-shot search that has begun its one provider call is not stoppable'
);

reset role;
set local role provena_migrator;

update app.job_runs
set status = 'succeeded'::app.work_status,
  completed_at = pg_catalog.transaction_timestamp(),
  claim_token = null,
  lease_expires_at = null
where id = '00000000-0000-4000-8000-0000002320cc';

update app.sourcing_runs
set status = 'completed'::app.run_status,
  completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-0000002320db';

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002320cd', 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002320dc',
  'pending'::app.work_status, 1, 'stop-run-job-12', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002320fd'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002320dc',
  '00000000-0000-4000-8000-000000232035',
  '00000000-0000-4000-8000-000000232065', 2,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000232075',
  '00000000-0000-4000-8000-000000232055', 300, 'queued'::app.run_status,
  '00000000-0000-4000-8000-000000232011',
  '00000000-0000-4000-8000-0000002320cd',
  '00000000-0000-4000-8000-0000002320fd'
);

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232035',
      '00000000-0000-4000-8000-0000002320dc',
      '00000000-0000-4000-8000-0000002320ec'
    ) as stopped
  ),
  'stopped',
  'a single-shot search is stoppable while it is queued'
);

reset role;
set local role provena_worker;

select is(
  (
    select claimed.outcome
    from private.claim_sourcing_run('00000000-0000-4000-8000-0000002320cd') as claimed
  ),
  'already_settled',
  'its runner cannot claim it afterwards'
);

-- ---------------------------------------------------------------------------
-- Scope that changes after the search was requested
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000232022';

update app.roles
set status = 'archived'::app.role_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000232034';

reset role;
set local role provena_web;

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232033',
      '00000000-0000-4000-8000-0000002320d5',
      '00000000-0000-4000-8000-0000002320ed'
    ) as stopped
  ),
  'role_not_found',
  'a Role of an archived Company is out of scope'
);

select is(
  (
    select stopped.outcome
    from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232034',
      '00000000-0000-4000-8000-0000002320d6',
      '00000000-0000-4000-8000-0000002320ef'
    ) as stopped
  ),
  'role_locked',
  'an archived Role refuses the stop'
);

reset role;
set local role provena_migrator;

select is(
  (
    select pg_catalog.string_agg(
      run_row.status::text, ',' order by run_row.role_id
    )
    from app.sourcing_runs as run_row
    where run_row.id in (
      '00000000-0000-4000-8000-0000002320d5',
      '00000000-0000-4000-8000-0000002320d6'
    )
  ),
  'queued,queued',
  'neither refusal changed its run'
);

-- The worker runtime has no way in.
reset role;
set local role provena_worker;

select throws_ok(
  $$
    select * from private.stop_sourcing_run(
      '00000000-0000-4000-8000-000000232011',
      '00000000-0000-4000-8000-000000232001',
      '00000000-0000-4000-8000-000000232031',
      '00000000-0000-4000-8000-0000002320d1',
      '00000000-0000-4000-8000-0000002320f0'
    )
  $$,
  '42501',
  null,
  'the worker runtime is refused the stop door'
);

reset role;

select * from finish();
rollback;
