-- PRO-296: partial profile judgement, bounded retry, same-run repair, and
-- complete-evidence review admission. All provider data below is synthetic.
begin;

select plan(88);

select ok(exists (select 1 from app.schema_revisions
  where revision='20260923073824'
    and minimum_runtime_revision='20260923073824'),
  'complete-scoring revision raises the runtime floor');
select is(pg_catalog.has_function_privilege('provena_worker',
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)',
    'EXECUTE'),true,'only the worker can atomically settle a batch');
select is(pg_catalog.has_function_privilege('provena_web',
    'private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)',
    'EXECUTE'),false,'web cannot settle a batch');
select is(pg_catalog.has_function_privilege('provena_web',
    'private.request_sourcing_run_rescore(uuid,uuid,uuid,uuid,uuid,uuid,uuid)',
    'EXECUTE'),true,'web can request protected same-run repair');
select is(pg_catalog.has_function_privilege('provena_worker',
    'private.request_sourcing_run_rescore(uuid,uuid,uuid,uuid,uuid,uuid,uuid)',
    'EXECUTE'),false,'worker cannot impersonate a Member repair');
select is(pg_catalog.has_function_privilege('provena_web',
    'private.approve_reviewed_candidate_unchecked(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,uuid,uuid,jsonb,text[],integer,text,jsonb)',
    'EXECUTE'),false,'web cannot call the historical approval fixture door');
select ok(pg_catalog.to_regprocedure(
    'private.complete_sourcing_judgement_batch(uuid,uuid,jsonb,integer,integer,bigint)') is null
    and pg_catalog.to_regprocedure(
      'private.fail_sourcing_judgement_batch(uuid,uuid,text)') is null,
  'the two former untokened settlement doors are absent');
select is(pg_catalog.has_table_privilege('provena_worker',
    'app.sourcing_judgement_batches','INSERT'),false,
  'worker cannot insert directly into the protected batch ledger');
select is(pg_catalog.has_table_privilege('provena_web',
    'app.sourcing_judgement_batches','UPDATE'),false,
  'web cannot update the protected batch ledger');
select is(pg_catalog.has_table_privilege('provena_backup',
    'app.sourcing_judgement_batches','SELECT'),true,
  'backup role can read the durable batch ledger');

insert into auth.users(id) values ('00000000-0000-4000-8000-000000015901');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values ('00000000-0000-4000-8000-000000015911',
  '00000000-0000-4000-8000-000000015901',
  'scoring-159@example.com','Scoring 159');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values ('00000000-0000-4000-8000-000000015921',
  'Scoring 159 Co','scoring-159-co','America/Toronto',
  '00000000-0000-4000-8000-000000015911');
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000015931','00000000-0000-4000-8000-000000015921','Judged 159','active','America/Toronto','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015932','00000000-0000-4000-8000-000000015921','Unjudged 159','active','America/Toronto','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015933','00000000-0000-4000-8000-000000015921','Cohorts 159','active','America/Toronto','00000000-0000-4000-8000-000000015911');
insert into app.role_brains(id,role_id) values
  ('00000000-0000-4000-8000-000000015941','00000000-0000-4000-8000-000000015931'),
  ('00000000-0000-4000-8000-000000015942','00000000-0000-4000-8000-000000015932'),
  ('00000000-0000-4000-8000-000000015943','00000000-0000-4000-8000-000000015933');
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
    schema_version,content_checksum,section_coverage_json,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000015951','00000000-0000-4000-8000-000000015941',1,'human_edit',1,'scoring-159-1','{}','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015952','00000000-0000-4000-8000-000000015942',1,'human_edit',1,'scoring-159-2','{}','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015953','00000000-0000-4000-8000-000000015943',1,'human_edit',1,'scoring-159-3','{}','00000000-0000-4000-8000-000000015911');
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015951',
  latest_approved_version_id='00000000-0000-4000-8000-000000015951'
where id='00000000-0000-4000-8000-000000015941';
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015952',
  latest_approved_version_id='00000000-0000-4000-8000-000000015952'
where id='00000000-0000-4000-8000-000000015942';
update app.role_brains set current_version_id='00000000-0000-4000-8000-000000015953',
  latest_approved_version_id='00000000-0000-4000-8000-000000015953'
