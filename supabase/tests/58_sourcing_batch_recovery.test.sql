-- A5-09 bounded evaluation delivery, recovery and runtime access boundary.
-- Synthetic identifiers only; no provider or network operation is performed.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a509_id(n integer)
returns uuid language sql immutable as $function$
  select ('58000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

create function pg_temp.a509_job(
  p_job_id uuid,p_run_id uuid,p_role_id uuid,p_company_id uuid,
  p_authorized_scoring bigint,p_reserved_scoring bigint
)
returns void language sql volatile as $function$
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
    p_job_id,p_run_id,p_role_id,p_company_id,pg_temp.a509_id(910),
    pg_temp.a509_id(911),pg_temp.a509_id(912),repeat('a',64),repeat('b',64),0,
    pg_temp.a509_id(913),pg_temp.a509_id(914),repeat('c',64),0,
    pg_temp.a509_id(915),pg_temp.a509_id(916),repeat('d',64),0,
    pg_temp.a509_id(5),pg_catalog.gen_random_uuid(),1,1,1,1,1,1,current_date,
    '2025-11-01','strategy-crustdata-compiler-v2',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',
    repeat('e',64),repeat('f',64),repeat('1',64),repeat('2',64),0,5000,
    100,1,'{}',repeat('3',64),'{}',repeat('4',64),'[]',repeat('5',64),
    'openai-gpt-5.6-terra-2026-09-09-v1',p_authorized_scoring,
    3000,3000,0,1,1,p_authorized_scoring,p_reserved_scoring
  )
$function$;

set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909120000'
    and minimum_runtime_revision='20260908022000'
),'A5-09 preserves the supported additive runtime floor');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app'
    and relation_row.relname in (
      'sourcing_batch_runtime_policy','sourcing_evaluation_call_permits',
      'sourcing_run_retry_authorizations','sourcing_run_retry_items',
      'sourcing_run_completion_revisions','sourcing_run_terminal_actions'
    )
    and relation_row.relkind='r' and relation_row.relrowsecurity
),6,'all A5-09 tables exist with RLS');

select ok(not exists(
  select 1
  from pg_catalog.unnest(array[
    'sourcing_batch_runtime_policy','sourcing_evaluation_call_permits',
    'sourcing_run_retry_authorizations','sourcing_run_retry_items',
    'sourcing_run_completion_revisions','sourcing_run_terminal_actions'
  ]) table_name
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct A5-09 table access');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'sourcing_run_retry_authorizations','sourcing_run_retry_items',
    'sourcing_run_completion_revisions','sourcing_run_terminal_actions'
  ]) table_name
  where not pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'SELECT'
    ) or pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'INSERT,UPDATE,DELETE'
    ) or not exists(
      select 1 from pg_catalog.pg_policy policy_row
      join pg_catalog.pg_class relation_row
        on relation_row.oid=policy_row.polrelid
      join pg_catalog.pg_namespace namespace_row
        on namespace_row.oid=relation_row.relnamespace
      join pg_catalog.pg_roles policy_role
        on policy_role.oid=any(policy_row.polroles)
      where namespace_row.nspname='app'
        and relation_row.relname=table_name
        and policy_role.rolname='provena_backup'
        and policy_row.polpermissive and policy_row.polcmd in ('*','r')
        and pg_catalog.pg_get_expr(
          policy_row.polqual,policy_row.polrelid
        )='true'
    )
),'backup reads exported A5-09 evidence through permissive RLS policies');

select ok(not pg_catalog.has_table_privilege(
    'provena_backup','app.sourcing_batch_runtime_policy','SELECT'
  ) and not pg_catalog.has_table_privilege(
    'provena_backup','app.sourcing_evaluation_call_permits','SELECT'
  ),'migration-recreated A5-09 policy and permit slots are excluded from backup data');

select is((select pg_catalog.count(*)::integer
  from app.sourcing_evaluation_call_permits),4,
  'exactly four durable evaluator permit slots are seeded');

select ok((select policy_row.evaluator_global_maximum=4
    and policy_row.evaluator_role_maximum=2
    and policy_row.parent_page_maximum=50
    and policy_row.transport_retry_maximum=5
    and policy_row.dispatch_recovery_maximum=2
  from app.sourcing_batch_runtime_policy policy_row where policy_row.singleton),
  'bounded concurrency, delivery and transport recovery are stored policy');

