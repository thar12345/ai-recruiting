-- PRO-211: automatic enrichment after a partially completed Run, Stage-2
-- scoring limits on their own reviewed cost policy, closed cap and deadline
-- sub-codes, and a results summary reported per evidence stage with released
-- routes shown. Synthetic identifiers only; no provider or network operation.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.p211_id(n integer)
returns uuid language sql immutable as $function$
  select ('99211000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.p211_evidence(p_field text,p_value jsonb)
returns jsonb language sql immutable as $function$
  select case when p_value is null
    then pg_catalog.jsonb_build_object('availability','absent','sourceFieldId',p_field,
      'truncation',null,'value',null)
    else pg_catalog.jsonb_build_object('availability','present','sourceFieldId',p_field,
      'truncation',null,'value',p_value) end
$function$;

insert into auth.users(id) values(pg_temp.p211_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

-- The fixture Run pins the schema-2 cost policy v5, activated for this test.
update app.sourcing_scoring_cost_policies set retired_at=pg_catalog.clock_timestamp()
  where activated_at is not null and retired_at is null;
update app.sourcing_scoring_cost_policies
  set activated_at=pg_catalog.clock_timestamp(),retired_at=null
  where id='openai-gpt-5.6-terra-2026-09-12-v5';

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p211_id(10),pg_temp.p211_id(1),'pro211@example.test','PRO-211 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p211_id(20),'PRO-211 Company','pro211-company','UTC',pg_temp.p211_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.p211_id(30),pg_temp.p211_id(20),'Senior Software Engineer','active','UTC',
  pg_temp.p211_id(10));
insert into app.role_brains(id,role_id) values(pg_temp.p211_id(47),pg_temp.p211_id(30));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.p211_id(42),pg_temp.p211_id(47),1,'human_edit',1,repeat('c',64),'{}',
  pg_temp.p211_id(10));
insert into app.company_brains(id,company_id) values(pg_temp.p211_id(48),pg_temp.p211_id(20));
insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.p211_id(43),pg_temp.p211_id(48),1,'human_edit',1,repeat('d',64),'{}',
  pg_temp.p211_id(10));
insert into app.strategies(id,role_id,company_id)
values(pg_temp.p211_id(45),pg_temp.p211_id(30),pg_temp.p211_id(20));
insert into app.strategy_versions(id,strategy_id,role_id,company_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,criteria_display_text,schema_version,
  content_checksum,created_by_member_id,change_reason)
values(pg_temp.p211_id(41),pg_temp.p211_id(45),pg_temp.p211_id(30),pg_temp.p211_id(20),1,
  'human_edit',pg_temp.p211_id(42),'{}','Synthetic filters','Synthetic criteria',1,
  repeat('a',64),pg_temp.p211_id(10),'PRO-211 fixture');
insert into app.strategy_approvals(id,strategy_version_id,strategy_id,role_id,company_id,
  strategy_content_checksum,approved_by_member_id,approved_at,approval_schema_version)
values(pg_temp.p211_id(46),pg_temp.p211_id(41),pg_temp.p211_id(45),pg_temp.p211_id(30),
  pg_temp.p211_id(20),repeat('a',64),pg_temp.p211_id(10),now(),2);
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
  payload_schema_version,idempotency_key,correlation_id,status,published_at)
values(pg_temp.p211_id(49),'sourcing_run',pg_temp.p211_id(40),
  'provena/sourcing-run.execute.requested.v1','{}',1,'pro211-initial-run',pg_temp.p211_id(60),
  'succeeded',now());
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
  idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id,completed_at)
values(pg_temp.p211_id(44),'execute-sourcing-run-v1','bulk','sourcing_run',pg_temp.p211_id(40),
  'succeeded',1,'pro211-run-job',pg_catalog.jsonb_build_object('companyId',pg_temp.p211_id(20),
    'roleId',pg_temp.p211_id(30),'sourcingRunId',pg_temp.p211_id(40)),
  pg_temp.p211_id(60),'sourcing_run_initial',pg_temp.p211_id(49),now());
-- Scoring settled with one Stage-1 transport loss: the Run is still evaluating.
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at,
  returned_count,net_new_count)
