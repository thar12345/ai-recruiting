-- PRO-431: private.load_sourcing_status, the read the Sourcing tab polls. The
-- revision and its grants (web only), the Member and Role scope it shares with
-- load_sourcing_workspace, the thread and run it refuses when they belong to
-- another Role, and the row it returns for a Role with an active search, a
-- running turn in the viewed thread, a running turn in another thread and a
-- pinned run with its evaluation job, pending judgements and rescore batches.
begin;

grant provena_web to postgres with inherit false, set true;

select plan(26);

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261015035609'
      and revision.minimum_runtime_revision = '20261014222656'
      and revision.release_sha is null
  ),
  'the sourcing status revision keeps the previous runtime floor'
);

select has_function(
  'private', 'load_sourcing_status',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid'],
  'the sourcing status door exists'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.load_sourcing_status(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'service_role'),
      (7, 'authenticator'), (8, 'supabase_auth_admin'), (9, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:true,provena_worker:false,provena_backup:false,anon:false,authenticated:false,service_role:false,authenticator:false,supabase_auth_admin:false,public:false',
  'only the web runtime executes the sourcing status door'
);

-- ---------------------------------------------------------------------------
-- Fixtures: an active Role with two threads and a second Role in the same
-- Company, a Role in an archived Company, and a revoked Member.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000020701'),
  ('00000000-0000-4000-8000-000000020702');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000020711',
  '00000000-0000-4000-8000-000000020701',
  'sourcing-status-fixture@example.com',
  'Status CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000020712',
  '00000000-0000-4000-8000-000000020702',
  'sourcing-status-revoked@example.com',
  'Status Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000020721',
    'Sourcing Status Fixture',
    'sourcing-status-fixture',
    'America/New_York',
    '00000000-0000-4000-8000-000000020711'
  ),
  (
    '00000000-0000-4000-8000-000000020722',
    'Sourcing Status Archived',
    'sourcing-status-archived',
    'America/New_York',
    '00000000-0000-4000-8000-000000020711'
  );

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000020731',
    '00000000-0000-4000-8000-000000020721',
    'Status Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000020711'
  ),
  (
    '00000000-0000-4000-8000-000000020732',
    '00000000-0000-4000-8000-000000020721',
    'Other Status Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000020711'
  ),
  (
    '00000000-0000-4000-8000-000000020733',
    '00000000-0000-4000-8000-000000020722',
    'Archived Company Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000020711'
  );

update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000020722';

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000020741', '00000000-0000-4000-8000-000000020731'),
  ('00000000-0000-4000-8000-000000020742', '00000000-0000-4000-8000-000000020732');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000020751',
    '00000000-0000-4000-8000-000000020741',
    1, 'human_edit'::app.brain_version_source, 1,
    'sourcing-status-checksum-a', '{}'::jsonb,
    '00000000-0000-4000-8000-000000020711'
  ),
  (
    '00000000-0000-4000-8000-000000020752',
    '00000000-0000-4000-8000-000000020742',
    1, 'human_edit'::app.brain_version_source, 1,
    'sourcing-status-checksum-b', '{}'::jsonb,
    '00000000-0000-4000-8000-000000020711'
  );

update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000020741'::uuid,
      '00000000-0000-4000-8000-000000020751'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000020742'::uuid,
      '00000000-0000-4000-8000-000000020752'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

-- Role A's threads 1 and 2 and Role B's thread 1. Only thread 1 of Role A and
-- Role B's thread carry a strategy version.
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  (
    '00000000-0000-4000-8000-000000020761',
    '00000000-0000-4000-8000-000000020731',
    'Status thread one',
    '00000000-0000-4000-8000-000000020771',
    '00000000-0000-4000-8000-000000020771'
  ),
  (
    '00000000-0000-4000-8000-000000020762',
    '00000000-0000-4000-8000-000000020731',
    'Status thread two', null, null
  ),
  (
    '00000000-0000-4000-8000-000000020763',
    '00000000-0000-4000-8000-000000020732',
    'Other role thread',
    '00000000-0000-4000-8000-000000020772',
    '00000000-0000-4000-8000-000000020772'
  );

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000020771',
    '00000000-0000-4000-8000-000000020761',
    1, 'human_edit', '00000000-0000-4000-8000-000000020751',
    '{"filters":[],"ranking":[],"sort":"stable"}',
    'No filters', 'No ranking criteria', 'PRO-431 synthetic thread',
    '00000000-0000-4000-8000-000000020711'
  ),
  (
    '00000000-0000-4000-8000-000000020772',
    '00000000-0000-4000-8000-000000020763',
    1, 'human_edit', '00000000-0000-4000-8000-000000020752',
    '{"filters":[],"ranking":[],"sort":"stable"}',
    'No filters', 'No ranking criteria', 'PRO-431 synthetic thread',
    '00000000-0000-4000-8000-000000020711'
  );

