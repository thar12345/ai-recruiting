begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- S4 (PRO-304) part 1: bundled clarifying questions and a paid sample
-- estimate before a checklist scan spends anything. `app.sourcing_chat_turns`
-- gains three columns: `questions_json` (a bundle of up to three questions
-- the agent asked instead of guessing), `answers_json` (a Member's answers to
-- an earlier bundle, already resolved to {questionId, prompt, optionId,
-- label} so nothing downstream needs to re-join back to the turn that asked
-- them), and `estimate_json` (the checklist evaluator's own read of a
-- 100-person sample, persisted so the Sourcing tab's chat bubble and Run card
-- both read one stored fact). A turn is either an answer to a previous
-- bundle or the turn presenting a fresh one -- never both.
--
-- `request_sourcing_chat_turn` gains an 8-arg overload
-- (`p_question_turn_id`, `p_answers`) that validates the answers against the
-- Role's newest turn's own stored questions before composing `member_message`
-- itself from the stored prompts and chosen labels, so the browser can never
-- spoof what a Member "said". The 6-arg signature is now a thin wrapper.
--
-- `claim_sourcing_chat_turn` is dropped and recreated (worker-only, its
-- return shape grows): `recent_turns_json` entries gain `questions`/
-- `answers`, and the claim itself gains `answers_json` (this turn's own,
-- already resolved) and `base_version_estimated` (whether the exact base
-- version this turn now stands on has already been estimated by an earlier
-- turn, so the estimate tool can refuse a redundant spend on an unchanged
-- spec).
--
-- `complete_sourcing_chat_turn` gains a 16-arg overload adding `p_questions`
-- (requires a null spec) and `p_estimate` (requires a non-null spec); the
-- 14-arg signature is now a thin wrapper passing both null. A turn already
-- carrying `answers_json` from its own request may not also receive
-- `questions_json` at completion -- the mutual-exclusivity check refuses
-- that combination the same way every other malformed-input combination
-- already refuses here.
--
-- `company_facts_claim_job` widens its accepted job type so the estimate
-- tool's company-facts snapshot fetches (never history, which still needs a
-- `runId`) can be admitted from a `respond-sourcing-chat-v1` job exactly like
-- an `execute-sourcing-scan-v1` one.
--
-- `record_sourcing_chat_turn_progress` widens its label vocabulary with
-- `estimating`, and `load_sourcing_workspace` widens each turn with
-- `questions`/`answers`/`estimate` plus a new top-level `latestEstimateJson`:
-- the newest estimate whose turn produced the current version, or whose
-- unchanged turn was based on it.
-- ---------------------------------------------------------------------------

alter table app.sourcing_chat_turns
  add column questions_json jsonb null,
  add column answers_json jsonb null,
  add column estimate_json jsonb null;

alter table app.sourcing_chat_turns
  add constraint sourcing_chat_turns_questions_check check (
    questions_json is null
    or (
      pg_catalog.jsonb_typeof(questions_json) = 'array'
      and pg_catalog.jsonb_array_length(questions_json) between 1 and 3
    )
  ),
  add constraint sourcing_chat_turns_answers_check check (
    answers_json is null
    or (
      pg_catalog.jsonb_typeof(answers_json) = 'array'
      and pg_catalog.jsonb_array_length(answers_json) between 1 and 3
    )
  ),
  add constraint sourcing_chat_turns_estimate_check check (
    estimate_json is null
    or (
      pg_catalog.jsonb_typeof(estimate_json) = 'object'
      and pg_catalog.octet_length(
        pg_catalog.convert_to(estimate_json::text, 'UTF8')
      ) <= 8000
    )
  ),
  add constraint sourcing_chat_turns_questions_answers_check check (
    questions_json is null or answers_json is null
  );

comment on column app.sourcing_chat_turns.questions_json is
  'S4 (PRO-304). A bundle of up to three questions this turn''s agent asked instead of guessing, or null. Mutually exclusive with answers_json on the same row: a turn either presents a fresh bundle or answers an earlier one.';
