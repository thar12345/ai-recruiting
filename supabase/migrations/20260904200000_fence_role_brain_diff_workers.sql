begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $preflight$
begin
  if pg_catalog.to_regprocedure('private.claim_role_brain_diff(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.complete_role_brain_diff(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)'
    ) is null
    or pg_catalog.to_regprocedure(
      'private.fail_role_brain_diff(uuid,uuid,uuid,text,boolean)'
    ) is null
    or pg_catalog.to_regprocedure('private.dead_letter_role_brain_diff(uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
        and attname = 'attempt_number' and not attisdropped
    ) then
    raise exception using errcode = '23514',
      message = 'Role Brain diff worker-fencing prerequisites are unavailable.';
  end if;
end
$preflight$;

alter function private.claim_role_brain_diff(uuid)
  rename to claim_role_brain_diff_legacy_20260902200000;
alter function private.complete_role_brain_diff(
  uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint
) rename to complete_role_brain_diff_legacy_20260902200000;
alter function private.fail_role_brain_diff(uuid, uuid, uuid, text, boolean)
  rename to fail_role_brain_diff_legacy_20260904170000;
alter function private.dead_letter_role_brain_diff(uuid)
  rename to dead_letter_role_brain_diff_legacy_20260902200000;

revoke all privileges on function
  private.claim_role_brain_diff_legacy_20260902200000(uuid),
  private.complete_role_brain_diff_legacy_20260902200000(
    uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_role_brain_diff_legacy_20260904170000(
    uuid, uuid, uuid, text, boolean
  ),
  private.dead_letter_role_brain_diff_legacy_20260902200000(uuid)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;

update app.job_runs as job_row
set claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = coalesce(
    job_row.heartbeat_at, job_row.started_at, job_row.created_at
  ) + interval '120 seconds',
  execution_attempt_count = greatest(job_row.execution_attempt_count, 1)
where job_row.job_type = 'generate-role-brain-diff-v1'
  and job_row.subject_type = 'role_brain_change_set'
  and job_row.status = 'processing';

update app.ai_runs as run_row
set job_run_id = job_row.id,
  execution_attempt_number = coalesce(run_row.execution_attempt_number, 1)
from app.role_brain_change_sets as set_row
join app.job_runs as job_row
  on job_row.subject_type = 'role_brain_change_set'
  and job_row.subject_id = set_row.id
  and job_row.job_type = 'generate-role-brain-diff-v1'
where set_row.ai_run_id = run_row.id and run_row.job_run_id is null;

create index job_runs_role_brain_diff_lease_idx
on app.job_runs (lease_expires_at)
where job_type = 'generate-role-brain-diff-v1'
  and subject_type = 'role_brain_change_set'
  and status = 'processing'::app.work_status;

create function private.terminalize_role_brain_diff_attempt(
  p_job_id uuid, p_ai_run_id uuid, p_change_set_id uuid,
  p_change_set_status text, p_work_status app.work_status, p_error_code text
)
returns void
language plpgsql
volatile
set search_path = ''
as $function$
begin
  if p_error_code is null or not (
    (p_change_set_status = 'stale' and p_work_status = 'cancelled')
    or (p_change_set_status = 'failed' and p_work_status = 'failed')
    or (p_change_set_status = 'dead_lettered'
      and p_work_status = 'dead_lettered')
  ) then
    raise exception using errcode = '22023',
      message = 'Role Brain diff terminal state is invalid.';
  end if;
  update app.role_brain_change_sets as set_row
  set status = p_change_set_status,
    completed_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code, updated_at = pg_catalog.transaction_timestamp()
  where set_row.id = p_change_set_id
    and set_row.status in ('pending', 'processing');
  update app.ai_runs as run_row
  set status = p_work_status, completed_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code, error_detail = null
  where run_row.id = p_ai_run_id
    and run_row.status in ('pending', 'processing');
  update app.job_runs as job_row
  set status = p_work_status, completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    claim_token = null, lease_expires_at = null, error_code = p_error_code
  where job_row.id = p_job_id
    and job_row.status in ('pending', 'processing');
end
$function$;

create function private.role_brain_diff_attempt_error(
  p_change_set_id uuid, p_ai_run_id uuid
)
returns text
language sql
volatile
set search_path = ''
as $function$
  select coalesce((
    select case
      when brain_row.current_version_id is distinct from set_row.base_version_id
        or role_row.archived_at is not null
        or company_row.status <> 'active'::app.company_status
        or company_row.archived_at is not null
        or member_row.status <> 'active'::app.member_status
        then 'role_brain_diff_stale'
      when set_row.transcript_id is distinct from (
        select transcript_row.id from app.intake_transcripts as transcript_row
        where transcript_row.role_id = role_row.id
        order by transcript_row.version_number desc limit 1
      ) then 'role_brain_diff_transcript_superseded'
      when prompt_row.capability <> 'role_brain_weekly_diff'
        or prompt_row.activated_at is null or prompt_row.retired_at is not null
        then 'configuration_unavailable'
      else ''
    end
    from app.role_brain_change_sets as set_row
    join app.role_brains as brain_row on brain_row.id = set_row.role_brain_id
    join app.roles as role_row on role_row.id = brain_row.role_id
    join app.companies as company_row on company_row.id = role_row.company_id
    join app.members as member_row on member_row.id = set_row.created_by_member_id
    join app.ai_runs as run_row on run_row.id = p_ai_run_id
      and run_row.id = set_row.ai_run_id
    join app.ai_prompt_versions as prompt_row
      on prompt_row.id = run_row.prompt_version_id
    where set_row.id = p_change_set_id
    for share of member_row, prompt_row
  ), 'role_brain_diff_stale')
$function$;

create function private.claim_role_brain_diff(
  p_job_id uuid, p_claim_token uuid, p_lease_seconds integer
)
returns table (
  outcome text, job_id uuid, ai_run_id uuid, change_set_id uuid,
  role_id uuid, company_id uuid, role_brain_id uuid, transcript_id uuid,
  base_version_id uuid, base_version_number integer, prompt_version_id uuid,
  model text, prompt_template text, output_schema_json jsonb,
  schema_version integer, base_items_json jsonb, transcript_lines_json jsonb,
  claim_token uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  set_record app.role_brain_change_sets%rowtype;
  ai_record app.ai_runs%rowtype;
  brain_record app.role_brains%rowtype;
  attempt_error text;
begin
  if p_job_id is null or p_claim_token is null
    or p_lease_seconds is distinct from 120 then
    raise exception using errcode = '22023',
      message = 'Role Brain diff claim input is invalid.';
  end if;
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-diff-v1'
    and job_row.subject_type = 'role_brain_change_set';
  select set_row.* into set_record from app.role_brain_change_sets as set_row
  where set_row.id = job_record.subject_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = set_record.role_brain_id;
  perform 1 from app.roles as role_row where role_row.id = brain_record.role_id
  for update;
  perform 1 from app.companies as company_row where company_row.id = (
    select role_row.company_id from app.roles as role_row
    where role_row.id = brain_record.role_id
  ) for update;
  perform 1 from app.role_brains as brain_row where brain_row.id = brain_record.id
  for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = brain_record.id;
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  select run_row.* into ai_record from app.ai_runs as run_row
  where run_row.id = set_record.ai_run_id for update;
  if job_record.id is null or set_record.id is null then
    return query select legacy.*, null::uuid
    from private.claim_role_brain_diff_legacy_20260902200000(p_job_id) as legacy;
    return;
  end if;
  if job_record.status = 'processing'::app.work_status then
    if job_record.lease_expires_at > pg_catalog.transaction_timestamp() then
      return query select 'lease_active'::text, null::uuid, null::uuid, set_record.id,
        null::uuid, null::uuid, set_record.role_brain_id,
        set_record.transcript_id, set_record.base_version_id, null::integer,
        null::uuid, null::text, null::text, null::jsonb, null::integer,
        null::jsonb, null::jsonb, null::uuid;
      return;
    end if;
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id, 'failed',
      'failed'::app.work_status, 'role_brain_diff_claim_lease_expired'
    );
    return query select 'stale'::text, null::uuid, null::uuid, set_record.id,
      null::uuid, null::uuid, set_record.role_brain_id,
      set_record.transcript_id, set_record.base_version_id, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::integer,
      null::jsonb, null::jsonb, null::uuid;
    return;
  end if;
  if job_record.status = 'pending'::app.work_status
    and job_record.execution_attempt_count >= 6 then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id, 'dead_lettered',
      'dead_lettered'::app.work_status, 'role_brain_diff_retry_exhausted'
    );
    return query select 'stale'::text, null::uuid, null::uuid, set_record.id,
      null::uuid, null::uuid, set_record.role_brain_id,
      set_record.transcript_id, set_record.base_version_id, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::integer,
      null::jsonb, null::jsonb, null::uuid;
    return;
  end if;
  if job_record.status <> 'pending'::app.work_status
    or set_record.status <> 'pending' or ai_record.status <> 'pending' then
    return query select legacy.*, null::uuid
    from private.claim_role_brain_diff_legacy_20260902200000(p_job_id) as legacy;
    return;
  end if;
  attempt_error := nullif(private.role_brain_diff_attempt_error(
    set_record.id, ai_record.id
  ), '');
  if attempt_error is not null then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'stale' end,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'cancelled' end::app.work_status, attempt_error
    );
  end if;
  if exists (
    select 1 from app.role_brain_change_sets as current_set
    where current_set.id = set_record.id and current_set.status <> 'pending'
  ) then
    return query select 'stale'::text, null::uuid, null::uuid, set_record.id,
      null::uuid, null::uuid, set_record.role_brain_id,
      set_record.transcript_id, set_record.base_version_id, null::integer,
      null::uuid, null::text, null::text, null::jsonb, null::integer,
      null::jsonb, null::jsonb, null::uuid;
    return;
  end if;
  update app.job_runs as job_row
  set claim_token = p_claim_token,
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '120 seconds',
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = job_record.id;
  update app.ai_runs as run_row
  set job_run_id = job_record.id,
    execution_attempt_number = coalesce(run_row.execution_attempt_number, 1)
  where run_row.id = ai_record.id;
  return query select legacy.*, p_claim_token
  from private.claim_role_brain_diff_legacy_20260902200000(p_job_id) as legacy;
