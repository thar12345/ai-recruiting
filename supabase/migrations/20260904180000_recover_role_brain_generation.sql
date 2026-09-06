begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $preflight$
begin
  if pg_catalog.to_regprocedure(
    'private.request_role_brain_generation(uuid,uuid,uuid,uuid,uuid,uuid)'
  ) is null or pg_catalog.to_regprocedure(
    'private.claim_role_brain_generation(uuid)'
  ) is null or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'app.job_runs'::pg_catalog.regclass
      and attname = 'claim_token' and not attisdropped
  ) then
    raise exception using errcode = '23514',
      message = 'Role Brain generation recovery prerequisites are unavailable.';
  end if;
end
$preflight$;

alter function private.request_role_brain_generation(uuid, uuid, uuid, uuid, uuid, uuid)
  rename to request_role_brain_generation_legacy_20260902150000;
alter function private.claim_role_brain_generation(uuid)
  rename to claim_role_brain_generation_legacy_20260902150000;
alter function private.complete_role_brain_generation(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint)
  rename to complete_role_brain_generation_legacy_20260902150000;
alter function private.fail_role_brain_generation(uuid, uuid, text, boolean)
  rename to fail_role_brain_generation_legacy_20260904170000;
alter function private.load_role_brain_generation_state(uuid, uuid, uuid)
  rename to load_role_brain_generation_state_legacy_20260902150000;

