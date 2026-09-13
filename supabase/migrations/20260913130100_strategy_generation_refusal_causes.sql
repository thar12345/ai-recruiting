-- PRO-203: a Strategy generation refusal keeps its cause. A first attempt the
-- validator refused was stored as `strategy_sources_invalid` with no sub-code,
-- and a refused pool-refinement regeneration silently kept a too-broad route.
-- Every refused attempt now keeps its closed validation sub-code, a refused
-- first candidate is recorded and retried within the existing three-call
-- refinement budget, the job fails with the last refusal's codes only when no
-- valid candidate remains, and the persisted version's route pool state names
-- the refusal that left a route out of range. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913130100', '20260908022000', null);

create function private.pro_203_refusal_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text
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
  if occurrences is distinct from 1 then
    raise exception 'PRO-203 could not patch %: matched % time(s), expected 1',
      p_function, occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- The closed validation sub-code of a generation attempt that failed its job
-- without a refinement candidate.
create table app.strategy_generation_attempt_refusals (
  ai_run_id uuid primary key references app.ai_runs(id) on delete restrict,
  job_run_id uuid not null references app.job_runs(id) on delete restrict,
  execution_attempt_number integer not null,
  error_code text not null,
  validation_error_code text not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_generation_attempt_refusals_values_check check ((
    execution_attempt_number between 1 and 6
    and error_code ~ '^[a-z][a-z0-9_]{0,79}$'
    and validation_error_code ~ '^[a-z][a-z0-9_]{0,79}$'
  ) is true)
);
create index strategy_generation_attempt_refusals_job_idx
  on app.strategy_generation_attempt_refusals(job_run_id, execution_attempt_number);
alter table app.strategy_generation_attempt_refusals enable row level security;
revoke all on app.strategy_generation_attempt_refusals from public, anon,
  authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on app.strategy_generation_attempt_refusals to provena_backup;
create policy strategy_generation_attempt_refusals_backup_select
  on app.strategy_generation_attempt_refusals
  as permissive for select to provena_backup using (true);
comment on table app.strategy_generation_attempt_refusals is
  'Immutable closed validation sub-codes of Strategy generation attempts that failed their job outside a refinement candidate. No Brain text, output or Person data.';

create function private.guard_strategy_generation_attempt_refusal()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception using errcode = '55000',
    message = 'Strategy generation attempt refusals are immutable.';
end
$function$;
create trigger strategy_generation_attempt_refusals_immutable
before update or delete on app.strategy_generation_attempt_refusals
for each row execute function private.guard_strategy_generation_attempt_refusal();

-- The reviewed failure door plus the attempt's closed validation sub-code.
create function private.fail_strategy_generation(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_retryable boolean,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text,
  p_validation_error_code text
)
returns table (outcome text, job_status app.work_status)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.ai_runs%rowtype;
  failed_outcome text;
  failed_status app.work_status;
begin
  if p_validation_error_code is not null
    and p_validation_error_code !~ '^[a-z][a-z0-9_]{0,79}$'
  then
    raise exception using errcode = '22023',
      message = 'Strategy generation failure input is invalid.';
  end if;
  select run_row.* into run_record from app.ai_runs run_row
  where run_row.id = p_ai_run_id and run_row.job_run_id = p_job_id;
  select failed.outcome, failed.job_status into failed_outcome, failed_status
  from private.fail_strategy_generation(
    p_job_id, p_ai_run_id, p_claim_token, p_error_code, p_retryable,
    p_input_token_count, p_output_token_count, p_usage_measurement_status,
    p_provider_response_id
  ) as failed;
  if failed_outcome <> 'claim_lost' and p_validation_error_code is not null then
    insert into app.strategy_generation_attempt_refusals (
      ai_run_id, job_run_id, execution_attempt_number, error_code,
      validation_error_code
    ) values (
      run_record.id, p_job_id, run_record.execution_attempt_number,
      p_error_code, p_validation_error_code
    )
    on conflict (ai_run_id) do nothing;
  end if;
  return query select failed_outcome, failed_status;