select ok(
  exists(
    select 1
    from pg_catalog.pg_trigger trigger_row
    join pg_catalog.pg_class relation_row
      on relation_row.oid=trigger_row.tgrelid
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid=relation_row.relnamespace
    where namespace_row.nspname='app'
      and relation_row.relname='sourcing_run_jobs'
      and trigger_row.tgname='sourcing_run_jobs_initialize_scoring_budget'
      and not trigger_row.tgisinternal
  ) and not pg_catalog.has_function_privilege(
    'provena_web','private.initialize_sourcing_run_scoring_budget()','EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker','private.initialize_sourcing_run_scoring_budget()','EXECUTE'
  ),
  'existing Run creation initializes the aggregate scoring budget behind an owner-only trigger'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker',
    'private.load_sourcing_evaluation_delivery_page(uuid,bigint,uuid,integer,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker','private.recover_sourcing_work(integer,integer,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web','private.recover_sourcing_work(integer,integer,uuid)',
    'EXECUTE'
  ),
  'delivery and recovery doors are worker-only'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web','private.load_sourcing_run_progress(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.retry_sourcing_run_missing(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.cancel_sourcing_run(uuid,uuid,uuid,uuid,bigint,bigint,text,text,uuid,uuid)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'authenticated','private.load_sourcing_run_progress(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'aggregate progress, retry and terminal controls are web-role doors only'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.claim_sourcing_candidate_evaluation(uuid,bigint,uuid,uuid,integer,jsonb,text,integer)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web',
    'private.authorize_sourcing_evaluation_replacement(uuid,uuid,uuid,bigint,text,uuid,uuid)',
    'EXECUTE'
  ),
  'superseded delivery-unaware and per-item authorization doors are revoked'
);

select ok((
  select
    pg_catalog.strpos(definition,'perform 1 from app.companies')>0
    and pg_catalog.strpos(definition,'perform 1 from app.companies')
      <pg_catalog.strpos(definition,'perform 1 from app.roles')
    and pg_catalog.strpos(definition,'perform 1 from app.roles')
      <pg_catalog.strpos(definition,'perform 1 from app.sourcing_runs')
    and pg_catalog.strpos(definition,'perform 1 from app.sourcing_runs')
      <pg_catalog.strpos(definition,'from app.sourcing_run_jobs detail_row')
    and pg_catalog.strpos(definition,'from app.sourcing_run_jobs detail_row')
      <pg_catalog.strpos(
        definition,'admission:=private.load_sourcing_evaluation_work_admission'
      )
    and pg_catalog.strpos(
      definition,'admission:=private.load_sourcing_evaluation_work_admission'
    )<pg_catalog.strpos(
      definition,'permit_slot_value:=private.acquire_sourcing_evaluation_permit'
    )
    and pg_catalog.strpos(
      definition,'permit_slot_value:=private.acquire_sourcing_evaluation_permit'
    )<pg_catalog.strpos(
      definition,'select attempt_row.* into attempt_record'
    )
  from (
    select pg_catalog.pg_get_functiondef(
      'private.claim_sourcing_candidate_evaluation(uuid,bigint,bigint,uuid,uuid,integer,jsonb,text,integer)'::pg_catalog.regprocedure
    ) definition
  ) claim_definition
), 'claim locks Company, Role, Run, job, work, permit and attempt in order');

select ok((
  select
    pg_catalog.strpos(definition,'perform 1 from app.companies')>0
    and pg_catalog.strpos(definition,'perform 1 from app.companies')
      <pg_catalog.strpos(definition,'perform 1 from app.roles')
    and pg_catalog.strpos(definition,'perform 1 from app.roles')
      <pg_catalog.strpos(definition,'perform 1 from app.sourcing_runs')
    and pg_catalog.strpos(definition,'perform 1 from app.sourcing_runs')
      <pg_catalog.strpos(definition,'perform 1 from app.sourcing_run_jobs')
    and pg_catalog.strpos(definition,'perform 1 from app.sourcing_run_jobs')
      <pg_catalog.strpos(
        definition,'perform 1 from app.sourcing_evaluation_work_items'
      )
    and pg_catalog.strpos(
      definition,'perform 1 from app.sourcing_evaluation_work_items'
    )<pg_catalog.strpos(
      definition,'perform 1 from app.sourcing_evaluation_call_permits'
    )
    and pg_catalog.strpos(
      definition,'perform 1 from app.sourcing_evaluation_call_permits'
    )<pg_catalog.strpos(
      definition,'perform 1 from app.sourcing_evaluation_attempts'
    )
  from (
    select pg_catalog.pg_get_functiondef(
      'private.settle_sourcing_candidate_evaluation(uuid,uuid,text,jsonb,text,jsonb,text,text,text,smallint,text)'::pg_catalog.regprocedure
    ) definition
  ) settlement_definition
), 'settlement uses the same ancestor, work, permit and attempt lock order');