where id='00000000-0000-4000-8000-000000015943';
insert into app.strategies(id,role_id,current_version_id,latest_approved_version_id)
values
  ('00000000-0000-4000-8000-000000015961','00000000-0000-4000-8000-000000015931','00000000-0000-4000-8000-000000015971','00000000-0000-4000-8000-000000015971'),
  ('00000000-0000-4000-8000-000000015962','00000000-0000-4000-8000-000000015932','00000000-0000-4000-8000-000000015972','00000000-0000-4000-8000-000000015972'),
  ('00000000-0000-4000-8000-000000015963','00000000-0000-4000-8000-000000015933','00000000-0000-4000-8000-000000015973','00000000-0000-4000-8000-000000015973');
insert into app.strategy_versions(id,strategy_id,version_number,source,
    role_brain_version_id,filters_json,filters_display_text,
    criteria_display_text,change_reason,created_by_member_id)
values
  ('00000000-0000-4000-8000-000000015971','00000000-0000-4000-8000-000000015961',1,'human_edit','00000000-0000-4000-8000-000000015951',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Built payments systems","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}',
    'Engineer','Built payments systems','PRO-296 synthetic judgement','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015972','00000000-0000-4000-8000-000000015962',1,'human_edit','00000000-0000-4000-8000-000000015952',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'Engineer','No ranking criteria','PRO-296 synthetic no-judgement','00000000-0000-4000-8000-000000015911'),
  ('00000000-0000-4000-8000-000000015973','00000000-0000-4000-8000-000000015963',1,'human_edit','00000000-0000-4000-8000-000000015953',
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[{"kind":"judgement","signal":null,"text":"Built payments systems","values":null,"companyIds":null,"min":null,"max":null,"weight":"high"}],"sort":"stable"}',
    'Engineer','Built payments systems','PRO-296 synthetic cohort boundary','00000000-0000-4000-8000-000000015911');

-- One pinned run with two independently valid profile snapshots.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931','00000000-0000-4000-8000-000000015971',
  null,300,null,'scoring-159-judged',pg_catalog.gen_random_uuid()) \gset judged_
select claim_token from private.claim_sourcing_run(:'judged_job_id'::uuid) \gset search_
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'judged_job_id'::uuid,:'search_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','scoring-159-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Scoring Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb),
    'contentChecksum',pg_catalog.lpad(n::text,64,'a'),
    'matchRank',n,'matchScore',null,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',1,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,2) n)) \gset persisted_
select is(:'persisted_outcome'::text||':'||:'persisted_persisted_count'::text,
  'persisted:2','both profile-bearing results persist');
select outcome from private.complete_sourcing_run(
  :'judged_job_id'::uuid,:'search_claim_token'::uuid,2,0,null) \gset search_done_
select is(:'search_done_outcome'::text,'evaluating','judgement waits for evidence');
select id as job_id from app.job_runs where job_type='evaluate-sourcing-run-v1'
  and subject_id=:'judged_run_id'::uuid \gset eval_
select outcome,batch_count from private.begin_sourcing_run_evaluation(:'eval_job_id'::uuid) \gset begin_
select is(:'begin_outcome'::text||':'||:'begin_batch_count'::text,
  'claimed:1','two eligible results form one durable batch');
select id as result_id,candidacy_id,profile_snapshot_id,strategy_version_id
from app.sourcing_run_results where sourcing_run_id=:'judged_run_id'::uuid
  and provider_rank=1 \gset first_
select id as result_id from app.sourcing_run_results
where sourcing_run_id=:'judged_run_id'::uuid and provider_rank=2 \gset second_
select id as criterion_id from app.strategy_criteria
where strategy_version_id='00000000-0000-4000-8000-000000015971'
  and criterion_key='judgement|Built payments systems' \gset criterion_
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'eval_job_id'::uuid,0) \gset attempt1_
select is(:'attempt1_outcome'::text||':'||:'attempt1_attempt_number'::text||':'||
  pg_catalog.jsonb_array_length(:'attempt1_rows_json'::jsonb)::text,
  'claimed:1:2','first claim consumes one attempt and sees both profiles');
select is((select outcome from private.begin_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0)),'busy','a live claim cannot issue another paid attempt');
select is((select outcome from private.finalize_sourcing_run_evaluation(
  :'eval_job_id'::uuid)),'busy','finalizer waits for a live claim');
