-- A5-17 Candidate scoring policy v2, scorer prompt v3 and cost policy v3.
-- Synthetic evidence only; no provider or network operation is performed.
begin;

select no_plan();

create function pg_temp.a517s_id(n integer)
returns uuid language sql immutable as $function$
  select ('79000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a517s_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260911151000' and minimum_runtime_revision='20260908022000'
),'A5-17 scoring revision preserves the runtime floor');

-- Scorer prompt v3 and cost policy v3.
select ok((
  select prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=3
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.activated_at is null and prompt_row.retired_at is null
    and private.strategy_sha256(prompt_row.prompt_template)=
      '8cb2a4591f4de92785471e6008d28a121ee38440c3111903d6e463fb7f2d465e'
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000003'
),'scorer prompt v3 is the exact reviewed template and is inactive');
select is((select schema_hash from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000003'),
  (select schema_hash from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000002'),
  'prompt v3 keeps the strict output schema');
select ok((select prompt_template like '%Evidence MUST NOT be empty%'
    and prompt_template like '%## Evidence scope amendment (v3)%'
    and prompt_template like '%resolvableOnThisScope is false%'
    and prompt_template like '%basic_profile.location_raw, location_city%'
    and prompt_template like '%basic_profile.derived_current_tenure_months%'
    and prompt_template like '%company_status%'
  from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000003'),
  'prompt v3 keeps v2 rules and states the evidence-scope rules');
select ok((
  select policy_row.version_number=3
    and policy_row.prompt_version_id='a5080000-0000-4000-8000-000000000003'
    and policy_row.scoring_policy_version=2
    and policy_row.thresholds_version=1
    and policy_row.profile_schema_version=2
    and policy_row.input_schema_version=2
    and policy_row.output_schema_version=1
    and policy_row.prompt_template_checksum=private.strategy_sha256(
      prompt_row.prompt_template)
    and policy_row.activated_at is null and policy_row.retired_at is null
  from app.sourcing_scoring_cost_policies policy_row
  join app.ai_prompt_versions prompt_row
    on prompt_row.id=policy_row.prompt_version_id
  where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v3'
),'cost policy v3 pins prompt v3, scoring policy 2 and snapshot/input schema 2');
select is((select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'scoring_policy_version'
  -'profile_schema_version'-'input_schema_version'-'created_at'
  -'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=3),
  (select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'scoring_policy_version'
  -'profile_schema_version'-'input_schema_version'-'created_at'
  -'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=2),
  'model, bounds, rates and reservation are unchanged from policy v2');
select ok(not exists(
  select 1 from app.sourcing_scoring_cost_policies
  where version_number in (1,2)
    and (scoring_policy_version<>1 or profile_schema_version<>1
      or input_schema_version<>1)
),'earlier cost policies keep scoring policy 1');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-11-v3',2,1,100,17600),
  'the inactive v3 policy cannot authorize a paid Search');
select ok(not exists(
  select 1 from pg_catalog.pg_constraint
  where conname='candidate_evaluations_scoring_v1_check'
) and exists(
  select 1 from pg_catalog.pg_constraint
  where conname='candidate_evaluations_scoring_check'
),'a versioned evaluation check replaces the v1 check');
select ok(pg_catalog.pg_get_functiondef(
  'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)'::regprocedure
) like '%private.sourcing_scoring_manifest_is_valid(%',
  'claims validate the manifest through the policy-versioned dispatcher');
select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.sourcing_scoring_manifest_v2_is_valid(jsonb,uuid)',
    'private.sourcing_scoring_manifest_is_valid(jsonb,uuid)',
    'private.sourcing_candidate_evaluation_v2_validation(uuid,jsonb)'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'policy-v2 manifest and evidence validators remain ungranted');

-- Fixture: one Search result under policy v3 with a resolvable title
-- criterion, an unresolvable prose criterion and a resolvable penalty.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a517s_id(10),pg_temp.a517s_id(1),
  'a517@example.test','A5-17 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a517s_id(20),'A5-17 Company','a517-company','UTC',
  pg_temp.a517s_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.a517s_id(30),pg_temp.a517s_id(20),'Synthetic Role','active','UTC',
  pg_temp.a517s_id(10),now()
);
insert into app.people(id,full_name)
values(pg_temp.a517s_id(40),'A5-17 synthetic person');
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version
) values(
  pg_temp.a517s_id(50),pg_temp.a517s_id(51),1,'human_edit',
  pg_temp.a517s_id(52),'{}','Synthetic filters','Synthetic criteria',
  'A5-17 fixture',pg_temp.a517s_id(10),1
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values
  (pg_temp.a517s_id(53),pg_temp.a517s_id(50),'outbound_sales',
    'Outbound sales title','Holds an outbound sales development title.',
    'positive','high',3,0),
  (pg_temp.a517s_id(54),pg_temp.a517s_id(50),'production_ownership',
    'Production ownership','Owned production systems.',
    'positive','medium',2,1),
  (pg_temp.a517s_id(55),pg_temp.a517s_id(50),'founder_title',
    'Founder title','Current title is founder or CEO.',
    'penalty','high',3,2);

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.a517s_id(60),pg_temp.a517s_id(30),1,'crust_search',
  pg_temp.a517s_id(50),pg_temp.a517s_id(52),pg_temp.a517s_id(56),100,
  'evaluating',1,1,pg_temp.a517s_id(10),now()
);
alter table app.sourcing_runs
  enable trigger sourcing_runs_pin_criterion_evidence;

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
  pg_temp.a517s_id(61),pg_temp.a517s_id(60),pg_temp.a517s_id(30),
  pg_temp.a517s_id(20),pg_temp.a517s_id(51),pg_temp.a517s_id(50),
  pg_temp.a517s_id(62),repeat('a',64),repeat('b',64),0,
  pg_temp.a517s_id(63),pg_temp.a517s_id(52),repeat('c',64),0,
  pg_temp.a517s_id(64),pg_temp.a517s_id(56),repeat('d',64),0,
  pg_temp.a517s_id(10),pg_temp.a517s_id(65),1,1,1,2,1,1,date '2026-09-11',
  '2025-11-01','strategy-crustdata-compiler-v2',2,1,
  'crust-person-search-2025-11-01.strategy-filters-v2',
  repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
  100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
  'openai-gpt-5.6-terra-2026-09-11-v3',17600,3000,3000,0,1,1,17600,176
);
insert into app.candidacies(
  id,role_id,person_id,current_pipeline_state,current_state_event_id,
  surfaced_at
) values(
  pg_temp.a517s_id(70),pg_temp.a517s_id(30),pg_temp.a517s_id(40),'surfaced',
  pg_temp.a517s_id(71),now()
);
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) values(
  pg_temp.a517s_id(80),pg_temp.a517s_id(40),1,'A5-17 synthetic person',
  '{
    "schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search",
    "fullName":{"availability":"present","sourceFieldId":"basic_profile.name",
      "truncation":null,"value":"A5-17 synthetic person"},
    "headline":{"availability":"present","sourceFieldId":"basic_profile.headline",
      "truncation":null,"value":"Outbound sales development representative"},
    "profileSummary":{"availability":"not_requested",
      "sourceFieldId":"basic_profile.summary","truncation":null,"value":null},
    "location":{},
    "currentEmployment":[{
      "ordinal":0,"scope":"current",
      "companyName":{"availability":"present",
        "sourceFieldId":"employment.current.0.company_name","truncation":null,
        "value":"Synthetic Outbound Company"},
      "title":{"availability":"present",
        "sourceFieldId":"employment.current.0.title","truncation":null,
        "value":"Sales Development Representative"},
      "startDate":{"availability":"present",
        "sourceFieldId":"employment.current.0.start_date","truncation":null,
        "value":{"precision":"month","value":"2024-01"}}
    }],
    "pastEmployment":[],"education":[]
  }'::jsonb,
  repeat('8',64),now(),'search'
);
insert into app.contact_safety_checks(
  id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,
  sourcing_run_result_id
) values(
  pg_temp.a517s_id(90),pg_temp.a517s_id(20),pg_temp.a517s_id(40),
  pg_temp.a517s_id(70),pg_temp.a517s_id(30),'surface','allowed','[]',
  now(),pg_temp.a517s_id(99),pg_temp.a517s_id(100)
);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) values(
  pg_temp.a517s_id(100),pg_temp.a517s_id(60),pg_temp.a517s_id(30),
  pg_temp.a517s_id(50),pg_temp.a517s_id(40),pg_temp.a517s_id(70),
  pg_temp.a517s_id(80),1,true,'eligible','pending',pg_temp.a517s_id(90)
);
insert into app.sourcing_evaluation_work_items(
  id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
  candidacy_id,profile_snapshot_id,strategy_version_id,
  contact_safety_check_id,work_generation,status,scoring_policy_version,
  thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
  correlation_id,scoring_prompt_version_id,scoring_prompt_schema_hash,
  scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  registered_completion_revision
) select
  pg_temp.a517s_id(110),pg_temp.a517s_id(100),pg_temp.a517s_id(60),
  pg_temp.a517s_id(30),pg_temp.a517s_id(20),pg_temp.a517s_id(40),
  pg_temp.a517s_id(70),pg_temp.a517s_id(80),pg_temp.a517s_id(50),
  pg_temp.a517s_id(90),1,'processing',2,1,policy_row.id,176,
  pg_temp.a517s_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1
