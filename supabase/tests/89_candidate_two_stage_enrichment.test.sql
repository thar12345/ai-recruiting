-- A5-21 two-stage fit scoring with Person Enrich.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a521_id(n integer)
returns uuid language sql immutable as $function$
  select ('77210000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.a521_evidence(p_field text,p_value jsonb)
returns jsonb language sql immutable as $function$
  select case when p_value is null
    then pg_catalog.jsonb_build_object('availability','absent','sourceFieldId',p_field,
      'truncation',null,'value',null)
    else pg_catalog.jsonb_build_object('availability','present','sourceFieldId',p_field,
      'truncation',null,'value',p_value) end
$function$;

set local role provena_migrator;

select ok((select pg_catalog.count(*)=3 from app.schema_revisions
  where revision in ('20260912160000','20260912161000','20260912162000')
    and minimum_runtime_revision='20260908022000'),
  'A5-21 revisions preserve the runtime floor');
select ok(not exists(select 1 from pg_catalog.unnest(array['sourcing_enrichment_policies',
    'sourcing_enrichment_work_items','sourcing_enrichment_authorizations']) tables(name)
  join pg_catalog.pg_class relation_row on relation_row.relname=tables.name
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid=relation_row.relnamespace
    and namespace_row.nspname='app'
  where not relation_row.relrowsecurity),
  'every enrichment table has row level security');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker']) caller(role_name)
  cross join pg_catalog.unnest(array['app.sourcing_enrichment_policies',
    'app.sourcing_enrichment_work_items','app.sourcing_enrichment_authorizations']) tables(name)
  where pg_catalog.has_table_privilege(caller.role_name,tables.name,'SELECT,INSERT,UPDATE,DELETE')),
  'no runtime role reads or writes enrichment rows directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.sourcing_enrichment_work_items','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.sourcing_enrichment_authorizations','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.sourcing_enrichment_policies','SELECT'),
  'backup can export enrichment rows');
select ok(pg_catalog.has_function_privilege('provena_worker','private.register_sourcing_enrichment_work(uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.admit_sourcing_enrichment_call(uuid,boolean,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.settle_sourcing_enrichment_call(uuid,uuid,jsonb)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.skip_sourcing_enrichment_work(uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.recover_sourcing_enrichment_work(integer,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker','private.request_sourcing_run_enrichment(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.request_sourcing_run_enrichment(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.admit_sourcing_enrichment_call(uuid,boolean,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.register_sourcing_enrichment_work(uuid,uuid,uuid)','EXECUTE'),
  'only the worker enters the paid enrichment fence');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.request_candidate_enrichment(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.request_candidate_enrichment(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid)','EXECUTE'),
  'only the web runtime submits a Member enrichment request');
select ok(not exists(select 1
  from pg_catalog.unnest(array['public','anon','authenticated','provena_web','provena_worker']) caller(role_name)
  where pg_catalog.has_function_privilege(caller.role_name,'private.select_sourcing_enrichment_candidates(uuid,integer)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.register_sourcing_stage_2_evaluation(uuid,uuid,timestamptz)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.request_automatic_sourcing_enrichment(uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.sourcing_run_candidate_signals_settled(uuid)','EXECUTE')
    or pg_catalog.has_function_privilege(caller.role_name,'private.role_marks_engineering(uuid,uuid)','EXECUTE')),
  'selection, stage-2 registration and rule mirrors remain internal');

select ok(exists(select 1 from pg_catalog.pg_constraint
    where conname='sourcing_evaluation_work_items_result_stage_key')
  and exists(select 1 from pg_catalog.pg_class where relname='candidate_evaluations_result_stage_key')
  and not exists(select 1 from pg_catalog.pg_class where relname='candidate_evaluations_result_key')
  and not exists(select 1 from pg_catalog.pg_constraint
    where conname='sourcing_evaluation_work_items_result_key'),
  'one evaluation and one scoring intent per result and evidence stage');
select ok(exists(select 1 from pg_catalog.pg_attribute
    where attrelid='app.sourcing_run_results'::regclass and attname='accepted_evaluation_id'),
  'results point at their accepted evaluation');

select is((select policy_checksum from app.sourcing_enrichment_policies
    where id='sourcing-enrichment-2026-09-12-v1' and activated_at is not null and retired_at is null),
  '98823a16639b45bf0928711d2d9585d66221d1fe39ea04fdc77f7082ae020852',
  'the active enrichment policy stores the checksum the contract constant hashes to');
select is((select top_k||':'||profile_milli_credits_per_call||':'||dev_platform_milli_credits_per_call
    ||':'||github_enrich_maximum_per_run||':'||maximum_attempts_per_profile
    from app.sourcing_enrichment_policies where id='sourcing-enrichment-2026-09-12-v1'),
  '60:1000:2000:30:2','the policy pins top 60, prices, the GitHub maximum and two attempts');
select throws_ok($sql$update app.sourcing_enrichment_policies set top_k=61$sql$,
  '55000',null,'policy content is immutable');
select throws_ok($sql$delete from app.sourcing_enrichment_policies$sql$,
  '55000',null,'policies are retained');

select ok(exists(select 1 from app.ai_prompt_versions
    where id='a5080000-0000-4000-8000-000000000005' and capability='candidate_scoring'
      and version_number=5 and activated_at is null
      and private.strategy_sha256(prompt_template)='004f0e089f0d8ff89e1f0aed2d0f9c90f2c3dc595cff99b0adbb5b648b675685'),
  'scorer prompt v5 is seeded inactive with the reviewed template hash');
select ok(exists(select 1 from app.sourcing_scoring_cost_policies
    where id='openai-gpt-5.6-terra-2026-09-12-v5' and version_number=5
      and prompt_version_id='a5080000-0000-4000-8000-000000000005'
      and scoring_policy_version=2 and profile_schema_version=2 and input_schema_version=2
      and activated_at is null),
  'cost policy v5 pins prompt v5 with scoring policy 2 and stays inactive');