-- A stale heartbeat cannot let repair steal a still-live batch claim.
update app.job_runs set heartbeat_at=pg_catalog.clock_timestamp()-interval '10 minutes'
where id=:'eval_job_id'::uuid;
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'eval_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'run_active','live claim blocks repair despite a stale job heartbeat');
select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
  'resultId',:'first_result_id'::uuid,'score',90,'tier',1,
  'rankingReason','Built payments systems','thresholdsVersion',1,
  'assessments',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'strategyCriterionId',:'criterion_criterion_id'::uuid,'outcome','matched',
    'scoreContribution',90,'explanation','Payments work in pinned profile'))))
  as rows_json \gset valid_
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt1_ai_run_id'::uuid,
  pg_catalog.gen_random_uuid(),:'valid_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":1,"missingCount":1,"invalidCount":1,"reasons":{"invalid_profile_shape":1}}',
  'sourcing_profile_judgement_output_invalid',true,18,12,3)),
  'stale','a different token cannot settle the live claim');
select outcome,scored_count from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt1_ai_run_id'::uuid,
  :'attempt1_claim_token'::uuid,:'valid_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":1,"missingCount":1,"invalidCount":1,"reasons":{"invalid_profile_shape":1}}',
  'sourcing_profile_judgement_output_invalid',true,18,12,3) \gset partial_
select is(:'partial_outcome'::text||':'||:'partial_scored_count'::text,
  'settled:1','atomic partial settlement retains its one valid profile');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'judged_run_id'::uuid)),
  '2:1:1','coverage reports the exact missing profile');
select id as evaluation_id from app.candidate_evaluations
where sourcing_run_result_id=:'first_result_id'::uuid \gset original_
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt1_ai_run_id'::uuid,
  :'attempt1_claim_token'::uuid,:'valid_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":1,"missingCount":1,"invalidCount":1,"reasons":{"invalid_profile_shape":1}}',
  'sourcing_profile_judgement_output_invalid',true,18,12,3)),
  'replayed','exact paid settlement replay is idempotent');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt1_ai_run_id'::uuid,
  :'attempt1_claim_token'::uuid,:'valid_rows_json'::jsonb,
  '{"expectedCount":2,"validCount":1,"missingCount":1,"invalidCount":1,"reasons":{"invalid_profile_shape":1}}',
  'sourcing_profile_judgement_output_invalid',true,18,12,4)),
  'stale','changed cost is not an exact settlement replay');
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'eval_job_id'::uuid,0) \gset attempt2_
select is(:'attempt2_outcome'::text||':'||:'attempt2_attempt_number'::text||':'||
  (:'attempt2_rows_json'::jsonb->0->>'resultId'),
  'claimed:2:'||:'second_result_id','retry sends only the missing profile');
update app.sourcing_judgement_batches
set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second'
where evaluation_job_id=:'eval_job_id'::uuid and batch_index=0;
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'eval_job_id'::uuid,0) \gset attempt3_
select is(:'attempt3_outcome'::text||':'||:'attempt3_attempt_number'::text,
  'claimed:3','expired claim consumes its paid attempt before retry');
select is((select status::text||':'||error_code from app.ai_runs
  where id=:'attempt2_ai_run_id'::uuid),
  'failed:sourcing_profile_judgement_output_invalid',
  'expired AI attempt is durably failed');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt2_ai_run_id'::uuid,
  :'attempt2_claim_token'::uuid,'[]',
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}',
  'provider_refused',false,0,0,0)),
  'stale','expired token cannot settle after a replacement claim');
select is((select pg_catalog.jsonb_array_length(:'attempt3_rows_json'::jsonb)),1,
  'third attempt still contains only missing evidence');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt3_ai_run_id'::uuid,
  :'attempt3_claim_token'::uuid,'[]',
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}',
  'provider_refused',false,0,0,0)),
  'settled','nonretryable refusal atomically exhausts the third attempt');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0,:'attempt3_ai_run_id'::uuid,
  :'attempt3_claim_token'::uuid,'[]',
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}',
  'provider_refused',false,0,0,0)),
  'replayed','exact nonretryable settlement replay stays idempotent');
select is((select outcome from private.begin_sourcing_judgement_batch(
  :'eval_job_id'::uuid,0)),'retry_exhausted',
  'exhausted batch cannot claim a fourth paid attempt');
select is((select status||':'||attempt_count::text from app.sourcing_judgement_batches
  where evaluation_job_id=:'eval_job_id'::uuid and batch_index=0),
  'exhausted:3','attempt budget lives on the durable batch');
select is((select outcome from private.begin_sourcing_run_evaluation(
  :'eval_job_id'::uuid)),'claimed','job replay is allowed for recovery');
