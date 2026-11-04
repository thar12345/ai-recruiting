-- PRO-505: the Sourcing card face and details read. Fixtures are written as
-- the migrator directly; the door only reads stored results and snapshots.
begin;

grant provena_web, provena_worker to postgres with inherit false, set true;

select plan(23);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261104210700'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the card profiles revision keeps the previous runtime floor'
);

select has_function(
  'private', 'load_sourcing_card_profiles',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean'],
  'the card profiles door exists'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.load_sourcing_card_profiles(uuid,uuid,uuid,uuid,uuid[],boolean)',
        'EXECUTE'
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
  'only the web runtime executes the card profiles door'
);

-- ---------------------------------------------------------------------------
-- Fixtures: an active Role with a run of two results, a second Role in the
-- same Company with a run of its own, a Role in an archived Company, and a
-- revoked Member.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000027001'),
  ('00000000-0000-4000-8000-000000027002');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000027011',
  '00000000-0000-4000-8000-000000027001',
  'card-profiles-fixture@example.com',
  'Card Profiles CPL'
);

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
)
values (
  '00000000-0000-4000-8000-000000027012',
  '00000000-0000-4000-8000-000000027002',
  'card-profiles-revoked@example.com',
  'Card Profiles Revoked',
  'revoked',
  pg_catalog.transaction_timestamp()
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000027021',
    'Card Profiles Fixture', 'card-profiles-fixture', 'America/New_York',
    '00000000-0000-4000-8000-000000027011'
  ),
  (
    '00000000-0000-4000-8000-000000027022',
    'Card Profiles Archived', 'card-profiles-archived', 'America/New_York',
    '00000000-0000-4000-8000-000000027011'
  );

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027021',
    'Card Profiles Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000027011'
  ),
  (
    '00000000-0000-4000-8000-000000027032',
    '00000000-0000-4000-8000-000000027021',
    'Other Card Profiles Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000027011'
  ),
  (
    '00000000-0000-4000-8000-000000027033',
    '00000000-0000-4000-8000-000000027022',
    'Archived Company Role', 'active', 'America/New_York',
    '00000000-0000-4000-8000-000000027011'
  );

update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000027022';

insert into app.role_brains (id, role_id)
values
  ('00000000-0000-4000-8000-000000027041', '00000000-0000-4000-8000-000000027031'),
  ('00000000-0000-4000-8000-000000027042', '00000000-0000-4000-8000-000000027032');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000027051',
    '00000000-0000-4000-8000-000000027041',
    1, 'human_edit'::app.brain_version_source, 1,
    'card-profiles-checksum-a', '{}'::jsonb,
    '00000000-0000-4000-8000-000000027011'
  ),
  (
    '00000000-0000-4000-8000-000000027052',
    '00000000-0000-4000-8000-000000027042',
    1, 'human_edit'::app.brain_version_source, 1,
    'card-profiles-checksum-b', '{}'::jsonb,
    '00000000-0000-4000-8000-000000027011'
  );

update app.role_brains as brain_row
set current_version_id = approved.version_id,
  latest_approved_version_id = approved.version_id
from (
  values
    (
      '00000000-0000-4000-8000-000000027041'::uuid,
      '00000000-0000-4000-8000-000000027051'::uuid
    ),
    (
      '00000000-0000-4000-8000-000000027042'::uuid,
      '00000000-0000-4000-8000-000000027052'::uuid
    )
) as approved(brain_id, version_id)
where brain_row.id = approved.brain_id;

insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  (
    '00000000-0000-4000-8000-000000027061',
    '00000000-0000-4000-8000-000000027031',
    'Card profiles thread',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-000000027071'
  ),
  (
    '00000000-0000-4000-8000-000000027062',
    '00000000-0000-4000-8000-000000027032',
    'Other card profiles thread',
    '00000000-0000-4000-8000-000000027072',
    '00000000-0000-4000-8000-000000027072'
  );

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
)
values
  (
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-000000027061',
    1, 'human_edit', '00000000-0000-4000-8000-000000027051',
    '{"filters":[],"ranking":[],"sort":"stable"}',
    'No filters', 'No ranking criteria', 'PRO-505 synthetic thread',
    '00000000-0000-4000-8000-000000027011'
  ),
  (
    '00000000-0000-4000-8000-000000027072',
    '00000000-0000-4000-8000-000000027062',
    1, 'human_edit', '00000000-0000-4000-8000-000000027052',
    '{"filters":[],"ranking":[],"sort":"stable"}',
    'No filters', 'No ranking criteria', 'PRO-505 synthetic thread',
    '00000000-0000-4000-8000-000000027011'
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
values
  (
    '00000000-0000-4000-8000-0000000270c1', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000270d1',
    'succeeded'::app.work_status, 1, 'card-profiles-run-job-1', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000270f1', pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270c2', 'execute-sourcing-run-v1', 'bulk',
    'sourcing_run', '00000000-0000-4000-8000-0000000270d2',
    'succeeded'::app.work_status, 1, 'card-profiles-run-job-2', '{}'::jsonb,
    '00000000-0000-4000-8000-0000000270f2', pg_catalog.transaction_timestamp()
  );

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
values
  (
    '00000000-0000-4000-8000-0000000270d1',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027061', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-000000027051', 100, 'completed'::app.run_status,
    '00000000-0000-4000-8000-000000027011',
    '00000000-0000-4000-8000-0000000270c1',
    '00000000-0000-4000-8000-0000000270f1',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270d2',
    '00000000-0000-4000-8000-000000027032',
    '00000000-0000-4000-8000-000000027062', 1,
    'crust_search'::app.run_source, '00000000-0000-4000-8000-000000027072',
    '00000000-0000-4000-8000-000000027052', 100, 'completed'::app.run_status,
    '00000000-0000-4000-8000-000000027011',
    '00000000-0000-4000-8000-0000000270c2',
    '00000000-0000-4000-8000-0000000270f2',
    pg_catalog.transaction_timestamp()
  );

-- The same Role's other run sources: an Exa search (which needs its budget
-- caps), a LinkedIn import and a candidate CSV import (which need an import).
insert into app.imports (
  id, type, company_id, role_id, status, row_count, created_by_member_id,
  completed_at
)
values
  (
    '00000000-0000-4000-8000-0000000270e4', 'linkedin_urls',
    '00000000-0000-4000-8000-000000027021', '00000000-0000-4000-8000-000000027031',
    'succeeded', 0, '00000000-0000-4000-8000-000000027011',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270e5', 'candidate_csv',
    '00000000-0000-4000-8000-000000027021', '00000000-0000-4000-8000-000000027031',
    'succeeded', 0, '00000000-0000-4000-8000-000000027011',
    pg_catalog.transaction_timestamp()
  );

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
select pg_catalog.format('00000000-0000-4000-8000-0000000270c%s', run_index)::uuid,
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  pg_catalog.format('00000000-0000-4000-8000-0000000270d%s', run_index)::uuid,
  'succeeded'::app.work_status, 1,
  pg_catalog.format('card-profiles-run-job-%s', run_index), '{}'::jsonb,
  pg_catalog.format('00000000-0000-4000-8000-0000000270f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(3, 5) as run_index;

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, source_import_id,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, completed_at,
  cost_cap_micro_usd, query_variant_cap
)
select pg_catalog.format('00000000-0000-4000-8000-0000000270d%s', run_index)::uuid,
  '00000000-0000-4000-8000-000000027031',
  '00000000-0000-4000-8000-000000027061',
  run_index - 1,
  case run_index when 3 then 'exa_search' when 4 then 'linkedin_url_import'
    else 'candidate_csv' end::app.run_source,
  case run_index when 4 then '00000000-0000-4000-8000-0000000270e4'::uuid
    when 5 then '00000000-0000-4000-8000-0000000270e5'::uuid end,
  '00000000-0000-4000-8000-000000027071',
  '00000000-0000-4000-8000-000000027051', 100,
  'completed'::app.run_status,
  '00000000-0000-4000-8000-000000027011',
  pg_catalog.format('00000000-0000-4000-8000-0000000270c%s', run_index)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-0000000270f%s', run_index)::uuid,
  pg_catalog.transaction_timestamp(),
  case run_index when 3 then 1000000 end,
  case run_index when 3 then 5 end
from pg_catalog.generate_series(3, 5) as run_index;