comment on column app.sourcing_chat_turns.answers_json is
  'S4 (PRO-304). This turn''s answers to an earlier bundle, resolved to {questionId, prompt, optionId, label} at request time from the stored question turn -- never trusted from the browser. Null for an ordinary message.';
comment on column app.sourcing_chat_turns.estimate_json is
  'S4 (PRO-304). The checklist evaluator''s read of a 100-person sample against this turn''s saved spec, persisted only when the narrowed spec that was actually saved matches the estimated one. Null for a legacy spec, a question-only turn, or a turn that never estimated.';

alter table app.sourcing_chat_turns
  drop constraint sourcing_chat_turns_progress_label_check,
  add constraint sourcing_chat_turns_progress_label_check check (
    progress_label = any (array[
      'queued', 'drafting_filters', 'looking_up', 'exploring_values',
      'finding_companies', 'previewing_people', 'estimating'
    ])
  );

-- ---------------------------------------------------------------------------
-- 1. request_sourcing_chat_turn: 8-arg overload answering a question bundle.
-- ---------------------------------------------------------------------------

create function private.request_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_message text,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_question_turn_id uuid,
  p_answers jsonb
)
returns table(
  outcome text, turn_id uuid, job_id uuid, ai_run_id uuid,
  outbox_event_id uuid, strategy_id uuid, role_id uuid, company_id uuid,
  was_replayed boolean
)
language plpgsql
security definer
set search_path to ''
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
  role_brain_checksum text;
  company_brain_version_id uuid;
  company_brain_checksum text;
  request_hash text;
  new_turn_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_ai_run_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  -- S4 (PRO-304): resolving an answer to a previous question bundle.
  question_turn_record app.sourcing_chat_turns%rowtype;
  newest_turn_id uuid;
  question_count integer;
  resolved_answers jsonb;
  composed_message text;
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
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_question_turn_id is null) <> (p_answers is null)
    or (p_message is not null and pg_catalog.length(p_message) > 4000)
    or (
      p_question_turn_id is null
      and (p_message is null or pg_catalog.btrim(p_message) = '')
    )
    or (
      p_answers is not null
      and (
        pg_catalog.jsonb_typeof(p_answers) <> 'array'
        or pg_catalog.jsonb_array_length(p_answers) < 1
        or pg_catalog.jsonb_array_length(p_answers) > 3
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where pg_catalog.jsonb_typeof(answer_row.value) <> 'object'
            or (
              select pg_catalog.count(*)
              from pg_catalog.jsonb_object_keys(answer_row.value)
            ) <> 2
            or not (answer_row.value ?& array['questionId', 'optionId'])
        )
      )
    )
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
  -- `save_sourcing_strategy_edit`: approval fails closed at the door. The
  -- content checksum travels with the version id so the completed turn's
  -- `ai_run_sources` row records exactly what the agent was asked against.
  select brain_row.current_version_id, version_row.content_checksum
  into role_brain_version_id, role_brain_checksum
  from app.role_brains as brain_row
  join app.role_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.role_id = role_record.id
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share of brain_row, version_row;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  -- Carried when present; a Company still being researched is not a refusal
  -- here the way it is for campaign copy, because neither this door nor the
  -- agent it feeds requires it before answering.
  select brain_row.current_version_id, version_row.content_checksum
  into company_brain_version_id, company_brain_checksum
  from app.company_brains as brain_row
  join app.company_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.company_id = company_record.id;

  -- S4 (PRO-304): an answer to a question bundle must name the Role's exact
  -- newest turn, that turn must have actually asked something and succeeded,
  -- and every one of its questions must be answered exactly once with one of
  -- its own options -- checked before the prompt/idempotency doors below,
  -- since a stale or malformed answer is refused the same way regardless of
  -- prompt availability.
  if p_question_turn_id is not null then
    select turn_row.* into question_turn_record
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = p_question_turn_id
      and turn_row.role_id = role_record.id
    for share;

    select newest_row.id into newest_turn_id
    from app.sourcing_chat_turns as newest_row
    where newest_row.role_id = role_record.id
    order by newest_row.created_at desc, newest_row.id desc
    limit 1;

    if question_turn_record.id is null
      or question_turn_record.status <> 'succeeded'
      or question_turn_record.questions_json is null
      or newest_turn_id is distinct from question_turn_record.id
    then
      return query select 'question_turn_stale'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    question_count := pg_catalog.jsonb_array_length(
      question_turn_record.questions_json
    );

    -- Every answer names a real question; every question is named exactly
    -- once; every named option belongs to its own question.
    if pg_catalog.jsonb_array_length(p_answers) <> question_count
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
        )
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(
          question_turn_record.questions_json
        ) as question_row(value)
        where (
          select pg_catalog.count(*)
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where answer_row.value ->> 'questionId' = question_row.value ->> 'id'
        ) <> 1
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value),
          pg_catalog.jsonb_array_elements(
            question_row.value -> 'options'
          ) as option_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
            and option_row.value ->> 'id' = answer_row.value ->> 'optionId'
        )
      )
    then
      return query select 'answers_invalid'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    select
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'questionId', question_row.value ->> 'id',
          'prompt', question_row.value ->> 'prompt',
          'optionId', answer_row.value ->> 'optionId',
          'label', option_row.value ->> 'label'
        )
        order by question_row.ordinality
      ),
      pg_catalog.string_agg(
        pg_catalog.format(
          '%s: %s', question_row.value ->> 'prompt', option_row.value ->> 'label'
        ),
        E'\n'
        order by question_row.ordinality
      )
    into resolved_answers, composed_message
    from pg_catalog.jsonb_array_elements(question_turn_record.questions_json)
      with ordinality as question_row(value, ordinality)
    join pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
      on answer_row.value ->> 'questionId' = question_row.value ->> 'id'
    join pg_catalog.jsonb_array_elements(
      question_row.value -> 'options'
    ) as option_row(value)
      on option_row.value ->> 'id' = answer_row.value ->> 'optionId';

    if p_message is null or pg_catalog.btrim(p_message) = '' then
      p_message := composed_message;
    end if;
  end if;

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
      'schemaVersion', 5
    )
  );

  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  )
  values (
    new_ai_run_id, 0, 'role_brain_version', role_brain_version_id,
    role_brain_checksum, 'role_brain_version'
  );

  if company_brain_version_id is not null then
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
    ) values (
      new_ai_run_id, 1, 'company_brain_version', company_brain_version_id,
      company_brain_checksum, 'company_brain_version'
    );
  end if;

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
    created_by_member_id, answers_json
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
    p_actor_member_id,
    resolved_answers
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
  -- that a turn exists and never the words the Member typed or answered.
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
  uuid, uuid, uuid, text, text, uuid, uuid, jsonb
) is
  'S4 (PRO-304). The 8-arg overload: p_question_turn_id/p_answers answer the Role''s exact newest turn''s question bundle. The answers must cover every question exactly once with one of its own options, or this refuses answers_invalid; a question turn that is stale (superseded, unanswered past the Role''s newest turn, not succeeded, or carrying no questions) refuses question_turn_stale. member_message is composed here from the stored prompts and chosen labels whenever p_message is blank, so the browser cannot spoof it; answers_json stores the same resolved {questionId, prompt, optionId, label} shape. Everything else -- Role Brain approval, idempotency, turn_in_flight reclaim -- is unchanged from the 6-arg door.';

