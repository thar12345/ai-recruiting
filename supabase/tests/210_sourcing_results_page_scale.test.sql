-- PRO-432: the results page, the review facets and the approval guard read one
-- set-based completeness pass (private.sourcing_run_evaluation_completeness)
-- instead of evaluating each row. This suite pins what that rewrite must keep:
-- the completeness truth table (complete, partial, missing, duplicate,
-- awaiting, malformed job id, other lineage, not-fully-scored form, legacy
-- mismatch), the run figures and row flags of the results page, the company
-- options, the facets' finished flag and the approval guard's refusal. The
-- fixture uses the real request, claim, persist, judgement, completion,
-- finalize and Approve doors; the broken evaluations are stored directly under
-- session_replication_role = replica, because no door writes them. The
-- decision lookup of a carried row is pinned by
-- 185_sourcing_review_facets.test.sql and 189_candidate_decision_lineage.test.sql.
begin;

select plan(68);

-- ---------------------------------------------------------------------------
-- Structure and privileges.
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261015034938'
    and revision.minimum_runtime_revision = '20261014222656'
    and revision.release_sha is null),
  'the results page scale revision keeps the previous runtime floor');

select has_function('private', 'sourcing_run_evaluation_completeness',
  array['uuid', 'uuid'], 'the completeness helper exists');
select has_function('private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'the 12-argument results page keeps its signature');
select has_function('private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean', 'boolean'],
  'the 7-argument review facets keep their signature');
select has_function('private', 'approve_reviewed_candidate_guarded',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'jsonb', 'text[]', 'integer', 'text', 'jsonb'],
  'the approval guard keeps its signature');

select function_privs_are('private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'provena_web', array['EXECUTE'], 'the web runtime can read the results page');
select function_privs_are('private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'provena_worker', array[]::text[], 'the worker runtime cannot read the results page');
select function_privs_are('private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'authenticated', array[]::text[], 'the browser role cannot read the results page');
select function_privs_are('private', 'load_sourcing_run_results_filtered_page',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'integer', 'text', 'text', 'text', 'text', 'uuid', 'text'],
  'anon', array[]::text[], 'the anonymous role cannot read the results page');
select function_privs_are('private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean', 'boolean'],
  'provena_web', array['EXECUTE'], 'the web runtime can read the review facets');
select function_privs_are('private', 'load_sourcing_run_review_facets',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid[]', 'boolean', 'boolean'],
  'provena_worker', array[]::text[], 'the worker runtime cannot read the review facets');
select function_privs_are('private', 'approve_reviewed_candidate',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'jsonb', 'text[]', 'integer', 'text', 'jsonb'],
  'provena_web', array['EXECUTE'], 'the web runtime can approve through the 17-argument door');
select function_privs_are('private', 'approve_reviewed_candidate',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'jsonb', 'text[]', 'integer', 'text', 'jsonb'],
  'provena_worker', array[]::text[], 'the worker runtime cannot approve');
select function_privs_are('private', 'approve_reviewed_candidate_guarded',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'jsonb', 'text[]', 'integer', 'text', 'jsonb'],
  'provena_web', array[]::text[], 'the web runtime cannot call the approval guard directly');
select function_privs_are('private', 'approve_reviewed_candidate_guarded',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'jsonb', 'text[]', 'integer', 'text', 'jsonb'],
  'provena_worker', array[]::text[], 'the worker runtime cannot call the approval guard');
select function_privs_are('private', 'sourcing_run_evaluation_completeness',
  array['uuid', 'uuid'], 'provena_web', array[]::text[],
  'the web runtime cannot call the completeness helper');
select function_privs_are('private', 'sourcing_run_evaluation_completeness',
  array['uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot call the completeness helper');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.sourcing_run_evaluation_completeness(uuid,uuid)'::pg_catalog.regprocedure
  ) not like '%job.id::text%',
  'the completeness helper compares the job as a uuid, not as text');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)'::pg_catalog.regprocedure
  ) like '%limit 1000%',
  'the results page caps its company options at 1000');