insert into app.people (id, full_name)
values
  ('00000000-0000-4000-8000-0000000270a7', 'Synthetic Exa Person'),
  ('00000000-0000-4000-8000-0000000270a9', 'Synthetic Import Person'),
  ('00000000-0000-4000-8000-0000000270ab', 'Synthetic Csv Person'),
  ('00000000-0000-4000-8000-0000000270a1', 'Synthetic Face Person'),
  ('00000000-0000-4000-8000-0000000270a3', 'Synthetic Bare Person'),
  ('00000000-0000-4000-8000-0000000270a5', 'Synthetic Other Role Person');

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
values
  (
    '00000000-0000-4000-8000-0000000270a2',
    '00000000-0000-4000-8000-0000000270a1',
    2, 'Synthetic Face Person',
    '{"schemaVersion":2,"photoUrl":"https://example.test/face.jpg","location":"Lisbon, Portugal","currentTitle":"Engineer"}'::jsonb,
    pg_catalog.repeat('a', 64), pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270a4',
    '00000000-0000-4000-8000-0000000270a3',
    2, 'Synthetic Bare Person',
    '{"schemaVersion":2}'::jsonb,
    pg_catalog.repeat('b', 64), pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270a6',
    '00000000-0000-4000-8000-0000000270a5',
    2, 'Synthetic Other Role Person',
    '{"schemaVersion":2,"location":"Elsewhere"}'::jsonb,
    pg_catalog.repeat('c', 64), pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270a8',
    '00000000-0000-4000-8000-0000000270a7',
    2, 'Synthetic Exa Person',
    '{"schemaVersion":2,"location":"Exa City"}'::jsonb,
    pg_catalog.repeat('d', 64), pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270aa',
    '00000000-0000-4000-8000-0000000270a9',
    2, 'Synthetic Import Person',
    '{"schemaVersion":2,"location":"Import City"}'::jsonb,
    pg_catalog.repeat('e', 64), pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-0000000270ac',
    '00000000-0000-4000-8000-0000000270ab',
    2, 'Synthetic Csv Person',
    '{"schemaVersion":2,"location":"Csv City"}'::jsonb,
    pg_catalog.repeat('f', 64), pg_catalog.transaction_timestamp()
  );

insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, is_net_new, eligibility,
  review_disposition, band, match_rank, match_score, signal_scores_json,
  code_checklist_evidence_json
)
values
  (
    '00000000-0000-4000-8000-0000000270b1',
    '00000000-0000-4000-8000-0000000270d1',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-0000000270a1', null,
    '00000000-0000-4000-8000-0000000270a2',
    1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 60,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-0000000270b2',
    '00000000-0000-4000-8000-0000000270d1',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-0000000270a3', null,
    '00000000-0000-4000-8000-0000000270a4',
    2, true, 'awaiting_judgement', 'not_reviewable', 'match', 2, 50,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-0000000270b3',
    '00000000-0000-4000-8000-0000000270d2',
    '00000000-0000-4000-8000-000000027032',
    '00000000-0000-4000-8000-000000027072',
    '00000000-0000-4000-8000-0000000270a5', null,
    '00000000-0000-4000-8000-0000000270a6',
    1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 40,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-0000000270b4',
    '00000000-0000-4000-8000-0000000270d3',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-0000000270a7', null,
    '00000000-0000-4000-8000-0000000270a8',
    1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 40,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-0000000270b5',
    '00000000-0000-4000-8000-0000000270d4',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-0000000270a9', null,
    '00000000-0000-4000-8000-0000000270aa',
    1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 40,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-0000000270b6',
    '00000000-0000-4000-8000-0000000270d5',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-000000027071',
    '00000000-0000-4000-8000-0000000270ab', null,
    '00000000-0000-4000-8000-0000000270ac',
    1, true, 'awaiting_judgement', 'not_reviewable', 'match', 1, 40,
    '{}'::jsonb, '{"schemaVersion":3}'::jsonb
  );

-- ---------------------------------------------------------------------------
-- The face and the details, as the web runtime.
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array[
        '00000000-0000-4000-8000-0000000270b1',
        '00000000-0000-4000-8000-0000000270b2'
      ]::uuid[], false
    ) as face
    where face.row_json is not null
  ),
  2,
  'a face read returns one row per named result'
);

select is(
  (
    select face.row_json
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], false
    ) as face
    where face.row_json is not null
  ),
  '{
    "resultId": "00000000-0000-4000-8000-0000000270b1",
    "photoUrl": "https://example.test/face.jpg",
    "location": "Lisbon, Portugal"
  }'::jsonb,
  'the face carries exactly the result id, photo and location'
);

