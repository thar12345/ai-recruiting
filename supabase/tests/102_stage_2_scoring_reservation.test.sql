-- PRO-217: a Stage-2 scoring claim under cost policy v6 reserves the Stage-2
-- amount, and pending Stage-2 work registered with the Stage-1 amount becomes
-- claimable within the Run's Stage-2 ceiling. Synthetic identifiers only; no
-- provider or network operation.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.p217_id(n integer)
returns uuid language sql immutable as $function$
  select ('99217000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.p217_evidence(p_field text,p_value jsonb)
returns jsonb language sql immutable as $function$
  select case when p_value is null
    then pg_catalog.jsonb_build_object('availability','absent','sourceFieldId',p_field,
      'truncation',null,'value',null)
    else pg_catalog.jsonb_build_object('availability','present','sourceFieldId',p_field,
      'truncation',null,'value',p_value) end
$function$;

-- A version-2 manifest for one work item, with no professional evidence.
create function pg_temp.p217_manifest(p_work_item_id uuid)
returns jsonb language sql stable as $function$
  with work as (
    select work_row.*,snapshot_row.content_checksum
    from app.sourcing_evaluation_work_items work_row
    join app.person_profile_snapshots snapshot_row
      on snapshot_row.id=work_row.profile_snapshot_id
    where work_row.id=p_work_item_id
  ), outer_shape as (
    select pg_catalog.jsonb_build_object(
      'schemaVersion',1,'profileSnapshotId',work.profile_snapshot_id,
      'profileContentChecksum',work.content_checksum,
      'strategyVersionId',work.strategy_version_id,'criteriaSchemaVersion',1,
      'evaluationInput',null::jsonb) value
    from work
  ), sizes as (
    select pg_catalog.octet_length(pg_catalog.convert_to(
        prompt_row.prompt_template,'UTF8')) prompt_bytes,
      pg_catalog.octet_length(pg_catalog.convert_to(
        private.strategy_canonical_json(outer_shape.value),'UTF8'))-4 manifest_bytes
    from work
    join app.ai_prompt_versions prompt_row on prompt_row.id=work.scoring_prompt_version_id
    cross join outer_shape
  )
  select outer_shape.value||pg_catalog.jsonb_build_object(
    'evaluationInput',pg_catalog.jsonb_build_object(
      'schemaVersion',2,
      'criteria',private.sourcing_scoring_criteria_v2_json(p_work_item_id),
      'professionalEvidence','[]'::jsonb,
      'truncation',pg_catalog.jsonb_build_object(
        'completeEnvelopeMaximumUtf8Bytes',64000,
        'inputUtf8ByteMaximum',64000-sizes.prompt_bytes-sizes.manifest_bytes,
        'omittedCurrentEmploymentOrdinals','[]'::jsonb,
        'omittedEducationOrdinals','[]'::jsonb,
        'omittedPastEmploymentOrdinals','[]'::jsonb,
        'reservedManifestUtf8Bytes',sizes.manifest_bytes,
        'reservedPromptUtf8Bytes',sizes.prompt_bytes)))
  from outer_shape cross join sizes
$function$;

insert into auth.users(id) values(pg_temp.p217_id(1));
set local session_replication_role=replica;
set local role provena_migrator;

-- Cost policy v6 and its scorer prompt v5 are active for this test only.
update app.sourcing_scoring_cost_policies set retired_at=pg_catalog.clock_timestamp()
  where activated_at is not null and retired_at is null;
update app.sourcing_scoring_cost_policies
  set activated_at=pg_catalog.clock_timestamp(),retired_at=null
  where id='openai-gpt-5.6-terra-2026-09-13-v6';
update app.ai_prompt_versions set retired_at=pg_catalog.clock_timestamp()
  where capability='candidate_scoring' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions
  set activated_at=pg_catalog.clock_timestamp(),retired_at=null
  where id='a5080000-0000-4000-8000-000000000005';

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p217_id(10),pg_temp.p217_id(1),'pro217@example.test','PRO-217 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p217_id(20),'PRO-217 Company','pro217-company','UTC',pg_temp.p217_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id,activated_at)
values(pg_temp.p217_id(30),pg_temp.p217_id(20),'Senior Software Engineer','active','UTC',
  pg_temp.p217_id(10),now());
-- Claims update rows this transaction inserted, which rechecks their foreign
-- keys, so every parent the Run, job, work and enrichment rows name exists.
insert into app.role_brains(id,role_id) values(pg_temp.p217_id(63),pg_temp.p217_id(30));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.p217_id(52),pg_temp.p217_id(63),1,'human_edit',1,repeat('c',64),'{}',
  pg_temp.p217_id(10));
