begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $role_brain_provider_failure_preflight$
begin
  if pg_catalog.to_regprocedure(
    'private.fail_role_brain_generation(uuid,uuid,text,boolean)'
  ) is null or pg_catalog.to_regprocedure(
    'private.fail_role_brain_diff(uuid,uuid,uuid,text,boolean)'
  ) is null then
    raise exception using errcode = '23514',
      message = 'The Role Brain failure functions are unavailable.';
  end if;
end
$role_brain_provider_failure_preflight$;

create or replace function private.fail_role_brain_generation(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_error_code text,
  p_retryable boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  ai_record app.ai_runs%rowtype;
begin
  if p_job_id is null or p_ai_run_id is null or p_retryable is null
    or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_incomplete',
      'provider_permission_denied', 'provider_rate_limited',
      'provider_refused', 'provider_timeout', 'provider_unavailable',
      'provider_unknown_failure', 'role_brain_output_invalid',
      'role_brain_evidence_invalid'
    ) then
    raise exception using errcode = '22023',
      message = 'Role Brain failure input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-role-brain-v1'
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
  for update;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or ai_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text;
    return;
  end if;

  if job_record.id is null or ai_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or ai_record.status <> 'processing'::app.work_status
    or (job_record.input_json ->> 'aiRunId')::uuid is distinct from ai_record.id then
    return query select 'not_found'::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = case when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status end,
    completed_at = case when p_retryable then null
      else pg_catalog.transaction_timestamp() end,
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = case when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status end,
    completed_at = case when p_retryable then null
      else pg_catalog.transaction_timestamp() end,
    error_code = p_error_code,
    error_detail = null
  where ai_row.id = ai_record.id;

  return query select 'failed'::text;
end
$function$;

create or replace function private.fail_role_brain_diff(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_change_set_id uuid,
  p_error_code text,
  p_retryable boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  ai_record app.ai_runs%rowtype;
  change_set_record app.role_brain_change_sets%rowtype;
begin
  if p_job_id is null or p_ai_run_id is null or p_change_set_id is null
    or p_retryable is null or p_error_code not in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_incomplete',
      'provider_permission_denied', 'provider_rate_limited',
      'provider_refused', 'provider_timeout', 'provider_unavailable',
      'provider_unknown_failure', 'role_brain_diff_output_invalid',
      'role_brain_diff_evidence_invalid'
    ) then
    raise exception using errcode = '22023',
      message = 'Role Brain diff failure input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-role-brain-diff-v1'
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
  for update;

  select set_row.* into change_set_record
  from app.role_brain_change_sets as set_row
  where set_row.id = p_change_set_id
  for update;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or change_set_record.status in (
      'reviewable', 'applied', 'stale', 'failed', 'dead_lettered'
    ) then
    return query select 'replayed'::text;
    return;
  end if;

  if job_record.id is null or ai_record.id is null
    or change_set_record.id is null
    or job_record.subject_id is distinct from change_set_record.id
    or change_set_record.ai_run_id is distinct from ai_record.id
    or job_record.status <> 'processing'::app.work_status
    or ai_record.status <> 'processing'::app.work_status
    or change_set_record.status <> 'processing' then
    return query select 'not_found'::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = case when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status end,
    completed_at = case when p_retryable then null
      else pg_catalog.transaction_timestamp() end,
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = case when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status end,
    completed_at = case when p_retryable then null
      else pg_catalog.transaction_timestamp() end,
    error_code = p_error_code,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.role_brain_change_sets as set_row
  set status = case when p_retryable then 'pending' else 'failed' end,
    completed_at = case when p_retryable then null
      else pg_catalog.transaction_timestamp() end,
    error_code = p_error_code,
    updated_at = pg_catalog.transaction_timestamp()
  where set_row.id = change_set_record.id;

  return query select 'failed'::text;
end
$function$;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
) values (
  '20260904160000',
  '20260827114317',
  null
);

reset search_path;
reset role;
commit;