create or replace function private.request_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_message text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table(
  outcome text, turn_id uuid, job_id uuid, ai_run_id uuid,
  outbox_event_id uuid, strategy_id uuid, role_id uuid, company_id uuid,
  was_replayed boolean
)
language sql
security definer
set search_path to ''
as $function$
  select * from private.request_sourcing_chat_turn(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_message,
    p_idempotency_key, p_correlation_id, null::uuid, null::jsonb
  );
$function$;

comment on function private.request_sourcing_chat_turn(
  uuid, uuid, uuid, text, text, uuid
) is
  'Rolling-compatibility wrapper over the 8-arg door, passing null for p_question_turn_id/p_answers -- an ordinary chat message, never an answer to a question bundle.';

revoke all privileges on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb),
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb),
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 2. claim_sourcing_chat_turn: drop and recreate -- the return shape grows
--    answers_json and base_version_estimated, and recent_turns_json entries
--    gain questions/answers. schema_version becomes the literal 5.
-- ---------------------------------------------------------------------------

drop function private.claim_sourcing_chat_turn(uuid);

create function private.claim_sourcing_chat_turn(p_job_id uuid)
returns table(
  outcome text, job_id uuid, turn_id uuid, ai_run_id uuid, claim_token uuid,
  lease_expires_at timestamptz, role_id uuid, company_id uuid,
  strategy_id uuid, member_message text, base_version_id uuid,
  base_spec jsonb, role_title text, company_name text, prompt_version_id uuid,
  provider text, model text, prompt_template text, output_schema_json jsonb,
  reasoning_effort text, schema_version integer, recent_turns_json jsonb,
  answers_json jsonb, base_version_estimated boolean, source_kind text,
  source_ordinal integer, source_section text, source_text text
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '180 seconds';
  is_base_estimated boolean;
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
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'already_completed'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::timestamptz, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, job_record.lease_expires_at, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text;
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
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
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
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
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

  -- S4 (PRO-304): whether the exact base version this turn now stands on has
  -- already been estimated by an earlier turn -- the estimate tool refuses a
  -- redundant spend on a narrowed spec that deep-equals this same base.
  select exists (
    select 1
    from app.sourcing_chat_turns as estimated_row
    where estimated_row.role_id = turn_record.role_id
      and estimated_row.estimate_json is not null
      and (
        estimated_row.result_version_id = turn_record.base_version_id
        or (
          estimated_row.result_version_id is null
          and estimated_row.base_version_id = turn_record.base_version_id
        )
      )
  ) into is_base_estimated;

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
    prompt_row.reasoning_effort,
    5,
    recent_turns_row.recent_turns_json,
    turn_record.answers_json,
    is_base_estimated,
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
  cross join lateral (
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'memberMessage', recent_row.member_message,
          'agentReply', recent_row.agent_reply,
          'questions', recent_row.questions_json,
          'answers', recent_row.answers_json
        )
        order by recent_row.created_at, recent_row.id
      ),
      '[]'::jsonb
    ) as recent_turns_json
    from (
      select older_turn.member_message, older_turn.agent_reply,
        older_turn.questions_json, older_turn.answers_json,
        older_turn.created_at, older_turn.id
      from app.sourcing_chat_turns as older_turn
      where older_turn.role_id = turn_record.role_id
        and older_turn.status = 'succeeded'
        and (older_turn.created_at, older_turn.id)
          < (turn_record.created_at, turn_record.id)
      order by older_turn.created_at desc, older_turn.id desc
      limit 10
    ) as recent_row
  ) as recent_turns_row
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
  'Worker-only. S4 (PRO-304): the return shape grows answers_json (this turn''s own, already resolved) and base_version_estimated (whether the exact base version this turn now stands on has already been estimated); recent_turns_json entries gain questions/answers. schema_version becomes the literal 5.';