insert into app.company_brains(id,company_id) values(pg_temp.p217_id(64),pg_temp.p217_id(20));
insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.p217_id(56),pg_temp.p217_id(64),1,'human_edit',1,repeat('d',64),'{}',
  pg_temp.p217_id(10));
insert into app.strategies(id,role_id,company_id)
values(pg_temp.p217_id(51),pg_temp.p217_id(30),pg_temp.p217_id(20));
insert into app.strategy_versions(id,strategy_id,role_id,company_id,version_number,source,
  role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version,content_checksum)
values(pg_temp.p217_id(50),pg_temp.p217_id(51),pg_temp.p217_id(30),pg_temp.p217_id(20),1,
  'human_edit',pg_temp.p217_id(52),'{}','Synthetic filters','Synthetic criteria',
  'PRO-217 fixture',pg_temp.p217_id(10),1,repeat('a',64));
insert into app.strategy_approvals(id,strategy_version_id,strategy_id,role_id,company_id,
  strategy_content_checksum,approved_by_member_id,approved_at,approval_schema_version)
values(pg_temp.p217_id(62),pg_temp.p217_id(50),pg_temp.p217_id(51),pg_temp.p217_id(30),
  pg_temp.p217_id(20),repeat('a',64),pg_temp.p217_id(10),now(),2);
insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
  payload_schema_version,idempotency_key,correlation_id,status,published_at)
values(pg_temp.p217_id(65),'sourcing_run',pg_temp.p217_id(60),
  'provena/sourcing-run.execute.requested.v1','{}',1,'pro217-initial-run',pg_temp.p217_id(66),
  'succeeded',now());
insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
  idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id,completed_at)
values(pg_temp.p217_id(61),'execute-sourcing-run-v1','bulk','sourcing_run',pg_temp.p217_id(60),
  'succeeded',1,'pro217-run-job',pg_catalog.jsonb_build_object('companyId',pg_temp.p217_id(20),
    'roleId',pg_temp.p217_id(30),'sourcingRunId',pg_temp.p217_id(60)),
  pg_temp.p217_id(66),'sourcing_run_initial',pg_temp.p217_id(65),now());
insert into app.strategy_criteria(id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal)
values
  (pg_temp.p217_id(53),pg_temp.p217_id(50),'backend_title','Backend engineer title',
    'Holds a backend software engineer title.','positive','high',3,0),
  (pg_temp.p217_id(54),pg_temp.p217_id(50),'production_ownership','Production ownership',
    'Owned production systems.','positive','medium',2,1);

alter table app.sourcing_runs enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(id,role_id,run_number,source,strategy_version_id,
  role_brain_version_id,company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at)
values(pg_temp.p217_id(60),pg_temp.p217_id(30),1,'crust_search',pg_temp.p217_id(50),
  pg_temp.p217_id(52),pg_temp.p217_id(56),100,'evaluating',3,3,pg_temp.p217_id(10),now());
alter table app.sourcing_runs enable trigger sourcing_runs_pin_criterion_evidence;

-- The Run pins v6: 100 Stage-1 attempts at 176 and a Stage-2 ceiling of 60 x 224.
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
  authorized_scoring_ceiling_milli_usd,reserved_scoring_ceiling_milli_usd,
  stage_2_scoring_maximum_milli_usd
) values (
  pg_temp.p217_id(61),pg_temp.p217_id(60),pg_temp.p217_id(30),pg_temp.p217_id(20),
  pg_temp.p217_id(51),pg_temp.p217_id(50),pg_temp.p217_id(62),repeat('a',64),repeat('b',64),0,
  pg_temp.p217_id(63),pg_temp.p217_id(52),repeat('c',64),0,
  pg_temp.p217_id(64),pg_temp.p217_id(56),repeat('d',64),0,
  pg_temp.p217_id(10),pg_temp.p217_id(65),1,1,1,2,1,1,current_date,
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-13-v6',17600,3000,3000,0,1,1,17600,0,13440
);

