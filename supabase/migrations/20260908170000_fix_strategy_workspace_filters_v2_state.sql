begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The workspace loader predates Filters V2. Preserve its protected projection
-- and lifecycle behavior while treating both reviewed contract pairs as
-- exact-current Strategy content.
create or replace function private.load_role_strategy_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, workspace_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  current_version app.strategy_versions%rowtype;
  current_run app.ai_runs%rowtype;
  approval_record app.strategy_approvals%rowtype;
  generation_record app.job_runs%rowtype;
  generation_detail app.strategy_generation_jobs%rowtype;
  current_content jsonb;
  current_grounding jsonb;
  current_version_json jsonb;
  current_run_json jsonb;
  approval_json jsonb;
  generation_json jsonb;
  role_brain_json jsonb;
  company_brain_json jsonb;
  workspace_state text;
  unavailable_reason text;
  returned_outcome text;
  coverage_state text := 'unavailable';
  generation_eligible boolean := false;
  generation_matches_current boolean := false;
  prerequisites_ready boolean := false;
  upstream_current boolean := false;
  expected_base_snapshot_checksum text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = role_brain_record.current_version_id;
  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = company_brain_record.current_version_id;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;

  if strategy_record.id is not null then
    select version_row.* into current_version
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;
    if current_version.id is not null then
      expected_base_snapshot_checksum := case current_version.schema_version
        when 1 then private.strategy_legacy_snapshot_checksum(current_version.id)
        else current_version.content_checksum
      end;
    end if;
    select job_row.* into generation_record
    from app.job_runs as job_row
    join app.strategy_generation_jobs as detail_row
      on detail_row.job_run_id = job_row.id
    where detail_row.strategy_id = strategy_record.id
    order by job_row.created_at desc, job_row.attempt_number desc, job_row.id desc
    limit 1;
    if generation_record.id is not null then
      select detail_row.* into generation_detail
      from app.strategy_generation_jobs as detail_row
      where detail_row.job_run_id = generation_record.id;
      generation_matches_current :=
        (
          generation_detail.base_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and generation_detail.base_snapshot_checksum
            is not distinct from expected_base_snapshot_checksum
          and generation_detail.role_brain_version_id
            is not distinct from role_brain_record.current_version_id
          and generation_detail.company_brain_version_id
            is not distinct from company_brain_record.current_version_id
        ) or (
          generation_record.status = 'succeeded'
          and generation_detail.result_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and generation_detail.role_brain_version_id
            is not distinct from role_brain_record.current_version_id
          and generation_detail.company_brain_version_id
            is not distinct from company_brain_record.current_version_id
        );
    end if;
  end if;

  if company_version.id is not null
    and private.strategy_company_brain_version_is_ready(
      company_version.id
    ) then
    select case
      when supported_count = 5 then 'all_supported'
      when supported_count = 0 then 'all_unknown'
      else 'partial'
    end into coverage_state
    from (
      select pg_catalog.count(*) filter (
        where section.value ->> 'coverage' = 'supported'
      )::integer as supported_count
      from pg_catalog.jsonb_each(
        company_version.section_coverage_json
      ) section(name, value)
    ) counted;
  end if;
  role_brain_json := pg_catalog.jsonb_build_object(
    'id', role_brain_record.id,
    'currentVersionId', role_brain_record.current_version_id,
    'currentSchemaVersion', role_version.schema_version,
    'latestApprovedVersionId', role_brain_record.latest_approved_version_id
  );
  company_brain_json := pg_catalog.jsonb_build_object(
    'id', company_brain_record.id,
    'currentVersionId', company_brain_record.current_version_id,
    'currentSchemaVersion', company_version.schema_version,
    'coverageState', coverage_state
  );

  if current_version.id is not null then
    select run_row.* into current_run
    from app.ai_runs as run_row
    where run_row.id = current_version.ai_run_id;
    current_run_json := case
      when current_run.id is null
        or current_run.usage_measurement_status not in ('reported','unknown')
        or current_run.input_token_count is null
        or current_run.output_token_count is null
        or (
          current_run.usage_measurement_status = 'unknown'
          and (
            current_run.input_token_count <> 0
            or current_run.output_token_count <> 0
          )
        ) then null
      else
      pg_catalog.jsonb_build_object(
        'id', current_run.id,
        'promptVersionId', current_run.prompt_version_id,
        'provider', current_run.provider,
        'model', current_run.model,
        'inputTokenCount', current_run.input_token_count,
        'outputTokenCount', current_run.output_token_count,
        'usageMeasurementStatus', current_run.usage_measurement_status
      ) end;
    if current_version.schema_version = 2 then
      current_content := pg_catalog.jsonb_build_object(
        'filters', current_version.filters_json,
        'criteria', private.strategy_criteria_json_from_rows(current_version.id)
      );
      current_grounding := private.strategy_grounding_json_from_rows(
        current_version.id
      );
    end if;
    current_version_json := pg_catalog.jsonb_build_object(
      'id', current_version.id,
      'versionNumber', current_version.version_number,
      'parentVersionId', current_version.parent_version_id,
      'schemaVersion', current_version.schema_version,
      'creationChannel', case when current_version.schema_version = 2
        then current_version.creation_channel else null end,
      'initiatedByMemberId', current_version.initiated_by_member_id,
      'roleBrainVersionId', current_version.role_brain_version_id,
      'companyBrainVersionId', current_version.company_brain_version_id,
      'filtersSchemaVersion', case when current_version.schema_version = 2
        then current_version.filters_schema_version else null end,
      'criteriaSchemaVersion', case when current_version.schema_version = 2
        then current_version.criteria_schema_version else null end,
      'mappingContractId', case when current_version.schema_version = 2
        then current_version.mapping_contract_id else null end,
      'content', case when current_version.schema_version = 2
        then current_content else null end,
      'contentChecksum', case when current_version.schema_version = 2
        then current_version.content_checksum else null end,
      'snapshotChecksum', expected_base_snapshot_checksum,
      'grounding', case when current_version.schema_version = 2
        then current_grounding else null end,
      'groundingChecksum', case when current_version.schema_version = 2
        then current_version.grounding_checksum else null end,
      'filtersDisplayText', current_version.filters_display_text,
      'criteriaDisplayText', current_version.criteria_display_text,
      'reason', current_version.change_reason,
      'aiRun', current_run_json,
      'createdAt', current_version.created_at
    );
  end if;

  if strategy_record.latest_approved_version_id is not null then
    select approval_row.* into approval_record
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = strategy_record.latest_approved_version_id;
    if approval_record.id is not null then
      approval_json := pg_catalog.jsonb_build_object(
        'id', approval_record.id,
        'versionId', approval_record.strategy_version_id,
        'contentChecksum', approval_record.strategy_content_checksum,
        'approvedByMemberId', approval_record.approved_by_member_id,
        'approvedAt', approval_record.approved_at
      );
    end if;
  end if;
  if generation_record.id is not null and (
    generation_matches_current
    or generation_record.status in ('pending','processing')
  ) then
    generation_json := pg_catalog.jsonb_build_object(
      'jobId', generation_record.id,
      'outboxEventId', generation_record.workflow_outbox_event_id,
      'correlationId', generation_record.correlation_id,
      'attemptNumber', generation_record.attempt_number,
      'executionAttemptCount', generation_record.execution_attempt_count,
      'status', generation_record.status,
      'errorCode', generation_record.error_code,
      'createdAt', generation_record.created_at,
      'startedAt', generation_record.started_at,
      'heartbeatAt', generation_record.heartbeat_at,
      'leaseExpiresAt', generation_record.lease_expires_at,
      'completedAt', generation_record.completed_at,
      'triggerKind', generation_record.trigger_kind,
      'promptVersionId', generation_detail.prompt_version_id,
      'retryEligible', coalesce(
        generation_record.status in ('failed','dead_lettered')
        and generation_record.attempt_number < 3
        and company_record.status = 'active'
        and company_record.archived_at is null
        and role_record.status <> 'archived'
        and role_record.archived_at is null
        and strategy_record.id is not null
        and role_brain_record.id = generation_detail.role_brain_id
        and role_brain_record.current_version_id
          = generation_detail.role_brain_version_id
        and role_brain_record.latest_approved_version_id
          = generation_detail.role_brain_version_id
        and role_brain_record.lock_version
          = generation_detail.role_brain_lock_version
        and role_version.id = generation_detail.role_brain_version_id
        and role_version.schema_version = 1
        and role_version.content_checksum
          = generation_detail.role_brain_content_checksum
        and company_brain_record.id = generation_detail.company_brain_id
        and company_brain_record.current_version_id
          = generation_detail.company_brain_version_id
        and company_brain_record.lock_version
          = generation_detail.company_brain_lock_version
        and company_version.id = generation_detail.company_brain_version_id
        and company_version.content_checksum
          = generation_detail.company_brain_content_checksum
        and private.strategy_company_brain_version_is_ready(
          company_version.id
        )
        and strategy_record.current_version_id
          is not distinct from generation_detail.base_strategy_version_id
        and strategy_record.lock_version
          = generation_detail.base_strategy_lock_version
        and exists (
          select 1
          from app.ai_prompt_versions as retry_prompt
          where retry_prompt.capability = 'strategy_generation'
            and retry_prompt.activated_at is not null
            and retry_prompt.retired_at is null
        )
        and not exists (
          select 1
          from app.job_runs as active_retry_job
          where active_retry_job.job_type = 'generate-strategy-v1'
            and active_retry_job.subject_id = strategy_record.id
            and active_retry_job.status in ('pending','processing')
        )
        and not exists (
          select 1
          from app.strategy_generation_jobs as successor
          where successor.predecessor_job_run_id = generation_record.id
        ), false
      )
    );
  end if;

  prerequisites_ready := coalesce(
    role_brain_record.id is not null
      and role_version.id is not null and role_version.schema_version = 1
      and role_brain_record.current_version_id
        = role_brain_record.latest_approved_version_id
      and company_brain_record.id is not null and company_version.id is not null
      and private.strategy_company_brain_version_is_ready(
        company_version.id
      ),
    false
  );
  upstream_current := prerequisites_ready
    and current_version.id is not null
    and current_version.schema_version = 2
    and current_version.role_brain_version_id = role_brain_record.current_version_id
    and current_version.company_brain_version_id
      = company_brain_record.current_version_id
    and current_version.criteria_schema_version = 1
    and private.strategy_contract_pair_is_supported(
      current_version.filters_schema_version,
      current_version.mapping_contract_id
    );
  generation_eligible := company_record.status = 'active'
    and company_record.archived_at is null
    and role_record.status <> 'archived' and role_record.archived_at is null
    and strategy_record.id is not null and prerequisites_ready
    and not upstream_current
    and not exists (
      select 1 from app.job_runs as active_job
      where active_job.job_type = 'generate-strategy-v1'
        and active_job.subject_id = strategy_record.id
        and active_job.status in ('pending','processing')
    )
    and not exists (
      select 1 from (
        select exact_job.status
        from app.job_runs as exact_job
        join app.strategy_generation_jobs as exact_detail
          on exact_detail.job_run_id = exact_job.id
        where exact_detail.strategy_id = strategy_record.id
          and exact_detail.base_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and exact_detail.base_snapshot_checksum
            is not distinct from expected_base_snapshot_checksum
          and exact_detail.role_brain_version_id
            = role_brain_record.current_version_id
          and exact_detail.company_brain_version_id
            = company_brain_record.current_version_id
        order by exact_job.created_at desc, exact_job.id desc
        limit 1
      ) as latest_exact
      where latest_exact.status in ('failed','dead_lettered')
    )
    and exists (
      select 1 from app.ai_prompt_versions as active_prompt
      where active_prompt.capability = 'strategy_generation'
        and active_prompt.activated_at is not null
        and active_prompt.retired_at is null
    );

  unavailable_reason := case
    when company_record.status <> 'active' or company_record.archived_at is not null
      or role_record.status = 'archived' or role_record.archived_at is not null
      then 'role_or_company_inactive'
    when strategy_record.id is null then 'strategy_root_missing'
    when current_version.id is null and (
      role_brain_record.id is null
      or role_brain_record.current_version_id is null
      or role_brain_record.current_version_id
        is distinct from role_brain_record.latest_approved_version_id
    ) then 'role_brain_not_approved'
    when current_version.id is null and role_version.schema_version <> 1
      then 'brain_schema_unavailable'
    when current_version.id is null and (
      company_brain_record.id is null or company_version.id is null
      or not private.strategy_company_brain_version_is_ready(
        company_version.id
      )
    ) then 'company_brain_unavailable'
    when current_version.id is null and not exists (
        select 1 from app.ai_prompt_versions as active_prompt
        where active_prompt.capability = 'strategy_generation'
          and active_prompt.activated_at is not null
          and active_prompt.retired_at is null
      ) then 'prompt_unavailable'
    else null
  end;

  if unavailable_reason is not null then
    returned_outcome := 'unavailable';
    workspace_state := 'unavailable';
  elsif generation_record.status in ('pending','processing') then
    returned_outcome := 'ready';
    workspace_state := case
      when generation_record.status = 'pending'
        and generation_record.attempt_number = 1
        and generation_record.execution_attempt_count = 0
        and generation_record.error_code is null
        and generation_record.started_at is null
        and generation_record.heartbeat_at is null then 'queued'
      when generation_record.status = 'processing'
        and generation_record.attempt_number = 1
        and generation_record.execution_attempt_count = 1
        and generation_record.error_code is null
        and generation_record.started_at is not null
        and generation_record.heartbeat_at is not null
        and generation_record.lease_expires_at is not null then 'processing'
      else 'retrying'
    end;
  elsif current_version.id is null and (
    generation_record.id is null
    or generation_record.status = 'cancelled'
    or not generation_matches_current
  ) then
    returned_outcome := 'not_started';
    workspace_state := 'not_started';
  elsif current_version.id is null then
    returned_outcome := 'ready';
    workspace_state := 'failed';
  elsif not upstream_current
    or current_version.criteria_schema_version is distinct from 1
    or not private.strategy_contract_pair_is_supported(
      current_version.filters_schema_version,
      current_version.mapping_contract_id
    ) then
    returned_outcome := 'ready';
    workspace_state := 'stale';
  elsif strategy_record.latest_approved_version_id = current_version.id
    and approval_record.id is not null
    and approval_record.strategy_content_checksum
      = current_version.content_checksum then
    returned_outcome := 'ready';
    workspace_state := 'approved';
  else
    returned_outcome := 'ready';
    workspace_state := case current_version.creation_channel
      when 'brain_generation' then 'generated_unreviewed'
      else 'changed_unreviewed'
    end;
  end if;

  return query select returned_outcome,
    pg_catalog.jsonb_build_object(
      'company', pg_catalog.jsonb_build_object(
        'id', company_record.id, 'name', company_record.name,
        'status', company_record.status
      ),
      'role', pg_catalog.jsonb_build_object(
        'id', role_record.id, 'title', role_record.title,
        'status', role_record.status
      ),
      'strategy', case when strategy_record.id is null then null else
        pg_catalog.jsonb_build_object(
          'id', strategy_record.id, 'lockVersion', strategy_record.lock_version
        ) end,
      'roleBrain', role_brain_json,
      'companyBrain', company_brain_json,
      'currentVersion', current_version_json,
      'latestApproval', approval_json,
      'latestGeneration', generation_json,
      'state', workspace_state,
      'unavailableReason', unavailable_reason,
      'generationEligible', generation_eligible
    );
end
$function$;

comment on function private.load_role_strategy_workspace(uuid, uuid, uuid) is
  'Load the protected Strategy workspace with exact-current Filters V1 and V2 lifecycle state.';

revoke all privileges on function
  private.load_role_strategy_workspace(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_role_strategy_workspace(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260908170000', '20260908022000', null);

reset search_path;
reset role;
commit;