revoke all privileges on function
  private.request_role_brain_generation_legacy_20260902150000(uuid, uuid, uuid, uuid, uuid, uuid),
  private.claim_role_brain_generation_legacy_20260902150000(uuid),
  private.complete_role_brain_generation_legacy_20260902150000(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint),
  private.fail_role_brain_generation_legacy_20260904170000(uuid, uuid, text, boolean),
  private.load_role_brain_generation_state_legacy_20260902150000(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;

update app.job_runs as job_row
set claim_token = pg_catalog.gen_random_uuid(),
  lease_expires_at = coalesce(
    job_row.heartbeat_at, job_row.started_at, job_row.created_at
  ) + interval '120 seconds',
  execution_attempt_count = greatest(
    job_row.execution_attempt_count, 1
  )
where job_row.job_type = 'generate-role-brain-v1'
  and job_row.subject_type = 'role_brain'
  and job_row.status = 'processing';

update app.ai_runs as run_row
set job_run_id = job_row.id, execution_attempt_number = 1
from app.job_runs as job_row
where job_row.job_type = 'generate-role-brain-v1'
  and job_row.subject_type = 'role_brain'
  and (job_row.input_json ->> 'aiRunId')::uuid = run_row.id
  and run_row.job_run_id is null;

create function private.request_role_brain_generation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_transcript_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text, job_id uuid, ai_run_id uuid, outbox_event_id uuid,
  role_id uuid, company_id uuid, transcript_id uuid, was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  brain_record app.role_brains%rowtype;
  active_job app.job_runs%rowtype;
  created_result record;
  recovery_error text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_transcript_id is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select * from
      private.request_role_brain_generation_legacy_20260902150000(
        p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
        p_idempotency_key, p_correlation_id
      );
    return;
  end if;

  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) or not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
    for share of role_row, company_row
  ) then
    return query select * from
      private.request_role_brain_generation_legacy_20260902150000(
        p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
        p_idempotency_key, p_correlation_id
      );
    return;
  end if;

  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for update;

  if exists (
    select 1 from app.idempotency_records as record_row
    where record_row.scope = 'role_brain_generation:' || p_role_id::text
      and record_row.idempotency_key = p_idempotency_key::text
      and record_row.status = 'completed'
  ) then
    return query select * from
      private.request_role_brain_generation_legacy_20260902150000(
        p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
        p_idempotency_key, p_correlation_id
      );
    return;
  end if;

  if brain_record.current_version_id is not null then
    return query select 'idempotency_conflict'::text, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if brain_record.id is null or not exists (
      select 1 from app.intake_transcripts as transcript_row
      where transcript_row.id = p_transcript_id
        and transcript_row.role_id = p_role_id
        and transcript_row.version_number = (
          select pg_catalog.max(other.version_number)
          from app.intake_transcripts as other
          where other.role_id = p_role_id
        )
      for share
    ) or not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'role_brain_generation'
        and prompt_row.activated_at is not null and prompt_row.retired_at is null
      for share
    ) then
    return query select * from
      private.request_role_brain_generation_legacy_20260902150000(
        p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
        p_idempotency_key, p_correlation_id
      );
    return;
  end if;

  select job_row.* into active_job
  from app.job_runs as job_row
  where job_row.job_type = 'generate-role-brain-v1'
    and job_row.subject_type = 'role_brain'
    and job_row.subject_id = brain_record.id
  order by job_row.attempt_number desc, job_row.created_at desc, job_row.id desc
  limit 1
  for update;

  if active_job.id is not null then
    if active_job.status = 'pending'
      and (active_job.input_json ->> 'transcriptId')::uuid
        is distinct from p_transcript_id then
      recovery_error := 'stale_superseded';
    elsif active_job.status = 'processing'
      and coalesce(
        active_job.lease_expires_at,
        coalesce(active_job.heartbeat_at, active_job.started_at,
          active_job.created_at) + interval '120 seconds'
      ) <= pg_catalog.transaction_timestamp() then
      recovery_error := 'claim_lease_expired';
    elsif active_job.status in ('cancelled', 'dead_lettered', 'failed')
      and active_job.error_code in ('stale_superseded', 'claim_lease_expired') then
      recovery_error := active_job.error_code;
    elsif active_job.status in ('pending', 'processing') then
      return query select 'idempotency_conflict'::text, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
      return;
    else
      active_job.id := null;
    end if;

    if active_job.id is not null and active_job.attempt_number >= 6 then
      recovery_error := 'automatic_retries_exhausted';
    end if;
    update app.ai_runs as run_row
    set status = case when recovery_error = 'automatic_retries_exhausted'
        then 'dead_lettered'::app.work_status else 'cancelled'::app.work_status end,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = recovery_error, error_detail = null
    where run_row.id = (active_job.input_json ->> 'aiRunId')::uuid
      and (run_row.status in ('pending', 'processing')
        or recovery_error = 'automatic_retries_exhausted');
    update app.job_runs as job_row
    set status = case when recovery_error = 'automatic_retries_exhausted'
        then 'dead_lettered'::app.work_status else 'cancelled'::app.work_status end,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      claim_token = null, lease_expires_at = null, error_code = recovery_error
    where job_row.id = active_job.id
      and (active_job.status in ('pending', 'processing')
        or recovery_error = 'automatic_retries_exhausted');
    if recovery_error = 'automatic_retries_exhausted' then
      return query select 'idempotency_conflict'::text, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
      return;
    end if;
  end if;

  select * into created_result from
    private.request_role_brain_generation_legacy_20260902150000(
      p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
      p_idempotency_key, p_correlation_id
    );
  if created_result.outcome = 'created' and active_job.id is not null then
    update app.job_runs as job_row
    set attempt_number = active_job.attempt_number + 1,
      input_json = job_row.input_json || pg_catalog.jsonb_build_object(
        'predecessorJobId', active_job.id
      )
    where job_row.id = created_result.job_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id,
      correlation_id, after_json, occurred_at
    ) values (
      'role_brain.generation_recovered', 'role_brain', brain_record.id,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      pg_catalog.jsonb_build_object(
        'predecessorJobId', active_job.id,
        'successorJobId', created_result.job_id,
        'recoveryReason', recovery_error
      ), pg_catalog.transaction_timestamp()
    );
  end if;
  return query select created_result.outcome, created_result.job_id,
    created_result.ai_run_id, created_result.outbox_event_id,
    created_result.role_id, created_result.company_id,
    created_result.transcript_id, created_result.was_replayed;
end
$function$;