select is(array[
    private.sourcing_description_exceeds_one_sentence('Built payment APIs.'),
    private.sourcing_description_exceeds_one_sentence('Built payment APIs. Led the migration.'),
    private.sourcing_description_exceeds_one_sentence('Shipped "v2." Then scaled it'),
    private.sourcing_description_exceeds_one_sentence('e.g. owned billing'),
    private.sourcing_description_exceeds_one_sentence(pg_catalog.repeat('x',200)),
    private.sourcing_description_exceeds_one_sentence(pg_catalog.repeat('x',201))],
  array[false,true,true,true,false,true],
  'the sentence rule matches the domain vectors');
select is(array[private.sourcing_enrichment_rank_value(80.0000,60),
    private.sourcing_enrichment_rank_value(12.3450,null),
    private.sourcing_enrichment_rank_value(0.0049,50)],
  array[64000000,6175000,0]::bigint[],
  'rank value is score_bp x (5000 + receptivity_bp/2) with half-up basis points');
select is(array[
    private.sourcing_enriched_profile_is_thin('{"profileSummary":{"availability":"absent","value":null},"currentEmployment":[{"description":{"availability":"present","value":"Software engineer."}}],"pastEmployment":[]}'),
    private.sourcing_enriched_profile_is_thin('{"profileSummary":{"availability":"present","value":"Engineer."},"currentEmployment":[],"pastEmployment":[]}'),
    private.sourcing_enriched_profile_is_thin('{"profileSummary":{"availability":"absent","value":null},"currentEmployment":[],"pastEmployment":[{"description":{"availability":"present","value":"Built the ledger. Ran on-call."}}]}')],
  array[true,false,false],
  'the thin-profile rule matches the domain vectors');
reset role;

insert into auth.users(id) values(pg_temp.a521_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

-- The fixture Run pins the schema-2 cost policy v5, activated for this test
-- only; a Run pinned to a schema-1 policy is never enriched.
update app.sourcing_scoring_cost_policies set retired_at=pg_catalog.clock_timestamp()
  where activated_at is not null and retired_at is null;
update app.sourcing_scoring_cost_policies
  set activated_at=pg_catalog.clock_timestamp(),retired_at=null
  where id='openai-gpt-5.6-terra-2026-09-12-v5';

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a521_id(10),pg_temp.a521_id(1),'a521@example.test','A5-21 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a521_id(20),'A5-21 Enrichment Company','a521-company','UTC',pg_temp.a521_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a521_id(30),pg_temp.a521_id(20),'Senior Software Engineer','active','UTC',pg_temp.a521_id(10)),
  (pg_temp.a521_id(31),pg_temp.a521_id(20),'Account Executive','active','UTC',pg_temp.a521_id(10));
-- Reopening the Run and settling rows recheck the foreign keys of rows written
-- in this transaction, so every parent the Run, job and Candidacies name exists.
insert into app.role_brains(id,role_id) values(pg_temp.a521_id(47),pg_temp.a521_id(30));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.a521_id(42),pg_temp.a521_id(47),1,'human_edit',1,repeat('c',64),'{}',pg_temp.a521_id(10));
insert into app.company_brains(id,company_id) values(pg_temp.a521_id(48),pg_temp.a521_id(20));
insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.a521_id(43),pg_temp.a521_id(48),1,'human_edit',1,repeat('d',64),'{}',pg_temp.a521_id(10));
insert into app.strategies(id,role_id,company_id)
values(pg_temp.a521_id(45),pg_temp.a521_id(30),pg_temp.a521_id(20));
insert into app.strategy_versions(id,strategy_id,role_id,company_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,criteria_display_text,schema_version,
  content_checksum,created_by_member_id,change_reason)
values(pg_temp.a521_id(41),pg_temp.a521_id(45),pg_temp.a521_id(30),pg_temp.a521_id(20),1,
  'human_edit',pg_temp.a521_id(42),'{}','Synthetic filters','Synthetic criteria',1,repeat('a',64),
  pg_temp.a521_id(10),'A5-21 fixture');
insert into app.strategy_approvals(id,strategy_version_id,strategy_id,role_id,company_id,
  strategy_content_checksum,approved_by_member_id,approved_at,approval_schema_version)
values(pg_temp.a521_id(46),pg_temp.a521_id(41),pg_temp.a521_id(45),pg_temp.a521_id(30),
  pg_temp.a521_id(20),repeat('a',64),pg_temp.a521_id(10),now(),2);
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
  payload_schema_version,idempotency_key,correlation_id,status,published_at)
values(pg_temp.a521_id(49),'sourcing_run',pg_temp.a521_id(40),
  'provena/sourcing-run.execute.requested.v1','{}',1,'a521-initial-run',pg_temp.a521_id(60),
  'succeeded',now());
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
  idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id,completed_at)
values(pg_temp.a521_id(44),'execute-sourcing-run-v1','bulk','sourcing_run',pg_temp.a521_id(40),
  'succeeded',1,'a521-run-job',pg_catalog.jsonb_build_object('companyId',pg_temp.a521_id(20),
    'roleId',pg_temp.a521_id(30),'sourcingRunId',pg_temp.a521_id(40)),
  pg_temp.a521_id(60),'sourcing_run_initial',pg_temp.a521_id(49),now());
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id,started_at,completed_at,
  returned_count,net_new_count)