from app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v3';

select is(private.sourcing_scoring_criterion_evidence_json(pg_temp.a517s_id(110)),
  '{
    "classifierVersion":"strategy-criterion-evidence-v4",
    "evidenceScope":"search",
    "criteria":[
      {"criterionId":"outbound_sales","evidenceKinds":["title"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true},
      {"criterionId":"production_ownership","evidenceKinds":["prose"],
        "resolvableOnSearch":false,"resolvableOnThisScope":false},
      {"criterionId":"founder_title","evidenceKinds":["title"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true}
    ]
  }'::jsonb,'the work item reads the Run-pinned evidence scoped to Search');

create temporary table a517s_manifest on commit drop as
with evidence as (
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'availability','present','fieldId','basic_profile.headline',
      'inputTruncated',false,'sourceTruncated',false,
      'valueJson','"Outbound sales development representative"'),
    pg_catalog.jsonb_build_object(
      'availability','not_requested','fieldId','basic_profile.summary',
      'inputTruncated',false,'sourceTruncated',false,'valueJson',null),
    pg_catalog.jsonb_build_object(
      'availability','present',
      'fieldId','basic_profile.derived_current_tenure_months',
      'inputTruncated',false,'sourceTruncated',false,
      'valueJson','{"maximumMonths":32,"minimumMonths":31}'),
    pg_catalog.jsonb_build_object(
      'availability','present',
      'fieldId','basic_profile.derived_company_tenure_months',
      'inputTruncated',false,'sourceTruncated',false,
      'valueJson','{"maximumMonths":32,"minimumMonths":31}'),
    pg_catalog.jsonb_build_object(
      'availability','present','fieldId','employment.current.0.title',
      'inputTruncated',false,'sourceTruncated',false,
      'valueJson','"Sales Development Representative"')
  ) as value
), outer_shape as (
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,'profileSnapshotId',pg_temp.a517s_id(80),
    'profileContentChecksum',repeat('8',64),
    'strategyVersionId',pg_temp.a517s_id(50),'criteriaSchemaVersion',1,
    'evaluationInput',null::jsonb
  ) as value
), sizes as (
  select pg_catalog.octet_length(pg_catalog.convert_to(
      prompt_row.prompt_template,'UTF8')) as prompt_bytes,
    pg_catalog.octet_length(pg_catalog.convert_to(
      private.strategy_canonical_json(outer_shape.value),'UTF8'))-4
      as manifest_bytes
  from app.ai_prompt_versions prompt_row cross join outer_shape
  where prompt_row.id='a5080000-0000-4000-8000-000000000003'
)
select outer_shape.value||pg_catalog.jsonb_build_object(
  'evaluationInput',pg_catalog.jsonb_build_object(
    'schemaVersion',2,
    'criteria',private.sourcing_scoring_criteria_v2_json(pg_temp.a517s_id(110)),
    'professionalEvidence',evidence.value,
    'truncation',pg_catalog.jsonb_build_object(
      'completeEnvelopeMaximumUtf8Bytes',64000,
      'inputUtf8ByteMaximum',64000-sizes.prompt_bytes-sizes.manifest_bytes,
      'omittedCurrentEmploymentOrdinals','[]'::jsonb,
      'omittedEducationOrdinals','[]'::jsonb,
      'omittedPastEmploymentOrdinals','[]'::jsonb,
      'reservedManifestUtf8Bytes',sizes.manifest_bytes,
      'reservedPromptUtf8Bytes',sizes.prompt_bytes
    )
  )
) as manifest
from outer_shape cross join evidence cross join sizes;