end
$function$;

-- A refused first candidate is recorded like a refused regeneration, so the
-- refinement budget can retry it.
select private.pro_203_refusal_patch_function(
  'private.record_strategy_generation_candidate(uuid,uuid,uuid,integer,text,jsonb,text,text,integer,integer,text,text,text,text)',
  '      or p_grounding_checksum is not null or p_iteration = 0',
  '      or p_grounding_checksum is not null or (p_iteration = 0 and p_status <> ''invalid'')'
);

-- Which refinement cycle and iteration an advanced execution attempt belongs
-- to. A refused candidate leaves no processing AI run to infer that from.
create table app.strategy_generation_refinement_advances (
  job_run_id uuid not null references app.job_runs(id) on delete restrict,
  execution_attempt_number integer not null,
  refinement_cycle integer not null,
  iteration smallint not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_generation_refinement_advances_pkey
    primary key (job_run_id, execution_attempt_number),
  constraint strategy_generation_refinement_advances_values_check check ((
    refinement_cycle between 1 and 6
    and iteration between 1 and 2
    and execution_attempt_number = refinement_cycle + iteration
  ) is true)
);
alter table app.strategy_generation_refinement_advances enable row level security;
revoke all on app.strategy_generation_refinement_advances from public, anon,
  authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on app.strategy_generation_refinement_advances to provena_backup;
create policy strategy_generation_refinement_advances_backup_select
  on app.strategy_generation_refinement_advances
  as permissive for select to provena_backup using (true);
comment on table app.strategy_generation_refinement_advances is
  'Immutable record that an execution attempt of a Strategy generation job was advanced as a refinement iteration. Identifiers and counters only.';

create function private.guard_strategy_generation_refinement_advance()
returns trigger language plpgsql set search_path = '' as $function$
begin
  raise exception using errcode = '55000',
    message = 'Strategy generation refinement advances are immutable.';
end
$function$;
create trigger strategy_generation_refinement_advances_immutable
before update or delete on app.strategy_generation_refinement_advances
for each row execute function private.guard_strategy_generation_refinement_advance();

create or replace function private.strategy_generation_current_iteration(p_job_id uuid)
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
  advance_record app.strategy_generation_refinement_advances%rowtype;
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
  select advance_row.* into advance_record
  from app.strategy_generation_refinement_advances advance_row
  where advance_row.job_run_id = target.id
    and advance_row.execution_attempt_number = target.execution_attempt_count;
  if advance_record.job_run_id is not null then
    return query select advance_record.refinement_cycle,
      advance_record.iteration::integer, null::uuid, null::text;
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

-- A refinement cycle advances after a valid candidate, or retries after a
-- refused one, within the same three-call and six-attempt budget.
select private.pro_203_refusal_patch_function(
  'private.advance_strategy_generation_refinement(uuid,uuid,uuid)',
  $old$  if cycle_position.candidate_id is null or cycle_position.candidate_status <> 'valid' then$old$,
  $new$  if cycle_position.candidate_id is null
    or cycle_position.candidate_status not in ('valid', 'invalid') then$new$
);
select private.pro_203_refusal_patch_function(
  'private.advance_strategy_generation_refinement(uuid,uuid,uuid)',
  $old$    execution_attempt_count = next_execution,
    error_code = null
  where job_row.id = target.id;$old$,
  $new$    execution_attempt_count = next_execution,
    error_code = null
  where job_row.id = target.id;
  insert into app.strategy_generation_refinement_advances (
    job_run_id, execution_attempt_number, refinement_cycle, iteration
  ) values (
    target.id, next_execution, cycle_position.refinement_cycle,
    cycle_position.iteration + 1
  );$new$
);

