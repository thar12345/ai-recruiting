begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- A stale generation is a controlled terminal outcome, not provider failure.
alter table app.campaign_copy_drafts
  drop constraint campaign_copy_drafts_error_code_check,
  add constraint campaign_copy_drafts_error_code_check check (
    error_code is null or error_code in (
      'campaign_copy_base_stale',
      'campaign_copy_campaign_locked',
      'campaign_copy_grounding_invalid',
      'campaign_copy_output_invalid',
      'configuration_unavailable',
      'provider_authentication_failed',
      'provider_credits_exhausted',
      'provider_permission_denied',
      'provider_rate_limited',
      'provider_refused',
      'provider_timeout',
      'provider_unavailable',
      'provider_unknown_failure',
      'workflow_retries_exhausted'
    )
  );

-- One protected point read lets restore address an immutable version outside
-- the bounded history page and gives the editor source-version freshness.
create function private.load_campaign_sequence_version(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid
)
returns table (
  outcome text,
  version_json jsonb,
  role_brain_version_number integer,
  company_brain_version_number integer,
  job_description_version_number integer,
  role_brain_version_is_current boolean,
  company_brain_version_is_current boolean,
  job_description_version_is_current boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  version_record app.campaign_versions%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb,
      null::integer, null::integer, null::integer,
      null::boolean, null::boolean, null::boolean;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb,
      null::integer, null::integer, null::integer,
      null::boolean, null::boolean, null::boolean;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = role_record.id;

  select version_row.* into version_record
  from app.campaign_versions as version_row
  where version_row.id = p_version_id
    and version_row.campaign_id = campaign_record.id;

  if version_record.id is null then
    return query select 'version_not_found'::text, null::jsonb,
      null::integer, null::integer, null::integer,
      null::boolean, null::boolean, null::boolean;
    return;
  end if;

  return query
  select
    'loaded'::text,
    private.campaign_version_document(campaign_record.id, version_record.id),
    role_source.version_number,
    company_source.version_number,
    jd_source.version_number,
    case when version_record.role_brain_version_id is null then null
      else version_record.role_brain_version_id
        = role_brain.current_version_id end,
    case when version_record.company_brain_version_id is null then null
      else version_record.company_brain_version_id
        = company_brain.current_version_id end,
    case when version_record.job_description_version_id is null then null
      else version_record.job_description_version_id
        = role_record.current_job_description_id end
  from (select 1) as one
  left join app.role_brain_versions as role_source
    on role_source.id = version_record.role_brain_version_id
  left join app.role_brains as role_brain
    on role_brain.role_id = role_record.id
  left join app.company_brain_versions as company_source
    on company_source.id = version_record.company_brain_version_id
  left join app.company_brains as company_brain
    on company_brain.company_id = role_record.company_id
  left join app.job_description_versions as jd_source
    on jd_source.id = version_record.job_description_version_id;
end
$function$;

-- Approval can ask for a Role's first draft, so it must acquire the same Role
-- lock before it takes the Role Brain row lock. Otherwise a manual draft can
-- hold this advisory lock while waiting for the Brain row that approval holds,
-- and approval can wait back on the advisory lock.
alter function private.approve_role_brain(
  uuid, uuid, uuid, bigint, uuid, uuid
) rename to approve_role_brain_unserialized;

create function private.approve_role_brain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text, approved_version_id uuid, version_number integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('campaign-role:' || coalesce(p_role_id::text, ''), 0)
  );
  return query select *
  from private.approve_role_brain_unserialized(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_correlation_id
  );
end
$function$;

-- Serialize the other two commands that can create a Role's first campaign.
-- The original guarded commands remain the authority after this transaction
-- lock.
alter function private.save_campaign_sequence(
  uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
) rename to save_campaign_sequence_unserialized;

create function private.save_campaign_sequence(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_steps jsonb,
  p_origin text,
  p_restored_from_version_id uuid,
  p_provenance jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text, campaign_id uuid, version_id uuid,
  version_number integer, lock_version bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('campaign-role:' || coalesce(p_role_id::text, ''), 0)
  );
  return query select *
  from private.save_campaign_sequence_unserialized(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_steps, p_origin,
    p_restored_from_version_id, p_provenance, p_idempotency_key, p_correlation_id
  );
end
$function$;

alter function private.request_campaign_copy_draft(
  uuid, uuid, uuid, text, uuid, smallint, jsonb, text,
  jsonb, text, text, uuid, uuid
) rename to request_campaign_copy_draft_unserialized;