-- Role A: run 1 is completed and pinned by the results page; run 2 is the
-- Role's active search. Role B has its own active search.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values
  (
    '00000000-0000-4000-8000-0000000207c1', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000207d1',
    'succeeded'::app.work_status, 1, 'status-run-job-1', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000207f1', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000207c2', 'evaluate-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000207d1',
    'succeeded'::app.work_status, 1, 'status-evaluate-job-1', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000207f2', pg_catalog.transaction_timestamp()
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values
  (
    '00000000-0000-4000-8000-0000000207c3', 'evaluate-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000207d1',
    'pending'::app.work_status, 2, 'status-evaluate-job-2', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000207f3'
  ),
  (
    '00000000-0000-4000-8000-0000000207c4', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000207d2',
    'pending'::app.work_status, 1, 'status-run-job-2', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000207f4'
  ),
  (
    '00000000-0000-4000-8000-0000000207c5', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000207d3',
    'pending'::app.work_status, 1, 'status-run-job-3', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000207f5'
  );

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000000207d1',
  '00000000-0000-4000-8000-000000020731',
  '00000000-0000-4000-8000-000000020761', 1,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000020771',
  '00000000-0000-4000-8000-000000020751', 100, 'completed'::app.run_status,
  '00000000-0000-4000-8000-000000020711',
  '00000000-0000-4000-8000-0000000207c1',
  '00000000-0000-4000-8000-0000000207f1',
  pg_catalog.transaction_timestamp()
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, scanned_count, match_count, near_miss_count,
  pool_total_count
)
values
  (
    '00000000-0000-4000-8000-0000000207d2',
    '00000000-0000-4000-8000-000000020731',
    '00000000-0000-4000-8000-000000020761', 2,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000020771',
    '00000000-0000-4000-8000-000000020751', 100, 'running'::app.run_status,
    '00000000-0000-4000-8000-000000020711',
    '00000000-0000-4000-8000-0000000207c4',
    '00000000-0000-4000-8000-0000000207f4',
    40, 7, 3, 900
  ),
  (
    '00000000-0000-4000-8000-0000000207d3',
    '00000000-0000-4000-8000-000000020732',
    '00000000-0000-4000-8000-000000020763', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000020772',
    '00000000-0000-4000-8000-000000020752', 100, 'queued'::app.run_status,
    '00000000-0000-4000-8000-000000020711',
    '00000000-0000-4000-8000-0000000207c5',
    '00000000-0000-4000-8000-0000000207f5',
    null, null, null, null
  );

-- One person awaiting judgement on run 1, and one persisted rescore batch.
insert into app.people (id, full_name)
values ('00000000-0000-4000-8000-0000000207a1', 'Synthetic Status Person');

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
values (
  '00000000-0000-4000-8000-0000000207a2',
  '00000000-0000-4000-8000-0000000207a1',
  2, 'Synthetic Status Person', '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat('a', 64), pg_catalog.transaction_timestamp()
);

insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, is_net_new, eligibility,
  review_disposition, band, match_rank, match_score, signal_scores_json,
  code_checklist_evidence_json
)
values (
  '00000000-0000-4000-8000-0000000207a3',
  '00000000-0000-4000-8000-0000000207d1',
  '00000000-0000-4000-8000-000000020731',
  '00000000-0000-4000-8000-000000020771',
  '00000000-0000-4000-8000-0000000207a1', null,
  '00000000-0000-4000-8000-0000000207a2',
  1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 60,
  '{}'::jsonb, '{"schemaVersion":3}'::jsonb
);