select ok((
  select
    pg_catalog.strpos(work_loop,'perform 1 from app.companies')>0
    and pg_catalog.strpos(work_loop,'perform 1 from app.companies')
      <pg_catalog.strpos(work_loop,'perform 1 from app.roles')
    and pg_catalog.strpos(work_loop,'perform 1 from app.roles')
      <pg_catalog.strpos(work_loop,'select run_row.* into run_record')
    and pg_catalog.strpos(work_loop,'select run_row.* into run_record')
      <pg_catalog.strpos(work_loop,'perform 1 from app.sourcing_run_jobs')
    and pg_catalog.strpos(work_loop,'perform 1 from app.sourcing_run_jobs')
      <pg_catalog.strpos(
        work_loop,'where work_row.id=subject_id for update skip locked'
      )
    and pg_catalog.strpos(
      work_loop,'where work_row.id=subject_id for update skip locked'
    )
      <pg_catalog.strpos(
        work_loop,'perform 1 from app.sourcing_evaluation_call_permits'
      )
    and pg_catalog.strpos(
      work_loop,'perform 1 from app.sourcing_evaluation_call_permits'
    )<pg_catalog.strpos(work_loop,'select attempt_row.* into attempt_record')
  from (
    select pg_catalog.split_part(
      pg_catalog.pg_get_functiondef(
        'private.recover_sourcing_work(integer,integer,uuid)'::pg_catalog.regprocedure
      ),'foreach subject_id in array work_ids loop',2
    ) work_loop
  ) recovery_definition
), 'recovery selects IDs unlocked then uses the shared lock order');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a509_id(5),pg_temp.a509_id(900),
  'a509@example.test','A5-09 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a509_id(6),'A5-09 Company','a509-company','UTC',
  pg_temp.a509_id(5));
insert into app.roles(
  id,company_id,title,status,time_zone,created_by_member_id,activated_at
)
select pg_temp.a509_id(role_number),pg_temp.a509_id(6),
  'Synthetic Role '||role_number::text,'active','UTC',pg_temp.a509_id(5),now()
from pg_catalog.unnest(array[2,22,23,24,25]) role_number;

insert into app.sourcing_runs(
  id,role_id,run_number,source,strategy_version_id,role_brain_version_id,
  requested_batch_size,status,requested_by_member_id,started_at
) values
(
  pg_temp.a509_id(1),pg_temp.a509_id(2),1,'crust_search',
  pg_temp.a509_id(3),pg_temp.a509_id(4),100,'evaluating',
  pg_temp.a509_id(5),now()
),(
  pg_temp.a509_id(10),pg_temp.a509_id(22),1,'crust_search',
  pg_temp.a509_id(3),pg_temp.a509_id(4),100,'evaluating',
  pg_temp.a509_id(5),now()
),(
  pg_temp.a509_id(20),pg_temp.a509_id(23),1,'crust_search',
  pg_temp.a509_id(3),pg_temp.a509_id(4),100,'partially_completed',
  pg_temp.a509_id(5),now()
),(
  pg_temp.a509_id(30),pg_temp.a509_id(24),1,'crust_search',
  pg_temp.a509_id(3),pg_temp.a509_id(4),100,'partially_completed',
  pg_temp.a509_id(5),now()
),(
  pg_temp.a509_id(40),pg_temp.a509_id(25),1,'crust_search',
  pg_temp.a509_id(3),pg_temp.a509_id(4),100,'evaluating',
  pg_temp.a509_id(5),now()
);

insert into app.job_runs(
  id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
  idempotency_key,input_json,started_at,correlation_id,claim_token,
  lease_expires_at,trigger_kind,workflow_outbox_event_id
) values(
  pg_temp.a509_id(12),'execute-sourcing-run-v1','bulk','sourcing_run',
  pg_temp.a509_id(1),'processing',1,'a509-receipt-recovery',
  pg_catalog.jsonb_build_object(
    'companyId',pg_temp.a509_id(6),'roleId',pg_temp.a509_id(2),
    'sourcingRunId',pg_temp.a509_id(1)
  ),now(),pg_temp.a509_id(7),pg_temp.a509_id(16),
  now()+interval '90 seconds','sourcing_run_initial',pg_temp.a509_id(17)
);
select pg_temp.a509_job(pg_temp.a509_id(12),pg_temp.a509_id(1),
  pg_temp.a509_id(2),pg_temp.a509_id(6),8976,0);
select pg_temp.a509_job(pg_temp.a509_id(11),pg_temp.a509_id(10),
  pg_temp.a509_id(22),pg_temp.a509_id(6),176,0);
select pg_temp.a509_job(pg_temp.a509_id(21),pg_temp.a509_id(20),
  pg_temp.a509_id(23),pg_temp.a509_id(6),176,176);
select pg_temp.a509_job(pg_temp.a509_id(31),pg_temp.a509_id(30),
  pg_temp.a509_id(24),pg_temp.a509_id(6),176,0);
select pg_temp.a509_job(pg_temp.a509_id(41),pg_temp.a509_id(40),
  pg_temp.a509_id(25),pg_temp.a509_id(6),176,176);

insert into app.sourcing_search_receipts(
  id,sourcing_run_id,job_run_id,provider_attempt_id,
  provider_connection_id,generation,schema_version,api_version,request_hash,
  response_checksum,response_bytes,returned_count,normalized_response_json,
  selected_for_ingestion,ingestion_state,next_ordinal,ingested_count,
  quarantined_count,observed_at
) values(
  pg_temp.a509_id(13),pg_temp.a509_id(1),pg_temp.a509_id(12),
  pg_temp.a509_id(14),pg_temp.a509_id(15),1,1,'2025-11-01',repeat('f',64),
  repeat('e',64),2,0,'{}',true,'pending',0,0,0,now()
);

