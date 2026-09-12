-- A5-22: Strategy generation pool refinement. A generated candidate's routes
-- are counted before it is persisted; an out-of-range candidate may be
-- regenerated at most twice with that evidence. Every model call is its own
-- execution attempt and AI run, so the reviewed provenance and one-run-per-
-- attempt contracts hold unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912120200', '20260908022000', null);

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. A patch that does not match its exact expected
-- occurrence count aborts the migration.
create function private.a5_22_refinement_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (
    pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'A5-22 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- One immutable fact per model call of a refinement cycle. A cycle starts at
-- the execution attempt that claimed the job; iteration n is attempt cycle+n.
create table app.strategy_generation_candidates (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  job_run_id uuid not null references app.job_runs(id) on delete restrict,
  refinement_cycle integer not null,
  iteration smallint not null,
  execution_attempt_number integer not null,
  ai_run_id uuid not null references app.ai_runs(id) on delete restrict,
  status text not null,
  output_json jsonb,
  content_checksum text,
  grounding_checksum text,
  route_count smallint,
  input_token_count integer not null,
  output_token_count integer not null,
  usage_measurement_status text not null,
  provider_response_id text,
  error_code text,
  validation_error_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint strategy_generation_candidates_ai_run_key unique (ai_run_id),
  constraint strategy_generation_candidates_iteration_key
    unique (job_run_id, refinement_cycle, iteration),
  constraint strategy_generation_candidates_attempt_check check ((
    refinement_cycle between 1 and 6
    and iteration between 0 and 2
    and execution_attempt_number = refinement_cycle + iteration
    and execution_attempt_number between 1 and 6) is true),
  constraint strategy_generation_candidates_usage_check check ((
    input_token_count between 0 and 100000000
    and output_token_count between 0 and 100000000
    and usage_measurement_status in ('unknown', 'reported')
    and (usage_measurement_status = 'reported'
      or (input_token_count = 0 and output_token_count = 0))
    and (provider_response_id is null or (
      pg_catalog.btrim(provider_response_id) = provider_response_id
      and pg_catalog.char_length(provider_response_id) between 1 and 255))) is true),
  constraint strategy_generation_candidates_state_check check ((
    (status in ('valid', 'superseded', 'accepted')
      and pg_catalog.jsonb_typeof(output_json) = 'object'
      and content_checksum ~ '^[0-9a-f]{64}$'
      and grounding_checksum ~ '^[0-9a-f]{64}$'
      and route_count between 1 and 4
      and error_code is null and validation_error_code is null
      and (status = 'valid') = (settled_at is null))
    or (status in ('invalid', 'failed')
      and output_json is null and content_checksum is null
      and grounding_checksum is null and route_count is null
      and error_code ~ '^[a-z][a-z0-9_]{0,79}$'
      and (validation_error_code is null
        or validation_error_code ~ '^[a-z][a-z0-9_]{0,79}$')
      and settled_at is not null
      and (status = 'invalid') = (validation_error_code is not null))) is true),
  constraint strategy_generation_candidates_time_check check ((
    settled_at is null or settled_at >= created_at) is true)
);
create index strategy_generation_candidates_job_idx
  on app.strategy_generation_candidates(job_run_id, execution_attempt_number);
alter table app.strategy_generation_candidates enable row level security;
revoke all on app.strategy_generation_candidates from public, anon,
  authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on app.strategy_generation_candidates to provena_backup;
create policy strategy_generation_candidates_backup_select
  on app.strategy_generation_candidates
  as permissive for select to provena_backup using (true);
comment on table app.strategy_generation_candidates is
  'Immutable Strategy generation candidates of a pool-refinement cycle: one per model call, with its validated output, usage and closed outcome. Only a valid candidate settles once, as accepted or superseded. No Person data.';

create function private.guard_strategy_generation_candidate()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or old.status <> 'valid'
    or new.status not in ('accepted', 'superseded')
    or new.settled_at is null
    or (new.id, new.job_run_id, new.refinement_cycle, new.iteration,
      new.execution_attempt_number, new.ai_run_id, new.output_json,
      new.content_checksum, new.grounding_checksum, new.route_count,
      new.input_token_count, new.output_token_count,
      new.usage_measurement_status, new.provider_response_id, new.error_code,
      new.validation_error_code, new.created_at)
    is distinct from
    (old.id, old.job_run_id, old.refinement_cycle, old.iteration,
      old.execution_attempt_number, old.ai_run_id, old.output_json,
      old.content_checksum, old.grounding_checksum, old.route_count,
      old.input_token_count, old.output_token_count,
      old.usage_measurement_status, old.provider_response_id, old.error_code,
      old.validation_error_code, old.created_at)
  then
    raise exception using errcode = '55000',
      message = 'Strategy generation candidates are immutable.';
  end if;
  return new;
end
$function$;
create trigger strategy_generation_candidates_immutable
before update or delete on app.strategy_generation_candidates
for each row execute function private.guard_strategy_generation_candidate();

-- A candidate's routes are counted before any Strategy version exists, so a
-- probe row names exactly one subject: a version or a candidate.
alter table app.strategy_pool_probes
  alter column strategy_version_id drop not null,
  add column strategy_generation_candidate_id uuid
    references app.strategy_generation_candidates(id) on delete restrict,
  add constraint strategy_pool_probes_subject_check check ((
    (strategy_version_id is null) <> (strategy_generation_candidate_id is null)
  ) is true);
create index strategy_pool_probes_candidate_idx
  on app.strategy_pool_probes(strategy_generation_candidate_id)
  where strategy_generation_candidate_id is not null;
create index strategy_pool_probes_role_request_idx
  on app.strategy_pool_probes(role_id, request_hash, status, observed_at desc);

create or replace function private.guard_strategy_pool_probe()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or old.status <> 'calling' or
    (new.id, new.role_id, new.strategy_version_id,
     new.strategy_generation_candidate_id, new.route_id, new.compiler_id,
     new.mapping_contract_id, new.as_of_date, new.filter_hash, new.request_hash,
     new.provider_connection_id, new.requested_by_member_id, new.claim_expires_at,
     new.correlation_id, new.created_at)
    is distinct from
    (old.id, old.role_id, old.strategy_version_id,
     old.strategy_generation_candidate_id, old.route_id, old.compiler_id,
     old.mapping_contract_id, old.as_of_date, old.filter_hash, old.request_hash,
     old.provider_connection_id, old.requested_by_member_id, old.claim_expires_at,
     old.correlation_id, old.created_at)
  then
    raise exception using errcode = '55000',
      message = 'Strategy pool probe history is immutable.';
  end if;
  return new;
end
$function$;

-- The iteration the job's current execution attempt belongs to. A recorded
-- candidate names it; an unrecorded attempt directly after a still-processing
-- valid candidate is that cycle's next iteration; anything else starts a cycle.
create function private.strategy_generation_current_iteration(p_job_id uuid)
returns table (
  refinement_cycle integer,
  iteration integer,
  candidate_id uuid,
  candidate_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  current_candidate app.strategy_generation_candidates%rowtype;
  previous_candidate app.strategy_generation_candidates%rowtype;
begin
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1';
  if target.id is null or target.execution_attempt_count < 1 then
    return;
  end if;
  select candidate_row.* into current_candidate
  from app.strategy_generation_candidates candidate_row
  where candidate_row.job_run_id = target.id
    and candidate_row.execution_attempt_number = target.execution_attempt_count;
  if current_candidate.id is not null then
    return query select current_candidate.refinement_cycle,
      current_candidate.iteration::integer, current_candidate.id,
      current_candidate.status;
    return;
  end if;
  select candidate_row.* into previous_candidate
  from app.strategy_generation_candidates candidate_row
  join app.ai_runs run_row on run_row.id = candidate_row.ai_run_id
  where candidate_row.job_run_id = target.id
    and candidate_row.execution_attempt_number
      = target.execution_attempt_count - 1
    and candidate_row.status = 'valid'
    and candidate_row.iteration < 2
    and run_row.status = 'processing';
  if previous_candidate.id is not null then
    return query select previous_candidate.refinement_cycle,
      previous_candidate.iteration::integer + 1, null::uuid, null::text;
    return;
  end if;
  return query select target.execution_attempt_count, 0, null::uuid, null::text;
end
$function$;

-- Worker read of the claimed job's refinement position. Content-free.
create function private.load_strategy_generation_refinement(
  p_job_id uuid,
  p_claim_token uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  cycle_position record;
  current_run app.ai_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1';
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.clock_timestamp() then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select * into cycle_position
  from private.strategy_generation_current_iteration(target.id);
  select run_row.* into current_run from app.ai_runs run_row
  where run_row.job_run_id = target.id
    and run_row.execution_attempt_number = target.execution_attempt_count;
  return pg_catalog.jsonb_build_object(
    'outcome', 'current',
    'refinementCycle', cycle_position.refinement_cycle,
    'iteration', cycle_position.iteration,
    'executionAttemptNumber', target.execution_attempt_count,
    'aiRunId', current_run.id,
    'aiRunStatus', current_run.status::text,
    'candidateId', cycle_position.candidate_id,
    'candidateStatus', cycle_position.candidate_status
  );
end
$function$;

-- Record the model call of the current attempt. A valid candidate keeps its AI
-- run processing until completion accepts or supersedes it; an invalid or
-- failed regeneration settles its run now and never ends the job.
create function private.record_strategy_generation_candidate(
  p_job_id uuid,
  p_claim_token uuid,
  p_ai_run_id uuid,
  p_iteration integer,
  p_status text,
  p_output_json jsonb,
  p_content_checksum text,
  p_grounding_checksum text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text,
  p_error_code text,
  p_validation_error_code text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  run_record app.ai_runs%rowtype;
  existing app.strategy_generation_candidates%rowtype;
  cycle_position record;
  filters_json jsonb;
  criteria_json jsonb;
  grounding_json jsonb;
  route_count_value integer;
  created_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_ai_run_id is null
    or p_iteration is null or p_iteration not between 0 and 2
    or p_status not in ('valid', 'invalid', 'failed')
    or p_input_token_count is null or p_input_token_count not between 0 and 100000000
    or p_output_token_count is null or p_output_token_count not between 0 and 100000000
    or p_usage_measurement_status not in ('unknown', 'reported')
    or (p_usage_measurement_status = 'unknown'
      and (p_input_token_count <> 0 or p_output_token_count <> 0))
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id) <> p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255))
    or (p_status = 'valid' and (
      p_output_json is null or p_error_code is not null
      or p_validation_error_code is not null
      or p_content_checksum !~ '^[0-9a-f]{64}$'
      or p_grounding_checksum !~ '^[0-9a-f]{64}$'))
    or (p_status <> 'valid' and (
      p_output_json is not null or p_content_checksum is not null
      or p_grounding_checksum is not null or p_iteration = 0
      or p_error_code not in (
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_incomplete', 'provider_not_configured',
        'provider_permission_denied', 'provider_rate_limited',
        'provider_refused', 'provider_timeout', 'provider_unavailable',
        'provider_unknown_failure', 'input_too_large',
        'strategy_output_invalid', 'strategy_sources_invalid',
        'strategy_checksum_mismatch', 'provider_call_ambiguous')
      or (p_status = 'invalid') <> (p_validation_error_code is not null)
      or (p_validation_error_code is not null
        and p_validation_error_code !~ '^[a-z][a-z0-9_]{0,79}$')))
  then
    return '{"outcome":"invalid_input"}'::jsonb;
  end if;

  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1'
  for update;
  select detail_row.* into detail_record from app.strategy_generation_jobs detail_row
  where detail_row.job_run_id = target.id;
  select candidate_row.* into existing from app.strategy_generation_candidates candidate_row
  where candidate_row.ai_run_id = p_ai_run_id;
  if existing.id is not null then
    return case when existing.job_run_id = p_job_id
        and existing.iteration = p_iteration
        and (existing.status = p_status
          or (p_status = 'valid' and existing.status in ('accepted', 'superseded')))
      then pg_catalog.jsonb_build_object('outcome', 'replayed',
        'candidateId', existing.id, 'iteration', existing.iteration,
        'refinementCycle', existing.refinement_cycle)
      else '{"outcome":"claim_lost"}'::jsonb end;
  end if;
  if target.id is null or detail_record.job_run_id is null
    or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= now_value then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select run_row.* into run_record from app.ai_runs run_row
  where run_row.id = p_ai_run_id and run_row.job_run_id = target.id
    and run_row.execution_attempt_number = target.execution_attempt_count
    and run_row.capability = 'strategy_generation'
  for update;
  select * into cycle_position
  from private.strategy_generation_current_iteration(target.id);
  if run_record.id is null or run_record.status <> 'processing'
    or cycle_position.candidate_id is not null
    or cycle_position.iteration is distinct from p_iteration then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;

  if p_status = 'valid' then
    filters_json := p_output_json #> '{content,filters}';
    criteria_json := p_output_json #> '{content,criteria}';
    grounding_json := p_output_json -> 'grounding';
    if pg_catalog.octet_length(p_output_json::text) > 262144
      or not private.strategy_json_has_exact_keys(
        p_output_json, array['schemaVersion','content','grounding']::text[])
      or p_output_json -> 'schemaVersion' <> '1'::jsonb
      or not private.strategy_json_has_exact_keys(
        p_output_json -> 'content', array['filters','criteria']::text[])
      or private.strategy_prompt_mapping_contract_id(detail_record.prompt_version_id)
        is distinct from 'crust-person-search-2025-11-01.strategy-filters-v3'
      or not coalesce(private.strategy_supported_content_is_valid(
        filters_json, criteria_json, 3, 1,
        'crust-person-search-2025-11-01.strategy-filters-v3'), false)
      or not coalesce(private.strategy_grounding_v1_is_valid(
        grounding_json, filters_json, criteria_json), false)
      or private.strategy_content_checksum(filters_json, criteria_json)
        is distinct from p_content_checksum
      or private.strategy_grounding_checksum(grounding_json)
        is distinct from p_grounding_checksum
    then
      return '{"outcome":"invalid_input"}'::jsonb;
    end if;
    route_count_value := case when filters_json ? 'routes'
      then pg_catalog.jsonb_array_length(filters_json -> 'routes') else 1 end;
  end if;

  insert into app.strategy_generation_candidates (
    id, job_run_id, refinement_cycle, iteration, execution_attempt_number,
    ai_run_id, status, output_json, content_checksum, grounding_checksum,
    route_count, input_token_count, output_token_count,
    usage_measurement_status, provider_response_id, error_code,
    validation_error_code, settled_at
  ) values (
    created_id, target.id, cycle_position.refinement_cycle, p_iteration,
    target.execution_attempt_count, run_record.id, p_status, p_output_json,
    p_content_checksum, p_grounding_checksum, route_count_value,
    p_input_token_count, p_output_token_count, p_usage_measurement_status,
    p_provider_response_id, p_error_code, p_validation_error_code,
    case when p_status = 'valid' then null else now_value end
  );
  if p_status <> 'valid' then
    update app.ai_runs as run_row
    set status = 'failed', completed_at = now_value,
      error_code = p_error_code, error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown', tool_call_count = 0
    where run_row.id = run_record.id;
  end if;
  update app.job_runs as job_row
  set heartbeat_at = now_value, lease_expires_at = now_value + interval '120 seconds'
  where job_row.id = target.id;
  return pg_catalog.jsonb_build_object('outcome', 'recorded',
    'candidateId', created_id, 'iteration', p_iteration,
    'refinementCycle', cycle_position.refinement_cycle);
end
$function$;

-- Start the next model call of a refinement cycle as a new execution attempt
-- with its own provenance-valid AI run. The exact claim, a live lease, a valid
-- latest candidate and current inputs are all required.
create function private.advance_strategy_generation_refinement(
  p_job_id uuid,
  p_claim_token uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  strategy_record app.strategies%rowtype;
  cycle_position record;
  created_ai_run_id uuid := pg_catalog.gen_random_uuid();
  next_execution integer;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_correlation_id is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select detail_row.* into detail_record from app.strategy_generation_jobs detail_row
  where detail_row.job_run_id = p_job_id;
  if detail_record.job_run_id is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select member_row.* into requester from app.members member_row
  where member_row.id = detail_record.requester_member_id for share;
  select company_row.* into company_record from app.companies company_row
  where company_row.id = detail_record.company_id for share;
  select role_row.* into role_record from app.roles role_row
  where role_row.id = detail_record.role_id
    and role_row.company_id = detail_record.company_id for share;
  select prompt_row.* into prompt_record from app.ai_prompt_versions prompt_row
  where prompt_row.id = detail_record.prompt_version_id
    and prompt_row.schema_hash = detail_record.prompt_schema_hash
  for key share;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= now_value
    or target.correlation_id is distinct from p_correlation_id then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select * into cycle_position
  from private.strategy_generation_current_iteration(target.id);
  if cycle_position.candidate_id is null or cycle_position.candidate_status <> 'valid' then
    return '{"outcome":"not_valid"}'::jsonb;
  end if;
  if cycle_position.iteration >= 2 or target.execution_attempt_count >= 6 then
    return '{"outcome":"limit_reached"}'::jsonb;
  end if;
  if requester.id is null or requester.status <> 'active'::app.member_status
    or company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null
    or prompt_record.id is null
    or prompt_record.capability <> 'strategy_generation'
    or prompt_record.activated_at is null
    or prompt_record.retired_at is not null
    or private.strategy_prompt_mapping_contract_id(prompt_record.id)
      is distinct from 'crust-person-search-2025-11-01.strategy-filters-v3' then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  select brain_row.* into role_brain_record from app.role_brains brain_row
  where brain_row.id = detail_record.role_brain_id for share;
  select version_row.* into role_version from app.role_brain_versions version_row
  where version_row.id = detail_record.role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id for share;
  select brain_row.* into company_brain_record from app.company_brains brain_row
  where brain_row.id = detail_record.company_brain_id for share;
  select version_row.* into company_version from app.company_brain_versions version_row
  where version_row.id = detail_record.company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id for share;
  select strategy_row.* into strategy_record from app.strategies strategy_row
  where strategy_row.id = detail_record.strategy_id for share;
  if role_brain_record.current_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.lock_version
      is distinct from detail_record.role_brain_lock_version
    or role_version.content_checksum
      is distinct from detail_record.role_brain_content_checksum
    or company_brain_record.current_version_id
      is distinct from detail_record.company_brain_version_id
    or company_brain_record.lock_version
      is distinct from detail_record.company_brain_lock_version
    or company_version.content_checksum
      is distinct from detail_record.company_brain_content_checksum
    or not private.strategy_company_brain_version_is_ready(company_version.id)
    or strategy_record.current_version_id
      is distinct from detail_record.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from detail_record.base_strategy_lock_version then
    return '{"outcome":"stale"}'::jsonb;
  end if;

  next_execution := target.execution_attempt_count + 1;
  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, output_schema_version,
    job_run_id, execution_attempt_number, tool_call_count,
    usage_measurement_status, cost_calculation_status, started_at
  ) values (
    created_ai_run_id, 'strategy_generation', prompt_record.id,
    prompt_record.provider, prompt_record.model_default, 'processing',
    'strategy-generation.execution:' || target.id::text || ':'
      || next_execution::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'jobId', target.id,
      'strategyId', detail_record.strategy_id,
      'baseStrategyVersionId', detail_record.base_strategy_version_id,
      'baseSnapshotChecksum', detail_record.base_snapshot_checksum,
      'roleBrainVersionId', detail_record.role_brain_version_id,
      'roleBrainContentChecksum', detail_record.role_brain_content_checksum,
      'companyBrainVersionId', detail_record.company_brain_version_id,
      'companyBrainContentChecksum', detail_record.company_brain_content_checksum,
      'coverageChecksum', detail_record.coverage_checksum,
      'inputManifestChecksum', detail_record.input_manifest_checksum,
      'promptVersionId', prompt_record.id,
      'promptSchemaHash', prompt_record.schema_hash,
      'mappingContractId',
        private.strategy_prompt_mapping_contract_id(prompt_record.id)
    ), 1, target.id, next_execution, 0, 'unknown', 'unknown', now_value
  );
  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  ) values
    (created_ai_run_id, 0, 'role_brain_version', role_version.id,
      role_version.content_checksum, 'role_brain'),
    (created_ai_run_id, 1, 'company_brain_version', company_version.id,
      company_version.content_checksum, 'company_brain');
  update app.job_runs as job_row
  set heartbeat_at = now_value,
    lease_expires_at = now_value + interval '120 seconds',
    execution_attempt_count = next_execution,
    error_code = null
  where job_row.id = target.id;
  return pg_catalog.jsonb_build_object('outcome', 'advanced',
    'aiRunId', created_ai_run_id, 'executionAttemptNumber', next_execution,
    'iteration', cycle_position.iteration + 1,
    'refinementCycle', cycle_position.refinement_cycle);