-- Persons 1..3 were scored on Search evidence and then enriched.
insert into app.people(id,full_name)
select pg_temp.p217_id(1000+n),'PRO-217 Person '||n from pg_catalog.generate_series(1,3) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.p217_id(2000+n),pg_temp.p217_id(1000+n),2,'PRO-217 Person '||n,
  pg_catalog.jsonb_build_object(
    'providerPersonId',pg_temp.p217_evidence('basic_profile.crustdata_person_id',
      pg_catalog.to_jsonb(9300+n))),
  pg_catalog.lpad(n::text,64,'0'),now(),'search'
from pg_catalog.generate_series(1,3) series(n);
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope)
select pg_temp.p217_id(2100+n),pg_temp.p217_id(1000+n),2,'PRO-217 Person '||n,
  pg_catalog.jsonb_build_object(
    'schemaVersion',2,'apiVersion','2025-11-01','evidenceScope','profile_enrich',
    'headline',pg_temp.p217_evidence('basic_profile.headline','"Backend Software Engineer"'::jsonb)),
  pg_catalog.lpad((100+n)::text,64,'0'),now(),'profile_enrich'
from pg_catalog.generate_series(1,3) series(n);
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
select pg_temp.p217_id(4000+n),pg_temp.p217_id(30),pg_temp.p217_id(1000+n),
  pg_temp.p217_id(4100+n),now()
from pg_catalog.generate_series(1,3) series(n);
insert into app.contact_safety_checks(id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,sourcing_run_result_id)
select pg_temp.p217_id(5000+n),pg_temp.p217_id(20),pg_temp.p217_id(1000+n),
  pg_temp.p217_id(4000+n),pg_temp.p217_id(30),'surface','allowed','[]',now(),
  pg_catalog.gen_random_uuid(),pg_temp.p217_id(3000+n)
from pg_catalog.generate_series(1,3) series(n);
insert into app.sourcing_run_results(id,sourcing_run_id,role_id,strategy_version_id,person_id,
  candidacy_id,profile_snapshot_id,provider_rank,is_net_new,eligibility,review_disposition,
  contact_safety_check_id,accepted_evaluation_id)
select pg_temp.p217_id(3000+n),pg_temp.p217_id(60),pg_temp.p217_id(30),pg_temp.p217_id(50),
  pg_temp.p217_id(1000+n),pg_temp.p217_id(4000+n),pg_temp.p217_id(2000+n),n,true,'eligible',
  'pending',pg_temp.p217_id(5000+n),pg_temp.p217_id(6000+n)
from pg_catalog.generate_series(1,3) series(n);
insert into app.candidate_evaluations(id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,ranking_reason,thresholds_version,
  evidence_stage)
select pg_temp.p217_id(6000+n),pg_temp.p217_id(3000+n),pg_temp.p217_id(30),pg_temp.p217_id(1000+n),
  pg_temp.p217_id(4000+n),pg_temp.p217_id(50),pg_temp.p217_id(2000+n),pg_catalog.gen_random_uuid(),
  80,1,'PRO-217 synthetic reason.',1,1
from pg_catalog.generate_series(1,3) series(n);
insert into app.sourcing_evaluation_work_items(id,sourcing_run_result_id,sourcing_run_id,role_id,
  company_id,person_id,candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,
  work_generation,status,scoring_policy_version,thresholds_version,scoring_cost_policy_id,
  reserved_scoring_milli_credits,correlation_id,accepted_evaluation_id,completed_at,
  registered_completion_revision,evidence_stage)
select pg_temp.p217_id(7000+n),pg_temp.p217_id(3000+n),pg_temp.p217_id(60),pg_temp.p217_id(30),
  pg_temp.p217_id(20),pg_temp.p217_id(1000+n),pg_temp.p217_id(4000+n),pg_temp.p217_id(2000+n),
  pg_temp.p217_id(50),pg_temp.p217_id(5000+n),1,'succeeded',2,1,
  'openai-gpt-5.6-terra-2026-09-13-v6',176,pg_catalog.gen_random_uuid(),pg_temp.p217_id(6000+n),
  now(),1,1
from pg_catalog.generate_series(1,3) series(n);
-- Each enriched profile item has loaded its snapshot; person 1 is not yet
-- registered for Stage 2.
insert into app.sourcing_provider_attempts(id,provider_connection_id,endpoint,work_kind,work_id,
  generation,attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
  claim_token,permit_id,lease_expires_at)