-- ---------------------------------------------------------------------------
-- Fixture: one Role with an approved Role Brain and two threads, a legacy one
-- and a judged-checklist one.
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000020901');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000020911',
  '00000000-0000-4000-8000-000000020901',
  'scale-209@example.com', 'Scale Reviewer'
);
insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000020921', 'Scale 209 Co', 'scale-209-co',
  'UTC', '00000000-0000-4000-8000-000000020911'
);
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000020931', '00000000-0000-4000-8000-000000020921',
  'Scale Role', 'active', 'UTC', '00000000-0000-4000-8000-000000020911'
);
insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000020941', '00000000-0000-4000-8000-000000020931'
);
insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000020951', '00000000-0000-4000-8000-000000020941',
  1, 'human_edit', 1, 'scale-209', '{}',
  '00000000-0000-4000-8000-000000020911'
);
update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000020951',
    latest_approved_version_id = '00000000-0000-4000-8000-000000020951'
where id = '00000000-0000-4000-8000-000000020941';

insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000020961', '00000000-0000-4000-8000-000000020931',
   'Legacy thread', '00000000-0000-4000-8000-000000020971',
   '00000000-0000-4000-8000-000000020971'),
  ('00000000-0000-4000-8000-000000020962', '00000000-0000-4000-8000-000000020931',
   'Judged thread', '00000000-0000-4000-8000-000000020972',
   '00000000-0000-4000-8000-000000020972');
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000020971', '00000000-0000-4000-8000-000000020961',
  1, 'human_edit', '00000000-0000-4000-8000-000000020951',
  '{"filters":[{"field":"current_title","mode":"include","values":["SDR"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
  'SDR', 'No ranking criteria', 'PRO-432 synthetic legacy thread',
  '00000000-0000-4000-8000-000000020911'
), (
  '00000000-0000-4000-8000-000000020972', '00000000-0000-4000-8000-000000020962',
  1, 'human_edit', '00000000-0000-4000-8000-000000020951',
  ('{"kind":"checklist","schemaVersion":1,"filters":[],"sort":"stable",' ||
    '"ranking":[{"kind":"judgement","text":"Seems ambitious","weight":"medium","signal":null,"values":null,"companyIds":null,"min":null,"max":null}],' ||
    '"requirements":[' ||
      '{"id":"employer-acme","label":"Worked at Acme","rule":{"kind":"employer","quantifier":"any","companyIds":[1],"values":["Acme"]},"allowance":{"min":null,"max":null},"origin":"agent"},' ||
      '{"id":"payments-infra","label":"Worked on payments infrastructure","rule":{"kind":"judgement","text":"has worked on payments infrastructure"},"allowance":{"min":null,"max":null},"origin":"agent"}' ||
    '],"definitions":[],"notes":{"assumptions":[],"answers":[]}}')::jsonb,
  'Employer Acme plus payments infra judgement', 'One judgement preference',
  'PRO-432 synthetic judged thread', '00000000-0000-4000-8000-000000020911'
);

-- Legacy rows. Each person carries a company in the snapshot column and in the
-- profile JSON; the last person has it in the profile JSON only.
create function pg_temp.pro209_rows(p_ids text[], p_columns text[], p_profiles text[])
returns jsonb
language sql
as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', ordinal, 'providerPersonId', provider_id,
    'linkedinUrl', null, 'firstName', null, 'lastName', null,
    'fullName', 'Person ' || provider_id, 'headline', null,
    'currentTitle', 'SDR', 'currentCompanyName', p_columns[ordinal], 'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object(
      'schemaVersion', 2, 'fullName', 'Person ' || provider_id,
      'currentEmployment', '[]'::jsonb, 'currentCompanyName', p_profiles[ordinal]),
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

-- Two judged-thread survivors: one the judge will resolve, one it never reaches.
create function pg_temp.pro209_judged_rows()
returns jsonb
language sql
as $function$
  select ('[' ||
    '{"providerRank":1,"providerPersonId":"crust-eligible-1","linkedinUrl":null,"firstName":"Pat","lastName":"Eligible","fullName":"Pat Eligible","headline":null,"currentTitle":null,"currentCompanyName":"Acme","photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Pat Eligible","currentCompanyName":"Acme"},"contentChecksum":"e222222222222222222222222222222222222222222222222222222222222222","matchRank":1,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}},' ||
    '{"providerRank":2,"providerPersonId":"crust-exhausted-1","linkedinUrl":null,"firstName":"Exa","lastName":"Exhausted","fullName":"Exa Exhausted","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Exa Exhausted"},"contentChecksum":"x666666666666666666666666666666666666666666666666666666666666666","matchRank":2,"matchScore":60,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":1,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":3,"closeness":1,"judgement":{"state":"none"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null},{"id":"payments-infra","status":"pending_judgement","closeness":null,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null},"judgement":null}]}}' ||
  ']')::jsonb;