insert into app.sourcing_rescore_batches (
  sourcing_run_id, batch_index, status, row_count, not_rechecked_count, settled_at
)
values (
  '00000000-0000-4000-8000-0000000207d1', 0, 'persisted', 3, 0,
  pg_catalog.transaction_timestamp()
);

-- One persisted scan page on the running search.
insert into app.sourcing_run_pages (
  sourcing_run_id, page_ordinal, status, returned_count, settled_at
)
values (
  '00000000-0000-4000-8000-0000000207d2', 1, 'persisted', 40,
  pg_catalog.transaction_timestamp()
);

-- A running turn in Role A's thread 1 and a pending turn in its thread 2.
do $seed_turns$
declare
  seed record;
  new_ai_run_id uuid;
  new_job_id uuid;
  prompt_id uuid;
begin
  select prompt_row.id into prompt_id
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'sourcing_chat_turn'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null;

  for seed in
    select * from (
      values
        ('00000000-0000-4000-8000-0000000207b1'::uuid, '00000000-0000-4000-8000-000000020761'::uuid,
          'Find founding AEs', 'processing', 'looking_up', 'ramp'),
        ('00000000-0000-4000-8000-0000000207b2'::uuid, '00000000-0000-4000-8000-000000020762'::uuid,
          'Find fintech SDRs', 'pending', 'queued', null)
    ) as seeded(turn_id, strategy_id, message, status, progress_label, progress_detail)
  loop
    new_ai_run_id := pg_catalog.gen_random_uuid();
    new_job_id := pg_catalog.gen_random_uuid();
    insert into app.ai_runs (
      id, capability, prompt_version_id, provider, model, status,
      idempotency_key, input_manifest_json
    ) values (
      new_ai_run_id, 'sourcing_chat_turn', prompt_id, 'openai', 'gpt-6-sol',
      'pending'::app.work_status, 'status-ai-' || new_ai_run_id::text, '{}'::jsonb
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id
    ) values (
      new_job_id, 'respond-sourcing-chat-v1', 'interactive', 'sourcing_chat_turn',
      pg_catalog.gen_random_uuid(), 'pending'::app.work_status, 1,
      'status-job-' || new_job_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid()
    );
    insert into app.sourcing_chat_turns (
      id, role_id, company_id, strategy_id, member_message, status,
      progress_label, progress_detail, ai_run_id, job_run_id,
      role_brain_version_id, correlation_id, created_by_member_id
    ) values (
      seed.turn_id, '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020721', seed.strategy_id, seed.message,
      seed.status, seed.progress_label, seed.progress_detail, new_ai_run_id,
      new_job_id, '00000000-0000-4000-8000-000000020751',
      pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000020711'
    );
  end loop;
end
$seed_turns$;

-- The doors are owned by the migrator; the rest of the file reads as it does.
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(
  (
    select refused.outcome || ':' || (refused.active_run_id is null)::text
      || ':' || (refused.run_id is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020712',
      '00000000-0000-4000-8000-000000020702',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as refused
  ),
  'actor_forbidden:true:true',
  'a revoked Member is refused and sees nothing'
);

select is(
  (
    select refused.outcome
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020702',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as refused
  ),
  'actor_forbidden',
  'a Member id paired with another identity is refused'
);

select is(
  (
    select refused.outcome
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020733', null, null
    ) as refused
  ),
  'role_not_found',
  'a Role of an archived Company is not found'
);

select is(
  (
    select refused.outcome
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-0000000207ff', null, null
    ) as refused
  ),
  'role_not_found',
  'a Role that does not exist is not found'
);

select is(
  (
    select refused.outcome || ':' || (refused.active_run_id is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020763', null
    ) as refused
  ),
  'thread_not_found:true',
  'another Role''s thread is not found and nothing of the Role is returned'
);

select is(
  (
    select refused.outcome || ':' || (refused.run_status is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      null, '00000000-0000-4000-8000-0000000207d3'
    ) as refused
  ),
  'run_not_found:true',
  'another Role''s run is not found'
);

select is(
  (
    select refused.outcome
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      null, '00000000-0000-4000-8000-0000000207ee'
    ) as refused
  ),
  'run_not_found',
  'a run that does not exist is not found'
);

