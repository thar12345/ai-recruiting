-- A5-08 immutable Candidate-scoring policy, one-call fence and protected read.
-- Synthetic evidence only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a508_id(n integer)
returns uuid language sql immutable as $function$
  select ('57000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a508_id(1));
set local role provena_migrator;

select ok(private.sourcing_scoring_truncated_value_matches(
  pg_catalog.to_jsonb(repeat('🚀',2001)),
  private.strategy_canonical_json(pg_catalog.to_jsonb(repeat('🚀',2000)))
),'long text preserves exactly the first 2,000 Unicode code points');
select ok(not private.sourcing_scoring_truncated_value_matches(
  pg_catalog.to_jsonb(repeat('🚀',2001)),
  private.strategy_canonical_json(pg_catalog.to_jsonb(repeat('🚀',1999)))
),'a fabricated shorter prefix is refused');
select ok(not private.sourcing_scoring_truncated_value_matches(
  pg_catalog.to_jsonb(repeat('x',2000)),
  private.strategy_canonical_json(pg_catalog.to_jsonb(repeat('x',2000)))
),'an untruncated string cannot claim input truncation');
select ok(not private.sourcing_scoring_truncated_value_matches(
  '[1,2,3]'::jsonb,'[1,2]'
),'non-string evidence cannot invent a truncated value');
select ok(not pg_catalog.has_function_privilege(
  'provena_worker','private.sourcing_scoring_truncated_value_matches(jsonb,text)','EXECUTE'
),'truncation helper is not a worker command');

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909010000'
    and minimum_runtime_revision='20260908022000'
),'A5-08 preserves the supported additive runtime floor');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app'
    and relation_row.relname in (
      'sourcing_scoring_cost_policies','sourcing_evaluation_attempts',
      'sourcing_evaluation_replacement_authorizations'
    )
    and relation_row.relkind='r' and relation_row.relrowsecurity
),3,'all retained A5-08 tables exist with RLS');

select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'sourcing_scoring_cost_policies','sourcing_evaluation_attempts',
    'sourcing_evaluation_replacement_authorizations'
  ]) table_name
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct A5-08 table access');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'sourcing_evaluation_attempts',
    'sourcing_evaluation_replacement_authorizations'
  ]) table_name
  where not pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'SELECT'
    ) or pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'INSERT,UPDATE,DELETE'
    ) or not exists(
      select 1
      from pg_catalog.pg_policy policy_row
      join pg_catalog.pg_class relation_row
        on relation_row.oid=policy_row.polrelid
      join pg_catalog.pg_namespace namespace_row
        on namespace_row.oid=relation_row.relnamespace
      join pg_catalog.pg_roles policy_role
        on policy_role.oid=any(policy_row.polroles)
      where namespace_row.nspname='app'
        and relation_row.relname=table_name
        and policy_role.rolname='provena_backup'
        and policy_row.polpermissive
        and policy_row.polcmd in ('*','r')
        and pg_catalog.pg_get_expr(
          policy_row.polqual,policy_row.polrelid
        )='true'
    )
),'backup can read all exported scoring evidence through permissive RLS policies');

select ok(not pg_catalog.has_table_privilege(
  'provena_backup','app.sourcing_scoring_cost_policies','SELECT'
),'migration-recreated scoring policy is excluded from backup data access');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_sourcing_candidate_evaluation_attempt_state(uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)',
    'EXECUTE'
  ),
  'claim, settle and exact acknowledgement are worker-only'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web',
    'private.authorize_sourcing_evaluation_replacement(uuid,uuid,uuid,bigint,text,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.load_sourcing_candidate_evaluation(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'authenticated',
    'private.load_sourcing_candidate_evaluation(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'the web role reads protected scoring while per-work replacement is internal'
);

select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'private.sourcing_scoring_manifest_v1_is_valid(jsonb,uuid)',
    'private.sourcing_candidate_evaluation_v1_validation(uuid,jsonb)',
    'private.sourcing_snapshot_field_rows(jsonb)'
  ]) signature(value)
  cross join pg_catalog.unnest(array[
    'authenticated','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_function_privilege(
    caller.role_name,signature.value,'EXECUTE'
  )
),'manifest, evidence and arithmetic helpers remain ungranted');