$function$;

-- One verdict row, judged "met" on both criteria, as evidence v6.
create function pg_temp.pro209_settle_row(p_result_id text, p_requirement_id text, p_preference_id text)
returns jsonb
language sql
as $function$
  select pg_catalog.format(
    '[{"resultId":"%s","band":"match","checklistEvidenceJson":{"schemaVersion":6,"closeness":1,"evaluatorVersion":1,"judgement":{"state":"complete"},"requirements":[{"id":"employer-acme","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null,"years":null,"estimatedAge":null,"graduationYear":null,"companyHeadcount":null,"ageBasis":null,"inferredGender":null,"companyStage":null,"stageMeasured":null,"companyRoundOn":null},"judgement":null},{"id":"payments-infra","status":"pass","closeness":1,"evidence":{"employer":null,"months":null,"promotions":null,"truncated":null,"growthPctPerYear":null,"growthMeasured":null,"definitionId":null,"years":null,"estimatedAge":null,"graduationYear":null,"companyHeadcount":null,"ageBasis":null,"inferredGender":null,"companyStage":null,"stageMeasured":null,"companyRoundOn":null},"judgement":{"verdict":"met","explanation":"Led the payments integrations team for two years."}}]},"score":90,"tier":1,"assessments":[{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":0,"explanation":"Requirement met."},{"strategyCriterionId":"%s","outcome":"matched","scoreContribution":100,"explanation":"Clear evidence of ambition."}]}]',
    p_result_id, p_requirement_id, p_preference_id)::jsonb;
$function$;

create function pg_temp.pro209_row(p_rows jsonb, p_result_id uuid)
returns jsonb
language sql
as $function$
  select row_value
  from pg_catalog.jsonb_array_elements(p_rows) as row_value
  where row_value ->> 'resultId' = p_result_id::text;
$function$;

create function pg_temp.pro209_keys(p_row jsonb)
returns text
language sql
as $function$
  select pg_catalog.string_agg(key_name, ',' order by key_name collate "C")
  from pg_catalog.jsonb_object_keys(p_row) as key_name;
$function$;

grant execute on function pg_temp.pro209_rows(text[], text[], text[]) to provena_web;
grant execute on function pg_temp.pro209_row(jsonb, uuid) to provena_web;
grant execute on function pg_temp.pro209_keys(jsonb) to provena_web;

-- ---------------------------------------------------------------------------
-- Legacy run: seven people, completed and fully evaluated.
-- ---------------------------------------------------------------------------

select job_id, run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', '00000000-0000-4000-8000-000000020971',
  null, 100, null, 'scale-run-legacy', pg_catalog.gen_random_uuid(),
  null, null, null, current_date, '00000000-0000-4000-8000-000000020961'
) \gset l_
select claim_token from private.claim_sourcing_run(:'l_job_id'::uuid) \gset l_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'l_job_id'::uuid, :'l_claim_claim_token'::uuid,
  pg_temp.pro209_rows(
    array['scale-p1', 'scale-p2', 'scale-p3', 'scale-p4', 'scale-p5', 'scale-p6', 'scale-p7'],
    array['Ramp', '  RAMP ', 'Stripe', null, 'Brex', 'Ramp', null],
    array['Ramp', '  RAMP ', 'Stripe', null, 'Brex', 'Ramp', 'Fallback Inc'])
) \gset l_chunk_
select outcome from private.complete_sourcing_run(
  :'l_job_id'::uuid, :'l_claim_claim_token'::uuid, 7, 7, null
) \gset l_done_

select id r1, candidacy_id c1, profile_snapshot_id p1
from app.sourcing_run_results where sourcing_run_id = :'l_run_id'::uuid and provider_rank = 1 \gset
select id r2 from app.sourcing_run_results
where sourcing_run_id = :'l_run_id'::uuid and provider_rank = 2 \gset
select id r3, candidacy_id c3, profile_snapshot_id p3
from app.sourcing_run_results where sourcing_run_id = :'l_run_id'::uuid and provider_rank = 3 \gset
select id r4 from app.sourcing_run_results
where sourcing_run_id = :'l_run_id'::uuid and provider_rank = 4 \gset
select id r5 from app.sourcing_run_results
where sourcing_run_id = :'l_run_id'::uuid and provider_rank = 5 \gset

