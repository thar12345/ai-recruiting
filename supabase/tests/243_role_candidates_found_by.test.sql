-- PRO-483: the Candidates tab names the sourcing chat that found each
-- candidacy. The v2 doors return the v1 keys plus four found-by keys, resolved
-- from the lowest-numbered non-cancelled run holding an eligible result row for
-- the candidacy; a candidate_csv run, or no run, names no chat. The v1 doors
-- keep their key sets.
begin;

select plan(24);

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261030163102'
      and revision.minimum_runtime_revision = '20261028000544'
      and revision.release_sha is null
  ),
  'the found-by revision keeps the previous runtime floor'
);

select has_function(
  'private', 'load_role_candidates_v2',
  array['uuid', 'uuid', 'uuid', 'text', 'integer', 'integer'],
  'the v2 list door exists'
);

select has_function(
  'private', 'load_role_candidate_detail_v2',
  array['uuid', 'uuid', 'uuid', 'uuid'],
  'the v2 detail door exists'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)',
        'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:true,provena_worker:false,provena_backup:false,anon:false,authenticated:false,public:false',
  'only the web runtime can call the v2 list door'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.load_role_candidate_detail_v2(uuid,uuid,uuid,uuid)',
        'EXECUTE'
      )::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:true,provena_worker:false,provena_backup:false,anon:false,authenticated:false,public:false',
  'only the web runtime can call the v2 detail door'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with five chats. Chat 1 is titled and ran first. Chat 2
-- is untitled and its run was cancelled. Chat 3 is titled and ran after it.
-- Chat 4 is untitled and holds a LinkedIn import. Chat 5 holds a CSV import.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000243001');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000243011',
  '00000000-0000-4000-8000-000000243001',
  'found-by-fixture@example.test',
  'Found By CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000243021',
  'Found By Fixture',
  'found-by-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000243011'
);

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000243031',
  '00000000-0000-4000-8000-000000243021',
  'Head of Growth', 'active', 'America/New_York',
  '00000000-0000-4000-8000-000000243011'
);

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000243041', '00000000-0000-4000-8000-000000243031');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000243051',
  '00000000-0000-4000-8000-000000243041',
  1, 'human_edit'::app.brain_version_source, 1,
  'found-by-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000243011'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000243051',
  latest_approved_version_id = '00000000-0000-4000-8000-000000243051'
where id = '00000000-0000-4000-8000-000000243041';

insert into app.strategies (id, role_id, thread_number, title)
select pg_catalog.format('00000000-0000-4000-8000-00000024306%s', chat.thread_number)::uuid,
  '00000000-0000-4000-8000-000000243031', chat.thread_number, chat.title
from (
  values
    (1, 'SDRs from competitors'),
    (2, null),
    (3, 'Kept chat'),
    (4, null),
    (5, 'Import chat')
) as chat(thread_number, title);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
select pg_catalog.format('00000000-0000-4000-8000-00000024307%s', thread_number)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000024306%s', thread_number)::uuid, 1,
  'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000243051',
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters', 'No ranking criteria', 'Synthetic found-by fixture.',
  '00000000-0000-4000-8000-000000243011'
from pg_catalog.generate_series(1, 5) as thread_number;

insert into app.imports (
  id, type, company_id, role_id, status, row_count, created_by_member_id,
  completed_at
)
values
  (
    '00000000-0000-4000-8000-000000243131', 'linkedin_urls',
    '00000000-0000-4000-8000-000000243021', '00000000-0000-4000-8000-000000243031',
    'succeeded', 0, '00000000-0000-4000-8000-000000243011',
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000243132', 'candidate_csv',
    '00000000-0000-4000-8000-000000243021', '00000000-0000-4000-8000-000000243031',
    'succeeded', 0, '00000000-0000-4000-8000-000000243011',
    pg_catalog.transaction_timestamp()
  );

