-- A5-18 criterion evidence classifier v2, the relocation scoring backstop,
-- scorer prompt v4 and cost policy v4. Synthetic evidence only; no provider or
-- network operation is performed.
begin;

select no_plan();

create function pg_temp.a518c_id(n integer)
returns uuid language sql immutable as $function$
  select ('72000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260911170000' and minimum_runtime_revision='20260908022000'
),'A5-18 classifier revision preserves the runtime floor');

-- The String AI criteria under both classifier versions. v1 is unchanged; v2
-- differs only where a relocation or remote clause appears.
create temporary table a518c_criteria(
  ordinal integer,criterion_key text,effect text,weight integer,label text,
  description text,expected_v1 text[],expected_v2 text[],
  expected_resolvable boolean
) on commit drop;
insert into a518c_criteria values
  (0,'nyc_area_or_relocation_fit','positive',3,'NYC area or relocation fit',
    'Lives in the New York City metro area or states willingness to relocate there.',
    array['location'],array['location','relocation'],true),
  (1,'production_software_ownership','positive',3,'Production software ownership',
    'Owned production software used by customers.',
    array['prose'],array['prose'],false),
  (2,'end_to_end_delivery','positive',2,'End-to-end delivery',
    'Delivered features end-to-end from design through launch.',
    array['prose'],array['prose'],false),
  (3,'hands_on_ic_judgment','positive',3,'Hands-on independent IC judgment',
    'Makes hands-on technical decisions independently as an individual contributor.',
    array['prose','title'],array['prose','title'],false),
  (4,'broad_responsibility_environment','positive',2,'Broad responsibility environment',
    'Took broad responsibility in a small team environment.',
    array['prose'],array['prose'],false),
  (5,'senior_software_engineer_title','positive',2,'Senior software engineering title',
    'Holds or held a senior software engineer title.',
    array['seniority','title'],array['seniority','title'],true),
  (6,'backend_typescript_expertise','positive',2,'Backend TypeScript expertise',
    'Builds backend services in TypeScript.',array['prose'],array['prose'],false),
  (7,'distributed_systems_depth','positive',2,'Distributed systems depth',
    'Designed and operated distributed systems at scale.',
    array['prose'],array['prose'],false),
  (8,'early_stage_startup_pace','positive',1,'Early-stage startup pace',
    'Thrives with ambiguity and fast iteration at early-stage startups.',
    array['company_size','prose'],array['company_size','prose'],false),
  (9,'product_collaboration','positive',1,'Product collaboration',
    'Collaborates closely with product and design partners.',
    array['prose'],array['prose'],false),
  (10,'peer_mentoring','positive',1,'Peer mentoring',
    'Mentors other engineers through code review.',
    array['prose','title'],array['prose','title'],false),
  (11,'founder_or_executive_title','penalty',3,'Founder or executive title',
    'Current title is founder, co-founder, CEO, CTO or another chief executive title.',
    array['title'],array['title'],true),
  (12,'people_management_track','penalty',2,'People management track',
    'Current title is engineering manager, director, VP or head of engineering.',
    array['title'],array['title'],true),
  (13,'no_recent_hands_on_coding','penalty',2,'No recent hands-on coding',
    'Has not written production code hands-on in recent roles.',
    array['prose'],array['prose'],false),
  (14,'consulting_only_background','penalty',1,'Consulting-only background',
    'Career consists only of agency or consulting engagements without product ownership.',
    array['prose'],array['prose'],false);

select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from a518c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence_v2(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v2
    or classified.resolvable_on_search is distinct from criterion.expected_resolvable
),null::text[],'every String AI criterion classifies exactly as the domain v2 classifier');
select is((
  select pg_catalog.array_agg(criterion.criterion_key order by criterion.ordinal)
  from a518c_criteria criterion
  cross join lateral private.classify_strategy_criterion_evidence(
    criterion.label,criterion.description
  ) classified
  where classified.evidence_kinds is distinct from criterion.expected_v1
    or classified.resolvable_on_search is distinct from criterion.expected_resolvable
),null::text[],'the v1 SQL classifier is unchanged');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence_v2(
  'Remote friendly','Has worked remotely before.')),array['location','relocation'],
  'a remote clause keeps its v1 location kind and adds relocation');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence_v2(
  'Open to moving','Willing to move for the role.')),array['relocation'],
  'a multi-word relocation keyword matches on whole tokens');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence_v2(
  'Known clowns','Visits vpn towns.')),array['prose'],
  'v2 keeps whole-token matching and the prose fallback');