select ok((select private.sourcing_scoring_manifest_v2_is_valid(
  manifest,pg_temp.a517s_id(110)) and private.sourcing_scoring_manifest_is_valid(
  manifest,pg_temp.a517s_id(110)) from a517s_manifest),
  'the exact scoped v2 manifest with recomputed tenure passes the backstop');
select ok((select not private.sourcing_scoring_manifest_v1_is_valid(
  manifest,pg_temp.a517s_id(110)) from a517s_manifest),
  'the v1 backstop refuses a v2 manifest');
select ok((select not private.sourcing_scoring_manifest_v2_is_valid(
  pg_catalog.jsonb_set(manifest,
    '{evaluationInput,professionalEvidence,2,valueJson}',
    '"{\"maximumMonths\":40,\"minimumMonths\":39}"'),
  pg_temp.a517s_id(110)) from a517s_manifest),
  'a fabricated derived tenure value is refused');
select ok((select not private.sourcing_scoring_manifest_v2_is_valid(
  pg_catalog.jsonb_set(manifest,
    '{evaluationInput,criteria,1,resolvableOnThisScope}','true'),
  pg_temp.a517s_id(110)) from a517s_manifest),
  'a criterion cannot claim resolvability its Run did not pin');
select ok((select not private.sourcing_scoring_manifest_v2_is_valid(
  pg_catalog.jsonb_set(manifest,'{evaluationInput,professionalEvidence}',
    manifest#>'{evaluationInput,professionalEvidence}'
      ||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'availability','present','fieldId','basic_profile.name',
        'inputTruncated',false,'sourceTruncated',false,
        'valueJson','"A5-17 synthetic person"'))),
  pg_temp.a517s_id(110)) from a517s_manifest),
  'identity fields are not professional evidence for the v2 backstop');

insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select
  pg_temp.a517s_id(120),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000003','openai','gpt-5.6-terra',
  'processing','a517-evaluation-fixture',manifest,null,null,null,null,'USD',
  now(),0,'unknown','unknown'
from a517s_manifest;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.a517s_id(130),pg_temp.a517s_id(110),1,1,pg_temp.a517s_id(120),
  'openai-gpt-5.6-terra-2026-09-11-v3',
  'a5080000-0000-4000-8000-000000000003',repeat('a',64),100,100,
  176000,176,'calling',pg_temp.a517s_id(131),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.a517s_id(130)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.a517s_id(130)::text,
  'v1|candidate_score|'||repeat('a',64),'processing',now(),now()+interval '30 days'
);

create temporary table a517s_output on commit drop as
select '{
  "schemaVersion":1,
  "assessments":[
    {"criterionId":"outbound_sales","effect":"positive","magnitude":3,
      "outcome":"matched","fulfillment":1,"severity":0,
      "explanation":"The headline states an outbound sales development role.",
      "evidence":[{"fieldId":"basic_profile.headline",
        "valueJson":"\"Outbound sales development representative\""}]},
    {"criterionId":"production_ownership","effect":"positive","magnitude":2,
      "outcome":"unknown","fulfillment":0,"severity":0,
      "explanation":"Search evidence cannot establish production ownership.",
      "evidence":[{"fieldId":"basic_profile.summary","valueJson":null}]},
    {"criterionId":"founder_title","effect":"penalty","magnitude":3,
      "outcome":"not_applicable","fulfillment":0,"severity":0,
      "explanation":"No founder title applies to this profile.",
      "evidence":[]}
  ],
  "reason":{"criterionIds":["outbound_sales"],
    "evidence":[{"fieldId":"basic_profile.headline",
      "valueJson":"\"Outbound sales development representative\""}],
    "text":"Outbound sales title is supported by the headline with limited evidence."}
}'::jsonb as output;

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),output) from a517s_output),'valid',
  'an unknown finding on the unresolvable criterion is valid');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(output,'{assessments,1,outcome}','"matched"'),
    '{assessments,1,fulfillment}','1'),
    '{assessments,1,evidence}',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales development representative\""}]'
  )) from a517s_output),'invalid_evidence',
  'a supported finding on an unresolvable criterion is invalid evidence');