select ok((
  select prompt_row.capability='candidate_scoring'
    and prompt_row.version_number=1
    and prompt_row.provider='openai'
    and prompt_row.model_default='gpt-5.6-terra'
    and prompt_row.schema_hash=
      '182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7'
    and prompt_row.activated_at is null and prompt_row.retired_at is null
  from app.ai_prompt_versions prompt_row
  where prompt_row.id='a5080000-0000-4000-8000-000000000001'
),'the exact Candidate-scoring prompt/schema is pinned but inactive');

select ok((
  select policy_row.provider='openai'
    and policy_row.model='gpt-5.6-terra'
    and policy_row.maximum_input_utf8_bytes=64000
    and policy_row.maximum_input_tokens=64000
    and policy_row.maximum_output_tokens=4000
    and policy_row.input_rate_micro_usd_per_token=2
    and policy_row.output_rate_micro_usd_per_token=12
    and policy_row.currency='USD'
    and policy_row.rate_unit='micro_usd_per_token'
    and policy_row.reserved_cost_micro_usd_per_attempt=176000
    and policy_row.reserved_cost_milli_usd_per_attempt=176
    and policy_row.rate_card_effective_on=date '2026-07-30'
    and policy_row.rate_card_checked_on=date '2026-09-09'
    and policy_row.rate_card_source_checksum=private.strategy_sha256(
      private.strategy_canonical_json(pg_catalog.jsonb_build_object(
        'sourceUri',policy_row.rate_card_source_uri,
        'effectiveOn','2026-07-30','checkedOn','2026-09-09',
        'currency','USD','unit','micro_usd_per_token',
        'inputRate',2,'outputRate',12
      ))
    )
  from app.sourcing_scoring_cost_policies policy_row
  where policy_row.id='openai-gpt-5.6-terra-2026-09-09-v1'
),'dated rates, explicit units and the conservative 176 milli-USD reserve are immutable');

select is((
  select pg_catalog.array_agg(
    attribute.attname::text order by key_column.ordinality
  )
  from pg_catalog.pg_constraint constraint_row
  join pg_catalog.pg_class relation_row
    on relation_row.oid=constraint_row.conrelid
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  cross join lateral pg_catalog.unnest(
    constraint_row.conkey
  ) with ordinality key_column(attnum,ordinality)
  join pg_catalog.pg_attribute attribute
    on attribute.attrelid=relation_row.oid
    and attribute.attnum=key_column.attnum
  where namespace_row.nspname='app'
    and relation_row.relname='sourcing_evaluation_attempts'
    and constraint_row.conname='sourcing_evaluation_attempts_work_fkey'
),array['work_item_id']::text[],
  'attempt ownership survives an explicitly authorized work generation advance');

select ok(pg_catalog.pg_get_functiondef(
  'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)'::regprocedure
  ) like '%actual_currency_minor:=(actual_micro+9999)/10000%',
  'the retained settlement body rounds generic ai_runs cost to USD cents');