values(pg_temp.a521_id(40),pg_temp.a521_id(30),1,'crust_search',pg_temp.a521_id(41),pg_temp.a521_id(42),
  pg_temp.a521_id(43),100,'completed',pg_temp.a521_id(10),now(),now(),4,4);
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
  pg_temp.a521_id(44),pg_temp.a521_id(40),pg_temp.a521_id(30),pg_temp.a521_id(20),pg_temp.a521_id(45),
  pg_temp.a521_id(41),pg_temp.a521_id(46),repeat('a',64),repeat('b',64),0,
  pg_temp.a521_id(47),pg_temp.a521_id(42),repeat('c',64),0,
  pg_temp.a521_id(48),pg_temp.a521_id(43),repeat('d',64),0,
  pg_temp.a521_id(10),pg_temp.a521_id(49),1,1,1,1,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-12-v5',17600,3000,3000,0,1,1,17600,17600
);

-- Persons 1..4 are eligible and stage-1 scored 80, 60, 40 and 90. Person 2 is
-- suppressed now and person 4 has no LinkedIn profile URL.
insert into app.people(id,full_name)
select pg_temp.a521_id(1000+n),'A5-21 Person '||n from pg_catalog.generate_series(1,4) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.a521_id(2000+n),pg_temp.a521_id(1000+n),2,'A5-21 Person '||n,
  pg_catalog.jsonb_build_object(
    'providerPersonId',pg_temp.a521_evidence('basic_profile.crustdata_person_id',pg_catalog.to_jsonb(9100+n)),
    'professionalNetworkProfileUrl',pg_temp.a521_evidence('social_handles.profile_url',
      case when n<>4 then pg_catalog.to_jsonb('https://www.linkedin.com/in/a521-person-'||n) end)),
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
select pg_temp.a521_id(4000+n),pg_temp.a521_id(30),pg_temp.a521_id(1000+n),pg_temp.a521_id(4100+n),now()
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,
  to_state,actor_kind,source_type,occurred_at)
select pg_temp.a521_id(4100+n),pg_temp.a521_id(4000+n),1,pg_temp.a521_id(30),pg_temp.a521_id(20),
  'surfaced','system','pgtap-a521-surface',now()
from pg_catalog.generate_series(1,4) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,review_disposition,contact_safety_check_id)
select pg_temp.a521_id(3000+n),pg_temp.a521_id(40),pg_temp.a521_id(30),pg_temp.a521_id(41),
  pg_temp.a521_id(1000+n),pg_temp.a521_id(4000+n),pg_temp.a521_id(2000+n),n,true,'eligible','pending',
  pg_temp.a521_id(5000+n)
from pg_catalog.generate_series(1,4) series(n);
insert into app.contact_safety_checks(id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,sourcing_run_result_id)
select pg_temp.a521_id(5000+n),pg_temp.a521_id(20),pg_temp.a521_id(1000+n),pg_temp.a521_id(4000+n),
  pg_temp.a521_id(30),'surface','allowed','[]',now(),pg_catalog.gen_random_uuid(),pg_temp.a521_id(3000+n)
from pg_catalog.generate_series(1,4) series(n);
insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,evidence_stage)
select pg_temp.a521_id(6000+n),pg_temp.a521_id(3000+n),pg_temp.a521_id(30),pg_temp.a521_id(1000+n),
  pg_temp.a521_id(4000+n),pg_temp.a521_id(41),pg_temp.a521_id(2000+n),pg_catalog.gen_random_uuid(),
  score.value,case when score.value>=80 then 1 when score.value>=50 then 2 else 3 end,
  'A5-21 synthetic reason.',1,1
from pg_catalog.generate_series(1,4) series(n)
cross join lateral (select (array[80,60,40,90])[n]::numeric value) score;
update app.sourcing_run_results set accepted_evaluation_id=pg_temp.a521_id(6000+provider_rank)
  where sourcing_run_id=pg_temp.a521_id(40);
insert into app.sourcing_evaluation_work_items(id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,
  person_id,candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,work_generation,status,
  scoring_policy_version,thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,correlation_id,
  accepted_evaluation_id,completed_at,registered_completion_revision,evidence_stage)
select pg_temp.a521_id(7000+n),pg_temp.a521_id(3000+n),pg_temp.a521_id(40),pg_temp.a521_id(30),
  pg_temp.a521_id(20),pg_temp.a521_id(1000+n),pg_temp.a521_id(4000+n),pg_temp.a521_id(2000+n),
  pg_temp.a521_id(41),pg_temp.a521_id(5000+n),1,'succeeded',2,1,'openai-gpt-5.6-terra-2026-09-12-v5',176,
  pg_catalog.gen_random_uuid(),pg_temp.a521_id(6000+n),now(),1,1
from pg_catalog.generate_series(1,4) series(n);
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,
  created_by_actor_kind,created_by_member_id)
values(pg_temp.a521_id(50),pg_temp.a521_id(20),pg_temp.a521_id(1002),'manual','a521_fixture',
  'member',pg_temp.a521_id(10));

reset role;
reset session_replication_role;
set local role provena_migrator;

select ok(private.role_marks_engineering(pg_temp.a521_id(30),pg_temp.a521_id(42))
  and not private.role_marks_engineering(pg_temp.a521_id(31),pg_temp.a521_id(42)),
  'the engineering classifier reads the Role title');
select throws_ok($sql$insert into app.sourcing_evaluation_work_items(sourcing_run_result_id,sourcing_run_id,
    role_id,company_id,person_id,candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,
    scoring_policy_version,thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
    correlation_id,evidence_stage)
  values('77210000-0000-4000-8000-000000003004','77210000-0000-4000-8000-000000000040',
    '77210000-0000-4000-8000-000000000030','77210000-0000-4000-8000-000000000020',
    '77210000-0000-4000-8000-000000001004','77210000-0000-4000-8000-000000004004',
    '77210000-0000-4000-8000-000000002004','77210000-0000-4000-8000-000000000041',
    '77210000-0000-4000-8000-000000005004',2,1,'openai-gpt-5.6-terra-2026-09-12-v5',176,
    gen_random_uuid(),2)$sql$,
  '23514','Candidate-scoring evidence stage provenance is invalid.',
  'stage-2 scoring cannot read a search snapshot');
