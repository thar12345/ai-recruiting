-- PRO-327 (T2): the "Also in <chat>" overlap facet on the results reader.
-- A person a run finds whose Candidacy already exists on the Role is a
-- duplicate row; the reader names the thread and run that opened that
-- Candidacy and its shared decision, for the selected page only, and adds no
-- row, Candidacy or review action. The fixture uses the real request, claim,
-- persist and completion doors across two threads of one Role.
begin;

select plan(36);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261008010000'
      and revision.minimum_runtime_revision = '20261008010000'
      and revision.release_sha is null
  ),
  'the overlap facet revision pins the runtime floor to itself'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_indexes as index_row
    where index_row.schemaname = 'app'
      and index_row.tablename = 'sourcing_run_results'
      and index_row.indexname = 'sourcing_run_results_candidacy_idx'
  ),
  1,
  'the facet looks a Candidacy up by an index rather than scanning the results'
);

select is(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid)',
    'EXECUTE'
  ),
  true,
  'the web runtime still reads the thread-scoped results page'
);

insert into auth.users (id) values ('00000000-0000-4000-8000-000000018401');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000018411',
  '00000000-0000-4000-8000-000000018401',
  'also-in-184@example.com', 'Also In 184'
);
insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018421', 'Also In 184 Co', 'also-in-184-co',
  'America/Toronto', '00000000-0000-4000-8000-000000018411'
);
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018431', '00000000-0000-4000-8000-000000018421',
  'Overlap Role', 'active', 'America/Toronto',
  '00000000-0000-4000-8000-000000018411'
);
insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000018441', '00000000-0000-4000-8000-000000018431'
);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018451', '00000000-0000-4000-8000-000000018441',
  1, 'human_edit', 1, 'also-in-184', '{}',
  '00000000-0000-4000-8000-000000018411'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000018451',
    latest_approved_version_id = '00000000-0000-4000-8000-000000018451'
where id = '00000000-0000-4000-8000-000000018441';

-- Two threads: A is named "Fintech SDRs"; B is the thread that re-finds people.
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000018461', '00000000-0000-4000-8000-000000018431',
  'Fintech SDRs', '00000000-0000-4000-8000-000000018471',
  '00000000-0000-4000-8000-000000018471'
);
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000018462', '00000000-0000-4000-8000-000000018431',
  'NYC sellers', '00000000-0000-4000-8000-000000018472',
  '00000000-0000-4000-8000-000000018472'
);
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000018471', '00000000-0000-4000-8000-000000018461',
    1, 'human_edit', '00000000-0000-4000-8000-000000018451',
    '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'SDR', 'No ranking criteria', 'PRO-327 synthetic thread A',
    '00000000-0000-4000-8000-000000018411'
  ),
  (
    '00000000-0000-4000-8000-000000018472', '00000000-0000-4000-8000-000000018462',
    1, 'human_edit', '00000000-0000-4000-8000-000000018451',
    '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'SDR', 'No ranking criteria', 'PRO-327 synthetic thread B',
    '00000000-0000-4000-8000-000000018411'
  );

-- People are made after run 1: its first chunk creates the Crust connection
-- they are identified through.
create function pg_temp.pro327_person(p_id uuid, p_name text, p_provider_id text)
returns void
language sql
as $function$
  insert into app.people (id, full_name, current_headline)
  values (p_id, p_name, 'Overlap fixture');
  insert into app.person_identifiers (
    person_id, kind, provider_connection_id, raw_value, normalized_value,
    is_primary, first_seen_at, last_seen_at
  )
  select p_id, 'provider_person_id', connection.id, p_provider_id, p_provider_id,
    true, pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()
  from app.provider_connections as connection
  where connection.provider = 'crust' and connection.scope_type = 'global';
$function$;

create function pg_temp.pro327_rows(p_ids text[])
returns jsonb
language sql
as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', ordinal, 'providerPersonId', provider_id,
    'linkedinUrl', null, 'firstName', null, 'lastName', null,
    'fullName', 'Person ' || provider_id, 'headline', null,
    'currentTitle', 'SDR', 'currentCompanyName', 'Ramp', 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 2, 'currentEmployment', '[]'::jsonb,
      'currentCompanyName', 'Ramp'),
    'contentChecksum', pg_catalog.md5(provider_id) || pg_catalog.md5(provider_id || 'x'),
    'matchRank', ordinal, 'matchScore', 60,
    'signalScores', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'criteria', '[]'::jsonb, 'judgementPending', 0,
      'facts', pg_catalog.jsonb_build_object(
        'tenure', pg_catalog.jsonb_build_object(
          'averageMonths', null, 'currentMonths', null, 'employers', 0),
        'trajectory', pg_catalog.jsonb_build_object(
          'label', 'unknown', 'promotions', 0, 'spanMonths', null))))
    order by ordinal)
  from pg_catalog.unnest(p_ids) with ordinality as ids(provider_id, ordinal);