select is((select status||':'||attempt_count::text from app.sourcing_judgement_batches
  where evaluation_job_id=:'eval_job_id'::uuid and batch_index=0),
  'exhausted:3','job replay cannot reset the batch attempt budget');
select outcome,scored_count,eligible_count from private.finalize_sourcing_run_evaluation(
  :'eval_job_id'::uuid) \gset incomplete_
select is(:'incomplete_outcome'::text||':'||:'incomplete_scored_count'::text||
  ':'||:'incomplete_eligible_count'::text,'failed:1:2',
  'finalizer fails closed while retaining the valid profile');
select is((select status::text||':'||failure_code from app.sourcing_runs
  where id=:'judged_run_id'::uuid),'failed:sourcing_scoring_incomplete',
  'failed run names scoring incompleteness');
select is((select id from app.candidate_evaluations
  where sourcing_run_result_id=:'first_result_id'::uuid),
  :'original_evaluation_id'::uuid,'failure preserves the valid evaluation ID');
reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;
select is((select pagination_json->>'totalCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  1,25,null,'not_fully_scored','all')),
  '1','failed run filter exposes only the eligible missing evaluation');
select is((select rows_json->0->>'evaluatedScore' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  1,25,null,'1','80_plus')),
  '90.0000','failed run retains the complete saved numeric judgement');
select is((select run_json->>'missingCount' from private.load_sourcing_run_results_filtered_page(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  1,25,null,'1','80_plus')),
  '1','filtered failed page still reports whole-run missing coverage');
reset role;
set local role provena_migrator;

-- Simulate a legacy completed label with missing evidence. The protected
-- approval and queue must still refuse it, before any Ready transition.
update app.sourcing_runs set status='completed',failure_code=null
where id=:'judged_run_id'::uuid;
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  pg_catalog.gen_random_uuid(),:'first_candidacy_id'::uuid,
  :'first_profile_snapshot_id'::uuid,:'first_strategy_version_id'::uuid,
  1,'pending',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),
  'evidence_conflict','unknown result keeps its typed refusal before run-wide coverage');
select is((select outcome from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'first_result_id'::uuid,:'first_candidacy_id'::uuid,
  :'first_profile_snapshot_id'::uuid,:'first_strategy_version_id'::uuid,
  1,'pending',pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb)),
  'run_not_finished','legacy completed label cannot approve partial evidence');
select is((select (row_json->>'reviewable')||':'||(row_json->>'unavailableReason')
  from private.load_sourcing_run_review_facets(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  array[:'first_result_id'::uuid],false) where row_json is not null),
  'false:candidate_changed','the facets read also fails closed on partial coverage');
-- Only the migration owner can call the preserved pre-guard implementation.
-- Reconstruct a historical approval to test the Ready projection's separate
-- exact-origin guard; this is never an app-role permission or a production path.
select lock_version as lock_version from app.candidacies
where id=:'first_candidacy_id'::uuid \gset historical_
select outcome from private.approve_reviewed_candidate_unchecked(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'first_result_id'::uuid,:'first_candidacy_id'::uuid,
  :'first_profile_snapshot_id'::uuid,:'first_strategy_version_id'::uuid,
  :'historical_lock_version'::bigint,'pending',
  pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),null,array['strong_trajectory'],2,null,null) \gset historical_approval_
select is(:'historical_approval_outcome'::text,'approved',
  'owner-only legacy fixture creates an identified historical approval');
select is(private.sourcing_approval_origin_complete(:'first_candidacy_id'::uuid),
  false,'identified Sourcing approval fails origin guard on partial run');
select is((select row_json->>'scoringComplete' from private.load_ready_pool(
  '00000000-0000-4000-8000-000000015911',
  '00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931')
  where row_json->>'candidacyId'=:'first_candidacy_id'),
  'false','Ready exposes the historical approval as scoring-incomplete');
update app.sourcing_runs set status='failed',failure_code='sourcing_scoring_incomplete'
where id=:'judged_run_id'::uuid;