select throws_ok($sql$insert into app.sourcing_provider_attempts(provider_connection_id,endpoint,work_kind,work_id,
    sourcing_run_id,generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    claim_token,permit_id,lease_expires_at)
  values(gen_random_uuid(),'profile','enrichment',gen_random_uuid(),'77210000-0000-4000-8000-000000000040',
    1,1,'enrichment-run-scoped',repeat('0',64),1,1000,gen_random_uuid(),gen_random_uuid(),
    now()+interval '1 minute')$sql$,
  '23514',null,'an enrichment attempt never names the Run Search column');
select throws_ok($sql$insert into app.sourcing_provider_attempts(provider_connection_id,endpoint,work_kind,work_id,
    generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    claim_token,permit_id,lease_expires_at)
  values(gen_random_uuid(),'profile','enrichment',gen_random_uuid(),1,2,'enrichment-wrong-number',
    repeat('0',64),1,1000,gen_random_uuid(),gen_random_uuid(),now()+interval '1 minute')$sql$,
  '23514',null,'an enrichment attempt number equals its work generation');

select is((select pg_catalog.array_agg(sourcing_run_result_id order by selection_rank)
    from private.select_sourcing_enrichment_candidates(pg_temp.a521_id(40),5)),
  array[pg_temp.a521_id(3001),pg_temp.a521_id(3003)],
  'selection skips suppressed and URL-less results and ranks by score x receptivity');
select is((select pg_catalog.array_agg(sourcing_run_result_id order by selection_rank)
    from private.select_sourcing_enrichment_candidates(pg_temp.a521_id(40),1)),
  array[pg_temp.a521_id(3001)],'selection is capped at K');

reset role;
set local role provena_worker;
select private.request_sourcing_run_enrichment(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_before_signals \gset
reset role;
set local role provena_migrator;
select is(:'a521_before_signals'::jsonb->>'outcome','not_ready',
  'the automatic request waits until receptivity signals settle');
select ok(not exists(select 1 from app.outbox_events
    where aggregate_id=pg_temp.a521_id(40) and event_type='provena/sourcing-run.enrich.requested.v1'),
  'a completed Run without signals appends no enrichment request');
insert into app.candidate_signal_evaluations(sourcing_run_result_id,sourcing_run_id,person_id,
  profile_snapshot_id,signal_policy_id,policy_checksum,signals_schema_version,as_of_date_utc,
  signals_json,receptivity_score,signal_coverage_bp,inputs_json,correlation_id)
select pg_temp.a521_id(3000+n),pg_temp.a521_id(40),pg_temp.a521_id(1000+n),pg_temp.a521_id(2000+n),
  'candidate-signals-2026-09-12-v2','72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502',
  1,current_date,signals.value,40,private.candidate_signal_coverage_bp(signals.value),
  '{"schemaVersion":1,"employerFacts":"incomplete","companyEvents":"loaded","retrievalFlags":"incomplete"}',
  pg_temp.a521_id(60)
from pg_catalog.generate_series(1,4) series(n)
cross join lateral (select pg_catalog.jsonb_build_object('schemaVersion',1,
    'flags',(select pg_catalog.jsonb_object_agg(flag_key,'not_met')
      from pg_catalog.unnest(private.candidate_signal_flag_keys()) flag_key),
    'measures',pg_catalog.jsonb_build_object('company_tenure_months',null,
      'current_role_tenure_months',null)) value) signals
where n<>2;
reset role;
set local role provena_worker;
select private.request_sourcing_run_enrichment(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_after_signals \gset
reset role;
set local role provena_migrator;
select is(:'a521_after_signals'::jsonb->>'outcome','requested',
  'the request offered after the signal steps appends the event');
select private.request_automatic_sourcing_enrichment(pg_temp.a521_id(40),pg_temp.a521_id(60));
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.a521_id(40) and event_type='provena/sourcing-run.enrich.requested.v1'
      and causation_id is null),
  1,'a completed Run receives exactly one automatic IDs-only enrichment request');
select id as a521_event from app.outbox_events
  where aggregate_id=pg_temp.a521_id(40) and event_type='provena/sourcing-run.enrich.requested.v1' \gset
reset role;

set local role provena_worker;
select private.register_sourcing_enrichment_work(pg_temp.a521_id(40),:'a521_event',pg_temp.a521_id(60)) as a521_registered \gset
select private.register_sourcing_enrichment_work(pg_temp.a521_id(40),:'a521_event',pg_temp.a521_id(60)) as a521_replayed \gset
select private.reconcile_sourcing_run(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_open \gset
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_no_proof \gset
reset role;

select is(:'a521_registered'::jsonb->>'outcome','registered','the automatic request registers the top K');
select is((:'a521_registered'::jsonb->>'completionRevision')::integer,2,
  'registration reopens the Run under a new completion revision');
select ok((select status='evaluating' and completion_revision=2 and completed_at is null
    from app.sourcing_runs where id=pg_temp.a521_id(40)),
  'the completed Run is evaluating again');
select is((select pg_catalog.array_agg(sourcing_run_result_id order by selection_rank)
    from app.sourcing_enrichment_work_items where sourcing_run_id=pg_temp.a521_id(40)),
  array[pg_temp.a521_id(3001),pg_temp.a521_id(3003)],'the frozen items follow the selection order');
select is(:'a521_replayed'::jsonb->>'outcome','replayed','registration replays without new items');
select is(:'a521_open'::jsonb->>'status','evaluating','pending enrichment keeps the Run open');
select is(:'a521_no_proof'::jsonb->>'outcome','capability_unavailable',
  'no profile-enrich account proof means no paid call is admitted');
select ok(not exists(select 1 from app.sourcing_provider_attempts where work_kind='enrichment'),
  'a refused admission writes no attempt');

set local role provena_migrator;
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,
  capabilities_json,config_json)