select is((select private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(output,'{assessments,1,outcome}','"matched"'),
    '{assessments,1,fulfillment}','1'),
    '{assessments,1,evidence}',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales development representative\""}]'
  )) from a517s_output),'valid',
  'policy v1 validation alone would not have caught the unresolvable finding');

-- PRO-204: unknown may cite present evidence with a null or exact value, and a
-- sentence terminal may be followed by closing quotation marks.
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(output,'{assessments,1,evidence}',
    '[{"fieldId":"basic_profile.headline","valueJson":null}]'))
  from a517s_output),'valid',
  'an unknown finding may cite present evidence that does not settle it');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(output,'{assessments,1,evidence}',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales development representative\""}]'))
  from a517s_output),'valid',
  'an unknown finding may cite the exact present value');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(output,'{assessments,1,evidence}',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Invented value\""}]'))
  from a517s_output),'invalid_evidence',
  'an unknown finding never cites an altered value');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(output,'{reason,text}',
      '"Outbound sales title is supported by \"Outbound sales development representative.\""'),
    '{assessments,0,explanation}',
    '"The headline reads \"Outbound sales development representative.\""'))
  from a517s_output),'valid',
  'a sentence may end with closing quotation marks after its terminal');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(output,'{reason,text}',
    '"Outbound sales title is supported with limited evidence.\""'))
  from a517s_output),'valid',
  'a lone closing quotation mark after the terminal still ends one sentence');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a517s_id(130),pg_catalog.jsonb_set(output,'{reason,text}',
    '"Outbound sales title is supported\""'))
  from a517s_output),'invalid_schema',
  'a closing quotation mark without a terminal is not a sentence');

select is((select private.settle_sourcing_candidate_evaluation(
  pg_temp.a517s_id(130),pg_temp.a517s_id(131),'succeeded',
  '{"measurementStatus":"measured","inputTokens":100,"outputTokens":50}',
  'resp_a517',output,null,null)->>'outcome' from a517s_output),'accepted',
  'the policy-v2 settlement accepts the scoped evaluation');