insert into app.sourcing_evaluation_work_items(
  id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
  candidacy_id,profile_snapshot_id,strategy_version_id,
  contact_safety_check_id,work_generation,status,scoring_policy_version,
  thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
  correlation_id,scoring_prompt_version_id,scoring_prompt_schema_hash,
  scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  registered_completion_revision,recovery_at
)
select
  pg_temp.a509_id(100+ordinal),pg_temp.a509_id(200+ordinal),
  pg_temp.a509_id(1),pg_temp.a509_id(2),pg_temp.a509_id(6),
  pg_temp.a509_id(300+ordinal),pg_temp.a509_id(400+ordinal),
  pg_temp.a509_id(500+ordinal),pg_temp.a509_id(3),
  pg_temp.a509_id(600+ordinal),1,'pending',1,1,policy_row.id,
  policy_row.reserved_cost_milli_usd_per_attempt,pg_temp.a509_id(7),
  policy_row.prompt_version_id,policy_row.prompt_schema_hash,
  policy_row.prompt_template_checksum,
  policy_row.reserved_cost_milli_usd_per_attempt,1,now()+interval '1 hour'
from pg_catalog.generate_series(1,51) ordinal
cross join app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-09-v1';

insert into app.sourcing_evaluation_work_items(
  id,sourcing_run_result_id,sourcing_run_id,role_id,company_id,person_id,
  candidacy_id,profile_snapshot_id,strategy_version_id,
  contact_safety_check_id,work_generation,status,scoring_policy_version,
  thresholds_version,scoring_cost_policy_id,reserved_scoring_milli_credits,
  correlation_id,scoring_prompt_version_id,scoring_prompt_schema_hash,
  scoring_prompt_template_checksum,authorized_scoring_milli_usd,
  registered_completion_revision,failure_code,completed_at,recovery_at
)
select fixture.work_id,fixture.result_id,fixture.run_id,fixture.role_id,
  pg_temp.a509_id(6),fixture.person_id,fixture.candidacy_id,
  fixture.profile_id,pg_temp.a509_id(3),fixture.safety_id,1,
  fixture.status,1,1,policy_row.id,
  policy_row.reserved_cost_milli_usd_per_attempt,pg_temp.a509_id(7),
  policy_row.prompt_version_id,policy_row.prompt_schema_hash,
  policy_row.prompt_template_checksum,
  policy_row.reserved_cost_milli_usd_per_attempt,1,
  fixture.failure_code,fixture.completed_at,fixture.recovery_at
from (values
  (pg_temp.a509_id(700),pg_temp.a509_id(703),pg_temp.a509_id(20),
    pg_temp.a509_id(23),pg_temp.a509_id(701),pg_temp.a509_id(702),
    pg_temp.a509_id(704),pg_temp.a509_id(705),'failed'::text,
    'invalid_schema'::text,now(),null::timestamptz),
  (pg_temp.a509_id(710),pg_temp.a509_id(713),pg_temp.a509_id(30),
    pg_temp.a509_id(24),pg_temp.a509_id(711),pg_temp.a509_id(712),
    pg_temp.a509_id(714),pg_temp.a509_id(715),'pending'::text,
    null::text,null::timestamptz,now()+interval '1 hour'),
  (pg_temp.a509_id(720),pg_temp.a509_id(723),pg_temp.a509_id(40),
    pg_temp.a509_id(25),pg_temp.a509_id(721),pg_temp.a509_id(722),
    pg_temp.a509_id(724),pg_temp.a509_id(725),'processing'::text,
    null::text,null::timestamptz,null::timestamptz)
) fixture(
  work_id,result_id,run_id,role_id,person_id,candidacy_id,profile_id,
  safety_id,status,failure_code,completed_at,recovery_at
)
cross join app.sourcing_scoring_cost_policies policy_row
where policy_row.id='openai-gpt-5.6-terra-2026-09-09-v1';

insert into app.sourcing_evaluation_attempts(
  id,work_item_id,work_generation,attempt_number,ai_run_id,
  scoring_cost_policy_id,scoring_prompt_version_id,input_manifest_checksum,
  input_utf8_bytes,estimated_input_tokens,reserved_cost_micro_usd,
  reserved_cost_milli_usd,status,outcome,claim_token,claimed_at,
  claim_expires_at,provider_effect_key,error_code,completed_at
) values(
  pg_temp.a509_id(800),pg_temp.a509_id(700),1,1,pg_temp.a509_id(801),
  'openai-gpt-5.6-terra-2026-09-09-v1',
  'a5080000-0000-4000-8000-000000000001',repeat('8',64),100,100,
  176000,176,'failed','invalid_schema',pg_temp.a509_id(802),now(),
  now()+interval '90 seconds',
  'v1|candidate_score|'||pg_temp.a509_id(800)::text,
  'invalid_schema',now()
),(
  pg_temp.a509_id(810),pg_temp.a509_id(720),1,1,pg_temp.a509_id(811),
  'openai-gpt-5.6-terra-2026-09-09-v1',
  'a5080000-0000-4000-8000-000000000001',repeat('9',64),100,100,
  176000,176,'reserved',null,pg_temp.a509_id(812),now(),
  now()+interval '90 seconds',
  'v1|candidate_score|'||pg_temp.a509_id(810)::text,
  null,null
);