values(pg_temp.a521_id(70),'crust','global','global','Synthetic enrichment proof','connected',
  pg_catalog.transaction_timestamp(),'{}',
  pg_catalog.jsonb_build_object('sourcingProfileAdmissionV1',pg_catalog.jsonb_build_object(
    'schemaVersion',1,'apiVersion','2025-11-01',
    'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()-interval '1 second'),
    'expiresAt',private.enrichment_timestamp(pg_catalog.clock_timestamp()+interval '10 minutes'),
    'endpointGranted',true,'fields','[]'::jsonb,'creditsRemaining',100,
    'effectiveRateLimitRpm',15,'tokenLimitRpm',null)));
select pg_catalog.jsonb_build_object(
  'schemaVersion',2,'apiVersion','2025-11-01','evidenceScope','profile_enrich',
  'providerPersonId',pg_temp.a521_evidence('basic_profile.crustdata_person_id','9101'::jsonb),
  'professionalNetworkProfileUrl',pg_temp.a521_evidence('social_handles.profile_url',
    '"https://www.linkedin.com/in/a521-person-1"'::jsonb),
  'fullName',pg_temp.a521_evidence('basic_profile.name','"A5-21 Person 1"'::jsonb),
  'firstName',pg_temp.a521_evidence('basic_profile.first_name',null),
  'lastName',pg_temp.a521_evidence('basic_profile.last_name',null),
  'headline',pg_temp.a521_evidence('basic_profile.headline','"Software Engineer"'::jsonb),
  'profileSummary',pg_temp.a521_evidence('basic_profile.summary',null),
  'photoUrl',pg_temp.a521_evidence('professional_network.profile_picture_permalink',null),
  'location',pg_catalog.jsonb_build_object(
    'raw',pg_temp.a521_evidence('basic_profile.location_raw',null),
    'city',pg_temp.a521_evidence('basic_profile.location_city',null),
    'region',pg_temp.a521_evidence('basic_profile.location_region',null),
    'country',pg_temp.a521_evidence('basic_profile.location_country',null)),
  'currentEmployment','[]'::jsonb,'pastEmployment','[]'::jsonb,'education','[]'::jsonb,
  'collectionEvidence',pg_catalog.jsonb_build_object(
    'currentEmployment','{"originalCount":0,"retainedCount":0,"truncated":false}'::jsonb,
    'pastEmployment','{"originalCount":0,"retainedCount":0,"truncated":false}'::jsonb,
    'education','{"originalCount":0,"retainedCount":0,"truncated":false}'::jsonb),
  'skills',pg_temp.a521_evidence('basic_profile.skills','["Go"]'::jsonb),
  'honors',pg_temp.a521_evidence('basic_profile.honors',null),
  'certifications',pg_temp.a521_evidence('basic_profile.certifications',null),
  'profileUpdatedAt',pg_temp.a521_evidence('basic_profile.profile_updated_at',null),
  'profileRanking',pg_temp.a521_evidence('basic_profile.profile_ranking',null),
  'normalizedTitle',pg_temp.a521_evidence('basic_profile.normalized_title',null)) as a521_snapshot \gset
select pg_catalog.jsonb_build_object('contentChecksum',
    private.strategy_sha256(private.strategy_canonical_json(:'a521_snapshot'::jsonb)),
    'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()),
    'snapshot',:'a521_snapshot'::jsonb) as a521_record \gset
select ok(private.sourcing_search_profile_record_valid(:'a521_record'::jsonb),
  'a thin profile-enrich snapshot record validates');
select ok(not private.sourcing_search_profile_record_valid(pg_catalog.jsonb_build_object(
    'contentChecksum',private.strategy_sha256(private.strategy_canonical_json(
      (:'a521_snapshot'::jsonb||'{"evidenceScope":"search"}'::jsonb)
        ||'{"devPlatform":{"availability":"absent","sourceFieldId":"basic_profile.dev_platform","truncation":null,"value":null}}'::jsonb)),
    'observedAt',private.enrichment_timestamp(pg_catalog.transaction_timestamp()),
    'snapshot',(:'a521_snapshot'::jsonb||'{"evidenceScope":"search"}'::jsonb)
      ||'{"devPlatform":{"availability":"absent","sourceFieldId":"basic_profile.dev_platform","truncation":null,"value":null}}'::jsonb)),
  'only a profile-enrich snapshot may carry GitHub evidence');
reset role;

set local role provena_worker;
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_first \gset
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_while_calling \gset
reset role;

select is(:'a521_first'::jsonb->>'outcome','calling','a fresh proof admits one Person Enrich call');
select is(:'a521_first'::jsonb->>'phase','profile','the profile call comes first');
select is(:'a521_first'::jsonb->>'profileUrl','https://www.linkedin.com/in/a521-person-1',
  'the top-ranked result is enriched first');
select is((:'a521_first'::jsonb->>'expectedProviderPersonId')::bigint,9101::bigint,
  'admission names the Search identity the enriched profile must match');
select is((:'a521_first'::jsonb->>'maxCreditsMilli')::integer,1000,'a profile call reserves one credit');
select ok((select state='calling' and endpoint='profile' and work_kind='enrichment' and sourcing_run_id is null
    and request_cardinality=1 and generation=1 and attempt_number=1 and possible_dispatch_at is not null
    from app.sourcing_provider_attempts where id=(:'a521_first'::jsonb->>'attemptId')::uuid),
  'the calling transition is committed before HTTP on the profile endpoint');
