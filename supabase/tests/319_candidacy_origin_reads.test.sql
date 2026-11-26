-- PRO-637: the Candidates list, the candidate detail and the Ready pool name the
-- origin of each candidacy. The v3 and v2 doors return the keys of the doors
-- they copy plus origin, with the same scope, order and outcomes; the older
-- doors keep their key sets for a web build that has not rolled yet.
begin;

select plan(36);

-- ---------------------------------------------------------------------------
-- Revision and grants
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261120100743'
      and revision.minimum_runtime_revision = '20261117030958'
      and revision.release_sha is null
  ),
  'the candidacy origin reads revision keeps the previous runtime floor'
);

select has_function(
  'private', 'load_role_candidates_v3',
  array['uuid', 'uuid', 'uuid', 'text', 'integer', 'integer'],
  'the v3 list door exists'
);

select has_function(
  'private', 'load_role_candidate_detail_v3',
  array['uuid', 'uuid', 'uuid', 'uuid'],
  'the v3 detail door exists'
);

select has_function(
  'private', 'load_ready_pool_v2',
  array['uuid', 'uuid', 'uuid'],
  'the v2 Ready pool door exists'
);

create temporary table origin_doors (ordinal integer primary key, signature text not null)
  on commit drop;
insert into origin_doors values
  (1, 'private.load_role_candidates_v3(uuid,uuid,uuid,text,integer,integer)'),
  (2, 'private.load_role_candidate_detail_v3(uuid,uuid,uuid,uuid)'),
  (3, 'private.load_ready_pool_v2(uuid,uuid,uuid)'),
  (4, 'private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)'),
  (5, 'private.load_role_candidates_v2(uuid,uuid,uuid,text,integer,integer)'),
  (6, 'private.load_role_candidate_detail(uuid,uuid,uuid,uuid)'),
  (7, 'private.load_role_candidate_detail_v2(uuid,uuid,uuid,uuid)'),
  (8, 'private.load_ready_pool(uuid,uuid,uuid)');

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name, door.signature, 'EXECUTE')::text,
      ',' order by role_row.ordinal)
    from origin_doors as door
    cross join (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'provena_release_operator'), (5, 'anon'), (6, 'authenticated'),
      (7, 'public')
    ) as role_row(ordinal, role_name)
    where door.ordinal = 1),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,anon:false,authenticated:false,public:false',
  'only the web runtime can call the v3 list door'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name, door.signature, 'EXECUTE')::text,
      ',' order by role_row.ordinal)
    from origin_doors as door
    cross join (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'provena_release_operator'), (5, 'anon'), (6, 'authenticated'),
      (7, 'public')
    ) as role_row(ordinal, role_name)
    where door.ordinal = 2),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,anon:false,authenticated:false,public:false',
  'only the web runtime can call the v3 detail door'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name, door.signature, 'EXECUTE')::text,
      ',' order by role_row.ordinal)
    from origin_doors as door
    cross join (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'provena_release_operator'), (5, 'anon'), (6, 'authenticated'),
      (7, 'public')
    ) as role_row(ordinal, role_name)
    where door.ordinal = 3),
  'provena_web:true,provena_worker:false,provena_backup:false,provena_release_operator:false,anon:false,authenticated:false,public:false',
  'only the web runtime can call the v2 Ready pool door'
);

select is(
  (
    select pg_catalog.string_agg(
      door.ordinal::text || ':' || pg_catalog.has_function_privilege(
        'provena_web', door.signature, 'EXECUTE')::text
      || pg_catalog.has_function_privilege(
        'provena_worker', door.signature, 'EXECUTE')::text
      || pg_catalog.has_function_privilege(
        'provena_backup', door.signature, 'EXECUTE')::text,
      ',' order by door.ordinal)
    from origin_doors as door
    where door.ordinal >= 4),
  '4:truefalsefalse,5:truefalsefalse,6:truefalsefalse,7:truefalsefalse,8:truefalsefalse',
  'the five older doors still exist and stay web-only'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.load_role_candidates_v3(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure)
    not like '%candidacy_held_only_by_stopped_searches%',
  'the v3 list door does not call the stopped-search helper once per candidacy'
);