select is((select evidence_kinds from private.classify_strategy_criterion_evidence_v2(
  'Metro location fit','Lives in the New York City metro area.')),array['location'],
  'a plain location criterion carries no relocation kind');

select ok(private.strategy_criterion_evidence_kinds_valid(array['location','relocation'])
  and private.strategy_criterion_evidence_kinds_valid(array['title','relocation'])
  and private.strategy_criterion_evidence_kinds_valid(array['location','title'])
  and not private.strategy_criterion_evidence_kinds_valid(array['relocation','title'])
  and not private.strategy_criterion_evidence_kinds_valid(array['relocation','relocation'])
  and not private.strategy_criterion_evidence_kinds_valid(array['skills'])
  and not private.strategy_criterion_evidence_kinds_valid(array[]::text[]),
  'relocation is the tenth kind, ranked after title');

select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.a518c_id(61),pg_temp.a518c_id(50),pg_temp.a518c_id(100),
    'nyc_area_or_relocation_fit','strategy-criterion-evidence-v1',
    array['location','relocation'],true)$$,'23514',null,
  'a v1 pin cannot carry the v2-only relocation kind');
select throws_ok($$insert into app.strategy_criterion_evidence_profiles(
    sourcing_run_id,strategy_version_id,strategy_criterion_id,criterion_key,
    classifier_version,evidence_kinds,resolvable_on_search
  ) values(pg_temp.a518c_id(61),pg_temp.a518c_id(50),pg_temp.a518c_id(100),
    'nyc_area_or_relocation_fit','strategy-criterion-evidence-v4',
    array['location'],true)$$,'23514',null,
  'an unknown classifier version cannot be pinned');

-- Scorer prompt v4 and cost policy v4.
select ok((
  select prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=4
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.activated_at is null and prompt_row.retired_at is null
    and private.strategy_sha256(prompt_row.prompt_template)=
      '1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658'
    and prompt_row.schema_hash=
      '182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7'
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000004'
),'scorer prompt v4 is the exact reviewed template, schema and inactive');
select ok((
  select v4.prompt_template like v3.prompt_template||'%'
    and v4.prompt_template like '%## Relocation clause amendment (v4)%'
    and v4.prompt_template like '%MUST be unknown, never missed%'
    and v4.output_schema_json=v3.output_schema_json
  from app.ai_prompt_versions v4
  cross join app.ai_prompt_versions v3
  where v4.id='a5080000-0000-4000-8000-000000000004'
    and v3.id='a5080000-0000-4000-8000-000000000003'
),'prompt v4 is the v3 template plus the relocation amendment');
select ok((
  select policy_row.version_number=4
    and policy_row.prompt_version_id='a5080000-0000-4000-8000-000000000004'
    and policy_row.scoring_policy_version=2
    and policy_row.thresholds_version=1
    and policy_row.profile_schema_version=2
    and policy_row.input_schema_version=2
    and policy_row.prompt_template_checksum=
      '1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658'
    and policy_row.activated_at is null and policy_row.retired_at is null
  from app.sourcing_scoring_cost_policies policy_row
  where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v4'
),'cost policy v4 pins prompt v4 with scoring policy 2 and schema 2');
select is((select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'created_at'
  -'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=4),
  (select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'created_at'
  -'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=3),
  'model, bounds, rates, schemas and reservation are unchanged from policy v3');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-11-v4',2,1,100,17600),
  'the inactive v4 policy cannot authorize a paid Search');
select throws_ok($$update app.sourcing_scoring_cost_policies
  set maximum_output_tokens=maximum_output_tokens+1
  where id='openai-gpt-5.6-terra-2026-09-11-v4'$$,'55000',
  'Candidate-scoring policy content and lifecycle are immutable.',
  'cost policy v4 content is immutable');
select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.classify_strategy_criterion_evidence_v2(text,text)',
    'private.strategy_criterion_evidence_kinds_valid(text[])',
    'private.pin_strategy_criterion_evidence_profiles()',
    'private.sourcing_candidate_evaluation_v2_validation(uuid,jsonb)'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'the v2 classifier, pin and validation functions remain ungranted');