end
$function$;

-- Worker read of one candidate of the claimed job's current cycle.
create function private.load_strategy_generation_candidate(
  p_job_id uuid,
  p_claim_token uuid,
  p_candidate_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  candidate app.strategy_generation_candidates%rowtype;
  cycle_position record;
begin
  if p_job_id is null or p_claim_token is null or p_candidate_id is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1';
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.clock_timestamp() then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select * into cycle_position
  from private.strategy_generation_current_iteration(target.id);
  select candidate_row.* into candidate
  from app.strategy_generation_candidates candidate_row
  where candidate_row.id = p_candidate_id and candidate_row.job_run_id = target.id
    and candidate_row.refinement_cycle = cycle_position.refinement_cycle;
  if candidate.id is null then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome', 'loaded',
    'candidateId', candidate.id,
    'aiRunId', candidate.ai_run_id,
    'iteration', candidate.iteration,
    'status', candidate.status,
    'output', candidate.output_json,
    'contentChecksum', candidate.content_checksum,
    'groundingChecksum', candidate.grounding_checksum,
    'routeCount', candidate.route_count,
    'inputTokenCount', candidate.input_token_count,
    'outputTokenCount', candidate.output_token_count,
    'usageMeasurementStatus', candidate.usage_measurement_status,
    'providerResponseId', candidate.provider_response_id
  );
