-- PRO-329 (P1): the page-scoped review facets read and the Decision filter on
-- the results reader. The fixture uses the real request, claim, persist and
-- completion doors and the real Approve, Reject and Skip commands, so every
-- stored decision here is one a Member could have made.
begin;

select plan(50);

-- ---------------------------------------------------------------------------
-- Structure and privileges.
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261009000000'
      and revision.minimum_runtime_revision = '20261009000000'
      and revision.release_sha is null
  ),
  'the review facets revision pins the runtime floor to itself'
);

select has_function(
  'private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean'],
  'the page-scoped review facets read exists'
);
select function_privs_are(
  'private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean'],
  'provena_web', array['EXECUTE'],
  'the web runtime can read review facets'
);
select function_privs_are(
  'private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean'],
  'provena_worker', array[]::text[],
  'the worker runtime cannot read review facets'
);
select function_privs_are(
  'private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean'],
  'authenticated', array[]::text[],
  'the browser role cannot read review facets'
);

select has_function(
  'private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'the results reader has a 12-argument overload with the decision filter'
);
select function_privs_are(
  'private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'provena_web', array['EXECUTE'],
  'the web runtime can read the filtered results overload'
);
select function_privs_are(
  'private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid'],
  'provena_web', array['EXECUTE'],
  'the 11-argument wrapper keeps its web grant'
);

-- ---------------------------------------------------------------------------
-- Fixture: one Role, an approved Role Brain with one anti-pattern, one thread.
-- ---------------------------------------------------------------------------

insert into auth.users (id) values ('00000000-0000-4000-8000-000000018501');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000018511',
  '00000000-0000-4000-8000-000000018501',
  'facets-185@example.com', 'Facet Reviewer'
);
insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018521', 'Facets 185 Co', 'facets-185-co',
  'UTC', '00000000-0000-4000-8000-000000018511'
);
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000018531', '00000000-0000-4000-8000-000000018521',
  'Facets Role', 'active', 'UTC', '00000000-0000-4000-8000-000000018511'
);
insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000018541', '00000000-0000-4000-8000-000000018531'
);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018551', '00000000-0000-4000-8000-000000018541',
  1, 'human_edit', 1, 'facets-185', '{}',
  '00000000-0000-4000-8000-000000018511'
);
insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018552', '00000000-0000-4000-8000-000000018551',
  'moves_too_often', 'anti_pattern', 'Moves too often for this team', 0,
  'human_authored', '00000000-0000-4000-8000-000000018511'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000018551',
    latest_approved_version_id = '00000000-0000-4000-8000-000000018551'
where id = '00000000-0000-4000-8000-000000018541';

insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000018561', '00000000-0000-4000-8000-000000018531',
  'Facet thread', '00000000-0000-4000-8000-000000018571',
  '00000000-0000-4000-8000-000000018571'
);
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000018571', '00000000-0000-4000-8000-000000018561',
  1, 'human_edit', '00000000-0000-4000-8000-000000018551',
  '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
  'SDR', 'No ranking criteria', 'PRO-329 synthetic thread',
  '00000000-0000-4000-8000-000000018511'
);

create function pg_temp.pro329_rows(p_ids text[])
returns jsonb
language sql
as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', ordinal, 'providerPersonId', provider_id,
    'linkedinUrl', null, 'firstName', null, 'lastName', null,
    'fullName', 'Person ' || provider_id, 'headline', null,
    'currentTitle', 'SDR', 'currentCompanyName', 'Ramp', 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 2, 'fullName', 'Person ' || provider_id,
      'currentEmployment', '[]'::jsonb, 'currentCompanyName', 'Ramp'),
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

-- The row of a captured facets array for one result id.
create function pg_temp.pro329_row(p_rows jsonb, p_result_id uuid)
returns jsonb
language sql
as $function$
  select row_value
  from pg_catalog.jsonb_array_elements(p_rows) as row_value
  where row_value ->> 'resultId' = p_result_id::text;
$function$;

-- The sorted key list of a row.
create function pg_temp.pro329_keys(p_row jsonb)
returns text
language sql
as $function$
  select pg_catalog.string_agg(key_name, ',' order by key_name collate "C")
  from pg_catalog.jsonb_object_keys(p_row) as key_name;
$function$;

