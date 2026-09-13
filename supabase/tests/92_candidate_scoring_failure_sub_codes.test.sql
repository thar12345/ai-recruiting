-- PRO-204: a failed Candidate-scoring attempt keeps its closed failure sub-code
-- and in-attempt provider retry evidence, the eight-argument settlement keeps
-- its contract, and the results read splits enriched profiles from Stage-2
-- scored results. Synthetic data only; no provider or network operation.
begin;

select no_plan();

create function pg_temp.p204_id(n integer)
returns uuid language sql immutable as $function$
  select ('99204000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.p204_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260913140000' and minimum_runtime_revision='20260908022000'
),'the failure sub-code revision preserves the runtime floor');

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)',
    'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('public',
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)',
    'EXECUTE'),
  'only the worker may settle with a sub-code; the reviewed body stays ungranted');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)'::regprocedure),
    'perform 1 from app.sourcing_evaluation_work_items')
  <pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)'::regprocedure),
    'perform 1 from app.sourcing_evaluation_attempts')
  and pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text)'::regprocedure)
    like '%null::text,0::smallint,null::text%',
  'the sub-code settlement keeps the work-before-attempt lock order and the old signature delegates');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure)
    like '%''stage2ScoredCount''%''enrichedProfileCount''%'
  and pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure)
    not like '%''enrichedCount''%'
  and pg_catalog.pg_get_functiondef(
    'private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure)
    like '%''stage2FailureSubCode''%failure_sub_code%',
  'the results read names enriched profiles, Stage-2 scored results and the Stage-2 failure sub-code');

-- Fixture: one active Role and Run with four processing work items.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p204_id(10),pg_temp.p204_id(1),
  'pro204@example.test','PRO-204 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p204_id(20),'PRO-204 Company','pro204-company','UTC',
  pg_temp.p204_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.p204_id(30),pg_temp.p204_id(20),'Synthetic Role','active','UTC',
  pg_temp.p204_id(10),now()
);
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version
) values(
  pg_temp.p204_id(50),pg_temp.p204_id(51),1,'human_edit',
  pg_temp.p204_id(52),'{}','Synthetic filters','Synthetic criteria',
  'PRO-204 fixture',pg_temp.p204_id(10),1
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values
  (pg_temp.p204_id(53),pg_temp.p204_id(50),'engineer_title',
    'Engineer title','Current job title is a software engineer title.',
    'positive','high',3,0);
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.p204_id(60),pg_temp.p204_id(30),1,'crust_search',
  pg_temp.p204_id(50),pg_temp.p204_id(52),pg_temp.p204_id(56),100,
  'evaluating',4,4,pg_temp.p204_id(10),now()
);
insert into app.sourcing_run_jobs(
  job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
  strategy_version_id,strategy_approval_id,strategy_content_checksum,
  strategy_grounding_checksum,strategy_root_lock_version,role_brain_id,
  role_brain_version_id,role_brain_content_checksum,role_brain_lock_version,
  company_brain_id,company_brain_version_id,company_brain_content_checksum,
  company_brain_lock_version,requester_member_id,initial_outbox_event_id,
  request_schema_version,sourcing_contract_version,run_policy_version,
  scoring_policy_version,thresholds_version,search_cost_policy_version,
  as_of_date_utc,api_version,compiler_id,filters_schema_version,
  criteria_schema_version,mapping_contract_id,filter_hash,request_hash,
  projection_hash,exclusion_hash,exclusion_count,
  provider_exclusion_maximum,serialized_request_bytes,
  capability_context_schema_version,capability_context_json,
  capability_context_checksum,search_admission_proof_json,
  search_admission_proof_checksum,indexed_value_checks_json,
  indexed_value_checks_checksum,scoring_cost_policy_id,
  scoring_maximum_milli_credits,initial_search_credit_ceiling_milli,
  authorized_search_credit_ceiling_milli,automatic_replacement_requests,
  member_replacement_requests_maximum,work_generation,
  authorized_scoring_ceiling_milli_usd,reserved_scoring_ceiling_milli_usd
) values (
  pg_temp.p204_id(61),pg_temp.p204_id(60),pg_temp.p204_id(30),
  pg_temp.p204_id(20),pg_temp.p204_id(51),pg_temp.p204_id(50),
  pg_temp.p204_id(62),repeat('a',64),repeat('b',64),0,
  pg_temp.p204_id(63),pg_temp.p204_id(52),repeat('c',64),0,
  pg_temp.p204_id(64),pg_temp.p204_id(56),repeat('d',64),0,
  pg_temp.p204_id(10),pg_temp.p204_id(65),1,1,1,2,1,1,date '2026-09-13',
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-11-v3',70400,3000,3000,0,1,1,70400,704
);
insert into app.people(id,full_name)
select pg_temp.p204_id(40+n),'PRO-204 synthetic person '||n
from pg_catalog.generate_series(0,3) n;
insert into app.candidacies(
  id,role_id,person_id,current_pipeline_state,current_state_event_id,
  surfaced_at
) select pg_temp.p204_id(70+n),pg_temp.p204_id(30),pg_temp.p204_id(40+n),
  'surfaced',pg_temp.p204_id(75+n),now()
