-- PRO-205: employer facts recovery and receptivity signal settlement.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.p205_id(n integer)
returns uuid language sql immutable as $function$
  select ('99000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260913120000' and minimum_runtime_revision='20260908022000'),
  'PRO-205 preserves the additive runtime floor');
select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.recover_sourcing_employer_facts(integer,uuid)','EXECUTE')
  and not exists(select 1
    from pg_catalog.unnest(array['anon','authenticated','provena_web','provena_backup']) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
      'private.recover_sourcing_employer_facts(integer,uuid)','EXECUTE')),
  'only the worker runs the employer facts recovery scan');
select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid)','EXECUTE'),
  'the patched signal input read keeps its worker-only grant');
select throws_ok($sql$select private.recover_sourcing_employer_facts(0,'99000000-0000-4000-8000-000000000090')$sql$,
  '22023',null,'a recovery scan needs a batch of at least one Run');
select throws_ok($sql$select private.recover_sourcing_employer_facts(4,'99000000-0000-4000-8000-000000000090')$sql$,
  '22023',null,'a recovery scan hands back at most three Runs');
select throws_ok($sql$select private.recover_sourcing_employer_facts(3,null)$sql$,
  '22023',null,'a recovery scan needs a correlation');

reset role;
insert into auth.users(id) values(pg_temp.p205_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p205_id(10),pg_temp.p205_id(1),'pro205@example.test','PRO-205 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p205_id(20),'PRO-205 Company','pro205-company','UTC',pg_temp.p205_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
select pg_temp.p205_id(30+n),pg_temp.p205_id(20),'PRO-205 Role '||n,'active','UTC',pg_temp.p205_id(10)
from pg_catalog.generate_series(0,2) series(n);
-- Run A (40) is still running, Run B (41) completed and Run C (42) was cancelled.
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at,completed_at)
select pg_temp.p205_id(40+n),pg_temp.p205_id(30+n),1,'crust_search',pg_temp.p205_id(45),pg_temp.p205_id(46),
  pg_temp.p205_id(47),100,((array['running','completed','cancelled'])[n+1])::app.run_status,pg_temp.p205_id(10),now(),
  case when n>0 then now() end
from pg_catalog.generate_series(0,2) series(n);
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
)
select
  pg_temp.p205_id(60+n),pg_temp.p205_id(40+n),pg_temp.p205_id(30+n),pg_temp.p205_id(20),pg_temp.p205_id(48),
  pg_temp.p205_id(45),pg_temp.p205_id(49),repeat('a',64),repeat('b',64),0,
  pg_temp.p205_id(50),pg_temp.p205_id(46),repeat('c',64),0,
  pg_temp.p205_id(51),pg_temp.p205_id(47),repeat('d',64),0,
  pg_temp.p205_id(10),pg_catalog.gen_random_uuid(),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-09-v1',17600,3000,3000,0,1,1,17600,17600
from pg_catalog.generate_series(0,2) series(n);

-- Run A has sixteen pending employers: one fifteen-company Search call leaves one.
insert into app.employer_fact_requests(sourcing_run_id,generation,tier,provider_company_id,employer_rank,
  result_count,state,correlation_id)
select pg_temp.p205_id(40),1,'search',1000+n,n,1,'pending',pg_temp.p205_id(90)
from pg_catalog.generate_series(1,16) series(n);

insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,
  capabilities_json,config_json)
values(pg_temp.p205_id(70),'crust','global','global','Synthetic employer facts proof','connected',
  pg_catalog.transaction_timestamp(),'{}',pg_catalog.jsonb_build_object('employerFactsAdmissionV1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'apiVersion','2025-11-01',
      'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '1 second'),
      'expiresAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()+interval '40 minutes'),
      'creditsRemaining',100,'tokenLimitRpm',null,
      'search',pg_catalog.jsonb_build_object('endpointGranted',true,'effectiveRateLimitRpm',30,'responseFields',
        '["companies.crustdata_company_id","companies.basic_info.name","companies.headcount.total","companies.headcount.growth_percent.1m","companies.headcount.growth_percent.3m","companies.headcount.growth_percent.6m","companies.headcount.growth_percent.12m","companies.funding.last_round_type","companies.funding.last_fundraise_date","companies.revenue.acquisition_status"]'::jsonb),
      'enrich',pg_catalog.jsonb_build_object('endpointGranted',true,'effectiveRateLimitRpm',15,'responseFields',
        '["crustdata_company_id","basic_info.name","headcount.total","headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date","funding.milestones.round_type","funding.milestones.funding_date","funding.milestones.date","funding.milestones.amount_usd","funding.milestones.is_fund","revenue.acquisition_status","hiring.openings_count","hiring.openings_growth_percent","news.article_title","news.article_publish_date"]'::jsonb))));

