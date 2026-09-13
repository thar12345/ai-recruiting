-- PRO-185: a scoring input that cannot fit its request bounds ends as its own
-- closed input_too_large outcome, both before a claim and after an undispatched
-- adapter refusal. Synthetic data only; no provider or network operation.
begin;

select no_plan();

create function pg_temp.p185s_id(n integer)
returns uuid language sql immutable as $function$
  select ('79185000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.p185s_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260912173000' and minimum_runtime_revision='20260908022000'
),'the input_too_large revision preserves the runtime floor');

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.fail_sourcing_candidate_evaluation_input_too_large(uuid,bigint,bigint,uuid)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.fail_sourcing_candidate_evaluation_input_too_large(uuid,bigint,bigint,uuid)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
    'private.fail_sourcing_candidate_evaluation_input_too_large(uuid,bigint,bigint,uuid)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('public',
    'private.fail_sourcing_candidate_evaluation_input_too_large(uuid,bigint,bigint,uuid)',
    'EXECUTE'),
  'only the worker may fail work as input_too_large before a claim');

select ok(pg_catalog.pg_get_functiondef(
  'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)'::regprocedure
) like '%''retries_exhausted'',%''input_too_large''%',
  'settlement admits input_too_large as a closed outcome');

-- Fixture: one active Role and Run with a pending and a processing work item.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p185s_id(10),pg_temp.p185s_id(1),
  'pro185@example.test','PRO-185 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p185s_id(20),'PRO-185 Company','pro185-company','UTC',
  pg_temp.p185s_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.p185s_id(30),pg_temp.p185s_id(20),'Synthetic Role','active','UTC',
  pg_temp.p185s_id(10),now()
);
insert into app.people(id,full_name)
values(pg_temp.p185s_id(40),'PRO-185 synthetic person'),
  (pg_temp.p185s_id(41),'PRO-185 second synthetic person');
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version
) values(
  pg_temp.p185s_id(50),pg_temp.p185s_id(51),1,'human_edit',
  pg_temp.p185s_id(52),'{}','Synthetic filters','Synthetic criteria',
  'PRO-185 fixture',pg_temp.p185s_id(10),1
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values
  (pg_temp.p185s_id(53),pg_temp.p185s_id(50),'engineer_title',
    'Engineer title','Current job title is a software engineer title.',
    'positive','high',3,0);
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.p185s_id(60),pg_temp.p185s_id(30),1,'crust_search',
  pg_temp.p185s_id(50),pg_temp.p185s_id(52),pg_temp.p185s_id(56),100,
  'evaluating',2,2,pg_temp.p185s_id(10),now()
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
  pg_temp.p185s_id(61),pg_temp.p185s_id(60),pg_temp.p185s_id(30),
  pg_temp.p185s_id(20),pg_temp.p185s_id(51),pg_temp.p185s_id(50),
  pg_temp.p185s_id(62),repeat('a',64),repeat('b',64),0,
  pg_temp.p185s_id(63),pg_temp.p185s_id(52),repeat('c',64),0,
  pg_temp.p185s_id(64),pg_temp.p185s_id(56),repeat('d',64),0,
  pg_temp.p185s_id(10),pg_temp.p185s_id(65),1,1,1,2,1,1,date '2026-09-12',
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-11-v3',35200,3000,3000,0,1,1,35200,176
);
-- One synthetic person per result: a Run holds each person once.
insert into app.candidacies(
  id,role_id,person_id,current_pipeline_state,current_state_event_id,
  surfaced_at
) values
  (pg_temp.p185s_id(70),pg_temp.p185s_id(30),pg_temp.p185s_id(40),'surfaced',
    pg_temp.p185s_id(71),now()),
  (pg_temp.p185s_id(72),pg_temp.p185s_id(30),pg_temp.p185s_id(41),'surfaced',
    pg_temp.p185s_id(73),now());
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) select
  fixture.snapshot_id,fixture.person_id,1,'PRO-185 synthetic person',
  '{"schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search",
    "location":{},"currentEmployment":[],"pastEmployment":[],"education":[]}'::jsonb,
  fixture.checksum,now(),'search'
from (values
  (pg_temp.p185s_id(80),pg_temp.p185s_id(40),repeat('8',64)),
  (pg_temp.p185s_id(81),pg_temp.p185s_id(41),repeat('9',64))
) fixture(snapshot_id,person_id,checksum);
insert into app.contact_safety_checks(
  id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,
  sourcing_run_result_id
) values
  (pg_temp.p185s_id(90),pg_temp.p185s_id(20),pg_temp.p185s_id(40),
    pg_temp.p185s_id(70),pg_temp.p185s_id(30),'surface','allowed','[]',
    now(),pg_temp.p185s_id(99),pg_temp.p185s_id(100)),
  (pg_temp.p185s_id(91),pg_temp.p185s_id(20),pg_temp.p185s_id(41),
    pg_temp.p185s_id(72),pg_temp.p185s_id(30),'surface','allowed','[]',
    now(),pg_temp.p185s_id(99),pg_temp.p185s_id(101));
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) values
  (pg_temp.p185s_id(100),pg_temp.p185s_id(60),pg_temp.p185s_id(30),
    pg_temp.p185s_id(50),pg_temp.p185s_id(40),pg_temp.p185s_id(70),
    pg_temp.p185s_id(80),1,true,'eligible','pending',pg_temp.p185s_id(90)),
  (pg_temp.p185s_id(101),pg_temp.p185s_id(60),pg_temp.p185s_id(30),
    pg_temp.p185s_id(50),pg_temp.p185s_id(41),pg_temp.p185s_id(72),
    pg_temp.p185s_id(81),2,true,'eligible','pending',pg_temp.p185s_id(91));