select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911',pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'eval_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'actor_forbidden','repair requires the Member-auth identity pair');
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015932',:'judged_run_id'::uuid,
  :'eval_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'run_not_found','repair refuses a run from another Role');
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'conflict','repair requires the latest expected evaluation job');
select pg_catalog.gen_random_uuid() as key \gset repair_key_
select outcome,job_id,outbox_event_id from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'eval_job_id'::uuid,:'repair_key_key'::uuid,pg_catalog.gen_random_uuid()) \gset repair_
select is(:'repair_outcome'::text,'created','Member repair creates a successor evaluation job');
select is((select outcome||':'||was_replayed::text from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'eval_job_id'::uuid,:'repair_key_key'::uuid,pg_catalog.gen_random_uuid())),
  'replayed:true','same repair key replays the successor job');
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'repair_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'run_active','new repair cannot overtake the active successor');
select is((select pg_catalog.count(*)::integer from app.sourcing_run_results
  where sourcing_run_id=:'judged_run_id'::uuid),2,
  'repair reuses the two saved result rows');
select is((select profile_snapshot_id from app.sourcing_run_results
  where id=:'first_result_id'::uuid),:'first_profile_snapshot_id'::uuid,
  'repair preserves the pinned profile snapshot');
select is((select id from app.candidate_evaluations
  where sourcing_run_result_id=:'first_result_id'::uuid),
  :'original_evaluation_id'::uuid,'repair preserves prior evaluation evidence');
select is((select pg_catalog.count(*)::integer from app.sourcing_runs
  where role_id='00000000-0000-4000-8000-000000015931'),1,
  'repair never creates another search run');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where aggregate_id=:'judged_run_id'::uuid
    and event_type='provena/sourcing-run.evaluation.requested.v1'),2,
  'repair adds one evaluation outbox event and no publication intent');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where resource_type='sourcing_run' and resource_id=:'judged_run_id'::uuid
    and action='sourcing.rescore_requested'),1,
  'repair records one attributed audit event despite idempotent replay');
select is((select pg_catalog.count(*)::integer from app.campaign_memberships cm
  where cm.candidacy_id=:'first_candidacy_id'::uuid),0,
  'repair does not publish a candidate');
select is((select outcome from private.begin_sourcing_run_evaluation(
  :'repair_job_id'::uuid)),'claimed','successor begins against saved results');
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'repair_job_id'::uuid,0) \gset repaired_batch_
select is(:'repaired_batch_outcome'::text||':'||
  (:'repaired_batch_rows_json'::jsonb->0->>'resultId'),
  'claimed:'||:'second_result_id','successor requests only the missing profile');
select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
  'resultId',:'second_result_id'::uuid,'score',60,'tier',2,
  'rankingReason','Partial payments experience','thresholdsVersion',1,
  'assessments',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'strategyCriterionId',:'criterion_criterion_id'::uuid,'outcome','partial',
    'scoreContribution',60,'explanation','Some payments work in pinned profile'))))
  as rows_json \gset repaired_rows_
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'repair_job_id'::uuid,0,:'repaired_batch_ai_run_id'::uuid,
  :'repaired_batch_claim_token'::uuid,:'repaired_rows_rows_json'::jsonb,
  '{"expectedCount":1,"validCount":1,"missingCount":0,"invalidCount":0,"reasons":{}}',
  null,false,10,10,1)),'settled','repair settles only missing evidence');
select is((select outcome from private.finalize_sourcing_run_evaluation(
  :'repair_job_id'::uuid)),'completed','repair completes only at full coverage');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'judged_run_id'::uuid)),
  '2:2:0','repaired run has exact full coverage');
select is((select id from app.candidate_evaluations
  where sourcing_run_result_id=:'first_result_id'::uuid),
  :'original_evaluation_id'::uuid,'completion still preserves first evaluation ID');
select is((select review_disposition from app.sourcing_run_results
  where id=:'first_result_id'::uuid),'approved',
  'repair preserves the historical approval disposition');
select is(private.sourcing_approval_origin_complete(:'first_candidacy_id'::uuid),
  true,'the identified approval becomes complete after same-run repair');
select is((select row_json->>'scoringComplete' from private.load_ready_pool(
  '00000000-0000-4000-8000-000000015911',
  '00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931')
  where row_json->>'candidacyId'=:'first_candidacy_id'),
  'true','Ready surfaces the preserved approval after exact coverage');
-- Even a real AI run cannot be transplanted to a different evaluation job.
update app.ai_runs set input_manifest_json=pg_catalog.jsonb_set(
  input_manifest_json,'{jobId}',pg_catalog.to_jsonb(pg_catalog.gen_random_uuid()))
where id=:'attempt1_ai_run_id'::uuid;
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'judged_run_id'::uuid)),
  '2:1:1','forged AI job lineage invalidates the judged result');