-- A new Run pins classifier v2. Fixture parents are inserted with triggers
-- and foreign keys off; the pin trigger is forced on for the Run insert.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
)
select pg_temp.a518c_id(100+criterion.ordinal),pg_temp.a518c_id(50),
  criterion.criterion_key,criterion.label,criterion.description,
  criterion.effect,
  case criterion.weight when 1 then 'low' when 2 then 'medium' else 'high' end,
  criterion.weight,criterion.ordinal
from a518c_criteria criterion;

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,requested_by_member_id
) values(
  pg_temp.a518c_id(60),pg_temp.a518c_id(30),1,'crust_search',
  pg_temp.a518c_id(50),pg_temp.a518c_id(52),pg_temp.a518c_id(54),100,
  'queued',pg_temp.a518c_id(10)
);
alter table app.sourcing_runs
  enable trigger sourcing_runs_pin_criterion_evidence;

select is((select pg_catalog.count(*)::integer
  from app.strategy_criterion_evidence_profiles
  where sourcing_run_id=pg_temp.a518c_id(60)
    and classifier_version='strategy-criterion-evidence-v3'),15,
  'a new Run pins every scoreable criterion with the current classifier v3');
select ok(not exists(
  select 1 from app.strategy_criterion_evidence_profiles profile_row
  join a518c_criteria criterion on criterion.criterion_key=profile_row.criterion_key
  where profile_row.sourcing_run_id=pg_temp.a518c_id(60)
    and (profile_row.evidence_kinds is distinct from criterion.expected_v2
      or profile_row.resolvable_on_search is distinct from criterion.expected_resolvable)
),'the pinned v2 rows carry the relocation kind on the NYC criterion');

-- The policy-v2 backstop refuses a missed relocation verdict. One Search
-- work item whose Run pinned a relocation location criterion, a prose
-- criterion and a title penalty.
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values
  (pg_temp.a518c_id(201),pg_temp.a518c_id(200),'nyc_relocation',
    'NYC area or relocation fit',
    'Lives in the New York City metro area or states willingness to relocate there.',
    'positive','high',3,0),
  (pg_temp.a518c_id(202),pg_temp.a518c_id(200),'production_ownership',
    'Production ownership','Owned production systems.',
    'positive','medium',2,1),
  (pg_temp.a518c_id(203),pg_temp.a518c_id(200),'founder_title',
    'Founder title','Current title is founder or CEO.',
    'penalty','high',3,2);

alter table app.sourcing_runs
  enable always trigger sourcing_runs_pin_criterion_evidence;
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.a518c_id(210),pg_temp.a518c_id(31),1,'crust_search',
  pg_temp.a518c_id(200),pg_temp.a518c_id(52),pg_temp.a518c_id(54),100,
  'evaluating',1,1,pg_temp.a518c_id(10),now()
);
alter table app.sourcing_runs
  enable trigger sourcing_runs_pin_criterion_evidence;

insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) values(
  pg_temp.a518c_id(220),pg_temp.a518c_id(40),1,'A5-18 synthetic person',
  '{
    "schemaVersion":1,"apiVersion":"2025-11-01","evidenceScope":"search",
    "profileSummary":{"availability":"not_requested",
      "sourceFieldId":"basic_profile.summary","truncation":null,"value":null},
    "location":{"city":{"availability":"present",
      "sourceFieldId":"basic_profile.location_city","truncation":null,
      "value":"Austin"}},
    "currentEmployment":[],"pastEmployment":[],"education":[]
  }'::jsonb,
  repeat('9',64),now(),'search'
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
  pg_temp.a518c_id(230),pg_temp.a518c_id(231),pg_temp.a518c_id(210),
  pg_temp.a518c_id(31),pg_temp.a518c_id(20),pg_temp.a518c_id(40),
  pg_temp.a518c_id(70),pg_temp.a518c_id(220),pg_temp.a518c_id(200),
  pg_temp.a518c_id(90),1,'processing',2,1,policy_row.id,176,
  pg_temp.a518c_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1
from app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-11-v4';