reset role;
reset session_replication_role;

set local role provena_worker;
select private.load_candidate_signal_inputs(pg_temp.p205_id(40),1,null,50,true,pg_temp.p205_id(90))
  as p205_pending_read \gset
select private.load_candidate_signal_inputs(pg_temp.p205_id(40),1,null,50,false,pg_temp.p205_id(90))
  as p205_without_facts \gset
select private.admit_employer_fact_call(pg_temp.p205_id(40),1,pg_temp.p205_id(90)) as p205_call \gset
select private.recover_sourcing_employer_facts(3,pg_temp.p205_id(99)) as p205_live \gset
reset role;

select is(:'p205_pending_read'::jsonb,'{"schemaVersion":1,"outcome":"employer_facts_pending"}'::jsonb,
  'signal inputs are refused while a requested employer fact is pending');
select is(:'p205_without_facts'::jsonb->>'outcome','ready',
  'a Run read without employer facts still loads its signal inputs');
select is(:'p205_call'::jsonb->>'outcome','calling','a fresh company proof admits one call');
select is(pg_catalog.jsonb_array_length(:'p205_call'::jsonb->'providerCompanyIds'),15,
  'the call takes the fifteen highest-ranked pending employers');
select is(:'p205_live'::jsonb,
  '{"schemaVersion":1,"outcome":"recovered","expiredCallingCount":0,"stalledCount":0,"runs":[]}'::jsonb,
  'a Run with a live call is left to its driver');

-- The call's lease expires ten minutes later without settlement. Run B stopped
-- forty minutes ago with two employers still pending; Run C was cancelled.
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_provider_attempts
  set (created_at,possible_dispatch_at,lease_expires_at,updated_at)=(
    select instant.value-interval '10 minutes',instant.value-interval '10 minutes',
      instant.value-interval '8 minutes',instant.value-interval '10 minutes'
    from (select pg_catalog.clock_timestamp() as value) instant)
  where work_kind='employer_facts' and work_id=pg_temp.p205_id(40);
update app.employer_fact_requests
  set (created_at,updated_at)=(
    select instant.value-interval '10 minutes',instant.value-interval '10 minutes'
    from (select pg_catalog.clock_timestamp() as value) instant)
  where sourcing_run_id=pg_temp.p205_id(40);
insert into app.employer_fact_requests(sourcing_run_id,generation,tier,provider_company_id,employer_rank,
  result_count,state,completed_at,correlation_id,created_at,updated_at)
select run_row.id,1,'search',2000+n,n,1,case when n=3 then 'skipped_cached' else 'pending' end,
  case when n=3 then now()-interval '40 minutes' end,run_row.correlation,
  now()-interval '40 minutes',now()-interval '40 minutes'
from (values(pg_temp.p205_id(41),pg_temp.p205_id(91)),(pg_temp.p205_id(42),pg_temp.p205_id(92)))
  run_row(id,correlation)
cross join pg_catalog.generate_series(1,3) series(n);
reset role;
reset session_replication_role;

set local role provena_worker;
select private.recover_sourcing_employer_facts(3,pg_temp.p205_id(99)) as p205_recovered \gset
select private.recover_sourcing_employer_facts(3,pg_temp.p205_id(99)) as p205_again \gset
select private.load_candidate_signal_inputs(pg_temp.p205_id(40),1,null,50,true,pg_temp.p205_id(90))
  as p205_a_pending \gset
select private.load_candidate_signal_inputs(pg_temp.p205_id(41),1,null,50,true,pg_temp.p205_id(91))
  as p205_b_settled \gset
reset role;

select is((:'p205_recovered'::jsonb->>'expiredCallingCount')::integer,1,
  'the expired possible dispatch is released');
select is((:'p205_recovered'::jsonb->>'stalledCount')::integer,2,
  'pending requests with no progress for thirty minutes are closed');
