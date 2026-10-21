-- PRO-454: the people a stopped search surfaced are not lost to the next one.
-- A Candidacy that only cancelled searches refer to, still surfaced and with no
-- decision on it, is taken over by the next search instead of being answered
-- as a duplicate. Everything else about admission is unchanged: a Candidacy a
-- kept search refers to, one with a decision or past the surfaced state, one
-- nothing refers to, and a person with no Candidacy.
begin;

select plan(19);

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261021233300'
      and revision.minimum_runtime_revision = '20261021042258'
      and revision.release_sha is null
  ),
  'the adoption revision keeps the previous runtime floor'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.admit_checklist_survivor(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,text,boolean)',
        'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:false,provena_worker:false,provena_backup:false,anon:false,authenticated:false,public:false',
  'admission stays an internal helper with no runtime grant'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with a cancelled search (A), a completed search (B) and
-- the search that is running now (C), and six people who each have a
-- Candidacy in a different standing
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000233001');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000233011',
  '00000000-0000-4000-8000-000000233001',
  'adopt-candidacies-fixture@example.test',
  'Adopt Candidacies CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000233021',
  'Adopt Candidacies Fixture',
  'adopt-candidacies-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000233011'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233021',
  'Head of Growth', 'active', 'America/New_York',
  '00000000-0000-4000-8000-000000233011'
);

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000233041', '00000000-0000-4000-8000-000000233031');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000233051',
  '00000000-0000-4000-8000-000000233041',
  1, 'human_edit'::app.brain_version_source, 1,
  'adopt-candidacies-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000233011'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000233051',
  latest_approved_version_id = '00000000-0000-4000-8000-000000233051'
where id = '00000000-0000-4000-8000-000000233041';

insert into app.strategies (id, role_id, thread_number)
values ('00000000-0000-4000-8000-000000233061', '00000000-0000-4000-8000-000000233031', 1);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233061', 1,
  'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000233051',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters', 'No ranking criteria', 'Synthetic adoption fixture.',
  '00000000-0000-4000-8000-000000233011'
);

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values
  (
    '00000000-0000-4000-8000-0000002330c1', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000002330d1',
    'cancelled'::app.work_status, 1, 'adopt-job-1', '{}'::jsonb,
    '00000000-0000-4000-8000-0000002330f1', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000002330c2', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000002330d2',
    'succeeded'::app.work_status, 1, 'adopt-job-2', '{}'::jsonb,
    '00000000-0000-4000-8000-0000002330f2', pg_catalog.transaction_timestamp()
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002330c3', 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002330d3',
  'pending'::app.work_status, 1, 'adopt-job-3', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002330f3'
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values
  (
    '00000000-0000-4000-8000-0000002330d1',
    '00000000-0000-4000-8000-000000233031',
    '00000000-0000-4000-8000-000000233061', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000233071',
    '00000000-0000-4000-8000-000000233051', 100, 'cancelled'::app.run_status,
    '00000000-0000-4000-8000-000000233011',
    '00000000-0000-4000-8000-0000002330c1',
    '00000000-0000-4000-8000-0000002330f1',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000002330d2',
    '00000000-0000-4000-8000-000000233031',
    '00000000-0000-4000-8000-000000233061', 2,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000233071',
    '00000000-0000-4000-8000-000000233051', 100, 'completed'::app.run_status,
    '00000000-0000-4000-8000-000000233011',
    '00000000-0000-4000-8000-0000002330c2',
    '00000000-0000-4000-8000-0000002330f2',
    pg_catalog.transaction_timestamp()
  );

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id
)
values (
  '00000000-0000-4000-8000-0000002330d3',
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233061', 3,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233051', 100, 'queued'::app.run_status,
  '00000000-0000-4000-8000-000000233011',
  '00000000-0000-4000-8000-0000002330c3',
  '00000000-0000-4000-8000-0000002330f3'
);

-- People 1 to 9 and a snapshot each.
insert into app.people (id, full_name)
select pg_catalog.format('00000000-0000-4000-8000-00000023310%s', person_number)::uuid,
  pg_catalog.format('Adoption Person %s', person_number)
from pg_catalog.generate_series(1, 9) as person_number;

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
select pg_catalog.format('00000000-0000-4000-8000-00000023320%s', person_number)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000023310%s', person_number)::uuid,
  2, pg_catalog.format('Adoption Person %s', person_number),
  '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(person_number::text, 64),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 9) as person_number;

-- A Candidacy for each of people 1 to 6, 8 and 9; person 7 has none.
create temporary table adoption_candidacy on commit drop as
select person_number, opened.candidacy_id
from pg_catalog.generate_series(1, 9) as person_number
cross join lateral private.open_candidacy(
  '00000000-0000-4000-8000-000000233031',
  pg_catalog.format('00000000-0000-4000-8000-00000023310%s', person_number)::uuid,
  'system'::app.actor_kind, null, null, null, null,
  'sourcing_run_result', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{}'::jsonb
) as opened
where person_number <> 7;