-- ---------------------------------------------------------------------------
-- Loaded
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731', null, null
    )
  ),
  1,
  'the door returns exactly one row'
);

select is(
  (
    select loaded.outcome
      || ':' || (loaded.active_run_id = '00000000-0000-4000-8000-0000000207d2')::text
      || ':' || loaded.active_run_status
      || ':' || loaded.other_thread_turn_active::text
      || ':' || (loaded.viewed_turn_id is null)::text
      || ':' || (loaded.viewed_thread_current_version_id is null)::text
      || ':' || (loaded.run_id is null)::text
      || ':' || (loaded.run_pending_judgement_count is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as loaded
  ),
  'loaded:true:running:true:true:true:true:true',
  'with no thread or run named, the Role''s active search and the open turns of its threads are reported and nothing of a viewed thread or run'
);

select is(
  (
    select loaded.viewed_turn_id::text
      || ':' || loaded.viewed_turn_status
      || ':' || loaded.viewed_turn_progress_label
      || ':' || loaded.viewed_turn_progress_detail
      || ':' || (loaded.viewed_turn_updated_at is not null)::text
      || ':' || (loaded.viewed_thread_current_version_id
        = '00000000-0000-4000-8000-000000020771')::text
      || ':' || loaded.other_thread_turn_active::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761', null
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207b1:processing:looking_up:ramp:true:true:true',
  'the viewed thread''s running turn and version are reported with the other thread''s turn flagged'
);

select is(
  (
    select loaded.viewed_turn_id::text
      || ':' || loaded.viewed_turn_status
      || ':' || loaded.viewed_turn_progress_label
      || ':' || (loaded.viewed_turn_progress_detail is null)::text
      || ':' || (loaded.viewed_thread_current_version_id is null)::text
      || ':' || loaded.other_thread_turn_active::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020762', null
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207b2:pending:queued:true:true:true',
  'a thread with a pending turn and no version is reported as such'
);

select is(
  (
    select (loaded.thread_run_id is null)::text
      || ':' || (loaded.run_eligible_count is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as loaded
  ),
  'true:true',
  'with no thread named, no search progress is reported'
);

select is(
  (
    select loaded.thread_run_id::text
      || ':' || loaded.thread_run_status
      || ':' || loaded.thread_run_scanned_count::text
      || ':' || loaded.thread_run_match_count::text
      || ':' || loaded.thread_run_near_miss_count::text
      || ':' || loaded.thread_run_pool_total_count::text
      || ':' || loaded.thread_run_persisted_pages::text
      || ':' || (loaded.thread_run_rechecked_count is null)::text
      || ':' || (loaded.thread_run_not_rechecked_count is null)::text
      || ':' || loaded.thread_run_pending_judgement_count::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761', null
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207d2:running:40:7:3:900:1:true:true:0',
  'the viewed thread''s newest search reports the progress the footer shows'
);

select is(
  (
    select (loaded.thread_run_id is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020762', null
    ) as loaded
  ),
  'true',
  'a thread with no search reports no progress'
);

select is(
  (
    select (loaded.run_eligible_count is null)::text
      || ':' || (loaded.run_scored_count is null)::text
      || ':' || (loaded.run_match_count is null)::text
      || ':' || (loaded.run_near_miss_count is null)::text
      || ':' || (loaded.run_hidden_count is null)::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761',
      '00000000-0000-4000-8000-0000000207d1'
    ) as loaded
  ),
  'true:true:true:true:true',
  'a run that is not evaluating reports no scoring figures'
);

select is(
  (
    select loaded.run_id::text
      || ':' || loaded.run_status
      || ':' || (loaded.run_completed_at is not null)::text
      || ':' || loaded.run_evaluation_job_id::text
      || ':' || loaded.run_pending_judgement_count::text
      || ':' || loaded.run_persisted_rescore_batches::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761',
      '00000000-0000-4000-8000-0000000207d1'
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207d1:completed:true:00000000-0000-4000-8000-0000000207c3:1:1',
  'a pinned run reports its status, completion, newest evaluation job, pending judgements and persisted rescore batches'
);

select is(
  (
    select loaded.run_id::text
      || ':' || loaded.run_status
      || ':' || (loaded.run_completed_at is null)::text
      || ':' || (loaded.run_evaluation_job_id is null)::text
      || ':' || loaded.run_pending_judgement_count::text
      || ':' || loaded.run_persisted_rescore_batches::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      null, '00000000-0000-4000-8000-0000000207d2'
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207d2:running:true:true:0:0',
  'a running pinned run has no completion, evaluation job, pending judgement or rescore batch'
);

select is(
  (
    select loaded.active_run_id::text || ':' || loaded.active_run_status
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020732', null, null
    ) as loaded
  ),
  '00000000-0000-4000-8000-0000000207d3:queued',
  'another Role reports its own active search and never this Role''s'
);

-- The viewed thread's turn settles: it is no longer reported, and the other
-- thread's turn is still flagged from thread one's point of view.
set local role provena_migrator;
update app.sourcing_chat_turns
set status = 'failed', error_code = 'provider_timeout',
  completed_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-0000000207b1';
set local role provena_migrator;

select is(
  (
    select loaded.outcome
      || ':' || (loaded.viewed_turn_id is null)::text
      || ':' || (loaded.viewed_turn_status is null)::text
      || ':' || loaded.other_thread_turn_active::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761', null
    ) as loaded
  ),
  'loaded:true:true:true',
  'a settled turn is no longer reported for its thread'
);

-- An archived thread's open turn no longer asks the selector to look.
set local role provena_migrator;
update app.strategies
set archived_at = pg_catalog.transaction_timestamp(),
  archived_by_member_id = '00000000-0000-4000-8000-000000020711'
where id = '00000000-0000-4000-8000-000000020762';
set local role provena_migrator;

select is(
  (
    select loaded.other_thread_turn_active::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761', null
    ) as loaded
  ),
  'false',
  'an archived thread''s open turn is not reported as another chat being busy'
);

-- The running search moves on to scoring: it holds one person awaiting the
-- judge, and its scoring figures are now reported.
set local role provena_migrator;
insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, is_net_new, eligibility,
  review_disposition, band, match_rank, match_score, signal_scores_json,
  code_checklist_evidence_json
)
values (
  '00000000-0000-4000-8000-0000000207a4',
  '00000000-0000-4000-8000-0000000207d2',
  '00000000-0000-4000-8000-000000020731',
  '00000000-0000-4000-8000-000000020771',
  '00000000-0000-4000-8000-0000000207a1', null,
  '00000000-0000-4000-8000-0000000207a2',
  1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 60,
  '{}'::jsonb, '{"schemaVersion":3}'::jsonb
);
update app.sourcing_runs
set status = 'evaluating'::app.run_status
where id = '00000000-0000-4000-8000-0000000207d2';
set local role provena_migrator;

select is(
  (
    select loaded.run_status
      || ':' || loaded.run_eligible_count::text
      || ':' || loaded.run_scored_count::text
      || ':' || loaded.run_match_count::text
      || ':' || loaded.run_near_miss_count::text
      || ':' || loaded.run_hidden_count::text
      || ':' || loaded.run_pending_judgement_count::text
      || ':' || loaded.thread_run_status
      || ':' || loaded.thread_run_pending_judgement_count::text
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731',
      '00000000-0000-4000-8000-000000020761',
      '00000000-0000-4000-8000-0000000207d2'
    ) as loaded
  ),
  'evaluating:1:0:1:0:0:1:evaluating:1',
  'an evaluating run reports its scoring coverage and band counts'
);

-- The web runtime can call the door and gets the same row.
reset role;
set local role provena_web;

select is(
  (
    select loaded.outcome || ':' || loaded.active_run_status
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as loaded
  ),
  'loaded:evaluating',
  'the web runtime reads the status'
);

reset role;

-- A Company archived after the Role was opened closes the door at once.
set local role provena_migrator;
update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000020721';
set local role provena_migrator;

select is(
  (
    select refused.outcome
    from private.load_sourcing_status(
      '00000000-0000-4000-8000-000000020711',
      '00000000-0000-4000-8000-000000020701',
      '00000000-0000-4000-8000-000000020731', null, null
    ) as refused
  ),
  'role_not_found',
  'archiving the Company stops the status read'
);

select * from finish();
rollback;