-- ---------------------------------------------------------------------------
-- Fixtures. Role 1 holds four candidacies:
--   A  default origin, surfaced, found by a titled chat
--   B  autonomous_sourcing, cpl_approved, no run
--   C  default origin, cpl_approved, no run
--   D  surfaced, held only by a stopped search: left out of every read
-- Role 2 holds candidacy E.
-- ---------------------------------------------------------------------------

create function pg_temp.rid(n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

insert into auth.users (id) values (pg_temp.rid(319001));

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (pg_temp.rid(319011), pg_temp.rid(319001), 'origin-reads@example.test', 'Origin Reads');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (pg_temp.rid(319021), 'Origin Reads Fixture', 'origin-reads-fixture',
  'America/New_York', pg_temp.rid(319011));

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values
  (pg_temp.rid(319031), pg_temp.rid(319021), 'Head of Growth', 'active',
    'America/New_York', pg_temp.rid(319011)),
  (pg_temp.rid(319032), pg_temp.rid(319021), 'Head of Sales', 'active',
    'America/New_York', pg_temp.rid(319011));

insert into app.role_brains (id, role_id)
values (pg_temp.rid(319041), pg_temp.rid(319031));

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
)
values (pg_temp.rid(319051), pg_temp.rid(319041), 1,
  'human_edit'::app.brain_version_source, 1,
  'origin-reads-fixture-checksum', '{}'::jsonb, pg_temp.rid(319011));

update app.role_brains
set current_version_id = pg_temp.rid(319051),
  latest_approved_version_id = pg_temp.rid(319051)
where id = pg_temp.rid(319041);

-- Chat 1 is titled and ran to completion; chat 2 was stopped.
insert into app.strategies (id, role_id, thread_number, title)
values
  (pg_temp.rid(319061), pg_temp.rid(319031), 1, 'Origin chat'),
  (pg_temp.rid(319062), pg_temp.rid(319031), 2, null);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
)
select pg_temp.rid(319070 + thread_number), pg_temp.rid(319060 + thread_number), 1,
  'human_edit'::app.strategy_version_source, pg_temp.rid(319051),
  '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
  'No filters', 'No ranking criteria', 'Synthetic candidacy origin fixture.',
  pg_temp.rid(319011)
from pg_catalog.generate_series(1, 2) as thread_number;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id, completed_at
)
select pg_temp.rid(319080 + run_number), 'execute-sourcing-run-v1', 'bulk',
  'sourcing_run', pg_temp.rid(319090 + run_number),
  case when run_number = 2 then 'cancelled' else 'succeeded' end::app.work_status,
  1, pg_catalog.format('origin-reads-job-%s', run_number), '{}'::jsonb,
  pg_temp.rid(319140 + run_number), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 2) as run_number;

insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id,
  role_brain_version_id, requested_batch_size, status, requested_by_member_id,
  job_run_id, correlation_id, completed_at
)
select pg_temp.rid(319090 + run_number), pg_temp.rid(319031),
  pg_temp.rid(319060 + run_number), run_number, 'crust_search'::app.run_source,
  pg_temp.rid(319070 + run_number), pg_temp.rid(319051), 100,
  case when run_number = 2 then 'cancelled' else 'completed' end::app.run_status,
  pg_temp.rid(319011), pg_temp.rid(319080 + run_number),
  pg_temp.rid(319140 + run_number), pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 2) as run_number;

insert into app.people (id, full_name)
select pg_temp.rid(319110 + person_number),
  pg_catalog.format('Origin Person %s', person_number)
from pg_catalog.generate_series(1, 5) as person_number;

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at
)
select pg_temp.rid(319120 + person_number), pg_temp.rid(319110 + person_number),
  2, pg_catalog.format('Origin Person %s', person_number),
  '{"schemaVersion":2}'::jsonb,
  pg_catalog.repeat(pg_catalog.to_hex(person_number), 64),
  pg_catalog.transaction_timestamp()
from pg_catalog.generate_series(1, 5) as person_number;