-- Person 1: only the cancelled search refers to the Candidacy.
-- Person 2: only the completed search does.
-- Person 3: the cancelled search does, but the Candidacy is past surfaced.
-- Person 4: both the cancelled and the completed search do.
-- Person 5: no search refers to it.
-- Person 6: the cancelled search does, and a decision was recorded on it.
insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select pg_catalog.format('00000000-0000-4000-8000-00000023340%s', result_number)::uuid,
  placement.run_id, '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233071',
  pg_catalog.format('00000000-0000-4000-8000-00000023310%s', placement.person_number)::uuid,
  candidacy.candidacy_id,
  pg_catalog.format('00000000-0000-4000-8000-00000023320%s', placement.person_number)::uuid,
  placement.person_number, '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb, true, 'eligible', 'pending'
from (
  values
    (1, 1, '00000000-0000-4000-8000-0000002330d1'::uuid),
    (2, 2, '00000000-0000-4000-8000-0000002330d2'::uuid),
    (3, 3, '00000000-0000-4000-8000-0000002330d1'::uuid),
    (4, 4, '00000000-0000-4000-8000-0000002330d1'::uuid),
    (5, 4, '00000000-0000-4000-8000-0000002330d2'::uuid),
    (6, 6, '00000000-0000-4000-8000-0000002330d1'::uuid)
) as placement(result_number, person_number, run_id)
join adoption_candidacy as candidacy on candidacy.person_number = placement.person_number;

update app.candidacies
set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
where id = (select candidacy_id from adoption_candidacy where person_number = 3);

insert into app.review_actions (
  sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at
)
values (
  '00000000-0000-4000-8000-000000233406',
  (select candidacy_id from adoption_candidacy where person_number = 6),
  'approve'::app.review_action,
  '00000000-0000-4000-8000-000000233011',
  pg_catalog.transaction_timestamp()
);

-- Person 8: the cancelled search opened the Candidacy, the completed search
-- took it over, and a later completed search found the person again.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002330c4', 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-0000002330d4',
  'succeeded'::app.work_status, 1, 'adopt-job-4', '{}'::jsonb,
  '00000000-0000-4000-8000-0000002330f4', pg_catalog.transaction_timestamp()
);

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values (
  '00000000-0000-4000-8000-0000002330d4',
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233061', 4,
  'crust_search'::app.run_source, '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233051', 100, 'completed'::app.run_status,
  '00000000-0000-4000-8000-000000233011',
  '00000000-0000-4000-8000-0000002330c4',
  '00000000-0000-4000-8000-0000002330f4',
  pg_catalog.transaction_timestamp()
);

insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select placement.result_id::uuid, placement.run_id::uuid,
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233108',
  candidacy.candidacy_id,
  '00000000-0000-4000-8000-000000233208', 8, '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb, true, 'eligible', 'pending'
from (
  values
    ('00000000-0000-4000-8000-000000233408', '00000000-0000-4000-8000-0000002330d1'),
    ('00000000-0000-4000-8000-000000233409', '00000000-0000-4000-8000-0000002330d2')
) as placement(result_id, run_id)
cross join (
  select candidacy_id from adoption_candidacy where person_number = 8
) as candidacy;

insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  exclusion_reason, review_disposition
)
values (
  '00000000-0000-4000-8000-000000233410',
  '00000000-0000-4000-8000-0000002330d4',
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233108',
  null,
  '00000000-0000-4000-8000-000000233208', 8, '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb, false, 'duplicate',
  'existing_candidacy', 'not_reviewable'
);

-- Person 9: only the cancelled search surfaced the Candidacy, and the person
-- was suppressed for the Company after that search was stopped.
insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select '00000000-0000-4000-8000-000000233411',
  '00000000-0000-4000-8000-0000002330d1',
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233109',
  candidacy.candidacy_id,
  '00000000-0000-4000-8000-000000233209', 9, '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb, true, 'eligible', 'pending'
from adoption_candidacy as candidacy
where candidacy.person_number = 9;

insert into app.company_suppressions (
  company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000233021',
  '00000000-0000-4000-8000-000000233109',
  'manual', 'cpl_manual', true, 'member'::app.actor_kind,
  '00000000-0000-4000-8000-000000233011'
);

-- ---------------------------------------------------------------------------
-- The Candidates tab leaves out a Candidacy only stopped searches hold
-- ---------------------------------------------------------------------------

select is(
  (
    select (loaded.summary_json ->> 'total') || ':'
      || (loaded.summary_json -> 'stateCounts' ->> 'surfaced') || ':'
      || (loaded.summary_json -> 'stateCounts' ->> 'cpl_approved')
    from private.load_role_candidates(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      null, 0, 100
    ) as loaded
    where loaded.summary_json is not null
  ),
  '6:5:1',
  'people 1 and 9, whom only the stopped search surfaced, are not counted'
);

