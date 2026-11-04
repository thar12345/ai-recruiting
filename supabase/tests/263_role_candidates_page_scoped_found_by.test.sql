-- PRO-508: private.load_role_candidates_v2 resolves the finding chat only for
-- the returned page and evaluates the stopped-search exclusion over the Role's
-- candidacies as one NOT EXISTS. Rows, order, counts and found-by must equal
-- what the v1 door and the previous definition returned.
begin;

select plan(21);

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261104020100'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the page-scoped found-by revision keeps the previous runtime floor'
);

select has_function(
  'private', 'load_role_candidates_v2',
  array['uuid', 'uuid', 'uuid', 'text', 'integer', 'integer'],
  'the v2 list door exists'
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

select ok(
  pg_catalog.pg_get_functiondef(
    'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure)
    not like '%candidacy_held_only_by_stopped_searches%',
  'the v2 list door no longer calls the stopped-search helper once per candidacy'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one Role with three chats. Run 1 and run 3 are kept; run 2 was
-- cancelled. Ten people, opened in order with a state time one minute apart,
-- except people 6 and 7, who share a time so the candidacy id breaks the tie.
--   1 A  chat 1 only
--   2 B  cancelled chat 2 opened it, kept chat 3 took over
--   3 C  cancelled chat 2 only, surfaced, no decision: left out
--   4 D  cancelled chat 2 only, moved past surfaced: listed
--   5 E  cancelled chat 2 only, surfaced, with a review decision: listed
--   6 F  no run
--   7 G  chat 1 and chat 3
--   8 H  cancelled chat 2 only, surfaced, no decision: left out
--   9 I  chat 3 only
--  10 J  chat 1 only
-- ---------------------------------------------------------------------------

create function pg_temp.rid(n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

insert into auth.users (id) values (pg_temp.rid(263001));

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (pg_temp.rid(263011), pg_temp.rid(263001), 'page-found-by@example.test', 'Page Found By');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (pg_temp.rid(263021), 'Page Found By Fixture', 'page-found-by-fixture',
  'America/New_York', pg_temp.rid(263011));

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (pg_temp.rid(263031), pg_temp.rid(263021), 'Head of Growth', 'active',
  'America/New_York', pg_temp.rid(263011));

insert into app.role_brains (id, role_id)
values (pg_temp.rid(263041), pg_temp.rid(263031));

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (pg_temp.rid(263051), pg_temp.rid(263041), 1,
  'human_edit'::app.brain_version_source, 1,
  'page-found-by-fixture-checksum', '{}'::jsonb, pg_temp.rid(263011));

update app.role_brains
set current_version_id = pg_temp.rid(263051),
  latest_approved_version_id = pg_temp.rid(263051)
where id = pg_temp.rid(263041);

insert into app.strategies (id, role_id, thread_number, title)
select pg_temp.rid(263060 + chat.thread_number), pg_temp.rid(263031),
  chat.thread_number, chat.title
from (values (1, 'First chat'), (2, null), (3, 'Kept chat')) as chat(thread_number, title);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
select pg_temp.rid(263070 + thread_number), pg_temp.rid(263060 + thread_number), 1,
  'human_edit'::app.strategy_version_source, pg_temp.rid(263051),
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters', 'No ranking criteria', 'Synthetic page-scoped found-by fixture.',
  pg_temp.rid(263011)
from pg_catalog.generate_series(1, 3) as thread_number;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
select pg_temp.rid(263080 + run_number), 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', pg_temp.rid(263090 + run_number),
  case when run_number = 2 then 'cancelled' else 'succeeded' end::app.work_status,
  1, pg_catalog.format('page-found-by-job-%s', run_number), '{}'::jsonb,
  pg_temp.rid(263140 + run_number), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 3) as run_number;

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
select pg_temp.rid(263090 + run_number), pg_temp.rid(263031),
  pg_temp.rid(263060 + run_number), run_number, 'crust_search'::app.run_source,
  pg_temp.rid(263070 + run_number), pg_temp.rid(263051), 100,
  case when run_number = 2 then 'cancelled' else 'completed' end::app.run_status,
  pg_temp.rid(263011), pg_temp.rid(263080 + run_number),
  pg_temp.rid(263140 + run_number), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 3) as run_number;

insert into app.people (id, full_name)
select pg_temp.rid(263110 + person_number),
  pg_catalog.format('Page Person %s', pg_catalog.lpad(person_number::text, 2, '0'))
from pg_catalog.generate_series(1, 10) as person_number;

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
select pg_temp.rid(263120 + person_number), pg_temp.rid(263110 + person_number),
  2, pg_catalog.format('Page Person %s', pg_catalog.lpad(person_number::text, 2, '0')),
  '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(pg_catalog.to_hex(person_number), 64),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 10) as person_number;

create temporary table page_candidacy on commit drop as
select person_number, opened.candidacy_id
from pg_catalog.generate_series(1, 10) as person_number
cross join lateral private.open_candidacy(
  pg_temp.rid(263031), pg_temp.rid(263110 + person_number),
  'system'::app.actor_kind, null, null, null, null,
  'sourcing_run_result', pg_catalog.gen_random_uuid(),
  '2026-10-01 12:00:00+00'::timestamptz
    + pg_catalog.make_interval(mins => case when person_number = 7 then 6 else person_number end),
  pg_catalog.gen_random_uuid(), '{}'::jsonb
) as opened;

insert into app.sourcing_run_results (
  sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select pg_temp.rid(263090 + placement.run_number), pg_temp.rid(263031),
  pg_temp.rid(263070 + placement.run_number),
  pg_temp.rid(263110 + placement.person_number), candidacy.candidacy_id,
  pg_temp.rid(263120 + placement.person_number), placement.person_number,
  '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
  true, 'eligible', 'pending'
from (
  values (1, 1), (2, 2), (2, 3), (3, 2), (4, 2), (5, 2), (7, 1), (7, 3),
    (8, 2), (9, 3), (10, 1)
) as placement(person_number, run_number)
join page_candidacy as candidacy on candidacy.person_number = placement.person_number;

update app.candidacies
set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
where id = (select candidacy_id from page_candidacy where person_number = 4);

insert into app.review_actions (
  sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at
)
select result_row.id, result_row.candidacy_id, 'approve'::app.review_action,
  pg_temp.rid(263011), pg_catalog.transaction_timestamp()
from app.sourcing_run_results as result_row
where result_row.candidacy_id = (select candidacy_id from page_candidacy where person_number = 5);

reset role;

-- The door is granted to the web runtime only, so every read is made as
-- provena_web. Results are kept in psql variables, which the postgres role
-- asserts on after the role is reset.
\set actor_member 00000000-0000-4000-8000-000000263011
\set actor_auth 00000000-0000-4000-8000-000000263001
\set role_id 00000000-0000-4000-8000-000000263031

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as full_v2,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as full_v1,
  (select loaded.summary_json
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) as loaded
   where loaded.summary_json is not null) as summary_v2,
  (select loaded.summary_json
   from private.load_role_candidates(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) as loaded
   where loaded.summary_json is not null) as summary_v1,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'surfaced', 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as state_v2,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'surfaced', 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as state_v1,
  (select loaded.summary_json
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'surfaced', 0, 100
   ) as loaded
   where loaded.summary_json is not null) as state_summary_v2,
  (select loaded.summary_json
   from private.load_role_candidates(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'surfaced', 0, 100
   ) as loaded
   where loaded.summary_json is not null) as state_summary_v1
\gset

select
  (select coalesce(pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord), '[]'::jsonb)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 2
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page0,
  (select coalesce(pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord), '[]'::jsonb)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 2, 2
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page1,
  (select coalesce(pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord), '[]'::jsonb)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 4, 2
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page2,
  (select coalesce(pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord), '[]'::jsonb)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 6, 2
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page3,
  (select coalesce(pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord), '[]'::jsonb)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 8, 2
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page4,
  (select loaded.summary_json
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 4, 2
   ) as loaded
   where loaded.summary_json is not null) as page2_summary