-- Run n belongs to chat n. Run 2 is cancelled; runs 4 and 5 are imports.
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
select pg_catalog.format('00000000-0000-4000-8000-00000024308%s', run_number)::uuid,
  'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
  pg_catalog.format('00000000-0000-4000-8000-00000024309%s', run_number)::uuid,
  case when run_number = 2 then 'cancelled' else 'succeeded' end::app.work_status,
  1, pg_catalog.format('found-by-job-%s', run_number), '{}'::jsonb,
  pg_catalog.format('00000000-0000-4000-8000-00000024314%s', run_number)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 5) as run_number;

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, source_import_id,
  strategy_version_id, role_brain_version_id, requested_batch_size, status,
  requested_by_member_id, job_run_id, correlation_id, completed_at
)
select pg_catalog.format('00000000-0000-4000-8000-00000024309%s', run_number)::uuid,
  '00000000-0000-4000-8000-000000243031',
  pg_catalog.format('00000000-0000-4000-8000-00000024306%s', run_number)::uuid,
  run_number,
  case run_number when 4 then 'linkedin_url_import' when 5 then 'candidate_csv'
    else 'crust_search' end::app.run_source,
  case run_number when 4 then '00000000-0000-4000-8000-000000243131'::uuid
    when 5 then '00000000-0000-4000-8000-000000243132'::uuid end,
  pg_catalog.format('00000000-0000-4000-8000-00000024307%s', run_number)::uuid,
  '00000000-0000-4000-8000-000000243051', 100,
  case when run_number = 2 then 'cancelled' else 'completed' end::app.run_status,
  '00000000-0000-4000-8000-000000243011',
  pg_catalog.format('00000000-0000-4000-8000-00000024308%s', run_number)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000024314%s', run_number)::uuid,
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 5) as run_number;

insert into app.people (id, full_name)
select pg_catalog.format('00000000-0000-4000-8000-00000024311%s', person_number)::uuid,
  pg_catalog.format('Found By Person %s', person_number)
from pg_catalog.generate_series(1, 7) as person_number;

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
select pg_catalog.format('00000000-0000-4000-8000-00000024312%s', person_number)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000024311%s', person_number)::uuid,
  2, pg_catalog.format('Found By Person %s', person_number),
  '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(person_number::text, 64),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 7) as person_number;

create temporary table found_by_candidacy on commit drop as
select person_number, opened.candidacy_id
from pg_catalog.generate_series(1, 7) as person_number
cross join lateral private.open_candidacy(
  '00000000-0000-4000-8000-000000243031',
  pg_catalog.format('00000000-0000-4000-8000-00000024311%s', person_number)::uuid,
  'system'::app.actor_kind, null, null, null, null,
  'sourcing_run_result', pg_catalog.gen_random_uuid(),
  pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{}'::jsonb
) as opened;