select is(private.sourcing_approval_origin_complete(:'first_candidacy_id'::uuid),
  false,'identified Ready approval closes when its AI lineage is forged');
update app.ai_runs set input_manifest_json=pg_catalog.jsonb_set(
  input_manifest_json,'{jobId}',pg_catalog.to_jsonb(:'eval_job_id'::uuid))
where id=:'attempt1_ai_run_id'::uuid;
select is(private.sourcing_approval_origin_complete(:'first_candidacy_id'::uuid),
  true,'restoring the exact original AI job lineage restores admission');
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'repair_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'already_complete','new repair key does not rescore a complete run');

-- No judgement: a scored signal row and an unranked row have different,
-- truthful evidence kinds, with no AI run or evaluation job.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015932','00000000-0000-4000-8000-000000015972',
  null,300,null,'scoring-159-unjudged',pg_catalog.gen_random_uuid()) \gset unjudged_
select claim_token from private.claim_sourcing_run(:'unjudged_job_id'::uuid) \gset unjudged_claim_
select outcome from private.persist_sourcing_run_chunk(
  :'unjudged_job_id'::uuid,:'unjudged_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','scoring-159-unjudged-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Unjudged Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb),
    'contentChecksum',pg_catalog.lpad(n::text,64,'b'),
    'matchRank',n,'matchScore',case when n=1 then 87 else null end,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',0,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,2) n)) \gset unjudged_persist_
select is((select outcome from private.complete_sourcing_run(
  :'unjudged_job_id'::uuid,:'unjudged_claim_claim_token'::uuid,2,0,null)),
  'completed','no-judgement run completes directly');
select is((select ce.evaluation_kind||':'||ce.score::text||':'||ce.tier::text||':'||
    (ce.ai_run_id is null)::text from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
    where rr.sourcing_run_id=:'unjudged_run_id'::uuid and rr.provider_rank=1),
  'deterministic:87.0000:1:true','scored signal row has deterministic evidence');
select is((select ce.evaluation_kind||':'||(ce.score is null)::text||':'||
    (ce.tier is null)::text||':'||(ce.ai_run_id is null)::text
    from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id=ce.sourcing_run_result_id
    where rr.sourcing_run_id=:'unjudged_run_id'::uuid and rr.provider_rank=2),
  'not_ranked:true:true:true','unranked row has honest null score, tier, and AI');
select is((select eligible_count::text||':'||scored_count::text||':'||missing_count::text
  from private.sourcing_run_evaluation_coverage(:'unjudged_run_id'::uuid)),
  '2:2:0','no-judgement coverage requires both evidence rows');
select is((select pg_catalog.count(*)::integer from app.job_runs
  where job_type='evaluate-sourcing-run-v1' and subject_id=:'unjudged_run_id'::uuid),
  0,'no paid evaluation job exists for unjudged ranking');

-- 26 profiles prove immutable 25+1 cohorts. A definite refusal exhausts
-- the one-profile tail immediately, even though it consumed only one attempt.
select job_id,run_id from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015933','00000000-0000-4000-8000-000000015973',
  null,300,null,'scoring-159-cohorts',pg_catalog.gen_random_uuid()) \gset cohort_
select claim_token from private.claim_sourcing_run(:'cohort_job_id'::uuid) \gset cohort_claim_
select outcome,persisted_count from private.persist_sourcing_run_chunk(
  :'cohort_job_id'::uuid,:'cohort_claim_claim_token'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank',n,'providerPersonId','scoring-159-cohort-'||n,
    'linkedinUrl',null,'firstName',null,'lastName',null,
    'fullName','Cohort Person '||n,'headline',null,'currentTitle',null,
    'currentCompanyName',null,'photoUrl',null,
    'profileJson',pg_catalog.jsonb_build_object('schemaVersion',2,'currentEmployment','[]'::jsonb),
    'contentChecksum',pg_catalog.lpad(n::text,64,'c'),
    'matchRank',n,'matchScore',null,
    'signalScores',pg_catalog.jsonb_build_object('schemaVersion',1,'criteria','[]'::jsonb,
      'judgementPending',1,'facts',pg_catalog.jsonb_build_object(
        'tenure',pg_catalog.jsonb_build_object('averageMonths',null,'currentMonths',null,'employers',0),
        'trajectory',pg_catalog.jsonb_build_object('label','unknown','promotions',0,'spanMonths',null)))) order by n)
  from pg_catalog.generate_series(1,26) n)) \gset cohort_persist_
