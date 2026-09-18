begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- F3: chat plumbing with a fake agent
-- ---------------------------------------------------------------------------

-- PRO-253. A Role's chat turn is a durable request against exact Brain
-- versions, modelled on `app.campaign_copy_drafts`
-- (20260904130000:43-150) and its later leased claim/complete/fail/dead-letter
-- fencing (20260908022000:335-451). Two differences from that precedent are
-- deliberate:
--
--   * the claim token and lease live on `app.job_runs` from the start --
--     there is no `_unfenced`/`_unserialized` split to grow into, because this
--     table has no earlier unleased revision to remain compatible with;
--   * `request_sourcing_chat_turn` also recovers a stuck turn itself. The
--     worker runs with no Inngest retry budget, so a delivery that never
--     reaches it -- the outbox publish failed, or the worker was down -- would
--     otherwise leave the one-active-turn slot occupied forever. The next
--     time the Member tries to send, a job whose claim lease has expired, or
--     that has sat unclaimed for longer than one lease horizon, is
--     dead-lettered in the same transaction that opens the new turn, rather
--     than waiting on a schedule nothing here runs. A younger unclaimed job
--     is simply waiting for the dispatcher and is left alone.
--
-- The agent that answers is a fake: `packages/integrations/src/sourcing-chat/canned.ts`
-- reads no message text and calls no provider. `app.strategies` and
-- `app.strategy_versions` are the same precreated shells F2 left; this is
-- their first writer, appending one `prompt_generated` version and creating
-- the root when a Role has none.

-- ---------------------------------------------------------------------------
-- The turn itself
-- ---------------------------------------------------------------------------

create table app.sourcing_chat_turns (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  company_id uuid not null,
  -- Null until a strategy root exists. Set at request time when one already
  -- does, and by `complete_sourcing_chat_turn` the moment this turn creates
  -- one; there is no second write path for it.
  strategy_id uuid,
  member_message text not null,
  agent_reply text,
  status text not null default 'pending',
  progress_label text not null default 'queued',
  -- The version this turn was asked to change, captured at request time so a
  -- late completion can tell a stale base from an unchanged spec. Null only
  -- when the Role had no strategy yet.
  base_version_id uuid,
  -- Null when the agent left the spec unchanged: nothing was appended, so
  -- there is no version to point at.
  result_version_id uuid,
  error_code text,
  ai_run_id uuid not null,
  job_run_id uuid not null,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid,
  credits_used_milli integer not null default 0,
  tool_call_count integer not null default 0,
  correlation_id uuid not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  lock_version bigint not null default 0,
  -- The Prisma-safe one-active-turn shape `campaign_copy_drafts.active_campaign_id`
  -- uses (PRO-92): a partial unique index reads to Prisma as total and infers
  -- every composite foreign key naming `role_id` is one-to-one, which is
  -- false. Nothing references this column.
  active_role_id uuid generated always as (
    case when status in ('pending', 'processing') then role_id end
  ) stored,
  constraint sourcing_chat_turns_pkey primary key (id),
  constraint sourcing_chat_turns_ai_run_key unique (ai_run_id),
  constraint sourcing_chat_turns_job_run_key unique (job_run_id),
  constraint sourcing_chat_turns_status_check check (
    status in ('pending', 'processing', 'succeeded', 'failed', 'dead_lettered')
  ),
  constraint sourcing_chat_turns_progress_label_check check (
    progress_label in ('queued', 'drafting_filters')
  ),
  constraint sourcing_chat_turns_message_check check (
    pg_catalog.length(pg_catalog.btrim(member_message)) > 0
    and pg_catalog.length(member_message) <= 4000
  ),
  constraint sourcing_chat_turns_credits_check check (credits_used_milli >= 0),
  constraint sourcing_chat_turns_tool_calls_check check (tool_call_count >= 0),
  constraint sourcing_chat_turns_lock_check check (lock_version >= 0),
  constraint sourcing_chat_turns_error_code_check check (
    error_code is null or error_code in (
      'configuration_unavailable',
      'provider_authentication_failed',
      'provider_credits_exhausted',
      'provider_permission_denied',
      'provider_rate_limited',
      'provider_refused',
      'provider_timeout',
      'provider_unavailable',
      'provider_unknown_failure',
      'sourcing_chat_output_invalid',
      'sourcing_chat_base_stale',
      'workflow_retries_exhausted'
    )
  ),
  -- A succeeded turn always has a reply and never an error; a failed one
  -- always names why and never a version; an open one has completed neither.
  -- `result_version_id` is deliberately absent from the succeeded arm: the
  -- agent leaving the spec unchanged is still a success with nothing appended.
  constraint sourcing_chat_turns_outcome_check check (
    (status = 'succeeded'
      and agent_reply is not null and error_code is null
      and completed_at is not null)
    or (status in ('failed', 'dead_lettered')
      and error_code is not null and result_version_id is null
      and completed_at is not null)
    or (status in ('pending', 'processing')
      and completed_at is null)
  ),
  constraint sourcing_chat_turns_base_strategy_check check (
    base_version_id is null or strategy_id is not null
  )
);