insert into app.sourcing_evaluation_work_items(
  id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
  candidacy_id,profile_snapshot_id,strategy_version_id,
  contact_safety_check_id,work_generation,status,scoring_policy_version,
  thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
  correlation_id,scoring_prompt_version_id,scoring_prompt_schema_hash,
  scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  registered_completion_revision,delivery_ordinal,delivery_correlation_id,
  recovery_at
) select
  fixture.work_id,fixture.result_id,pg_temp.p185s_id(60),
  pg_temp.p185s_id(30),pg_temp.p185s_id(20),fixture.person_id,
  fixture.candidacy_id,fixture.snapshot_id,pg_temp.p185s_id(50),
  fixture.safety_id,1,fixture.status,2,1,policy_row.id,176,
  pg_temp.p185s_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1,
  fixture.delivery_ordinal,pg_temp.p185s_id(98),fixture.recovery_at
from (values
  (pg_temp.p185s_id(110),pg_temp.p185s_id(100),pg_temp.p185s_id(40),
    pg_temp.p185s_id(70),pg_temp.p185s_id(80),pg_temp.p185s_id(90),
    'pending'::text,4::bigint,now()+interval '1 hour'),
  (pg_temp.p185s_id(111),pg_temp.p185s_id(101),pg_temp.p185s_id(41),
    pg_temp.p185s_id(72),pg_temp.p185s_id(81),pg_temp.p185s_id(91),
    'processing'::text,0::bigint,null::timestamptz)
) fixture(work_id,result_id,person_id,candidacy_id,snapshot_id,safety_id,
  status,delivery_ordinal,recovery_at)
cross join app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v3';

insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) values(
  pg_temp.p185s_id(121),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000003','openai','gpt-5.6-terra',
  'processing','pro185-input-too-large-fixture','{}',null,null,null,null,
  'USD',now(),0,'unknown','unknown'
);
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.p185s_id(131),pg_temp.p185s_id(111),1,1,pg_temp.p185s_id(121),
  'openai-gpt-5.6-terra-2026-09-11-v3',
  'a5080000-0000-4000-8000-000000000003',repeat('a',64),63961,63961,
  176000,176,'reserved',pg_temp.p185s_id(132),now(),
  now()+interval '90 seconds',null,
  'v1|candidate_score|'||pg_temp.p185s_id(131)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.p185s_id(131)::text,
  'v1|candidate_score|'||repeat('a',64),'processing',now(),
  now()+interval '30 days'
);

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

-- Pre-claim failure is fenced by generation, delivery ordinal and correlation.
select is(private.fail_sourcing_candidate_evaluation_input_too_large(
  pg_temp.p185s_id(110),1,3,pg_temp.p185s_id(98))->>'outcome','stale',
  'a different delivery ordinal cannot fail the work');
select is(private.fail_sourcing_candidate_evaluation_input_too_large(
  pg_temp.p185s_id(110),2,4,pg_temp.p185s_id(98))->>'outcome','stale',
  'a different generation cannot fail the work');
select is(private.fail_sourcing_candidate_evaluation_input_too_large(
  pg_temp.p185s_id(110),1,4,pg_temp.p185s_id(97))->>'outcome','stale',
  'a different delivery correlation cannot fail the work');
select is((select status from app.sourcing_evaluation_work_items
  where id=pg_temp.p185s_id(110)),'pending',
  'refused fences leave the work pending');

select is(private.fail_sourcing_candidate_evaluation_input_too_large(
  pg_temp.p185s_id(110),1,4,pg_temp.p185s_id(98))->>'outcome','failed',
  'the exact pending work fails as input_too_large');
select ok((
  select work_row.status='failed'
    and work_row.failure_code='input_too_large'
    and work_row.completed_at is not null
    and work_row.recovery_at is null
    and work_row.accepted_evaluation_id is null
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=pg_temp.p185s_id(110)
),'the failed work carries the closed code and no accepted evaluation');
select is((select pg_catalog.count(*)::integer
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.work_item_id=pg_temp.p185s_id(110)),0,
  'failing before a claim creates no attempt or AI run');
select is(private.fail_sourcing_candidate_evaluation_input_too_large(
  pg_temp.p185s_id(110),1,4,pg_temp.p185s_id(98))->>'outcome','inactive',
  'a replay cannot fail settled work again');

-- A claimed, undispatched attempt the adapter refused settles as input_too_large.
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p185s_id(131),pg_temp.p185s_id(132),'input_too_large',
  '{"measurementStatus":"unknown"}',null,null,'input_too_large',null
)->>'outcome','failed','the undispatched size refusal settles as a failure');
select ok((
  select attempt_row.status='failed'
    and attempt_row.outcome='input_too_large'
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.p185s_id(131)
),'the attempt records the input_too_large outcome');
select ok((
  select work_row.status='failed' and work_row.failure_code='input_too_large'
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=pg_temp.p185s_id(111)
),'the work item fails with input_too_large, never configuration_unavailable');
select is((select error_code from app.ai_runs
  where id=pg_temp.p185s_id(121)),'input_too_large',
  'the AI run keeps the closed code');
select is(private.settle_sourcing_candidate_evaluation(
  pg_temp.p185s_id(131),pg_temp.p185s_id(132),'input_was_huge',
  '{"measurementStatus":"unknown"}',null,null,null,null
)->>'outcome','failed',
  'a settled attempt replays its settlement rather than accepting a new code');

select * from finish();
rollback;
