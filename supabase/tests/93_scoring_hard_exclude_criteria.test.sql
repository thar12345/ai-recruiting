-- PRO-181: Strategy hard exclusions are retrieval eligibility gates. The
-- scoring projection omits them and keeps each weighted criterion's Strategy
-- ordinal, so a Strategy whose hard exclusion precedes weighted criteria loads,
-- passes the manifest backstop and settles. The Run hard-exclusion read tells
-- an import Run apart. Synthetic evidence only; no provider or network call.
begin;

select no_plan();

create function pg_temp.p181_id(n integer)
returns uuid language sql immutable as $function$
  select ('01810000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.p181_id(1)),(pg_temp.p181_id(2));
grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260912121000' and minimum_runtime_revision='20260908022000'
),'the hard-exclusion check revision preserves the runtime floor');

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.load_sourcing_run_hard_exclusions(uuid,uuid,uuid,uuid)','EXECUTE')
  and not exists(
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
      'private.load_sourcing_run_hard_exclusions(uuid,uuid,uuid,uuid)','EXECUTE')
  ),
  'only the web runtime may read the Run hard-exclusion check'
);

-- Fixture: the A5-17 policy-v3 Search result, with the Strategy's hard
-- exclusion between its weighted criteria.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.p181_id(10),pg_temp.p181_id(1),
  'pro181@example.test','PRO-181 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.p181_id(20),'PRO-181 Company','pro181-company','UTC',
  pg_temp.p181_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.p181_id(30),pg_temp.p181_id(20),'Synthetic Role','active','UTC',
  pg_temp.p181_id(10),now()
);
insert into app.people(id,full_name)
values(pg_temp.p181_id(40),'PRO-181 synthetic person');
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version
) values(
  pg_temp.p181_id(50),pg_temp.p181_id(51),1,'human_edit',
  pg_temp.p181_id(52),'{}','Synthetic filters','Synthetic criteria',
  'PRO-181 fixture',pg_temp.p181_id(10),1
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values
  (pg_temp.p181_id(53),pg_temp.p181_id(50),'outbound_sales',
    'Outbound sales title','Holds an outbound sales development title.',
    'positive','high',3,0),
  (pg_temp.p181_id(57),pg_temp.p181_id(50),'management_only_exclusion',
    'Management only','Only manages people rather than building.',
    'hard_exclude','low',0,1),
  (pg_temp.p181_id(54),pg_temp.p181_id(50),'production_ownership',
    'Production ownership','Owned production systems.',
    'positive','medium',2,2),
  (pg_temp.p181_id(55),pg_temp.p181_id(50),'founder_title',
    'Founder title','Current title is founder or CEO.',
    'penalty','high',3,3);

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.p181_id(60),pg_temp.p181_id(30),1,'crust_search',
  pg_temp.p181_id(50),pg_temp.p181_id(52),pg_temp.p181_id(56),100,
  'evaluating',1,1,pg_temp.p181_id(10),now()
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
  pg_temp.p181_id(61),pg_temp.p181_id(60),pg_temp.p181_id(30),
  pg_temp.p181_id(20),pg_temp.p181_id(51),pg_temp.p181_id(50),
  pg_temp.p181_id(62),repeat('a',64),repeat('b',64),0,
  pg_temp.p181_id(63),pg_temp.p181_id(52),repeat('c',64),0,
  pg_temp.p181_id(64),pg_temp.p181_id(56),repeat('d',64),0,
  pg_temp.p181_id(10),pg_temp.p181_id(65),1,1,1,2,1,1,date '2026-09-11',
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
  pg_temp.p181_id(70),pg_temp.p181_id(30),pg_temp.p181_id(40),'surfaced',
  pg_temp.p181_id(71),now()
);
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) values(
  pg_temp.p181_id(80),pg_temp.p181_id(40),1,'PRO-181 synthetic person',
  '{
    "schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search",
    "fullName":{"availability":"present","sourceFieldId":"basic_profile.name",
      "truncation":null,"value":"PRO-181 synthetic person"},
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
  pg_temp.p181_id(90),pg_temp.p181_id(20),pg_temp.p181_id(40),
  pg_temp.p181_id(70),pg_temp.p181_id(30),'surface','allowed','[]',
  now(),pg_temp.p181_id(99),pg_temp.p181_id(100)
);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) values(
  pg_temp.p181_id(100),pg_temp.p181_id(60),pg_temp.p181_id(30),
  pg_temp.p181_id(50),pg_temp.p181_id(40),pg_temp.p181_id(70),
  pg_temp.p181_id(80),1,true,'eligible','pending',pg_temp.p181_id(90)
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
  pg_temp.p181_id(110),pg_temp.p181_id(100),pg_temp.p181_id(60),
  pg_temp.p181_id(30),pg_temp.p181_id(20),pg_temp.p181_id(40),
  pg_temp.p181_id(70),pg_temp.p181_id(80),pg_temp.p181_id(50),
  pg_temp.p181_id(90),1,'processing',2,1,policy_row.id,176,
  pg_temp.p181_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1
from app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v3';

select is(private.sourcing_scoring_criteria_json(pg_temp.p181_id(50)),
  '[
    {"id":"outbound_sales","effect":"positive","label":"Outbound sales title",
      "description":"Holds an outbound sales development title.",
      "magnitude":3,"ordinal":0},
    {"id":"production_ownership","effect":"positive",
      "label":"Production ownership","description":"Owned production systems.",
      "magnitude":2,"ordinal":2},
    {"id":"founder_title","effect":"penalty","label":"Founder title",
      "description":"Current title is founder or CEO.",
      "magnitude":3,"ordinal":3}
  ]'::jsonb,
  'the loader projection omits the hard exclusion and keeps Strategy ordinals');