insert into app.idempotency_records(
  scope,idempotency_key,request_hash,status,started_at,expires_at
) values(
  'provider_effect:openai',
  'v1|candidate_score|'||pg_temp.a509_id(810)::text,
  'v1|candidate_score|'||repeat('9',64),'processing',now(),
  now()+interval '30 days'
);

insert into app.candidacies(
  id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at
) values(
  pg_temp.a509_id(830),pg_temp.a509_id(25),pg_temp.a509_id(831),
  'surfaced',pg_temp.a509_id(832),now()
);
reset role;
-- The compact fixture intentionally omits unrelated A5-06 parent graphs, so
-- replica mode remains local to this rolled-back transaction while the
-- SECURITY DEFINER command logic is exercised.
set local role provena_migrator;
update app.sourcing_evaluation_work_items
set recovery_at=pg_catalog.clock_timestamp()+interval '2 minutes',
  lock_version=lock_version+1
where id=pg_temp.a509_id(101);
set local role provena_worker;

create temporary table a509_page on commit drop as
select private.load_sourcing_evaluation_delivery_page(
  pg_temp.a509_id(1),1,null,50,pg_temp.a509_id(8)
) response;

select ok((select response->>'outcome'='ready'
    and pg_catalog.jsonb_array_length(response->'deliveries')=50
    and response->>'nextWorkItemId' is not null
  from a509_page),
  'delivery pages are exactly bounded at fifty with a stable continuation');

select is((
  private.load_sourcing_evaluation_delivery_page(
    pg_temp.a509_id(1),1,null,49,pg_temp.a509_id(8)
  )
)->>'outcome','stale',
  'callers cannot choose a different delivery bound');

select is((
  private.reserve_sourcing_evaluation_delivery(
    pg_temp.a509_id(1),pg_temp.a509_id(101),pg_temp.a509_id(2),1,0,
    pg_temp.a509_id(8)
  )
)->>'outcome','reserved',
  'the exact run, role, generation, ordinal and correlation reserve delivery');

select is((
  private.acknowledge_sourcing_evaluation_delivery(
    pg_temp.a509_id(1),pg_temp.a509_id(101),pg_temp.a509_id(2),1,0,
    pg_temp.a509_id(8)
  )
)->>'outcome','acknowledged',
  'transport acknowledgement is recorded after handoff');

reset role;
set local role provena_migrator;
create temporary table a509_ack_deadline on commit drop as
select recovery_at,dispatch_acknowledged_at,delivery_ordinal,work_generation
from app.sourcing_evaluation_work_items where id=pg_temp.a509_id(101);
select ok((
  select work_row.recovery_at=work_row.dispatch_acknowledged_at+
    pg_catalog.make_interval(secs=>policy_row.recovery_after_seconds+
      ((select pg_catalog.count(*)::integer
        from app.sourcing_evaluation_work_items cohort
        where cohort.sourcing_run_id=work_row.sourcing_run_id
          and cohort.registered_completion_revision=
            work_row.registered_completion_revision)
        +policy_row.evaluator_role_maximum-1)
      /policy_row.evaluator_role_maximum*policy_row.claim_lease_seconds)
  from app.sourcing_evaluation_work_items work_row
  cross join app.sourcing_batch_runtime_policy policy_row
  where work_row.id=pg_temp.a509_id(101) and policy_row.singleton
),'acknowledged work receives a frozen queue allowance for its full bounded cohort');
select ok((select recovery_at>pg_catalog.clock_timestamp()+interval '2 minutes'
  from a509_ack_deadline),
  'a slow acknowledged queue cannot consume the two-minute dispatch recovery budget');
set local role provena_worker;

select is((
  private.acknowledge_sourcing_evaluation_delivery(
    pg_temp.a509_id(1),pg_temp.a509_id(101),pg_temp.a509_id(2),1,0,
    pg_temp.a509_id(8)
  )
)->>'outcome','replayed',
  'duplicate acknowledgement is idempotent');

reset role;
set local role provena_migrator;
select ok((select row(work_row.recovery_at,work_row.dispatch_acknowledged_at,
    work_row.delivery_ordinal,work_row.work_generation)=
  row(saved.recovery_at,saved.dispatch_acknowledged_at,
    saved.delivery_ordinal,saved.work_generation)
  from app.sourcing_evaluation_work_items work_row
  cross join a509_ack_deadline saved where work_row.id=pg_temp.a509_id(101)),
  'acknowledgement replay cannot extend the queue deadline or replace delivery identity');