select is(:'cohort_persist_outcome'::text||':'||:'cohort_persist_persisted_count'::text,
  'persisted:26','one synthetic ingestion writes all 26 eligible profiles');
select is((select outcome from private.complete_sourcing_run(
  :'cohort_job_id'::uuid,:'cohort_claim_claim_token'::uuid,26,0,null)),
  'evaluating','cohort-boundary run requires judgement');
select id as job_id from app.job_runs where job_type='evaluate-sourcing-run-v1'
  and subject_id=:'cohort_run_id'::uuid \gset cohort_eval_
select outcome,batch_count from private.begin_sourcing_run_evaluation(
  :'cohort_eval_job_id'::uuid) \gset cohort_begin_
select is(:'cohort_begin_outcome'::text||':'||:'cohort_begin_batch_count'::text,
  'claimed:2','26 profiles become two durable 25+1 batches');
select is((select pg_catalog.array_to_string(pg_catalog.array_agg(
  pg_catalog.cardinality(original_result_ids) order by batch_index),':')
  from app.sourcing_judgement_batches
  where evaluation_job_id=:'cohort_eval_job_id'::uuid),
  '25:1','durable cohorts retain original 25 and one result membership');
select outcome,ai_run_id,claim_token,attempt_number,rows_json
from private.begin_sourcing_judgement_batch(:'cohort_eval_job_id'::uuid,1)
\gset tail_
select is(:'tail_outcome'::text||':'||:'tail_attempt_number'::text||':'||
  pg_catalog.jsonb_array_length(:'tail_rows_json'::jsonb)::text,
  'claimed:1:1','tail batch claims exactly its one profile on attempt one');
select is((select outcome from private.settle_sourcing_judgement_batch(
  :'cohort_eval_job_id'::uuid,1,:'tail_ai_run_id'::uuid,
  :'tail_claim_token'::uuid,'[]',
  '{"expectedCount":1,"validCount":0,"missingCount":1,"invalidCount":0,"reasons":{}}',
  'provider_refused',false,0,0,0)),'settled',
  'definite nonretryable failure settles the one-profile tail');
select is((select outcome from private.begin_sourcing_judgement_batch(
  :'cohort_eval_job_id'::uuid,1)),'retry_exhausted',
  'nonretryable first attempt cannot be retried just because budget remains');
select is((select status||':'||attempt_count::text from app.sourcing_judgement_batches
  where evaluation_job_id=:'cohort_eval_job_id'::uuid and batch_index=1),
  'exhausted:1','tail exhaustion is durable with one paid attempt');

-- A generic legacy Ready transition with an unattributed review action is
-- still permitted; an identified Sourcing approval remains coverage-bound.
insert into app.people(id,full_name)
values ('00000000-0000-4000-8000-000000015991','Generic Ready Person');
select candidacy_id from private.open_candidacy(
  '00000000-0000-4000-8000-000000015932',
  '00000000-0000-4000-8000-000000015991','system',null,null,null,null,
  'publication_fixture',null,pg_catalog.now(),null,null) \gset generic_
select is((select outcome from private.transition_candidate(
  :'generic_candidacy_id'::uuid,'cpl_approved','member',
  '00000000-0000-4000-8000-000000015911',null,null,null,
  'review_action',null,null,null,pg_catalog.now(),null,null,null)),
  'transitioned','generic Ready transition records its existing review origin');
select is(private.sourcing_approval_origin_complete(:'generic_candidacy_id'::uuid),
  true,'NULL source_id generic Ready remains admitted');
select is((select pg_catalog.count(*)::integer from private.load_ready_pool(
  '00000000-0000-4000-8000-000000015911',
  '00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015932') ready
  where ready.row_json->>'candidacyId'=:'generic_candidacy_id'),
  1,'generic Ready candidate remains visible');

update app.roles set status='archived',archived_at=pg_catalog.now()
where id='00000000-0000-4000-8000-000000015931';
select is((select outcome from private.request_sourcing_run_rescore(
  '00000000-0000-4000-8000-000000015911','00000000-0000-4000-8000-000000015901',
  '00000000-0000-4000-8000-000000015931',:'judged_run_id'::uuid,
  :'repair_job_id'::uuid,pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid())),
  'role_inactive','archived Role refuses protected repair');

select * from finish();
rollback;