select ok((
  select evaluation_row.scoring_policy_version=2
    and evaluation_row.evaluation_schema_version=2
    and evaluation_row.score=100
    and evaluation_row.evidence_coverage=0.6
    and evaluation_row.tier=1
    and evaluation_row.needs_enriched_evidence=false
    and evaluation_row.unresolvable_weight=2
    and evaluation_row.has_limited_evidence
    and not evaluation_row.manual_review_required
  from app.candidate_evaluations evaluation_row
  where evaluation_row.sourcing_run_result_id=pg_temp.a517s_id(100)
),'unresolvable weight leaves the denominator and still counts against coverage');
select is((
  select pg_catalog.jsonb_object_agg(criterion_row.criterion_key,
    pg_catalog.jsonb_build_array(projection.resolvable_on_scope,
      projection.score_contribution))
  from app.criterion_evaluations projection
  join app.strategy_criteria criterion_row
    on criterion_row.id=projection.strategy_criterion_id
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=projection.candidate_evaluation_id
  where evaluation_row.sourcing_run_result_id=pg_temp.a517s_id(100)
),'{
  "founder_title":[true,0],
  "outbound_sales":[true,100],
  "production_ownership":[false,0]
}'::jsonb,'criterion evaluations record scope and resolvable-denominator contributions');
select is((select current_tier from app.candidacies
  where id=pg_temp.a517s_id(70)),1::smallint,
  'the Candidate projection carries the coverage-eligible tier');

-- The versioned check enforces coverage floors and enrichment need.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

create function pg_temp.a517s_evaluation(
  p_n integer,
  p_policy integer,
  p_score numeric,
  p_coverage numeric,
  p_tier smallint,
  p_needs boolean,
  p_unresolvable smallint
)
returns void language sql as $function$
  insert into app.candidate_evaluations(
    id,sourcing_run_result_id,role_id,person_id,candidacy_id,
    strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
    ranking_reason,thresholds_version,sourcing_evaluation_attempt_id,
    scoring_cost_policy_id,scoring_policy_version,evaluation_schema_version,
    evidence_coverage,has_limited_evidence,all_positive_evidence_unknown,
    manual_review_required,ranking_reason_criterion_ids,
    ranking_reason_evidence_json,needs_enriched_evidence,unresolvable_weight
  ) values(
    pg_temp.a517s_id(1000+p_n),pg_temp.a517s_id(2000+p_n),
    pg_temp.a517s_id(30),pg_temp.a517s_id(40),null,pg_temp.a517s_id(50),
    pg_temp.a517s_id(80),pg_temp.a517s_id(3000+p_n),p_score,p_tier,
    'Synthetic reason.',1,pg_temp.a517s_id(4000+p_n),
    'openai-gpt-5.6-terra-2026-09-11-v3',p_policy,p_policy,p_coverage,
    true,false,false,array['outbound_sales'],'[]'::jsonb,p_needs,
    p_unresolvable
  )
$function$;

select lives_ok($$select pg_temp.a517s_evaluation(1,2,90,0.4,2::smallint,true,3::smallint)$$,
  'a high score below the Tier 1 coverage floor is a Tier 2 needing enrichment');
select throws_ok($$select pg_temp.a517s_evaluation(2,2,90,0.4,1::smallint,true,3::smallint)$$,
  '23514',null,'Tier 1 requires coverage of at least 0.5');
select throws_ok($$select pg_temp.a517s_evaluation(3,2,90,0.3,2::smallint,true,3::smallint)$$,
  '23514',null,'Tier 2 requires coverage of at least 0.35');
select throws_ok($$select pg_temp.a517s_evaluation(4,2,90,0.4,2::smallint,false,3::smallint)$$,
  '23514',null,'a coverage-capped tier must record the enrichment need');
select throws_ok($$select pg_temp.a517s_evaluation(5,1,90,0.4,1::smallint,false,0::smallint)$$,
  '23514',null,'policy v1 evaluations cannot carry policy v2 fields');
select lives_ok($$select pg_temp.a517s_evaluation(6,2,0,0,3::smallint,true,5::smallint)$$,
  'an all-unresolvable rubric settles as Tier 3 needing enrichment');

select * from finish();
rollback;