-- Person 1: chat 1 only.
-- Person 2: the cancelled run of chat 2 opened the candidacy, the kept run of
--   chat 3 took it over.
-- Person 3: only the cancelled run of chat 2.
-- Person 4: the LinkedIn import of chat 4.
-- Person 5: the CSV import of chat 5.
-- Person 6: no run at all.
-- Person 7: chat 1 and, later, chat 3.
insert into app.sourcing_run_results (
  sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select pg_catalog.format('00000000-0000-4000-8000-00000024309%s', placement.run_number)::uuid,
  '00000000-0000-4000-8000-000000243031',
  pg_catalog.format('00000000-0000-4000-8000-00000024307%s', placement.run_number)::uuid,
  pg_catalog.format('00000000-0000-4000-8000-00000024311%s', placement.person_number)::uuid,
  candidacy.candidacy_id,
  pg_catalog.format('00000000-0000-4000-8000-00000024312%s', placement.person_number)::uuid,
  placement.person_number,
  '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
  true, 'eligible', 'pending'
from (
  values (1, 1), (2, 2), (2, 3), (3, 2), (4, 4), (5, 5), (7, 1), (7, 3)
) as placement(person_number, run_number)
join found_by_candidacy as candidacy on candidacy.person_number = placement.person_number;

-- A duplicate row of chat 1 for person 6 carries no candidacy and names no chat.
insert into app.sourcing_run_results (
  sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  exclusion_reason, review_disposition
)
values (
  '00000000-0000-4000-8000-000000243091',
  '00000000-0000-4000-8000-000000243031',
  '00000000-0000-4000-8000-000000243071',
  '00000000-0000-4000-8000-000000243116',
  null,
  '00000000-0000-4000-8000-000000243126', 6,
  '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
  false, 'duplicate', 'existing_candidacy', 'not_reviewable'
);

reset role;

create function pg_temp.listed_found_by(person_name text)
returns jsonb
language sql
stable
as $function$
  select pg_catalog.jsonb_build_object(
    'strategyId', loaded.row_json -> 'foundByStrategyId',
    'threadNumber', loaded.row_json -> 'foundByThreadNumber',
    'threadTitle', loaded.row_json -> 'foundByThreadTitle',
    'runSource', loaded.row_json -> 'foundByRunSource')
  from private.load_role_candidates_v2(
    '00000000-0000-4000-8000-000000243011',
    '00000000-0000-4000-8000-000000243001',
    '00000000-0000-4000-8000-000000243031',
    null, 0, 100
  ) as loaded
  where loaded.row_json ->> 'fullName' = person_name
$function$;

-- ---------------------------------------------------------------------------
-- The list door
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.string_agg(
      loaded.row_json ->> 'fullName', ',' order by loaded.row_json ->> 'fullName'
    )
    from private.load_role_candidates_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      null, 0, 100
    ) as loaded
    where loaded.row_json is not null
  ),
  'Found By Person 1,Found By Person 2,Found By Person 4,Found By Person 5,Found By Person 6,Found By Person 7',
  'a candidacy only a stopped search holds is not listed'
);

select is(
  (
    select (loaded.summary_json ->> 'total') || ':'
      || (loaded.summary_json -> 'stateCounts' ->> 'surfaced')
    from private.load_role_candidates_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      null, 0, 100
    ) as loaded
    where loaded.summary_json is not null
  ),
  '6:6',
  'and is not counted'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 1') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', '00000000-0000-4000-8000-000000243061',
    'threadNumber', 1, 'threadTitle', 'SDRs from competitors',
    'runSource', 'crust_search'),
  'a candidacy names the thread, number, title and source of the run that holds it'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 2') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', '00000000-0000-4000-8000-000000243063',
    'threadNumber', 3, 'threadTitle', 'Kept chat',
    'runSource', 'crust_search'),
  'a candidacy a cancelled run opened and a kept run took over names the kept run''s chat'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 7') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', '00000000-0000-4000-8000-000000243061',
    'threadNumber', 1, 'threadTitle', 'SDRs from competitors',
    'runSource', 'crust_search'),
  'a candidacy two kept runs hold names the earlier run''s chat'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 4') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', '00000000-0000-4000-8000-000000243064',
    'threadNumber', 4, 'threadTitle', null,
    'runSource', 'linkedin_url_import'),
  'a LinkedIn import reports its thread, its null title and its source'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 5') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', null, 'threadNumber', null, 'threadTitle', null, 'runSource', null),
  'a candidate_csv run names no chat'
);

select is(
  (select found_by from (select pg_temp.listed_found_by('Found By Person 6') as found_by) as read),
  pg_catalog.jsonb_build_object(
    'strategyId', null, 'threadNumber', null, 'threadTitle', null, 'runSource', null),
  'a candidacy no run holds names no chat'
);

select is(
  (
    select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from private.load_role_candidates_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      null, 0, 100
    ) as loaded,
    pg_catalog.jsonb_object_keys(loaded.row_json) as key
    where loaded.row_json ->> 'fullName' = 'Found By Person 1'
  ),
  array['candidacyId', 'currentCompanyName', 'currentState', 'currentTitle',
    'foundByRunSource', 'foundByStrategyId', 'foundByThreadNumber',
    'foundByThreadTitle', 'fullName', 'linkedinOnly', 'lockVersion', 'personId',
    'score', 'stateSince', 'tier'],
  'a v2 row carries the v1 keys and the four found-by keys'
);