end
$function$;

create function private.complete_role_brain_diff(
  p_job_id uuid, p_ai_run_id uuid, p_change_set_id uuid, p_claim_token uuid,
  p_transcript_id uuid, p_output_json jsonb, p_proposals jsonb,
  p_input_token_count integer, p_output_token_count integer, p_cost_minor bigint
)
returns table (outcome text, proposal_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  set_record app.role_brain_change_sets%rowtype;
  ai_record app.ai_runs%rowtype;
  brain_record app.role_brains%rowtype;
  attempt_error text;
begin
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-diff-v1'
    and job_row.subject_type = 'role_brain_change_set';
  select set_row.* into set_record from app.role_brain_change_sets as set_row
  where set_row.id = p_change_set_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = set_record.role_brain_id;
  perform 1 from app.roles as role_row where role_row.id = brain_record.role_id
  for update;
  perform 1 from app.companies as company_row where company_row.id = (
    select role_row.company_id from app.roles as role_row
    where role_row.id = brain_record.role_id
  ) for update;
  perform 1 from app.role_brains as brain_row where brain_row.id = brain_record.id
  for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = brain_record.id;
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  select run_row.* into ai_record from app.ai_runs as run_row
  where run_row.id = p_ai_run_id for update;
  if job_record.status = 'succeeded'::app.work_status
    and set_record.status in ('reviewable', 'applied')
    and job_record.subject_id = set_record.id
    and set_record.ai_run_id = p_ai_run_id then
    return query select * from
      private.complete_role_brain_diff_legacy_20260902200000(
        p_job_id, p_ai_run_id, p_change_set_id, p_transcript_id,
        p_output_json, p_proposals, p_input_token_count,
        p_output_token_count, p_cost_minor
      );
    return;
  end if;
  if p_claim_token is not null and job_record.id is not null
    and set_record.id is not null and ai_record.id is not null
    and job_record.subject_id = set_record.id
    and set_record.ai_run_id = ai_record.id
    and set_record.transcript_id = p_transcript_id
    and job_record.status = 'processing'::app.work_status
    and set_record.status = 'processing'
    and ai_record.status = 'processing'::app.work_status
    and job_record.claim_token = p_claim_token
    and (job_record.lease_expires_at is null
      or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()) then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id, 'failed',
      'failed'::app.work_status, 'role_brain_diff_claim_lease_expired'
    );
    return query select 'stale'::text, null::integer;
    return;
  end if;
  if p_claim_token is null or job_record.id is null or set_record.id is null
    or ai_record.id is null or job_record.subject_id is distinct from set_record.id
    or set_record.ai_run_id is distinct from ai_record.id
    or set_record.transcript_id is distinct from p_transcript_id
    or job_record.status <> 'processing'::app.work_status
    or set_record.status <> 'processing'
    or ai_record.status <> 'processing'::app.work_status
    or job_record.claim_token is distinct from p_claim_token
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'stale'::text, null::integer;
    return;
  end if;
  attempt_error := nullif(private.role_brain_diff_attempt_error(
    set_record.id, ai_record.id
  ), '');
  if attempt_error is not null then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'stale' end,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'cancelled' end::app.work_status, attempt_error
    );
  end if;
  if exists (
    select 1 from app.role_brain_change_sets as current_set
    where current_set.id = set_record.id and current_set.status <> 'processing'
  ) then
    return query select 'stale'::text, null::integer;
    return;
  end if;
  return query select * from
    private.complete_role_brain_diff_legacy_20260902200000(
      p_job_id, p_ai_run_id, p_change_set_id, p_transcript_id,
      p_output_json, p_proposals, p_input_token_count,
      p_output_token_count, p_cost_minor
    );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id and job_row.status = 'succeeded';