values(pg_temp.p211_id(40),pg_temp.p211_id(30),1,'crust_search',pg_temp.p211_id(41),
  pg_temp.p211_id(42),pg_temp.p211_id(43),100,'evaluating',pg_temp.p211_id(10),now(),4,4);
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
  pg_temp.p211_id(44),pg_temp.p211_id(40),pg_temp.p211_id(30),pg_temp.p211_id(20),
  pg_temp.p211_id(45),pg_temp.p211_id(41),pg_temp.p211_id(46),repeat('a',64),repeat('b',64),0,
  pg_temp.p211_id(47),pg_temp.p211_id(42),repeat('c',64),0,
  pg_temp.p211_id(48),pg_temp.p211_id(43),repeat('d',64),0,
  pg_temp.p211_id(10),pg_temp.p211_id(49),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-12-v5',17600,3000,3000,0,1,1,17600,17600
);

-- Persons 1..4 are eligible with LinkedIn profiles. Persons 1..3 were scored
-- on Search evidence (coverage 0.3, 0.5, 0.7); person 3 was also rescored on
-- enriched evidence (coverage 0.9); person 4's Stage-1 attempt lost its
-- connection and has no evaluation.
insert into app.people(id,full_name)
select pg_temp.p211_id(1000+n),'PRO-211 Person '||n from pg_catalog.generate_series(1,4) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.p211_id(2000+n),pg_temp.p211_id(1000+n),2,'PRO-211 Person '||n,
  pg_catalog.jsonb_build_object(
    'providerPersonId',pg_temp.p211_evidence('basic_profile.crustdata_person_id',
      pg_catalog.to_jsonb(9200+n)),
    'professionalNetworkProfileUrl',pg_temp.p211_evidence('social_handles.profile_url',
      pg_catalog.to_jsonb('https://www.linkedin.com/in/pro211-person-'||n))),
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
select pg_temp.p211_id(4000+n),pg_temp.p211_id(30),pg_temp.p211_id(1000+n),
  pg_temp.p211_id(4100+n),now()
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,
  to_state,actor_kind,source_type,occurred_at)
select pg_temp.p211_id(4100+n),pg_temp.p211_id(4000+n),1,pg_temp.p211_id(30),pg_temp.p211_id(20),
  'surfaced','system','pgtap-pro211-surface',now()
from pg_catalog.generate_series(1,4) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,
  candidacy_id,profile_snapshot_id,provider_rank,is_net_new,eligibility,review_disposition,
  contact_safety_check_id)
select pg_temp.p211_id(3000+n),pg_temp.p211_id(40),pg_temp.p211_id(30),pg_temp.p211_id(41),
  pg_temp.p211_id(1000+n),pg_temp.p211_id(4000+n),pg_temp.p211_id(2000+n),n,true,'eligible',
  'pending',pg_temp.p211_id(5000+n)
from pg_catalog.generate_series(1,4) series(n);
insert into app.contact_safety_checks(id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,sourcing_run_result_id)
select pg_temp.p211_id(5000+n),pg_temp.p211_id(20),pg_temp.p211_id(1000+n),
  pg_temp.p211_id(4000+n),pg_temp.p211_id(30),'surface','allowed','[]',now(),
  pg_catalog.gen_random_uuid(),pg_temp.p211_id(3000+n)
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
  evidence_stage,evidence_coverage)
select pg_temp.p211_id(6000+n),pg_temp.p211_id(3000+n),pg_temp.p211_id(30),pg_temp.p211_id(1000+n),
  pg_temp.p211_id(4000+n),pg_temp.p211_id(41),pg_temp.p211_id(2000+n),pg_catalog.gen_random_uuid(),
  score.value,case when score.value>=80 then 1 when score.value>=50 then 2 else 3 end,
  'PRO-211 synthetic reason.',1,1,score.coverage
from pg_catalog.generate_series(1,3) series(n)
cross join lateral (select (array[80,60,40])[n]::numeric value,
  (array[0.3,0.5,0.7])[n]::numeric coverage) score;
insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
  evidence_stage,evidence_coverage)
values(pg_temp.p211_id(6103),pg_temp.p211_id(3003),pg_temp.p211_id(30),pg_temp.p211_id(1003),
  pg_temp.p211_id(4003),pg_temp.p211_id(41),pg_temp.p211_id(2003),pg_catalog.gen_random_uuid(),
  55,2,'PRO-211 synthetic enriched reason.',1,2,0.9);