select eligible_count, scored_count, missing_count, inconsistent_evidence
from private.sourcing_run_evaluation_coverage(:'l_run_id'::uuid) \gset l_cov_

-- The company options as the previous reader defined them: from the profile JSON.
select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'value', g.token, 'label', g.label) order by g.token), '[]'::jsonb) as l_expected_options
from (
  select c.token,
    case when c.token = 'unknown' then 'Company not recorded'
      else pg_catalog.min(c.name collate "C") end as label
  from (
    select nullif(pg_catalog.btrim(snapshot.profile_json ->> 'currentCompanyName'), '') as name,
      case when nullif(pg_catalog.btrim(snapshot.profile_json ->> 'currentCompanyName'), '') is null
        then 'unknown'
        else 'name:' || pg_catalog.lower(pg_catalog.btrim(snapshot.profile_json ->> 'currentCompanyName')) end as token
    from app.sourcing_run_results as rr
    join app.person_profile_snapshots as snapshot
      on snapshot.id = rr.profile_snapshot_id and snapshot.person_id = rr.person_id
    where rr.sourcing_run_id = :'l_run_id'::uuid and rr.eligibility <> 'filtered'
  ) as c
  group by c.token
) as g \gset

select is(
  :'l_done_outcome'::text || ':' || :'l_cov_eligible_count' || '/' || :'l_cov_scored_count'
    || '/' || :'l_cov_missing_count' || '/' || :'l_cov_inconsistent_evidence',
  'completed:7/7/0/f',
  'the legacy run completes with every evaluation complete');

-- ---------------------------------------------------------------------------
-- Completeness of a complete legacy run, and the two readers built on it.
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*) filter (where c.complete)::text || ':' || pg_catalog.count(*)::text
      || ':' || pg_catalog.bool_and(c.eligibility = 'eligible' and c.evaluation_count = 1)::text
   from private.sourcing_run_evaluation_completeness(:'l_run_id'::uuid, null) as c),
  '7:7:true',
  'the helper reads every eligible row of the legacy run complete with one evaluation');
select is(
  (select pg_catalog.count(*)::integer
   from private.sourcing_run_evaluation_completeness(:'l_run_id'::uuid, :'r1'::uuid)),
  1, 'the helper reads one result when it is named');
select is(
  private.sourcing_run_result_evaluation_complete(:'r1'::uuid), true,
  'the per-result reader answers from the helper');
select is(
  private.sourcing_run_result_evaluation_complete(pg_catalog.gen_random_uuid()), false,
  'an unknown result is never complete');
select is(
  (select pg_catalog.count(*)::integer
   from private.sourcing_run_evaluation_completeness(pg_catalog.gen_random_uuid(), null)),
  0, 'an unknown run has no completeness rows');
select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(pg_catalog.gen_random_uuid()) as c),
  '0:0:0:false', 'an unknown run reads zero coverage and consistent evidence');

-- ---------------------------------------------------------------------------
-- Results page over the complete legacy run.
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select outcome as lp_outcome, run_json as lp_run, rows_json as lp_rows,
  company_options_json as lp_options, pagination_json as lp_page
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000020961', 'all') \gset

select is(
  :'lp_outcome'::text || ':' || (:'lp_page'::jsonb ->> 'totalCount'), 'loaded:7',
  'the results page loads all seven legacy rows');
select is(
  (:'lp_run'::jsonb ->> 'eligibleCount') || ':' || (:'lp_run'::jsonb ->> 'scoredCount')
    || ':' || (:'lp_run'::jsonb ->> 'missingCount'),
  :'l_cov_eligible_count' || ':' || :'l_cov_scored_count' || ':' || :'l_cov_missing_count',
  'the page''s run figures equal the coverage reader');
select is(
  (select pg_catalog.bool_and((row_value ->> 'fullyScored')::boolean)
   from pg_catalog.jsonb_array_elements(:'lp_rows'::jsonb) as row_value),
  true, 'every complete row reads fullyScored');
select is(
  pg_temp.pro209_keys(:'lp_rows'::jsonb -> 0),
  'alsoIn,band,candidacyId,checklistEvidence,currentCompanyName,currentTitle,displayedScore,eligibility,evaluatedScore,evaluationKind,fullName,fullyScored,headline,linkedinUrl,matchRank,matchScore,notFullyScored,providerRank,rankingReason,resultId,scoringState,signalScores,tier',
  'a page row carries exactly the keys it carried before');
