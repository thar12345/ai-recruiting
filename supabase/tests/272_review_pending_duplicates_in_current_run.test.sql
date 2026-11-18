-- PRO-501: a person an earlier run surfaced is decided from the run that
-- finds them again. private.load_sourcing_duplicate_decision_rows names the
-- earlier row a duplicate's decision is made on, and the results page leaves
-- out a duplicate whose Candidacy is already decided. The fixture uses the real
-- request, claim, persist, completion and approval doors across two threads.
begin;

select plan(37);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261105171311'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the revision keeps the previous ledger floor'
);

select has_function(
  'private', 'load_sourcing_duplicate_decision_rows',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]'],
  'the duplicate decision door exists'
);
select is(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sourcing_duplicate_decision_rows(uuid,uuid,uuid,uuid,uuid[])',
    'EXECUTE'),
  true,
  'the web runtime reads the door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_worker', 'provena_backup']) as grantee(name)
    where pg_catalog.has_function_privilege(
      grantee.name,
      'private.load_sourcing_duplicate_decision_rows(uuid,uuid,uuid,uuid,uuid[])',
      'EXECUTE')
  ),
  0,
  'no other role executes the door'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'public', 'provena_web', 'provena_worker', 'provena_backup']) as grantee(name)
    where pg_catalog.has_function_privilege(
      grantee.name,
      'private.sourcing_duplicate_decided_before_found(uuid,uuid,text,text,timestamptz)',
      'EXECUTE')
  ),
  0,
  'no runtime executes the internal predicate'
);

insert into auth.users (id) values ('00000000-0000-4000-8000-000000027201');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000027211',
  '00000000-0000-4000-8000-000000027201',
  'duplicate-review-272@example.com', 'Duplicate Review 272'
);
insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000027221', 'Duplicate Review 272 Co',
  'duplicate-review-272-co', 'America/Toronto',
  '00000000-0000-4000-8000-000000027211'
);
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000027231', '00000000-0000-4000-8000-000000027221',
  'Duplicate Review Role', 'active', 'America/Toronto',
  '00000000-0000-4000-8000-000000027211'
);
insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000027241', '00000000-0000-4000-8000-000000027231'
);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000027251', '00000000-0000-4000-8000-000000027241',
  1, 'human_edit', 1, 'duplicate-review-272', '{}',
  '00000000-0000-4000-8000-000000027211'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000027251',
    latest_approved_version_id = '00000000-0000-4000-8000-000000027251'
where id = '00000000-0000-4000-8000-000000027241';

-- Thread A surfaces people first; thread B finds them again.
insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  (
    '00000000-0000-4000-8000-000000027261', '00000000-0000-4000-8000-000000027231',
    'First thread', '00000000-0000-4000-8000-000000027271',
    '00000000-0000-4000-8000-000000027271'
  ),
  (
    '00000000-0000-4000-8000-000000027262', '00000000-0000-4000-8000-000000027231',
    'Second thread', '00000000-0000-4000-8000-000000027272',
    '00000000-0000-4000-8000-000000027272'
  );
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000027271', '00000000-0000-4000-8000-000000027261',
    1, 'human_edit', '00000000-0000-4000-8000-000000027251',
    '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'SDR', 'No ranking criteria', 'PRO-501 synthetic thread A',
    '00000000-0000-4000-8000-000000027211'
  ),
  (
    '00000000-0000-4000-8000-000000027272', '00000000-0000-4000-8000-000000027262',
    1, 'human_edit', '00000000-0000-4000-8000-000000027251',
    '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'SDR', 'No ranking criteria', 'PRO-501 synthetic thread B',
    '00000000-0000-4000-8000-000000027211'
  );

create function pg_temp.pro501_rows(p_ids text[])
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

create function pg_temp.pro501_run(
  p_version_id uuid, p_thread_id uuid, p_label text, p_ids text[]
)
returns uuid
language plpgsql
as $function$
declare
  job_value uuid;
  run_value uuid;
  claim_value uuid;
begin
  select requested.job_id, requested.run_id into job_value, run_value
  from private.request_sourcing_run(
    '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
    '00000000-0000-4000-8000-000000027231', p_version_id,
    null, 100, null, p_label, pg_catalog.gen_random_uuid(),
    null, null, null, current_date, p_thread_id
  ) as requested;
  select claimed.claim_token into claim_value
  from private.claim_sourcing_run(job_value) as claimed;
  perform private.persist_sourcing_run_chunk(
    job_value, claim_value, pg_temp.pro501_rows(p_ids));
  perform private.complete_sourcing_run(
    job_value, claim_value, pg_catalog.cardinality(p_ids), 0, null);
  return run_value;