select pg_temp.p217_id(8100+n),pg_catalog.gen_random_uuid(),'profile','enrichment',
  pg_temp.p217_id(8000+n),1,1,'pro217-enrichment-'||n,repeat('0',64),1,1000,
  pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),now()+interval '1 minute'
from pg_catalog.generate_series(1,3) series(n);
insert into app.sourcing_enrichment_work_items(id,sourcing_run_id,sourcing_run_result_id,role_id,
  company_id,person_id,candidacy_id,phase,source,selection_rank,enrichment_policy_id,state,
  attempt_id,base_profile_snapshot_id,enriched_profile_snapshot_id,correlation_id,completed_at)
select pg_temp.p217_id(8000+n),pg_temp.p217_id(60),pg_temp.p217_id(3000+n),pg_temp.p217_id(30),
  pg_temp.p217_id(20),pg_temp.p217_id(1000+n),pg_temp.p217_id(4000+n),'profile','automatic',n,
  'sourcing-enrichment-2026-09-12-v1','loaded',pg_temp.p217_id(8100+n),
  pg_temp.p217_id(2000+n),pg_temp.p217_id(2100+n),pg_temp.p217_id(60+n),now()
from pg_catalog.generate_series(1,3) series(n);

-- Person 2's Stage-2 work was registered before PRO-217 while v6 was active:
-- the work-item trigger overwrote its reservation and authorization with 176.
-- Person 3's Stage-2 work carries 176 too but has already settled.
insert into app.sourcing_evaluation_work_items(id,sourcing_run_result_id,sourcing_run_id,role_id,
  company_id,person_id,candidacy_id,profile_snapshot_id,strategy_version_id,contact_safety_check_id,
  work_generation,status,scoring_policy_version,thresholds_version,scoring_cost_policy_id,
  reserved_scoring_milli_credits,correlation_id,scoring_prompt_version_id,
  scoring_prompt_schema_hash,scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  accepted_evaluation_id,completed_at,registered_completion_revision,evidence_stage)
select pg_temp.p217_id(7100+n),pg_temp.p217_id(3000+n),pg_temp.p217_id(60),pg_temp.p217_id(30),
  pg_temp.p217_id(20),pg_temp.p217_id(1000+n),pg_temp.p217_id(4000+n),pg_temp.p217_id(2100+n),
  pg_temp.p217_id(50),pg_temp.p217_id(5000+n),1,case when n=2 then 'pending' else 'succeeded' end,
  2,1,policy_row.id,176,pg_temp.p217_id(60+n),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,
  case when n=3 then pg_temp.p217_id(6100+n) end,case when n=3 then now() end,1,2
from pg_catalog.generate_series(2,3) series(n)
cross join app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-13-v6';
update app.sourcing_enrichment_work_items
  set stage_2_state='registered',stage_2_work_item_id=pg_temp.p217_id(7100+selection_rank)
  where id in (pg_temp.p217_id(8002),pg_temp.p217_id(8003));

reset role;
reset session_replication_role;
set local role provena_migrator;

select ok((select pg_catalog.count(*)=1 from app.schema_revisions
    where revision='20260914010000' and minimum_runtime_revision='20260908022000'),
  'the PRO-217 revision preserves the runtime floor');
select ok(not exists(select 1
    from pg_catalog.unnest(array['public','anon','authenticated','provena_web','provena_worker',
      'provena_backup']) caller(role_name)
    cross join pg_catalog.unnest(array[
      'private.guard_sourcing_evaluation_attempt_reservation()',
      'private.correct_pending_stage_2_scoring_reservations()']) target(signature)
    where pg_catalog.has_function_privilege(caller.role_name,target.signature,'EXECUTE')),
  'the reservation guard and the repair stay internal');

-- Registration through the real Stage-2 path.
select is(private.register_sourcing_stage_2_evaluation(pg_temp.p217_id(8001),
    pg_temp.p217_id(2101),pg_catalog.transaction_timestamp()),'registered',
  'Stage-2 registration under v6 registers the enriched result');
select id as p217_work_a from app.sourcing_evaluation_work_items
  where sourcing_run_result_id=pg_temp.p217_id(3001) and evidence_stage=2 \gset