select is((select pg_catalog.array_agg(criterion_key order by criterion_key)
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.p181_id(60)),
  array['founder_title','outbound_sales','production_ownership'],
  'the Run pins evidence for every weighted criterion and no hard exclusion');

select is(private.sourcing_scoring_criterion_evidence_json(pg_temp.p181_id(110)),
  '{
    "classifierVersion":"strategy-criterion-evidence-v2",
    "evidenceScope":"search",
    "criteria":[
      {"criterionId":"outbound_sales","evidenceKinds":["title"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true},
      {"criterionId":"production_ownership","evidenceKinds":["prose"],
        "resolvableOnSearch":false,"resolvableOnThisScope":false},
      {"criterionId":"founder_title","evidenceKinds":["title"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true}
    ]
  }'::jsonb,'the policy-v2 evidence profile is complete despite the hard exclusion');

create temporary table p181_manifest on commit drop as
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
    'schemaVersion',1,'profileSnapshotId',pg_temp.p181_id(80),
    'profileContentChecksum',repeat('8',64),
    'strategyVersionId',pg_temp.p181_id(50),'criteriaSchemaVersion',1,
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
    'criteria',private.sourcing_scoring_criteria_v2_json(pg_temp.p181_id(110)),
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

select is((select pg_catalog.jsonb_path_query_array(
    manifest,'$.evaluationInput.criteria[*].ordinal') from p181_manifest),
  '[0,2,3]'::jsonb,'the scoring manifest carries the Strategy ordinals');
select ok((select private.sourcing_scoring_manifest_v2_is_valid(
  manifest,pg_temp.p181_id(110)) and private.sourcing_scoring_manifest_is_valid(
  manifest,pg_temp.p181_id(110)) from p181_manifest),
  'a manifest that skips the hard exclusion passes the backstop');
select ok((select not private.sourcing_scoring_manifest_v2_is_valid(
  pg_catalog.jsonb_set(manifest,'{evaluationInput,criteria,1,ordinal}','1'),
  pg_temp.p181_id(110)) from p181_manifest),
  'a manifest that renumbers weighted criteria is refused');
select ok((select not private.sourcing_scoring_manifest_v2_is_valid(
  pg_catalog.jsonb_set(manifest,'{evaluationInput,criteria}',
    manifest#>'{evaluationInput,criteria}'||pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'id','management_only_exclusion','effect','hard_exclude',
        'label','Management only',
        'description','Only manages people rather than building.',
        'magnitude',null,'ordinal',1,'evidenceKinds','["prose"]'::jsonb,
        'resolvableOnThisScope',false))),
  pg_temp.p181_id(110)) from p181_manifest),
  'a manifest that asks the model to weigh a hard exclusion is refused');

insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select
  pg_temp.p181_id(120),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000003','openai','gpt-5.6-terra',
  'processing','pro181-evaluation-fixture',manifest,null,null,null,null,'USD',
  now(),0,'unknown','unknown'
from p181_manifest;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.p181_id(130),pg_temp.p181_id(110),1,1,pg_temp.p181_id(120),
  'openai-gpt-5.6-terra-2026-09-11-v3',
  'a5080000-0000-4000-8000-000000000003',repeat('a',64),100,100,
  176000,176,'calling',pg_temp.p181_id(131),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.p181_id(130)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.p181_id(130)::text,
  'v1|candidate_score|'||repeat('a',64),'processing',now(),now()+interval '30 days'
);