end
$function$;

create function private.fail_role_brain_diff(
  p_job_id uuid, p_ai_run_id uuid, p_change_set_id uuid, p_claim_token uuid,
  p_error_code text, p_retryable boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  set_record app.role_brain_change_sets%rowtype;
  ai_record app.ai_runs%rowtype;
  brain_record app.role_brains%rowtype;
  attempt_error text;
begin
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-diff-v1'
    and job_row.subject_type = 'role_brain_change_set';
  select set_row.* into set_record from app.role_brain_change_sets as set_row
  where set_row.id = p_change_set_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = set_record.role_brain_id;
  perform 1 from app.roles as role_row where role_row.id = brain_record.role_id
  for update;
  perform 1 from app.companies as company_row where company_row.id = (
    select role_row.company_id from app.roles as role_row
    where role_row.id = brain_record.role_id
  ) for update;
  perform 1 from app.role_brains as brain_row where brain_row.id = brain_record.id
  for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = brain_record.id;
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  select run_row.* into ai_record from app.ai_runs as run_row
  where run_row.id = p_ai_run_id for update;
  if job_record.subject_id = set_record.id
    and set_record.ai_run_id = ai_record.id
    and (job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or set_record.status in (
      'reviewable', 'applied', 'stale', 'failed', 'dead_lettered'
    )) then
    return query select * from
      private.fail_role_brain_diff_legacy_20260904170000(
        p_job_id, p_ai_run_id, p_change_set_id, p_error_code, p_retryable
      );
    return;
  end if;
  if p_claim_token is not null and job_record.id is not null
    and set_record.id is not null and ai_record.id is not null
    and job_record.subject_id = set_record.id
    and set_record.ai_run_id = ai_record.id
    and job_record.status = 'processing'::app.work_status
    and set_record.status = 'processing'
    and ai_record.status = 'processing'::app.work_status
    and job_record.claim_token = p_claim_token
    and (job_record.lease_expires_at is null
      or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()) then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id, 'failed',
      'failed'::app.work_status, 'role_brain_diff_claim_lease_expired'
    );
    return query select 'failed'::text;
    return;
  end if;
  if p_claim_token is null or job_record.id is null
    or job_record.subject_id is distinct from set_record.id
    or set_record.ai_run_id is distinct from ai_record.id
    or job_record.status <> 'processing'::app.work_status
    or set_record.status <> 'processing'
    or ai_record.status <> 'processing'::app.work_status
    or job_record.claim_token is distinct from p_claim_token
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'not_found'::text;
    return;
  end if;
  attempt_error := nullif(private.role_brain_diff_attempt_error(
    set_record.id, ai_record.id
  ), '');
  if attempt_error is not null then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'stale' end,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'cancelled' end::app.work_status, attempt_error
    );
  end if;
  if exists (select 1 from app.role_brain_change_sets as current_set
    where current_set.id = set_record.id and current_set.status <> 'processing') then
    return query select 'failed'::text;
    return;
  end if;
  return query select * from
    private.fail_role_brain_diff_legacy_20260904170000(
      p_job_id, p_ai_run_id, p_change_set_id, p_error_code, p_retryable
    );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id;