select ok((select status='pending' and reserved_scoring_milli_credits=224
    and authorized_scoring_milli_usd=224
    from app.sourcing_evaluation_work_items where id=:'p217_work_a'),
  'a Stage-2 work item under v6 reserves and is authorized for the Stage-2 amount');
select pg_temp.p217_manifest(:'p217_work_a') as p217_manifest_a \gset
select private.strategy_sha256(private.strategy_canonical_json(pg_temp.p217_manifest(:'p217_work_a'))) as p217_checksum_a \gset
reset role;

set local role provena_worker;
select private.reserve_sourcing_evaluation_delivery(pg_temp.p217_id(60),:'p217_work_a',
  pg_temp.p217_id(30),1,0,pg_temp.p217_id(90))->>'outcome' as p217_delivery_a \gset
select private.claim_sourcing_candidate_evaluation(:'p217_work_a',1,0,pg_temp.p217_id(90),
  pg_temp.p217_id(91),210,:'p217_manifest_a'::jsonb,
  :'p217_checksum_a',1000)
  as p217_claim_a \gset
reset role;
set local role provena_migrator;

select is(:'p217_delivery_a'::text,'reserved','the Stage-2 delivery is reserved');
select is(:'p217_claim_a'::jsonb->>'outcome','claimed',
  'a Stage-2 claim under v6 writes its attempt instead of raising a check violation');
select is((:'p217_claim_a'::jsonb->>'maximumOutputTokens')::integer,8000,
  'the claim runs under the Stage-2 output cap');
select ok((select reserved_cost_micro_usd=224000 and reserved_cost_milli_usd=224
    from app.sourcing_evaluation_attempts where work_item_id=:'p217_work_a'),
  'the Stage-2 attempt reserves 224 milli-USD');
select ok((select stage_2_reserved_scoring_milli_usd=224 and reserved_scoring_ceiling_milli_usd=0
    from app.sourcing_run_jobs where sourcing_run_id=pg_temp.p217_id(60)),
  'the Run ledger counts the Stage-2 reservation against the Stage-2 ceiling only');

-- The pre-fix Stage-2 work of person 2.
select pg_temp.p217_manifest(pg_temp.p217_id(7102)) as p217_manifest_b \gset
select private.strategy_sha256(private.strategy_canonical_json(pg_temp.p217_manifest(pg_temp.p217_id(7102)))) as p217_checksum_b \gset
reset role;
set local role provena_worker;
select private.reserve_sourcing_evaluation_delivery(pg_temp.p217_id(60),pg_temp.p217_id(7102),
  pg_temp.p217_id(30),1,0,pg_temp.p217_id(62)) is not null as p217_delivery_b \gset
select throws_ok(pg_catalog.format(
    'select private.claim_sourcing_candidate_evaluation(%L,1,0,%L,%L,210,%L::jsonb,%L,1000)',
    pg_temp.p217_id(7102),pg_temp.p217_id(62),pg_temp.p217_id(92),:'p217_manifest_b',
    :'p217_checksum_b'),
  '23514','Candidate-scoring attempt reservation does not match its evidence stage.',
  'Stage-2 work still carrying the Stage-1 amount cannot reserve a mismatched attempt');
reset role;
set local role provena_migrator;

select is(private.correct_pending_stage_2_scoring_reservations(),1,
  'the repair corrects exactly the never-claimed pre-fix Stage-2 work');
select is(private.correct_pending_stage_2_scoring_reservations(),0,
  'a repeated repair corrects nothing');
select is((select pg_catalog.array_agg(pg_catalog.jsonb_build_array(id,
      reserved_scoring_milli_credits,authorized_scoring_milli_usd)
      order by evidence_stage,sourcing_run_result_id)
    from app.sourcing_evaluation_work_items
    where sourcing_run_id=pg_temp.p217_id(60)),
  array[
    pg_catalog.jsonb_build_array(pg_temp.p217_id(7001),176,null),
    pg_catalog.jsonb_build_array(pg_temp.p217_id(7002),176,null),
    pg_catalog.jsonb_build_array(pg_temp.p217_id(7003),176,null),
    pg_catalog.jsonb_build_array(:'p217_work_a'::uuid,224,224),
    pg_catalog.jsonb_build_array(pg_temp.p217_id(7102),224,224),
    pg_catalog.jsonb_build_array(pg_temp.p217_id(7103),176,176)],
  'the repair leaves Stage-1, claimed and settled Stage-2 work at their amounts');