create temporary table p181_output on commit drop as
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

select isnt((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.p181_id(130),pg_catalog.jsonb_set(output,'{assessments}',
    output->'assessments'||'[{"criterionId":"management_only_exclusion",
      "effect":"penalty","magnitude":3,"outcome":"not_applicable",
      "fulfillment":0,"severity":0,
      "explanation":"The hard exclusion does not apply.","evidence":[]}]'::jsonb
  )) from p181_output),'valid',
  'a model verdict on the hard exclusion is not accepted');

select is((select private.settle_sourcing_candidate_evaluation(
  pg_temp.p181_id(130),pg_temp.p181_id(131),'succeeded',
  '{"measurementStatus":"measured","inputTokens":100,"outputTokens":50}',
  'resp_pro181',output,null,null)->>'outcome' from p181_output),'accepted',
  'a Strategy whose hard exclusion precedes weighted criteria is scored');

select ok((
  select evaluation_row.scoring_policy_version=2
    and evaluation_row.score=100
    and evaluation_row.evidence_coverage=0.6
    and evaluation_row.tier=1
    and evaluation_row.unresolvable_weight=2
  from app.candidate_evaluations evaluation_row
  where evaluation_row.sourcing_run_result_id=pg_temp.p181_id(100)
),'the hard exclusion never enters the weighted denominator or coverage');
select is((
  select pg_catalog.array_agg(criterion_row.criterion_key
    order by criterion_row.ordinal)
  from app.criterion_evaluations projection
  join app.strategy_criteria criterion_row
    on criterion_row.id=projection.strategy_criterion_id
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=projection.candidate_evaluation_id
  where evaluation_row.sourcing_run_result_id=pg_temp.p181_id(100)
),array['outbound_sales','production_ownership','founder_title'],
  'criterion evaluations record only the weighted criteria');

-- An import Run selects people without Filters, so its hard exclusions are
-- reported as not checked; a Crust Search Run reports retrieval enforcement.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.sourcing_runs(
  id,role_id,run_number,source,source_import_id,strategy_version_id,
  role_brain_version_id,company_brain_version_id,requested_batch_size,status,
  requested_by_member_id,started_at,completed_at
) values(
  pg_temp.p181_id(160),pg_temp.p181_id(30),2,'candidate_csv',
  pg_temp.p181_id(161),pg_temp.p181_id(50),pg_temp.p181_id(52),
  pg_temp.p181_id(56),1,'completed',pg_temp.p181_id(10),now(),now()
);
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.p181_id(31),pg_temp.p181_id(20),'Other synthetic Role','active',
  'UTC',pg_temp.p181_id(10),now()
);
insert into app.members(id,auth_user_id,email,display_name,status,revoked_at)
values(pg_temp.p181_id(11),pg_temp.p181_id(2),'pro181-revoked@example.test',
  'PRO-181 revoked CPL','revoked',now());

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

select is(private.load_sourcing_run_hard_exclusions(
  pg_temp.p181_id(10),pg_temp.p181_id(1),pg_temp.p181_id(30),
  pg_temp.p181_id(160)),
  pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','runId',pg_temp.p181_id(160),
    'strategyVersionId',pg_temp.p181_id(50),'enforcement','not_checked',
    'hardExclusions','[{"id":"management_only_exclusion",
      "label":"Management only",
      "description":"Only manages people rather than building."}]'::jsonb),
  'an import Run names the hard exclusions retrieval did not check');
select is(private.load_sourcing_run_hard_exclusions(
  pg_temp.p181_id(10),pg_temp.p181_id(1),pg_temp.p181_id(30),
  pg_temp.p181_id(60))->>'enforcement','retrieval_filters',
  'a Crust Search Run enforced its hard exclusions in Filters');
select is(private.load_sourcing_run_hard_exclusions(
  pg_temp.p181_id(10),pg_temp.p181_id(1),pg_temp.p181_id(31),
  pg_temp.p181_id(160))->>'outcome','not_found',
  'a Run is read only through its own Role');
select is(private.load_sourcing_run_hard_exclusions(
  pg_temp.p181_id(11),pg_temp.p181_id(2),pg_temp.p181_id(30),
  pg_temp.p181_id(160))->>'outcome','forbidden',
  'a revoked Member cannot read the check');
select is(private.load_sourcing_run_hard_exclusions(
  pg_temp.p181_id(10),pg_temp.p181_id(2),pg_temp.p181_id(30),
  pg_temp.p181_id(160))->>'outcome','forbidden',
  'a mismatched Member and auth pair cannot read the check');

reset role;

select * from finish();
rollback;