select is((select truncation from private.sourcing_snapshot_field_rows(
  '{"headline":{"sourceFieldId":"basic_profile.headline","availability":"present","value":"Synthetic","truncation":null}}'::jsonb
)),null::jsonb,'an untruncated canonical snapshot field projects SQL NULL, not the JSON null value');
select is((select truncation from private.sourcing_snapshot_field_rows(
  '{"headline":{"sourceFieldId":"basic_profile.headline","availability":"present","value":"Synthetic","truncation":{"retainedCodePoints":9,"originalCodePoints":20}}}'::jsonb
)), '{"retainedCodePoints":9,"originalCodePoints":20}'::jsonb,
  'actual source truncation evidence is retained');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a508_id(10),pg_temp.a508_id(1),
  'a508@example.test','A5-08 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a508_id(20),'A5-08 Company','a508-company','UTC',
  pg_temp.a508_id(10));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
) values(
  pg_temp.a508_id(30),pg_temp.a508_id(20),'Synthetic Role','active','UTC',
  pg_temp.a508_id(10),now()
);
insert into app.people(id,full_name)
values(pg_temp.a508_id(40),'A5-08 synthetic person');
insert into app.strategy_versions(
  id,strategy_id,version_number,source,role_brain_version_id,filters_json,
  filters_display_text,criteria_display_text,change_reason,
  created_by_member_id,schema_version
) values(
  pg_temp.a508_id(50),pg_temp.a508_id(51),1,'human_edit',
  pg_temp.a508_id(52),'{}','Synthetic filters','Synthetic criteria',
  'A5-08 fixture',pg_temp.a508_id(10),1
);
insert into app.strategy_criteria(
  id,strategy_version_id,criterion_key,label,description,effect,
  weight_label,weight,ordinal
) values(
  pg_temp.a508_id(53),pg_temp.a508_id(50),'outbound_sales',
  'Outbound sales','Has supported outbound sales evidence.',
  'positive','high',3,0
);
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.a508_id(60),pg_temp.a508_id(30),1,'crust_search',
  pg_temp.a508_id(50),pg_temp.a508_id(52),pg_temp.a508_id(54),100,
  'evaluating',1,1,pg_temp.a508_id(10),now()
);
insert into app.candidacies(
  id,role_id,person_id,current_pipeline_state,current_state_event_id,
  surfaced_at
) values(
  pg_temp.a508_id(70),pg_temp.a508_id(30),pg_temp.a508_id(40),'surfaced',
  pg_temp.a508_id(71),now()
);
insert into app.person_profile_snapshots(
  id,person_id,profile_schema_version,full_name,profile_json,
  content_checksum,observed_at,evidence_scope
) values(
  pg_temp.a508_id(80),pg_temp.a508_id(40),1,'A5-08 synthetic person','{}',
  repeat('8',64),now(),'search'
);
insert into app.contact_safety_checks(
  id,company_id,person_id,candidacy_id,role_id,phase,outcome,
  checked_identifier_hashes_json,checked_at,correlation_id,
  sourcing_run_result_id
) values(
  pg_temp.a508_id(90),pg_temp.a508_id(20),pg_temp.a508_id(40),
  pg_temp.a508_id(70),pg_temp.a508_id(30),'surface','allowed','[]',
  now(),pg_temp.a508_id(99),pg_temp.a508_id(100)
);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) values(
  pg_temp.a508_id(100),pg_temp.a508_id(60),pg_temp.a508_id(30),
  pg_temp.a508_id(50),pg_temp.a508_id(40),pg_temp.a508_id(70),
  pg_temp.a508_id(80),1,true,'eligible','pending',pg_temp.a508_id(90)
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
  pg_temp.a508_id(110),pg_temp.a508_id(100),pg_temp.a508_id(60),
  pg_temp.a508_id(30),pg_temp.a508_id(20),pg_temp.a508_id(40),
  pg_temp.a508_id(70),pg_temp.a508_id(80),pg_temp.a508_id(50),
  pg_temp.a508_id(90),1,'processing',1,1,policy_row.id,176,
  pg_temp.a508_id(99),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1
from app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-09-v1';

create temporary table a508_manifest on commit drop as
select pg_catalog.jsonb_build_object(
  'schemaVersion',1,'profileSnapshotId',pg_temp.a508_id(80),
  'profileContentChecksum',repeat('8',64),
  'strategyVersionId',pg_temp.a508_id(50),'criteriaSchemaVersion',1,
  'evaluationInput',pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'criteria',private.sourcing_scoring_criteria_json(pg_temp.a508_id(50)),
    'professionalEvidence',pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'availability','present','fieldId','basic_profile.headline',
        'inputTruncated',false,'sourceTruncated',false,
        'valueJson','"Outbound sales leader"'
      ),
      pg_catalog.jsonb_build_object(
        'availability','absent','fieldId','basic_profile.profile_summary',
        'inputTruncated',false,'sourceTruncated',false,'valueJson',null
      ),
      pg_catalog.jsonb_build_object(
        'availability','present','fieldId','basic_profile.skills',
        'inputTruncated',false,'sourceTruncated',true,
        'valueJson','["Outbound"]'
      )
    ),
    'truncation',pg_catalog.jsonb_build_object(
      'completeEnvelopeMaximumUtf8Bytes',64000,
      'inputUtf8ByteMaximum',63000,
      'omittedCurrentEmploymentOrdinals','[]'::jsonb,
      'omittedEducationOrdinals','[]'::jsonb,
      'omittedPastEmploymentOrdinals','[]'::jsonb,
      'reservedManifestUtf8Bytes',500,'reservedPromptUtf8Bytes',500
    )
  )
) manifest;

insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select
  pg_temp.a508_id(120),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000001','openai','gpt-5.6-terra',
  'processing','a508-evaluation-fixture',manifest,null,null,null,null,'USD',
  now(),0,'unknown','unknown'
from a508_manifest;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.a508_id(130),pg_temp.a508_id(110),1,1,pg_temp.a508_id(120),
  'openai-gpt-5.6-terra-2026-09-09-v1',
  'a5080000-0000-4000-8000-000000000001',repeat('a',64),100,100,
  176000,176,'calling',pg_temp.a508_id(131),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.a508_id(130)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.a508_id(130)::text,
  'v1|candidate_score|'||repeat('a',64),'processing',now(),now()+interval '30 days'
);

reset role;
set local session_replication_role=origin;
set local role provena_migrator;

create function pg_temp.a508_output(
  p_outcome text,
  p_fulfillment numeric,
  p_evidence jsonb,
  p_reason_evidence jsonb default '[]'::jsonb,
  p_explanation text default 'The evidence supports this assessment.'
)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',1,
    'assessments',pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'criterionId','outbound_sales','effect','positive','magnitude',3,
        'outcome',p_outcome,'fulfillment',p_fulfillment,'severity',0,
        'explanation',p_explanation,'evidence',p_evidence
      )
    ),
    'reason',pg_catalog.jsonb_build_object(
      'criterionIds',pg_catalog.jsonb_build_array('outbound_sales'),
      'evidence',p_reason_evidence,
      'text',case when p_outcome='unknown'
        then 'Outbound sales has insufficient evidence for manual review.'
        else 'Outbound sales is supported by the supplied headline.' end
    )
  )
$function$;

grant execute on function pg_temp.a508_output(text,numeric,jsonb,jsonb,text)
to provena_worker;

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('matched',0.5,
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
  )
),'valid','a supported non-zero match with exact source evidence is valid');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('matched',0,
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
  )
),'invalid_schema','a matched positive cannot carry zero fulfillment');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('missed',0,
    '[{"fieldId":"basic_profile.profile_summary","valueJson":null}]'
  )
),'invalid_evidence','absent evidence cannot be presented as a factual miss');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('unknown',0,
    '[{"fieldId":"basic_profile.skills","valueJson":null}]'
  )
),'valid','retained but source-truncated evidence can only support unknown with null');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('unknown',0,
    '[{"fieldId":"basic_profile.skills","valueJson":null}]',
    '[{"fieldId":"basic_profile.skills","valueJson":null}]'
  )
),'valid','an unknown reason repeats the cited null reference, not the retained truncated value');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('not_applicable',0,
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
  )
),'invalid_evidence','not-applicable cannot carry evidence');

select is(private.sourcing_candidate_evaluation_v1_validation(
  pg_temp.a508_id(130),
  pg_temp.a508_output('matched',0.5,
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
    '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""},{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
  )
),'invalid_evidence','reason evidence field IDs cannot repeat');

reset role;
set local role provena_worker;
select is((
  private.settle_sourcing_candidate_evaluation(
    pg_temp.a508_id(130),pg_temp.a508_id(131),'succeeded',
    '{"measurementStatus":"measured","inputTokens":1,"outputTokens":1}',
    'resp_a508_synthetic',
    pg_temp.a508_output('matched',0,
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
    ),null,null
  )
)->>'outcome','failed',
  'invalid provider output settles as failure rather than a substitute score');