select is(
  (:'lp_rows'::jsonb -> 0 ->> 'evaluationKind') || ':' || (:'lp_rows'::jsonb -> 0 ->> 'tier')
    || ':' || (:'lp_rows'::jsonb -> 0 ->> 'evaluatedScore')
    || ':' || (:'lp_rows'::jsonb -> 0 ->> 'currentCompanyName'),
  'deterministic:2:60.0000:Ramp',
  'a page row carries its evaluation and its company');
select is(
  :'lp_options'::jsonb, :'l_expected_options'::jsonb,
  'the company options equal the profile-JSON definition, including a profile-only company');
select is(
  (select pg_catalog.jsonb_array_length(:'lp_options'::jsonb)), 5,
  'the legacy run offers five company options');
select is(
  (select pagination_json ->> 'totalCount'
   from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
    '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
    'name:ramp', '2', '50_to_80', 'all', '00000000-0000-4000-8000-000000020961', 'all')),
  '3', 'company, tier and score filters intersect');
select is(
  (select pagination_json ->> 'totalCount'
   from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
    '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
    'unknown', 'all', 'all', 'all', '00000000-0000-4000-8000-000000020961', 'all')),
  '1', 'the unknown-company filter keeps its one row');
select is(
  (select pagination_json ->> 'totalCount'
   from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
    '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
    null, 'not_fully_scored', 'all', 'all', '00000000-0000-4000-8000-000000020961', 'all')),
  '0', 'no complete row is not fully scored');

-- ---------------------------------------------------------------------------
-- Fail-closed legacy cases: a tier that disagrees with the saved score, a
-- missing evaluation and two evaluations.
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations set tier = 3 where sourcing_run_result_id = :'r2'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select c.complete::text || ':' || c.evaluation_count::text
   from private.sourcing_run_evaluation_completeness(:'l_run_id'::uuid, :'r2'::uuid) as c),
  'false:1', 'a deterministic evaluation whose tier disagrees with its score is incomplete');
select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'l_run_id'::uuid) as c),
  '7:6:1:true', 'one incomplete evaluation is missing and marks the evidence inconsistent');

select pg_catalog.gen_random_uuid() as l_approve_key \gset

reset role;
set local role provena_web;

select outcome as ref_outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-000000020971',
  0, 'pending', :'l_approve_key'::uuid, pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset
select is(:'ref_outcome'::text, 'run_not_finished',
  'approval is refused while any row of the run is incomplete');

select rows_json as bp_rows, run_json as bp_run
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000020961', 'all') \gset
select is(
  (pg_temp.pro209_row(:'bp_rows'::jsonb, :'r2'::uuid) ->> 'fullyScored') || ':'
    || (pg_temp.pro209_row(:'bp_rows'::jsonb, :'r1'::uuid) ->> 'fullyScored') || ':'
    || (:'bp_run'::jsonb ->> 'missingCount'),
  'false:true:1', 'the page reads the broken row not fully scored and the rest complete');
select is(
  (select pagination_json ->> 'totalCount'
   from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
    '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid, 1, 25,
    null, 'not_fully_scored', 'all', 'all', '00000000-0000-4000-8000-000000020961', 'all')),
  '1', 'the not-fully-scored filter finds the broken row');

select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as bf_rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  array[:'r1'::uuid, :'r2'::uuid], false, false) as f \gset
select is(
  (pg_temp.pro209_row(:'bf_rows'::jsonb, :'r1'::uuid) ->> 'reviewable') || ':'
    || (pg_temp.pro209_row(:'bf_rows'::jsonb, :'r1'::uuid) ->> 'unavailableReason') || ':'
    || (pg_temp.pro209_row(:'bf_rows'::jsonb, :'r2'::uuid) ->> 'unavailableReason'),
  'false:candidate_changed:candidate_changed',
  'while a row is incomplete the run is unfinished and no row is reviewable');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations set tier = 2 where sourcing_run_result_id = :'r2'::uuid;
create temporary table saved_evaluation as
select * from app.candidate_evaluations where sourcing_run_result_id = :'r4'::uuid;
delete from app.candidate_evaluations where sourcing_run_result_id = :'r4'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select c.complete::text || ':' || c.evaluation_count::text
   from private.sourcing_run_evaluation_completeness(:'l_run_id'::uuid, :'r4'::uuid) as c),
  'false:0', 'a result with no evaluation is incomplete');