select is((select pg_catalog.jsonb_agg(run_value->'sourcingRunId' order by run_value->>'sourcingRunId')
    from pg_catalog.jsonb_array_elements(:'p205_recovered'::jsonb->'runs') run_value),
  pg_catalog.jsonb_build_array(pg_temp.p205_id(40),pg_temp.p205_id(41)),
  'idle Runs are handed back and the cancelled Run is not');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(:'p205_recovered'::jsonb->'runs') run_value
    where run_value->>'sourcingRunId'=pg_temp.p205_id(40)::text and run_value->'pendingCount'='1'::jsonb
      and run_value->'generation'='1'::jsonb and run_value->>'correlationId'=pg_temp.p205_id(90)::text
      and run_value->>'roleId'=pg_temp.p205_id(30)::text
      and run_value->>'companyId'=pg_temp.p205_id(20)::text),
  'a Run with an expired call returns its remaining pending count and registration correlation');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(:'p205_recovered'::jsonb->'runs') run_value
    where run_value->>'sourcingRunId'=pg_temp.p205_id(41)::text and run_value->'pendingCount'='0'::jsonb),
  'a Run whose stalled requests were closed has nothing left pending');
select ok((select pg_catalog.count(*)=1
      and pg_catalog.bool_and(state='unknown' and error_code='provider_call_ambiguous' and usage_outcome='unknown')
    from app.sourcing_provider_attempts where work_kind='employer_facts' and work_id=pg_temp.p205_id(40)),
  'recovery turns the expired call into terminal unknown and creates no attempt');
select is((select pg_catalog.jsonb_object_agg(state,total) from (select state,pg_catalog.count(*) as total
    from app.employer_fact_requests where sourcing_run_id=pg_temp.p205_id(40) group by state) grouped),
  '{"unknown":15,"pending":1}'::jsonb,
  'employers of the expired call are never offered for another dispatch');
select ok((select pg_catalog.count(*)=2
      and pg_catalog.bool_and(state='failed' and error_code='employer_facts_stalled'
        and completed_at is not null and attempt_id is null)
    from app.employer_fact_requests where sourcing_run_id=pg_temp.p205_id(41) and state<>'skipped_cached'),
  'stalled requests fail with a closed code and no attempt');
select is((select pg_catalog.count(*)::integer from app.employer_fact_requests
    where sourcing_run_id=pg_temp.p205_id(42) and state='pending'),2,
  'the cancelled Run is not touched');
select is(:'p205_again'::jsonb->'runs','[]'::jsonb,
  'a Run recovery has just updated is not handed back again at once');
select is(:'p205_a_pending'::jsonb->>'outcome','employer_facts_pending',
  'signals still wait while one requested employer fact is pending');
select ok(:'p205_b_settled'::jsonb->>'outcome'='ready' and :'p205_b_settled'::jsonb->>'employerFacts'='loaded',
  'signals read once every request is loaded, skipped or terminally failed');

-- Re-entering admission after recovery reserves against the same pinned ceiling.
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_run_jobs set employer_facts_maximum_milli_credits=450
  where sourcing_run_id=pg_temp.p205_id(40);
reset role;
reset session_replication_role;

set local role provena_worker;
select private.admit_employer_fact_call(pg_temp.p205_id(40),1,pg_temp.p205_id(90)) as p205_ceiling \gset
select private.load_candidate_signal_inputs(pg_temp.p205_id(40),1,null,50,true,pg_temp.p205_id(90))
  as p205_a_settled \gset
reset role;

select is(:'p205_ceiling'::jsonb->>'outcome','budget_exhausted',
  'the unknown call still counts against the pinned ceiling, so no further call is admitted');
select ok((select pg_catalog.sum(max_credits_milli)<=450 from app.sourcing_provider_attempts
    where work_kind='employer_facts' and work_id=pg_temp.p205_id(40))
  and exists(select 1 from app.employer_fact_requests where sourcing_run_id=pg_temp.p205_id(40)
    and state='skipped_budget')
  and not exists(select 1 from app.employer_fact_requests where sourcing_run_id=pg_temp.p205_id(40)
    and state in('pending','calling')),
  'reservations stay within the ceiling and the last employer is skipped by budget');
select is(:'p205_a_settled'::jsonb->>'outcome','ready',
  'signals read once the last request is skipped by budget');

select * from finish();
rollback;