create function private.request_campaign_copy_draft(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_scope text,
  p_base_version_id uuid,
  p_base_step_position smallint,
  p_requested_day_offsets jsonb,
  p_trigger_kind text,
  p_feedback_reason_codes jsonb,
  p_feedback_reason_text text,
  p_feedback_wanted_text text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text, draft_id uuid, job_id uuid, ai_run_id uuid,
  outbox_event_id uuid, campaign_id uuid, role_id uuid, company_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  command_hash text;
  prior_hash text;
  prior_record_exists boolean := false;
  campaign_current_version_id uuid;
  campaign_status app.campaign_status;
  result_record record;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('campaign-role:' || coalesce(p_role_id::text, ''), 0)
  );

  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'scope', p_scope,
      'baseVersionId', p_base_version_id,
      'baseStepPosition', p_base_step_position,
      'requestedDayOffsets', p_requested_day_offsets,
      'triggerKind', p_trigger_kind,
      'feedbackReasonCodes', p_feedback_reason_codes,
      'feedbackReasonText', nullif(pg_catalog.btrim(coalesce(p_feedback_reason_text, '')), ''),
      'feedbackWantedText', nullif(pg_catalog.btrim(coalesce(p_feedback_wanted_text, '')), '')
    )::text, 'UTF8'), 'sha256'), 'hex');

  select true, record_row.response_json ->> 'requestIdentityHash'
    into prior_record_exists, prior_hash
  from app.idempotency_records as record_row
  where record_row.scope = 'campaign_copy_draft:' || p_role_id::text
    and record_row.idempotency_key = p_idempotency_key::text;
  prior_record_exists := found;

  -- Records written before this migration have only the former partial
  -- identity. They cannot be proven to describe this full request, so an
  -- upgrade-time replay fails closed instead of adopting the caller's hash.
  if prior_record_exists and (
    prior_hash is null or prior_hash is distinct from command_hash
  ) then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  -- A matching completed request must reach the underlying replay path even
  -- after its draft advances the campaign pointer. Freshness applies only to
  -- new intent; replay returns the result already committed for this key.
  if not prior_record_exists then
    select campaign_row.current_version_id, campaign_row.status
      into campaign_current_version_id, campaign_status
    from app.campaigns as campaign_row
    where campaign_row.role_id = p_role_id;

    if campaign_status = 'draft'::app.campaign_status
      and campaign_current_version_id is distinct from p_base_version_id
    then
      return query select 'invalid_request'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, p_role_id, null::uuid, false;
      return;
    end if;
  end if;

  select * into result_record
  from private.request_campaign_copy_draft_unserialized(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_scope,
    p_base_version_id, p_base_step_position, p_requested_day_offsets,
    p_trigger_kind, p_feedback_reason_codes, p_feedback_reason_text,
    p_feedback_wanted_text, p_idempotency_key, p_correlation_id
  );

  if result_record.outcome in ('created', 'replayed') then
    update app.idempotency_records as record_row
    set response_json = record_row.response_json || pg_catalog.jsonb_build_object(
      'requestIdentityHash', command_hash
    )
    where record_row.scope = 'campaign_copy_draft:' || p_role_id::text
      and record_row.idempotency_key = p_idempotency_key::text;
  end if;

  return query select result_record.outcome, result_record.draft_id,
    result_record.job_id, result_record.ai_run_id, result_record.outbox_event_id,
    result_record.campaign_id, result_record.role_id, result_record.company_id,
    result_record.was_replayed;
end
$function$;

-- Claim leases are intentionally longer than the provider's thirty-second
-- deadline. A crashed attempt can be reclaimed with a new token after expiry;
-- an old attempt can never settle through the newer claim.
alter function private.claim_campaign_copy_draft(uuid)
  rename to claim_campaign_copy_draft_unfenced;

