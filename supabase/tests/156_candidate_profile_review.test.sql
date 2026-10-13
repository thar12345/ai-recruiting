begin;

select plan(62);

select has_function('private','load_sourcing_run_results_for_run_page',array['uuid','uuid','uuid','uuid','integer','integer','integer'],'run-scoped results function exists');

select function_privs_are('private','load_sourcing_run_results_for_run_page',array['uuid','uuid','uuid','uuid','integer','integer','integer'],'provena_web',array['EXECUTE'],'web can execute scoped results read');
select function_privs_are('private','approve_reviewed_candidate',array['uuid','uuid','uuid','uuid','uuid','uuid','uuid','uuid','bigint','text','uuid','uuid','jsonb','text[]','integer','text','jsonb'],'provena_web',array['EXECUTE'],'only web receives the approval command');

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select results_eq($$select outcome from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004',array['00000000-0000-4000-8000-000000000005'::uuid],false)$$, $$values ('actor_forbidden'::text)$$, 'the review facets read fails closed for an inactive actor');

reset role;

-- Persist a full run through the production ingestion doors so the protected
-- readers are exercised against the same relational shape the worker writes.
insert into auth.users (id) values ('00000000-0000-4000-8000-000000015601');
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values ('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','review-fixture@example.com','Review Fixture');
insert into app.companies (id,name,slug,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000015621','Review Fixture Co','review-fixture-co','America/Toronto','00000000-0000-4000-8000-000000015611');
insert into app.roles (id,company_id,title,status,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015621','Review Fixture Role','active','America/Toronto','00000000-0000-4000-8000-000000015611');
insert into app.role_brains (id,role_id)
values ('00000000-0000-4000-8000-000000015641','00000000-0000-4000-8000-000000015631');
insert into app.role_brain_versions (id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-8000-000000015651','00000000-0000-4000-8000-000000015641',1,'human_edit',1,'review-fixture-checksum','{}','00000000-0000-4000-8000-000000015611');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015651',latest_approved_version_id='00000000-0000-4000-8000-000000015651'
where id='00000000-0000-4000-8000-000000015641';
insert into app.strategies (id,role_id,current_version_id,latest_approved_version_id)
values ('00000000-0000-4000-8000-000000015661','00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015671','00000000-0000-4000-8000-000000015671');
insert into app.strategy_versions (id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id)
values ('00000000-0000-4000-8000-000000015671','00000000-0000-4000-8000-000000015661',2,'human_edit','00000000-0000-4000-8000-000000015651',
  '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
  'Current title includes Engineer','No ranking criteria','Review fixture','00000000-0000-4000-8000-000000015611');

select created.job_id,created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015671',
  null,300,null,'review-run-1',pg_catalog.gen_random_uuid()) created \gset review_
select claim_token from private.claim_sourcing_run(:'review_job_id'::uuid) \gset review_claim_

select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'review_job_id'::uuid,:'review_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','review-person-'||n,'linkedinUrl','https://www.linkedin.com/in/review-'||n,
    'firstName','Candidate','lastName',n::text,'fullName','Candidate '||n,'headline','Engineer',
    'currentTitle','Engineer','currentCompanyName','Fixture Co','photoUrl',null,
    'profileJson',case when n=1 then pg_catalog.jsonb_build_object(
      'schemaVersion',3,'fullName','Candidate 1','headline','Engineer','currentTitle','Engineer',
      'currentCompanyName','Fixture Co','location','Toronto','linkedinUrl','https://www.linkedin.com/in/review-1',
      'photoUrl',null,'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,
      'schools',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'name','Example University','startDate',pg_catalog.jsonb_build_object('precision','year','value','2014'),
        'endDate',pg_catalog.jsonb_build_object('precision','year','value','2018'),
        'degree','Bachelor of Science','degreeTruncated',false,
        'description','Robotics lab','descriptionTruncated',false,
        'location','Toronto, Canada','locationTruncated',false)),
      'collectionEvidence',pg_catalog.jsonb_build_object(
        'currentEmployment',pg_catalog.jsonb_build_object('receivedCount',0,'omittedByLimitCount',0,'invalidWithinLimitCount',0),
        'pastEmployment',pg_catalog.jsonb_build_object('receivedCount',0,'omittedByLimitCount',0,'invalidWithinLimitCount',0),
        'schools',pg_catalog.jsonb_build_object('receivedCount',1,'omittedByLimitCount',0,'invalidWithinLimitCount',0)))
    else pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Candidate '||n,'location','Toronto',
      'linkedinUrl','https://www.linkedin.com/in/review-'||n,'photoUrl',null,'currentEmployment','[]'::jsonb,
      'pastEmployment','[]'::jsonb,'schools','[]'::jsonb) end,
    'contentChecksum',pg_catalog.md5('review-profile-'||n),
    'matchRank',n,'matchScore',100-n,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,'judgementPending',0,
      'facts',pg_catalog.jsonb_build_object('tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))
  ) order by n) from pg_catalog.generate_series(1,55) n)
) \gset review_persist_
select outcome from private.complete_sourcing_run(
  :'review_job_id'::uuid,:'review_claim_claim_token'::uuid,55,55,null
) \gset review_complete_
select id from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=1 \gset rank1_
select id from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=2 \gset rank2_
select id from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=3 \gset rank3_
select id from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=55 \gset rank55_

