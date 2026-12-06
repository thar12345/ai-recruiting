begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.candidate_compensation_is_valid(p_value jsonb)
returns boolean language plpgsql immutable set search_path = ''
as $function$
declare
  component jsonb;
  component_name text;
  minimum_sum bigint := 0;
  maximum_sum bigint := 0;
  minimum_confidence integer := 5;
  total_available boolean;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or pg_catalog.pg_column_size(p_value) > 20000
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 7
    or p_value -> 'schemaVersion' is distinct from '1'::jsonb
    or coalesce(p_value ->> 'currency', '') !~ '^[A-Z]{3}$'
    or pg_catalog.jsonb_typeof(p_value -> 'currentRole') <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value -> 'currentRole')) <> 2
    or pg_catalog.jsonb_typeof(p_value #> '{currentRole,employer}') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_value #> '{currentRole,title}') is distinct from 'string'
    or pg_catalog.length(pg_catalog.btrim(coalesce(p_value #>> '{currentRole,employer}', ''))) not between 1 and 300
    or pg_catalog.length(pg_catalog.btrim(coalesce(p_value #>> '{currentRole,title}', ''))) not between 1 and 300
  then return false; end if;
  total_available := p_value #>> '{total,status}' = 'estimated';
  foreach component_name in array array['base','bonus','equity','total'] loop
    component := p_value -> component_name;
    if component is null or pg_catalog.jsonb_typeof(component) <> 'object' then return false; end if;
    if component ->> 'status' = 'unavailable' then
      if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(component)) <> 2
        or coalesce(component ->> 'reason','') not in ('current_role_unknown','insufficient_information','currency_unknown','component_unknown')
        or (component_name <> 'total' and total_available)
      then return false; end if;
    elsif component ->> 'status' = 'estimated' then
      if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(component)) <> 4
        or pg_catalog.jsonb_typeof(component -> 'confidence') is distinct from 'number'
        or coalesce(component ->> 'confidence','') !~ '^[1-4]$'
        or coalesce(component ->> 'confidenceReason','') not in ('role_and_market_clear','limited_history','role_scope_unclear','location_unknown','component_assumptions')
        or pg_catalog.jsonb_typeof(component -> 'range') <> 'object'
        or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(component -> 'range')) <> 2
        or pg_catalog.jsonb_typeof(component #> '{range,min}') is distinct from 'number'
        or pg_catalog.jsonb_typeof(component #> '{range,max}') is distinct from 'number'
        or coalesce(component #>> '{range,min}', '') !~ '^[0-9]{1,9}$'
        or coalesce(component #>> '{range,max}', '') !~ '^[0-9]{1,9}$'
      then return false; end if;
      if (component #>> '{range,min}')::bigint > (component #>> '{range,max}')::bigint
        or (component #>> '{range,max}')::bigint > 100000000 then return false; end if;
      if component_name <> 'total' then
        minimum_sum := minimum_sum + (component #>> '{range,min}')::bigint;
        maximum_sum := maximum_sum + (component #>> '{range,max}')::bigint;
        minimum_confidence := least(minimum_confidence, (component ->> 'confidence')::integer);
      elsif (component #>> '{range,min}')::bigint <> minimum_sum
        or (component #>> '{range,max}')::bigint <> maximum_sum
        or (component ->> 'confidence')::integer > minimum_confidence then return false;
      end if;
    else return false;
    end if;
  end loop;
  return true;
end
$function$;
comment on function private.candidate_compensation_is_valid(jsonb) is
  'Annual base, recurring bonus and annualized equity intervals, with an internally consistent total and profile-only confidence at most four.';

create table app.candidate_compensation_estimates (
  id uuid not null default pg_catalog.gen_random_uuid(),
  profile_snapshot_id uuid not null,
  person_id uuid not null,
  role_id uuid not null,
  sourcing_run_id uuid,
  autonomous_cycle_id uuid,
  prompt_version_id uuid not null,
  ai_run_id uuid,
  status text not null default 'queued',
  estimate_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz,
  reserved_micro_usd bigint not null default 0,
  charged_micro_usd bigint not null default 0,
  failure_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint candidate_compensation_estimates_pkey primary key (id),
  constraint candidate_compensation_estimates_snapshot_prompt_key unique (profile_snapshot_id,prompt_version_id),
  constraint candidate_compensation_estimates_snapshot_fkey foreign key (profile_snapshot_id,person_id) references app.person_profile_snapshots(id,person_id) on delete restrict,
  constraint candidate_compensation_estimates_role_fkey foreign key (role_id) references app.roles(id) on delete restrict,
  constraint candidate_compensation_estimates_run_fkey foreign key (sourcing_run_id) references app.sourcing_runs(id) on delete restrict,
  constraint candidate_compensation_estimates_cycle_fkey foreign key (autonomous_cycle_id) references app.autonomous_sourcing_cycles(id) on delete restrict,
  constraint candidate_compensation_estimates_prompt_fkey foreign key (prompt_version_id) references app.ai_prompt_versions(id) on delete restrict,
  constraint candidate_compensation_estimates_ai_run_fkey foreign key (ai_run_id) references app.ai_runs(id) on delete restrict,
  constraint candidate_compensation_estimates_origin_check check ((sourcing_run_id is null) <> (autonomous_cycle_id is null)),
  constraint candidate_compensation_estimates_status_check check (status in ('queued','processing','completed','unavailable','redacted')),
  constraint candidate_compensation_estimates_payload_check check ((status='completed' and estimate_json is not null and private.candidate_compensation_is_valid(estimate_json)) or (status<>'completed' and estimate_json is null)),
  constraint candidate_compensation_estimates_claim_check check ((status='processing' and claim_token is not null and lease_expires_at is not null) or (status<>'processing' and claim_token is null and lease_expires_at is null)),
  constraint candidate_compensation_estimates_amount_check check (reserved_micro_usd between 0 and 200000 and charged_micro_usd between 0 and 1000000000),
  constraint candidate_compensation_estimates_failure_check check (failure_code is null or failure_code in ('profile_unavailable','provider_unavailable','output_invalid','budget_exhausted','prompt_unavailable','outcome_unknown','role_unavailable','source_cancelled'))
);
comment on table app.candidate_compensation_estimates is
  'One compensation prediction per immutable source snapshot and prompt version. A claimed paid attempt is never automatically repeated. Its first originating run or cycle owns the reserved and final charge.';
create index candidate_compensation_estimates_role_idx on app.candidate_compensation_estimates(role_id,created_at);
create index candidate_compensation_estimates_person_idx on app.candidate_compensation_estimates(person_id);
create index candidate_compensation_estimates_prompt_idx on app.candidate_compensation_estimates(prompt_version_id);
create index candidate_compensation_estimates_ai_run_idx on app.candidate_compensation_estimates(ai_run_id);
create index candidate_compensation_estimates_run_idx on app.candidate_compensation_estimates(sourcing_run_id);
create index candidate_compensation_estimates_cycle_idx on app.candidate_compensation_estimates(autonomous_cycle_id);
alter table app.candidate_compensation_estimates enable row level security;
revoke all on app.candidate_compensation_estimates from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.candidate_compensation_estimates to provena_backup;
create policy backup_select on app.candidate_compensation_estimates for select to provena_backup using (true);

create function private.candidate_compensation_source_retry_at(p_estimate_id uuid)
returns timestamptz language plpgsql stable security definer set search_path = ''
as $function$
declare source_status text; owner_lease timestamptz; now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select case when e.sourcing_run_id is not null then r.status::text else c.status end,
    j.lease_expires_at into source_status,owner_lease
  from app.candidate_compensation_estimates e
  left join app.sourcing_runs r on r.id=e.sourcing_run_id
  left join app.autonomous_sourcing_cycles c on c.id=e.autonomous_cycle_id
  left join app.job_runs j on j.id=coalesce(r.job_run_id,c.job_run_id)
  join app.roles source_role on source_role.id=e.role_id
  join app.companies source_company on source_company.id=source_role.company_id
  where e.id=p_estimate_id
    and source_role.status='active'::app.role_status and source_role.archived_at is null
    and source_company.status='active'::app.company_status and source_company.archived_at is null
    and (e.sourcing_run_id is null or exists(select 1 from app.members m where m.id=r.requested_by_member_id and m.status='active'::app.member_status));
  if source_status is null or source_status in ('completed','failed','cancelled') then return null; end if;
  -- A lease is a fencing deadline, so cap the next state read at thirty seconds
  -- instead of delaying a finished card until a long cycle lease expires.
  return case when owner_lease>now_value
    then least(owner_lease,now_value+interval '30 seconds')
    else now_value+interval '30 seconds' end;
end
$function$;
comment on function private.candidate_compensation_source_retry_at(uuid) is
  'Waits for the originating run or cycle to finish before reserving compensation spend, preserving the source discovery budget. Returns a bounded state-recheck time and never changes source execution.';

create function private.queue_candidate_compensation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare
  snapshot_id_value uuid;
  run_id_value uuid;
  cycle_id_value uuid;
  role_id_value uuid;
  person_id_value uuid;
  company_id_value uuid;
  prompt_id uuid;
  estimate_id uuid;
  event_id uuid := pg_catalog.gen_random_uuid();
  correlation_id_value uuid := pg_catalog.gen_random_uuid();
begin
  if tg_table_name = 'sourcing_run_results' then
    if new.band is null or new.band not in ('match','near_miss') or new.eligibility::text <> 'eligible' then return new; end if;
    snapshot_id_value := new.profile_snapshot_id;
    run_id_value := new.sourcing_run_id;
  else
    if not private.autonomous_sourcing_result_reviewable(new.status,new.reject_sample) then return new; end if;
    snapshot_id_value := new.profile_snapshot_id;
    cycle_id_value := new.first_cycle_id;
  end if;
  role_id_value := new.role_id;
  person_id_value := new.person_id;
  select r.company_id into company_id_value from app.roles r join app.companies c on c.id=r.company_id
    where r.id=role_id_value and c.status='active'::app.company_status;
  if company_id_value is null or private.find_person_suppression(company_id_value,person_id_value) is not null then return new; end if;
  if not exists (select 1 from app.person_profile_snapshots p where p.id=snapshot_id_value and p.person_id=person_id_value and p.profile_redacted_at is null) then return new; end if;
  select p.id into prompt_id from app.ai_prompt_versions p where p.capability='candidate_compensation_estimation' and p.activated_at is not null and p.retired_at is null;
  if prompt_id is null then return new; end if;
  insert into app.candidate_compensation_estimates(profile_snapshot_id,person_id,role_id,sourcing_run_id,autonomous_cycle_id,prompt_version_id)
    values(snapshot_id_value,person_id_value,role_id_value,run_id_value,cycle_id_value,prompt_id)
    on conflict (profile_snapshot_id,prompt_version_id) do nothing returning id into estimate_id;
  if estimate_id is null then return new; end if;
  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
  values(event_id,'candidate_compensation_estimate',estimate_id,'provena/candidate-compensation.estimate.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',correlation_id_value,'causationId',null,'outboxEventId',event_id,'companyId',company_id_value,'roleId',role_id_value,'candidacyId',null,'recordId',estimate_id),
    1,'candidate-compensation:'||estimate_id::text,correlation_id_value);
  return new;
end
$function$;
comment on function private.queue_candidate_compensation() is
  'Queues prospective reviewable profiles once per active estimator version. It never scans historical profiles or performs a paid call.';
create trigger queue_candidate_compensation after insert or update of band,eligibility on app.sourcing_run_results for each row execute function private.queue_candidate_compensation();
create trigger queue_autonomous_candidate_compensation after insert or update of status,reject_sample on app.autonomous_sourcing_results for each row execute function private.queue_candidate_compensation();

create function private.claim_candidate_compensation(p_estimate_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  e app.candidate_compensation_estimates%rowtype;
  p app.person_profile_snapshots%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  run_record app.sourcing_runs%rowtype;
  company_id_value uuid;
  token uuid := pg_catalog.gen_random_uuid();
  run_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.transaction_timestamp();
  reserve constant bigint := 200000;
  failure text;
  was_open boolean;
  cycle_reserved bigint;
  role_reserved bigint;
  source_retry_at timestamptz;
begin
  select * into e from app.candidate_compensation_estimates where id=p_estimate_id;
  if e.id is null then return pg_catalog.jsonb_build_object('outcome','unavailable'); end if;
  select * into p from app.person_profile_snapshots where id=e.profile_snapshot_id for share;
  select * into e from app.candidate_compensation_estimates where id=p_estimate_id for update;
  if e.status='processing' then
    if e.lease_expires_at > now_value then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',e.lease_expires_at); end if;
    update app.candidate_compensation_estimates set status='unavailable',failure_code='outcome_unknown',claim_token=null,lease_expires_at=null,completed_at=now_value where id=e.id;
    was_open := private.ai_run_is_open(e.ai_run_id);
    update app.ai_runs set status='failed'::app.work_status,error_code='outcome_unknown',completed_at=now_value where id=e.ai_run_id;
    perform private.record_ai_run_cost(e.ai_run_id,was_open,null,'unknown');
    return pg_catalog.jsonb_build_object('outcome','settled');
  end if;
  if e.status<>'queued' then return pg_catalog.jsonb_build_object('outcome','settled'); end if;
  if p.id is null or p.profile_redacted_at is not null then failure:='profile_unavailable'; end if;
  select r.company_id into company_id_value from app.roles r join app.companies c on c.id=r.company_id
    where r.id=e.role_id and c.status='active'::app.company_status and c.archived_at is null and r.status='active'::app.role_status and r.archived_at is null for share of r;
  if company_id_value is null or private.find_person_suppression(company_id_value,e.person_id) is not null then failure:='role_unavailable'; end if;
  select * into prompt_record from app.ai_prompt_versions where id=e.prompt_version_id and capability='candidate_compensation_estimation' and retired_at is null and activated_at is not null and provider='openai' and model_default='gpt-6-sol' and reasoning_effort in ('minimal','low','medium','high')
    and pg_catalog.octet_length(prompt_template)<=10000 and pg_catalog.octet_length(output_schema_json::text)<=20000;
  if prompt_record.id is null then failure:='prompt_unavailable'; end if;
  if failure is null then
    source_retry_at := private.candidate_compensation_source_retry_at(e.id);
    if source_retry_at is not null then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',source_retry_at); end if;
    if e.sourcing_run_id is not null then
      select * into run_record from app.sourcing_runs where id=e.sourcing_run_id and role_id=e.role_id for update;
      if not exists (select 1 from app.members m where m.id=run_record.requested_by_member_id and m.status='active'::app.member_status) then failure:='role_unavailable'; end if;
      if run_record.status='cancelled'::app.run_status then failure:='source_cancelled';
      elsif run_record.id is null or run_record.cost_cap_micro_usd is null or run_record.cost_micro_usd+reserve > run_record.cost_cap_micro_usd then failure:='budget_exhausted';
      elsif failure is null then update app.sourcing_runs set cost_micro_usd=cost_micro_usd+reserve where id=run_record.id; end if;
    else
      perform 1 from app.autonomous_sourcing_cycles where role_id=e.role_id order by cycle_number for update;
      select pg_catalog.count(*)*private.autonomous_sourcing_judgement_reserve_micro_usd() into cycle_reserved from app.autonomous_sourcing_judgement_batches where cycle_id=e.autonomous_cycle_id and status='claimed';
      select pg_catalog.count(*)*private.autonomous_sourcing_judgement_reserve_micro_usd() into role_reserved from app.autonomous_sourcing_judgement_batches where role_id=e.role_id and status='claimed';
      select * into cycle_record from app.autonomous_sourcing_cycles where id=e.autonomous_cycle_id and role_id=e.role_id for update;
      select * into policy_record from app.autonomous_sourcing_policy_versions where id=cycle_record.policy_version_id;
      if cycle_record.id is not null and policy_record.id is not null
        and cycle_record.cost_micro_usd+reserve<=policy_record.cycle_cap_micro_usd
        and private.autonomous_sourcing_month_spend_micro_usd(e.role_id)+reserve<=coalesce((select monthly_cap_micro_usd from app.autonomous_sourcing_settings where role_id=e.role_id),policy_record.monthly_role_cap_micro_usd)
        and (cycle_record.cost_micro_usd+cycle_reserved+reserve>policy_record.cycle_cap_micro_usd
          or private.autonomous_sourcing_month_spend_micro_usd(e.role_id)+role_reserved+reserve>coalesce((select monthly_cap_micro_usd from app.autonomous_sourcing_settings where role_id=e.role_id),policy_record.monthly_role_cap_micro_usd))
      then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',now_value+interval '30 seconds'); end if;
      if cycle_record.id is null or policy_record.id is null or cycle_record.cost_micro_usd+cycle_reserved+reserve > policy_record.cycle_cap_micro_usd
        or private.autonomous_sourcing_month_spend_micro_usd(e.role_id)+role_reserved+reserve > coalesce((select monthly_cap_micro_usd from app.autonomous_sourcing_settings where role_id=e.role_id),policy_record.monthly_role_cap_micro_usd)
      then failure:='budget_exhausted';
      else update app.autonomous_sourcing_cycles set cost_micro_usd=cost_micro_usd+reserve where id=cycle_record.id; end if;
    end if;
  end if;
  if failure is not null then
    update app.candidate_compensation_estimates set status='unavailable',failure_code=failure,completed_at=now_value where id=e.id;
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  insert into app.ai_runs(id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json,started_at)
    values(run_id,'candidate_compensation_estimation',prompt_record.id,prompt_record.provider,prompt_record.model_default,'processing'::app.work_status,'candidate-compensation:'||e.id::text,
      pg_catalog.jsonb_build_object('schemaVersion',1,'projectionVersion',1,'profileSnapshotId',p.id,'estimateId',e.id),now_value);
  insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
    values(run_id,0,'person_profile_snapshot',p.id,p.content_checksum,'profile');
  update app.candidate_compensation_estimates set status='processing',claim_token=token,lease_expires_at=now_value+interval '150 seconds',reserved_micro_usd=reserve,charged_micro_usd=reserve,ai_run_id=run_id where id=e.id;
  return pg_catalog.jsonb_build_object('outcome','claimed','claimToken',token,'snapshot',p.profile_json,'model',prompt_record.model_default,'promptTemplate',prompt_record.prompt_template,'jsonSchema',prompt_record.output_schema_json,'reasoningEffort',prompt_record.reasoning_effort,'asOfUtc',pg_catalog.to_char(e.created_at at time zone 'UTC','YYYY-MM-DD'));
end
$function$;
comment on function private.claim_candidate_compensation(uuid) is
  'Admits one gpt-6-sol attempt after its originating search/cycle finishes, excluding stopped searches, under the source cap. The $0.20 reserve covers 40,000 profile bytes, 10,000 instruction bytes, 20,000 schema bytes and at most 4,000 output tokens. Measured usage replaces the reserve; an uncertain crashed call keeps it.';

create function private.settle_candidate_compensation(p_estimate_id uuid,p_claim_token uuid,p_estimate jsonb,p_failure_code text,p_input_tokens integer,p_output_tokens integer,p_cost_micro_usd bigint,p_cost_status text)
returns text language plpgsql volatile security definer set search_path = ''
as $function$
declare
  e app.candidate_compensation_estimates%rowtype;
  redacted boolean;
  charge bigint;
  was_open boolean;
begin
  select * into e from app.candidate_compensation_estimates where id=p_estimate_id;
  if e.id is null then return 'stale'; end if;
  select profile_redacted_at is not null into redacted from app.person_profile_snapshots where id=e.profile_snapshot_id for share;
  select * into e from app.candidate_compensation_estimates where id=p_estimate_id for update;
  if e.status<>'processing' or e.claim_token is distinct from p_claim_token or e.lease_expires_at<=pg_catalog.transaction_timestamp() or coalesce(redacted,true) then return 'stale'; end if;
  if (p_estimate is not null and (not private.candidate_compensation_is_valid(p_estimate) or p_failure_code is not null))
    or (p_failure_code is not null and p_failure_code not in ('profile_unavailable','provider_unavailable','output_invalid'))
    or p_input_tokens is null or p_input_tokens not between 0 and 2000000 or p_output_tokens is null or p_output_tokens not between 0 and 8000
    or not private.ai_run_cost_is_valid(p_cost_micro_usd,p_cost_status)
  then return 'stale'; end if;
  charge := case when p_cost_status='calculated' then p_cost_micro_usd else e.reserved_micro_usd end;
  if charge not between 0 and 1000000000 then return 'stale'; end if;
  if e.sourcing_run_id is not null then
    update app.sourcing_runs set cost_micro_usd=greatest(0,cost_micro_usd-e.charged_micro_usd+charge) where id=e.sourcing_run_id;
  else
    update app.autonomous_sourcing_cycles set cost_micro_usd=greatest(0,cost_micro_usd-e.charged_micro_usd+charge) where id=e.autonomous_cycle_id;
  end if;
  was_open := private.ai_run_is_open(e.ai_run_id);
  update app.ai_runs set status=case when p_failure_code is null then 'succeeded'::app.work_status else 'failed'::app.work_status end,input_token_count=p_input_tokens,output_token_count=p_output_tokens,total_token_count=p_input_tokens+p_output_tokens,error_code=p_failure_code,completed_at=pg_catalog.transaction_timestamp(),output_schema_version=1 where id=e.ai_run_id;
  perform private.record_ai_run_cost(e.ai_run_id,was_open,p_cost_micro_usd,p_cost_status);
  update app.candidate_compensation_estimates set status=case when p_estimate is null then 'unavailable' else 'completed' end,estimate_json=p_estimate,failure_code=p_failure_code,claim_token=null,lease_expires_at=null,charged_micro_usd=charge,completed_at=pg_catalog.transaction_timestamp() where id=e.id;
  return 'settled';
end
$function$;
comment on function private.settle_candidate_compensation(uuid,uuid,jsonb,text,integer,integer,bigint,text) is
  'Fenced result settlement, records measured AI usage and adjusts the existing reserved run/cycle charge. No raw profile or output copy is retained in the AI run.';

create function private.dead_letter_candidate_compensation(p_estimate_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare e app.candidate_compensation_estimates%rowtype; was_open boolean; source_retry_at timestamptz;
begin
  select * into e from app.candidate_compensation_estimates where id=p_estimate_id for update;
  if e.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if e.status='queued' then
    source_retry_at := private.candidate_compensation_source_retry_at(e.id);
    if source_retry_at is not null then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',source_retry_at); end if;
  end if;
  if e.status='processing' and e.lease_expires_at>pg_catalog.transaction_timestamp() then return pg_catalog.jsonb_build_object('outcome','busy','retryAt',e.lease_expires_at); end if;
  if e.status in ('queued','processing') then
    update app.candidate_compensation_estimates set status='unavailable',failure_code='outcome_unknown',claim_token=null,lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp() where id=e.id;
    was_open := private.ai_run_is_open(e.ai_run_id);
    update app.ai_runs set status='failed'::app.work_status,error_code='outcome_unknown',completed_at=pg_catalog.transaction_timestamp() where id=e.ai_run_id;
    perform private.record_ai_run_cost(e.ai_run_id,was_open,null,'unknown');
  end if;
  return pg_catalog.jsonb_build_object('outcome','settled');
end
$function$;
comment on function private.dead_letter_candidate_compensation(uuid) is 'Terminalizes exhausted workers after their live claim expires, keeping uncertain paid cost reserved.';

create function private.erase_candidate_compensation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare ai_run_id_value uuid;
begin
  if new.profile_redacted_at is not null and old.profile_redacted_at is null then
    for ai_run_id_value in
      update app.candidate_compensation_estimates set status='redacted',estimate_json=null,claim_token=null,lease_expires_at=null,completed_at=coalesce(completed_at,pg_catalog.transaction_timestamp()) where profile_snapshot_id=new.id returning ai_run_id
    loop
      if ai_run_id_value is not null and private.ai_run_is_open(ai_run_id_value) then
        update app.ai_runs set status='failed'::app.work_status,error_code='profile_unavailable',completed_at=pg_catalog.transaction_timestamp() where id=ai_run_id_value;
        perform private.record_ai_run_cost(ai_run_id_value,true,null,'unknown');
      end if;
    end loop;
  end if;
  return new;
end
$function$;
comment on function private.erase_candidate_compensation() is 'Erases all derived compensation when either profile-redaction path clears the source. Settlement then refuses the stale worker.';
create trigger erase_candidate_compensation after update of profile_redacted_at on app.person_profile_snapshots for each row execute function private.erase_candidate_compensation();

create function private.load_candidate_compensations(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_result_ids uuid[],p_source text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare payload jsonb;
begin
  if not exists (select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active'::app.member_status) then return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
  if p_role_id is null or p_result_ids is null or pg_catalog.cardinality(p_result_ids)>100 or (p_source is null or p_source not in ('regular','autonomous')) then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
  if not exists (select 1 from app.roles r join app.companies c on c.id=r.company_id where r.id=p_role_id and c.status='active'::app.company_status) then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  with result_rows as (
    select r.id,r.person_id,r.profile_snapshot_id from app.sourcing_run_results r where p_source='regular' and r.band in ('match','near_miss') and r.role_id=p_role_id and r.id=any(p_result_ids) and r.eligibility::text='eligible'
    union all
    select r.id,r.person_id,r.profile_snapshot_id from app.autonomous_sourcing_results r where p_source='autonomous' and r.role_id=p_role_id and r.id=any(p_result_ids) and (private.autonomous_sourcing_result_reviewable(r.status,r.reject_sample) or r.status in ('approved','rejected'))
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('resultId',r.id,'status',case when e.status='completed' then 'estimated' when e.status in ('queued','processing') then 'pending' else 'unavailable' end,'estimate',e.estimate_json,'estimatedAt',e.completed_at) order by r.id),'[]'::jsonb) into payload
  from result_rows r join app.roles role_row on role_row.id=p_role_id
  join app.person_profile_snapshots p on p.id=r.profile_snapshot_id and p.person_id=r.person_id and p.profile_redacted_at is null
  left join lateral (select ce.* from app.candidate_compensation_estimates ce where ce.profile_snapshot_id=p.id and ce.person_id=r.person_id and ce.status<>'redacted' order by ce.created_at desc,ce.id desc limit 1) e on true
  where private.find_person_suppression(role_row.company_id,r.person_id) is null;
  return pg_catalog.jsonb_build_object('outcome','loaded','rows',payload);
end
$function$;
comment on function private.load_candidate_compensations(uuid,uuid,uuid,uuid[],text) is 'Active-Member and Role-scoped compensation cards for at most 100 existing sourcing results. Suppressed or redacted profiles are omitted. Web only.';

do $privileges$
declare signature text;
begin
  foreach signature in array array[
    'private.candidate_compensation_is_valid(jsonb)',
    'private.candidate_compensation_source_retry_at(uuid)',
    'private.queue_candidate_compensation()',
    'private.claim_candidate_compensation(uuid)',
    'private.settle_candidate_compensation(uuid,uuid,jsonb,text,integer,integer,bigint,text)',
    'private.dead_letter_candidate_compensation(uuid)',
    'private.erase_candidate_compensation()',
    'private.load_candidate_compensations(uuid,uuid,uuid,uuid[],text)'
  ] loop execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator',signature); end loop;
end
$privileges$;
grant execute on function private.claim_candidate_compensation(uuid),private.settle_candidate_compensation(uuid,uuid,jsonb,text,integer,integer,bigint,text),private.dead_letter_candidate_compensation(uuid) to provena_worker;
grant execute on function private.load_candidate_compensations(uuid,uuid,uuid,uuid[],text) to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.candidate_compensation_estimates') is null or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null or pg_catalog.to_regprocedure('private.record_ai_run_cost(uuid,boolean,bigint,text)') is null then raise exception 'Candidate compensation storage prerequisites are missing.'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261205093105','20261130133859',null);
reset search_path;
reset role;
commit;