-- Person 1 to 4 are Role 1's A to D; person 5 is E in Role 2. Every candidacy is
-- opened by the door every path uses, so each starts with the default origin.
create temporary table origin_candidacy on commit drop as
select person_number, opened.candidacy_id
from pg_catalog.generate_series(1, 5) as person_number
cross join lateral private.open_candidacy(
  case when person_number = 5 then pg_temp.rid(319032) else pg_temp.rid(319031) end,
  pg_temp.rid(319110 + person_number),
  'system'::app.actor_kind, null, null, null, null,
  'sourcing_run_result', pg_catalog.gen_random_uuid(),
  '2026-10-01 12:00:00+00'::timestamptz + pg_catalog.make_interval(mins => person_number),
  pg_catalog.gen_random_uuid(), '{}'::jsonb
) as opened;

insert into app.sourcing_run_results (
  sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, signal_scores_json, is_net_new, eligibility,
  review_disposition
)
select pg_temp.rid(319090 + placement.run_number), pg_temp.rid(319031),
  pg_temp.rid(319070 + placement.run_number),
  pg_temp.rid(319110 + placement.person_number), candidacy.candidacy_id,
  pg_temp.rid(319120 + placement.person_number), placement.person_number,
  '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
  true, 'eligible', 'pending'
from (values (1, 1), (4, 2)) as placement(person_number, run_number)
join origin_candidacy as candidacy on candidacy.person_number = placement.person_number;

update app.candidacies
set origin = 'autonomous_sourcing',
  current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
where id = (select candidacy_id from origin_candidacy where person_number = 2);

update app.candidacies
set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
where id = (select candidacy_id from origin_candidacy where person_number = 3);

reset role;

select
  (select candidacy_id from origin_candidacy where person_number = 1) as cand_a,
  (select candidacy_id from origin_candidacy where person_number = 2) as cand_b,
  (select candidacy_id from origin_candidacy where person_number = 4) as cand_d,
  (select candidacy_id from origin_candidacy where person_number = 5) as cand_e
\gset

-- The doors are granted to the web runtime only, so every read below is made as
-- provena_web. Results are kept in psql variables, which the postgres role
-- asserts on after the role is reset.
\set actor_member 00000000-0000-4000-8000-000000319011
\set actor_auth 00000000-0000-4000-8000-000000319001
\set role_id 00000000-0000-4000-8000-000000319031

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as list_v3,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as list_v2,
  (select loaded.summary_json
   from private.load_role_candidates_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) as loaded
   where loaded.summary_json is not null) as summary_v3,
  (select loaded.summary_json
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 100
   ) as loaded
   where loaded.summary_json is not null) as summary_v2,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid,
     'cpl_approved', 1, 1
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page_v3,
  (select pg_catalog.jsonb_agg(loaded.row_json order by loaded.ord)
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid,
     'cpl_approved', 1, 1
   ) with ordinality as loaded(outcome, row_json, summary_json, ord)
   where loaded.row_json is not null) as page_v2,
  (select loaded.summary_json
   from private.load_role_candidates_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid,
     'cpl_approved', 1, 1
   ) as loaded
   where loaded.summary_json is not null) as page_summary_v3,
  (select loaded.summary_json
   from private.load_role_candidates_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid,
     'cpl_approved', 1, 1
   ) as loaded
   where loaded.summary_json is not null) as page_summary_v2
\gset