update app.sourcing_run_results set accepted_evaluation_id=case provider_rank
    when 3 then pg_temp.p211_id(6103) when 4 then null
    else pg_temp.p211_id(6000+provider_rank) end
  where sourcing_run_id=pg_temp.p211_id(40);
insert into app.sourcing_evaluation_work_items(id,sourcing_run_result_id,sourcing_run_id,role_id,
  company_id,person_id,candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,
  work_generation,status,scoring_policy_version,thresholds_version,scoring_cost_policy_id,
  reserved_scoring_milli_credits,correlation_id,accepted_evaluation_id,failure_code,completed_at,
  registered_completion_revision,evidence_stage)
select pg_temp.p211_id(7000+n),pg_temp.p211_id(3000+n),pg_temp.p211_id(40),pg_temp.p211_id(30),
  pg_temp.p211_id(20),pg_temp.p211_id(1000+n),pg_temp.p211_id(4000+n),pg_temp.p211_id(2000+n),
  pg_temp.p211_id(41),pg_temp.p211_id(5000+n),1,case when n=4 then 'failed' else 'succeeded' end,
  2,1,'openai-gpt-5.6-terra-2026-09-12-v5',176,pg_catalog.gen_random_uuid(),
  case when n=4 then null else pg_temp.p211_id(6000+n) end,
  case when n=4 then 'provider_unavailable' end,now(),1,1
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_signal_evaluations(sourcing_run_result_id,sourcing_run_id,person_id,
  profile_snapshot_id,signal_policy_id,policy_checksum,signals_schema_version,as_of_date_utc,
  signals_json,receptivity_score,signal_coverage_bp,inputs_json,correlation_id)
select pg_temp.p211_id(3000+n),pg_temp.p211_id(40),pg_temp.p211_id(1000+n),pg_temp.p211_id(2000+n),
  'candidate-signals-2026-09-12-v2','72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  1,current_date,signals.value,40,private.candidate_signal_coverage_bp(signals.value),
  '{"schemaVersion":1,"employerFacts":"incomplete","companyEvents":"loaded","retrievalFlags":"incomplete"}',
  pg_temp.p211_id(60)
from pg_catalog.generate_series(1,4) series(n)
cross join lateral (select pg_catalog.jsonb_build_object('schemaVersion',1,
    'flags',(select pg_catalog.jsonb_object_agg(flag_key,'not_met')
      from pg_catalog.unnest(private.candidate_signal_flag_keys()) flag_key),
    'measures',pg_catalog.jsonb_build_object('company_tenure_months',null,
      'current_role_tenure_months',null)) value) signals;
-- Route 0 was released: its narrowed person pool counted 0 while the cohort
-- condition alone counted 40, so the route template excludes the cohort.
insert into app.sourcing_run_route_allocations(sourcing_run_id,generation,route_ordinal,
  planned_limit,effective_limit,reason,person_pool_total,strategy_pool_probe_id,
  minimum_limit,cohort_pool_total,cohort_pool_probe_id,empty_pool_cause,correlation_id)
values(pg_temp.p211_id(40),1,0,100,0,'released_empty_pool',0,pg_temp.p211_id(80),
  25,40,pg_temp.p211_id(81),'template_excludes_cohort',pg_temp.p211_id(60));

reset role;
reset session_replication_role;

-- Enrichment after a partially completed Run.
set local role provena_worker;
select private.reconcile_sourcing_run(pg_temp.p211_id(40),pg_temp.p211_id(60)) as p211_reconciled \gset
reset role;
set local role provena_migrator;
select is(:'p211_reconciled'::jsonb->>'status','partially_completed',
  'one failed Stage-1 evaluation leaves the Run partially completed');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.p211_id(40)
      and event_type='provena/sourcing-run.enrich.requested.v1' and causation_id is null),
  1,'reconciliation offers automatic enrichment for a partially completed Run');
reset role;

set local role provena_web;
select private.load_sourcing_run_results_page(pg_temp.p211_id(10),pg_temp.p211_id(1),
  pg_temp.p211_id(30),pg_temp.p211_id(40),1,'fit') as p211_page \gset
reset role;

set local role provena_worker;
select private.request_sourcing_run_enrichment(pg_temp.p211_id(40),pg_temp.p211_id(60)) as p211_requested \gset
reset role;
set local role provena_migrator;
select is(:'p211_requested'::jsonb->>'outcome','requested',
  'the executor offer finds the automatic request of a partially completed Run');