select ok((select permit_id is not null from app.sourcing_endpoint_call_gates where endpoint='profile'),
  'the profile endpoint permit is held for the call');
select is(:'a521_while_calling'::jsonb->>'outcome','wait','a second admission waits instead of dispatching again');

set local role provena_worker;
select private.settle_sourcing_enrichment_call((:'a521_first'::jsonb->>'attemptId')::uuid,pg_temp.a521_id(999),
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',1000,
    'providerRequestId',null,'retryAfterMs',null,'responseChecksum',repeat('6',64),'matchStatus','not_found',
    'snapshotRecord',null,'devPlatformEvidence',null)) as a521_wrong_claim \gset
select private.settle_sourcing_enrichment_call((:'a521_first'::jsonb->>'attemptId')::uuid,
  (:'a521_first'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode','provider_timeout',
    'creditsUsedMilli',1000,'providerRequestId',null,'retryAfterMs',null,'responseChecksum',null,
    'matchStatus',null,'snapshotRecord',null,'devPlatformEvidence',null)) as a521_invalid \gset
select private.settle_sourcing_enrichment_call((:'a521_first'::jsonb->>'attemptId')::uuid,
  (:'a521_first'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',1000,
    'providerRequestId','synthetic-request-1','retryAfterMs',null,'responseChecksum',repeat('7',64),
    'matchStatus','matched','snapshotRecord',:'a521_record'::jsonb,'devPlatformEvidence',null)) as a521_settled \gset
select private.settle_sourcing_enrichment_call((:'a521_first'::jsonb->>'attemptId')::uuid,
  (:'a521_first'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',1000,
    'providerRequestId',null,'retryAfterMs',null,'responseChecksum',repeat('7',64),'matchStatus','not_found',
    'snapshotRecord',null,'devPlatformEvidence',null)) as a521_replay \gset
reset role;

select is(:'a521_wrong_claim'::jsonb->>'outcome','stale','a wrong claim token cannot settle the call');
select is(:'a521_invalid'::jsonb->>'outcome','invalid_result','an inconsistent result shape is refused');
select is(:'a521_settled'::jsonb->>'itemState','loaded','the matched enriched profile is stored');
select is(:'a521_settled'::jsonb->>'stage2','awaiting_dev_platform',
  'a thin engineering profile waits for its GitHub follow-up');
select is(:'a521_replay'::jsonb->>'outcome','already_settled','settlement is not applied twice');
select ok((select snapshot_row.evidence_scope::text='profile_enrich' and snapshot_row.profile_schema_version=2
    from app.sourcing_enrichment_work_items item_row
    join app.person_profile_snapshots snapshot_row on snapshot_row.id=item_row.enriched_profile_snapshot_id
    where item_row.sourcing_run_result_id=pg_temp.a521_id(3001) and item_row.phase='profile'),
  'the enriched snapshot is stored as professional schema 2 in profile-enrich scope');
select ok((select state='pending' and source='automatic' and selection_rank is null
    and base_profile_snapshot_id=(select enriched_profile_snapshot_id from app.sourcing_enrichment_work_items
      where sourcing_run_result_id=pg_temp.a521_id(3001) and phase='profile')
    from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=pg_temp.a521_id(3001) and phase='dev_platform'),
  'the GitHub follow-up builds on the enriched snapshot');
select ok((select usage_outcome='known' and credits_used_milli=1000 and provider_request_id='synthetic-request-1'
    from app.sourcing_provider_attempts where id=(:'a521_first'::jsonb->>'attemptId')::uuid)
  and (select permit_id is null from app.sourcing_endpoint_call_gates where endpoint='profile')
  and (select status='completed' from app.idempotency_records where scope='provider_effect:crust'
    and idempotency_key='v1|enrichment|'||(:'a521_first'::jsonb->>'attemptId')),
  'usage is retained, the permit released and the provider effect completed');

set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='profile';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_second \gset
select private.settle_sourcing_enrichment_call((:'a521_second'::jsonb->>'attemptId')::uuid,
  (:'a521_second'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','ambiguous','dispatched',true,'errorCode','provider_timeout',
    'creditsUsedMilli',null,'providerRequestId',null,'retryAfterMs',null,'responseChecksum',null,
    'matchStatus',null,'snapshotRecord',null,'devPlatformEvidence',null)) as a521_ambiguous \gset
reset role;
select is(:'a521_second'::jsonb->>'profileUrl','https://www.linkedin.com/in/a521-person-3',
  'profile calls precede GitHub follow-ups');
select is(:'a521_ambiguous'::jsonb->>'itemState','unknown','an ambiguous call is terminal unknown');
select ok((select stage_2_state='not_registered' from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=pg_temp.a521_id(3003) and phase='profile'),
  'an unknown profile call registers no stage-2 scoring');