create function private.claim_role_brain_generation(
  p_job_id uuid, p_claim_token uuid, p_lease_seconds integer
)
returns table (
  outcome text, job_id uuid, ai_run_id uuid, role_id uuid, company_id uuid,
  role_brain_id uuid, transcript_id uuid, prompt_version_id uuid, provider text,
  model text, prompt_template text, output_schema_json jsonb, schema_version integer,
  line_id uuid, line_number integer, speaker_label text, line_text text, claim_token uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  eligible boolean;
  terminal_error text := 'stale_superseded';
begin
  if p_job_id is null or p_claim_token is null
    or p_lease_seconds is distinct from 120 then
    raise exception using errcode = '22023',
      message = 'Role Brain generation claim input is invalid.';
  end if;
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-v1'
    and job_row.subject_type = 'role_brain';
  if target.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
    return;
  end if;
  perform 1 from app.roles as role_row where role_row.id = (select brain_row.role_id
    from app.role_brains as brain_row where brain_row.id = target.subject_id) for update;
  perform 1 from app.role_brains as brain_row where brain_row.id = target.subject_id for update;
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  if target.status = 'succeeded' then
    return query select 'already_completed'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
    return;
  end if;
  if target.status = 'processing' then
    if target.lease_expires_at > pg_catalog.transaction_timestamp() then
      return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
        null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
      return;
    end if;
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'claim_lease_expired', error_detail = null
    where run_row.id = (target.input_json ->> 'aiRunId')::uuid
      and run_row.status = 'processing';
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      claim_token = null, lease_expires_at = null,
      error_code = 'claim_lease_expired'
    where job_row.id = target.id;
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
    return;
  end if;
  if target.status <> 'pending' or target.execution_attempt_count >= 6 then
    if target.status = 'pending' then
      update app.ai_runs as run_row set status = 'dead_lettered',
        completed_at = pg_catalog.transaction_timestamp(),
        error_code = 'automatic_retries_exhausted', error_detail = null
      where run_row.id = (target.input_json ->> 'aiRunId')::uuid
        and run_row.status = 'pending';
      update app.job_runs as job_row set status = 'dead_lettered',
        completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(),
        error_code = 'automatic_retries_exhausted'
      where job_row.id = target.id;
    end if;
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
    return;
  end if;

  select run_row.* into run_record from app.ai_runs as run_row
  where run_row.id = (target.input_json ->> 'aiRunId')::uuid
  for update;
  select exists (
    select 1 from app.role_brains as brain_row
    join app.roles as role_row on role_row.id = brain_row.role_id
    join app.companies as company_row on company_row.id = role_row.company_id
    join app.intake_transcripts as transcript_row
      on transcript_row.id = (target.input_json ->> 'transcriptId')::uuid
      and transcript_row.role_id = role_row.id
    join app.ai_prompt_versions as prompt_row on prompt_row.id = run_record.prompt_version_id
    where brain_row.id = target.subject_id and brain_row.current_version_id is null
      and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and transcript_row.version_number = (
        select pg_catalog.max(other.version_number)
        from app.intake_transcripts as other where other.role_id = role_row.id
      ) and prompt_row.capability = 'role_brain_generation'
      and prompt_row.activated_at is not null and prompt_row.retired_at is null
    for update of brain_row, role_row, company_row, transcript_row, prompt_row
  ) into eligible;
  if run_record.id is null or run_record.status <> 'pending' or not eligible then
    if not exists (
      select 1 from app.ai_prompt_versions as prompt_row
      where prompt_row.id = run_record.prompt_version_id
        and prompt_row.activated_at is not null and prompt_row.retired_at is null
    ) then terminal_error := 'configuration_unavailable'; end if;
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = terminal_error, error_detail = null
    where run_row.id = (target.input_json ->> 'aiRunId')::uuid
      and run_row.status = 'pending';
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = terminal_error
    where job_row.id = target.id;
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::uuid, null::integer, null::text, null::text, null::uuid;
    return;
  end if;
  update app.ai_runs as run_row set job_run_id = target.id,
    execution_attempt_number = coalesce(run_row.execution_attempt_number, 1)
  where run_row.id = run_record.id;
  update app.job_runs as job_row set claim_token = p_claim_token,
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '120 seconds',
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = target.id;
  return query select legacy.*, p_claim_token
  from private.claim_role_brain_generation_legacy_20260902150000(p_job_id)
    as legacy;
end
$function$;

create function private.complete_role_brain_generation(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_transcript_id uuid,
  p_output_json jsonb, p_draft jsonb, p_input_token_count integer,
  p_output_token_count integer, p_cost_minor bigint
)
returns table (outcome text, version_id uuid, version_number integer, item_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
begin
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-v1';
  if target.id is not null then
    perform 1 from app.roles as role_row where role_row.id = (select brain_row.role_id
      from app.role_brains as brain_row where brain_row.id = target.subject_id) for update;
    perform 1 from app.role_brains as brain_row where brain_row.id = target.subject_id for update;
    select job_row.* into target from app.job_runs as job_row
    where job_row.id = p_job_id for update;
  end if;
  if target.status = 'succeeded' then
    return query select * from
      private.complete_role_brain_generation_legacy_20260902150000(
        p_job_id, p_ai_run_id, p_transcript_id, p_output_json, p_draft,
        p_input_token_count, p_output_token_count, p_cost_minor
      );
    return;
  end if;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp()
    or (target.input_json ->> 'aiRunId')::uuid is distinct from p_ai_run_id
    or not exists (
      select 1 from app.ai_runs as run_row
      join app.role_brains as brain_row on brain_row.id = target.subject_id
      join app.roles as role_row on role_row.id = brain_row.role_id
      join app.companies as company_row on company_row.id = role_row.company_id
      where run_row.id = p_ai_run_id and run_row.status = 'processing'
        and brain_row.current_version_id is null and role_row.archived_at is null
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null and p_transcript_id = (
          select transcript_row.id from app.intake_transcripts as transcript_row
          where transcript_row.role_id = role_row.id
          order by transcript_row.version_number desc limit 1
        )
      for update of brain_row, role_row, company_row
    ) then
    return query select 'stale'::text, null::uuid, null::integer, null::integer;
    return;
  end if;
  return query select * from
    private.complete_role_brain_generation_legacy_20260902150000(
      p_job_id, p_ai_run_id, p_transcript_id, p_output_json, p_draft,
      p_input_token_count, p_output_token_count, p_cost_minor
    );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id and job_row.status = 'succeeded';
end
$function$;

create function private.fail_role_brain_generation(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid,
  p_error_code text, p_retryable boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
begin
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-v1'
  for update;
  if target.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select * from
      private.fail_role_brain_generation_legacy_20260904170000(
        p_job_id, p_ai_run_id, p_error_code, p_retryable
      );
    return;
  end if;
  if target.id is null or target.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp()
    or (target.input_json ->> 'aiRunId')::uuid is distinct from p_ai_run_id then
    return query select 'not_found'::text;
    return;
  end if;
  return query select * from
    private.fail_role_brain_generation_legacy_20260904170000(
      p_job_id, p_ai_run_id, p_error_code, p_retryable
    );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id;
end
$function$;

create or replace function private.dead_letter_role_brain_generation(p_job_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
begin
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-role-brain-v1'
    and job_row.subject_type = 'role_brain'
  for update;
  if target.id is null then return query select 'not_found'::text; return; end if;
  if target.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or (target.status = 'processing'
      and target.lease_expires_at > pg_catalog.transaction_timestamp()) then
    return query select 'replayed'::text; return;
  end if;
  update app.ai_runs as run_row set status = 'dead_lettered',
    completed_at = pg_catalog.transaction_timestamp(),
    error_code = coalesce(run_row.error_code, 'automatic_retries_exhausted'),
    error_detail = null
  where run_row.id = (target.input_json ->> 'aiRunId')::uuid
    and run_row.status in ('pending', 'processing');
  update app.job_runs as job_row set status = 'dead_lettered',
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    claim_token = null, lease_expires_at = null,
    error_code = coalesce(job_row.error_code, 'automatic_retries_exhausted')
  where job_row.id = target.id;
  return query select 'dead_lettered'::text;
end
$function$;

create function private.load_role_brain_generation_state(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns table (
  outcome text, role_id uuid, company_id uuid, role_brain_id uuid,
  lock_version bigint, current_version_id uuid, latest_approved_version_id uuid,
  current_version_number integer, current_version_source text,
  current_version_created_at timestamptz, section_coverage_json jsonb,
  generation_job_id uuid, generation_status text, generation_error_code text,
  generation_transcript_id uuid, generation_created_at timestamptz,
  item_id uuid, item_stable_key text, item_section text, item_display_text text,
  item_ordinal integer, item_origin_kind text, item_parent_id uuid,
  item_created_by_member_id uuid, item_exemption_reason text,
  evidence_line_id uuid, evidence_line_number integer,
  evidence_speaker_label text, evidence_text text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select state.outcome, state.role_id, state.company_id, state.role_brain_id,
    state.lock_version, state.current_version_id,
    state.latest_approved_version_id, state.current_version_number,
    state.current_version_source, state.current_version_created_at,
    state.section_coverage_json, job_row.id,
    case
      when job_row.status = 'pending'
        and (job_row.input_json ->> 'transcriptId')::uuid is distinct from (
          select transcript_row.id from app.intake_transcripts as transcript_row
          where transcript_row.role_id = p_role_id
          order by transcript_row.version_number desc limit 1
        ) then 'cancelled'
      when job_row.status = 'processing'
        and job_row.lease_expires_at <= pg_catalog.transaction_timestamp()
        then 'cancelled'
      else job_row.status::text
    end,
    case
      when job_row.status = 'pending'
        and (job_row.input_json ->> 'transcriptId')::uuid is distinct from (
          select transcript_row.id from app.intake_transcripts as transcript_row
          where transcript_row.role_id = p_role_id
          order by transcript_row.version_number desc limit 1
        ) then 'stale_superseded'
      when job_row.status = 'processing'
        and job_row.lease_expires_at <= pg_catalog.transaction_timestamp()
        then 'claim_lease_expired'
      else job_row.error_code
    end,
    (job_row.input_json ->> 'transcriptId')::uuid, job_row.created_at, state.item_id,
    state.item_stable_key, state.item_section, state.item_display_text,
    state.item_ordinal, state.item_origin_kind, state.item_parent_id,
    state.item_created_by_member_id, state.item_exemption_reason,
    state.evidence_line_id, state.evidence_line_number,
    state.evidence_speaker_label, state.evidence_text
  from private.load_role_brain_generation_state_legacy_20260902150000(
    p_actor_member_id, p_actor_auth_user_id, p_role_id
  ) as state
  left join lateral (
    select candidate.* from app.job_runs as candidate
    where candidate.job_type = 'generate-role-brain-v1'
      and candidate.subject_type = 'role_brain'
      and candidate.subject_id = state.role_brain_id
    order by candidate.attempt_number desc, candidate.created_at desc,
      candidate.id desc limit 1
  ) as job_row on true
$function$;

revoke all privileges on function
  private.request_role_brain_generation(uuid, uuid, uuid, uuid, uuid, uuid),
  private.claim_role_brain_generation(uuid, uuid, integer),
  private.complete_role_brain_generation(uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint),
  private.fail_role_brain_generation(uuid, uuid, uuid, text, boolean),
  private.dead_letter_role_brain_generation(uuid),
  private.load_role_brain_generation_state(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_role_brain_generation(uuid, uuid, uuid, uuid, uuid, uuid),
  private.load_role_brain_generation_state(uuid, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_role_brain_generation(uuid, uuid, integer),
  private.complete_role_brain_generation(uuid, uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint),
  private.fail_role_brain_generation(uuid, uuid, uuid, text, boolean),
  private.dead_letter_role_brain_generation(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904180000', '20260904180000', null);

reset search_path;
reset role;
commit;