from pg_catalog.generate_series(0,3) n;
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) select pg_temp.p204_id(80+n),pg_temp.p204_id(40+n),1,
  'PRO-204 synthetic person',
  '{"schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search",
    "location":{},"currentEmployment":[],"pastEmployment":[],"education":[]}'::jsonb,
  pg_catalog.repeat((6+n)::text,64),now(),'search'
from pg_catalog.generate_series(0,3) n;
insert into app.contact_safety_checks(
  id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,
  sourcing_run_result_id
) select pg_temp.p204_id(90+n),pg_temp.p204_id(20),pg_temp.p204_id(40+n),
  pg_temp.p204_id(70+n),pg_temp.p204_id(30),'surface','allowed','[]',now(),
  pg_temp.p204_id(99),pg_temp.p204_id(100+n)
from pg_catalog.generate_series(0,3) n;
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) select pg_temp.p204_id(100+n),pg_temp.p204_id(60),pg_temp.p204_id(30),
  pg_temp.p204_id(50),pg_temp.p204_id(40+n),pg_temp.p204_id(70+n),
  pg_temp.p204_id(80+n),n+1,true,'eligible','pending',pg_temp.p204_id(90+n)
from pg_catalog.generate_series(0,3) n;
insert into app.sourcing_evaluation_work_items(
  id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
  candidacy_id,profile_snapshot_id,strategy_version_id,
  contact_safety_check_id,work_generation,status,scoring_policy_version,
  thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
  correlation_id,scoring_prompt_version_id,scoring_prompt_schema_hash,
  scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  registered_completion_revision,delivery_ordinal,delivery_correlation_id
) select pg_temp.p204_id(110+n),pg_temp.p204_id(100+n),pg_temp.p204_id(60),
  pg_temp.p204_id(30),pg_temp.p204_id(20),pg_temp.p204_id(40+n),
  pg_temp.p204_id(70+n),pg_temp.p204_id(80+n),pg_temp.p204_id(50),
  pg_temp.p204_id(90+n),1,'processing',2,1,policy_row.id,176,
  pg_temp.p204_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1,
  n,pg_temp.p204_id(98)
from pg_catalog.generate_series(0,3) n
cross join app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v3';
insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select pg_temp.p204_id(120+n),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000003','openai','gpt-5.6-terra',
  'processing','pro204-fixture-'||n,'{}',null,null,null,null,'USD',now(),0,
  'unknown','unknown'
from pg_catalog.generate_series(0,3) n;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) select pg_temp.p204_id(130+n),pg_temp.p204_id(110+n),1,1,
  pg_temp.p204_id(120+n),'openai-gpt-5.6-terra-2026-09-11-v3',
  'a5080000-0000-4000-8000-000000000003',repeat('a',64),100,100,176000,176,
  'calling',pg_temp.p204_id(140+n),now(),now()+interval '90 seconds',now(),
  'v1|candidate_score|'||pg_temp.p204_id(130+n)::text
from pg_catalog.generate_series(0,3) n;
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) select 'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.p204_id(130+n)::text,
  'v1|candidate_score|'||repeat('a',64),'processing',now(),
  now()+interval '30 days'
from pg_catalog.generate_series(0,3) n;

-- Worker execution is proven above; settle as the owner so the suite can also
-- read the attempt rows it asserts on.
reset role;
set local session_replication_role=origin;
set local role provena_migrator;