select is((
  private.load_sourcing_candidate_evaluation_attempt_state(
    pg_temp.a508_id(130),pg_temp.a508_id(131)
  )
)->>'outcome','failed',
  'the exact post-settlement acknowledgement reports durable failure');
select is((
  private.settle_sourcing_candidate_evaluation(
    pg_temp.a508_id(130),pg_temp.a508_id(131),'unknown',
    '{"measurementStatus":"unknown"}',null,null,'provider_unknown_failure',null
  )
)->>'outcome','failed',
  'duplicate settlement replays the terminal failure without another effect');

reset role;
set local role provena_migrator;
select ok((
  select attempt_row.status='failed'
    and attempt_row.outcome='invalid_schema'
    and attempt_row.usage_measurement_status='measured'
    and attempt_row.actual_cost_micro_usd=14
    and attempt_row.actual_cost_milli_usd=1
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.a508_id(130)
) and (
  select run_row.cost_minor=1 and run_row.currency='USD'
    and run_row.input_token_count=1 and run_row.output_token_count=1
  from app.ai_runs run_row where run_row.id=pg_temp.a508_id(120)
),'failed output retains exact micro/milli usage while ai_runs stores one USD cent');

reset role;
set local role provena_web;
select is((
  private.load_sourcing_candidate_evaluation(
    pg_temp.a508_id(10),pg_temp.a508_id(1),pg_temp.a508_id(30),
    pg_temp.a508_id(100)
  )
)->>'outcome','failed',
  'the protected read exposes closed failed work state');

reset role;
set local role provena_migrator;
create temporary table a508_authorization on commit drop as
select private.authorize_sourcing_evaluation_replacement(
  pg_temp.a508_id(10),pg_temp.a508_id(1),pg_temp.a508_id(110),1,
  'Retry the exact invalid provider attempt.',pg_temp.a508_id(140),
  pg_temp.a508_id(141)
) response;
select ok((
  select response->>'outcome'='authorized'
    and (response->>'workGeneration')::bigint=2
    and (response->>'budgetIncrementMilliUsd')::bigint=176
  from a508_authorization
),'one active Member authorization advances the fenced generation and budget');
select is((
  private.authorize_sourcing_evaluation_replacement(
    pg_temp.a508_id(10),pg_temp.a508_id(1),pg_temp.a508_id(110),1,
    'Retry the exact invalid provider attempt.',pg_temp.a508_id(140),
    pg_temp.a508_id(141)
  )
)->>'outcome','authorized',
  'exact replacement authorization replay is idempotent');
select is((
  private.authorize_sourcing_evaluation_replacement(
    pg_temp.a508_id(10),pg_temp.a508_id(1),pg_temp.a508_id(110),1,
    'Try to buy a third attempt.',pg_temp.a508_id(142),pg_temp.a508_id(143)
  )
)->>'outcome','retries_exhausted',
  'a second lifetime replacement authorization is refused');

reset role;
set local role provena_migrator;
select ok((
  select work_row.work_generation=2 and work_row.status='pending'
    and work_row.authorized_scoring_milli_usd=352
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=pg_temp.a508_id(110)
) and (
  select pg_catalog.count(*)=1
  from app.sourcing_evaluation_replacement_authorizations authorization_row
  where authorization_row.work_item_id=pg_temp.a508_id(110)
),'the predecessor attempt remains retained under the single immutable replacement');