-- Worker door that ends a refinement cycle whose every candidate was refused:
-- the job fails with the last refusal's closed codes, read from durable rows.
create function private.fail_strategy_generation_after_refusals(
  p_job_id uuid,
  p_claim_token uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  latest app.strategy_generation_candidates%rowtype;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_job_id is null or p_claim_token is null then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= now_value then
    return '{"outcome":"claim_lost"}'::jsonb;
  end if;
  select candidate_row.* into latest
  from app.strategy_generation_candidates candidate_row
  where candidate_row.job_run_id = target.id
    and candidate_row.execution_attempt_number = target.execution_attempt_count;
  if latest.id is null or latest.status not in ('invalid', 'failed')
    or exists (
      select 1 from app.strategy_generation_candidates valid_row
      where valid_row.job_run_id = target.id
        and valid_row.refinement_cycle = latest.refinement_cycle
        and valid_row.status = 'valid'
    )
    or exists (
      select 1 from app.ai_runs run_row
      where run_row.job_run_id = target.id and run_row.status = 'processing'
    )
  then
    return '{"outcome":"not_refused"}'::jsonb;
  end if;
  update app.job_runs as job_row
  set status = 'failed', completed_at = now_value, heartbeat_at = now_value,
    claim_token = null, lease_expires_at = null, error_code = latest.error_code
  where job_row.id = target.id;
  return pg_catalog.jsonb_build_object(
    'outcome', 'failed',
    'errorCode', latest.error_code,
    'validationErrorCode', latest.validation_error_code
  );
end
$function$;

-- A measured route left out of range because a later regeneration of the same
-- cycle was refused carries that refusal instead of being kept silently.
alter table app.strategy_generation_route_pools
  add column refinement_outcome text,
  add column refinement_error_code text,
  add column refinement_validation_error_code text,
  add constraint strategy_generation_route_pools_refinement_check check ((
    (refinement_outcome is null and refinement_error_code is null
      and refinement_validation_error_code is null)
    or (refinement_outcome = 'regeneration_refused'
      and pool_state = 'measured' and pool_band <> 'within_range'
      and refinement_error_code ~ '^[a-z][a-z0-9_]{0,79}$'
      and (refinement_validation_error_code is null
        or refinement_validation_error_code ~ '^[a-z][a-z0-9_]{0,79}$'))
  ) is true);

select private.pro_203_refusal_patch_function(
  'private.record_strategy_generation_route_pools(uuid,uuid,uuid,jsonb)',
  E'  route_ids jsonb;\n',
  E'  route_ids jsonb;\n  refused app.strategy_generation_candidates%rowtype;\n  refused_route boolean;\n'
);
select private.pro_203_refusal_patch_function(
  'private.record_strategy_generation_route_pools(uuid,uuid,uuid,jsonb)',
  $old$      insert into app.strategy_generation_route_pools (
        strategy_generation_candidate_id, route_ordinal, route_id, pool_state,
        total_count, pool_band
      ) values (
        candidate.id, (route.ordinality - 1)::smallint,
        route.value ->> 'routeId',
        case when counted.id is null then 'unmeasured' else 'measured' end,
        counted.total_count,
        case when counted.id is null then null
          when counted.total_count > 50000 then 'too_broad'
          when counted.total_count < 50 then 'too_narrow'
          else 'within_range' end
      )
      on conflict do nothing;$old$,
  $new$      -- A company cohort count is an upper bound: only too narrow asks
      -- refinement for a change.
      refused_route := refused.id is not null and counted.id is not null
        and (counted.total_count < 50
          or (counted.total_count > 50000
            and coalesce(candidate.output_json #>> array[
              'content', 'filters', 'routes', (route.ordinality - 1)::text, 'kind'
            ], 'filtered') <> 'company_cohort'));
      insert into app.strategy_generation_route_pools (
        strategy_generation_candidate_id, route_ordinal, route_id, pool_state,
        total_count, pool_band, refinement_outcome, refinement_error_code,
        refinement_validation_error_code
      ) values (
        candidate.id, (route.ordinality - 1)::smallint,
        route.value ->> 'routeId',
        case when counted.id is null then 'unmeasured' else 'measured' end,
        counted.total_count,
        case when counted.id is null then null
          when counted.total_count > 50000 then 'too_broad'
          when counted.total_count < 50 then 'too_narrow'
          else 'within_range' end,
        case when refused_route then 'regeneration_refused' end,
        case when refused_route then refused.error_code end,
        case when refused_route then refused.validation_error_code end
      )
      on conflict do nothing;$new$
);
select private.pro_203_refusal_patch_function(
  'private.record_strategy_generation_route_pools(uuid,uuid,uuid,jsonb)',
  $old$  if not exists (
    select 1 from app.strategy_generation_route_pools pool$old$,
  $new$  select refused_row.* into refused
  from app.strategy_generation_candidates refused_row
  where refused_row.job_run_id = target.id
    and refused_row.refinement_cycle = candidate.refinement_cycle
    and refused_row.iteration > candidate.iteration
    and refused_row.status in ('invalid', 'failed')
  order by refused_row.iteration desc
  limit 1;
  if not exists (
    select 1 from app.strategy_generation_route_pools pool$new$
);

create or replace function private.strategy_version_generation_route_pools(
  p_strategy_version_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'routes', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'routeId', pool.route_id,
        'poolState', pool.pool_state,
        'totalCount', pool.total_count,
        'band', pool.pool_band,
        'refinement', case when pool.refinement_outcome is null then null
          else pg_catalog.jsonb_build_object(
            'outcome', pool.refinement_outcome,
            'errorCode', pool.refinement_error_code,
            'validationErrorCode', pool.refinement_validation_error_code
          ) end
      ) order by pool.route_ordinal)
  )
  from app.strategy_versions version_row
  join app.strategy_generation_candidates candidate
    on candidate.ai_run_id = version_row.ai_run_id
    and candidate.status = 'accepted'
  join app.strategy_generation_route_pools pool
    on pool.strategy_generation_candidate_id = candidate.id
  where version_row.id = p_strategy_version_id
  group by version_row.id