-- The corrected work is claimable only within the pinned Stage-2 ceiling.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_run_jobs set stage_2_reserved_scoring_milli_usd=13440-223
  where sourcing_run_id=pg_temp.p217_id(60);
reset role;
reset session_replication_role;
set local role provena_worker;
select private.claim_sourcing_candidate_evaluation(pg_temp.p217_id(7102),1,0,pg_temp.p217_id(62),
  pg_temp.p217_id(93),210,:'p217_manifest_b'::jsonb,
  :'p217_checksum_b',1000)
  ->>'outcome' as p217_over_ceiling \gset
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_run_jobs set stage_2_reserved_scoring_milli_usd=13440-224
  where sourcing_run_id=pg_temp.p217_id(60);
reset role;
reset session_replication_role;
set local role provena_worker;
select private.claim_sourcing_candidate_evaluation(pg_temp.p217_id(7102),1,0,pg_temp.p217_id(62),
  pg_temp.p217_id(94),210,:'p217_manifest_b'::jsonb,
  :'p217_checksum_b',1000)
  ->>'outcome' as p217_at_ceiling \gset
reset role;
set local role provena_migrator;

select is(:'p217_over_ceiling'::text,'budget_unavailable',
  'a Stage-2 attempt that would pass 60 x 224 milli-USD is refused');
select is(:'p217_at_ceiling'::text,'claimed','the corrected pre-fix Stage-2 work claims at the ceiling');
select ok((select stage_2_reserved_scoring_milli_usd=13440
    from app.sourcing_run_jobs where sourcing_run_id=pg_temp.p217_id(60)),
  'the Stage-2 ledger reaches exactly the pinned 13,440 milli-USD ceiling');
select ok((select reserved_cost_micro_usd=224000 and reserved_cost_milli_usd=224
    from app.sourcing_evaluation_attempts where work_item_id=pg_temp.p217_id(7102)),
  'the corrected work reserves 224 milli-USD');

-- The row check closes the reservation to the reviewed amounts, and the guard
-- refuses a reviewed amount of the wrong stage.
select throws_ok($sql$
  insert into app.sourcing_evaluation_attempts(work_item_id,work_generation,attempt_number,
    ai_run_id,scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
    input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,reserved_cost_milli_usd,
    claim_token,claim_expires_at,provider_effect_key)
  values('99217000-0000-4000-8000-000000007001',1,1,gen_random_uuid(),
    'openai-gpt-5.6-terra-2026-09-13-v6','a5080000-0000-4000-8000-000000000005',repeat('0',64),
    100,100,224000,224,gen_random_uuid(),now()+interval '90 seconds','v1|candidate_score|x')$sql$,
  '23514','Candidate-scoring attempt reservation does not match its evidence stage.',
  'a Stage-1 attempt cannot reserve the Stage-2 amount');
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
select throws_ok($sql$
  insert into app.sourcing_evaluation_attempts(work_item_id,work_generation,attempt_number,
    ai_run_id,scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
    input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,reserved_cost_milli_usd,
    claim_token,claim_expires_at,provider_effect_key)
  values('99217000-0000-4000-8000-000000007001',1,1,gen_random_uuid(),
    'openai-gpt-5.6-terra-2026-09-13-v6','a5080000-0000-4000-8000-000000000005',repeat('0',64),
    100,100,200000,200,gen_random_uuid(),now()+interval '90 seconds','v1|candidate_score|x')$sql$,
  '23514',null,'an unreviewed reservation amount violates the row check');
select throws_ok($sql$
  insert into app.sourcing_evaluation_attempts(work_item_id,work_generation,attempt_number,
    ai_run_id,scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
    input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,reserved_cost_milli_usd,
    claim_token,claim_expires_at,provider_effect_key)
  values('99217000-0000-4000-8000-000000007001',1,1,gen_random_uuid(),
    'openai-gpt-5.6-terra-2026-09-13-v6','a5080000-0000-4000-8000-000000000005',repeat('0',64),
    100,100,224000,225,gen_random_uuid(),now()+interval '90 seconds','v1|candidate_score|x')$sql$,
  '23514',null,'milli-USD must be the rounded-up micro-USD reservation');
reset role;
reset session_replication_role;

select * from finish();
rollback;
