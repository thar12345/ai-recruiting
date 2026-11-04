begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.prepare_company_brain_regeneration(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_current_version_id uuid default null,
  p_expected_lock_version bigint default null,
  p_idempotency_key uuid default null,
  p_correlation_id uuid default null,
  p_confirm_replace_all_sections boolean default false
)
returns table (
  outcome text, company_brain_id uuid, current_version_id uuid,
  lock_version bigint, job_id uuid, outbox_event_id uuid, replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  brain_record app.company_brains%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  request_hash text;
  refusal text;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  select member_row.* into actor_record from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active';
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;
  if p_company_id is null or p_confirm_replace_all_sections is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;
  if not exists (select 1 from app.companies company_row
      where company_row.id = p_company_id and company_row.status = 'active'
        and company_row.archived_at is null) then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;

  if p_confirm_replace_all_sections then
    perform 1 from app.members member_row where member_row.id = actor_record.id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active' for share;
    if not found then
      return query select 'actor_forbidden'::text, null::uuid, null::uuid,
        null::bigint, null::uuid, null::uuid, false;
      return;
    end if;
    perform 1 from app.companies company_row where company_row.id = p_company_id
      and company_row.status = 'active' and company_row.archived_at is null for share;
    if not found then
      return query select 'not_found'::text, null::uuid, null::uuid,
        null::bigint, null::uuid, null::uuid, false;
      return;
    end if;
    select brain_row.* into brain_record from app.company_brains brain_row
    where brain_row.company_id = p_company_id for update;
  else
    select brain_row.* into brain_record from app.company_brains brain_row
    where brain_row.company_id = p_company_id;
  end if;
  if brain_record.id is null or brain_record.current_version_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;

  if not p_confirm_replace_all_sections then
    select job_row.id, job_row.workflow_outbox_event_id
      into created_job_id, created_outbox_id
    from app.job_runs job_row
    where job_row.job_type = 'generate-company-brain-v1'
      and job_row.subject_type = 'company_brain'
      and job_row.subject_id = brain_record.id
      and job_row.status in ('pending', 'processing')
    order by job_row.created_at desc, job_row.id desc limit 1;
    return query select 'inspected'::text, brain_record.id,
      brain_record.current_version_id, brain_record.lock_version,
      created_job_id, created_outbox_id, false;
    return;
  end if;
  if p_expected_current_version_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'actorMemberId', p_actor_member_id, 'actorAuthUserId', p_actor_auth_user_id,
      'companyId', p_company_id, 'expectedCurrentVersionId', p_expected_current_version_id,
      'expectedLockVersion', p_expected_lock_version, 'researchMode', 'full_regeneration'
    )::text, 'UTF8'), 'sha256'), 'hex');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'company_brain.regeneration.request', p_idempotency_key::text,
    request_hash, 'processing', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '7 days'
  ) on conflict (scope, idempotency_key) do nothing returning id into inserted_idempotency_id;
  select record_row.* into idempotency_record from app.idempotency_records record_row
  where record_row.scope = 'company_brain.regeneration.request'
    and record_row.idempotency_key = p_idempotency_key::text for update;
  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;
  if idempotency_record.status = 'completed' then
    return query select 'replayed'::text, brain_record.id,
      p_expected_current_version_id, p_expected_lock_version,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
    return;
  elsif idempotency_record.status = 'failed' then
    return query select idempotency_record.response_json ->> 'outcome',
      null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, false;
    return;
  end if;
  if inserted_idempotency_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::bigint, null::uuid, null::uuid, false;
    return;
  end if;

  if brain_record.current_version_id is distinct from p_expected_current_version_id
    or brain_record.lock_version is distinct from p_expected_lock_version then
    refusal := 'conflict';
  elsif exists (select 1 from app.job_runs job_row
      where job_row.job_type = 'generate-company-brain-v1'
        and job_row.subject_type = 'company_brain' and job_row.subject_id = brain_record.id
        and job_row.status in ('pending', 'processing')) then
    refusal := 'active_job_exists';
  elsif not exists (select 1 from app.ai_prompt_versions prompt_row
      where prompt_row.capability = 'company_brain_generation'
        and prompt_row.activated_at is not null and prompt_row.retired_at is null
        and prompt_row.output_schema_json -> 'properties' ? 'customers_and_business_model'
        and prompt_row.reasoning_effort = 'high') then
    refusal := 'configuration_unavailable';
  end if;
  if refusal is not null then
    update app.idempotency_records set status = 'failed',
      response_json = pg_catalog.jsonb_build_object('outcome', refusal),
      completed_at = pg_catalog.transaction_timestamp()
    where id = idempotency_record.id;
    return query select refusal, null::uuid, null::uuid, null::bigint,
      null::uuid, null::uuid, false;
    return;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id, 'company_brain', brain_record.id,
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', created_outbox_id,
      'companyId', p_company_id, 'roleId', null, 'candidacyId', null,
      'recordId', created_job_id
    ), 1, 'company-brain.generate.requested.v1:' || created_job_id::text,
    p_correlation_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, base_company_brain_version_id, base_company_brain_lock_version,
    refresh_bucket, workflow_outbox_event_id
  ) values (
    created_job_id, 'generate-company-brain-v1', 'interactive', 'company_brain',
    brain_record.id, 'pending', 1, 'company-brain.regeneration:' || p_idempotency_key::text,
    pg_catalog.jsonb_build_object('companyId', p_company_id,
      'companyBrainId', brain_record.id, 'researchMode', 'full_regeneration'),
    p_correlation_id, 'manual_refresh', brain_record.current_version_id,
    brain_record.lock_version,
    pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
    created_outbox_id
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'company_brain.regeneration_requested', 'company_brain', brain_record.id,
    'member', actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object('versionId', brain_record.current_version_id,
      'lockVersion', brain_record.lock_version),
    pg_catalog.jsonb_build_object('jobId', created_job_id,
      'outboxEventId', created_outbox_id, 'researchMode', 'full_regeneration'),
    pg_catalog.transaction_timestamp()
  );
  update app.idempotency_records set status = 'completed',
    resource_type = 'job_run', resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object('outcome', 'created',
      'jobId', created_job_id, 'outboxEventId', created_outbox_id),
    completed_at = pg_catalog.transaction_timestamp()
  where id = idempotency_record.id;
  return query select 'created'::text, brain_record.id,
    brain_record.current_version_id, brain_record.lock_version,
    created_job_id, created_outbox_id, false;