select is(private.sourcing_scoring_criterion_evidence_json(pg_temp.a518c_id(230)),
  '{
    "classifierVersion":"strategy-criterion-evidence-v3",
    "evidenceScope":"search",
    "criteria":[
      {"criterionId":"nyc_relocation","evidenceKinds":["location","relocation"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true},
      {"criterionId":"production_ownership","evidenceKinds":["prose"],
        "resolvableOnSearch":false,"resolvableOnThisScope":false},
      {"criterionId":"founder_title","evidenceKinds":["title"],
        "resolvableOnSearch":true,"resolvableOnThisScope":true}
    ]
  }'::jsonb,'the work item reads its current pin with the relocation kind');

insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) values(
  pg_temp.a518c_id(240),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000004','openai','gpt-5.6-terra',
  'processing','a518c-evaluation-fixture',
  pg_catalog.jsonb_build_object(
    'schemaVersion',1,'criteriaSchemaVersion',1,
    'profileSnapshotId',pg_temp.a518c_id(220),
    'profileContentChecksum',repeat('9',64),
    'strategyVersionId',pg_temp.a518c_id(200),
    'evaluationInput',pg_catalog.jsonb_build_object(
      'schemaVersion',2,
      'criteria',private.sourcing_scoring_criteria_v2_json(pg_temp.a518c_id(230)),
      'professionalEvidence',pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'availability','not_requested','fieldId','basic_profile.summary',
          'inputTruncated',false,'sourceTruncated',false,'valueJson',null),
        pg_catalog.jsonb_build_object(
          'availability','present','fieldId','basic_profile.location_city',
          'inputTruncated',false,'sourceTruncated',false,
          'valueJson','"Austin"')
      ),
      'truncation','{}'::jsonb
    )
  ),null,null,null,null,'USD',now(),0,'unknown','unknown'
);
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.a518c_id(250),pg_temp.a518c_id(230),1,1,pg_temp.a518c_id(240),
  'openai-gpt-5.6-terra-2026-09-11-v4',
  'a5080000-0000-4000-8000-000000000004',repeat('a',64),100,100,
  176000,176,'calling',pg_temp.a518c_id(251),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.a518c_id(250)::text
);

create temporary table a518c_output on commit drop as
select '{
  "schemaVersion":1,
  "assessments":[
    {"criterionId":"nyc_relocation","effect":"positive","magnitude":3,
      "outcome":"unknown","fulfillment":0,"severity":0,
      "explanation":"Search evidence cannot establish willingness to relocate.",
      "evidence":[{"fieldId":"basic_profile.summary","valueJson":null}]},
    {"criterionId":"production_ownership","effect":"positive","magnitude":2,
      "outcome":"unknown","fulfillment":0,"severity":0,
      "explanation":"Search evidence cannot establish production ownership.",
      "evidence":[{"fieldId":"basic_profile.summary","valueJson":null}]},
    {"criterionId":"founder_title","effect":"penalty","magnitude":3,
      "outcome":"not_applicable","fulfillment":0,"severity":0,
      "explanation":"No founder title applies to this profile.",
      "evidence":[]}
  ],
  "reason":{"criterionIds":["production_ownership"],
    "evidence":[{"fieldId":"basic_profile.summary","valueJson":null}],
    "text":"Production ownership has insufficient evidence and requires manual review."}
}'::jsonb as output;
create temporary table a518c_missed on commit drop as
select pg_catalog.jsonb_set(pg_catalog.jsonb_set(
  output,'{assessments,0,outcome}','"missed"'),
  '{assessments,0,evidence}',
  '[{"fieldId":"basic_profile.location_city","valueJson":"\"Austin\""}]'
) as output
from a518c_output;

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a518c_id(250),output) from a518c_output),'valid',
  'an unknown verdict on an out-of-boundary relocation criterion is valid');
select is((select private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a518c_id(250),output) from a518c_missed),'valid',
  'the missed verdict cites complete present location evidence');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a518c_id(250),output) from a518c_missed),'invalid_evidence',
  'the policy-v2 backstop refuses a missed positive relocation criterion');
select is((select private.sourcing_candidate_evaluation_v2_validation(
  pg_temp.a518c_id(250),pg_catalog.jsonb_set(pg_catalog.jsonb_set(
    pg_catalog.jsonb_set(output,'{assessments,0,outcome}','"matched"'),
    '{assessments,0,fulfillment}','1'),
    '{assessments,0,evidence}',
    '[{"fieldId":"basic_profile.location_city","valueJson":"\"Austin\""}]'
  )) from a518c_output),'valid',
  'a matched relocation criterion remains valid evidence');

select * from finish();
rollback;