select coalesce((select id from app.outbox_events where aggregate_id=pg_temp.p211_id(40)
    and event_type='provena/sourcing-run.enrich.requested.v1'),
  pg_catalog.gen_random_uuid()) as p211_event \gset
select completion_revision as p211_revision_before from app.sourcing_runs
  where id=pg_temp.p211_id(40) \gset
reset role;

set local role provena_worker;
select private.register_sourcing_enrichment_work(pg_temp.p211_id(40),:'p211_event',
  pg_temp.p211_id(60)) as p211_registered \gset
reset role;
set local role provena_migrator;
select is(:'p211_registered'::jsonb->>'outcome','registered',
  'the automatic request registers top-K work for a partially completed Run');
select is((select pg_catalog.array_agg(sourcing_run_result_id order by selection_rank)
    from app.sourcing_enrichment_work_items where sourcing_run_id=pg_temp.p211_id(40)),
  array[pg_temp.p211_id(3001),pg_temp.p211_id(3002)],
  'only succeeded Stage-1 results are ranked; the failed and the rescored results are not');
select ok((select status='evaluating' and failure_code is null
    and completion_revision=:'p211_revision_before'::bigint+1
    from app.sourcing_runs where id=pg_temp.p211_id(40)),
  'registration reopens the partially completed Run under a new completion revision');

-- The results summary per evidence stage and a released route.
select is(:'p211_page'::jsonb#>>'{page,summary,stage1MedianEvidenceCoverage}','0.5000',
  'Stage-1 median coverage reads every Search evaluation of a scored result');
select is(:'p211_page'::jsonb#>>'{page,summary,stage2MedianEvidenceCoverage}','0.9000',
  'Stage-2 median coverage reads only enriched evaluations');