grant execute on function pg_temp.pro329_rows(text[]) to provena_web;
grant execute on function pg_temp.pro329_row(jsonb, uuid) to provena_web;
grant execute on function pg_temp.pro329_keys(jsonb) to provena_web;

-- ---------------------------------------------------------------------------
-- Run 1: six people.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', '00000000-0000-4000-8000-000000018571',
  null, 100, null, 'facets-run-1', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000018561'
) \gset one_
select claim_token from private.claim_sourcing_run(:'one_job_id'::uuid) \gset one_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid,
  pg_temp.pro329_rows(array[
    'facets-p1', 'facets-p2', 'facets-p3', 'facets-p4', 'facets-p5', 'facets-p6'])
) \gset one_chunk_
select outcome from private.complete_sourcing_run(
  :'one_job_id'::uuid, :'one_claim_claim_token'::uuid, 6, 6, null
) \gset one_done_

select id r1, candidacy_id c1, profile_snapshot_id p1
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 1 \gset
select id r2, candidacy_id c2, profile_snapshot_id p2
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 2 \gset
select id r3, candidacy_id c3, profile_snapshot_id p3
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 3 \gset
select id r4, candidacy_id c4, profile_snapshot_id p4
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 4 \gset
select id r5, candidacy_id c5, person_id person5
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 5 \gset
select id r6, candidacy_id c6
from app.sourcing_run_results
where sourcing_run_id = :'one_run_id'::uuid and provider_rank = 6 \gset

select is(
  :'one_done_outcome'::text || ':' || (
    select coverage.eligible_count::text || '/' || coverage.missing_count::text
    from private.sourcing_run_evaluation_coverage(:'one_run_id'::uuid) as coverage
  ),
  'completed:6/0',
  'run 1 is a completed, fully evaluated run of six people'
);

-- Real decisions as Member A.
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  :'r1'::uuid, :'c1'::uuid, :'p1'::uuid, '00000000-0000-4000-8000-000000018571',
  0, 'pending', '00000000-0000-4000-8000-000000018581', pg_catalog.gen_random_uuid()
) \gset approve_
select outcome from private.reject_reviewed_candidate(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  :'r2'::uuid, :'c2'::uuid, :'p2'::uuid, '00000000-0000-4000-8000-000000018571',
  0, 'pending', '00000000-0000-4000-8000-000000018582', pg_catalog.gen_random_uuid(),
  'standard', 'too_senior', 1, null, null, 'Note 185'
) \gset reject_
select outcome from private.skip_reviewed_candidate(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-000000018571',
  0, 'pending', '00000000-0000-4000-8000-000000018583', pg_catalog.gen_random_uuid()
) \gset skip_

set local role provena_migrator;
select is(
  :'approve_outcome'::text || ':' || :'reject_outcome'::text || ':' || :'skip_outcome'::text,
  'approved:rejected:skipped',
  'the fixture decisions are stored by the real commands'
);

-- r5's Person is suppressed after the fact; r6's Candidacy has moved on.
insert into app.company_suppressions (
  id, company_id, person_id, display_name, reason, source_type, created_by_actor_kind
) values (
  '00000000-0000-4000-8000-000000018591', '00000000-0000-4000-8000-000000018521',
  :'person5'::uuid, 'Facets 5', 'manual', 'test', 'system'
);
update app.candidacies
set current_pipeline_state = 'published'::app.candidate_pipeline_state
where id = :'c6'::uuid;

-- ---------------------------------------------------------------------------
-- Run 2 of the same thread: one duplicate and one new person.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', '00000000-0000-4000-8000-000000018571',
  null, 100, null, 'facets-run-2', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000018561'
) \gset two_
select claim_token from private.claim_sourcing_run(:'two_job_id'::uuid) \gset two_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'two_job_id'::uuid, :'two_claim_claim_token'::uuid,
  pg_temp.pro329_rows(array['facets-p1', 'facets-p7'])
) \gset two_chunk_
select outcome from private.complete_sourcing_run(
  :'two_job_id'::uuid, :'two_claim_claim_token'::uuid, 2, 1, null
) \gset two_done_
select id d1, candidacy_id d1_candidacy
from app.sourcing_run_results
where sourcing_run_id = :'two_run_id'::uuid and provider_rank = 1 \gset
select id d7
from app.sourcing_run_results
where sourcing_run_id = :'two_run_id'::uuid and provider_rank = 2 \gset

select is(
  :'two_done_outcome'::text, 'completed', 'run 2 completes beside run 1'
);

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