-- A newer Run settles first. The explicitly authorized predecessor then
-- settles late: both immutable evaluations survive, but the older Run may not
-- replace the newer current Candidate projection.
reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_runs
set status='completed',completed_at=now()
where id=pg_temp.a508_id(60);
insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  company_brain_version_id,requested_batch_size,status,returned_count,
  net_new_count,requested_by_member_id,started_at
) values(
  pg_temp.a508_id(160),pg_temp.a508_id(30),2,'crust_search',
  pg_temp.a508_id(50),pg_temp.a508_id(52),pg_temp.a508_id(54),100,
  'evaluating',1,1,pg_temp.a508_id(10),now()
);
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,provider_rank,is_net_new,eligibility,
  review_disposition,contact_safety_check_id
) values(
  pg_temp.a508_id(161),pg_temp.a508_id(160),pg_temp.a508_id(30),
  pg_temp.a508_id(50),pg_temp.a508_id(40),pg_temp.a508_id(70),
  pg_temp.a508_id(80),1,true,'eligible','pending',pg_temp.a508_id(90)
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
  pg_temp.a508_id(162),pg_temp.a508_id(161),pg_temp.a508_id(160),
  pg_temp.a508_id(30),pg_temp.a508_id(20),pg_temp.a508_id(40),
  pg_temp.a508_id(70),pg_temp.a508_id(80),pg_temp.a508_id(50),
  pg_temp.a508_id(90),1,'processing',1,1,policy_row.id,176,
  pg_temp.a508_id(163),policy_row.prompt_version_id,
  policy_row.prompt_schema_hash,policy_row.prompt_template_checksum,176,1
from app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-09-v1';
insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select
  pg_temp.a508_id(164),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000001','openai','gpt-5.6-terra',
  'processing','a508-newer-success',manifest,null,null,null,null,'USD',
  now(),0,'unknown','unknown'
from a508_manifest;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.a508_id(165),pg_temp.a508_id(162),1,1,pg_temp.a508_id(164),
  'openai-gpt-5.6-terra-2026-09-09-v1',
  'a5080000-0000-4000-8000-000000000001',repeat('b',64),100,100,
  176000,176,'calling',pg_temp.a508_id(166),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.a508_id(165)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.a508_id(165)::text,
  'v1|candidate_score|'||repeat('b',64),'processing',now(),now()+interval '30 days'
);

reset role;
set local session_replication_role=origin;
set local role provena_worker;
select is((
  private.settle_sourcing_candidate_evaluation(
    pg_temp.a508_id(165),pg_temp.a508_id(166),'succeeded',
    '{"measurementStatus":"measured","inputTokens":100,"outputTokens":25}',
    'resp_a508_newer',
    pg_temp.a508_output('matched',0.5,
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
    ),null,null
  )
)->>'outcome','accepted',
  'valid output atomically settles the newer Candidate evaluation');

reset role;
set local role provena_migrator;
select ok((
  select evaluation_row.score=50.0000
    and evaluation_row.tier=2
    and evaluation_row.evidence_coverage=1.0000
    and not evaluation_row.has_limited_evidence
    and not evaluation_row.all_positive_evidence_unknown
    and not evaluation_row.manual_review_required
    and evaluation_row.ranking_reason_criterion_ids=
      array['outbound_sales']::text[]
    and evaluation_row.ranking_reason_evidence_json=
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'::jsonb
  from app.candidate_evaluations evaluation_row
  where evaluation_row.sourcing_evaluation_attempt_id=pg_temp.a508_id(165)
) and (
  select projection.effect='positive' and projection.magnitude=3
    and projection.outcome='matched' and projection.fulfillment=0.5000
    and projection.severity=0 and projection.score_contribution=50.00000000
    and projection.evidence_field_ids=array['basic_profile.headline']::text[]
  from app.criterion_evaluations projection
  join app.candidate_evaluations evaluation_row
    on evaluation_row.id=projection.candidate_evaluation_id
  where evaluation_row.sourcing_evaluation_attempt_id=pg_temp.a508_id(165)
) and (
  select work_row.status='succeeded'
    and work_row.accepted_evaluation_id=evaluation_row.id
  from app.sourcing_evaluation_work_items work_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.sourcing_evaluation_attempt_id=pg_temp.a508_id(165)
  where work_row.id=pg_temp.a508_id(162)
) and (
  select candidacy_row.latest_evaluation_id=evaluation_row.id
    and candidacy_row.current_score=50.0000
    and candidacy_row.current_tier=2
  from app.candidacies candidacy_row
  join app.candidate_evaluations evaluation_row
    on evaluation_row.sourcing_evaluation_attempt_id=pg_temp.a508_id(165)
  where candidacy_row.id=pg_temp.a508_id(70)
) and (
  select run_row.status='succeeded' and run_row.input_token_count=100
    and run_row.output_token_count=25 and run_row.total_token_count=125
    and run_row.cost_minor=1
  from app.ai_runs run_row where run_row.id=pg_temp.a508_id(164)
) and (
  select effect_row.status='completed'
    and effect_row.response_json->>'externalId'='resp_a508_newer'
  from app.idempotency_records effect_row
  where effect_row.scope='provider_effect:openai'
    and effect_row.idempotency_key=
      'v1|candidate_score|'||pg_temp.a508_id(165)::text
),'evaluation, criterion evidence, deterministic score/tier, usage, effect and current projection settle together');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;
update app.sourcing_evaluation_work_items
set status='processing'
where id=pg_temp.a508_id(110);
insert into app.ai_runs(
  id,capability,prompt_version_id,provider,model,status,idempotency_key,
  input_manifest_json,input_token_count,output_token_count,total_token_count,
  cost_minor,currency,started_at,tool_call_count,
  usage_measurement_status,cost_calculation_status
) select
  pg_temp.a508_id(170),'candidate_scoring',
  'a5080000-0000-4000-8000-000000000001','openai','gpt-5.6-terra',
  'processing','a508-older-late-success',manifest,null,null,null,null,'USD',
  now(),0,'unknown','unknown'