set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='profile';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_third \gset
select private.settle_sourcing_enrichment_call((:'a521_third'::jsonb->>'attemptId')::uuid,
  (:'a521_third'::jsonb->>'claimToken')::uuid,
  pg_catalog.jsonb_build_object('outcome','accepted','dispatched',true,'errorCode',null,'creditsUsedMilli',2000,
    'providerRequestId',null,'retryAfterMs',null,'responseChecksum',repeat('8',64),'matchStatus','matched',
    'snapshotRecord',null,'devPlatformEvidence',
    '{"availability":"present","sourceFieldId":"basic_profile.dev_platform","truncation":null,"value":{"lastPushedOn":"2026-08-30","maximumRepositoryStars":40,"platform":"github","primaryLanguages":["Go"],"repositoryCount":3,"topRepositories":[{"description":"Event log toolkit","language":"Go","stars":40,"topics":["kafka"]}],"totalStars":44}}'::jsonb)) as a521_github \gset
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_complete \gset
select private.reconcile_sourcing_run(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_scoring_open \gset
reset role;

select is(:'a521_third'::jsonb->>'phase','dev_platform','the GitHub follow-up is admitted last');
select is((:'a521_third'::jsonb->>'maxCreditsMilli')::integer,2000,'a GitHub call reserves two credits');
select is(:'a521_github'::jsonb->>'stage2','registered','GitHub evidence registers stage-2 scoring');
select ok((select work_row.evidence_stage=2 and work_row.registered_completion_revision=2
    and work_row.status in ('awaiting_prompt','pending') and work_row.reserved_scoring_milli_credits=176
    and snapshot_row.evidence_scope::text='profile_enrich'
    and snapshot_row.profile_json#>>'{devPlatform,availability}'='present'
    from app.sourcing_evaluation_work_items work_row
    join app.person_profile_snapshots snapshot_row on snapshot_row.id=work_row.profile_snapshot_id
    where work_row.sourcing_run_result_id=pg_temp.a521_id(3001) and work_row.evidence_stage=2),
  'stage-2 scoring reads the enriched snapshot carrying GitHub evidence under the new revision');
select ok((select stage_2_state='registered' and stage_2_work_item_id is not null
    from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=pg_temp.a521_id(3001) and phase='profile'),
  'the profile item records the stage-2 registration');
select is(:'a521_complete'::jsonb->>'outcome','complete','nothing remains to admit');
select is(:'a521_complete'::jsonb->'counts',
  '{"items":3,"pending":0,"calling":0,"loaded":2,"notFound":0,"redacted":0,"failed":1,"skipped":0,"cancelled":0,"stage2Registered":1,"stage2Unavailable":0}'::jsonb,
  'counts partition loaded, unknown and registered items');
select is(:'a521_scoring_open'::jsonb->>'status','evaluating','pending stage-2 scoring keeps the Run open');

-- Settle stage 2 directly; the scoring fence itself is covered by its own suite.
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,evidence_stage)
select pg_temp.a521_id(6101),work_row.sourcing_run_result_id,work_row.role_id,work_row.person_id,
  work_row.candidacy_id,work_row.strategy_version_id,work_row.profile_snapshot_id,pg_catalog.gen_random_uuid(),
  92,1,'A5-21 synthetic enriched reason.',1,2
from app.sourcing_evaluation_work_items work_row
where work_row.sourcing_run_result_id=pg_temp.a521_id(3001) and work_row.evidence_stage=2;
update app.sourcing_run_results set accepted_evaluation_id=pg_temp.a521_id(6101)
  where id=pg_temp.a521_id(3001);
update app.sourcing_evaluation_work_items set status='succeeded',accepted_evaluation_id=pg_temp.a521_id(6101),
  completed_at=now(),lock_version=lock_version+1
  where sourcing_run_result_id=pg_temp.a521_id(3001) and evidence_stage=2;
reset role;
reset session_replication_role;

set local role provena_migrator;
select is(private.sourcing_run_counts_snapshot(pg_temp.a521_id(40))->'scoring',
  '{"pending":0,"processing":0,"succeeded":4,"failed":0,"deadLettered":0,"cancelled":0}'::jsonb,
  'terminal scoring counts stay per result');
select is(array[(private.sourcing_run_counts_snapshot(pg_temp.a521_id(40))->>'tier1')::integer,
    (private.sourcing_run_counts_snapshot(pg_temp.a521_id(40))->>'tier2')::integer,
    (private.sourcing_run_counts_snapshot(pg_temp.a521_id(40))->>'tier3')::integer],
  array[2,1,1],'tiers read accepted evaluations, including the enriched one');
reset role;

set local role provena_worker;
select private.reconcile_sourcing_run(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_completed \gset
reset role;
select is(:'a521_completed'::jsonb->>'status','completed','the Run completes once stage 2 settles');
select ok((select enriched_count=1 and tier_1_count=2 and scoring_succeeded_count=4
    from app.sourcing_run_completion_revisions
    where sourcing_run_id=pg_temp.a521_id(40) and completion_revision=2),
  'the completion revision records the enriched accepted evaluation');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.a521_id(40) and event_type='provena/sourcing-run.enrich.requested.v1'),
  1,'completing again appends no second automatic request');

set local role provena_web;
select private.load_sourcing_run_results_page(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),1,'fit') as a521_page \gset
reset role;
select is((:'a521_page'::jsonb#>>'{page,summary,stage2ScoredCount}')::integer,1,
  'the results summary counts Stage-2 accepted evaluations');
select is((:'a521_page'::jsonb#>>'{page,summary,enrichedProfileCount}')::integer,1,
  'the results summary counts loaded enriched profiles separately, never the GitHub follow-up');
select ok(not (:'a521_page'::jsonb#>'{page,summary}') ? 'enrichedCount',
  'the ambiguous enriched count is no longer returned');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(:'a521_page'::jsonb#>'{page,rows}') row_json(value)
    where row_json.value->>'id'=pg_temp.a521_id(3001)::text
      and row_json.value#>>'{evaluation,evidenceStage}'='2'
      and row_json.value#>>'{enrichment,state}'='loaded'
      and row_json.value#>>'{enrichment,devPlatformState}'='loaded'
      and row_json.value#>>'{enrichment,stage2Status}'='succeeded'
      and row_json.value#>>'{enrichment,enrichedProfileSnapshot,devPlatform,availability}'='present'
      and row_json.value#>>'{enrichment,request,reason}'='already_enriched'),
  'an enriched row shows its stage, state and enriched evidence');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(:'a521_page'::jsonb#>'{page,rows}') row_json(value)
    where row_json.value->>'id'=pg_temp.a521_id(3003)::text
      and row_json.value#>>'{enrichment,state}'='unknown'
      and row_json.value#>>'{enrichment,request,available}'='true'
      and row_json.value#>>'{enrichment,request,generation}'='2'
      and row_json.value#>>'{enrichment,request,priceMilliCredits}'='3000'
      and row_json.value#>>'{enrichment,request,scoringReservationMilliUsd}'='176'),
  'an unknown enrichment offers one server-priced replacement');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(:'a521_page'::jsonb#>'{page,rows}') row_json(value)
    where row_json.value->>'id'=pg_temp.a521_id(3002)::text
      and row_json.value#>>'{enrichment,request,reason}'='suppressed')
  and exists(select 1 from pg_catalog.jsonb_array_elements(:'a521_page'::jsonb#>'{page,rows}') row_json(value)
    where row_json.value->>'id'=pg_temp.a521_id(3004)::text
      and row_json.value#>>'{enrichment,request,reason}'='not_eligible'),
  'suppressed and URL-less results are not offered');

set local role provena_web;
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(999),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),3000,176,pg_temp.a521_id(80),pg_temp.a521_id(81)) as a521_forbidden \gset
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3002),3000,176,pg_temp.a521_id(82),pg_temp.a521_id(81)) as a521_suppressed \gset
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),1000,176,pg_temp.a521_id(83),pg_temp.a521_id(81)) as a521_price_changed \gset
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),3000,176,pg_temp.a521_id(84),pg_temp.a521_id(81)) as a521_requested \gset
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),3000,176,pg_temp.a521_id(84),pg_temp.a521_id(81)) as a521_request_replayed \gset
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),3000,176,pg_temp.a521_id(85),pg_temp.a521_id(81)) as a521_run_active \gset
reset role;