\gset

select
  (select loaded.outcome
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid, null, 0, 100
   ) as loaded) as forbidden_list,
  (select loaded.outcome
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid(), null, 0, 100
   ) as loaded) as missing_role_list,
  (select loaded.outcome
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 0
   ) as loaded) as invalid_limit_list,
  (select loaded.outcome
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, -1, 10
   ) as loaded) as invalid_offset_list,
  (select loaded.outcome
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'not_a_state', 0, 10
   ) as loaded) as invalid_state_list
\gset

reset role;

create function pg_temp.found_by_thread(listed_rows jsonb)
returns jsonb
language sql
stable
as $function$
  select pg_catalog.jsonb_object_agg(
    listed.value ->> 'fullName', listed.value -> 'foundByThreadNumber')
  from pg_catalog.jsonb_array_elements(listed_rows) as listed(value)
$function$;

create function pg_temp.without_found_by(listed_rows jsonb)
returns jsonb
language sql
stable
as $function$
  select pg_catalog.jsonb_agg(
    listed.value - 'foundByStrategyId' - 'foundByThreadNumber'
      - 'foundByThreadTitle' - 'foundByRunSource'
    order by listed.ord)
  from pg_catalog.jsonb_array_elements(listed_rows) with ordinality as listed(value, ord)
$function$;

-- ---------------------------------------------------------------------------
-- The stopped-search exclusion
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.string_agg(
      listed.value ->> 'fullName', ',' order by listed.value ->> 'fullName')
    from pg_catalog.jsonb_array_elements(:'full_v2'::jsonb) as listed(value)
  ),
  'Page Person 01,Page Person 02,Page Person 04,Page Person 05,Page Person 06,Page Person 07,Page Person 09,Page Person 10',
  'candidacies only a stopped search holds are left out unless they moved past surfaced or carry a decision'
);

