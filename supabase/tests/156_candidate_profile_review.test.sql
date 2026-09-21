begin;

select plan(23);

select has_function('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid'],'candidate review queue function exists');
select has_function('private','load_candidate_review_detail',array['uuid','uuid','uuid','uuid','uuid'],'candidate review detail function exists');
select has_function('private','load_sourcing_run_results_for_run_page',array['uuid','uuid','uuid','uuid','integer','integer','integer'],'run-scoped results function exists');

select function_privs_are('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid'],'provena_web',array['EXECUTE'],'web can execute queue read');
select function_privs_are('private','load_candidate_review_detail',array['uuid','uuid','uuid','uuid','uuid'],'provena_web',array['EXECUTE'],'web can execute detail read');
select function_privs_are('private','load_sourcing_run_results_for_run_page',array['uuid','uuid','uuid','uuid','integer','integer','integer'],'provena_web',array['EXECUTE'],'web can execute scoped results read');
select function_privs_are('private','load_candidate_review_queue',array['uuid','uuid','uuid','uuid','uuid'],'authenticated',array[]::text[],'browser role cannot execute queue read');
select function_privs_are('private','load_candidate_review_detail',array['uuid','uuid','uuid','uuid','uuid'],'provena_worker',array[]::text[],'worker cannot execute detail read');

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select results_eq(
  $$select outcome from private.load_candidate_review_queue('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004',null)$$,
  $$values ('actor_forbidden'::text)$$,
  'queue fails closed for an inactive actor'
);
select results_eq(
  $$select outcome from private.load_candidate_review_detail('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005')$$,
  $$values ('actor_forbidden'::text)$$,
  'detail fails closed for an inactive actor'
);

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
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'fullName','Candidate '||n,'location','Toronto',
      'linkedinUrl','https://www.linkedin.com/in/review-'||n,'photoUrl',null,'currentEmployment','[]'::jsonb,
      'pastEmployment','[]'::jsonb,'schools','[]'::jsonb),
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

set local role provena_web;
select is(
  (select outcome||':'||(queue_json->>'storedCount')||':'||(queue_json->>'pendingCount')||':'||(queue_json->>'selectedPosition')
   from private.load_candidate_review_queue('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,null)),
  'loaded:55:55:1','the queue counts and selects across the whole run');
select is(
  (select pg_catalog.array_agg((row_json->>'matchRank')::integer order by (row_json->>'matchRank')::integer)::text
   from private.load_sourcing_run_results_for_run_page('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,50,null,50)),
  '{51,52,53,54,55}','the run-scoped reader reaches stable ranks beyond the first fifty');
select is(
  (select queue_json->>'nextResultId' from private.load_candidate_review_queue(
    '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
    :'rank55_id'::uuid)),
  null,'the final reviewable candidate does not wrap to the first');
select is(
  (select outcome||':'||(detail_json->>'resultId')||':'||(detail_json->>'strategyVersionNumber')
   from private.load_candidate_review_detail('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,:'rank1_id'::uuid)),
  'loaded:'||:'rank1_id'::text||':2','detail pins the exact run result, profile and strategy version');
select is(
  (select outcome from private.load_candidate_review_detail('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631','00000000-0000-4000-8000-000000015699',:'rank1_id'::uuid)),
  'not_found','detail refuses a result paired with a foreign run');
reset role;

set local role provena_migrator;
update app.candidacies set current_pipeline_state='cpl_approved'
where id=(select candidacy_id from app.sourcing_run_results where id=:'rank2_id'::uuid);
set local role provena_web;
select is(
  (select outcome||':'||coalesce(queue_json->>'selectedPosition','')||':'||
    ((queue_json->>'nextResultId')=:'rank3_id'::text)::text
   from private.load_candidate_review_queue('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,
    :'rank2_id'::uuid)),
  'selected_not_reviewable::true','an unavailable selected row has no synthetic position and recovers forward');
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
select is((select outcome||':'||coalesce(queue_json->>'selectedPosition','') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'empty_run_id'::uuid,null)),
  'empty_run:','a completed empty run returns an explicit empty state with no position');
select is((select outcome||':'||(queue_json->>'runStatus')||':'||coalesce(queue_json->>'selectedResultId','') from private.load_candidate_review_queue(
  '00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'unfinished_run_id'::uuid,
  :'rank1_id'::uuid)),
  'run_not_finished:queued:','an unfinished run returns its own typed envelope without binding a candidate');
reset role;

set local role provena_migrator;
-- Model a legacy/inconsistent eligible row without a candidacy. The current
-- writer constraint prevents creating one, but this proves the read fails
-- closed if historical data predates that invariant.
alter table app.sourcing_run_results drop constraint sourcing_run_results_candidacy_check;
update app.sourcing_run_results
set eligibility='duplicate',candidacy_id=null,review_disposition='not_reviewable'
where sourcing_run_id=:'review_run_id'::uuid and match_rank=4;
update app.sourcing_run_results set candidacy_id=null
where sourcing_run_id=:'review_run_id'::uuid and match_rank=5;
insert into app.company_suppressions (
  id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id
)
select '00000000-0000-4000-8000-000000015691','00000000-0000-4000-8000-000000015621',
  person_id,'client_dnc','cpl_manual',true,'member','00000000-0000-4000-8000-000000015611'
from app.sourcing_run_results where sourcing_run_id=:'review_run_id'::uuid and match_rank=6;
set local role provena_web;
select is(
  (select (queue_json->>'pendingCount')||':'||(queue_json->>'unavailableCount')
   from private.load_candidate_review_queue('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,null)),
  '51:4','current-state, duplicate, unlinked and suppressed candidates are excluded and counted unavailable');
reset role;

set local role provena_migrator;
update app.candidacies set current_pipeline_state='cpl_approved'
where role_id='00000000-0000-4000-8000-000000015631';
set local role provena_web;
select is(
  (select outcome||':'||(queue_json->>'pendingCount')||':'||(queue_json->>'unavailableCount')||':'||coalesce(queue_json->>'selectedPosition','')
   from private.load_candidate_review_queue('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'review_run_id'::uuid,null)),
  'no_reviewable_candidates:0:55:','an all-unreviewable run is distinct from an already-decided queue');
select is(
  (select outcome from private.load_candidate_review_queue('00000000-0000-4000-8000-000000015611','00000000-0000-4000-8000-000000015601','00000000-0000-4000-8000-000000015631',:'empty_run_id'::uuid,:'rank1_id'::uuid)),
  'result_not_found','a candidate from another run is refused');
reset role;

select * from finish();
rollback;