-- ---------------------------------------------------------------------------
-- Refusals.
-- ---------------------------------------------------------------------------

select is(
  (select f.outcome || ':' || (f.run_json is null)::text || ':' || (f.row_json is null)::text
   from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-0000000185ff',
     '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
     array[:'r1'::uuid], false) as f),
  'actor_forbidden:true:true',
  'a wrong authenticated user is forbidden'
);
select is(
  (select f.outcome from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
     '00000000-0000-4000-8000-0000000185fe', :'one_run_id'::uuid,
     array[:'r1'::uuid], false) as f),
  'role_not_found',
  'an unknown Role is not found'
);
select is(
  (select f.outcome from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
     '00000000-0000-4000-8000-000000018531', '00000000-0000-4000-8000-0000000185fd',
     array[:'r1'::uuid], false) as f),
  'run_not_found',
  'an unknown run is not found'
);
select is(
  (select f.outcome || ':' || (f.run_json is null)::text || ':' || (f.row_json is null)::text
   from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
     '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
     (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
      from pg_catalog.generate_series(1, 101)), false) as f),
  'invalid_request:true:true',
  'more than one hundred ids is refused'
);
select is(
  (select pg_catalog.count(*)::integer || ':' || pg_catalog.bool_and(f.row_json is null)::text
   from private.load_sourcing_run_review_facets(
     '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
     '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
     array[]::uuid[], false) as f),
  '1:true',
  'an empty id array returns the run row only'
);

-- ---------------------------------------------------------------------------
-- Run 1, all six ids.
-- ---------------------------------------------------------------------------

select
  pg_catalog.count(*) as total,
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json order by f.ord)
    filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r6'::uuid, :'r5'::uuid, :'r4'::uuid, :'r3'::uuid, :'r2'::uuid, :'r1'::uuid],
  false) with ordinality as f(outcome, run_json, row_json, ord) \gset f1_

select is(
  :'f1_total'::integer, 7,
  'six requested ids return one run row and six row rows'
);
select is(
  (select pg_catalog.array_agg(row_value ->> 'resultId' order by ordinal)
   from pg_catalog.jsonb_array_elements(:'f1_rows'::jsonb) with ordinality as rows(row_value, ordinal)),
  array[:'r1', :'r2', :'r3', :'r4', :'r5', :'r6']::text[],
  'rows come back ordered by match rank whatever the requested order'
);

select load_queue.queue_json as queue
from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, null, 'pending', null
) as load_queue \gset q1_

select is(
  (
    select pg_catalog.concat_ws(':',
      :'f1_run'::jsonb ->> 'undecidedCount', :'f1_run'::jsonb ->> 'approvedCount',
      :'f1_run'::jsonb ->> 'rejectedCount', :'f1_run'::jsonb ->> 'unavailableCount',
      :'f1_run'::jsonb ->> 'readyCount')
  ),
  '2:1:1:2:1',
  'run counts: undecided includes the skipped row; suppressed and moved-on rows are unavailable'
);
select is(
  (
    select pg_catalog.concat_ws(':',
      ((:'q1_queue'::jsonb ->> 'pendingCount')::integer
        + (:'q1_queue'::jsonb ->> 'skippedCount')::integer)::text,
      :'q1_queue'::jsonb ->> 'approvedCount', :'q1_queue'::jsonb ->> 'rejectedCount',
      :'q1_queue'::jsonb ->> 'unavailableCount', :'q1_queue'::jsonb ->> 'readyCount')
  ),
  '2:1:1:2:1',
  'the counts equal the queue read''s pending plus skipped, approved, rejected, unavailable and ready'
);
select is(
  (:'f1_run'::jsonb ->> 'runSuperseded') || ':' || (:'f1_run'::jsonb ->> 'roleActive')
    || ':' || (:'f1_run'::jsonb ->> 'roleBrainApproved'),
  'false:true:true',
  'the run is current, the Role active and the Role Brain approved'
);
select is(
  (:'f1_run'::jsonb -> 'rejectionReasons'),
  pg_catalog.jsonb_build_object(
    'standardCatalogVersion', 1,
    'standards', pg_catalog.jsonb_build_array('too_senior', 'too_junior',
      'wrong_industry', 'tenure_too_long', 'already_done_exact_role'),
    'brainVersionId', '00000000-0000-4000-8000-000000018551',
    'brain', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'itemId', '00000000-0000-4000-8000-000000018552',
      'stableKey', 'moves_too_often', 'text', 'Moves too often for this team'))),
  'rejection reasons carry the versioned catalog and the approved Brain anti-pattern'
);

