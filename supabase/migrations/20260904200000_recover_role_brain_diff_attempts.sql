begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $preflight$
begin
  if pg_catalog.to_regprocedure(
    'private.request_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
  ) is null or not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
      and attname = 'predecessor_change_set_id' and not attisdropped
  ) then
    raise exception using errcode = '23514',
      message = 'Role Brain diff retry prerequisites are unavailable.';
  end if;
end
$preflight$;

alter function private.request_role_brain_diff(
  uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid
) rename to request_role_brain_diff_legacy_20260902200000;

revoke all privileges on function
  private.request_role_brain_diff_legacy_20260902200000(
    uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid
  )
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;

create function private.request_role_brain_diff(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_transcript_id uuid, p_expected_current_version_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text, change_set_id uuid, job_id uuid, ai_run_id uuid,
  outbox_event_id uuid, role_id uuid, company_id uuid, transcript_id uuid,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  with legacy_result as materialized (
    select * from private.request_role_brain_diff_legacy_20260902200000(
      p_actor_member_id, p_actor_auth_user_id, p_role_id, p_transcript_id,
      p_expected_current_version_id, p_expected_lock_version,
      p_idempotency_key, p_correlation_id
    )
  ), latest_attempt as (
    select set_row.id as change_set_id, job_row.id as job_id,
      set_row.ai_run_id, event_row.id as outbox_event_id
    from app.role_brains as brain_row
    join app.role_brain_change_sets as set_row
      on set_row.role_brain_id = brain_row.id
      and set_row.transcript_id = p_transcript_id
      and set_row.base_version_id = p_expected_current_version_id
    join app.job_runs as job_row
      on job_row.subject_type = 'role_brain_change_set'
      and job_row.subject_id = set_row.id
      and job_row.job_type = 'generate-role-brain-diff-v1'
    join app.outbox_events as event_row
      on event_row.aggregate_id = set_row.id
      and event_row.event_type = 'provena/role-brain.diff.requested.v1'
    where brain_row.role_id = p_role_id
    order by set_row.attempt_number desc limit 1
  )
  select legacy_result.outcome,
    case when legacy_result.outcome = 'replayed'
      then latest_attempt.change_set_id else legacy_result.change_set_id end,
    case when legacy_result.outcome = 'replayed'
      then latest_attempt.job_id else legacy_result.job_id end,
    case when legacy_result.outcome = 'replayed'
      then latest_attempt.ai_run_id else legacy_result.ai_run_id end,
    case when legacy_result.outcome = 'replayed'
      then latest_attempt.outbox_event_id else legacy_result.outbox_event_id end,
    legacy_result.role_id, legacy_result.company_id,
    legacy_result.transcript_id, legacy_result.was_replayed
  from legacy_result left join latest_attempt
    on legacy_result.outcome = 'replayed'
$function$;

create function private.retry_role_brain_diff(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_predecessor_change_set_id uuid, p_expected_current_version_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text, change_set_id uuid, job_id uuid, ai_run_id uuid,
  outbox_event_id uuid, role_id uuid, company_id uuid, transcript_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  predecessor app.role_brain_change_sets%rowtype;
  brain_record app.role_brains%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  base_record app.role_brain_versions%rowtype;
  transcript_record app.intake_transcripts%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  predecessor_job app.job_runs%rowtype;
  predecessor_ai app.ai_runs%rowtype;
  predecessor_outbox app.outbox_events%rowtype;
  successor app.role_brain_change_sets%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  created_set_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_ai_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  request_hash text;
begin
  select member_row.* into actor_record from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  if p_role_id is null or p_predecessor_change_set_id is null
    or p_expected_current_version_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select set_row.* into predecessor from app.role_brain_change_sets as set_row
  where set_row.id = p_predecessor_change_set_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = predecessor.role_brain_id;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = brain_record.role_id and role_row.id = p_role_id for update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = role_record.company_id for update;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.id = predecessor.role_brain_id for update;
  select job_row.* into predecessor_job from app.job_runs as job_row
  where job_row.subject_type = 'role_brain_change_set'
    and job_row.subject_id = predecessor.id
    and job_row.job_type = 'generate-role-brain-diff-v1' for update;
  select run_row.* into predecessor_ai from app.ai_runs as run_row
  where run_row.id = predecessor.ai_run_id for update;

  if role_record.archived_at is not null
    or company_record.status <> 'active'::app.company_status
    or company_record.archived_at is not null
    or brain_record.current_version_id is distinct from p_expected_current_version_id
    or brain_record.lock_version is distinct from p_expected_lock_version
    or predecessor.base_version_id is distinct from brain_record.current_version_id
    or predecessor_job.id is null or predecessor_ai.id is null then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select set_row.* into successor from app.role_brain_change_sets as set_row
  where set_row.predecessor_change_set_id = predecessor.id;
  if successor.id is not null then
    return query select 'replayed'::text, successor.id, job_row.id,
      successor.ai_run_id, event_row.id, role_record.id, company_record.id,
      successor.transcript_id, true
    from app.job_runs as job_row join app.outbox_events as event_row
      on event_row.aggregate_id = successor.id
      and event_row.event_type = 'provena/role-brain.diff.requested.v1'
    where job_row.subject_type = 'role_brain_change_set'
      and job_row.subject_id = successor.id
      and job_row.job_type = 'generate-role-brain-diff-v1';
    return;
  end if;
  if not (
    predecessor.status = 'failed'
      and predecessor_job.status = 'failed'::app.work_status
      and predecessor_ai.status = 'failed'::app.work_status
    or predecessor.status = 'dead_lettered'
      and predecessor_job.status = 'dead_lettered'::app.work_status
      and predecessor_ai.status = 'dead_lettered'::app.work_status
  ) then
    return query select 'not_retryable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  if predecessor.attempt_number >= 6 then
    return query select 'retry_exhausted'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select version_row.* into base_record from app.role_brain_versions as version_row
  where version_row.id = brain_record.current_version_id
    and version_row.role_brain_id = brain_record.id;
  select transcript_row.* into transcript_record
  from app.intake_transcripts as transcript_row
  where transcript_row.id = predecessor.transcript_id
    and transcript_row.role_id = role_record.id
    and transcript_row.version_number = (
      select pg_catalog.max(other.version_number)
      from app.intake_transcripts as other where other.role_id = role_record.id
    ) for share;
  if transcript_record.id is null then
    return query select 'transcript_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  select prompt_row.* into prompt_record from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'role_brain_weekly_diff'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null
  for share;
  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  select event_row.* into predecessor_outbox from app.outbox_events as event_row
  where event_row.aggregate_id = predecessor.id
    and event_row.event_type = 'provena/role-brain.diff.requested.v1';
  if predecessor_outbox.id is null then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'action', 'manual_retry', 'predecessorChangeSetId', predecessor.id,
      'baseVersionId', base_record.id, 'expectedLockVersion', brain_record.lock_version,
      'transcriptId', transcript_record.id, 'promptVersionId', prompt_record.id
    )::text, 'UTF8'), 'sha256'), 'hex');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'role_brain_diff_retry:' || brain_record.id::text,
    p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing;
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'role_brain_diff_retry:' || brain_record.id::text
    and record_row.idempotency_key = p_idempotency_key::text for update;
  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  if idempotency_record.status = 'completed' then
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'changeSetId')::uuid,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'aiRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      role_record.id, company_record.id, transcript_record.id, true;
    return;
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json
  ) values (
    created_ai_id, 'role_brain_weekly_diff', prompt_record.id,
    prompt_record.provider, prompt_record.model_default, 'pending',
    'role-brain.diff.attempt:' || created_set_id::text,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'roleBrainId', brain_record.id,
      'changeSetId', created_set_id, 'baseVersionId', base_record.id,
      'transcriptId', transcript_record.id, 'promptVersionId', prompt_record.id,
      'schemaVersion', 1, 'attemptNumber', predecessor.attempt_number + 1,
      'predecessorChangeSetId', predecessor.id
    )
  );
  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  ) values
    (created_ai_id, 0, 'role_brain_version', base_record.id,
      base_record.content_checksum, 'role_brain_version'),
    (created_ai_id, 1, 'intake_transcript', transcript_record.id,
      transcript_record.content_checksum, 'weekly_sync_transcript');
  insert into app.role_brain_change_sets (
    id, role_brain_id, transcript_id, base_version_id, ai_run_id,
    created_by_member_id, correlation_id, attempt_number,
    predecessor_change_set_id
  ) values (
    created_set_id, brain_record.id, transcript_record.id, base_record.id,
    created_ai_id, actor_record.id, p_correlation_id,
    predecessor.attempt_number + 1, predecessor.id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    created_job_id, 'generate-role-brain-diff-v1', 'bulk',
    'role_brain_change_set', created_set_id, 'pending',
    1,
    'role-brain.diff.attempt:' || created_set_id::text,
    pg_catalog.jsonb_build_object(
      'aiRunId', created_ai_id, 'roleId', role_record.id,
      'companyId', company_record.id, 'roleBrainId', brain_record.id,
      'changeSetId', created_set_id, 'baseVersionId', base_record.id,
      'transcriptId', transcript_record.id, 'promptVersionId', prompt_record.id,
      'predecessorChangeSetId', predecessor.id
    ), p_correlation_id
  );
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'role_brain_change_set', created_set_id,
    'provena/role-brain.diff.requested.v1', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', predecessor_outbox.id, 'outboxEventId', created_outbox_id,
      'companyId', company_record.id, 'roleId', role_record.id,
      'candidacyId', null, 'recordId', created_job_id
    ), 1, 'role-brain.diff.requested.v1:' || created_job_id::text,
    p_correlation_id, predecessor_outbox.id
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role_brain.diff_retried', 'role_brain_change_set', created_set_id,
    'member', actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object('predecessorChangeSetId', predecessor.id),
    pg_catalog.jsonb_build_object(
      'roleBrainId', brain_record.id, 'baseVersionId', base_record.id,
      'transcriptId', transcript_record.id, 'jobId', created_job_id,
      'aiRunId', created_ai_id, 'outboxEventId', created_outbox_id,
      'attemptNumber', predecessor.attempt_number + 1
    ), pg_catalog.transaction_timestamp()
  );
  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'role_brain_change_set',
    resource_id = created_set_id, response_json = pg_catalog.jsonb_build_object(
      'changeSetId', created_set_id, 'jobId', created_job_id,
      'aiRunId', created_ai_id, 'outboxEventId', created_outbox_id
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;
  return query select 'created'::text, created_set_id, created_job_id,
    created_ai_id, created_outbox_id, role_record.id, company_record.id,
    transcript_record.id, false;
end
$function$;

create function private.load_role_brain_diff_recovery_state(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns table (
  outcome text, action_state text, latest_transcript_id uuid,
  retry_change_set_id uuid, retry_attempt_number integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  brain_record app.role_brains%rowtype;
  current_version app.role_brain_versions%rowtype;
  current_transcript app.intake_transcripts%rowtype;
  latest_transcript app.intake_transcripts%rowtype;
  exact_attempt app.role_brain_change_sets%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::uuid,
      null::uuid, null::integer;
    return;
  end if;
  if not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::text, null::uuid,
      null::uuid, null::integer;
    return;
  end if;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select version_row.* into current_version from app.role_brain_versions as version_row
  where version_row.id = brain_record.current_version_id;
  select transcript_row.* into current_transcript
  from app.intake_transcripts as transcript_row
  where transcript_row.id = current_version.transcript_id;
  select transcript_row.* into latest_transcript
  from app.intake_transcripts as transcript_row where transcript_row.role_id = p_role_id
  order by transcript_row.version_number desc limit 1;
  if current_version.id is null or latest_transcript.id is null
    or current_transcript.version_number >= latest_transcript.version_number then
    return query select 'loaded'::text, 'none'::text, latest_transcript.id,
      null::uuid, null::integer;
    return;
  end if;
  select set_row.* into exact_attempt from app.role_brain_change_sets as set_row
  where set_row.role_brain_id = brain_record.id
    and set_row.transcript_id = latest_transcript.id
    and set_row.base_version_id = current_version.id
  order by set_row.attempt_number desc limit 1;
  if exact_attempt.id is not null then
    return query select 'loaded'::text,
      case
        when exact_attempt.status in ('failed', 'dead_lettered')
          and exact_attempt.attempt_number < 6 then 'retry_exact'
        when exact_attempt.status in ('failed', 'dead_lettered')
          and exact_attempt.attempt_number = 6 then 'retry_exhausted'
        else 'none'
      end,
      latest_transcript.id,
      case when exact_attempt.status in ('failed', 'dead_lettered')
        then exact_attempt.id else null end,
      case when exact_attempt.status in ('failed', 'dead_lettered')
        then exact_attempt.attempt_number else null end;
    return;
  end if;
  return query select 'loaded'::text,
    case when exists (
      select 1 from app.role_brain_change_sets as set_row
      where set_row.role_brain_id = brain_record.id
        and set_row.transcript_id = latest_transcript.id
        and set_row.base_version_id <> current_version.id
    ) then 'fresh_obsolete_base' else 'fresh_newer_transcript' end,
    latest_transcript.id, null::uuid, null::integer;
end
$function$;

revoke all privileges on function
  private.request_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid),
  private.retry_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid),
  private.load_role_brain_diff_recovery_state(uuid,uuid,uuid)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid),
  private.retry_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid),
  private.load_role_brain_diff_recovery_state(uuid,uuid,uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904200000', '20260904190000', null);

reset search_path;
reset role;
commit;