end
$function$;

comment on function private.prepare_company_brain_regeneration(uuid, uuid, uuid, uuid, bigint, uuid, uuid, boolean)
is 'Operator-only inspection and explicit full research replacement. Retains the current version until fenced publication; does not inherit human edits.';
revoke all privileges on function private.prepare_company_brain_regeneration(uuid, uuid, uuid, uuid, bigint, uuid, uuid, boolean)
from public, anon, authenticated, service_role, authenticator,
  provena_web, provena_worker, provena_backup;
grant execute on function private.prepare_company_brain_regeneration(uuid, uuid, uuid, uuid, bigint, uuid, uuid, boolean)
to provena_release_operator;


create or replace function private.claim_company_brain_generation(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_claim_token uuid,
  p_lease_seconds integer,
  p_inngest_run_id text
)
returns table (
  outcome text, job_id uuid, company_id uuid, company_brain_id uuid,
  ai_run_id uuid, execution_attempt_number integer, company_name text,
  company_domain text, prompt_version_id uuid, prompt_template text,
  provider text, model text, output_schema_version integer,
  output_schema_json jsonb, schema_hash text, trigger_kind text,
  requested_sections text[], base_version_id uuid, base_lock_version bigint,
  lease_expires_at timestamptz, existing_version_id uuid,
  terminal_status app.work_status, terminal_error_code text, reasoning_effort text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  brain_record app.company_brains%rowtype;
  version_record app.company_brain_versions%rowtype;
  eligible text[];
begin
  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-company-brain-v1'
    and job_row.subject_type = 'company_brain'
  for update;

  if target.id is not null
    and target.trigger_kind in (
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
    ) and target.status = 'succeeded' then
    return query select 'replayed'::text, target.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::text,
      null::text, null::uuid, null::text, null::text, null::text,
      null::integer, null::jsonb, null::text, null::text, null::text[],
      null::uuid, null::bigint, null::timestamptz,
      (target.output_summary_json ->> 'versionId')::uuid,
      target.status, target.error_code, null::text;
    return;
  end if;

  if target.id is not null
    and target.trigger_kind in (
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
    )
    and target.workflow_outbox_event_id is not distinct from p_outbox_event_id
    and target.inngest_run_id is not distinct from p_inngest_run_id
    and (target.status = 'pending' or (
      target.status = 'processing'
      and target.lease_expires_at <= pg_catalog.transaction_timestamp()
    )) then
    select brain_row.* into brain_record
    from app.company_brains as brain_row
    where brain_row.id = target.subject_id
    for update;
    if brain_record.current_version_id is distinct from
        target.base_company_brain_version_id
      or brain_record.lock_version is distinct from
        target.base_company_brain_lock_version then
      update app.ai_runs set status = 'cancelled',
        completed_at = pg_catalog.transaction_timestamp(),
        error_code = 'stale_superseded', error_detail = null
      where job_run_id = target.id and status = 'processing';
      update app.job_runs set status = 'cancelled',
        completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
        lease_expires_at = null, error_code = 'stale_superseded'
      where id = target.id;
      return query select 'stale_superseded'::text, target.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::text,
        null::text, null::uuid, null::text, null::text, null::text,
        null::integer, null::jsonb, null::text, null::text, null::text[],
        null::uuid, null::bigint, null::timestamptz, null::uuid,
        'cancelled'::app.work_status, 'stale_superseded'::text, null::text;
      return;
    end if;
    select version_row.* into version_record
    from app.company_brain_versions as version_row
    where version_row.id = brain_record.current_version_id
      and version_row.company_brain_id = brain_record.id
    for share;
    if target.input_json ->> 'researchMode' = 'full_regeneration' then
      perform 1 from app.ai_prompt_versions prompt_row
      where prompt_row.capability = 'company_brain_generation'
        and prompt_row.activated_at is not null and prompt_row.retired_at is null
        and prompt_row.output_schema_json -> 'properties' ? 'customers_and_business_model'
        and prompt_row.reasoning_effort = 'high' for share;
      if not found then
        update app.ai_runs set status = 'failed',
          completed_at = pg_catalog.transaction_timestamp(),
          error_code = 'configuration_unavailable', error_detail = null
        where job_run_id = target.id and status = 'processing';
        update app.job_runs set status = 'failed',
          completed_at = pg_catalog.transaction_timestamp(),
          heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
          lease_expires_at = null, error_code = 'configuration_unavailable'
        where id = target.id;
        return query select 'configuration_unavailable'::text, target.id,
          null::uuid, null::uuid, null::uuid, null::integer, null::text,
          null::text, null::uuid, null::text, null::text, null::text,
          null::integer, null::jsonb, null::text, null::text, null::text[],
          null::uuid, null::bigint, null::timestamptz, null::uuid,
          'failed'::app.work_status, 'configuration_unavailable'::text, null::text;
        return;
      end if;
      eligible := array['what_they_do', 'customers_and_business_model', 'competitor',
        'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum',
        'founders_and_team', 'selling_point', 'talent_source']::text[];
    elsif target.trigger_kind = 'manual_legacy_reresearch' then
      if version_record.schema_version = 1 then
        eligible := array[
          'what_they_do', 'stage_and_funding', 'competitor',
          'talent_source', 'selling_point'
        ]::text[];
      else
        select coalesce(pg_catalog.array_agg(section_name order by
          pg_catalog.array_position(array[
            'what_they_do', 'stage_and_funding', 'competitor',
            'talent_source', 'selling_point'
          ]::text[], section_name)), array[]::text[])
        into eligible
        from pg_catalog.jsonb_each(version_record.section_coverage_json)
          as coverage(section_name, details)
        where details ->> 'provenance' in (
          'ai_researched', 'legacy_unverified'
        );
      end if;
    elsif version_record.schema_version in (2, 3) then
      select coalesce(pg_catalog.array_agg(section_name order by
        pg_catalog.array_position(array[
          'what_they_do', 'stage_and_funding', 'competitor',
          'talent_source', 'selling_point'
        ]::text[], section_name)), array[]::text[])
      into eligible
      from pg_catalog.jsonb_each(version_record.section_coverage_json)
        as coverage(section_name, details)
      where details ->> 'provenance' = 'ai_researched';
    else
      eligible := array[]::text[];
    end if;

    if target.input_json ->> 'researchMode' is distinct from 'full_regeneration'
      and version_record.schema_version in (1, 2) and exists (select 1 from app.ai_prompt_versions as prompt where prompt.capability = 'company_brain_generation' and prompt.activated_at is not null and prompt.retired_at is null and prompt.output_schema_json -> 'properties' ? 'customers_and_business_model') then
      eligible := eligible || array['customers_and_business_model', 'technology_and_engineering',
    'growth_and_momentum', 'founders_and_team']::text[];
    end if;

    if pg_catalog.cardinality(eligible) = 0 then
      update app.ai_runs set status = 'cancelled',
        completed_at = pg_catalog.transaction_timestamp(),
        error_code = 'no_refreshable_sections', error_detail = null
      where job_run_id = target.id and status = 'processing';
      update app.job_runs set status = 'succeeded',
        output_summary_json = pg_catalog.jsonb_build_object(
          'outcome', 'no_refreshable_sections',
          'versionId', brain_record.current_version_id
        ), completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
        lease_expires_at = null, error_code = null
      where id = target.id;
      return query select 'no_eligible_sections'::text, target.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::text,
        null::text, null::uuid, null::text, null::text, null::text,
        null::integer, null::jsonb, null::text, null::text, null::text[],
        null::uuid, null::bigint, null::timestamptz, null::uuid,
        'succeeded'::app.work_status, null::text, null::text;
      return;
    end if;
  end if;

  return query
  select claimed.outcome, claimed.job_id, claimed.company_id,
    claimed.company_brain_id, claimed.ai_run_id,
    claimed.execution_attempt_number, claimed.company_name,
    claimed.company_domain, claimed.prompt_version_id,
    claimed.prompt_template, claimed.provider, claimed.model,
    claimed.output_schema_version, claimed.output_schema_json,
    claimed.schema_hash, claimed.trigger_kind,
    case when claimed.outcome = 'claimed'
      and claimed.trigger_kind in (
        'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
      ) then eligible else claimed.requested_sections end,
    claimed.base_version_id, claimed.base_lock_version,
    claimed.lease_expires_at, claimed.existing_version_id,
    claimed.terminal_status, claimed.terminal_error_code,
    (select prompt.reasoning_effort from app.ai_prompt_versions as prompt where prompt.id = claimed.prompt_version_id)
  from private.claim_company_brain_generation_unfiltered(
    p_job_id, p_outbox_event_id, p_claim_token, p_lease_seconds,
    p_inngest_run_id
  ) as claimed;
end
$function$;

create or replace function private.complete_company_brain_refresh(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid,
  p_output_json jsonb, p_draft jsonb, p_input_token_count integer,
  p_output_token_count integer, p_usage_measurement_status text,
  p_provider_response_id text, p_tool_call_count integer
)
returns table (
  outcome text, version_id uuid, content_state text,
  item_count integer, source_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  research_schema integer;
  target app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  brain_record app.company_brains%rowtype;
  company_record app.companies%rowtype;
  base_version app.company_brain_versions%rowtype;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  created_item_id uuid;
  source_entry jsonb;
  item_entry jsonb;
  section_name text;
  source_url text;
  eligible text[];
  replace_sections text[] := array[]::text[];
  manifest jsonb := '{}'::jsonb;
  current_signature jsonb;
  draft_signature jsonb;
  next_version integer;
  total_items integer;
  total_sources integer;
  supported_sections integer;
  derived_content_state text;
  version_checksum text;
  section_names text[] := array[
    'what_they_do', 'stage_and_funding', 'competitor',
    'talent_source', 'selling_point'
  ]::text[];
begin
  select run_row.output_schema_version into research_schema from app.ai_runs as run_row where run_row.id = p_ai_run_id and run_row.job_run_id = p_job_id;
  if research_schema not in (1, 3) then raise exception 'Company Brain research schema is invalid.'; end if;
  if research_schema = 3 then section_names := array['what_they_do', 'customers_and_business_model', 'competitor',
    'technology_and_engineering', 'stage_and_funding', 'growth_and_momentum',
    'founders_and_team', 'selling_point', 'talent_source']::text[]; end if;
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or pg_catalog.jsonb_typeof(p_output_json) <> 'object'
    or pg_catalog.jsonb_typeof(p_draft) <> 'object'
    or not (p_draft ?& array[
      'canonicalContent', 'contentState', 'coverage', 'items', 'sources'
    ])
    or pg_catalog.jsonb_typeof(p_draft -> 'coverage') <> 'object'
    or pg_catalog.jsonb_typeof(p_draft -> 'items') <> 'array'
    or pg_catalog.jsonb_typeof(p_draft -> 'sources') <> 'array'
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_usage_measurement_status not in ('unknown', 'reported')
    or (p_usage_measurement_status = 'unknown'
      and (p_input_token_count <> 0 or p_output_token_count <> 0))
    or p_tool_call_count is null or (p_tool_call_count < 0 or (coalesce(research_schema, 1) <> 3 and p_tool_call_count > 4))
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id) <> p_provider_response_id
      or pg_catalog.length(p_provider_response_id) not between 1 and 255
    ))
    or (select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(p_draft)) <> 5
    or p_draft ->> 'contentState' not in ('completed', 'partial', 'empty')
    or pg_catalog.jsonb_array_length(p_draft -> 'items') > (case when research_schema = 3 then 90 else 32 end)
    or pg_catalog.jsonb_array_length(p_draft -> 'sources') not between
      (case when research_schema = 3 and p_draft ->> 'contentState' = 'empty'
        and pg_catalog.jsonb_array_length(p_draft -> 'items') = 0
        and not exists (select 1 from pg_catalog.jsonb_each_text(p_draft -> 'coverage') as section(name, coverage) where section.coverage is distinct from 'unknown')
        then 0 else 1 end)
      and (case when research_schema = 3 then 450 else 100 end)
    or (select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(p_draft -> 'coverage')) <> (case when research_schema = 3 then 9 else 5 end)
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(p_draft -> 'coverage') as key(value)
      where not key.value = any (section_names)
        or p_draft -> 'coverage' ->> key.value not in ('supported', 'unknown')
    ) then
    raise exception using errcode = '22023',
      message = 'Company Brain refresh completion input is invalid.';
  end if;

  select job_row.* into target from app.job_runs as job_row
  where job_row.id = p_job_id and job_row.job_type = 'generate-company-brain-v1'
    and job_row.subject_type = 'company_brain' for update;
  select run_row.* into run_record from app.ai_runs as run_row
  where run_row.id = p_ai_run_id and run_row.job_run_id = p_job_id
    and run_row.execution_attempt_number = target.execution_attempt_count
  for update;
  if target.status = 'succeeded' and run_record.status = 'succeeded' then
    return query select 'replayed'::text,
      (target.output_summary_json ->> 'versionId')::uuid,
      target.output_summary_json ->> 'contentState',
      coalesce((target.output_summary_json ->> 'itemCount')::integer, 0),
      coalesce((target.output_summary_json ->> 'sourceCount')::integer, 0);
    return;
  end if;
  if target.id is null or run_record.id is null
    or target.status <> 'processing' or run_record.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text, null::uuid, null::text, 0, 0;
    return;
  end if;

  select brain_row.* into brain_record from app.company_brains as brain_row
  where brain_row.id = target.subject_id for update;
  select company_row.* into company_record from app.companies as company_row
  where company_row.id = brain_record.company_id for share;
  if company_record.status <> 'active' or company_record.archived_at is not null then
    update app.ai_runs set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'company_inactive', provider_response_id = p_provider_response_id,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown', tool_call_count = p_tool_call_count
    where id = run_record.id;
    update app.job_runs set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'company_inactive'
    where id = target.id;
    return query select 'company_inactive'::text, null::uuid, null::text, 0, 0;
    return;
  end if;
  if brain_record.current_version_id is distinct from
      target.base_company_brain_version_id
    or brain_record.lock_version is distinct from
      target.base_company_brain_lock_version then
    update app.ai_runs set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'stale_superseded', provider_response_id = p_provider_response_id,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown', tool_call_count = p_tool_call_count
    where id = run_record.id;
    update app.job_runs set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'stale_superseded'
    where id = target.id;
    return query select 'stale_superseded'::text, null::uuid, null::text, 0, 0;
    return;
  end if;

  select version_row.* into base_version
  from app.company_brain_versions as version_row
  where version_row.id = brain_record.current_version_id
    and version_row.company_brain_id = brain_record.id for share;
  if target.input_json ->> 'researchMode' = 'full_regeneration' then
    if research_schema <> 3 then
      raise exception using errcode = '22023',
        message = 'Full Company Brain regeneration requires native research.';
    end if;
    eligible := section_names;
  elsif target.trigger_kind = 'manual_legacy_reresearch' then
    if base_version.schema_version = 1 then
      eligible := section_names;
    else
      select coalesce(pg_catalog.array_agg(key order by
        pg_catalog.array_position(section_names, key)), array[]::text[])
      into eligible
      from pg_catalog.jsonb_each(base_version.section_coverage_json)
        as coverage(key, details)
      where details ->> 'provenance' in (
        'ai_researched', 'legacy_unverified'
      );
    end if;
  else
    select coalesce(pg_catalog.array_agg(key order by
      pg_catalog.array_position(section_names, key)), array[]::text[])
    into eligible
    from pg_catalog.jsonb_each(base_version.section_coverage_json)
      as coverage(key, details)
    where base_version.schema_version in (2, 3)
      and details ->> 'provenance' = 'ai_researched';
  end if;

  if research_schema = 3 then
    select pg_catalog.array_agg(section.value order by section.ordinal) into eligible
    from pg_catalog.unnest(section_names) with ordinality as section(value, ordinal)
    where section.value = any(eligible) or not (base_version.section_coverage_json ? section.value);
  end if;

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_draft -> 'sources') source_row(value)
    where pg_catalog.jsonb_typeof(source_row.value) <> 'object'
      or (select pg_catalog.count(*)
        from pg_catalog.jsonb_object_keys(source_row.value)) <> 4
      or not (source_row.value ?& array[
        'checksumInput', 'publisher', 'title', 'url'
      ])
      or not private.company_brain_source_url_is_safe(source_row.value ->> 'url')
      or pg_catalog.length(source_row.value ->> 'title') > 300
      or pg_catalog.length(source_row.value ->> 'publisher') > 253
  ) or exists (
    select 1 from pg_catalog.jsonb_array_elements(p_draft -> 'items') item_row(value)
    where pg_catalog.jsonb_typeof(item_row.value) <> 'object'
      or (select pg_catalog.count(*)
        from pg_catalog.jsonb_object_keys(item_row.value)) <> 6
      or not (item_row.value ?& array[
        'ordinal', 'origin', 'section', 'sourceUrls', 'stableKey', 'text'
      ])
      or not (item_row.value ->> 'section' = any (eligible))
      or item_row.value ->> 'origin' <> 'web_researched'
      or (item_row.value ->> 'ordinal')::integer < 0
      or pg_catalog.btrim(item_row.value ->> 'text') = ''
      or pg_catalog.length(item_row.value ->> 'text') > 1500
      or pg_catalog.jsonb_array_length(item_row.value -> 'sourceUrls')
        not between 1 and 5
      or exists (
        select 1 from pg_catalog.jsonb_array_elements_text(item_row.value -> 'sourceUrls') cited(url)
        where not exists (
          select 1 from pg_catalog.jsonb_array_elements(p_draft -> 'sources') source_row(value)
          where source_row.value ->> 'url' = cited.url
        )
      )
  ) or exists (
    select 1 from pg_catalog.unnest(section_names) section(value)
    where p_draft -> 'coverage' ->> section.value not in (
      'supported', 'unknown'
    )
      or (not section.value = any (eligible) and
        p_draft -> 'coverage' ->> section.value <> 'unknown')
  ) then
    raise exception using errcode = '22023',
      message = 'Company Brain refresh draft is invalid.';
  end if;

  select pg_catalog.count(*)::integer into supported_sections
  from pg_catalog.jsonb_each_text(p_draft -> 'coverage')
    as coverage(section_name, coverage_value)
  where coverage.coverage_value = 'supported';
  derived_content_state := case
    when supported_sections = 0 then 'empty'
    when supported_sections = case when research_schema = 3 then 9 else 5 end then 'completed'
    else 'partial'
  end;
  if p_draft ->> 'contentState' <> derived_content_state then
    raise exception using errcode = '22023',
      message = 'Company Brain refresh content state is invalid.';
  end if;

  foreach section_name in array eligible loop
    if p_draft -> 'coverage' ->> section_name = 'supported' then
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'stableKey', item_row.stable_key, 'text', item_row.display_text,
          'sourceUrls', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'url', source_row.url, 'title', source_row.title,
              'publisher', source_row.publisher
            ) order by source_row.url collate pg_catalog."C")
            from app.company_brain_sources source_row
            where source_row.company_brain_version_id = base_version.id
              and source_row.company_brain_item_id = item_row.id
          ), '[]'::jsonb)
        ) order by item_row.ordinal
      ), '[]'::jsonb) into current_signature
      from app.company_brain_items item_row
      where item_row.company_brain_version_id = base_version.id
        and item_row.section = section_name;
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'stableKey', item.value ->> 'stableKey',
          'text', item.value ->> 'text',
          'sourceUrls', (
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'url', cited.value, 'title', source.value ->> 'title',
              'publisher', source.value ->> 'publisher'
            ) order by cited.value collate pg_catalog."C")
            from pg_catalog.jsonb_array_elements_text(item.value -> 'sourceUrls') cited(value)
            join pg_catalog.jsonb_array_elements(p_draft -> 'sources') source(value)
              on source.value ->> 'url' = cited.value
          )
        ) order by (item.value ->> 'ordinal')::integer
      ), '[]'::jsonb) into draft_signature
      from pg_catalog.jsonb_array_elements(p_draft -> 'items') item(value)
      where item.value ->> 'section' = section_name;
      if current_signature is distinct from draft_signature then
        replace_sections := pg_catalog.array_append(replace_sections, section_name);
      end if;
    end if;
  end loop;

  -- An empty research result must not erase a usable current version.
  if target.input_json ->> 'researchMode' = 'full_regeneration' then
    replace_sections := case when supported_sections > 0 then section_names else array[]::text[] end;
  end if;

  select pg_catalog.count(*)::integer into total_items
  from app.company_brain_items where company_brain_version_id = base_version.id;
  select pg_catalog.count(*)::integer into total_sources
  from app.company_brain_sources where company_brain_version_id = base_version.id
    and company_brain_item_id is not null;
  if pg_catalog.cardinality(replace_sections) = 0 then
    update app.ai_runs set status = 'succeeded', output_json = p_output_json,
      output_schema_version = research_schema, error_code = null, error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      tool_call_count = p_tool_call_count,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown',
      completed_at = pg_catalog.transaction_timestamp()
    where id = run_record.id;
    update app.job_runs set status = 'succeeded',
      output_summary_json = pg_catalog.jsonb_build_object(
        'outcome', 'no_change', 'versionId', base_version.id,
        'contentState', case
          when base_version.schema_version = 1 then 'legacy_unverified'
          else case (select pg_catalog.count(*) from pg_catalog.jsonb_each(
            base_version.section_coverage_json
          ) as c(k,v) where v ->> 'coverage' = 'supported')
            when 0 then 'empty' when case when base_version.schema_version = 3 then 9 else 5 end then 'completed' else 'partial' end
        end,
        'itemCount', total_items, 'sourceCount', total_sources
      ), completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = null
    where id = target.id;
    return query select 'no_change'::text, base_version.id,
      (select output_summary_json ->> 'contentState' from app.job_runs where id = target.id),
      total_items, total_sources;
    return;
  end if;

  select coalesce(pg_catalog.max(version_number), 0) + 1
  into next_version from app.company_brain_versions
  where company_brain_id = brain_record.id;
  foreach section_name in array section_names loop
    manifest := manifest || pg_catalog.jsonb_build_object(
      section_name,
      case when section_name = any (replace_sections) then
        pg_catalog.jsonb_build_object(
          'coverage', p_draft -> 'coverage' ->> section_name, 'provenance', 'ai_researched',
          'researched_at', pg_catalog.transaction_timestamp(),
          'human_edit_reason', null
        )
      when base_version.schema_version = 1 then
        pg_catalog.jsonb_build_object(
          'coverage', case when coalesce((base_version.section_coverage_json ->> section_name)::boolean, false) then 'supported' else 'unknown' end,
          'provenance', 'legacy_unverified', 'researched_at', null,
          'human_edit_reason', null
        )
      else coalesce(base_version.section_coverage_json -> section_name, pg_catalog.jsonb_build_object(
        'coverage', 'unknown', 'provenance', 'ai_researched',
        'researched_at', pg_catalog.transaction_timestamp(), 'human_edit_reason', null)) end
    );
  end loop;
  version_checksum := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'baseChecksum', base_version.content_checksum,
      'coverage', manifest,
      'machineDraft', p_draft ->> 'canonicalContent',
      'replacedSections', replace_sections
    )::text, 'UTF8'), 'sha256'), 'hex'
  );
  insert into app.company_brain_versions (
    id, company_brain_id, version_number, parent_version_id, source,
    schema_version, content_checksum, section_coverage_json, ai_run_id
  ) values (
    created_version_id, brain_record.id, next_version, base_version.id, 'ai',
    case when research_schema = 3 then 3 else 2 end, version_checksum, manifest, run_record.id
  );

  foreach section_name in array section_names loop
    if section_name = any (replace_sections) then
      for item_entry in select value from pg_catalog.jsonb_array_elements(p_draft -> 'items')
        where value ->> 'section' = section_name
      loop
        created_item_id := pg_catalog.gen_random_uuid();
        insert into app.company_brain_items (
          id, company_brain_version_id, section, display_text,
          structured_value_json, ordinal, stable_key, origin_kind,
          parent_item_id, created_by_member_id
        ) values (
          created_item_id, created_version_id, section_name,
          item_entry ->> 'text', null,
          (item_entry ->> 'ordinal')::integer, item_entry ->> 'stableKey',
          'web_researched', (
            select old_item.id from app.company_brain_items old_item
            where old_item.company_brain_version_id = base_version.id
              and old_item.section = section_name
              and old_item.stable_key = item_entry ->> 'stableKey'
            limit 1
          ), null
        );
        for source_url in select value from pg_catalog.jsonb_array_elements_text(item_entry -> 'sourceUrls')
        loop
          select value into source_entry
          from pg_catalog.jsonb_array_elements(p_draft -> 'sources') source(value)
          where value ->> 'url' = source_url;
          insert into app.company_brain_sources (
            company_brain_version_id, company_brain_item_id, url, title,
            supporting_excerpt, publisher, published_at, retrieved_at,
            content_checksum
          ) values (
            created_version_id, created_item_id, source_url,
            source_entry ->> 'title', null, source_entry ->> 'publisher', null,
            pg_catalog.transaction_timestamp(), pg_catalog.encode(
              extensions.digest(pg_catalog.convert_to(
                source_entry ->> 'checksumInput', 'UTF8'
              ), 'sha256'), 'hex'
            )
          );
        end loop;
      end loop;
    else
      for item_entry in
        select pg_catalog.to_jsonb(old_item.*) as value
        from app.company_brain_items old_item
        where old_item.company_brain_version_id = base_version.id
          and old_item.section = section_name order by old_item.ordinal
      loop
        created_item_id := pg_catalog.gen_random_uuid();
        insert into app.company_brain_items (
          id, company_brain_version_id, section, display_text,
          structured_value_json, ordinal, stable_key, origin_kind,
          parent_item_id, created_by_member_id
        ) values (
          created_item_id, created_version_id, section_name,
          item_entry ->> 'display_text',
          nullif(item_entry -> 'structured_value_json', 'null'::jsonb),
          (item_entry ->> 'ordinal')::integer,
          coalesce(item_entry ->> 'stable_key', section_name || ':legacy:' || (item_entry ->> 'ordinal')),
          coalesce(item_entry ->> 'origin_kind', 'legacy_unverified'),
          (item_entry ->> 'id')::uuid,
          (item_entry ->> 'created_by_member_id')::uuid
        );
        insert into app.company_brain_sources (
          company_brain_version_id, company_brain_item_id, url, title,
          supporting_excerpt, publisher, published_at, retrieved_at,
          content_checksum
        ) select created_version_id, created_item_id, old_source.url,
          old_source.title, old_source.supporting_excerpt, old_source.publisher,
          old_source.published_at, old_source.retrieved_at,
          old_source.content_checksum
        from app.company_brain_sources old_source
        where old_source.company_brain_version_id = base_version.id
          and old_source.company_brain_item_id = (item_entry ->> 'id')::uuid;
      end loop;
    end if;
  end loop;

  select pg_catalog.count(*)::integer into total_items
  from app.company_brain_items where company_brain_version_id = created_version_id;
  select pg_catalog.count(*)::integer into total_sources
  from app.company_brain_sources where company_brain_version_id = created_version_id;
  select pg_catalog.count(*)::integer into supported_sections
  from pg_catalog.jsonb_each(manifest) c(k,v)
  where v ->> 'coverage' = 'supported';
  derived_content_state := case when supported_sections = 0 then 'empty'
    when supported_sections = case when research_schema = 3 then 9 else 5 end then 'completed' else 'partial' end;
  update app.ai_runs set status = 'succeeded', output_json = p_output_json,
    output_schema_version = research_schema, error_code = null, error_detail = null,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    provider_response_id = p_provider_response_id,
    tool_call_count = p_tool_call_count,
    usage_measurement_status = p_usage_measurement_status,
    cost_calculation_status = 'unknown',
    completed_at = pg_catalog.transaction_timestamp()
  where id = run_record.id;
  update app.company_brains set current_version_id = created_version_id,
    lock_version = lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where id = brain_record.id;
  update app.job_runs set status = 'succeeded',
    output_summary_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'versionId', created_version_id,
      'contentState', derived_content_state, 'itemCount', total_items,
      'sourceCount', total_sources, 'replacedSections', replace_sections
    ), completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
    lease_expires_at = null, error_code = null
  where id = target.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    case when target.input_json ->> 'researchMode' = 'full_regeneration'
      then 'company_brain.regeneration_completed' else 'company_brain.refresh_completed' end,
    'company_brain_version',
    created_version_id, 'system', target.correlation_id,
    pg_catalog.jsonb_build_object('baseVersionId', base_version.id),
    pg_catalog.jsonb_build_object(
      'companyBrainId', brain_record.id, 'versionNumber', next_version,
      'aiRunId', run_record.id, 'jobId', target.id,
      'itemCount', total_items, 'sourceCount', total_sources,
      'replacedSections', replace_sections, 'schemaVersion', case when research_schema = 3 then 3 else 2 end
    ), pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text, created_version_id,
    derived_content_state, total_items, total_sources;