select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'reviewable', row_value ->> 'unavailableReason',
      row_value #>> '{decision,action}', row_value #>> '{decision,actorMemberId}',
      row_value #>> '{decision,actorDisplayName}',
      (row_value -> 'decision' -> 'feedback' = 'null'::jsonb)::text,
      (row_value #>> '{decision,occurredAt}' is not null)::text)
    from (select pg_temp.pro329_row(:'f1_rows'::jsonb, :'r1'::uuid) as row_value) as picked
  ),
  'false:already_decided:approve:00000000-0000-4000-8000-000000018511:Facet Reviewer:true:true',
  'an approved row is decided, named and carries no feedback'
);
select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'unavailableReason', row_value #>> '{decision,action}',
      row_value #>> '{decision,feedback,sourceKind}',
      row_value #>> '{decision,feedback,sourceText}',
      row_value #>> '{decision,feedback,note}')
    from (select pg_temp.pro329_row(:'f1_rows'::jsonb, :'r2'::uuid) as row_value) as picked
  ),
  'already_decided:reject:standard:Too senior:Note 185',
  'a rejected row carries its snapshotted reason and note'
);
select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'reviewable', row_value ->> 'reviewDisposition',
      coalesce(row_value ->> 'unavailableReason', 'none'),
      (row_value -> 'decision' = 'null'::jsonb)::text,
      row_value ->> 'candidacyLockVersion')
    from (select pg_temp.pro329_row(:'f1_rows'::jsonb, :'r3'::uuid) as row_value) as picked
  ),
  'true:skipped:none:true:0',
  'a skipped row is still reviewable and undecided'
);
select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'reviewable', row_value ->> 'reviewDisposition',
      (row_value ->> 'candidacyId' = :'c4')::text,
      (row_value ->> 'profileSnapshotId' = :'p4')::text,
      row_value ->> 'strategyVersionId')
    from (select pg_temp.pro329_row(:'f1_rows'::jsonb, :'r4'::uuid) as row_value) as picked
  ),
  'true:pending:true:true:00000000-0000-4000-8000-000000018571',
  'a pending row carries the fence operands the commands check'
);
select is(
  (pg_temp.pro329_row(:'f1_rows'::jsonb, :'r5'::uuid) ->> 'reviewable') || ':'
    || (pg_temp.pro329_row(:'f1_rows'::jsonb, :'r5'::uuid) ->> 'unavailableReason'),
  'false:suppressed',
  'a suppressed Person is not reviewable'
);
select is(
  (pg_temp.pro329_row(:'f1_rows'::jsonb, :'r6'::uuid) ->> 'reviewable') || ':'
    || (pg_temp.pro329_row(:'f1_rows'::jsonb, :'r6'::uuid) ->> 'unavailableReason'),
  'false:candidate_changed',
  'a Candidacy that moved on is not reviewable'
);
select is(
  pg_temp.pro329_keys(pg_temp.pro329_row(:'f1_rows'::jsonb, :'r4'::uuid)),
  'candidacyId,candidacyLockVersion,decision,profileSnapshotId,resultId,reviewDisposition,reviewable,strategyVersionId,unavailableReason',
  'a row without profiles carries exactly the facet keys'
);

-- Profiles only when asked, and only for the asked rows.
select
  (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null)) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r4'::uuid], true) as f \gset p1_
select is(
  pg_temp.pro329_keys(pg_temp.pro329_row(:'p1_rows'::jsonb, :'r4'::uuid)),
  'candidacyId,candidacyLockVersion,decision,profile,profileSchemaVersion,profileSnapshotId,resultId,reviewDisposition,reviewable,strategyVersionId,unavailableReason',
  'asking for profiles adds exactly the profile and its schema version'
);
select is(
  (pg_temp.pro329_row(:'p1_rows'::jsonb, :'r4'::uuid) ->> 'profileSchemaVersion') || ':'
    || (pg_temp.pro329_row(:'p1_rows'::jsonb, :'r4'::uuid) #>> '{profile,fullName}'),
  '2:Person facets-p4',
  'the raw saved profile is the run-pinned snapshot'
);
select is(
  (
    select pg_catalog.bool_or(row_value ? 'profile')
    from pg_catalog.jsonb_array_elements(:'f1_rows'::jsonb) as row_value
  ),
  false,
  'no row carries a profile when profiles were not requested'
);

-- Ids from another run are omitted, never refused.
select pg_catalog.count(*) filter (where f.row_json is not null) as row_count
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r4'::uuid, :'d7'::uuid], false) as f \gset other_
select is(
  :'other_row_count'::integer, 1,
  'a result id from another run is omitted'
);

-- Run 2: a duplicate and a new person.
select
  (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null)) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'two_run_id'::uuid,
  array[:'d1'::uuid, :'d7'::uuid], false) as f \gset f2_