select is(
  (
    select pg_catalog.string_agg(
      loaded.row_json ->> 'fullName', ',' order by loaded.row_json ->> 'fullName'
    )
    from private.load_role_candidates(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      null, 0, 100
    ) as loaded
    where loaded.row_json is not null
  ),
  'Adoption Person 2,Adoption Person 3,Adoption Person 4,Adoption Person 5,Adoption Person 6,Adoption Person 8',
  'and are not listed either'
);

select is(
  (
    select detail.outcome
    from private.load_role_candidate_detail(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      (select candidacy_id from adoption_candidacy where person_number = 1)
    ) as detail
  ),
  'not_found',
  'the slide-over cannot open a Candidacy only a stopped search holds'
);

select is(
  (
    select detail.outcome
    from private.load_role_candidate_detail(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      (select candidacy_id from adoption_candidacy where person_number = 2)
    ) as detail
  ),
  'loaded',
  'but opens one a kept search also names'
);

-- ---------------------------------------------------------------------------
-- Admission by the search that is running now
-- ---------------------------------------------------------------------------

select is(
  (
    select admitted.eligibility || ':' || coalesce(admitted.exclusion_reason, 'none')
      || ':' || admitted.review_disposition
      || ':' || (admitted.candidacy_id
        = (select candidacy_id from adoption_candidacy where person_number = 1))::text
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233101',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'eligible:none:pending:true',
  'a person only a cancelled search surfaced is eligible on their existing Candidacy'
);

select is(
  (
    select admitted.eligibility || ':' || (admitted.candidacy_id is null)::text
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233101',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, true
    ) as admitted
  ),
  'awaiting_judgement:true',
  'a search with judgement criteria defers that person to judgement as it would a new one'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
      || ':' || admitted.review_disposition
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233102',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy:not_reviewable',
  'a person a completed search surfaced is still a duplicate'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233103',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy',
  'a Candidacy past surfaced is a duplicate even when only a cancelled search refers to it'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233104',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy',
  'a Candidacy a kept search also refers to is a duplicate'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233105',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy',
  'a Candidacy no search refers to is never taken over'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233106',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy',
  'a Candidacy with a recorded decision is never taken over'
);

select is(
  (
    select admitted.eligibility || ':' || (admitted.candidacy_id is not null)::text
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233107',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'eligible:true',
  'a person with no Candidacy still opens one'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
      || ':' || admitted.review_disposition || ':' || (admitted.candidacy_id is null)::text
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233109',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'suppressed:company_suppressed:not_reviewable:true',
  'a person suppressed since the stopped search is not taken back'
);

-- Once the running search keeps the person, no later search can take them
-- over: the Candidacy is referred to by a search that is not cancelled.
insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
values (
  '00000000-0000-4000-8000-000000233407',
  '00000000-0000-4000-8000-0000002330d3',
  '00000000-0000-4000-8000-000000233031',
  '00000000-0000-4000-8000-000000233071',
  '00000000-0000-4000-8000-000000233101',
  (select candidacy_id from adoption_candidacy where person_number = 1),
  '00000000-0000-4000-8000-000000233201', 1, '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb, true, 'eligible', 'pending'
);

select is(
  (
    select admitted.eligibility || ':' || admitted.exclusion_reason
    from private.admit_checklist_survivor(
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-000000233101',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000002330d3',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp(),
      null, null, null, false
    ) as admitted
  ),
  'duplicate:existing_candidacy',
  'once a kept search refers to the Candidacy it is a duplicate again'
);

-- A duplicate says it was found in the search that kept its Candidacy, never
-- in the stopped search that opened it.
select is(
  (
    select (page.rows_json -> 0 -> 'alsoIn' ->> 'runNumber')
      || ':' || (page.rows_json -> 0 -> 'alsoIn' ->> 'runId')
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      '00000000-0000-4000-8000-0000002330d4',
      1, 25, null, 'all', 'all', 'all',
      '00000000-0000-4000-8000-000000233061', 'all'
    ) as page
  ),
  '2:00000000-0000-4000-8000-0000002330d2',
  'a duplicate''s also-in names the kept search that opened its Candidacy, not the stopped one'
);

select is(
  (
    select detail.outcome
    from private.load_role_candidate_detail(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      (select candidacy_id from adoption_candidacy where person_number = 1)
    ) as detail
  ),
  'loaded',
  'and opens it once a kept search names it'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_candidates(
      '00000000-0000-4000-8000-000000233011',
      '00000000-0000-4000-8000-000000233001',
      '00000000-0000-4000-8000-000000233031',
      null, 0, 100
    ) as loaded
    where loaded.row_json ->> 'fullName' = 'Adoption Person 1'
  ),
  1,
  'once a kept search names the Candidacy the Candidates tab lists it'
);

reset role;

select * from finish();
rollback;