$function$;

-- Every refused attempt of one generation job, in attempt order: refinement
-- candidates carry their iteration, a failed first attempt outside
-- refinement carries none. Closed codes and counters only.
create function private.strategy_generation_job_refusals(p_job_run_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(item.value
      order by (item.value ->> 'executionAttemptNumber')::integer), '[]'::jsonb)
  from (
    select pg_catalog.jsonb_build_object(
      'executionAttemptNumber', candidate_row.execution_attempt_number,
      'iteration', candidate_row.iteration,
      'errorCode', candidate_row.error_code,
      'validationErrorCode', candidate_row.validation_error_code
    ) as value
    from app.strategy_generation_candidates candidate_row
    where candidate_row.job_run_id = p_job_run_id
      and candidate_row.status in ('invalid', 'failed')
    union all
    select pg_catalog.jsonb_build_object(
      'executionAttemptNumber', refusal_row.execution_attempt_number,
      'iteration', null,
      'errorCode', refusal_row.error_code,
      'validationErrorCode', refusal_row.validation_error_code
    )
    from app.strategy_generation_attempt_refusals refusal_row
    where refusal_row.job_run_id = p_job_run_id
  ) item
$function$;

select private.pro_203_refusal_patch_function(
  'private.load_role_strategy_workspace(uuid,uuid,uuid)',
  $old$      'errorCode', generation_record.error_code,$old$,
  $new$      'errorCode', generation_record.error_code,
      'refusals', private.strategy_generation_job_refusals(generation_record.id),$new$
);

drop function private.pro_203_refusal_patch_function(pg_catalog.regprocedure, text, text);

revoke all privileges on function
  private.guard_strategy_generation_attempt_refusal(),
  private.guard_strategy_generation_refinement_advance(),
  private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,text),
  private.fail_strategy_generation_after_refusals(uuid,uuid),
  private.strategy_generation_job_refusals(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.fail_strategy_generation(uuid,uuid,uuid,text,boolean,integer,integer,text,text,text),
  private.fail_strategy_generation_after_refusals(uuid,uuid)
to provena_worker;

reset search_path;
reset role;
commit;