select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'l_run_id'::uuid) as c),
  '7:6:1:false', 'a missing evaluation is missing but not inconsistent');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.candidate_evaluations select * from saved_evaluation;
create temporary table duplicate_evaluation as
select * from app.candidate_evaluations where sourcing_run_result_id = :'r5'::uuid;
update duplicate_evaluation
set id = pg_catalog.gen_random_uuid(),
  strategy_version_id = '00000000-0000-4000-8000-000000020972';
insert into app.candidate_evaluations select * from duplicate_evaluation;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select c.complete::text || ':' || c.evaluation_count::text
   from private.sourcing_run_evaluation_completeness(:'l_run_id'::uuid, :'r5'::uuid) as c),
  'false:2', 'a result with two evaluations is incomplete');
select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'l_run_id'::uuid) as c),
  '7:6:1:true', 'two evaluations mark the evidence inconsistent');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
delete from app.candidate_evaluations
where id = (select id from duplicate_evaluation);
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'l_run_id'::uuid) as c),
  '7:7:0:false', 'restoring every evaluation makes the run complete again');

-- ---------------------------------------------------------------------------
-- Approval and facets once the run is complete again.
-- ---------------------------------------------------------------------------

reset role;
set local role provena_web;

select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as ok_rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  array[:'r3'::uuid], false, false) as f \gset
select is(
  (pg_temp.pro209_row(:'ok_rows'::jsonb, :'r3'::uuid) ->> 'reviewable') || ':'
    || coalesce(pg_temp.pro209_row(:'ok_rows'::jsonb, :'r3'::uuid) ->> 'unavailableReason', 'none'),
  'true:none', 'a complete run lets a pending row be reviewed');

select outcome as ap_outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-000000020971',
  0, 'pending', :'l_approve_key'::uuid, pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset
select is(:'ap_outcome'::text, 'approved', 'a complete run approves the row');

select pg_catalog.jsonb_agg(f.row_json) filter (where f.row_json is not null) as dec_rows
from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  array[:'r3'::uuid], false, false) as f \gset
select is(
  (pg_temp.pro209_row(:'dec_rows'::jsonb, :'r3'::uuid) ->> 'unavailableReason') || ':'
    || (pg_temp.pro209_row(:'dec_rows'::jsonb, :'r3'::uuid) #>> '{decision,action}'),
  'already_decided:approve', 'the approved row reads its terminal decision');

-- A replay must keep working although the run is complete: its key is bound to
-- the first request.
select outcome as replay_outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'l_run_id'::uuid,
  :'r3'::uuid, :'c3'::uuid, :'p3'::uuid, '00000000-0000-4000-8000-000000020971',
  0, 'pending', :'l_approve_key'::uuid, pg_catalog.gen_random_uuid(),
  null::jsonb, array['strong_trajectory'], 2, null, null::jsonb) \gset
select is(:'replay_outcome'::text, 'replayed', 'replaying the approval reads the stored receipt');

-- ---------------------------------------------------------------------------
-- Judged checklist run: one row the judge resolves, one it never reaches.
-- ---------------------------------------------------------------------------

reset role;
set local role provena_migrator;

select outcome, run_id, job_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', '00000000-0000-4000-8000-000000020972',
  0, 100, null, 'scale-run-judged', pg_catalog.gen_random_uuid(),
  50, 3500, null, current_date, '00000000-0000-4000-8000-000000020962'
) \gset j_
select claim_token, page_id from private.claim_sourcing_run_page(:'j_job_id'::uuid, 1) \gset jc_
select outcome from private.mark_sourcing_run_page_dispatched(
  :'j_job_id'::uuid, :'jc_claim_token'::uuid, :'jc_page_id'::uuid) \gset jd_
select outcome from private.persist_sourcing_run_chunk(
  :'j_job_id'::uuid, :'jc_claim_token'::uuid, pg_temp.pro209_judged_rows()) \gset jp_
select outcome from private.settle_sourcing_run_page(
  :'j_job_id'::uuid, :'jc_claim_token'::uuid, :'jc_page_id'::uuid,
  'persisted', 100, 1500, 'cursor-1', 'more_available', 500, null,
  '[{"id":"employer-acme","passedCount":2},{"id":"payments-infra","passedCount":0}]'::jsonb
) \gset js_
select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page(:'j_job_id'::uuid, 2) \gset jstop_
select outcome from private.complete_sourcing_run(
  :'j_job_id'::uuid, :'jstop_claim_token'::uuid, 0, 0, null, :'jstop_stop_reason'::text
) \gset jdone_