select ok(not (:'p211_page'::jsonb#>'{page,summary}') ? 'medianEvidenceCoverage',
  'the summary no longer mixes stages in one median');
select is(:'p211_page'::jsonb#>'{page,summary,routePools,0}',
  '{"ordinal":0,"kind":"filtered","intent":null,"totalCount":0,"estimatedTotalCount":null,"release":{"reason":"released_empty_pool","personPoolTotal":0,"cohortPoolTotal":40,"zeroCountCause":"template_excludes_cohort"}}'::jsonb,
  'a released route shows its release cause, its persisted zero-count cause and a zero count');
select is(:'p211_page'::jsonb#>'{page,summary,aggregatePoolSize}','0'::jsonb,
  'the aggregate counts a released route as zero instead of withholding the sum');

-- Closed sub-codes and the Stage-2 cost policy.
select ok(exists(select 1 from app.schema_revisions
    where revision in ('20260913190000','20260913190100')
    group by minimum_runtime_revision having pg_catalog.count(*)=2
      and minimum_runtime_revision='20260908022000'),
  'both PRO-211 revisions preserve the runtime floor');
select is(array[
    private.sourcing_scoring_failure_sub_code_is_valid('provider_output_token_limit'),
    private.sourcing_scoring_failure_sub_code_is_valid('provider_deadline_exceeded'),
    private.sourcing_scoring_retryable_failure_sub_code_is_valid('provider_connection_lost'),
    private.sourcing_scoring_retryable_failure_sub_code_is_valid('provider_deadline_exceeded'),
    private.sourcing_scoring_retryable_failure_sub_code_is_valid('provider_output_token_limit')],
  array[true,true,true,false,false],
  'the cap and deadline sub-codes are closed and only an unbilled lost connection joins the retryable set');
select ok((select to_jsonb(policy_row)@>'{"version_number":6,"prompt_version_id":"a5080000-0000-4000-8000-000000000005","scoring_policy_version":2,"profile_schema_version":2,"input_schema_version":2,"maximum_output_tokens":4000,"request_timeout_milliseconds":30000,"reserved_cost_milli_usd_per_attempt":176,"stage_2_maximum_output_tokens":8000,"stage_2_request_timeout_milliseconds":90000,"stage_2_reserved_cost_micro_usd_per_attempt":224000,"stage_2_reserved_cost_milli_usd_per_attempt":224,"activated_at":null}'::jsonb
    from app.sourcing_scoring_cost_policies policy_row
    where policy_row.id='openai-gpt-5.6-terra-2026-09-13-v6'),
  'cost policy v6 keeps the Stage-1 limits, pins 8,000 tokens and 90 seconds for Stage 2 and stays inactive');
select ok(not exists(select 1 from app.sourcing_scoring_cost_policies policy_row
    where policy_row.id<>'openai-gpt-5.6-terra-2026-09-13-v6'
      and to_jsonb(policy_row)->'stage_2_maximum_output_tokens'<>'null'::jsonb),
  'earlier cost policies keep one set of limits for both stages');
select throws_ok($sql$
  insert into app.sourcing_scoring_cost_policies
  select (pg_catalog.jsonb_populate_record(null::app.sourcing_scoring_cost_policies,
    to_jsonb(policy_row)||'{"id":"pro211-unreviewed-stage-2","version_number":9211,"stage_2_maximum_output_tokens":6000,"stage_2_reserved_cost_micro_usd_per_attempt":200000,"stage_2_reserved_cost_milli_usd_per_attempt":200}'::jsonb)).*
  from app.sourcing_scoring_cost_policies policy_row
  where policy_row.id='openai-gpt-5.6-terra-2026-09-13-v6'$sql$,
  '23514',null,'a Stage-2 cap outside the reviewed pair is refused');
select ok(pg_catalog.to_regprocedure('private.sourcing_scoring_stage_limits(text,integer)') is not null,
  'one helper names the reviewed limits of a policy for an evidence stage');
select ok(
  (select pg_catalog.bool_and(pg_catalog.pg_get_functiondef(target::regprocedure)
      like '%sourcing_scoring_stage_limits%')
    from pg_catalog.unnest(array[
      'private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid)',
      'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)',
      'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
      'private.acquire_sourcing_evaluation_permit(uuid,bigint,bigint,uuid,integer)',
      'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)']) target)
  and pg_catalog.pg_get_functiondef(
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)'::regprocedure)
    not like '%interval ''90 seconds''%',
  'load, claim, permit and settlement read the stage limits instead of one lease and cap');
select ok(
  pg_catalog.pg_get_functiondef(
    'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamp with time zone)'::regprocedure)
    like '%sourcing_scoring_stage_limits(policy_record.id,2)%'
  and pg_catalog.pg_get_functiondef(
    'private.sourcing_enrichment_request_context(uuid)'::regprocedure)
    like '%sourcing_scoring_stage_limits(scoring_record.id,2)%'
  and pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure)
    like '%stage_2_scoring_maximum_milli_usd%',
  'Stage-2 registration, the enrichment quote and the Run ceiling price the Stage-2 reservation');

-- Direct calls of the helper come last: they need the PRO-211 revision.
select is((select to_jsonb(limits)
    from private.sourcing_scoring_stage_limits('openai-gpt-5.6-terra-2026-09-13-v6',2) limits),
  '{"maximum_output_tokens":8000,"request_timeout_milliseconds":90000,"claim_lease_seconds":210,"reserved_cost_micro_usd":224000,"reserved_cost_milli_usd":224}'::jsonb,
  'Stage 2 of v6 reads its own cap, deadline, lease and reservation');
select is((select to_jsonb(limits)
    from private.sourcing_scoring_stage_limits('openai-gpt-5.6-terra-2026-09-13-v6',1) limits),
  '{"maximum_output_tokens":4000,"request_timeout_milliseconds":30000,"claim_lease_seconds":90,"reserved_cost_micro_usd":176000,"reserved_cost_milli_usd":176}'::jsonb,
  'Stage 1 of v6 keeps the original limits');
select is((select to_jsonb(limits)
    from private.sourcing_scoring_stage_limits('openai-gpt-5.6-terra-2026-09-12-v5',2) limits),
  '{"maximum_output_tokens":4000,"request_timeout_milliseconds":30000,"claim_lease_seconds":90,"reserved_cost_micro_usd":176000,"reserved_cost_milli_usd":176}'::jsonb,
  'a policy without Stage-2 limits scores both stages under one set');
select ok(not pg_catalog.has_function_privilege('provena_worker',
    'private.sourcing_scoring_stage_limits(text,integer)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.sourcing_scoring_stage_limits(text,integer)','EXECUTE'),
  'the stage limits helper is internal to the protected functions');

select * from finish();
rollback;