select is(:'review_persist_persisted_count'::integer,55,'the production ingestion door persists all 55 ranked rows');
select is(:'review_complete_outcome'::text,'completed','the fixture run reaches completed');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'review_run_id'::uuid)),
  '55:55:0','every eligible result has one complete run-pinned evaluation');
select is((select pg_catalog.count(*)::integer from app.candidate_evaluations ce
  join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
  where rr.sourcing_run_id=:'review_run_id'::uuid and ce.evaluation_kind='deterministic'
    and ce.ai_run_id is null and ce.score=rr.match_score),55,
  'the no-judgement fixture records honest deterministic scores without AI lineage');
select is(
  (select pg_catalog.count(*)::integer from app.person_profile_snapshots
   where external_profile_id='review-person-1' and profile_schema_version=3
     and profile_json#>>'{schools,0,description}'='Robotics lab'),
  1,'v3 persistence stores exactly one snapshot with its source detail');

set local role provena_web;
select is((select (run_json->>'undecidedCount')||':'||(run_json->>'approvedCount')||':'||(run_json->>'rejectedCount')||':'||(run_json->>'unavailableCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '55:0:0:0', 'the facets read counts the whole run before any decision');
select is(
  (select pg_catalog.array_agg((row_json->>'matchRank')::integer order by (row_json->>'matchRank')::integer)::text
   from private.load_sourcing_run_results_for_run_page('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,50,null,50)),
  '{51,52,53,54,55}','the run-scoped reader reaches stable ranks beyond the first fifty');
select is((select (row_json->>'resultId')||':'||(row_json->>'strategyVersionId')||':'||(row_json->>'reviewable') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[:'rank1_id'::uuid],false) where row_json is not null), :'rank1_id'::text||':00000000-0000-4000-8000-000000015671:true', 'the facets row pins the exact run result and strategy version');
select is((select (row_json->>'profileSchemaVersion')||':'||(row_json#>>'{profile,schools,0,degree}') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[:'rank1_id'::uuid],true) where row_json is not null), '3:Bachelor of Science', 'the facets read returns the result-pinned v3 education evidence when profiles are asked for');
select row_json->>'candidacyId' candidacy_id,row_json->>'profileSnapshotId' profile_snapshot_id,row_json->>'strategyVersionId' strategy_version_id
from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[:'rank1_id'::uuid],false) where row_json is not null \gset approve_
select outcome,receipt_json from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,:'rank1_id'::uuid,
  :'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,0,'pending',
  '00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015702',null::jsonb,array['strong_trajectory'],2,null,null::jsonb) \gset approval_
select is(:'approval_outcome'::text,'approved','an active Member approves the exact viewed candidate');
reset role;
select is((select current_pipeline_state::text||':'||lock_version from app.candidacies where id=:'approve_candidacy_id'::uuid),'cpl_approved:1','approval performs the protected surfaced to Ready transition');
select is((select review_disposition||':'||(reviewed_at is not null)::text from app.sourcing_run_results where id=:'rank1_id'::uuid),'approved:true','approval stores the result disposition and review time');
set local role provena_web;
select is((select count(*)::text from private.load_ready_pool('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631') where row_json->>'candidacyId'=:'approve_candidacy_id'::text),'1','the existing protected Ready reader sees the approved candidacy');
reset role;
select is((select count(*)::text from app.review_actions where id=(:'approval_receipt_json'::jsonb->>'reviewActionId')::uuid),'1','the receipt identifies the single immutable review action');
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,:'rank1_id'::uuid,
  :'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,0,'pending',
  '00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015703',null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'replayed','an exact lost-response retry returns its saved receipt after state changed');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,:'rank1_id'::uuid,
  :'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,1,'pending',
  '00000000-0000-4000-8000-000000015701','00000000-0000-4000-8000-000000015704',null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'idempotency_conflict','a changed payload cannot reuse the completed key');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,'00000000-0000-4000-8000-000000015799',
  :'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,0,'pending',
  '00000000-0000-4000-8000-000000015705','00000000-0000-4000-8000-000000015706',null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'evidence_conflict','an unknown result is a typed evidence refusal');
reset role;
select is((select count(*)::text from app.idempotency_records where idempotency_key='00000000-0000-4000-8000-000000015705'),'0','an evidence refusal leaves no idempotency residue');

-- Exercise admission with a still-pending candidate. Every rejected request is
-- made through the web role; owner reads below only inspect its exact footprint.
set local role provena_migrator;
select candidacy_id,profile_snapshot_id from app.sourcing_run_results
where id=:'rank3_id'::uuid \gset pending_
reset role;
select count(*) safety_count from app.contact_safety_subjects \gset before_refusals_
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015799','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'actor_forbidden','approval refuses a mismatched auth identity');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015799',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'not_found','approval refuses a foreign Role');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015799',
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'not_found','approval refuses a foreign run');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  '00000000-0000-4000-8000-000000015799',:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'evidence_conflict','approval refuses a foreign result');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,'00000000-0000-4000-8000-000000015799',:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'evidence_conflict','approval refuses a foreign candidacy');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,'00000000-0000-4000-8000-000000015799',:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'evidence_conflict','approval refuses a foreign profile');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,'00000000-0000-4000-8000-000000015799',
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'evidence_conflict','approval refuses a foreign strategy');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  1,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'state_conflict','a stale candidacy lock refuses approval');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'approved','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'invalid_request','the command cannot approve a nonpending expected disposition');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  null,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'invalid_request','a missing expected lock fails closed');
set local role provena_migrator;
update app.members set status='revoked',revoked_at=now() where id='00000000-0000-4000-8000-000000015611';
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'actor_forbidden','new approval refuses a revoked Member');
set local role provena_migrator;
update app.members set status='active',revoked_at=null where id='00000000-0000-4000-8000-000000015611';
set local role provena_web;
set local role provena_migrator;
update app.companies set status='archived',archived_at=now() where id='00000000-0000-4000-8000-000000015621';
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'not_found','new approval refuses an archived Company');
set local role provena_migrator;
update app.companies set status='active',archived_at=null where id='00000000-0000-4000-8000-000000015621';
set local role provena_web;
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id='00000000-0000-4000-8000-000000015631';
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'role_inactive','new approval refuses an archived Role');
set local role provena_migrator;
update app.roles set status='active',archived_at=null where id='00000000-0000-4000-8000-000000015631';
set local role provena_web;
set local role provena_migrator;
update app.role_brains set latest_approved_version_id=null where id='00000000-0000-4000-8000-000000015641';
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'role_brain_not_approved','new approval refuses an unapproved current Brain');
set local role provena_migrator;
update app.role_brains set latest_approved_version_id=current_version_id where id='00000000-0000-4000-8000-000000015641';
set local role provena_web;
set local role provena_migrator;
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
select '00000000-0000-4000-8000-000000015711','00000000-0000-4000-8000-000000015621',person_id,'client_dnc','cpl_manual',true,'member','00000000-0000-4000-8000-000000015611'
from app.candidacies where id=:'pending_candidacy_id'::uuid;
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'suppressed','fresh suppression refuses a pending approval');
set local role provena_migrator;
delete from app.company_suppressions where id='00000000-0000-4000-8000-000000015711';
reset role;
select is((select count(*)::integer from app.idempotency_records where idempotency_key='00000000-0000-4000-8000-000000015710'),0,'all controlled refusals leave no replay claim');
select is((select count(*) from app.contact_safety_subjects),:'before_refusals_safety_count'::bigint,'controlled refusals leave no new safety-subject rows');
select is((select review_disposition||':'||c.current_pipeline_state::text||':'||c.lock_version from app.sourcing_run_results r join app.candidacies c on c.id=r.candidacy_id where r.id=:'rank3_id'::uuid),'pending:surfaced:0','refusals leave both projections unchanged');
select is((select count(*)::integer from app.review_actions r join app.candidate_state_events e on e.source_type='review_action' and e.source_id=r.id join app.audit_events a on a.id=(:'approval_receipt_json'::jsonb->>'auditEventId')::uuid where r.id=(:'approval_receipt_json'::jsonb->>'reviewActionId')::uuid and e.id=(:'approval_receipt_json'::jsonb->>'stateEventId')::uuid and e.candidacy_id=r.candidacy_id and r.actor_member_id=e.actor_member_id and a.member_id=r.actor_member_id and e.from_state='surfaced' and e.to_state='cpl_approved' and r.occurred_at=e.occurred_at and a.occurred_at=r.occurred_at and e.metadata_json->>'profileSnapshotId'=:'approve_profile_snapshot_id' and a.after_json->>'strategyVersionId'=:'approve_strategy_version_id'),1,'the receipt binds the same actor, time, state event, audit and viewed evidence');
select is((select expires_at='infinity'::timestamptz from app.idempotency_records where idempotency_key='00000000-0000-4000-8000-000000015701'),true,'completed decision receipts do not expire into permission to approve again');
set local role provena_migrator;
create function private.__fail_candidate_review_audit_for_test()
returns trigger language plpgsql set search_path='' as $function$
begin
  if new.action='candidate_review.approved' then
    raise exception using errcode='P0001',message='forced candidate review audit failure';
  end if;
  return new;