select id as j1 from app.sourcing_run_results
where sourcing_run_id = :'j_run_id'::uuid and provider_rank = 1 \gset
select id as j2 from app.sourcing_run_results
where sourcing_run_id = :'j_run_id'::uuid and provider_rank = 2 \gset
select id as j_eval_job_id from app.job_runs
where job_type = 'evaluate-sourcing-run-v1' and subject_id = :'j_run_id'::uuid \gset

select outcome from private.begin_sourcing_run_evaluation(:'j_eval_job_id'::uuid) \gset jb_
select ai_run_id, claim_token, criteria_json
from private.begin_sourcing_judgement_batch(:'j_eval_job_id'::uuid, 0) \gset jbatch_
select criterion.value ->> 'strategyCriterionId' as j_preference_id
from pg_catalog.jsonb_array_elements(:'jbatch_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'preference' \gset
select criterion.value ->> 'strategyCriterionId' as j_requirement_id
from pg_catalog.jsonb_array_elements(:'jbatch_criteria_json'::jsonb) criterion(value)
where criterion.value ->> 'role' = 'requirement' \gset
select outcome from private.settle_sourcing_judgement_batch(
  :'j_eval_job_id'::uuid, 0, :'jbatch_ai_run_id'::uuid, :'jbatch_claim_token'::uuid,
  pg_temp.pro209_settle_row(:'j1', :'j_requirement_id', :'j_preference_id'),
  '{"expectedCount":2,"validCount":1,"missingCount":1,"invalidCount":0,"reasons":{"response_incomplete":1}}'::jsonb,
  'provider_refused', false, 900, 400, 0, 1
) \gset jsettle_
select outcome from private.finalize_sourcing_run_evaluation(:'j_eval_job_id'::uuid) \gset jfin_

select is(
  :'jdone_outcome'::text || ':' || :'jsettle_outcome'::text || ':' || :'jfin_outcome'::text,
  'evaluating:settled:failed',
  'the judged run settles one row and fails closed on the unjudged one');

select is(
  (select pg_catalog.string_agg(c.eligibility || '=' || c.complete::text || '/' || c.evaluation_count::text,
      ',' order by c.eligibility)
   from private.sourcing_run_evaluation_completeness(:'j_run_id'::uuid, null) as c),
  'awaiting_judgement=false/0,eligible=true/1',
  'a judged checklist row is complete and the unjudged row is eligible work that reads incomplete');
select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'j_run_id'::uuid) as c),
  '2:1:1:false', 'coverage counts the awaiting row as eligible and missing');

-- Partial: a judgement criterion row is missing.
create temporary table saved_requirement_criterion as
select criterion.* from app.criterion_evaluations criterion
join app.candidate_evaluations cand on cand.id = criterion.candidate_evaluation_id
where cand.sourcing_run_result_id = :'j1'::uuid
  and criterion.strategy_criterion_id = :'j_requirement_id'::uuid;

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
delete from app.criterion_evaluations criterion
using app.candidate_evaluations cand
where cand.id = criterion.candidate_evaluation_id
  and cand.sourcing_run_result_id = :'j1'::uuid
  and criterion.strategy_criterion_id = :'j_requirement_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), false,
  'a judged evaluation missing a criterion row is partial and reads incomplete');

reset role;
set local role provena_web;
select rows_json as jp_rows, run_json as jp_run
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'j_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000020962', 'all') \gset
select is(
  (pg_temp.pro209_row(:'jp_rows'::jsonb, :'j1'::uuid) ->> 'fullyScored') || ':'
    || (:'jp_run'::jsonb ->> 'missingCount'),
  'false:2', 'the page reads a partial evaluation not fully scored and counts it missing');
reset role;
set local role provena_migrator;

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.criterion_evaluations select * from saved_requirement_criterion;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), true,
  'restoring the criterion row makes the judged evaluation complete again');

-- The not-fully-scored form: no AI run and a judgement state of unavailable.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set ai_run_id = null,
  checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"unavailable"')
where sourcing_run_result_id = :'j1'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), true,
  'a checklist evaluation without an AI run and a judgement state of unavailable is complete');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"none"')