select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'reviewable', row_value ->> 'unavailableReason',
      (row_value -> 'candidacyId' = 'null'::jsonb)::text,
      (row_value -> 'decision' = 'null'::jsonb)::text)
    from (select pg_temp.pro329_row(:'f2_rows'::jsonb, :'d1'::uuid) as row_value) as picked
  ),
  'false:ineligible:true:true',
  'a duplicate row has no Candidacy, no decision and is ineligible'
);
select is(
  pg_temp.pro329_row(:'f2_rows'::jsonb, :'d7'::uuid) ->> 'reviewable',
  'true',
  'a new person on the later run is reviewable'
);

-- A row a continuation carried forward is a different result of the same
-- Candidacy and Person as r1: it takes d1's place on run 2 and was decided on
-- the parent result only.
set local role provena_migrator;
create temp table carried_row as
select * from app.sourcing_run_results where id = :'r1'::uuid;
delete from app.sourcing_run_results where id = :'d1'::uuid;
update carried_row
set id = pg_catalog.gen_random_uuid(), sourcing_run_id = :'two_run_id'::uuid,
    carried_from_result_id = :'r1'::uuid;
insert into app.sourcing_run_results select * from carried_row;
select id carried from carried_row \gset
set local role provena_web;

select
  (pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null)) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'two_run_id'::uuid,
  array[:'carried'::uuid], false) as f \gset carried_