end
$function$;

-- Run 1, thread A: four people open four Candidacies. p1 stays pending, p2 is
-- skipped, p3 is approved and p4 rejected.
select pg_temp.pro501_run(
  '00000000-0000-4000-8000-000000027271', '00000000-0000-4000-8000-000000027261',
  'duplicate-review-run-1',
  array['pro501-p1', 'pro501-p2', 'pro501-p3', 'pro501-p4']) as one_run \gset

update app.sourcing_run_results
set review_disposition = 'skipped'
where sourcing_run_id = :'one_run'::uuid and provider_rank = 2;
update app.candidacies as candidacy
set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
from app.sourcing_run_results as result_row
where result_row.candidacy_id = candidacy.id
  and result_row.sourcing_run_id = :'one_run'::uuid
  and result_row.provider_rank = 3;
update app.candidacies as candidacy
set current_pipeline_state = 'cpl_rejected'::app.candidate_pipeline_state
from app.sourcing_run_results as result_row
where result_row.candidacy_id = candidacy.id
  and result_row.sourcing_run_id = :'one_run'::uuid
  and result_row.provider_rank = 4;

-- Run 2, thread B: finds all four again and one new person.
select pg_temp.pro501_run(
  '00000000-0000-4000-8000-000000027272', '00000000-0000-4000-8000-000000027262',
  'duplicate-review-run-2',
  array['pro501-p1', 'pro501-p2', 'pro501-p3', 'pro501-p4', 'pro501-p5']) as two_run \gset

select
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'one_run'::uuid and provider_rank = 1) as one_r1,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'one_run'::uuid and provider_rank = 2) as one_r2,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid and provider_rank = 1) as two_r1,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid and provider_rank = 2) as two_r2,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid and provider_rank = 3) as two_r3,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid and provider_rank = 4) as two_r4,
  (select id from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid and provider_rank = 5) as two_r5
\gset

select is(
  (
    select pg_catalog.array_agg(eligibility order by provider_rank)
    from app.sourcing_run_results where sourcing_run_id = :'two_run'::uuid
  ),
  array['duplicate', 'duplicate', 'duplicate', 'duplicate', 'eligible']::text[],
  'run 2 writes the four people run 1 surfaced as duplicates'
);

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

-- ---------------------------------------------------------------------------
-- Refusals.
-- ---------------------------------------------------------------------------

select is(
  (
    select pg_catalog.array_agg(outcome)
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, null)
  ),
  array['invalid_request']::text[],
  'a missing result list is an invalid request'
);
select is(
  (
    select pg_catalog.array_agg(outcome)
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid,
      array(select pg_catalog.gen_random_uuid() from pg_catalog.generate_series(1, 101)))
  ),
  array['invalid_request']::text[],
  'more than 100 results is an invalid request'
);
select is(
  (
    select pg_catalog.array_agg(outcome)
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', pg_catalog.gen_random_uuid(),
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid,
      array[:'two_r1'::uuid])
  ),
  array['actor_forbidden']::text[],
  'a Member id paired with another login is refused'
);
select is(
  (
    select pg_catalog.array_agg(outcome)
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      pg_catalog.gen_random_uuid(), :'two_run'::uuid, array[:'two_r1'::uuid])
  ),
  array['role_not_found']::text[],
  'an unknown Role is not found'
);
select is(
  (
    select pg_catalog.array_agg(outcome)
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', pg_catalog.gen_random_uuid(),
      array[:'two_r1'::uuid])
  ),
  array['run_not_found']::text[],
  'a run that is not the Role''s is not found'
);

-- ---------------------------------------------------------------------------
-- The rows a decision is made on.
-- ---------------------------------------------------------------------------

select pg_catalog.jsonb_agg(row_json order by row_json ->> 'resultId')
  filter (where row_json is not null) as named,
  pg_catalog.array_agg(outcome) as outcomes