-- Reproduce the live failure: the transport accepted a cohort, but this row
-- is still queued after the old two-minute watchdog. Do not wait in the test.
savepoint a509_queued_ack;
update app.sourcing_evaluation_work_items
set recovery_at=now()+interval '1 hour';
update app.sourcing_evaluation_work_items
set dispatch_acknowledged_at=dispatch_acknowledged_at-interval '3 minutes',
  recovery_at=(select recovery_at-interval '3 minutes' from a509_ack_deadline)
where id=pg_temp.a509_id(101);
set local role provena_worker;
select private.recover_sourcing_work(10,100,pg_temp.a509_id(9)) as queued_recovery \gset
set local role provena_migrator;
select status='pending' and delivery_ordinal=0 and recovery_count=0
  and accepted_evaluation_id is null as queued_identity_preserved
from app.sourcing_evaluation_work_items where id=pg_temp.a509_id(101) \gset
rollback to savepoint a509_queued_ack;
select ok(:'queued_identity_preserved'::boolean and not exists(
  select 1 from pg_catalog.jsonb_array_elements(
    :'queued_recovery'::jsonb->'deliveryReservations') reservation
  where reservation->>'workItemId'=pg_temp.a509_id(101)::text
),'recovery preserves the original acknowledged delivery beyond the former watchdog');

update app.sourcing_evaluation_work_items
set delivery_correlation_id=pg_temp.a509_id(8)
where id in (
  pg_temp.a509_id(102),pg_temp.a509_id(103),
  pg_temp.a509_id(104),pg_temp.a509_id(105)
);
update app.sourcing_evaluation_work_items
set role_id=pg_temp.a509_id(99)
where id in (pg_temp.a509_id(104),pg_temp.a509_id(105));
create temporary table a509_permits(
  ordinal integer primary key,slot_number smallint
) on commit drop;
insert into a509_permits values
  (1,private.acquire_sourcing_evaluation_permit(
    pg_temp.a509_id(101),1,0,pg_temp.a509_id(901),90));
insert into a509_permits values
  (2,private.acquire_sourcing_evaluation_permit(
    pg_temp.a509_id(102),1,0,pg_temp.a509_id(902),90));
insert into a509_permits values
  (3,private.acquire_sourcing_evaluation_permit(
    pg_temp.a509_id(103),1,0,pg_temp.a509_id(903),90));
insert into a509_permits values
  (4,private.acquire_sourcing_evaluation_permit(
    pg_temp.a509_id(104),1,0,pg_temp.a509_id(904),90));
insert into a509_permits values
  (5,private.acquire_sourcing_evaluation_permit(
    pg_temp.a509_id(105),1,0,pg_temp.a509_id(905),90));
select ok((select pg_catalog.count(*) filter(where slot_number is not null)=4
    and (pg_catalog.array_agg(slot_number order by ordinal))[3] is null
  from a509_permits),
  'durable admission enforces four total permits and two for one Role');
select private.release_sourcing_evaluation_permit(
  pg_temp.a509_id(101),1,pg_temp.a509_id(901));
select private.release_sourcing_evaluation_permit(
  pg_temp.a509_id(102),1,pg_temp.a509_id(902));
select private.release_sourcing_evaluation_permit(
  pg_temp.a509_id(104),1,pg_temp.a509_id(904));
select private.release_sourcing_evaluation_permit(
  pg_temp.a509_id(105),1,pg_temp.a509_id(905));

reset role;
set local role provena_worker;
create temporary table a509_reconcile on commit drop as
select private.reconcile_sourcing_run(
  pg_temp.a509_id(10),pg_temp.a509_id(906)
) response;
select ok((select response->>'outcome'='reconciled'
    and response->>'status'='completed'
    and response->>'completionRevision'='1'
    and response->>'countsChecksum'~'^[0-9a-f]{64}$'
  from a509_reconcile),
  'reconciliation atomically records a successful completion revision');

reset role;
set local role provena_migrator;
select ok((select completion_row.terminal_status='completed'
    and completion_row.completion_revision=1
    and completion_row.expansion_trigger_status='unavailable'
  from app.sourcing_run_completion_revisions completion_row
  where completion_row.sourcing_run_id=pg_temp.a509_id(10)),
  'completion history is exact and keeps expansion explicitly unavailable');

reset role;
set local role provena_web;
create temporary table a509_retry_progress on commit drop as
select private.load_sourcing_run_progress(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(23),
  pg_temp.a509_id(20)
) response;
create temporary table a509_retry_quote on commit drop as
select private.load_sourcing_run_retry_quote(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(23),
  pg_temp.a509_id(20),1,1,
  (select response#>>'{progress,progressChecksum}'
    from a509_retry_progress)
) response;
select ok((select response->>'outcome'='available'
    and response#>>'{quote,additionalSearchMilliCredits}'='0'
    and response#>>'{quote,additionalScoringMilliUsd}'='176'
    and response#>>'{quote,evaluationReplacementCount}'='1'
  from a509_retry_quote),
  'the server prices missing scoring in milli-USD without Search credits');