$function$;

-- ---------------------------------------------------------------------------
-- Run 1, thread A: four new people open four Candidacies.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', '00000000-0000-4000-8000-000000018471',
  null, 100, null, 'also-in-run-1', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000018461'
) \gset one_
select claim_token from private.claim_sourcing_run(:'one_job_id'::uuid) \gset one_claim_
select outcome, persisted_count from private.persist_sourcing_run_chunk(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid,
  pg_temp.pro327_rows(array['also-in-p1', 'also-in-p2', 'also-in-p3', 'also-in-p4'])
) \gset one_chunk_
select is(
  :'one_chunk_outcome'::text || ':' || :'one_chunk_persisted_count'::text,
  'persisted:4',
  'run 1 on thread A persists four people'
);
select outcome from private.complete_sourcing_run(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid, 4, 0, null
) \gset one_done_
select is(:'one_done_outcome'::text, 'completed', 'run 1 completes');

-- One person suppressed at the Company, and one who already has a Candidacy no
-- sourcing run opened.
select pg_temp.pro327_person('00000000-0000-4000-8000-0000000184a6', 'Suppressed Six', 'also-in-p6');
select pg_temp.pro327_person('00000000-0000-4000-8000-0000000184a7', 'Legacy Seven', 'also-in-p7');

insert into app.company_suppressions (
  id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-0000000184b6', '00000000-0000-4000-8000-000000018421',
  '00000000-0000-4000-8000-0000000184a6', 'client_dnc', 'cpl_manual', true,
  'member', '00000000-0000-4000-8000-000000018411'
);

select outcome from private.open_candidacy(
  '00000000-0000-4000-8000-000000018431', '00000000-0000-4000-8000-0000000184a7',
  'system', null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(),
  pg_catalog.gen_random_uuid(), '{}'::jsonb
) \gset legacy_


-- Review decisions the shared Candidacies carry: p1 approved, p2 rejected,
-- p3 skipped (still surfaced), p4 left pending.
update app.candidacies as candidacy
set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
from app.sourcing_run_results as result_row
where result_row.candidacy_id = candidacy.id
  and result_row.sourcing_run_id = :'one_run_id'::uuid
  and result_row.provider_rank = 1;
update app.candidacies as candidacy
set current_pipeline_state = 'cpl_rejected'::app.candidate_pipeline_state
from app.sourcing_run_results as result_row
where result_row.candidacy_id = candidacy.id
  and result_row.sourcing_run_id = :'one_run_id'::uuid
  and result_row.provider_rank = 2;
update app.sourcing_run_results
set review_disposition = 'skipped'
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3;
select id as one_r3 from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3 \gset

-- ---------------------------------------------------------------------------
-- Run 2, thread B: re-finds all four, finds one new person, one suppressed
-- person and one whose Candidacy no sourcing run opened.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', '00000000-0000-4000-8000-000000018472',
  null, 100, null, 'also-in-run-2', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000018462'
) \gset two_
select claim_token from private.claim_sourcing_run(:'two_job_id'::uuid) \gset two_claim_
select outcome, persisted_count from private.persist_sourcing_run_chunk(
  :'two_job_id'::uuid, :'two_claim_claim_token'::uuid,
  pg_temp.pro327_rows(array[
    'also-in-p1', 'also-in-p2', 'also-in-p3', 'also-in-p4',
    'also-in-p5', 'also-in-p6', 'also-in-p7'])
) \gset two_chunk_
select is(
  :'two_chunk_outcome'::text || ':' || :'two_chunk_persisted_count'::text,
  'persisted:7',
  'run 2 on thread B persists seven people'
);
select outcome from private.complete_sourcing_run(
  :'two_job_id'::uuid, :'two_claim_claim_token'::uuid, 7, 1, null
) \gset two_done_
select is(:'two_done_outcome'::text, 'completed', 'run 2 completes');

-- ---------------------------------------------------------------------------
-- Run 3, thread A again: a second root run of the same thread re-finds the
-- first run's people.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', '00000000-0000-4000-8000-000000018471',
  null, 100, null, 'also-in-run-3', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000018461'
) \gset three_
select claim_token from private.claim_sourcing_run(:'three_job_id'::uuid) \gset three_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'three_job_id'::uuid, :'three_claim_claim_token'::uuid,
  pg_temp.pro327_rows(array['also-in-p1', 'also-in-p2', 'also-in-p3', 'also-in-p4'])
) \gset three_chunk_
select outcome from private.complete_sourcing_run(
  :'three_job_id'::uuid, :'three_claim_claim_token'::uuid, 4, 0, null
) \gset three_done_
select is(:'three_done_outcome'::text, 'completed', 'run 3 completes');