where sourcing_run_result_id = :'j1'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), false,
  'a checklist evaluation without an AI run and a judgement state of none is incomplete');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.candidate_evaluations
set ai_run_id = :'jbatch_ai_run_id'::uuid,
  checklist_evidence_json = pg_catalog.jsonb_set(checklist_evidence_json, '{judgement,state}', '"complete"')
where sourcing_run_result_id = :'j1'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), true,
  'restoring the AI run and its complete judgement makes the evaluation complete again');

-- A manifest job id that is not a uuid is incomplete and never raises.
select input_manifest_json ->> 'jobId' as j_manifest_job_id
from app.ai_runs where id = :'jbatch_ai_run_id'::uuid \gset

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.ai_runs
set input_manifest_json = pg_catalog.jsonb_set(input_manifest_json, '{jobId}', '"not-a-uuid"')
where id = :'jbatch_ai_run_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select lives_ok(
  pg_catalog.format(
    $sql$select * from private.sourcing_run_evaluation_completeness(%L::uuid, null)$sql$,
    :'j_run_id'),
  'a malformed manifest job id does not raise');
select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), false,
  'a manifest job id that is not a uuid reads incomplete');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.ai_runs
set input_manifest_json = pg_catalog.jsonb_set(input_manifest_json, '{jobId}',
  pg_catalog.to_jsonb(pg_catalog.upper(:'j_manifest_job_id'::text)))
where id = :'jbatch_ai_run_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), false,
  'an upper-case manifest job id is not the job''s canonical id and reads incomplete');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.ai_runs
set input_manifest_json = pg_catalog.jsonb_set(input_manifest_json, '{jobId}',
  pg_catalog.to_jsonb(:'j_manifest_job_id'::text))
where id = :'jbatch_ai_run_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), true,
  'restoring the manifest job id makes the evaluation complete again');

-- The judging job belongs to another run, hence to another lineage root.
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.job_runs set subject_id = :'l_run_id'::uuid where id = :'j_eval_job_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  private.sourcing_run_result_evaluation_complete(:'j1'::uuid), false,
  'an AI run judged by a job of another lineage reads incomplete');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.job_runs set subject_id = :'j_run_id'::uuid where id = :'j_eval_job_id'::uuid;
reset role;
set local session_replication_role = origin;
set local role provena_migrator;

select is(
  (select c.eligible_count::text || ':' || c.scored_count::text || ':' || c.missing_count::text
      || ':' || c.inconsistent_evidence::text
   from private.sourcing_run_evaluation_coverage(:'j_run_id'::uuid) as c),
  '2:1:1:false', 'restoring the job leaves the judged run''s coverage as it was');

-- The page, facets and approval agree on the judged run's unjudged row.
reset role;
set local role provena_web;
select rows_json as jf_rows, run_json as jf_run
from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
  '00000000-0000-4000-8000-000000020931', :'j_run_id'::uuid, 1, 25,
  null, 'all', 'all', 'all', '00000000-0000-4000-8000-000000020962', 'all') \gset
select is(
  (pg_temp.pro209_row(:'jf_rows'::jsonb, :'j1'::uuid) ->> 'fullyScored') || ':'
    || (pg_temp.pro209_row(:'jf_rows'::jsonb, :'j1'::uuid) ->> 'evaluationKind') || ':'
    || (pg_temp.pro209_row(:'jf_rows'::jsonb, :'j2'::uuid) ->> 'fullyScored') || ':'
    || (pg_temp.pro209_row(:'jf_rows'::jsonb, :'j2'::uuid) ->> 'scoringState') || ':'
    || (:'jf_run'::jsonb ->> 'eligibleCount') || ':' || (:'jf_run'::jsonb ->> 'scoredCount')
    || ':' || (:'jf_run'::jsonb ->> 'missingCount'),
  'true:checklist:false:pending:2:1:1',
  'the judged run''s page reads the judged row complete, the unjudged row pending and the run figures');
select is(
  (select pagination_json ->> 'totalCount'
   from private.load_sourcing_run_results_filtered_page(
    '00000000-0000-4000-8000-000000020911', '00000000-0000-4000-8000-000000020901',
    '00000000-0000-4000-8000-000000020931', :'j_run_id'::uuid, 1, 25,
    null, '1', 'all', 'all', '00000000-0000-4000-8000-000000020962', 'all')),
  '1', 'the tier filter finds the one judged tier 1 row');

select * from finish();
rollback;