from private.load_sourcing_duplicate_decision_rows(
  '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
  '00000000-0000-4000-8000-000000027231', :'two_run'::uuid,
  array[:'two_r1'::uuid, :'two_r2'::uuid, :'two_r3'::uuid, :'two_r4'::uuid,
    :'two_r5'::uuid, pg_catalog.gen_random_uuid()]) \gset

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(:'outcomes'::text[]) as o where o = 'loaded'),
  3,
  'a loaded marker leads the two named rows'
);
select is(
  (
    select value
    from pg_catalog.jsonb_array_elements(:'named'::jsonb) as value
    where value ->> 'resultId' = :'two_r1'
  ),
  pg_catalog.jsonb_build_object(
    'resultId', :'two_r1'::uuid, 'decisionRunId', :'one_run'::uuid,
    'decisionResultId', :'one_r1'::uuid),
  'a pending duplicate names the row run 1 surfaced the person on'
);
select is(
  (
    select value ->> 'decisionResultId'
    from pg_catalog.jsonb_array_elements(:'named'::jsonb) as value
    where value ->> 'resultId' = :'two_r2'
  ),
  :'one_r2'::text,
  'a skipped duplicate is still undecided and names its row'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(:'named'::jsonb) as value
    where value ->> 'resultId' in (:'two_r3', :'two_r4', :'two_r5')
  ),
  0,
  'an approved or rejected duplicate and an eligible row name nothing'
);

-- The named row is decided through the facets and commands it already has.
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) -> 0 as facet
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
  '00000000-0000-4000-8000-000000027231', :'one_run'::uuid,
  array[:'one_r1'::uuid], false, false) as f \gset
select is(
  (:'facet'::jsonb ->> 'reviewable') || ':' || (:'facet'::jsonb ->> 'reviewDisposition'),
  'true:pending',
  'the named row is reviewable on its own run'
);

-- ---------------------------------------------------------------------------
-- The results page leaves decided duplicates out.
-- ---------------------------------------------------------------------------

select rows_json as page_rows, pagination_json as page_meta
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
  '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', 'all'
) \gset

select is(
  (
    select pg_catalog.array_agg(
      (value ->> 'providerRank') || ':' || coalesce(value -> 'alsoIn' ->> 'decision', 'none')
      order by (value ->> 'matchRank')::integer)
    from pg_catalog.jsonb_array_elements(:'page_rows'::jsonb) as value
  ),
  array['1:pending', '2:skipped', '5:none']::text[],
  'run 2 lists its undecided duplicates and its new person, not the decided two'
);
select is(
  (:'page_meta'::jsonb ->> 'totalCount')::integer,
  3,
  'the page total leaves the decided duplicates out'
);

-- Banded rows: a decided duplicate is not counted as a Match or a Near miss.
reset role;
set local role provena_migrator;
update app.sourcing_run_results
set band = case when provider_rank in (1, 3) then 'match' else 'near_miss' end
where sourcing_run_id = :'two_run'::uuid;
reset role;
set local role provena_web;

select run_json as banded_run
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
  '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', 'all'
) \gset
select is(
  (:'banded_run'::jsonb ->> 'matchCount') || ':' || (:'banded_run'::jsonb ->> 'nearMissCount'),
  '1:2',
  'the run counts one Match (p1) and two Near misses (p2, p5), not the decided p3 and p4'
);

select is(
  (select pg_catalog.array_agg((row.value ->> 'providerRank')::integer order by row.ordinal)
  from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
    '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
    null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', 'previously_seen'
  ) page cross join lateral pg_catalog.jsonb_array_elements(page.rows_json)
    with ordinality as row(value, ordinal)),
  array[1, 2], 'Previously seen includes only the undecided duplicates'
);

select is(
  (select pg_catalog.array_agg(row.value -> 'alsoIn' ->> 'decision' order by row.ordinal)
  from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
    '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
    null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', 'decided'
  ) page cross join lateral pg_catalog.jsonb_array_elements(page.rows_json)
    with ordinality as row(value, ordinal)),
  array['approved', 'rejected'], 'Decided includes the approvals and rejections made before this run'
);
select is(
  (
    select (page.pagination_json ->> 'totalCount')::integer
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
      null, 'all', 'all', 'match', '00000000-0000-4000-8000-000000027262', 'all'
    ) as page
  ),
  1,
  'the Match band lists only the undecided duplicate'
);

-- The run that surfaced them still lists every one of its own rows.
select is(
  (
    select (page.pagination_json ->> 'totalCount')::integer
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'one_run'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027261', 'all'
    ) as page
  ),
  4,
  'run 1 still lists its decided people'
);