end
$function$;

-- Before completion persists the chosen candidate, every other valid
-- candidate of the cycle is superseded and its AI run settles with its usage.
create function private.supersede_strategy_generation_candidates(
  p_job_id uuid,
  p_claim_token uuid,
  p_accepted_candidate_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  accepted app.strategy_generation_candidates%rowtype;
  other app.strategy_generation_candidates%rowtype;
  superseded_count integer := 0;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_accepted_candidate_id is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1'
  for update;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= now_value then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select candidate_row.* into accepted
  from app.strategy_generation_candidates candidate_row
  where candidate_row.id = p_accepted_candidate_id
    and candidate_row.job_run_id = target.id
    and candidate_row.status = 'valid'
    and candidate_row.refinement_cycle = (
      select cycle_position.refinement_cycle
      from private.strategy_generation_current_iteration(target.id) cycle_position
    )
  for update;
  if accepted.id is null then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  for other in
    select candidate_row.* from app.strategy_generation_candidates candidate_row
    where candidate_row.job_run_id = target.id
      and candidate_row.refinement_cycle = accepted.refinement_cycle
      and candidate_row.status = 'valid'
      and candidate_row.id <> accepted.id
    order by candidate_row.iteration
    for update
  loop
    update app.ai_runs as run_row
    set status = 'cancelled', completed_at = now_value,
      error_code = 'strategy_candidate_superseded', error_detail = null,
      input_token_count = other.input_token_count,
      output_token_count = other.output_token_count,
      total_token_count = other.input_token_count + other.output_token_count,
      provider_response_id = other.provider_response_id,
      usage_measurement_status = other.usage_measurement_status,
      cost_calculation_status = 'unknown', tool_call_count = 0
    where run_row.id = other.ai_run_id and run_row.status = 'processing';
    update app.strategy_generation_candidates
    set status = 'superseded', settled_at = now_value
    where id = other.id;
    superseded_count := superseded_count + 1;
  end loop;
  return pg_catalog.jsonb_build_object('outcome', 'superseded',
    'supersededCount', superseded_count);
end
$function$;

-- Completion may persist a valid candidate of the current cycle from an earlier
-- attempt; its replay stays recognisable after acceptance.
select private.a5_22_refinement_patch_function(
  'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
  $old$    and run_row.execution_attempt_number = target.execution_attempt_count
  for update;$old$,
  $new$    and (
      run_row.execution_attempt_number = target.execution_attempt_count
      or exists (
        select 1 from app.strategy_generation_candidates candidate_row
        where candidate_row.ai_run_id = run_row.id
          and candidate_row.job_run_id = target.id
          and candidate_row.status in ('valid', 'accepted')
          and candidate_row.refinement_cycle = (
            select cycle_position.refinement_cycle
            from private.strategy_generation_current_iteration(target.id) cycle_position
          )
      )
    )
  for update;$new$
);

select private.a5_22_refinement_patch_function(
  'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)',
  $old$  update app.strategy_generation_jobs as detail_row
  set result_strategy_version_id = created_version_id$old$,
  $new$  update app.strategy_generation_candidates as candidate_row
  set status = 'accepted', settled_at = pg_catalog.clock_timestamp()
  where candidate_row.ai_run_id = run_record.id and candidate_row.status = 'valid';
  update app.strategy_generation_jobs as detail_row
  set result_strategy_version_id = created_version_id$new$
);

-- Lease expiry settles every processing AI run of the job, including valid
-- candidates of earlier attempts, and supersedes those candidates.
select private.a5_22_refinement_patch_function(
  'private.recover_strategy_generation_work(integer)',
  $old$        and run_row.execution_attempt_number = target.execution_attempt_count
        and run_row.status = 'processing';$old$,
  $new$        and run_row.status = 'processing';
      update app.strategy_generation_candidates as candidate_row
      set status = 'superseded', settled_at = pg_catalog.clock_timestamp()
      where candidate_row.job_run_id = target.id
        and candidate_row.status = 'valid';$new$
);

-- A dead-lettered job's valid candidates settle with their cancelled runs.
select private.a5_22_refinement_patch_function(
  'private.dead_letter_strategy_generation(uuid,uuid,text,uuid)',
  $old$  where run_row.job_run_id = target.id and run_row.status = 'processing';$old$,
  $new$  where run_row.job_run_id = target.id and run_row.status = 'processing';
  update app.strategy_generation_candidates as candidate_row
  set status = 'superseded', settled_at = pg_catalog.clock_timestamp()
  where candidate_row.job_run_id = target.id and candidate_row.status = 'valid';$new$
);

-- Count one route of a valid candidate before any Strategy version exists. The
-- fences mirror the Member estimate: shared Search permit and token gate,
-- fresh account proof, no billing stop, a 30 milli-credit calling fence before
-- HTTP, and a 24-hour reuse of an exact request's count on the same Role.
create function private.admit_strategy_candidate_pool_probe(
  p_job_id uuid, p_job_claim_token uuid, p_candidate_id uuid, p_route_id text,
  p_as_of_date text, p_compiler_id text, p_mapping_contract_id text,
  p_filter_hash text, p_request_hash text, p_claim_token uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  detail_record app.strategy_generation_jobs%rowtype;
  target app.job_runs%rowtype;
  candidate app.strategy_generation_candidates%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  connection app.provider_connections%rowtype;
  gate app.sourcing_endpoint_call_gates%rowtype;
  cached app.strategy_pool_probes%rowtype;
  expired record;
  effect record;
  proof jsonb;
  token_result jsonb;
  now_value timestamptz;
  rate_limit numeric;
  token_limit numeric;
  route_ids jsonb;
  probe_id_value uuid := pg_catalog.gen_random_uuid();
  attempt_id_value uuid := pg_catalog.gen_random_uuid();
  permit_id_value uuid := pg_catalog.gen_random_uuid();
begin
  if p_job_id is null or p_job_claim_token is null or p_candidate_id is null
    or p_claim_token is null or p_correlation_id is null
    or (p_route_id is not null and p_route_id !~ '^[a-z][a-z0-9_]{0,63}$')
    or p_compiler_id is distinct from 'strategy-crustdata-compiler-v3'
    or p_mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v3'
    or p_filter_hash is null or p_filter_hash !~ '^[0-9a-f]{64}$'
    or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_as_of_date is null or p_as_of_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    return '{"outcome":"unavailable"}'::jsonb;
  end if;
  select detail_row.* into detail_record from app.strategy_generation_jobs detail_row
  where detail_row.job_run_id = p_job_id;
  if detail_record.job_run_id is null then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  select * into requester from app.members
  where id = detail_record.requester_member_id for share;
  select * into company_record from app.companies
  where id = detail_record.company_id for share;
  select * into role_record from app.roles
  where id = detail_record.role_id and company_id = detail_record.company_id
  for share;
  select * into target from app.job_runs
  where id = p_job_id and job_type = 'generate-strategy-v1' for share;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_job_claim_token
    or target.lease_expires_at <= pg_catalog.clock_timestamp() then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  if requester.id is null or requester.status <> 'active'::app.member_status then
    return '{"outcome":"forbidden"}'::jsonb;
  end if;
  select candidate_row.* into candidate
  from app.strategy_generation_candidates candidate_row
  where candidate_row.id = p_candidate_id and candidate_row.job_run_id = target.id
    and candidate_row.status = 'valid'
    and candidate_row.refinement_cycle = (
      select cycle_position.refinement_cycle
      from private.strategy_generation_current_iteration(target.id) cycle_position
    );
  route_ids := coalesce((
    select pg_catalog.jsonb_agg(route.value -> 'childId' order by route.ordinality)
    from pg_catalog.jsonb_array_elements(
      candidate.output_json #> '{content,filters,routes}'
    ) with ordinality route(value, ordinality)
  ), '[null]'::jsonb);
  if candidate.id is null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null
    or company_record.status <> 'active' or company_record.archived_at is not null
    or not (route_ids @> pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(p_route_id)))
    or p_as_of_date <> pg_catalog.to_char(
      (pg_catalog.clock_timestamp() at time zone 'UTC')::date, 'YYYY-MM-DD')
  then
    return '{"outcome":"stale"}'::jsonb;
  end if;

  -- Same lock order as Search, import and Member estimate admission: endpoint
  -- permit, token gate, then the global connection.
  gate := private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(attempt_id_value, 'search', null, false);
  select * into connection from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global'
  for update;
  now_value := pg_catalog.clock_timestamp();

  for expired in
    select attempt_row.id as attempt_id, attempt_row.strategy_pool_probe_id as probe_id
    from app.sourcing_provider_attempts as attempt_row
    where attempt_row.work_kind = 'strategy_probe' and attempt_row.state = 'calling'
      and attempt_row.lease_expires_at <= now_value
    order by attempt_row.lease_expires_at, attempt_row.id
    limit 20
  loop
    update app.strategy_pool_probes
    set status = 'unknown', error_code = 'provider_call_ambiguous',
      observed_at = now_value, updated_at = now_value
    where id = expired.probe_id and status = 'calling';
    update app.sourcing_provider_attempts
    set state = 'unknown', completed_at = now_value, updated_at = now_value,
      usage_outcome = 'unknown', error_code = 'provider_call_ambiguous'
    where id = expired.attempt_id and state = 'calling';
    perform private.mark_provider_effect_ambiguous('provider_effect:crust',
      'v1|strategy_pool_probe|' || expired.attempt_id::text, 'provider_call_ambiguous');
  end loop;

  select * into cached from app.strategy_pool_probes
  where role_id = detail_record.role_id and request_hash = p_request_hash
    and provider_connection_id = connection.id
    and status = 'succeeded' and expires_at > now_value
  order by observed_at desc, id desc
  limit 1;
  if cached.id is not null then
    return pg_catalog.jsonb_build_object(
      'outcome', 'cached', 'probeId', cached.id, 'totalCount', cached.total_count,
      'observedAt', private.enrichment_timestamp(cached.observed_at));
  end if;
  if exists (
    select 1 from app.strategy_pool_probes
    where role_id = detail_record.role_id
      and request_hash = p_request_hash and status = 'calling'
  ) then
    return '{"outcome":"waiting"}'::jsonb;
  end if;

  proof := private.sourcing_search_admission_proof(
    connection.config_json -> 'sourcingSearchAdmissionV1', now_value);
  if connection.id is null or connection.status = 'revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code = 'provider_discovery_billed'
    or (proof -> 'creditsRemaining' <> 'null'::jsonb
      and (proof ->> 'creditsRemaining')::numeric < 0.03)
  then
    return '{"outcome":"unavailable"}'::jsonb;
  end if;
  if gate.permit_id is not null
    or greatest(gate.next_allowed_at, gate.cooldown_until) > now_value then
    return '{"outcome":"waiting"}'::jsonb;
  end if;
  rate_limit := (proof ->> 'rateLimitRpm')::numeric;
  token_limit := case when proof -> 'tokenLimitRpm' <> 'null'::jsonb
    then (proof ->> 'tokenLimitRpm')::numeric end;
  token_result := private.admit_crust_token_rate(attempt_id_value, 'search', token_limit, true);
  if token_result ->> 'outcome' <> 'admitted' then
    return '{"outcome":"waiting"}'::jsonb;
  end if;

  insert into app.strategy_pool_probes (
    id, role_id, strategy_version_id, strategy_generation_candidate_id, route_id,
    compiler_id, mapping_contract_id, as_of_date, filter_hash, request_hash,
    provider_connection_id, requested_by_member_id, status, claim_expires_at,
    correlation_id
  ) values (
    probe_id_value, detail_record.role_id, null, candidate.id, p_route_id,
    p_compiler_id, p_mapping_contract_id, p_as_of_date::date, p_filter_hash,
    p_request_hash, connection.id, requester.id, 'calling',
    now_value + interval '2 minutes', p_correlation_id
  );
  insert into app.sourcing_provider_attempts (
    id, provider_connection_id, provider, endpoint, work_kind, work_id,
    strategy_pool_probe_id, generation, attempt_number, idempotency_key,
    request_hash, request_cardinality, max_credits_milli, state, claim_token,
    permit_id, lease_expires_at
  ) values (
    attempt_id_value, connection.id, 'crust', 'search', 'strategy_probe',
    probe_id_value, probe_id_value, 0, 1,
    'strategy-pool-probe:' || probe_id_value::text, p_request_hash, 1, 30,
    'reserved', p_claim_token, permit_id_value, now_value + interval '2 minutes'
  );
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|strategy_pool_probe|' || attempt_id_value::text,
    'v1|strategy_pool_probe|' || attempt_id_value::text, 120);
  if effect.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Strategy candidate pool probe effect unavailable.';
  end if;
  update app.sourcing_endpoint_call_gates
  set permit_id = permit_id_value, attempt_id = attempt_id_value,
    work_id = probe_id_value, generation = 0, claim_token = p_claim_token,
    acquired_at = now_value, expires_at = now_value + interval '60 seconds',
    next_allowed_at = now_value + pg_catalog.ceil(60000 / rate_limit) * interval '1 millisecond'
  where endpoint = 'search';
  update app.sourcing_provider_attempts
  set state = 'calling', possible_dispatch_at = now_value, updated_at = now_value
  where id = attempt_id_value;
  update app.job_runs
  set heartbeat_at = now_value, lease_expires_at = now_value + interval '120 seconds'
  where id = target.id;
  return pg_catalog.jsonb_build_object(
    'outcome', 'admitted', 'probeId', probe_id_value, 'attemptId', attempt_id_value,
    'claimToken', p_claim_token, 'requestHash', p_request_hash);