select is(
  (:'summary_v2'::jsonb ->> 'total') || ':'
    || (:'summary_v2'::jsonb -> 'stateCounts' ->> 'surfaced') || ':'
    || (:'summary_v2'::jsonb -> 'stateCounts' ->> 'cpl_approved'),
  '8:7:1',
  'and are not counted'
);

select is(
  pg_temp.found_by_thread(:'full_v2'::jsonb),
  '{
    "Page Person 01": 1, "Page Person 02": 3, "Page Person 04": null,
    "Page Person 05": null, "Page Person 06": null, "Page Person 07": 1,
    "Page Person 09": 3, "Page Person 10": 1
  }'::jsonb,
  'each row names the lowest-numbered kept run''s chat and a candidacy only a stopped search holds names none'
);

-- ---------------------------------------------------------------------------
-- Parity with the v1 door
-- ---------------------------------------------------------------------------

select is(
  pg_temp.without_found_by(:'full_v2'::jsonb),
  :'full_v1'::jsonb,
  'v2 returns the v1 rows in the v1 order'
);

select is(:'summary_v2'::jsonb, :'summary_v1'::jsonb, 'v2 returns the v1 summary');

select is(
  pg_temp.without_found_by(:'state_v2'::jsonb),
  :'state_v1'::jsonb,
  'a state filter returns the v1 rows in the v1 order'
);

select is(
  :'state_summary_v2'::jsonb,
  :'state_summary_v1'::jsonb,
  'a state filter returns the v1 summary'
);

select is(
  (
    select pg_catalog.jsonb_array_length(:'state_v2'::jsonb)::text || ':'
      || (:'state_summary_v2'::jsonb ->> 'total') || ':'
      || (:'state_summary_v2'::jsonb ->> 'filteredTotal') || ':'
      || (:'state_summary_v2'::jsonb -> 'stateCounts' ->> 'cpl_approved')
  ),
  '7:8:7:1',
  'a state filter narrows the rows and the filtered total but not the counts'
);

select is(
  (
    select pg_catalog.array_agg((listed.value ->> 'candidacyId')::uuid order by listed.ord)
    from pg_catalog.jsonb_array_elements(:'full_v2'::jsonb) with ordinality as listed(value, ord)
  ),
  (
    select pg_catalog.array_agg(
      (listed.value ->> 'candidacyId')::uuid
      order by (listed.value ->> 'stateSince')::timestamptz desc,
        (listed.value ->> 'candidacyId')::uuid)
    from pg_catalog.jsonb_array_elements(:'full_v2'::jsonb) as listed(value)
  ),
  'rows are ordered by state time, newest first, then candidacy id'
);

-- ---------------------------------------------------------------------------
-- Paging
-- ---------------------------------------------------------------------------

select is(
  (:'page0'::jsonb) || (:'page1'::jsonb) || (:'page2'::jsonb)
    || (:'page3'::jsonb) || (:'page4'::jsonb),
  :'full_v2'::jsonb,
  'pages of two read in turn concatenate to the single full read, found-by included'
);

select is(
  pg_catalog.jsonb_array_length(:'page0'::jsonb)::text || ','
    || pg_catalog.jsonb_array_length(:'page1'::jsonb)::text || ','
    || pg_catalog.jsonb_array_length(:'page2'::jsonb)::text || ','
    || pg_catalog.jsonb_array_length(:'page3'::jsonb)::text || ','
    || pg_catalog.jsonb_array_length(:'page4'::jsonb)::text,
  '2,2,2,2,0',
  'a page holds at most its limit and a page past the end is empty'
);

select is(
  pg_catalog.jsonb_build_object(
    'total', :'page2_summary'::jsonb -> 'total',
    'filteredTotal', :'page2_summary'::jsonb -> 'filteredTotal',
    'offset', :'page2_summary'::jsonb -> 'offset',
    'limit', :'page2_summary'::jsonb -> 'limit',
    'pageCount', :'page2_summary'::jsonb -> 'pageCount'),
  '{"total": 8, "filteredTotal": 8, "offset": 4, "limit": 2, "pageCount": 4}'::jsonb,
  'a page summary counts the whole Role, not the page'
);

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(:'forbidden_list'::text, 'actor_forbidden', 'a wrong auth user is forbidden');

select is(:'missing_role_list'::text, 'role_not_found', 'an unknown Role is not found');

select is(:'invalid_limit_list'::text, 'invalid_request', 'a limit of zero is an invalid request');

select is(:'invalid_offset_list'::text, 'invalid_request', 'a negative offset is an invalid request');

select is(:'invalid_state_list'::text, 'invalid_request', 'an unknown state is an invalid request');

select * from finish();
rollback;