create temporary table a509_retry on commit drop as
select private.retry_sourcing_run_missing(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(23),
  pg_temp.a509_id(20),1,1,
  (select response#>>'{progress,progressChecksum}'
    from a509_retry_progress),
  (select response#>>'{quote,quoteChecksum}' from a509_retry_quote),
  'Retry the exact missing evaluation.',pg_temp.a509_id(907),
  pg_temp.a509_id(908)
) response;
select is((select response->>'outcome' from a509_retry),'authorized',
  'one aggregate Retry-missing authorization is accepted');
select is((private.retry_sourcing_run_missing(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(23),
  pg_temp.a509_id(20),1,1,
  (select response#>>'{progress,progressChecksum}'
    from a509_retry_progress),
  (select response#>>'{quote,quoteChecksum}' from a509_retry_quote),
  'Retry the exact missing evaluation.',pg_temp.a509_id(907),
  pg_temp.a509_id(908)
))->>'outcome','replayed',
  'exact aggregate Retry-missing replay spends no second authorization');

reset role;
set local role provena_migrator;
select ok((select detail_row.authorized_scoring_ceiling_milli_usd=352
    and detail_row.reserved_scoring_ceiling_milli_usd=176
  from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id=pg_temp.a509_id(20)) and (
    select work_row.work_generation=2 and work_row.status='pending'
      and work_row.authorized_scoring_milli_usd=352
    from app.sourcing_evaluation_work_items work_row
    where work_row.id=pg_temp.a509_id(700)
  ) and (select pg_catalog.count(*)=1
    from app.sourcing_run_retry_authorizations authorization_row
    where authorization_row.sourcing_run_id=pg_temp.a509_id(20)),
  'aggregate and per-work budget fences advance once and retain prior reserve');

reset role;
set local role provena_web;
create temporary table a509_close_progress on commit drop as
select private.load_sourcing_run_progress(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(24),
  pg_temp.a509_id(30)
) response;
select ok(
  (private.load_sourcing_run_retry_quote(
    pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(24),
    pg_temp.a509_id(30),1,1,'not-a-checksum'
  ))->>'outcome'='stale'
  and (private.close_sourcing_run_with_failures(
    pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(24),
    pg_temp.a509_id(30),1,1,
    (select response#>>'{progress,progressChecksum}'
      from a509_close_progress),
    null,pg_temp.a509_id(914),pg_temp.a509_id(915)
  ))->>'outcome'='stale'
  and (private.cancel_sourcing_run(
    pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(25),
    pg_temp.a509_id(40),1,1,repeat('a',64),null,
    pg_temp.a509_id(916),pg_temp.a509_id(917)
  ))->>'outcome'='stale',
  'retry and terminal controls reject malformed or reasonless commands'
);
select is((private.close_sourcing_run_with_failures(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(24),
  pg_temp.a509_id(30),1,1,
  (select response#>>'{progress,progressChecksum}'
    from a509_close_progress),
  'Retain the accepted partial batch.',pg_temp.a509_id(909),
  pg_temp.a509_id(910)
))->>'outcome','closed',
  'Close-with-failures terminalizes one exact partial Run');

reset role;
set local role provena_migrator;
select ok((select run_row.status='failed'
    and run_row.failure_code='partial_results_retained'
  from app.sourcing_runs run_row where run_row.id=pg_temp.a509_id(30)) and (
    select completion_row.terminal_status='failed'
      and completion_row.failure_code='partial_results_retained'
    from app.sourcing_run_completion_revisions completion_row
    where completion_row.sourcing_run_id=pg_temp.a509_id(30)
  ),
  'Close stores canonical partial-results-retained terminal evidence');

update app.sourcing_evaluation_work_items
set delivery_correlation_id=pg_temp.a509_id(911)
where id=pg_temp.a509_id(720);
create temporary table a509_cancel_permit on commit drop as
select private.acquire_sourcing_evaluation_permit(
  pg_temp.a509_id(720),1,0,pg_temp.a509_id(812),90
) slot_number;
update app.sourcing_evaluation_attempts
set delivery_ordinal=0,delivery_correlation_id=pg_temp.a509_id(911),
  permit_slot=(select slot_number from a509_cancel_permit)
where id=pg_temp.a509_id(810);

reset role;
set local role provena_web;
create temporary table a509_cancel_progress on commit drop as
select private.load_sourcing_run_progress(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(25),
  pg_temp.a509_id(40)
) response;
select is((private.cancel_sourcing_run(
  pg_temp.a509_id(5),pg_temp.a509_id(900),pg_temp.a509_id(25),
  pg_temp.a509_id(40),1,1,
  (select response#>>'{progress,progressChecksum}'
    from a509_cancel_progress),
  'Cancel before the model call starts.',pg_temp.a509_id(912),
  pg_temp.a509_id(913)
))->>'outcome','cancelled',
  'Cancel terminalizes the exact active Run');

reset role;
set local role provena_worker;
select is((private.mark_sourcing_candidate_evaluation_calling(
  pg_temp.a509_id(810),pg_temp.a509_id(812),
  'v1|candidate_score|'||pg_temp.a509_id(810)::text
))->>'outcome','terminal',
  'a cancel between claim and calling prevents a new paid model dispatch');

reset role;
set local role provena_migrator;
select ok((select attempt_row.status='failed'
    and attempt_row.outcome='lifecycle_stopped'
    and attempt_row.possible_dispatch_at is null
  from app.sourcing_evaluation_attempts attempt_row
  where attempt_row.id=pg_temp.a509_id(810)) and (
    select completion_row.scoring_processing_count=1
    from app.sourcing_run_completion_revisions completion_row
    where completion_row.sourcing_run_id=pg_temp.a509_id(40)
  ),
  'late terminal settlement is retained without rewriting completion history');

reset role;
set local role provena_migrator;
update app.sourcing_evaluation_work_items
set recovery_at=now()-interval '1 second',
  dispatch_acknowledged_at=null,lock_version=lock_version+1
where id=pg_temp.a509_id(101);

reset role;
set local role provena_worker;
create temporary table a509_recovery on commit drop as
select private.recover_sourcing_work(10,20,pg_temp.a509_id(9)) response;

select ok((select (response->>'workItemsExamined')::integer=1
    and pg_catalog.jsonb_array_length(response->'deliveryReservations')=1
    and (response#>>'{deliveryReservations,0,deliveryOrdinal}')::bigint=1
    and (select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(
        response#>'{deliveryReservations,0}'
      ))=6
  from a509_recovery),
  'recovery emits one IDs-only successor delivery with a new ordinal');

select ok((select pg_catalog.jsonb_array_length(response->'receiptRuns')=1
    and response#>>'{receiptRuns,0,correlationId}'=pg_temp.a509_id(7)::text
    and (private.load_sourcing_search_receipt(
      pg_temp.a509_id(1),1,
      (response#>>'{receiptRuns,0,correlationId}')::uuid
    ))->>'outcome'='ready'
  from a509_recovery),
  'receipt recovery returns the persisted business correlation and resumes');

reset role;
set local role provena_migrator;
select is((private.load_sourcing_evaluation_work_admission(
  pg_temp.a509_id(101),1,1,pg_temp.a509_id(9)
))->>'outcome','ready',
  'recovered delivery correlation delegates with stored business correlation');

select ok((select work_row.delivery_ordinal=1
    and work_row.delivery_correlation_id=pg_temp.a509_id(9)
    and work_row.status='pending'
  from app.sourcing_evaluation_work_items work_row
  where work_row.id=pg_temp.a509_id(101)),
  'recovery preserves business intent while replacing only delivery identity');

insert into app.people(id,full_name)
values(pg_temp.a509_id(831),'Synthetic late terminal candidate');
insert into app.sourcing_run_results(
  id,sourcing_run_id,role_id,strategy_version_id,person_id,candidacy_id,
  profile_snapshot_id,is_net_new,eligibility
) values(
  pg_temp.a509_id(839),pg_temp.a509_id(40),pg_temp.a509_id(25),
  pg_temp.a509_id(3),pg_temp.a509_id(831),pg_temp.a509_id(830),
  pg_temp.a509_id(833),true,'eligible'
);
insert into app.candidate_evaluations(
  id,sourcing_run_result_id,role_id,person_id,candidacy_id,
  strategy_version_id,profile_snapshot_id,ai_run_id,score,tier,
  ranking_reason,thresholds_version
) values(
  pg_temp.a509_id(840),pg_temp.a509_id(839),pg_temp.a509_id(25),
  pg_temp.a509_id(831),pg_temp.a509_id(830),pg_temp.a509_id(3),
  pg_temp.a509_id(833),pg_temp.a509_id(841),99,1,
  'Synthetic late terminal evaluation.',1
);

reset role;
set local session_replication_role=origin;
set local role provena_migrator;
update app.candidacies candidacy_row set
  latest_evaluation_id=pg_temp.a509_id(840),current_score=99,current_tier=1,
  current_ranking_reason='Synthetic late terminal evaluation.',
  lock_version=candidacy_row.lock_version+1
where candidacy_row.id=pg_temp.a509_id(830);
select ok((select candidacy_row.latest_evaluation_id is null
    and candidacy_row.current_score is null
  from app.candidacies candidacy_row
  where candidacy_row.id=pg_temp.a509_id(830)),
  'late terminal evaluation cannot reopen the current Candidate projection');

select throws_ok(
  $$update app.sourcing_run_completion_revisions
    set returned_count=returned_count+1
    where sourcing_run_id=pg_temp.a509_id(10)$$,
  '55000','immutable product history rows cannot be updated or deleted',
  'completion revisions remain immutable after reconciliation'
);

select * from finish();
rollback;