end
$function$;

-- Counts for exactly the routes of one candidate, keyed by the exact request
-- identity the worker computed. A route without a fresh count is unavailable.
create function private.load_strategy_candidate_pool_evidence(
  p_job_id uuid,
  p_claim_token uuid,
  p_candidate_id uuid,
  p_routes jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  candidate app.strategy_generation_candidates%rowtype;
  route_ids jsonb;
  result jsonb := '[]'::jsonb;
  route jsonb;
  counted app.strategy_pool_probes%rowtype;
begin
  if p_job_id is null or p_claim_token is null or p_candidate_id is null
    or pg_catalog.jsonb_typeof(p_routes) <> 'array'
    or pg_catalog.jsonb_array_length(p_routes) not between 1 and 4 then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1';
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.clock_timestamp() then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select detail_row.* into detail_record from app.strategy_generation_jobs detail_row
  where detail_row.job_run_id = target.id;
  select candidate_row.* into candidate
  from app.strategy_generation_candidates candidate_row
  where candidate_row.id = p_candidate_id and candidate_row.job_run_id = target.id
    and candidate_row.status in ('valid', 'superseded', 'accepted');
  route_ids := coalesce((
    select pg_catalog.jsonb_agg(item.value -> 'childId' order by item.ordinality)
    from pg_catalog.jsonb_array_elements(
      candidate.output_json #> '{content,filters,routes}'
    ) with ordinality item(value, ordinality)
  ), '[null]'::jsonb);
  if candidate.id is null
    or route_ids is distinct from (
      select pg_catalog.jsonb_agg(item.value -> 'routeId' order by item.ordinality)
      from pg_catalog.jsonb_array_elements(p_routes) with ordinality item(value, ordinality)
    )
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_routes) item(value)
      where not private.strategy_json_has_exact_keys(
          item.value, array['routeId','requestHash']::text[])
        or coalesce(item.value ->> 'requestHash', '') !~ '^[0-9a-f]{64}$'
    ) then
    return '{"outcome":"not_found"}'::jsonb;
  end if;
  for route in select item.value from pg_catalog.jsonb_array_elements(p_routes)
    with ordinality item(value, ordinality) order by item.ordinality
  loop
    select probe_row.* into counted from app.strategy_pool_probes probe_row
    where probe_row.role_id = detail_record.role_id
      and probe_row.request_hash = route ->> 'requestHash'
      and probe_row.status = 'succeeded'
      and probe_row.expires_at > pg_catalog.clock_timestamp()
    order by probe_row.observed_at desc, probe_row.id desc
    limit 1;
    result := result || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'routeId', route -> 'routeId',
      'totalCount', counted.total_count
    ));
    counted := null;
  end loop;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'routes', result);