create unique index sourcing_chat_turns_one_active_key
on app.sourcing_chat_turns (active_role_id);

create index sourcing_chat_turns_role_created_idx
on app.sourcing_chat_turns (role_id, created_at desc, id desc);

alter table app.sourcing_chat_turns
  add constraint sourcing_chat_turns_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  add constraint sourcing_chat_turns_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  add constraint sourcing_chat_turns_strategy_fkey
    foreign key (strategy_id) references app.strategies (id) on delete restrict,
  add constraint sourcing_chat_turns_base_version_fkey
    foreign key (base_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id) on delete restrict,
  add constraint sourcing_chat_turns_result_version_fkey
    foreign key (result_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id) on delete restrict,
  add constraint sourcing_chat_turns_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  add constraint sourcing_chat_turns_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  add constraint sourcing_chat_turns_role_brain_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  add constraint sourcing_chat_turns_company_brain_version_fkey
    foreign key (company_brain_version_id)
    references app.company_brain_versions (id) on delete restrict,
  add constraint sourcing_chat_turns_creator_fkey
    foreign key (created_by_member_id) references app.members (id)
    on delete restrict;

comment on table app.sourcing_chat_turns is
  'One sourcing chat message and the agent''s answer to it: a durable request against exact Role and Company Brain versions, ending in a stored spec (possibly unchanged) or a named failure.';

comment on column app.sourcing_chat_turns.strategy_id is
  'Null until a strategy root exists for this Role. Set at request time when one already does, and by complete_sourcing_chat_turn the moment this turn creates one.';

comment on column app.sourcing_chat_turns.base_version_id is
  'The version this turn was asked to change, captured at request time. A late completion compares it against the strategy''s current pointer to detect a stale base.';

comment on column app.sourcing_chat_turns.result_version_id is
  'The version this turn appended, or null when the agent left the spec unchanged -- a success with nothing new to point at.';

-- ---------------------------------------------------------------------------
-- The prompt and its schema are stored rows, not constants
-- ---------------------------------------------------------------------------