grant execute on function private.claim_sourcing_chat_turn(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 3. complete_sourcing_chat_turn: 16-arg overload adding p_questions
--    (requires a null spec) and p_estimate (requires a non-null spec).
-- ---------------------------------------------------------------------------

create function private.complete_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_spec jsonb,
  p_agent_reply text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_assumptions jsonb,
  p_output_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_cost_minor integer,
  p_preview jsonb,
  p_web_sources jsonb,
  p_questions jsonb,
  p_estimate jsonb
)
returns table(
  outcome text, turn_id uuid, strategy_id uuid, result_version_id uuid,
  version_number integer
)
language plpgsql
security definer
set search_path to ''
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
    or (p_spec is not null and pg_catalog.jsonb_typeof(p_spec) <> 'object')
    or p_agent_reply is null or pg_catalog.btrim(p_agent_reply) = ''
    or pg_catalog.length(p_agent_reply) > 4000
    or (p_spec is not null and (
      p_filters_display_text is null
      or pg_catalog.btrim(p_filters_display_text) = ''
      or pg_catalog.length(p_filters_display_text) > 20000
    ))
    or (p_spec is null and p_filters_display_text is not null)
    or (p_spec is not null and (
      p_criteria_display_text is null
      or pg_catalog.btrim(p_criteria_display_text) = ''
      or pg_catalog.length(p_criteria_display_text) > 20000
    ))
    or (p_spec is null and p_criteria_display_text is not null)
    or p_assumptions is null
    or pg_catalog.jsonb_typeof(p_assumptions) <> 'array'
    or pg_catalog.jsonb_array_length(p_assumptions) > 8
    or pg_catalog.jsonb_typeof(p_output_json) <> 'object'
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
    -- F9 (PRO-259): a preview is never persisted for a question-only turn,
    -- and its own shape is the same bound the column check holds.
    or (p_spec is null and p_preview is not null)
    or (p_preview is not null and (
      pg_catalog.jsonb_typeof(p_preview) <> 'object'
      or not (p_preview ? 'samples')
      or pg_catalog.jsonb_typeof(p_preview -> 'samples') <> 'array'
      or pg_catalog.jsonb_array_length(p_preview -> 'samples') > 5
    ))
    -- F12 (PRO-262): every consulted web source is a code-normalized,
    -- already-safe {url, title} pair -- re-checked here rather than trusted
    -- from the worker, exactly like preview_json above.
    or p_web_sources is null
    or pg_catalog.jsonb_typeof(p_web_sources) <> 'array'
    or pg_catalog.jsonb_array_length(p_web_sources) > 10
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_web_sources) as source_row(value)
      where pg_catalog.jsonb_typeof(source_row.value) <> 'object'
        or (select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(source_row.value)) <> 2
        or not (source_row.value ?& array['url', 'title'])
        or pg_catalog.jsonb_typeof(source_row.value -> 'url') <> 'string'
        or not private.company_brain_source_url_is_safe(
          source_row.value ->> 'url'
        )
        or (
          pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'null'
          and (
            pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'string'
            or pg_catalog.btrim(source_row.value ->> 'title') = ''
            or pg_catalog.length(source_row.value ->> 'title') > 300
          )
        )
    )
    -- S4 (PRO-304): a question bundle is only ever offered on a null-spec
    -- turn, and an estimate is only ever persisted for one that saved a spec.
    or (p_spec is not null and p_questions is not null)
    or (p_questions is not null and (
      pg_catalog.jsonb_typeof(p_questions) <> 'array'
      or pg_catalog.jsonb_array_length(p_questions) < 1
      or pg_catalog.jsonb_array_length(p_questions) > 3
    ))
    or (p_spec is null and p_estimate is not null)
    or (p_estimate is not null and (
      pg_catalog.jsonb_typeof(p_estimate) <> 'object'
      or pg_catalog.octet_length(
        pg_catalog.convert_to(p_estimate::text, 'UTF8')
      ) > 8000
    ))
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

  -- S4 (PRO-304): a turn already carrying its own answers to an earlier
  -- bundle may not also present a fresh one -- the table's own mutual-
  -- exclusivity check would refuse the write; refused here first as an
  -- ordinary invalid-input failure rather than a raw constraint violation.
  if p_questions is not null and turn_record.answers_json is not null then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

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

  -- A clarifying question (`p_spec is null`) is a valid answer that changes
  -- nothing, and is valid even with no base version -- no strategy root is
  -- created for a first turn that only asked a question back.
  is_unchanged := p_spec is null
    or (turn_record.base_version_id is not null and base_spec = p_spec);

  if is_unchanged then
    update app.ai_runs as ai_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      output_json = p_output_json,
      output_schema_version = 5,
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
      assumptions_json = p_assumptions,
      preview_json = p_preview,
      web_sources_json = p_web_sources,
      questions_json = p_questions,
      estimate_json = p_estimate,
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
    output_schema_version = 5,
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
    assumptions_json = p_assumptions,
    preview_json = p_preview,
    web_sources_json = p_web_sources,
    questions_json = p_questions,
    estimate_json = p_estimate,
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
  uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
  integer, jsonb, jsonb, jsonb, jsonb
) is
  'S4 (PRO-304). The 16-arg overload: p_questions (requires a null p_spec) and p_estimate (requires a non-null p_spec) persist alongside the same completion the 14-arg door already runs. A turn carrying its own answers_json from request time refuses a non-null p_questions -- a turn is either an answer to a previous bundle or the one presenting a fresh one, never both. output_schema_version becomes the literal 5.';