end
$function$;

drop function private.a5_22_refinement_patch_function(
  pg_catalog.regprocedure, text, text, integer
);

revoke all on function
  private.guard_strategy_generation_candidate(),
  private.strategy_generation_current_iteration(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
revoke all on function
  private.load_strategy_generation_refinement(uuid, uuid),
  private.record_strategy_generation_candidate(uuid, uuid, uuid, integer, text, jsonb, text, text, integer, integer, text, text, text, text),
  private.advance_strategy_generation_refinement(uuid, uuid, uuid),
  private.load_strategy_generation_candidate(uuid, uuid, uuid),
  private.supersede_strategy_generation_candidates(uuid, uuid, uuid),
  private.admit_strategy_candidate_pool_probe(uuid, uuid, uuid, text, text, text, text, text, text, uuid, uuid),
  private.load_strategy_candidate_pool_evidence(uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.load_strategy_generation_refinement(uuid, uuid),
  private.record_strategy_generation_candidate(uuid, uuid, uuid, integer, text, jsonb, text, text, integer, integer, text, text, text, text),
  private.advance_strategy_generation_refinement(uuid, uuid, uuid),
  private.load_strategy_generation_candidate(uuid, uuid, uuid),
  private.supersede_strategy_generation_candidates(uuid, uuid, uuid),
  private.admit_strategy_candidate_pool_probe(uuid, uuid, uuid, text, text, text, text, text, text, uuid, uuid),
  private.load_strategy_candidate_pool_evidence(uuid, uuid, uuid, jsonb)
to provena_worker;

reset search_path;
reset role;
commit;