select thread_number as thread_a_number from app.strategies
where id = '00000000-0000-4000-8000-000000018461' \gset

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

-- ---------------------------------------------------------------------------
-- Thread B's run 2: every duplicate row names the run and thread that opened
-- the Candidacy and its shared decision.
-- ---------------------------------------------------------------------------

select rows_json as b_rows
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', :'two_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018462'
) \gset

select is(
  pg_catalog.jsonb_array_length(:'b_rows'::jsonb), 7,
  'thread B lists every person its run found, duplicates included'
);

select is(
  (
    select pg_catalog.array_agg(
      (row_value ->> 'providerRank') || ':' || (row_value ->> 'eligibility')
      order by (row_value ->> 'providerRank')::integer
    )
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
  ),
  array[
    '1:duplicate', '2:duplicate', '3:duplicate', '4:duplicate',
    '5:eligible', '6:suppressed', '7:duplicate'
  ]::text[],
  'eligibility precedence is unchanged: existing Candidacy, suppression, then new'
);

select is(
  (
    select row_value -> 'alsoIn' ->> 'decision'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  'approved',
  'a person approved from thread A reads Approved on thread B'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'decision'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 2
  ),
  'rejected',
  'a rejected person reads Rejected'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'decision'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 3
  ),
  'skipped',
  'a surfaced person whose review was skipped reads Skipped'
);

-- PRO-333: with Skip retired, a stored skipped row is undecided history (D4).
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null)) -> 0 as row
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', :'one_run_id'::uuid,
  array[:'one_r3'::uuid], false) as f \gset s_

select is(
  (:'s_row'::jsonb ->> 'reviewable') || ':' || (:'s_row'::jsonb ->> 'reviewDisposition')
    || ':' || (:'s_row'::jsonb -> 'decision' = 'null'::jsonb)::text,
  'true:skipped:true',
  'the stored skipped row is undecided and still reviewable through the facets read'
);
select is(
  :'s_run'::jsonb ->> 'undecidedCount', '2',
  'the skipped row counts as undecided beside the pending one; the two decided Candidacies do not'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'decision'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 4
  ),
  'pending',
  'a surfaced person not yet reviewed reads Pending'
);

select is(
  (
    select pg_catalog.count(distinct row_value -> 'alsoIn' ->> 'strategyId')::integer
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer between 1 and 4
  ),
  1,
  'all four point at one thread'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'strategyId'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  '00000000-0000-4000-8000-000000018461',
  'the facet names thread A, not the thread being read'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'threadTitle'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  'Fintech SDRs',
  'the facet carries the opening thread''s title'
);
select is(
  (
    select (row_value -> 'alsoIn' ->> 'threadNumber')::integer
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  :'thread_a_number'::integer,
  'the facet carries the opening thread''s number'
);
select is(
  (
    select row_value -> 'alsoIn' ->> 'runId'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  :'one_run_id'::text,
  'the facet links the run that opened the Candidacy, not the later same-thread run'
);
select is(
  (
    select (row_value -> 'alsoIn' ->> 'runNumber')::integer
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 1
  ),
  1,
  'the run number is the lowest run holding an eligible row for the Candidacy'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer in (5, 6)
      and row_value -> 'alsoIn' = 'null'::jsonb
  ),
  2,
  'a new eligible person and a suppressed person carry no facet'
);

select is(
  (
    select row_value -> 'alsoIn'
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where (row_value ->> 'providerRank')::integer = 7
  ),
  '{"runId":null,"decision":null,"runNumber":null,"strategyId":null,"threadTitle":null,"threadNumber":null}'::jsonb,
  'a Candidacy no sourcing run opened carries a facet with no origin and no decision'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'b_rows'::jsonb) as row_value
    where row_value ->> 'candidacyId' is not null
      and row_value ->> 'eligibility' <> 'eligible'
  ),
  0,
  'a duplicate row still holds no Candidacy of its own'
);

-- ---------------------------------------------------------------------------
-- Run 3 on thread A: the same-thread duplicate names thread A itself, and
-- still the first run.
-- ---------------------------------------------------------------------------

select rows_json as a3_rows
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', :'three_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018461'
) \gset