-- ---------------------------------------------------------------------------
-- Approving through the named row decides the person everywhere. A decision
-- made after run 2 found the person keeps the card on run 2.
-- ---------------------------------------------------------------------------

select outcome as approve_outcome
from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
  '00000000-0000-4000-8000-000000027231', :'one_run'::uuid,
  :'one_r1'::uuid, (:'facet'::jsonb ->> 'candidacyId')::uuid,
  (:'facet'::jsonb ->> 'profileSnapshotId')::uuid,
  (:'facet'::jsonb ->> 'strategyVersionId')::uuid,
  (:'facet'::jsonb ->> 'candidacyLockVersion')::bigint, 'pending',
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset
select is(:'approve_outcome'::text, 'approved', 'the named row is approved');

select is(
  (select pg_catalog.array_agg(tab.name || ':' || (page.pagination_json ->> 'totalCount') order by tab.name)
  from (values ('decided'), ('previously_seen')) as tab(name)
  cross join lateral private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
    '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
    null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', tab.name
  ) page),
  array['decided:3', 'previously_seen:1'],
  'approving the earlier review row moves the repeat out of Previously seen and into Decided'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid,
      array[:'two_r1'::uuid]) as named
    where named.row_json ->> 'decisionResultId' = :'one_r1'
  ),
  1,
  'once decided from run 2, the duplicate names the row the decision is stored on'
);
select is(
  (
    select (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null))
      -> 0 #>> '{decision,action}'
    from private.load_sourcing_run_review_facets(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'one_run'::uuid,
      array[:'one_r1'::uuid], false, false) as f
  ),
  'approve',
  'and that row reads the stored approval'
);
select is(
  (
    select value -> 'alsoIn' ->> 'decision'
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', 'all'
    ) as page
    cross join pg_catalog.jsonb_array_elements(page.rows_json) as value
    where value ->> 'resultId' = :'two_r1'
  ),
  'approved',
  'run 2 keeps the person it found before the decision, now read as Approved'
);

-- When a new search requires judgement, a previous decision cannot substitute
-- for checking the current result.
reset role;
set local role provena_migrator;
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
)
select '00000000-0000-4000-8000-000000027273', strategy_id, 2, source,
  role_brain_version_id, '{
  "kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable","ranking":[],
  "requirements":[{"id":"payments-infra","label":"Built payments infrastructure",
    "rule":{"kind":"judgement","text":"Built payments infrastructure"},
    "allowance":{"min":null,"max":null},"origin":"agent"}],
  "definitions":[],"notes":{"assumptions":[],"answers":[]}
}'::jsonb, 'Built payments infrastructure', 'One judgement requirement',
  'Synthetic Exa repeat qualification', created_by_member_id
from app.strategy_versions where id = '00000000-0000-4000-8000-000000027272';
select pg_catalog.gen_random_uuid() as exa_run,
  pg_catalog.gen_random_uuid() as exa_job, pg_catalog.gen_random_uuid() as exa_correlation \gset
insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
  idempotency_key, input_json, correlation_id, completed_at
) values (
  :'exa_job'::uuid, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', :'exa_run'::uuid,
  'succeeded', 1, 'candidate-pack-current-search-272', '{}', :'exa_correlation'::uuid,
  pg_catalog.transaction_timestamp()
);
insert into app.sourcing_runs (
  id, role_id, strategy_id, run_number, source, strategy_version_id, role_brain_version_id,
  requested_batch_size, status, requested_by_member_id, job_run_id, correlation_id,
  completed_at, cost_cap_micro_usd, query_variant_cap
)
select :'exa_run'::uuid, role_id, strategy_id, 3, 'exa_search',
  '00000000-0000-4000-8000-000000027273', role_brain_version_id, 100, 'completed',
  requested_by_member_id, :'exa_job'::uuid, :'exa_correlation'::uuid,
  pg_catalog.transaction_timestamp(), 2500000, 2
from app.sourcing_runs where id = :'two_run'::uuid;
select pg_catalog.gen_random_uuid() as exa_r1, pg_catalog.gen_random_uuid() as exa_r2,
  pg_catalog.gen_random_uuid() as exa_r3, pg_catalog.gen_random_uuid() as exa_r4 \gset
insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, profile_snapshot_id,
  provider_rank, match_rank, match_score, signal_scores_json, band, is_net_new,
  eligibility, exclusion_reason, review_disposition
)
select (array[:'exa_r1', :'exa_r2', :'exa_r3', :'exa_r4'])[provider_rank]::uuid,
  :'exa_run'::uuid, role_id, '00000000-0000-4000-8000-000000027273', person_id,
  profile_snapshot_id, provider_rank, match_rank, match_score, signal_scores_json,
  band, false, 'duplicate', 'existing_candidacy', 'not_reviewable'