create function private.claim_campaign_copy_draft(p_job_id uuid)
returns table (
  outcome text, job_id uuid, draft_id uuid, ai_run_id uuid, campaign_id uuid,
  role_id uuid, company_id uuid, prompt_version_id uuid, provider text,
  model text, prompt_template text, output_schema_json jsonb,
  schema_version integer, scope text, base_step_position smallint,
  requested_day_offsets smallint[], role_title text, company_name text,
  company_domain text, job_description_source_url text,
  job_description_text text, redraft_complaints text[], redraft_note text,
  redraft_wanted text, source_kind text, source_ordinal integer,
  source_section text, source_text text, claim_token uuid,
  lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  claimed_record record;
  claim_was_fenced boolean := false;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '120 seconds';
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'draft-campaign-copy-v1'
    and job_row.subject_type = 'campaign_copy_draft'
  for update;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::integer, null::text,
      null::smallint, null::smallint[], null::text, null::text, null::text,
      null::text, null::text, null::text[], null::text, null::text, null::text,
      null::integer, null::text, null::text, null::uuid,
      job_record.lease_expires_at;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and (job_record.lease_expires_at is null
      or job_record.lease_expires_at <= pg_catalog.transaction_timestamp())
  then
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'pending'::app.work_status
    where ai_row.id = (
      select draft_row.ai_run_id from app.campaign_copy_drafts as draft_row
      where draft_row.job_run_id = job_record.id
    ) and ai_row.status = 'processing'::app.work_status;
  end if;

  for claimed_record in
    select * from private.claim_campaign_copy_draft_unfenced(p_job_id)
  loop
    if claimed_record.outcome = 'claimed' and not claim_was_fenced then
      update app.job_runs as job_row set
        claim_token = new_claim_token,
        lease_expires_at = new_lease_expires_at,
        execution_attempt_count = job_row.execution_attempt_count + 1
      where job_row.id = p_job_id;
      claim_was_fenced := true;
    end if;

    outcome := claimed_record.outcome;
    job_id := claimed_record.job_id;
    draft_id := claimed_record.draft_id;
    ai_run_id := claimed_record.ai_run_id;
    campaign_id := claimed_record.campaign_id;
    role_id := claimed_record.role_id;
    company_id := claimed_record.company_id;
    prompt_version_id := claimed_record.prompt_version_id;
    provider := claimed_record.provider;
    model := claimed_record.model;
    prompt_template := claimed_record.prompt_template;
    output_schema_json := claimed_record.output_schema_json;
    schema_version := claimed_record.schema_version;
    scope := claimed_record.scope;
    base_step_position := claimed_record.base_step_position;
    requested_day_offsets := claimed_record.requested_day_offsets;
    role_title := claimed_record.role_title;
    company_name := claimed_record.company_name;
    company_domain := claimed_record.company_domain;
    job_description_source_url := claimed_record.job_description_source_url;
    job_description_text := claimed_record.job_description_text;
    redraft_complaints := claimed_record.redraft_complaints;
    redraft_note := claimed_record.redraft_note;
    redraft_wanted := claimed_record.redraft_wanted;
    source_kind := claimed_record.source_kind;
    source_ordinal := claimed_record.source_ordinal;
    source_section := claimed_record.source_section;
    source_text := claimed_record.source_text;
    claim_token := case when claim_was_fenced then new_claim_token else null end;
    lease_expires_at := case
      when claim_was_fenced then new_lease_expires_at else null
    end;
    return next;
  end loop;
end
$function$;

alter function private.complete_campaign_copy_draft(
  uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint
) rename to complete_campaign_copy_draft_unfenced;

create function private.complete_campaign_copy_draft(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_steps jsonb,
  p_unverified_spans jsonb, p_output_json jsonb,
  p_input_token_count integer, p_output_token_count integer, p_cost_minor bigint
)
returns table (
  outcome text, draft_id uuid, version_id uuid,
  version_number integer, step_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  draft_record app.campaign_copy_drafts%rowtype;
  campaign_current_version_id uuid;
  campaign_status app.campaign_status;
begin
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  select draft_row.* into draft_record from app.campaign_copy_drafts as draft_row
  where draft_row.job_run_id = p_job_id for update;

  if p_claim_token is null or job_record.id is null or draft_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, draft_record.id,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, draft_record.id,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  select campaign_row.current_version_id, campaign_row.status
    into campaign_current_version_id, campaign_status
  from app.campaigns as campaign_row
  where campaign_row.id = draft_record.campaign_id
  for update;

  if campaign_status in (
    'launched'::app.campaign_status,
    'paused'::app.campaign_status,
    'archived'::app.campaign_status
  ) then
    update app.job_runs as job_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'campaign_copy_campaign_locked', claim_token = null,
      lease_expires_at = null
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'campaign_copy_campaign_locked', error_detail = null
    where ai_row.id = draft_record.ai_run_id;
    update app.campaign_copy_drafts as draft_row set status = 'failed',
      error_code = 'campaign_copy_campaign_locked',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = draft_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where draft_row.id = draft_record.id;
    return query select 'stale'::text, draft_record.id,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  if campaign_current_version_id is distinct from draft_record.base_version_id then
    update app.job_runs as job_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'campaign_copy_base_stale', claim_token = null,
      lease_expires_at = null
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'campaign_copy_base_stale', error_detail = null
    where ai_row.id = draft_record.ai_run_id;
    update app.campaign_copy_drafts as draft_row set status = 'failed',
      error_code = 'campaign_copy_base_stale',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = draft_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where draft_row.id = draft_record.id;
    return query select 'stale'::text, draft_record.id,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  return query select * from private.complete_campaign_copy_draft_unfenced(
    p_job_id, p_ai_run_id, p_steps, p_unverified_spans, p_output_json,
    p_input_token_count, p_output_token_count, p_cost_minor
  );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id;
end
$function$;

alter function private.fail_campaign_copy_draft(uuid, uuid, text, boolean)
  rename to fail_campaign_copy_draft_unfenced;

create function private.fail_campaign_copy_draft(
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
  job_record app.job_runs%rowtype;
begin
  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id for update;
  if p_claim_token is null or job_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if job_record.claim_token is distinct from p_claim_token then
    return query select 'stale'::text;
    return;
  end if;
  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text;
    return;
  end if;
  return query select * from private.fail_campaign_copy_draft_unfenced(
    p_job_id, p_ai_run_id, p_error_code, p_retryable
  );
  update app.job_runs as job_row set claim_token = null, lease_expires_at = null
  where job_row.id = p_job_id;
end
$function$;

alter function private.dead_letter_campaign_copy_draft(uuid)
  rename to dead_letter_campaign_copy_draft_unfenced;

create function private.dead_letter_campaign_copy_draft(p_job_id uuid)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  result_outcome text;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'draft-campaign-copy-v1'
    and job_row.subject_type = 'campaign_copy_draft'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  select unfenced.outcome into result_outcome
  from private.dead_letter_campaign_copy_draft_unfenced(p_job_id) as unfenced;

  if result_outcome = 'dead_lettered' then
    update app.job_runs as job_row
    set claim_token = null, lease_expires_at = null
    where job_row.id = p_job_id;
  end if;

  return query select result_outcome, null::timestamptz;
end
$function$;

revoke all privileges on function
  private.load_campaign_sequence_version(uuid, uuid, uuid, uuid),
  private.approve_role_brain_unserialized(uuid, uuid, uuid, bigint, uuid, uuid),
  private.approve_role_brain(uuid, uuid, uuid, bigint, uuid, uuid),
  private.save_campaign_sequence_unserialized(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
  ),
  private.request_campaign_copy_draft_unserialized(
    uuid, uuid, uuid, text, uuid, smallint, jsonb, text,
    jsonb, text, text, uuid, uuid
  ),
  private.claim_campaign_copy_draft_unfenced(uuid),
  private.complete_campaign_copy_draft_unfenced(
    uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_campaign_copy_draft_unfenced(uuid, uuid, text, boolean),
  private.dead_letter_campaign_copy_draft_unfenced(uuid),
  private.save_campaign_sequence(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
  ),
  private.request_campaign_copy_draft(
    uuid, uuid, uuid, text, uuid, smallint, jsonb, text,
    jsonb, text, text, uuid, uuid
  ),
  private.claim_campaign_copy_draft(uuid),
  private.complete_campaign_copy_draft(
    uuid, uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_campaign_copy_draft(uuid, uuid, uuid, text, boolean),
  private.dead_letter_campaign_copy_draft(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_campaign_sequence_version(uuid, uuid, uuid, uuid),
  private.approve_role_brain(uuid, uuid, uuid, bigint, uuid, uuid),
  private.save_campaign_sequence(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
  ),
  private.request_campaign_copy_draft(
    uuid, uuid, uuid, text, uuid, smallint, jsonb, text,
    jsonb, text, text, uuid, uuid
  )
to provena_web;

grant execute on function
  private.claim_campaign_copy_draft(uuid),
  private.complete_campaign_copy_draft(
    uuid, uuid, uuid, jsonb, jsonb, jsonb, integer, integer, bigint
  ),
  private.fail_campaign_copy_draft(uuid, uuid, uuid, text, boolean),
  private.dead_letter_campaign_copy_draft(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260908022000', '20260908022000', null);

reset search_path;
reset role;

commit;