select is(
  (
    select pg_catalog.array_agg(
      (row_value ->> 'eligibility') || ':'
      || (row_value -> 'alsoIn' ->> 'strategyId') || ':'
      || (row_value -> 'alsoIn' ->> 'runNumber')
      order by (row_value ->> 'providerRank')::integer
    )
    from pg_catalog.jsonb_array_elements(:'a3_rows'::jsonb) as row_value
  ),
  array[
    'duplicate:00000000-0000-4000-8000-000000018461:1',
    'duplicate:00000000-0000-4000-8000-000000018461:1',
    'duplicate:00000000-0000-4000-8000-000000018461:1',
    'duplicate:00000000-0000-4000-8000-000000018461:1'
  ]::text[],
  'a later root run of the same thread re-finds the first run''s people and names that run'
);

-- ---------------------------------------------------------------------------
-- The opening run's own rows are eligible and carry no facet.
-- ---------------------------------------------------------------------------

select rows_json as a1_rows
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
  '00000000-0000-4000-8000-000000018431', :'one_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018461'
) \gset

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'a1_rows'::jsonb) as row_value
    where row_value ->> 'eligibility' = 'eligible'
      and row_value -> 'alsoIn' = 'null'::jsonb
  ),
  4,
  'the run that opened the Candidacies lists them as eligible rows without a facet'
);

-- ---------------------------------------------------------------------------
-- Shared state: the facet follows the Candidacy, not the run.
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;
update app.candidacies as candidacy
set current_pipeline_state = 'published'::app.candidate_pipeline_state
from app.sourcing_run_results as result_row
where result_row.candidacy_id = candidacy.id
  and result_row.sourcing_run_id = :'one_run_id'::uuid
  and result_row.provider_rank = 4;
reset role;
set local role provena_web;

select is(
  (
    select row_value -> 'alsoIn' ->> 'decision'
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
      '00000000-0000-4000-8000-000000018431', :'two_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018462'
    ) as page
    cross join pg_catalog.jsonb_array_elements(page.rows_json) as row_value
    where (row_value ->> 'providerRank')::integer = 4
  ),
  'approved',
  'a Candidacy that moved past approval, to published, still reads Approved'
);

-- Only the selected page pays for the lookup, and filters do not move the facet.
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
      '00000000-0000-4000-8000-000000018431', :'two_run_id'::uuid, 1, 25,
      'name:ramp', 'all', 'all', 'all', '00000000-0000-4000-8000-000000018462'
    ) as page
    cross join pg_catalog.jsonb_array_elements(page.rows_json) as row_value
    where row_value -> 'alsoIn' ->> 'decision' is not null
  ),
  4,
  'a Company filter keeps the facet on the rows it still returns'
);

-- Thread isolation is unchanged: thread A's run is not readable through B.
select is(
  (
    select outcome from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
      '00000000-0000-4000-8000-000000018431', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018462'
    )
  ),
  'run_not_found',
  'thread B still cannot read thread A''s run, badge or not'
);

-- The page-wrapper keeps working for a Role with one thread; here two threads
-- exist, so it still refuses rather than guessing.
select is(
  (
    select outcome from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
      '00000000-0000-4000-8000-000000018431', :'two_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all'
    )
  ),
  'thread_required',
  'the compatibility wrapper still answers thread_required with two open threads'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_unfinished_candidate_review_runs(
      '00000000-0000-4000-8000-000000018411', '00000000-0000-4000-8000-000000018401',
      '00000000-0000-4000-8000-000000018431'
    ) as unfinished
    where (unfinished.row_json ->> 'runId') = :'two_run_id'::text
  ),
  1,
  'the review list still lists thread B''s run for its one new person'
);

-- The reader still writes nothing: no Candidacy, result or review row moved.
reset role;
select is(
  (
    select pg_catalog.count(*)::integer
    from app.candidacies
    where role_id = '00000000-0000-4000-8000-000000018431'
  ),
  6,
  'the Role holds six Candidacies: four from thread A, the legacy one and thread B''s one new person'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_run_results
    where sourcing_run_id = :'two_run_id'::uuid
      and candidacy_id is not null
  ),
  1,
  'thread B opened one Candidacy of its own: the new person'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from app.review_actions
    where sourcing_run_result_id in (
      select id from app.sourcing_run_results
      where sourcing_run_id = :'two_run_id'::uuid
    )
  ),
  0,
  'no review action exists on any of thread B''s duplicate rows'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_run_results
    where sourcing_run_id = :'two_run_id'::uuid
      and review_disposition = 'not_reviewable'
  ),
  6,
  'every duplicate and suppressed row stays not reviewable, so the review queue offers nothing for them'
);

select * from finish();
rollback;