select
  (select pg_catalog.string_agg(loaded.outcome, ',' order by probe.ord)
   from (values
     (1, 'forbidden'), (2, 'missing_role'), (3, 'bad_state'), (4, 'big_limit')
   ) as probe(ord, name)
   cross join lateral (
     select case probe.name
       when 'forbidden' then (select l.outcome from private.load_role_candidates_v3(
         (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid, null, 0, 10) as l)
       when 'missing_role' then (select l.outcome from private.load_role_candidates_v3(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid(), null, 0, 10) as l)
       when 'bad_state' then (select l.outcome from private.load_role_candidates_v3(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'not_a_state', 0, 10) as l)
       else (select l.outcome from private.load_role_candidates_v3(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 101) as l)
     end as outcome) as loaded) as list_refusals_v3,
  (select pg_catalog.string_agg(loaded.outcome, ',' order by probe.ord)
   from (values
     (1, 'forbidden'), (2, 'missing_role'), (3, 'bad_state'), (4, 'big_limit')
   ) as probe(ord, name)
   cross join lateral (
     select case probe.name
       when 'forbidden' then (select l.outcome from private.load_role_candidates_v2(
         (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid, null, 0, 10) as l)
       when 'missing_role' then (select l.outcome from private.load_role_candidates_v2(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid(), null, 0, 10) as l)
       when 'bad_state' then (select l.outcome from private.load_role_candidates_v2(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, 'not_a_state', 0, 10) as l)
       else (select l.outcome from private.load_role_candidates_v2(
         (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null, 0, 101) as l)
     end as outcome) as loaded) as list_refusals_v2
\gset

select
  (select loaded.detail_json
   from private.load_role_candidate_detail_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_a')::uuid
   ) as loaded) as detail_a_v3,
  (select loaded.detail_json
   from private.load_role_candidate_detail_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_a')::uuid
   ) as loaded) as detail_a_v2,
  (select loaded.detail_json
   from private.load_role_candidate_detail_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_b')::uuid
   ) as loaded) as detail_b_v3,
  (select loaded.detail_json
   from private.load_role_candidate_detail_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_b')::uuid
   ) as loaded) as detail_b_v2,
  (select loaded.outcome || ',' || (loaded.detail_json is null)::text
   from private.load_role_candidate_detail_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_e')::uuid
   ) as loaded) as detail_other_role_v3,
  (select loaded.outcome || ',' || (loaded.detail_json is null)::text
   from private.load_role_candidate_detail_v3(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, (:'cand_d')::uuid
   ) as loaded) as detail_stopped_v3,
  (select pg_catalog.concat_ws(',',
     (select l.outcome from private.load_role_candidate_detail_v3(
       (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid, (:'cand_a')::uuid) as l),
     (select l.outcome from private.load_role_candidate_detail_v3(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid(), (:'cand_a')::uuid) as l),
     (select l.outcome from private.load_role_candidate_detail_v3(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null) as l))) as detail_refusals_v3,
  (select pg_catalog.concat_ws(',',
     (select l.outcome from private.load_role_candidate_detail_v2(
       (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid, (:'cand_a')::uuid) as l),
     (select l.outcome from private.load_role_candidate_detail_v2(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid(), (:'cand_a')::uuid) as l),
     (select l.outcome from private.load_role_candidate_detail_v2(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid, null) as l))) as detail_refusals_v2
\gset

select
  (select pg_catalog.jsonb_agg(
     pg_catalog.jsonb_build_object('outcome', loaded.outcome, 'row', loaded.row_json)
     order by loaded.ord)
   from private.load_ready_pool_v2(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid
   ) with ordinality as loaded(outcome, row_json, ord)) as pool_v2,
  (select pg_catalog.jsonb_agg(
     pg_catalog.jsonb_build_object('outcome', loaded.outcome, 'row', loaded.row_json)
     order by loaded.ord)
   from private.load_ready_pool(
     (:'actor_member')::uuid, (:'actor_auth')::uuid, (:'role_id')::uuid
   ) with ordinality as loaded(outcome, row_json, ord)) as pool_v1,
  (select pg_catalog.concat_ws(',',
     (select l.outcome from private.load_ready_pool_v2(
       (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid) as l),
     (select l.outcome from private.load_ready_pool_v2(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid()) as l))) as pool_refusals_v2,
  (select pg_catalog.concat_ws(',',
     (select l.outcome from private.load_ready_pool(
       (:'actor_member')::uuid, pg_catalog.gen_random_uuid(), (:'role_id')::uuid) as l),
     (select l.outcome from private.load_ready_pool(
       (:'actor_member')::uuid, (:'actor_auth')::uuid, pg_catalog.gen_random_uuid()) as l))) as pool_refusals_v1
\gset

reset role;

create function pg_temp.without_origin(listed_rows jsonb)
returns jsonb
language sql
stable
as $function$
  select pg_catalog.jsonb_agg(listed.value - 'origin' order by listed.ord)
  from pg_catalog.jsonb_array_elements(listed_rows) with ordinality as listed(value, ord)
$function$;

create function pg_temp.key_set(row_value jsonb)
returns text[]
language sql
stable
as $function$
  select pg_catalog.array_agg(key_row.key order by key_row.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(row_value) as key_row(key)
$function$;

create function pg_temp.origins_by_name(listed_rows jsonb)
returns jsonb
language sql
stable
as $function$
  select pg_catalog.jsonb_object_agg(listed.value ->> 'fullName', listed.value -> 'origin')
  from pg_catalog.jsonb_array_elements(listed_rows) as listed(value)
$function$;

-- ---------------------------------------------------------------------------
-- The Candidates list
-- ---------------------------------------------------------------------------

select is(:'summary_v3'::jsonb, :'summary_v2'::jsonb, 'v3 returns the v2 summary');

select is(
  pg_temp.without_origin(:'list_v3'::jsonb),
  :'list_v2'::jsonb,
  'v3 returns the v2 rows in the v2 order once origin is removed'
);

select is(
  pg_temp.without_origin(:'page_v3'::jsonb),
  :'page_v2'::jsonb,
  'a state filter and a page offset return the v2 rows once origin is removed'
);

select is(:'page_summary_v3'::jsonb, :'page_summary_v2'::jsonb,
  'a state filter and a page offset return the v2 summary');

select is(
  (
    select pg_catalog.count(*)::text || ':' || pg_catalog.bool_and(
      pg_temp.key_set(v3.value) = pg_temp.key_set(v2.value || '{"origin": null}'::jsonb))::text
    from pg_catalog.jsonb_array_elements(:'list_v3'::jsonb) with ordinality as v3(value, ord)
    join pg_catalog.jsonb_array_elements(:'list_v2'::jsonb) with ordinality as v2(value, ord)
      using (ord)
  ),
  '3:true',
  'each v3 row has the keys of the v2 row plus origin'
);

select is(
  pg_temp.origins_by_name(:'list_v3'::jsonb),
  '{"Origin Person 1": "sourcing", "Origin Person 2": "autonomous_sourcing", "Origin Person 3": "sourcing"}'::jsonb,
  'the autonomous candidacy reads autonomous_sourcing and the opened ones read sourcing'
);

select is(
  (:'summary_v3'::jsonb ->> 'total') || ':'
    || (:'summary_v3'::jsonb -> 'stateCounts' ->> 'surfaced') || ':'
    || (:'summary_v3'::jsonb -> 'stateCounts' ->> 'cpl_approved'),
  '3:1:2',
  'a candidacy held only by a stopped search is neither listed nor counted'
);

select is(
  (
    select pg_catalog.bool_or(listed.value ? 'origin')
    from pg_catalog.jsonb_array_elements(:'list_v2'::jsonb) as listed(value)
  ),
  false,
  'the v2 list rows keep their key set'
);

select is(
  :'list_refusals_v3'::text,
  'actor_forbidden,role_not_found,invalid_request,invalid_request',
  'the v3 list door refuses as the v2 door does'
);

select is(:'list_refusals_v3'::text, :'list_refusals_v2'::text,
  'the v3 and v2 list refusals are the same');

-- ---------------------------------------------------------------------------
-- The candidate detail
-- ---------------------------------------------------------------------------

select is(
  pg_temp.key_set(:'detail_a_v3'::jsonb),
  pg_temp.key_set(:'detail_a_v2'::jsonb || '{"origin": null}'::jsonb),
  'the v3 detail has the keys of the v2 detail plus origin'
);

select is(
  (:'detail_a_v3'::jsonb ->> 'origin') || ',' || (:'detail_b_v3'::jsonb ->> 'origin'),
  'sourcing,autonomous_sourcing',
  'the detail names the origin of each candidacy'
);

select is(
  :'detail_a_v3'::jsonb - 'origin',
  :'detail_a_v2'::jsonb,
  'the v3 detail of a candidacy found by a chat is the v2 detail, found-by and history included'
);

select is(
  :'detail_b_v3'::jsonb - 'origin',
  :'detail_b_v2'::jsonb,
  'the v3 detail of an autonomous candidacy is the v2 detail'
);

select is(
  (:'detail_a_v3'::jsonb ->> 'foundByThreadTitle') || ':'
    || (:'detail_b_v3'::jsonb -> 'foundByThreadNumber')::text,
  'Origin chat:null',
  'a candidacy no run holds names no chat'
);

select is(
  :'detail_other_role_v3'::text || '/' || :'detail_stopped_v3'::text,
  'not_found,true/not_found,true',
  'another Role''s candidacy and one held only by a stopped search are not found'
);

select is(
  :'detail_refusals_v3'::text,
  'actor_forbidden,role_not_found,invalid_request',
  'the v3 detail door refuses as the v2 door does'
);

select is(:'detail_refusals_v3'::text, :'detail_refusals_v2'::text,
  'the v3 and v2 detail refusals are the same');

-- ---------------------------------------------------------------------------
-- The Ready pool
-- ---------------------------------------------------------------------------

select is(
  (:'pool_v2'::jsonb -> 0) ->> 'outcome' || ':' || ((:'pool_v2'::jsonb -> 0) -> 'row')::text,
  'loaded:null',
  'the sentinel row comes first'
);

select is(
  (
    select pg_catalog.string_agg(pool_row.value -> 'row' ->> 'fullName', ',' order by pool_row.ord)
    from pg_catalog.jsonb_array_elements(:'pool_v2'::jsonb) with ordinality as pool_row(value, ord)
    where pool_row.value -> 'row' <> 'null'::jsonb
  ),
  (
    select pg_catalog.string_agg(pool_row.value -> 'row' ->> 'fullName', ',' order by pool_row.ord)
    from pg_catalog.jsonb_array_elements(:'pool_v1'::jsonb) with ordinality as pool_row(value, ord)
    where pool_row.value -> 'row' <> 'null'::jsonb
  ),
  'v2 lists the approved candidacies in the v1 order'
);

select is(
  (
    select pg_catalog.count(*)::text || ':' || pg_catalog.bool_and(
      (pool_row.value -> 'row' ->> 'fullName') in ('Origin Person 2', 'Origin Person 3'))::text
    from pg_catalog.jsonb_array_elements(:'pool_v2'::jsonb) as pool_row(value)
    where pool_row.value -> 'row' <> 'null'::jsonb
  ),
  '2:true',
  'the pool holds the two approved candidacies of the Role and nothing else'
);

select is(
  (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'outcome', pool_row.value ->> 'outcome',
        'row', case when pool_row.value -> 'row' = 'null'::jsonb then null
          else (pool_row.value -> 'row') - 'origin' end)
      order by pool_row.ord)
    from pg_catalog.jsonb_array_elements(:'pool_v2'::jsonb) with ordinality as pool_row(value, ord)
  ),
  :'pool_v1'::jsonb,
  'v2 rows equal the v1 rows once origin is removed'
);

select is(
  (
    select pg_catalog.bool_and(
      pg_temp.key_set(v2.value -> 'row')
        = pg_temp.key_set((v1.value -> 'row') || '{"origin": null}'::jsonb))
    from pg_catalog.jsonb_array_elements(:'pool_v2'::jsonb) with ordinality as v2(value, ord)
    join pg_catalog.jsonb_array_elements(:'pool_v1'::jsonb) with ordinality as v1(value, ord)
      using (ord)
    where v2.value -> 'row' <> 'null'::jsonb
  ),
  true,
  'each v2 row has the keys of the v1 row plus origin'
);

select is(
  (
    select pg_catalog.jsonb_object_agg(pool_row.value -> 'row' ->> 'fullName',
      pool_row.value -> 'row' -> 'origin')
    from pg_catalog.jsonb_array_elements(:'pool_v2'::jsonb) as pool_row(value)
    where pool_row.value -> 'row' <> 'null'::jsonb
  ),
  '{"Origin Person 2": "autonomous_sourcing", "Origin Person 3": "sourcing"}'::jsonb,
  'the autonomous candidacy reads autonomous_sourcing in the pool'
);

select is(
  (
    select pg_catalog.bool_or(pool_row.value -> 'row' ? 'origin')
    from pg_catalog.jsonb_array_elements(:'pool_v1'::jsonb) as pool_row(value)
    where pool_row.value -> 'row' <> 'null'::jsonb
  ),
  false,
  'the v1 pool rows keep their key set'
);

select is(
  :'pool_refusals_v2'::text,
  'actor_forbidden,role_not_found',
  'the v2 pool door refuses as the v1 door does'
);

select is(:'pool_refusals_v2'::text, :'pool_refusals_v1'::text,
  'the v2 and v1 pool refusals are the same');

select * from finish();
rollback;