select is(:'a521_forbidden'::jsonb->>'outcome','forbidden','an inactive or mismatched actor is refused');
select is(:'a521_suppressed'::jsonb->>'outcome','suppressed','a suppressed Person cannot be enriched');
select is(:'a521_price_changed'::jsonb->>'outcome','price_changed','a stale price is refused');
select is(:'a521_requested'::jsonb->>'outcome','requested','the exact server price is accepted');
select is((:'a521_requested'::jsonb->>'generation')::integer,2,'the request is the one replacement');
select is((:'a521_requested'::jsonb->>'completionRevision')::integer,3,'the request reopens the Run again');
select is(:'a521_request_replayed'::jsonb->>'outcome','replayed','the same idempotency key replays');
select is(:'a521_run_active'::jsonb->>'outcome','run_active','no second request while the Run is evaluating');
select ok((select item_row.state='pending' and item_row.generation=2 and item_row.authorization_id=auth_row.id
    and auth_row.enrichment_increment_milli_credits=3000 and auth_row.scoring_increment_milli_usd=176
    and event_row.causation_id=auth_row.id
    from app.sourcing_enrichment_work_items item_row
    join app.sourcing_enrichment_authorizations auth_row on auth_row.sourcing_run_result_id=item_row.sourcing_run_result_id
    join app.outbox_events event_row on event_row.id=auth_row.outbox_event_id
    where item_row.sourcing_run_result_id=pg_temp.a521_id(3003) and item_row.phase='profile'),
  'authorization, replacement work and the IDs-only event commit together');

set local role provena_migrator;
update app.sourcing_endpoint_call_gates set next_allowed_at=pg_catalog.transaction_timestamp() where endpoint='profile';
update app.crust_token_rate_gate set next_allowed_at=pg_catalog.transaction_timestamp(),cooldown_until=null where singleton;
reset role;
set local role provena_worker;
select private.admit_sourcing_enrichment_call(pg_temp.a521_id(40),true,pg_temp.a521_id(60)) as a521_replacement \gset
reset role;
select is((:'a521_replacement'::jsonb->>'generation')::integer,2,'the replacement dispatches as generation 2');

set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_provider_attempts set created_at=pg_catalog.transaction_timestamp()-interval '10 minutes',
  possible_dispatch_at=pg_catalog.transaction_timestamp()-interval '10 minutes',
  lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second'
  where work_kind='enrichment';
update app.sourcing_enrichment_work_items set created_at=pg_catalog.clock_timestamp()-interval '11 minutes',
  updated_at=pg_catalog.clock_timestamp()-interval '10 minutes'
  where sourcing_run_id=pg_temp.a521_id(40) and completed_at is null;
update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
  claim_token=null,acquired_at=null,expires_at=null where endpoint='profile';
reset role;
reset session_replication_role;

set local role provena_worker;
select private.recover_sourcing_enrichment_work(25,pg_temp.a521_id(60)) as a521_recovered \gset
select private.skip_sourcing_enrichment_work(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_skipped \gset
select private.reconcile_sourcing_run(pg_temp.a521_id(40),pg_temp.a521_id(60)) as a521_after_recovery \gset
reset role;
select is((:'a521_recovered'::jsonb->>'expiredCallingCount')::integer,1,
  'recovery turns the expired possible dispatch into terminal unknown');
select ok((select state='unknown' and error_code='provider_call_ambiguous' from app.sourcing_enrichment_work_items
    where sourcing_run_result_id=pg_temp.a521_id(3003) and phase='profile'),
  'the expired replacement is never offered again');
select is(:'a521_skipped'::jsonb->>'outcome','skipped','skipping with nothing pending is a no-op');
select is(:'a521_after_recovery'::jsonb->>'status','completed','the Run completes after recovery');

set local role provena_web;
select private.request_candidate_enrichment(pg_temp.a521_id(10),pg_temp.a521_id(1),pg_temp.a521_id(30),
  pg_temp.a521_id(40),pg_temp.a521_id(3003),3000,176,pg_temp.a521_id(86),pg_temp.a521_id(81)) as a521_exhausted \gset
reset role;
select is(:'a521_exhausted'::jsonb->>'outcome','replacement_exhausted','only one replacement is ever authorized');

select * from finish();
rollback;