do $prompt_seed$
declare
  expected_schema jsonb := $schema${"type":"object","additionalProperties":false,"required":["spec","reply"],"properties":{"spec":{"type":"object","properties":{"filters":{"maxItems":40,"type":"array","items":{"type":"object","properties":{"companyIds":{"anyOf":[{"maxItems":50,"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},{"type":"null"}]},"field":{"type":"string","enum":["current_title","past_title","any_title","headline","profile_summary","skill","education_field_of_study","current_company_industry","past_company_industry","any_company_industry","person_city","person_region","person_country","current_seniority","past_seniority","any_seniority","current_function","past_function","any_function","years_of_experience","current_company_headcount","past_company_headcount","current_company_tenure_years","current_role_tenure_months","past_role_ended_within","profile_updated_within","person_location_radius","recently_changed_jobs","open_to_work","current_company","past_company"]},"max":{"anyOf":[{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991},{"type":"null"}]},"min":{"anyOf":[{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991},{"type":"null"}]},"mode":{"type":"string","enum":["include","exclude"]},"radiusKm":{"anyOf":[{"type":"number"},{"type":"null"}]},"values":{"anyOf":[{"maxItems":25,"type":"array","items":{"type":"string"}},{"type":"null"}]}},"required":["companyIds","field","max","min","mode","radiusKm","values"],"additionalProperties":false}},"ranking":{"maxItems":12,"type":"array","items":{"type":"object","properties":{"kind":{"type":"string","enum":["signal","judgement"]},"signal":{"anyOf":[{"type":"string","enum":["company_set","title_match","promotion_velocity","tenure_stability","experience_fit","school_set","job_change_recency"]},{"type":"null"}]},"text":{"anyOf":[{"type":"string","minLength":1,"maxLength":500},{"type":"null"}]},"weight":{"type":"string","enum":["high","medium","low"]}},"required":["kind","signal","text","weight"],"additionalProperties":false}},"sort":{"type":"string","enum":["stable","recently_updated","recently_changed_jobs","latest_role_start","longest_company_tenure"]}},"required":["filters","ranking","sort"],"additionalProperties":false},"reply":{"type":"string","minLength":1,"maxLength":4000}}}$schema$::jsonb;
  expected_prompt text := $prompt$This prompt is a placeholder. F4 (PRO-254) replaces it with the real
sourcing chat agent's instructions -- grounding rules, the Role and Company
Brain context, and the closed search-spec vocabulary. F3 answers every
message with a canned, provider-free agent and never sends this template
anywhere.$prompt$;
  expected_schema_hash text;
  expected_prompt_hash text;
  existing app.ai_prompt_versions%rowtype;
begin
  expected_schema_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(expected_schema::text, 'UTF8'), 'sha256'
    ), 'hex'
  );
  expected_prompt_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(expected_prompt, 'UTF8'), 'sha256'
    ), 'hex'
  );

  select prompt_row.* into existing
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'sourcing_chat_turn'
    and prompt_row.version_number = 1;

  if existing.id is not null then
    if existing.provider <> 'openai'
      or existing.model_default <> 'gpt-5.6-luna'
      or existing.output_schema_json <> expected_schema
      or existing.schema_hash <> expected_schema_hash
      or pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(existing.prompt_template, 'UTF8'), 'sha256'
        ), 'hex'
      ) <> expected_prompt_hash
      or existing.activated_at is null
      or existing.retired_at is not null then
      raise exception using errcode = '23514',
        message = 'Sourcing chat turn prompt version 1 conflicts with the reviewed seed.';
    end if;
  else
    insert into app.ai_prompt_versions (
      id, capability, version_number, provider, model_default,
      prompt_template, output_schema_json, schema_hash, activated_at
    ) values (
      'c7000000-0000-4000-8000-000000000001'::uuid,
      'sourcing_chat_turn', 1, 'openai', 'gpt-5.6-luna',
      expected_prompt, expected_schema, expected_schema_hash,
      pg_catalog.transaction_timestamp()
    );
  end if;
end
$prompt_seed$;

-- ---------------------------------------------------------------------------
-- Requesting a turn
-- ---------------------------------------------------------------------------

-- Writes the turn, the job run, the AI run and the outbox row in one
-- transaction and contacts no provider. Neither Brain is a source-of-truth
-- gate the way the campaign copy draft door treats them: the Role Brain must
-- be approved-and-current, exactly as the Sourcing tab already re-checks for
-- a human edit, but the Company Brain is carried when present and simply
-- absent otherwise -- the fake agent needs neither, and F4's real one grounds
-- against whatever exists rather than waiting on it.
create function private.request_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_message text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  turn_id uuid,
  job_id uuid,
  ai_run_id uuid,
  outbox_event_id uuid,
  strategy_id uuid,
  role_id uuid,
  company_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  active_turn_id uuid;
  active_turn_job_run_id uuid;
  active_turn_ai_run_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  request_hash text;
  new_turn_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_ai_run_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null
    or p_message is null
    or pg_catalog.btrim(p_message) = ''
    or pg_catalog.length(p_message) > 4000
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, role_record.company_id,
      false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  -- Re-checked here rather than trusted from the chat's own lock, following
  -- `save_sourcing_strategy_edit`: approval fails closed at the door.
  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  -- Carried when present; a Company still being researched is not a refusal
  -- here the way it is for campaign copy, because neither the fake agent nor
  -- F4's grounded one requires it before answering.
  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'sourcing_chat_turn'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;

  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'message', p_message,
          'roleBrainVersionId', role_brain_version_id,
          'companyBrainVersionId', company_brain_version_id,
          'promptVersionId', prompt_record.id
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_chat_turn:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_chat_turn:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'aiRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      (idempotency_record.response_json ->> 'strategyId')::uuid,
      role_record.id,
      company_record.id,
      true;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
  for update;

  select turn_row.id, turn_row.job_run_id, turn_row.ai_run_id,
    job_row.status, job_row.lease_expires_at,
    coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_turn_id, active_turn_job_run_id, active_turn_ai_run_id,
    active_job_status, active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_chat_turns as turn_row
  join app.job_runs as job_row on job_row.id = turn_row.job_run_id
  where turn_row.role_id = role_record.id
    and turn_row.status in ('pending', 'processing')
  for update of turn_row, job_row;

  if active_turn_id is not null then
    -- A claimed job is in flight while its lease is live. An unclaimed one is
    -- in flight for one lease horizon from the moment it was queued or last
    -- released: the after-commit wake and the dispatcher's one-minute sweep
    -- both land well inside that window, so a younger pending job is only
    -- waiting its turn, not stuck.
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'turn_in_flight'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, strategy_record.id, role_record.id,
        company_record.id, false;
      return;
    end if;

    -- The lease expired (claimed once, with no retry budget left to reclaim
    -- it) or the job outlived a whole lease horizon without ever being
    -- claimed. Neither will make progress on its own, so it is dead-lettered
    -- here rather than left to occupy the one-active-turn slot forever.
    update app.job_runs as job_row
    set status = 'dead_lettered'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_turn_job_run_id;

    update app.ai_runs as ai_row
    set status = 'dead_lettered'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = coalesce(ai_row.error_code, 'workflow_retries_exhausted'),
      error_detail = null
    where ai_row.id = active_turn_ai_run_id
      and ai_row.status in ('pending'::app.work_status, 'processing'::app.work_status);

    update app.sourcing_chat_turns as turn_row
    set status = 'dead_lettered',
      error_code = 'workflow_retries_exhausted',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = active_turn_id;
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json
  ) values (
    new_ai_run_id,
    'sourcing_chat_turn',
    prompt_record.id,
    prompt_record.provider,
    prompt_record.model_default,
    'pending'::app.work_status,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'roleBrainVersionId', role_brain_version_id,
      'companyBrainVersionId', company_brain_version_id,
      'promptVersionId', prompt_record.id,
      'schemaVersion', 1
    )
  );

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id,
    'respond-sourcing-chat-v1',
    'interactive',
    'sourcing_chat_turn',
    new_turn_id,
    'pending'::app.work_status,
    1,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'turnId', new_turn_id,
      'aiRunId', new_ai_run_id,
      'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_chat_turns (
    id, role_id, company_id, strategy_id, member_message, status,
    progress_label, base_version_id, ai_run_id, job_run_id,
    role_brain_version_id, company_brain_version_id, correlation_id,
    created_by_member_id
  ) values (
    new_turn_id,
    role_record.id,
    company_record.id,
    strategy_record.id,
    p_message,
    'pending',
    'queued',
    strategy_record.current_version_id,
    new_ai_run_id,
    new_job_id,
    role_brain_version_id,
    company_brain_version_id,
    p_correlation_id,
    p_actor_member_id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id,
    'sourcing_chat_turn',
    new_turn_id,
    'provena/sourcing-chat.turn.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-chat.turn.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  -- The message is a client-confidential search request; the audit records
  -- that a turn exists and never the words the Member typed.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_requested',
    'sourcing_chat_turn',
    new_turn_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set
    status = 'completed',
    resource_type = 'sourcing_chat_turn',
    resource_id = new_turn_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id,
      'strategyId', strategy_record.id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_turn_id, new_job_id, new_ai_run_id,
    new_outbox_id, strategy_record.id, role_record.id, company_record.id,
    false;
end
$function$;

comment on function private.request_sourcing_chat_turn(
  uuid, uuid, uuid, text, text, uuid
) is
  'Send a sourcing chat message: writes the turn, its AI run, its job run and one outbox row atomically, and contacts no provider. Recovers a job whose lease expired, or that sat unclaimed for longer than one lease horizon, in the same transaction, so a stuck turn never blocks a Member from trying again.';

-- ---------------------------------------------------------------------------
-- Claiming a turn
-- ---------------------------------------------------------------------------

-- Worker-only. A 180-second lease, longer than any provider-free agent needs,
-- fenced by an exact claim token following `claim_campaign_copy_draft`
-- (20260908022000:341-451). It returns one row per Brain source line, the way
-- the campaign copy claim does, and re-derives the base spec from the current
-- strategy version rather than trusting anything carried on the turn beyond
-- the pointer.
create function private.claim_sourcing_chat_turn(p_job_id uuid)
returns table (
  outcome text,
  job_id uuid,
  turn_id uuid,
  ai_run_id uuid,
  claim_token uuid,
  lease_expires_at timestamptz,
  role_id uuid,
  company_id uuid,
  strategy_id uuid,
  member_message text,
  base_version_id uuid,
  base_spec jsonb,
  role_title text,
  company_name text,
  prompt_version_id uuid,
  provider text,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  schema_version integer,
  source_kind text,
  source_ordinal integer,
  source_section text,
  source_text text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '180 seconds';
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-sourcing-chat-v1'
    and job_row.subject_type = 'sourcing_chat_turn'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::integer,
      null::text, null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'already_completed'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::timestamptz, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb,
      null::integer, null::text, null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, job_record.lease_expires_at, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb,
      null::integer, null::text, null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status then
    -- The lease is null or expired: reclaim from a crashed or duplicate
    -- attempt, following `claim_campaign_copy_draft`.
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    job_record.status := 'pending'::app.work_status;
  end if;

  if job_record.status <> 'pending'::app.work_status then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::integer,
      null::text, null::integer, null::text, null::text;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
    and turn_row.status in ('pending', 'processing')
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = turn_record.ai_run_id
    and ai_row.status = 'pending'::app.work_status
  for update;

  if turn_record.id is null or ai_record.id is null then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::integer,
      null::text, null::integer, null::text, null::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(ai_row.started_at, pg_catalog.transaction_timestamp()),
    error_code = null,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'processing',
    progress_label = 'drafting_filters',
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  return query
  select
    'claimed'::text,
    job_record.id,
    turn_record.id,
    ai_record.id,
    new_claim_token,
    new_lease_expires_at,
    turn_record.role_id,
    turn_record.company_id,
    turn_record.strategy_id,
    turn_record.member_message,
    turn_record.base_version_id,
    version_row.filters_json,
    role_row.title,
    company_row.name,
    prompt_row.id,
    prompt_row.provider,
    ai_record.model,
    prompt_row.prompt_template,
    prompt_row.output_schema_json,
    1,
    source_row.source_kind,
    source_row.source_ordinal,
    source_row.source_section,
    source_row.source_text
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.ai_prompt_versions as prompt_row
    on prompt_row.id = ai_record.prompt_version_id
  left join app.strategy_versions as version_row
    on version_row.id = turn_record.base_version_id
  left join lateral (
    select
      'role_brain'::text as source_kind,
      item_row.ordinal as source_ordinal,
      item_row.section as source_section,
      item_row.display_text as source_text
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = turn_record.role_brain_version_id
    union all
    select
      'company_brain'::text,
      item_row.ordinal,
      item_row.section,
      item_row.display_text
    from app.company_brain_items as item_row
    where turn_record.company_brain_version_id is not null
      and item_row.company_brain_version_id = turn_record.company_brain_version_id
  ) as source_row on true
  where role_row.id = turn_record.role_id
    and company_row.id = turn_record.company_id;
end
$function$;

comment on function private.claim_sourcing_chat_turn(uuid) is
  'Worker-only claim: a 180-second leased, claim-token-fenced attempt to answer one chat turn. Returns one row per Brain source line, the way the campaign copy claim does.';

-- ---------------------------------------------------------------------------
-- Completing a turn
-- ---------------------------------------------------------------------------

-- Fenced by the exact claim token and a live lease. Locks `app.strategies`
-- for the Role before deciding: a current pointer that has moved since this
-- turn's base is a stale base, byte-identical jsonb to the base is a success
-- with nothing appended, and anything else creates the root when none exists
-- and appends one immutable `prompt_generated` version.
create function private.complete_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_spec jsonb,
  p_agent_reply text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_output_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_cost_minor integer
)
returns table (
  outcome text,
  turn_id uuid,
  strategy_id uuid,
  result_version_id uuid,
  version_number integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  strategy_record app.strategies%rowtype;
  base_spec jsonb;
  is_unchanged boolean;
  target_strategy_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
begin
  if p_job_id is null or p_ai_run_id is null
    or pg_catalog.jsonb_typeof(p_spec) <> 'object'
    or p_agent_reply is null or pg_catalog.btrim(p_agent_reply) = ''
    or pg_catalog.length(p_agent_reply) > 4000
    or p_filters_display_text is null
    or pg_catalog.btrim(p_filters_display_text) = ''
    or pg_catalog.length(p_filters_display_text) > 20000
    or p_criteria_display_text is null
    or pg_catalog.btrim(p_criteria_display_text) = ''
    or pg_catalog.length(p_criteria_display_text) > 20000
    or pg_catalog.jsonb_typeof(p_output_json) <> 'object'
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
  then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::integer;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = p_job_id
  for update;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'replayed'::text, turn_record.id,
      turn_record.strategy_id, turn_record.result_version_id,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = turn_record.result_version_id);
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  if turn_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or turn_record.status <> 'processing'
  then
    return query select 'not_found'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = turn_record.role_id
  for update;

  if strategy_record.current_version_id
      is distinct from turn_record.base_version_id
  then
    update app.job_runs as job_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', claim_token = null,
      lease_expires_at = null
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', error_detail = null
    where ai_row.id = p_ai_run_id;
    update app.sourcing_chat_turns as turn_row set status = 'failed',
      error_code = 'sourcing_chat_base_stale',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;
    return query select 'stale'::text, turn_record.id, strategy_record.id,
      null::uuid, null::integer;
    return;
  end if;

  select version_row.filters_json into base_spec
  from app.strategy_versions as version_row
  where version_row.id = turn_record.base_version_id;

  is_unchanged := turn_record.base_version_id is not null
    and base_spec = p_spec;

  if is_unchanged then
    update app.ai_runs as ai_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      output_json = p_output_json,
      output_schema_version = 1,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      cost_minor = p_cost_minor
    where ai_row.id = p_ai_run_id;

    update app.job_runs as job_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null, claim_token = null, lease_expires_at = null
    where job_row.id = job_record.id;

    update app.sourcing_chat_turns as turn_row
    set status = 'succeeded',
      agent_reply = p_agent_reply,
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;

    return query select 'unchanged'::text, turn_record.id,
      strategy_record.id, null::uuid,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = strategy_record.current_version_id);
    return;
  end if;

  if strategy_record.id is null then
    target_strategy_id := pg_catalog.gen_random_uuid();
    insert into app.strategies (id, role_id)
    values (target_strategy_id, turn_record.role_id);
  else
    target_strategy_id := strategy_record.id;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = target_strategy_id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    ai_run_id, created_by_member_id
  ) values (
    new_version_id,
    target_strategy_id,
    new_version_number,
    turn_record.base_version_id,
    'prompt_generated'::app.strategy_version_source,
    turn_record.role_brain_version_id,
    turn_record.company_brain_version_id,
    p_spec,
    p_filters_display_text,
    p_criteria_display_text,
    turn_record.member_message,
    p_ai_run_id,
    turn_record.created_by_member_id
  );

  update app.strategies as strategy_row
  set
    current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = target_strategy_id;

  update app.ai_runs as ai_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    output_json = p_output_json,
    output_schema_version = 1,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    cost_minor = p_cost_minor
  where ai_row.id = p_ai_run_id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null, claim_token = null, lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'strategyId', target_strategy_id,
      'versionId', new_version_id,
      'versionNumber', new_version_number
    )
  where job_row.id = job_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'succeeded',
    agent_reply = p_agent_reply,
    strategy_id = target_strategy_id,
    result_version_id = new_version_id,
    completed_at = pg_catalog.transaction_timestamp(),
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  -- The spec is client-confidential; the audit records that a version exists
  -- and never what it filters for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_completed',
    'strategy_version',
    new_version_id,
    'system'::app.actor_kind,
    null,
    turn_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', turn_record.base_version_id
    ),
    pg_catalog.jsonb_build_object(
      'turnId', turn_record.id,
      'strategyId', target_strategy_id,
      'versionNumber', new_version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'completed'::text, turn_record.id, target_strategy_id,
    new_version_id, new_version_number;
end
$function$;

comment on function private.complete_sourcing_chat_turn(
  uuid, uuid, uuid, jsonb, text, text, text, jsonb, integer, integer, integer
) is
  'Settles one chat turn: a stale base fails as sourcing_chat_base_stale with the strategy untouched, a byte-identical spec succeeds with nothing appended, and anything else creates the root when none exists and appends one prompt_generated version.';

-- ---------------------------------------------------------------------------
-- Failing and dead-lettering a turn
-- ---------------------------------------------------------------------------

-- A retryable failure returns the job to pending so the worker's own
-- `onFailure` (there is no Inngest retry budget) dead-letters it in the same
-- delivery; a terminal one records the named code on all three rows.
create function private.fail_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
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
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
begin
  if p_job_id is null or p_ai_run_id is null or p_retryable is null
    or p_error_code not in (
      'configuration_unavailable',
      'provider_authentication_failed',
      'provider_credits_exhausted',
      'provider_permission_denied',
      'provider_rate_limited',
      'provider_refused',
      'provider_timeout',
      'provider_unavailable',
      'provider_unknown_failure',
      'sourcing_chat_output_invalid'
    ) then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn failure input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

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

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.id = turn_record.ai_run_id
  for update;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or turn_record.status in ('succeeded', 'failed', 'dead_lettered') then
    return query select 'replayed'::text;
    return;
  end if;

  if turn_record.id is null or ai_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or turn_record.status <> 'processing'
    or ai_record.status <> 'processing'::app.work_status then
    return query select 'not_found'::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = case
      when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status
    end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = case
      when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status
    end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    error_code = p_error_code,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = case when p_retryable then 'processing' else 'failed' end,
    error_code = case when p_retryable then null else p_error_code end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  return query select 'failed'::text;
end
$function$;

comment on function private.fail_sourcing_chat_turn(
  uuid, uuid, uuid, text, boolean
) is
  'Records a named, allow-listed failure. A retryable one leaves the job pending for the worker''s own failure handler to dead-letter, since respond-sourcing-chat-v1 carries no Inngest retry budget.';

-- The sole writer of `workflow_retries_exhausted`, run from the worker's
-- `onFailure` and by the request door's own lazy recovery.
create function private.dead_letter_sourcing_chat_turn(p_job_id uuid)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-sourcing-chat-v1'
    and job_row.subject_type = 'sourcing_chat_turn'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
  for update;

  update app.job_runs as job_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = 'workflow_retries_exhausted',
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_id;

  update app.ai_runs as ai_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    error_code = coalesce(ai_row.error_code, 'workflow_retries_exhausted'),
    error_detail = null
  where ai_row.id = turn_record.ai_run_id
    and ai_row.status in ('pending'::app.work_status, 'processing'::app.work_status);

  update app.sourcing_chat_turns as turn_row
  set status = 'dead_lettered',
    error_code = 'workflow_retries_exhausted',
    completed_at = pg_catalog.transaction_timestamp(),
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id
    and turn_row.status in ('pending', 'processing');

  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

comment on function private.dead_letter_sourcing_chat_turn(uuid) is
  'Terminalizes a chat turn whose worker delivery is exhausted. Idempotent: replays a job that already settled and waits on a genuinely live lease instead of racing it.';

-- ---------------------------------------------------------------------------
-- Reading a Role's strategy now includes its chat turns
-- ---------------------------------------------------------------------------

drop function private.load_sourcing_workspace(uuid, uuid, uuid);

create function private.load_sourcing_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_brain_approved boolean,
  strategy_id uuid,
  lock_version bigint,
  current_version_id uuid,
  latest_approved_version_id uuid,
  current_version_json jsonb,
  turns_json jsonb,
  latest_run_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  -- Archived reads read-only, so the join does not exclude an archived Role
  -- the way `load_campaign_sequence`'s does.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.role_id = p_role_id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    null::jsonb;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read: the Role''s current strategy version, or an honest empty state when no root exists yet, plus its newest twenty chat turns oldest-first. The latest run is F6''s placeholder.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

alter table app.sourcing_chat_turns enable row level security;

revoke all privileges on table app.sourcing_chat_turns
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant select on table app.sourcing_chat_turns to provena_backup;

create policy sourcing_chat_turns_backup_select
on app.sourcing_chat_turns as permissive for select
to provena_backup using (true);

revoke all privileges on function
  private.load_sourcing_workspace(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_sourcing_workspace(uuid, uuid, uuid)
to provena_web;

revoke all privileges on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid),
  private.claim_sourcing_chat_turn(uuid),
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, integer, integer, integer
  ),
  private.fail_sourcing_chat_turn(uuid, uuid, uuid, text, boolean),
  private.dead_letter_sourcing_chat_turn(uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid)
to provena_web;

grant execute on function
  private.claim_sourcing_chat_turn(uuid),
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, integer, integer, integer
  ),
  private.fail_sourcing_chat_turn(uuid, uuid, uuid, text, boolean),
  private.dead_letter_sourcing_chat_turn(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260918000000', '20260917042941', null);

reset search_path;
reset role;

commit;