from a508_manifest;
insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,claim_token,claimed_at,claim_expires_at,
  possible_dispatch_at,provider_effect_key
) values(
  pg_temp.a508_id(171),pg_temp.a508_id(110),2,2,pg_temp.a508_id(170),
  'openai-gpt-5.6-terra-2026-09-09-v1',
  'a5080000-0000-4000-8000-000000000001',repeat('c',64),100,100,
  176000,176,'calling',pg_temp.a508_id(172),now(),now()+interval '90 seconds',
  now(),'v1|candidate_score|'||pg_temp.a508_id(171)::text
);
insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.a508_id(171)::text,
  'v1|candidate_score|'||repeat('c',64),'processing',now(),now()+interval '30 days'
);

reset role;
set local session_replication_role=origin;
set local role provena_worker;
select is((
  private.settle_sourcing_candidate_evaluation(
    pg_temp.a508_id(171),pg_temp.a508_id(172),'succeeded',
    '{"measurementStatus":"unknown"}','resp_a508_older',
    pg_temp.a508_output('matched',1,
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]',
      '[{"fieldId":"basic_profile.headline","valueJson":"\"Outbound sales leader\""}]'
    ),null,null
  )
)->>'outcome','accepted',
  'the authorized older Run may retain a valid late evaluation');

reset role;
set local role provena_migrator;
select ok((
  select attempt_row.usage_measurement_status='unknown'
    and attempt_row.input_token_count is null
    and attempt_row.output_token_count is null
    and attempt_row.actual_cost_micro_usd is null
    and attempt_row.actual_cost_milli_usd is null
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.a508_id(171)
) and (
  select run_row.cost_minor is null
    and run_row.input_token_count is null
    and run_row.output_token_count is null
    and run_row.total_token_count is null
  from app.ai_runs run_row where run_row.id=pg_temp.a508_id(170)
),'unknown usage remains null rather than becoming zero');

select ok((
  select pg_catalog.count(*)=2
  from app.candidate_evaluations evaluation_row
  where evaluation_row.candidacy_id=pg_temp.a508_id(70)
) and (
  select candidacy_row.latest_evaluation_id=newer_evaluation.id
    and candidacy_row.current_score=50.0000
    and older_evaluation.score=100.0000
  from app.candidacies candidacy_row
  join app.candidate_evaluations newer_evaluation
    on newer_evaluation.sourcing_evaluation_attempt_id=pg_temp.a508_id(165)
  join app.candidate_evaluations older_evaluation
    on older_evaluation.sourcing_evaluation_attempt_id=pg_temp.a508_id(171)
  where candidacy_row.id=pg_temp.a508_id(70)
),'a late older Run retains history but cannot overwrite the newer Candidate projection');

select * from finish();
rollback;