end
$function$;
create trigger __fail_candidate_review_audit_for_test before insert on app.audit_events
for each row execute function private.__fail_candidate_review_audit_for_test();
set local role provena_web;
select throws_ok(format('select outcome from private.approve_reviewed_candidate(%L::uuid,%L::uuid,%L::uuid,%L::uuid,%L::uuid,%L::uuid,%L::uuid,%L::uuid,%L::bigint,%L::text,%L::uuid,%L::uuid,null::jsonb,array[''strong_trajectory''],2,null,null::jsonb)',
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank3_id'::uuid,:'pending_candidacy_id'::uuid,:'pending_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015710',pg_catalog.gen_random_uuid()),
  'P0001','forced candidate review audit failure','a late audit failure aborts the whole approval');
set local role provena_migrator;
drop trigger __fail_candidate_review_audit_for_test on app.audit_events;
drop function private.__fail_candidate_review_audit_for_test();
reset role;
select is((select count(*)::integer from app.review_actions where sourcing_run_result_id=:'rank3_id'::uuid),0,'late failure rolls back the inserted review');
select is((select count(*)::integer from app.candidate_state_events where candidacy_id=:'pending_candidacy_id'::uuid and to_state='cpl_approved'),0,'late failure rolls back the state event');
select is((select review_disposition||':'||c.current_pipeline_state::text||':'||c.lock_version from app.sourcing_run_results r join app.candidacies c on c.id=r.candidacy_id where r.id=:'rank3_id'::uuid),'pending:surfaced:0','late failure rolls back both projections and the lock');
select is((select count(*)::integer from app.idempotency_records where idempotency_key='00000000-0000-4000-8000-000000015710'),0,'late failure leaves no successful or processing receipt');
select is((select count(*) from app.contact_safety_subjects),:'before_refusals_safety_count'::bigint,'late failure rolls back safety-subject insertion');
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank1_id'::uuid,:'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015712',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'state_conflict','a different key cannot approve a decided candidate again');
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id='00000000-0000-4000-8000-000000015631';
update app.role_brains set latest_approved_version_id=null where id='00000000-0000-4000-8000-000000015641';
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
select '00000000-0000-4000-8000-000000015713','00000000-0000-4000-8000-000000015621',person_id,'client_dnc','cpl_manual',true,'member','00000000-0000-4000-8000-000000015611'
from app.candidacies where id=:'approve_candidacy_id'::uuid;
set local role provena_web;
select is((select receipt_json from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank1_id'::uuid,:'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015701',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),:'approval_receipt_json'::jsonb,'an exact retry preserves the original receipt after archival, Brain withdrawal and suppression');
set local role provena_migrator;
update app.members set status='revoked',revoked_at=now() where id='00000000-0000-4000-8000-000000015611';
set local role provena_web;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
  :'rank1_id'::uuid,:'approve_candidacy_id'::uuid,:'approve_profile_snapshot_id'::uuid,:'approve_strategy_version_id'::uuid,
  0,'pending','00000000-0000-4000-8000-000000015701',pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),'actor_forbidden','lost read authorization prevents even an exact receipt replay');
set local role provena_migrator;
update app.members set status='active',revoked_at=null where id='00000000-0000-4000-8000-000000015611';
update app.roles set status='active',archived_at=null where id='00000000-0000-4000-8000-000000015631';
update app.role_brains set latest_approved_version_id=current_version_id where id='00000000-0000-4000-8000-000000015641';
delete from app.company_suppressions where id='00000000-0000-4000-8000-000000015713';
reset role;

set local role provena_web;
select is((select outcome from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015699',array[:'rank1_id'::uuid],false)), 'run_not_found', 'the facets read refuses a foreign run');
reset role;

set local role provena_migrator;
update app.candidacies set current_pipeline_state='cpl_approved'
where id=(select candidacy_id from app.sourcing_run_results where id=:'rank2_id'::uuid);
set local role provena_web;
select is((select (row_json->>'reviewable')||':'||(row_json->>'unavailableReason') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[:'rank2_id'::uuid],false) where row_json is not null), 'false:candidate_changed', 'a row whose Candidacy has moved on offers no decision');
reset role;

set local role provena_migrator;
select created.job_id,created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015671',
  null,300,null,'review-run-2',pg_catalog.gen_random_uuid()) created \gset empty_
select claim_token from private.claim_sourcing_run(:'empty_job_id'::uuid) \gset empty_claim_
select outcome from private.complete_sourcing_run(:'empty_job_id'::uuid,:'empty_claim_claim_token'::uuid,0,0,null) \gset empty_complete_
select created.job_id,created.run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601',
  '00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015671',
  null,300,null,'review-run-3',pg_catalog.gen_random_uuid()) created \gset unfinished_