end
$function$;

create or replace function private.request_company_brain_refresh(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_expected_terminal_refresh_job_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_brain_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  brain_record app.company_brains%rowtype;
  version_record app.company_brain_versions%rowtype;
  terminal_job app.job_runs%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  request_hash text;
  prior_outcome text;
  trigger_value text;
  stored_brain_id uuid;
  stored_trigger_value text;
  stored_month_bucket date;
  logical_job_key text;
  attempt_value integer := 1;
  month_bucket date := pg_catalog.date_trunc(
    'month', pg_catalog.transaction_timestamp() at time zone 'UTC'
  )::date;
  latest_machine_research_at timestamptz;
  has_machine boolean;
  has_legacy boolean;
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if p_company_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_expected_current_version_id is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company_brain.refresh.request'
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    begin
      stored_brain_id :=
        (idempotency_record.response_json ->> 'requestCompanyBrainId')::uuid;
      stored_trigger_value :=
        idempotency_record.response_json ->> 'requestTriggerKind';
      stored_month_bucket :=
        (idempotency_record.response_json ->> 'requestRefreshBucket')::date;
    exception when invalid_text_representation then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end;
    if stored_brain_id is null or stored_trigger_value is null
      or stored_trigger_value not in (
        'manual_refresh', 'manual_legacy_reresearch'
      ) or stored_month_bucket is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end if;
    request_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'companyId', p_company_id,
        'companyBrainId', stored_brain_id,
        'expectedCurrentVersionId', p_expected_current_version_id,
        'expectedLockVersion', p_expected_lock_version,
        'expectedTerminalRefreshJobId', p_expected_terminal_refresh_job_id,
        'refreshTrigger', stored_trigger_value,
        'refreshBucket', stored_month_bucket
      )::text, 'UTF8'), 'sha256'), 'hex');
    if idempotency_record.request_hash is distinct from request_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end if;
    prior_outcome := idempotency_record.response_json ->> 'outcome';
    if idempotency_record.status = 'completed'
      and prior_outcome = 'created' then
      return query select 'replayed'::text,
        (idempotency_record.response_json ->> 'companyBrainId')::uuid,
        (idempotency_record.response_json ->> 'jobId')::uuid,
        (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
      return;
    elsif idempotency_record.status = 'failed' and prior_outcome in (
      'active_job_exists', 'conflict', 'no_refreshable_sections',
      'not_due', 'not_found'
    ) then
      return query select prior_outcome, null::uuid, null::uuid, null::uuid,
        false;
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if not exists (
    select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = p_company_id
  for update;
  if brain_record.id is null or brain_record.current_version_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  select version_row.* into version_record
  from app.company_brain_versions as version_row
  where version_row.id = brain_record.current_version_id
    and version_row.company_brain_id = brain_record.id
  for share;
  if version_record.id is null then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;
  if version_record.schema_version in (2, 3) then
    select coalesce(pg_catalog.bool_or(
      details ->> 'provenance' = 'ai_researched'
    ), false), coalesce(pg_catalog.bool_or(
      details ->> 'provenance' = 'legacy_unverified'
    ), false)
    into has_machine, has_legacy
    from pg_catalog.jsonb_each(version_record.section_coverage_json)
      as coverage(section_name, details);
  else
    has_machine := false;
    has_legacy := true;
  end if;
  latest_machine_research_at :=
    private.company_brain_latest_machine_research_at(brain_record.id);

  if brain_record.lock_version is distinct from p_expected_lock_version
    or brain_record.current_version_id is distinct from
      p_expected_current_version_id then
    prior_outcome := 'conflict';
  elsif exists (
    select 1 from app.job_runs as active_job
    where active_job.job_type = 'generate-company-brain-v1'
      and active_job.subject_type = 'company_brain'
      and active_job.subject_id = brain_record.id
      and active_job.status in ('pending', 'processing')
  ) then
    prior_outcome := 'active_job_exists';
  end if;

  if p_expected_terminal_refresh_job_id is not null then
    select job_row.* into terminal_job
    from app.job_runs as job_row
    where job_row.id = p_expected_terminal_refresh_job_id
      and job_row.job_type = 'generate-company-brain-v1'
      and job_row.subject_type = 'company_brain'
      and job_row.subject_id = brain_record.id
      and job_row.trigger_kind in (
        'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
      )
      and job_row.status in ('failed', 'dead_lettered', 'cancelled')
      and job_row.workflow_outbox_event_id is not null
    for update;
    if terminal_job.id is null then
      return query select 'conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end if;
    month_bucket := terminal_job.refresh_bucket;
    attempt_value := terminal_job.attempt_number + 1;
    trigger_value := case
      when terminal_job.trigger_kind = 'manual_legacy_reresearch'
        then 'manual_legacy_reresearch'
      else 'manual_refresh'
    end;
    if prior_outcome is null and exists (
      select 1
      from app.outbox_events as successor_event
      where successor_event.causation_id = terminal_job.workflow_outbox_event_id
        and successor_event.event_type =
          'provena/company-brain.generate.requested.v1'
    ) then
      prior_outcome := 'conflict';
    end if;
    if prior_outcome is null
      and terminal_job.input_json ->> 'researchMode' is distinct from 'full_regeneration' and (
      (trigger_value = 'manual_refresh' and not has_machine)
      or (trigger_value = 'manual_legacy_reresearch'
        and not (has_machine or has_legacy))
    ) then
      prior_outcome := 'no_refreshable_sections';
    end if;
  elsif has_legacy and latest_machine_research_at is null then
    trigger_value := 'manual_legacy_reresearch';
    if prior_outcome is null and exists (
      select 1 from app.job_runs as bucket_job
      where bucket_job.job_type = 'generate-company-brain-v1'
        and bucket_job.subject_type = 'company_brain'
        and bucket_job.subject_id = brain_record.id
        and bucket_job.refresh_bucket = month_bucket
    ) then
      prior_outcome := 'not_due';
    end if;
  elsif has_machine then
    trigger_value := 'manual_refresh';
    if prior_outcome is null and (
      latest_machine_research_at is null
      or (
        latest_machine_research_at at time zone 'UTC' + interval '1 month'
      ) at time zone 'UTC' > pg_catalog.transaction_timestamp()
      or exists (
        select 1 from app.job_runs as bucket_job
        where bucket_job.job_type = 'generate-company-brain-v1'
          and bucket_job.subject_type = 'company_brain'
          and bucket_job.subject_id = brain_record.id
          and bucket_job.refresh_bucket = month_bucket
      )
    ) then
      prior_outcome := 'not_due';
    end if;
  else
    trigger_value := 'manual_refresh';
    if prior_outcome is null then
      prior_outcome := 'no_refreshable_sections';
    end if;
  end if;

  logical_job_key := 'company-brain.refresh:' || p_company_id::text || ':'
    || pg_catalog.to_char(month_bucket, 'YYYY-MM');
  request_hash := pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'companyId', p_company_id,
      'companyBrainId', brain_record.id,
      'expectedCurrentVersionId', p_expected_current_version_id,
      'expectedLockVersion', p_expected_lock_version,
      'expectedTerminalRefreshJobId', p_expected_terminal_refresh_job_id,
      'refreshTrigger', trigger_value,
      'refreshBucket', month_bucket
    )::text, 'UTF8'), 'sha256'), 'hex');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'company_brain.refresh.request', p_idempotency_key::text,
    request_hash, 'processing', pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '30 days'
  ) on conflict (scope, idempotency_key) do nothing
  returning id into inserted_idempotency_id;
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company_brain.refresh.request'
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if inserted_idempotency_id is null then
    begin
      stored_brain_id :=
        (idempotency_record.response_json ->> 'requestCompanyBrainId')::uuid;
      stored_trigger_value :=
        idempotency_record.response_json ->> 'requestTriggerKind';
      stored_month_bucket :=
        (idempotency_record.response_json ->> 'requestRefreshBucket')::date;
    exception when invalid_text_representation then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end;
    request_hash := pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(pg_catalog.jsonb_build_object(
        'companyId', p_company_id,
        'companyBrainId', stored_brain_id,
        'expectedCurrentVersionId', p_expected_current_version_id,
        'expectedLockVersion', p_expected_lock_version,
        'expectedTerminalRefreshJobId', p_expected_terminal_refresh_job_id,
        'refreshTrigger', stored_trigger_value,
        'refreshBucket', stored_month_bucket
      )::text, 'UTF8'), 'sha256'), 'hex');
    if stored_brain_id is null or stored_trigger_value is null
      or stored_trigger_value not in (
        'manual_refresh', 'manual_legacy_reresearch'
      ) or stored_month_bucket is null
      or idempotency_record.request_hash is distinct from request_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, false;
      return;
    end if;
    prior_outcome := idempotency_record.response_json ->> 'outcome';
    if idempotency_record.status = 'completed'
      and prior_outcome = 'created' then
      return query select 'replayed'::text,
        (idempotency_record.response_json ->> 'companyBrainId')::uuid,
        (idempotency_record.response_json ->> 'jobId')::uuid,
        (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
      return;
    elsif idempotency_record.status = 'failed' and prior_outcome in (
      'active_job_exists', 'conflict', 'no_refreshable_sections',
      'not_due', 'not_found'
    ) then
      return query select prior_outcome, null::uuid, null::uuid, null::uuid,
        false;
      return;
    end if;
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  if prior_outcome is not null then
    update app.idempotency_records set status = 'failed',
      response_json = pg_catalog.jsonb_build_object(
        'outcome', prior_outcome,
        'requestCompanyBrainId', brain_record.id,
        'requestTriggerKind', trigger_value,
        'requestRefreshBucket', month_bucket
      ),
      completed_at = pg_catalog.transaction_timestamp()
    where id = idempotency_record.id;
    return query select prior_outcome, null::uuid, null::uuid, null::uuid,
      false;
    return;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'company_brain', brain_record.id,
    'provena/company-brain.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', terminal_job.workflow_outbox_event_id,
      'outboxEventId', created_outbox_id, 'companyId', p_company_id,
      'roleId', null, 'candidacyId', null, 'recordId', created_job_id
    ),
    1, 'company-brain.generate.requested.v1:' || created_job_id::text,
    p_correlation_id, terminal_job.workflow_outbox_event_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, base_company_brain_version_id,
    base_company_brain_lock_version, refresh_bucket,
    workflow_outbox_event_id
  ) values (
    created_job_id, 'generate-company-brain-v1', 'interactive',
    'company_brain', brain_record.id, 'pending'::app.work_status, attempt_value,
    logical_job_key,
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id, 'companyBrainId', brain_record.id
    ) || case when terminal_job.input_json ->> 'researchMode' = 'full_regeneration'
      then pg_catalog.jsonb_build_object('researchMode', 'full_regeneration') else '{}'::jsonb end,
    p_correlation_id, trigger_value, brain_record.current_version_id,
    brain_record.lock_version, month_bucket, created_outbox_id
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'company_brain.refresh_requested', 'company_brain', brain_record.id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id,
    case when terminal_job.id is null then null else
      pg_catalog.jsonb_build_object('terminalJobId', terminal_job.id) end,
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id, 'jobId', created_job_id,
      'outboxEventId', created_outbox_id, 'triggerKind', trigger_value,
      'refreshBucket', month_bucket
    ), pg_catalog.transaction_timestamp()
  );
  update app.idempotency_records set status = 'completed',
    resource_type = 'job_run', resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'companyBrainId', brain_record.id,
      'jobId', created_job_id, 'outboxEventId', created_outbox_id,
      'requestCompanyBrainId', brain_record.id,
      'requestTriggerKind', trigger_value,
      'requestRefreshBucket', month_bucket
    ), completed_at = pg_catalog.transaction_timestamp()
  where id = idempotency_record.id;
  return query select 'created'::text, brain_record.id, created_job_id,
    created_outbox_id, false;
end
$function$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.prepare_company_brain_regeneration(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)') is null
    or not pg_catalog.has_function_privilege('provena_release_operator',
      'private.prepare_company_brain_regeneration(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_web',
      'private.prepare_company_brain_regeneration(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)', 'EXECUTE') then
    raise exception using errcode = '23514', message = 'Company Brain regeneration prerequisites are unavailable.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261102190552', '20261101021046', null);
reset search_path;
reset role;
commit;