select is(
  (
    select face.row_json
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b2']::uuid[], false
    ) as face
    where face.row_json is not null
  ),
  '{
    "resultId": "00000000-0000-4000-8000-0000000270b2",
    "photoUrl": null,
    "location": null
  }'::jsonb,
  'a profile without a photo or location reads as nulls'
);

select ok(
  not exists (
    select 1
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], false
    ) as face
    where face.row_json ? 'profile' or face.row_json ? 'profileSchemaVersion'
  ),
  'a face read never carries the saved profile'
);

select is(
  (
    select face.row_json
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
    where face.row_json is not null
  ),
  '{
    "resultId": "00000000-0000-4000-8000-0000000270b1",
    "photoUrl": "https://example.test/face.jpg",
    "location": "Lisbon, Portugal",
    "profileSchemaVersion": 2,
    "profile": {
      "schemaVersion": 2,
      "photoUrl": "https://example.test/face.jpg",
      "location": "Lisbon, Portugal",
      "currentTitle": "Engineer"
    }
  }'::jsonb,
  'a details read adds the stored schema version and profile'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome || ':' || (face.row_json is null)::text)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270ff']::uuid[], false
    ) as face
  ),
  array['loaded:true'],
  'an id that is not on the run is absent and the read is still loaded'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome || ':' || (face.row_json is null)::text)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array[]::uuid[], false
    ) as face
  ),
  array['loaded:true'],
  'an empty id list is a loaded read with no rows'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b3']::uuid[], true
    ) as face
    where face.row_json is not null
  ),
  0,
  'a result of another Role and run is absent from this run'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array(select pg_catalog.gen_random_uuid()
        from pg_catalog.generate_series(1, 101)), false
    ) as face
  ),
  array['invalid_request'],
  'more than 100 ids are an invalid request'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array[]::uuid[], null
    ) as face
  ),
  array['invalid_request'],
  'a null include flag is an invalid request'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
  ),
  array['actor_forbidden'],
  'a Member with the wrong auth user is forbidden'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027012',
      '00000000-0000-4000-8000-000000027002',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
  ),
  array['actor_forbidden'],
  'a revoked Member is forbidden'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027033',
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
  ),
  array['role_not_found'],
  'a Role in an archived Company is not found'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-0000000270d1',
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
  ),
  array['role_not_found'],
  'an unknown Role is not found'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d2',
      array['00000000-0000-4000-8000-0000000270b3']::uuid[], true
    ) as face
  ),
  array['run_not_found'],
  'another Role''s run is not found under this Role'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      pg_catalog.gen_random_uuid(),
      array['00000000-0000-4000-8000-0000000270b1']::uuid[], true
    ) as face
  ),
  array['run_not_found'],
  'an unknown run is not found'
);

select is(
  (
    select face.row_json
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d3',
      array['00000000-0000-4000-8000-0000000270b4']::uuid[], false
    ) as face
    where face.row_json is not null
  ),
  '{
    "resultId": "00000000-0000-4000-8000-0000000270b4",
    "photoUrl": null,
    "location": "Exa City"
  }'::jsonb,
  'an Exa search run loads'
);

select is(
  (
    select face.row_json
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d4',
      array['00000000-0000-4000-8000-0000000270b5']::uuid[], false
    ) as face
    where face.row_json is not null
  ),
  '{
    "resultId": "00000000-0000-4000-8000-0000000270b5",
    "photoUrl": null,
    "location": "Import City"
  }'::jsonb,
  'a LinkedIn import run loads'
);

select is(
  (
    select pg_catalog.array_agg(face.outcome)
    from private.load_sourcing_card_profiles(
      '00000000-0000-4000-8000-000000027011',
      '00000000-0000-4000-8000-000000027001',
      '00000000-0000-4000-8000-000000027031',
      '00000000-0000-4000-8000-0000000270d5',
      array['00000000-0000-4000-8000-0000000270b6']::uuid[], true
    ) as face
  ),
  array['run_not_found'],
  'a candidate CSV run of the same Role is not found'
);

reset role;
set local role provena_worker;

select throws_ok(
  $$select * from private.load_sourcing_card_profiles(
    '00000000-0000-4000-8000-000000027011',
    '00000000-0000-4000-8000-000000027001',
    '00000000-0000-4000-8000-000000027031',
    '00000000-0000-4000-8000-0000000270d1',
    array['00000000-0000-4000-8000-0000000270b1']::uuid[], true)$$,
  '42501',
  null,
  'the worker runtime cannot call the card profiles door'
);

select * from finish();
rollback;