end
$function$;

create function private.dead_letter_role_brain_diff(p_job_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  set_record app.role_brain_change_sets%rowtype;
  ai_record app.ai_runs%rowtype;
  brain_record app.role_brains%rowtype;
  attempt_error text;
begin
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-diff-v1'
    and job_row.subject_type = 'role_brain_change_set';
  select set_row.* into set_record from app.role_brain_change_sets as set_row
  where set_row.id = job_record.subject_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = set_record.role_brain_id;
  perform 1 from app.roles as role_row where role_row.id = brain_record.role_id
  for update;
  perform 1 from app.companies as company_row where company_row.id = (
    select role_row.company_id from app.roles as role_row
    where role_row.id = brain_record.role_id
  ) for update;
  perform 1 from app.role_brains as brain_row where brain_row.id = brain_record.id
  for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = brain_record.id;
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  select run_row.* into ai_record from app.ai_runs as run_row
  where run_row.id = set_record.ai_run_id for update;
  if job_record.id is not null and set_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  attempt_error := nullif(private.role_brain_diff_attempt_error(
    set_record.id, ai_record.id
  ), '');
  if job_record.status in ('pending', 'processing')
    and set_record.status in ('pending', 'processing')
    and ai_record.status in ('pending', 'processing')
    and attempt_error is not null then
    perform private.terminalize_role_brain_diff_attempt(
      job_record.id, ai_record.id, set_record.id,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'stale' end,
      case when attempt_error = 'configuration_unavailable'
        then 'failed' else 'cancelled' end::app.work_status, attempt_error
    );
    return query select 'replayed'::text;
    return;
  end if;
  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp() then
    return query select 'replayed'::text;
    return;
  end if;
  return query select * from
    private.dead_letter_role_brain_diff_legacy_20260902200000(p_job_id);
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id;
end
$function$;

revoke all privileges on function
  private.terminalize_role_brain_diff_attempt(
    uuid, uuid, uuid, text, app.work_status, text
  ),
  private.role_brain_diff_attempt_error(uuid, uuid),
  private.claim_role_brain_diff(uuid, uuid, integer),
  private.complete_role_brain_diff(
    uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_role_brain_diff(uuid, uuid, uuid, uuid, text, boolean),
  private.dead_letter_role_brain_diff(uuid)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.claim_role_brain_diff(uuid, uuid, integer),
  private.complete_role_brain_diff(
    uuid, uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_role_brain_diff(uuid, uuid, uuid, uuid, text, boolean),
  private.dead_letter_role_brain_diff(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904200000', '20260904200000', null);

reset search_path;
reset role;
commit;