-- Closed input is refused before anything is written.
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(130),pg_temp.p204_id(140),'invalid_evidence',
  '{"measurementStatus":"unknown"}',null,null,'sourcing_scoring_evidence_invalid',
  null,'an_open_sub_code',0::smallint,null)->>'outcome','invalid_input',
  'an unknown sub-code is refused');
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(130),pg_temp.p204_id(140),'unknown',
  '{"measurementStatus":"unknown"}',null,null,'provider_unavailable',
  null,'provider_http_server_error',2::smallint,'provider_http_server_error')->>'outcome',
  'invalid_input','at most one in-attempt retry is accepted');
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(130),pg_temp.p204_id(140),'unknown',
  '{"measurementStatus":"unknown"}',null,null,'provider_unavailable',
  null,'provider_connection_lost',1::smallint,'provider_connection_lost')->>'outcome',
  'invalid_input','an ambiguous lost connection is never recorded as retried');
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(130),pg_temp.p204_id(140),'unknown',
  '{"measurementStatus":"unknown"}',null,null,'provider_unavailable',
  null,'provider_http_server_error',1::smallint,null)->>'outcome',
  'invalid_input','a retry count needs the retried cause');
select is((select status from app.sourcing_evaluation_attempts
  where id=pg_temp.p204_id(130)),'calling','refused settlements write nothing');

select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(130),pg_temp.p204_id(140),'invalid_evidence',
  '{"measurementStatus":"measured","inputTokens":100,"outputTokens":40}',
  'resp_pro204_evidence','{"schemaVersion":1}',
  'sourcing_scoring_evidence_invalid',null,
  'sourcing_scoring_evidence_claim_invalid',0::smallint,null)->>'outcome','failed',
  'an evidence refusal settles with its sub-code');
select ok((
  select attempt_row.outcome='invalid_evidence'
    and attempt_row.failure_sub_code='sourcing_scoring_evidence_claim_invalid'
    and attempt_row.provider_retry_count=0
    and attempt_row.retried_failure_sub_code is null
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.p204_id(130)
),'the attempt keeps the exact assessment refusal');

select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(131),pg_temp.p204_id(141),'unknown',
  '{"measurementStatus":"unknown"}',null,null,'provider_unavailable',null,
  'provider_http_server_error',1::smallint,'provider_connection_not_established'
)->>'outcome','failed','a retried provider failure settles with both causes');
select ok((
  select attempt_row.outcome='unknown'
    and attempt_row.failure_sub_code='provider_http_server_error'
    and attempt_row.provider_retry_count=1
    and attempt_row.retried_failure_sub_code='provider_connection_not_established'
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.p204_id(131)
),'the attempt records the one retry and the cause it retried');

-- Output the application accepted but the database refuses keeps its own cause.
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(132),pg_temp.p204_id(142),'succeeded',
  '{"measurementStatus":"measured","inputTokens":100,"outputTokens":40}',
  'resp_pro204_refused','{"schemaVersion":1}',null,null,null,0::smallint,null
)->>'outcome','failed','the database backstop refuses malformed accepted output');
select ok((
  select attempt_row.status='failed'
    and attempt_row.failure_sub_code='database_validation_refused'
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.p204_id(132)
),'a database refusal is distinguishable from an application refusal');
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(133),pg_temp.p204_id(143),'succeeded',
  '{"measurementStatus":"measured","inputTokens":100,"outputTokens":40}',
  'resp_pro204_success','{"schemaVersion":1}',null,null,
  'provider_http_server_error',0::smallint,null
)->>'outcome','invalid_input','an accepted settlement cannot carry a failure sub-code');

-- The eight-argument signature still settles, with no sub-code.
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p204_id(133),pg_temp.p204_id(143),'timeout',
  '{"measurementStatus":"unknown"}',null,null,'provider_timeout',null
)->>'outcome','failed','the eight-argument settlement is unchanged');
select ok((
  select attempt_row.outcome='timeout' and attempt_row.failure_sub_code is null
    and attempt_row.provider_retry_count=0
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.p204_id(133)
),'a settlement without a sub-code stores none');

reset role;
set local role provena_migrator;
select throws_ok($sql$
  update app.sourcing_evaluation_attempts set failure_sub_code='scorer_threw'
  where id=pg_temp.p204_id(133)
$sql$,'55000',null,'a settled attempt cannot gain a sub-code afterwards');

select * from finish();
rollback;