create or replace function private.complete_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_spec jsonb,
  p_agent_reply text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_assumptions jsonb,
  p_output_json jsonb,
  p_input_token_count integer,
  p_output_token_count integer,
  p_cost_minor integer,
  p_preview jsonb,
  p_web_sources jsonb
)
returns table(
  outcome text, turn_id uuid, strategy_id uuid, result_version_id uuid,
  version_number integer
)
language sql
security definer
set search_path to ''
as $function$
  select * from private.complete_sourcing_chat_turn(
    p_job_id, p_ai_run_id, p_claim_token, p_spec, p_agent_reply,
    p_filters_display_text, p_criteria_display_text, p_assumptions,
    p_output_json, p_input_token_count, p_output_token_count, p_cost_minor,
    p_preview, p_web_sources, null::jsonb, null::jsonb
  );
$function$;

comment on function private.complete_sourcing_chat_turn(
  uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
  integer, jsonb, jsonb
) is
  'Rolling-compatibility wrapper over the 16-arg door, passing null for p_questions/p_estimate.';

revoke all privileges on function
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
    integer, jsonb, jsonb, jsonb, jsonb
  ),
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
    integer, jsonb, jsonb
  )
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
    integer, jsonb, jsonb, jsonb, jsonb
  ),
  private.complete_sourcing_chat_turn(
    uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer,
    integer, jsonb, jsonb
  )