select is(
  (
    select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from private.load_role_candidates(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      null, 0, 100
    ) as loaded,
    pg_catalog.jsonb_object_keys(loaded.row_json) as key
    where loaded.row_json ->> 'fullName' = 'Found By Person 1'
  ),
  array['candidacyId', 'currentCompanyName', 'currentState', 'currentTitle',
    'fullName', 'linkedinOnly', 'lockVersion', 'personId', 'score', 'stateSince',
    'tier'],
  'the v1 door keeps its key set'
);

select is(
  (
    select loaded.outcome
    from private.load_role_candidates_v2(
      '00000000-0000-4000-8000-000000243011',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000243031',
      null, 0, 100
    ) as loaded
  ),
  'actor_forbidden',
  'a wrong auth user is forbidden'
);

select is(
  (
    select loaded.outcome
    from private.load_role_candidates_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      null, 0, 0
    ) as loaded
  ),
  'invalid_request',
  'a limit of zero is an invalid request'
);

-- ---------------------------------------------------------------------------
-- The detail door
-- ---------------------------------------------------------------------------

select is(
  (
    select detail.detail_json -> 'foundByThreadTitle'
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 2)
    ) as detail
  ),
  '"Kept chat"'::jsonb,
  'the detail names the same chat as the list'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'strategyId', detail.detail_json -> 'foundByStrategyId',
      'threadNumber', detail.detail_json -> 'foundByThreadNumber',
      'runSource', detail.detail_json -> 'foundByRunSource')
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 4)
    ) as detail
  ),
  pg_catalog.jsonb_build_object(
    'strategyId', '00000000-0000-4000-8000-000000243064',
    'threadNumber', 4, 'runSource', 'linkedin_url_import'),
  'the detail of a LinkedIn import names its thread and source'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'strategyId', detail.detail_json -> 'foundByStrategyId',
      'threadNumber', detail.detail_json -> 'foundByThreadNumber',
      'threadTitle', detail.detail_json -> 'foundByThreadTitle',
      'runSource', detail.detail_json -> 'foundByRunSource')
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 5)
    ) as detail
  ),
  pg_catalog.jsonb_build_object(
    'strategyId', null, 'threadNumber', null, 'threadTitle', null, 'runSource', null),
  'the detail of a candidate_csv candidacy names no chat'
);

select is(
  (
    select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 1)
    ) as detail,
    pg_catalog.jsonb_object_keys(detail.detail_json) as key
  ),
  array['candidacyId', 'currentCompanyName', 'currentState', 'currentTitle',
    'foundByRunSource', 'foundByStrategyId', 'foundByThreadNumber',
    'foundByThreadTitle', 'fullName', 'headline', 'history', 'linkedinOnly',
    'profile', 'score', 'stateSince', 'tier'],
  'a v2 detail carries the v1 keys and the four found-by keys'
);

select is(
  (
    select pg_catalog.array_agg(key order by key collate pg_catalog."C")
    from private.load_role_candidate_detail(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 1)
    ) as detail,
    pg_catalog.jsonb_object_keys(detail.detail_json) as key
  ),
  array['candidacyId', 'currentCompanyName', 'currentState', 'currentTitle',
    'fullName', 'headline', 'history', 'linkedinOnly', 'profile', 'score',
    'stateSince', 'tier'],
  'the v1 detail door keeps its key set'
);

select is(
  (
    select detail.outcome
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      '00000000-0000-4000-8000-000000243001',
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 3)
    ) as detail
  ),
  'not_found',
  'the detail of a candidacy only a stopped search holds is not found'
);

select is(
  (
    select detail.outcome
    from private.load_role_candidate_detail_v2(
      '00000000-0000-4000-8000-000000243011',
      pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000243031',
      (select candidacy_id from found_by_candidacy where person_number = 1)
    ) as detail
  ),
  'actor_forbidden',
  'a wrong auth user cannot read the detail'
);

select * from finish();
rollback;