from app.sourcing_run_results where sourcing_run_id = :'two_run'::uuid and provider_rank <= 4;

select is(
  (select admitted.eligibility || ':' || admitted.exclusion_reason
   from app.sourcing_run_results rr
   cross join lateral private.admit_checklist_survivor(
     rr.role_id, rr.person_id, rr.id, rr.sourcing_run_id,
     pg_catalog.gen_random_uuid(), pg_catalog.now(), rr.sourcing_run_id,
     null, null, true
   ) admitted where rr.id = :'exa_r2'::uuid),
  'awaiting_judgement:existing_candidacy',
  'a repeat must pass the current Exa search judgement'
);
update app.sourcing_run_results set eligibility = 'awaiting_judgement', band = 'match',
  code_checklist_evidence_json = '{"judgement":{"state":"none"}}'::jsonb
where id = :'exa_r2'::uuid;
select is(
  (select provisional_matches from private.sourcing_exa_pack_counts(:'exa_run'::uuid)),
  0,
  'a repeat awaiting judgement does not count as a provisional fresh match'
);

create function pg_temp.pack_history_ids(p_run_id uuid, p_tab text)
returns text[]
language sql
as $function$
  select coalesce(array_agg(value ->> 'resultId' order by value ->> 'resultId'), array[]::text[])
  from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
    '00000000-0000-4000-8000-000000027231', p_run_id, 1, 25,
    null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000027262', p_tab
  ) as page cross join pg_catalog.jsonb_array_elements(page.rows_json)
$function$;
grant execute on function pg_temp.pack_history_ids(uuid, text) to provena_web;
reset role;
set local role provena_web;
select is(pg_temp.pack_history_ids(:'exa_run'::uuid, 'previously_seen'), array[]::text[],
  'a provisional repeat is not in Previously seen');
select is(pg_temp.pack_history_ids(:'exa_run'::uuid, 'decided'), array[]::text[],
  'old decisions do not qualify repeats missing the current judgement');

reset role;
set local role provena_migrator;
update app.sourcing_run_results set eligibility = 'duplicate',
  code_checklist_evidence_json = '{"judgement":{"state":"complete"}}'::jsonb
where id in (:'exa_r2'::uuid, :'exa_r3'::uuid);
update app.sourcing_run_results set eligibility = 'filtered', band = 'hidden',
  exclusion_reason = 'checklist_hidden', match_rank = null, match_score = null
where id = :'exa_r4'::uuid;
reset role;
set local role provena_web;
select is(pg_temp.pack_history_ids(:'exa_run'::uuid, 'previously_seen'), array[:'exa_r2'],
  'Previously seen contains only the undecided repeat that qualified');
select is(pg_temp.pack_history_ids(:'exa_run'::uuid, 'decided'), array[:'exa_r3'],
  'Decided contains only the previously decided repeat that qualified');

-- A Candidacy whose only row is on a stopped search names nothing: the Member
-- cannot open that search.
reset role;
set local role provena_migrator;
update app.sourcing_runs set status = 'cancelled'::app.run_status
where id = :'one_run'::uuid;
reset role;
set local role provena_web;
select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_sourcing_duplicate_decision_rows(
      '00000000-0000-4000-8000-000000027211', '00000000-0000-4000-8000-000000027201',
      '00000000-0000-4000-8000-000000027231', :'two_run'::uuid,
      array[:'two_r2'::uuid]) as named
    where named.row_json is not null
  ),
  0,
  'a row on a stopped search is not named'
);

-- The door wrote nothing.
reset role;
select is(
  (
    select pg_catalog.count(*)::integer
    from app.review_actions
    where sourcing_run_result_id in (
      select id from app.sourcing_run_results where sourcing_run_id = :'two_run'::uuid)
  ),
  0,
  'no review action is written on run 2''s duplicate rows'
);
select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_run_results
    where sourcing_run_id = :'two_run'::uuid
      and eligibility = 'duplicate'
      and (candidacy_id is not null or review_disposition <> 'not_reviewable')
  ),
  0,
  'run 2''s duplicate rows still hold no Candidacy and stay not reviewable'
);

select * from finish();
rollback;