set local role provena_web;
select is((select pg_catalog.count(*)::text||':'||pg_catalog.max(run_json->>'undecidedCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'empty_run_id'::uuid,array[]::uuid[],false)), '1:0', 'a completed empty run reads as one run facet with nothing undecided');
select is((select pg_catalog.count(*)::text||':'||pg_catalog.max(run_json->>'undecidedCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'unfinished_run_id'::uuid,array[:'rank1_id'::uuid],false)), '1:0', 'an unfinished run returns its run facet and binds no candidate');
reset role;

set local role provena_migrator;
-- Model a legacy/inconsistent eligible row without a candidacy. The current
-- writer constraint prevents creating one, but this proves the read fails
-- closed if historical data predates that invariant.
alter table app.sourcing_run_results drop constraint sourcing_run_results_candidacy_check;
-- A completed eligible result now owns an evaluation with a composite FK to
-- its candidacy. These two rows are new to this synthetic Role, have no
-- judgement criterion evaluations or Candidacy evaluation projection, and
-- have no Review action yet. Remove their local evidence before changing
-- either result key. Lift only the immutable-evaluation trigger within this
-- rolled-back fixture transaction; keep every production FK in force.
select is((select pg_catalog.count(*)::integer from app.criterion_evaluations criterion
  join app.candidate_evaluations evaluation
    on evaluation.id=criterion.candidate_evaluation_id
  join app.sourcing_run_results result on result.id=evaluation.sourcing_run_result_id
  where result.sourcing_run_id=:'review_run_id'::uuid and result.match_rank in (4,5)),
  0,'the synthetic no-judgement rows have no dependent criterion history');
select is((select pg_catalog.count(*)::integer from app.candidacies candidacy
  join app.candidate_evaluations evaluation on evaluation.id=candidacy.latest_evaluation_id
  join app.sourcing_run_results result on result.id=evaluation.sourcing_run_result_id
  where result.sourcing_run_id=:'review_run_id'::uuid and result.match_rank in (4,5)),
  0,'the synthetic rows have no Candidacy evaluation projection');
alter table app.candidate_evaluations disable trigger candidate_evaluations_immutable;
delete from app.candidate_evaluations
where sourcing_run_result_id in (select id from app.sourcing_run_results
  where sourcing_run_id=:'review_run_id'::uuid and match_rank in (4,5));
alter table app.candidate_evaluations enable trigger candidate_evaluations_immutable;
select is((select guard.tgenabled::text from pg_catalog.pg_trigger guard
  where guard.tgrelid='app.candidate_evaluations'::regclass
    and guard.tgname='candidate_evaluations_immutable'),
  'O','the immutable product-history guard is enabled again immediately');
update app.sourcing_run_results
set eligibility='duplicate',candidacy_id=null,review_disposition='not_reviewable'
where sourcing_run_id=:'review_run_id'::uuid and match_rank=4;
update app.sourcing_run_results set candidacy_id=null
where sourcing_run_id=:'review_run_id'::uuid and match_rank=5;
set local role provena_web;
select is((select (row_json->>'reviewable')||':'||(row_json->>'unavailableReason') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[:'rank3_id'::uuid],false) where row_json is not null), 'false:candidate_changed', 'a completed run with corrupt eligible evidence offers no decision');
set local role provena_migrator;
-- Keep the older queue-filter scenario: an unlinked duplicate is unavailable
-- but is not an eligible profile that could make a completed run scoreless.
update app.sourcing_run_results
set eligibility='duplicate',review_disposition='not_reviewable'
where sourcing_run_id=:'review_run_id'::uuid and match_rank=5;
insert into app.company_suppressions (
  id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id
)
select '00000000-0000-4000-8000-000000015691','00000000-0000-4000-8000-000000015621',
  person_id,'client_dnc','cpl_manual',true,'member','00000000-0000-4000-8000-000000015611'
from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=6;
set local role provena_web;
select is((select (run_json->>'undecidedCount')||':'||(run_json->>'unavailableCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '50:4', 'current-state, decided, duplicate, unlinked and suppressed candidates are excluded and counted unavailable');
reset role;

set local role provena_migrator;
update app.candidacies set current_pipeline_state='cpl_approved'
where role_id='00000000-0000-4000-8000-000000015631';
set local role provena_web;
select is((select (run_json->>'undecidedCount')||':'||(run_json->>'unavailableCount') from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,array[]::uuid[],false) where run_json is not null), '0:54', 'an all-unreviewable run with one decision has nothing undecided');
select is((select pg_catalog.count(*)::integer from private.load_sourcing_run_review_facets('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'empty_run_id'::uuid,array[:'rank1_id'::uuid],false)), 1, 'a candidate from another run is omitted rather than bound');
reset role;

select * from finish();
rollback;