to provena_worker;

-- ---------------------------------------------------------------------------
-- 4. company_facts_claim_job: also accepts a processing
--    respond-sourcing-chat-v1 job. History reservation still needs a runId,
--    so a chat job can only ever reserve snapshots.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.company_facts_claim_job(p_job_id uuid, p_claim_token uuid)
 RETURNS app.job_runs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare job_record app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return null;
  end if;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type in ('execute-sourcing-scan-v1', 'respond-sourcing-chat-v1')
  for share;
  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
    or job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;
  return job_record;
end
$function$;

comment on function private.company_facts_claim_job(uuid, uuid) is
  'S4 (PRO-304): also accepts a processing respond-sourcing-chat-v1 job, so the estimate tool''s company-facts snapshot fetches can be admitted the same way a checklist scan page''s already are. History reservation still needs a runId, so a chat job can only ever reserve snapshot kind.';

-- ---------------------------------------------------------------------------
-- 5. record_sourcing_chat_turn_progress: widen the label vocabulary with
--    estimating.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.record_sourcing_chat_turn_progress(p_job_id uuid, p_claim_token uuid, p_progress_label text, p_progress_detail text, p_tool_call_count integer, p_credits_used_milli integer)
 RETURNS TABLE(outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
begin
  if p_job_id is null or p_claim_token is null
    or p_progress_label not in (
      'drafting_filters', 'looking_up', 'exploring_values',
      'finding_companies', 'previewing_people', 'estimating'
    )
    or (p_progress_label = 'looking_up' and (
      p_progress_detail is null
      or pg_catalog.btrim(p_progress_detail) = ''
      or pg_catalog.length(p_progress_detail) > 120
      or p_progress_detail ~ '[[:cntrl:]]'
    ))
    or (p_progress_label <> 'looking_up' and p_progress_detail is not null)
    or p_tool_call_count is null or p_tool_call_count < 0 or p_tool_call_count > 8
    or p_credits_used_milli is null or p_credits_used_milli < 0
  then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn progress input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'not_found'::text;
    return;
  end if;

  if job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
  for update;

  if turn_record.id is null or turn_record.status <> 'processing' then
    return query select 'not_found'::text;
    return;
  end if;

  update app.sourcing_chat_turns as turn_row
  set progress_label = p_progress_label,
    progress_detail = p_progress_detail,
    tool_call_count = greatest(turn_row.tool_call_count, p_tool_call_count),
    credits_used_milli = greatest(
      turn_row.credits_used_milli, p_credits_used_milli
    ),
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  return query select 'recorded'::text;
end
$function$;

comment on function private.record_sourcing_chat_turn_progress(
  uuid, uuid, text, text, integer, integer
) is
  'Worker-only. S4 (PRO-304) widens the progress label vocabulary with estimating (no detail, like previewing_people).';

-- ---------------------------------------------------------------------------
-- 6. load_sourcing_workspace: drop and recreate -- the return shape grows a
--    new top-level latest_estimate_json column, so CREATE OR REPLACE cannot
--    apply (`cannot change return type of existing function`). Each turn also
--    gains questions/answers/estimate. latest_estimate_json holds the newest
--    estimate whose turn produced the current version, or whose unchanged
--    turn was based on it.
-- ---------------------------------------------------------------------------

drop function private.load_sourcing_workspace(uuid, uuid, uuid);

create function private.load_sourcing_workspace(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
 RETURNS TABLE(outcome text, role_brain_approved boolean, strategy_id uuid, lock_version bigint, current_version_id uuid, latest_approved_version_id uuid, current_version_json jsonb, turns_json jsonb, latest_run_json jsonb, approval_json jsonb, run_active boolean, latest_estimate_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
  latest_estimate jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb;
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
        'progressDetail', turn_row.progress_detail,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'preview', turn_row.preview_json,
        'webSources', turn_row.web_sources_json,
        'questions', turn_row.questions_json,
        'answers', turn_row.answers_json,
        'estimate', turn_row.estimate_json,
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

  active_run := exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  );

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at,
    'requestedMatchCount', run_row.requested_match_count,
    'scannedCount', run_row.scanned_count,
    'matchCount', run_row.match_count,
    'nearMissCount', run_row.near_miss_count,
    'hiddenCount', run_row.hidden_count,
    'poolTotalCount', run_row.pool_total_count,
    'creditsUsedMilli', run_row.credits_used_milli,
    'companyCreditsUsedMilli', run_row.company_credits_used_milli,
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    'requirementPassCounts', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
      )
      from (
        select (element.value ->> 'id') as requirement_id,
          pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
        from app.sourcing_run_pages as page_row,
          pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
        where page_row.sourcing_run_id = run_row.id
          and page_row.status = 'persisted'
        group by element.value ->> 'id'
      ) as agg
    ), '[]'::jsonb)
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id;

  -- S4 (PRO-304): the newest estimate whose turn produced the current
  -- version, or whose unchanged turn was based on it.
  if strategy_record.current_version_id is not null then
    select estimate_row.estimate_json into latest_estimate
    from app.sourcing_chat_turns as estimate_row
    where estimate_row.role_id = p_role_id
      and estimate_row.estimate_json is not null
      and (
        estimate_row.result_version_id = strategy_record.current_version_id
        or (
          estimate_row.result_version_id is null
          and estimate_row.base_version_id = strategy_record.current_version_id
        )
      )
    order by estimate_row.created_at desc, estimate_row.id desc
    limit 1;
  end if;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run, latest_estimate;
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

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run, latest_estimate;
end
$function$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'The Sourcing tab''s read. S4 (PRO-304) widens each turn with questions/answers/estimate and adds latest_estimate_json: the newest estimate whose turn produced the current version, or whose unchanged turn was based on it.';

grant execute on function private.load_sourcing_workspace(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260928000000', '20260928000000', null);

reset search_path;
reset role;

commit;