select is(
  (
    select pg_catalog.concat_ws(':',
      row_value ->> 'reviewable', row_value ->> 'unavailableReason',
      row_value #>> '{decision,action}', row_value #>> '{decision,actorDisplayName}')
    from (select pg_temp.pro329_row(:'carried_rows'::jsonb, :'carried'::uuid) as row_value) as picked
  ),
  'false:already_decided:approve:Facet Reviewer',
  'a carried row reads the Candidacy''s decision made on the parent result'
);
select is(
  (
    select (pg_catalog.count(*) filter (where f.row_json is not null))::text
    from private.load_sourcing_run_review_facets(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'two_run_id'::uuid,
      array[:'d7'::uuid, :'carried'::uuid], false) as f
  ),
  '2',
  'a carried row and a new person are two rows of the same page'
);

-- ---------------------------------------------------------------------------
-- The Decision filter on the 12-argument overload.
-- ---------------------------------------------------------------------------

select is(
  (
    select pagination_json ->> 'totalCount' || ':' || (
      select pg_catalog.string_agg(row_value ->> 'providerRank', ',' order by (row_value ->> 'providerRank')::integer)
      from pg_catalog.jsonb_array_elements(rows_json) as row_value)
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'undecided')
  ),
  '4:3,4,5,6',
  'undecided is the stored pending or skipped disposition, whatever else makes the row unavailable'
);
select is(
  (
    select pagination_json ->> 'totalCount' || ':' || (
      select pg_catalog.string_agg(row_value ->> 'providerRank', ',')
      from pg_catalog.jsonb_array_elements(rows_json) as row_value)
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'approved')
  ),
  '1:1',
  'approved narrows to the approved row'
);
select is(
  (
    select pagination_json ->> 'totalCount' || ':' || (
      select pg_catalog.string_agg(row_value ->> 'providerRank', ',')
      from pg_catalog.jsonb_array_elements(rows_json) as row_value)
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'rejected')
  ),
  '1:2',
  'rejected narrows to the rejected row'
);
select is(
  (
    select pagination_json ->> 'totalCount'
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'all')
  ),
  '6',
  'all keeps every row'
);
select throws_ok(
  $query$
    select * from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', null, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'bogus')
  $query$,
  '22023',
  null,
  'an unknown decision filter is refused'
);
select is(
  (
    select old_page.rows_json = new_page.rows_json
    from private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561') as old_page,
    private.load_sourcing_run_results_filtered_page(
      '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
      '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid, 1, 25,
      null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000018561', 'all') as new_page
  ),
  true,
  'the 11-argument wrapper returns the same rows as the overload pinned to all'
);

-- ---------------------------------------------------------------------------
-- Role-level reasons.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
update app.roles
set status = 'archived', archived_at = pg_catalog.now()
where id = '00000000-0000-4000-8000-000000018531';
set local role provena_web;
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r4'::uuid], false) as f \gset archived_
select is(
  (:'archived_run'::jsonb ->> 'roleActive') || ':'
    || (pg_temp.pro329_row(:'archived_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason'),
  'false:role_inactive',
  'an archived Role withdraws reviewability'
);
set local role provena_migrator;
update app.roles
set status = 'active', archived_at = null
where id = '00000000-0000-4000-8000-000000018531';

update app.role_brains set latest_approved_version_id = null
where id = '00000000-0000-4000-8000-000000018541';
set local role provena_web;
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r4'::uuid], false) as f \gset brain_
select is(
  (pg_temp.pro329_row(:'brain_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason') || ':'
    || (:'brain_run'::jsonb ->> 'roleBrainApproved'),
  'role_brain_not_approved:false',
  'an unapproved Role Brain withdraws reviewability'
);
select is(
  (:'brain_run'::jsonb #>> '{rejectionReasons,brainVersionId}' is null)::text || ':'
    || (:'brain_run'::jsonb #>> '{rejectionReasons,brain}'),
  'true:[]',
  'an unapproved Role Brain offers no anti-patterns'
);
set local role provena_migrator;
update app.role_brains
set latest_approved_version_id = '00000000-0000-4000-8000-000000018551'
where id = '00000000-0000-4000-8000-000000018541';

-- ---------------------------------------------------------------------------
-- A superseded run keeps its decisions and offers no new ones.
-- ---------------------------------------------------------------------------

update app.sourcing_runs
set parent_run_id = :'one_run_id'::uuid, lineage_kind = 'rescore',
    lineage_root_run_id = :'one_run_id'::uuid
where id = :'two_run_id'::uuid;
set local role provena_web;
select
  (pg_catalog.jsonb_agg(f.run_json) filter (where f.run_json is not null)) -> 0 as run,
  pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'one_run_id'::uuid,
  array[:'r1'::uuid, :'r4'::uuid], false) as f \gset sup_
select is(
  (:'sup_run'::jsonb ->> 'runSuperseded') || ':'
    || (pg_temp.pro329_row(:'sup_rows'::jsonb, :'r4'::uuid) ->> 'unavailableReason'),
  'true:run_superseded',
  'a run with a completed child reads superseded'
);
select is(
  (pg_temp.pro329_row(:'sup_rows'::jsonb, :'r1'::uuid) ->> 'unavailableReason') || ':'
    || (pg_temp.pro329_row(:'sup_rows'::jsonb, :'r1'::uuid) #>> '{decision,action}'),
  'already_decided:approve',
  'a decided row on a superseded run keeps its decision'
);
select is(
  (
    select pg_catalog.concat_ws(':',
      :'sup_run'::jsonb ->> 'undecidedCount', :'sup_run'::jsonb ->> 'approvedCount',
      :'sup_run'::jsonb ->> 'rejectedCount', :'sup_run'::jsonb ->> 'unavailableCount',
      :'sup_run'::jsonb ->> 'readyCount')
  ),
  '2:1:1:2:1',
  'supersession leaves the counts unchanged'
);

-- ---------------------------------------------------------------------------
-- A run that is not completed offers no decisions.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
update app.sourcing_runs
set parent_run_id = null, lineage_kind = null, lineage_root_run_id = null
where id = :'two_run_id'::uuid;
update app.sourcing_runs
set status = 'evaluating'::app.run_status, completed_at = null
where id = :'two_run_id'::uuid;
set local role provena_web;
select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000018511', '00000000-0000-4000-8000-000000018501',
  '00000000-0000-4000-8000-000000018531', :'two_run_id'::uuid,
  array[:'d7'::uuid], false) as f \gset eval_
select is(
  pg_temp.pro329_row(:'eval_rows'::jsonb, :'d7'::uuid) ->> 'unavailableReason',
  'candidate_changed',
  'a row of a run that is still evaluating reads candidate_changed'
);

select * from finish();
rollback;
