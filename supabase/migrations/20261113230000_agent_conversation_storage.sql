begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- Reliance check: everything below points at objects that must already exist.
-- ---------------------------------------------------------------------------

do $check$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
      and constraint_row.conname = 'roles_company_id_id_key'
      and constraint_row.contype = 'u'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.ai_prompt_versions'::pg_catalog.regclass
      and constraint_row.conname = 'ai_prompt_versions_id_provider_key'
      and constraint_row.contype = 'u'
  ) or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regprocedure('extensions.digest(bytea,text)') is null then
    raise exception 'Agent conversation storage prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Usage ledger: an agent turn may make up to 16 tool calls
-- ---------------------------------------------------------------------------

alter table app.ai_runs drop constraint ai_runs_tool_call_count_check;
alter table app.ai_runs add constraint ai_runs_tool_call_count_check check (
  tool_call_count >= 0
  and (
    capability = 'company_brain_generation' and output_schema_version = 3
    or capability = 'agent_chat_turn' and tool_call_count <= 16
    or tool_call_count <= 4
  )
);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table app.agent_conversations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  owner_member_id uuid not null,
  title text,
  title_source text,
  company_id uuid,
  role_id uuid,
  focus_source text,
  visibility text not null default 'private',
  archived_at timestamptz,
  archived_by_member_id uuid,
  last_activity_at timestamptz not null default pg_catalog.transaction_timestamp(),
  last_viewed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  attention_at timestamptz,
  last_ordinal integer not null default 0,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint agent_conversations_pkey primary key (id),
  constraint agent_conversations_owner_fkey
    foreign key (owner_member_id) references app.members (id) on delete restrict,
  constraint agent_conversations_archived_by_fkey
    foreign key (archived_by_member_id) references app.members (id) on delete restrict,
  constraint agent_conversations_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint agent_conversations_role_fkey
    foreign key (company_id, role_id) references app.roles (company_id, id) on delete restrict,
  constraint agent_conversations_title_check check (
    title is null
    or (title = pg_catalog.btrim(title) and pg_catalog.char_length(title) between 1 and 120)
  ),
  constraint agent_conversations_title_source_check check (
    (title is null and title_source is null)
    or (title is not null and title_source in ('agent', 'member'))
  ),
  constraint agent_conversations_focus_scope_check check (
    role_id is null or company_id is not null
  ),
  constraint agent_conversations_focus_source_check check (
    (company_id is null and focus_source is null)
    or (company_id is not null and focus_source in ('member', 'agent'))
  ),
  constraint agent_conversations_visibility_check check (
    visibility in ('private', 'link')
  ),
  constraint agent_conversations_archive_check check (
    (archived_at is null) = (archived_by_member_id is null)
  ),
  constraint agent_conversations_last_ordinal_check check (last_ordinal >= 0),
  constraint agent_conversations_lock_version_check check (lock_version >= 0)
);

comment on table app.agent_conversations is
  'One chat between a Member and the agent. Written only by the private.*_agent_* doors; read by the owner, and by any active Member when visibility is link. Contains personal data: the title and, through the child tables, anything a Member or a tool said about a candidate.';
comment on column app.agent_conversations.title_source is
  'Who set the title. A member title is never overwritten by an agent rename.';
comment on column app.agent_conversations.company_id is
  'Optional Company the chat is about. With role_id it forms the focus, set by the Member or proposed by the agent (focus_source).';
comment on column app.agent_conversations.visibility is
  'private: only the owner can read it. link: any active Member can read it; only the owner can change or continue it.';
comment on column app.agent_conversations.last_activity_at is
  'Moves on a request, a settled turn and a stop. It orders the conversation lists.';
comment on column app.agent_conversations.attention_at is
  'When a turn last finished without the owner watching (complete, fail or interrupt). Unread means attention_at is after last_viewed_at.';
comment on column app.agent_conversations.last_ordinal is
  'The last position handed out. Messages and tool calls of one conversation share this counter, so their ordinals interleave without gaps. Advanced only under the conversation row lock.';
comment on column app.agent_conversations.lock_version is
  'Compare-and-set counter for title, archive, focus and visibility changes. Activity and viewing never move it.';

create index agent_conversations_owner_activity_idx
  on app.agent_conversations (owner_member_id, archived_at, last_activity_at desc, id desc);
create index agent_conversations_owner_unread_idx
  on app.agent_conversations (owner_member_id)
  where attention_at > last_viewed_at;
create index agent_conversations_focus_idx
  on app.agent_conversations (company_id, role_id);

create table app.agent_turns (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  sequence integer not null,
  requested_by_member_id uuid not null,
  idempotency_key uuid not null,
  request_hash text not null,
  retry_of_turn_id uuid,
  status text not null default 'running',
  active_conversation_id uuid generated always as (
    case when status = 'running' then conversation_id end
  ) stored,
  runner_token uuid,
  lease_expires_at timestamptz,
  stop_requested_at timestamptz,
  prompt_version_id uuid not null,
  provider text not null,
  model text not null,
  ai_run_id uuid not null,
  step_count smallint not null default 0,
  tool_call_count smallint not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_micro_usd bigint default 0,
  error_code text,
  correlation_id uuid not null,
  started_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint agent_turns_pkey primary key (id),
  constraint agent_turns_id_conversation_key unique (id, conversation_id),
  constraint agent_turns_conversation_sequence_key unique (conversation_id, sequence),
  constraint agent_turns_member_idempotency_key unique (requested_by_member_id, idempotency_key),
  constraint agent_turns_ai_run_key unique (ai_run_id),
  constraint agent_turns_conversation_fkey
    foreign key (conversation_id) references app.agent_conversations (id) on delete restrict,
  constraint agent_turns_requested_by_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint agent_turns_retry_fkey
    foreign key (retry_of_turn_id, conversation_id)
    references app.agent_turns (id, conversation_id) on delete restrict,
  constraint agent_turns_prompt_version_fkey
    foreign key (prompt_version_id, provider)
    references app.ai_prompt_versions (id, provider) on delete restrict,
  constraint agent_turns_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint agent_turns_sequence_check check (sequence > 0),
  constraint agent_turns_status_check check (
    status in ('running', 'succeeded', 'failed', 'cancelled', 'interrupted')
  ),
  constraint agent_turns_request_hash_check check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint agent_turns_usage_check check (
    step_count between 0 and 8
    and tool_call_count between 0 and 16
    and input_tokens >= 0
    and output_tokens >= 0
    and (cost_micro_usd is null or cost_micro_usd >= 0)
  ),
  constraint agent_turns_error_code_check check (
    error_code is null or error_code in (
      'provider_authentication_failed',
      'provider_rate_limited',
      'provider_refused',
      'provider_timeout',
      'provider_unavailable',
      'provider_unknown_failure',
      'model_output_invalid',
      'turn_deadline_exceeded',
      'configuration_unavailable',
      'context_too_large'
    )
  ),
  constraint agent_turns_lifecycle_check check (
    (
      status = 'running'
      and runner_token is not null
      and lease_expires_at is not null
      and completed_at is null
    )
    or (
      status <> 'running'
      and runner_token is null
      and lease_expires_at is null
      and completed_at is not null
    )
  ),
  constraint agent_turns_error_status_check check (
    (error_code is not null) = (status = 'failed')
  ),
  constraint agent_turns_stop_check check (
    stop_requested_at is null or status = 'cancelled'
  )
);

comment on table app.agent_turns is
  'One request to the agent and its answer. The row is the fence for the streaming runner: only the holder of runner_token may write the turn, its messages and its tool calls, and only until lease_expires_at. Written only by the private.*_agent_* doors.';
comment on column app.agent_turns.sequence is
  'Position of the turn in its conversation, from 1.';
comment on column app.agent_turns.idempotency_key is
  'Client key for the request, unique per Member. The same key and request_hash replays the turn; the same key with another hash is refused. Kept forever, so a reused key never reaches a raw unique violation.';
comment on column app.agent_turns.request_hash is
  'SHA-256 of the normalized request (conversation, text, focus, retry target).';
comment on column app.agent_turns.retry_of_turn_id is
  'The failed, interrupted or cancelled latest turn this turn answers again. A retry does not add a second Member message.';
comment on column app.agent_turns.active_conversation_id is
  'The conversation while the turn is running, else null. Its unique index is the one-running-turn-per-conversation rule; a stored generated column rather than a partial index so the Prisma projection stays correct (PRO-92).';
comment on column app.agent_turns.runner_token is
  'Fence for the runner. Set at request, cleared when the turn settles, is stopped or is interrupted, so a late write from a gone runner is refused as stale.';
comment on column app.agent_turns.lease_expires_at is
  'Fixed at request (the route maximum plus 30 seconds) and never extended. After it passes, the next touch of the conversation marks the turn interrupted.';
comment on column app.agent_turns.cost_micro_usd is
  'Sum of the final steps'' costs in millionths of a US dollar. Starts at 0 and becomes null once any step reported no cost; it is never estimated.';
comment on column app.agent_turns.error_code is
  'Closed list of failure causes, set only on failed turns. An interrupted turn carries turn_interrupted on its ai_runs row only.';

create unique index agent_turns_one_running_key
  on app.agent_turns (active_conversation_id);
create index agent_turns_member_started_idx
  on app.agent_turns (requested_by_member_id, started_at desc);

create table app.agent_messages (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  turn_id uuid not null,
  ordinal integer not null,
  step_index smallint,
  author text not null,
  text text not null,
  display_json jsonb,
  provider_state_json jsonb,
  status text not null default 'complete',
  search_tsv tsvector generated always as (
    case when author = 'member' then
      pg_catalog.to_tsvector('pg_catalog.simple'::pg_catalog.regconfig, text)
    end
  ) stored,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint agent_messages_pkey primary key (id),
  constraint agent_messages_conversation_ordinal_key unique (conversation_id, ordinal),
  constraint agent_messages_turn_step_key unique (turn_id, step_index),
  constraint agent_messages_turn_fkey
    foreign key (turn_id, conversation_id)
    references app.agent_turns (id, conversation_id) on delete restrict,
  constraint agent_messages_ordinal_check check (ordinal > 0),
  constraint agent_messages_author_check check (
    author in ('member', 'assistant', 'system')
  ),
  constraint agent_messages_status_check check (
    status in ('streaming', 'complete', 'cancelled')
    and (author = 'assistant' or status = 'complete')
  ),
  constraint agent_messages_step_check check (
    (author = 'assistant') = (step_index is not null)
    and (step_index is null or step_index between 0 and 7)
  ),
  constraint agent_messages_text_check check (
    pg_catalog.char_length(text) <= 20000
    and (author <> 'member' or pg_catalog.char_length(text) between 1 and 8000)
    and (author <> 'system' or pg_catalog.char_length(text) >= 1)
  ),
  constraint agent_messages_payload_check check (
    (
      display_json is null
      or (author = 'assistant' and pg_catalog.octet_length(display_json::text) <= 32768)
    )
    and (
      provider_state_json is null
      or (author = 'assistant' and pg_catalog.octet_length(provider_state_json::text) <= 65536)
    )
  )
);

comment on table app.agent_messages is
  'The visible lines of a conversation: the Member''s words, the assistant''s answer step by step, and system notes. Written only by the private.*_agent_* doors. text can name candidates, so it is personal data.';
comment on column app.agent_messages.ordinal is
  'Position in the conversation, shared with agent_tool_calls.ordinal.';
comment on column app.agent_messages.step_index is
  'Which model step of the turn wrote this assistant message; null for Member and system messages.';
comment on column app.agent_messages.text is
  'The line''s words. An assistant step may be empty: a model step that only called tools still records its usage, step count and provider state.';
comment on column app.agent_messages.display_json is
  'Optional structured rendering for the chat (cards, links), assistant only, at most 32 KiB.';
comment on column app.agent_messages.provider_state_json is
  'Provider conversation state the runner replays on a later turn, assistant only, at most 64 KiB. Never returned by a read door and never logged.';
comment on column app.agent_messages.status is
  'streaming while the step is still being written, complete when it ended, cancelled when the turn was stopped, failed or interrupted (the text written so far is kept).';
comment on column app.agent_messages.search_tsv is
  'Search vector of a Member message. Assistant text and tool results are deliberately not searchable.';

create index agent_messages_search_idx on app.agent_messages using gin (search_tsv);

create table app.agent_tool_calls (
  id uuid not null,
  conversation_id uuid not null,
  turn_id uuid not null,
  ordinal integer not null,
  provider_call_id text not null,
  tool_name text not null,
  tool_version integer not null,
  tier text not null,
  input_json jsonb not null,
  result_kind text,
  result_json jsonb,
  model_result_json jsonb,
  status text not null default 'running',
  outcome_reason text,
  personal_data text not null default 'none',
  subject_person_ids uuid[] not null default '{}',
  started_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint agent_tool_calls_pkey primary key (id),
  constraint agent_tool_calls_conversation_ordinal_key unique (conversation_id, ordinal),
  constraint agent_tool_calls_turn_provider_call_key unique (turn_id, provider_call_id),
  constraint agent_tool_calls_turn_fkey
    foreign key (turn_id, conversation_id)
    references app.agent_turns (id, conversation_id) on delete restrict,
  constraint agent_tool_calls_ordinal_check check (ordinal > 0),
  constraint agent_tool_calls_provider_call_check check (
    pg_catalog.char_length(provider_call_id) between 1 and 255
  ),
  constraint agent_tool_calls_tool_check check (
    tool_name ~ '^[a-z][a-z0-9_]{2,63}$'
    and tool_version > 0
    and tier in (
      'read', 'ai_work', 'internal_edit', 'stop', 'spend', 'reach_people',
      'hard_to_undo', 'candidate_decision'
    )
  ),
  constraint agent_tool_calls_payload_check check (
    pg_catalog.octet_length(input_json::text) <= 16384
    and (result_kind is null or result_kind ~ '^[a-z][a-z0-9_]{2,63}$')
    and (result_json is null or pg_catalog.octet_length(result_json::text) <= 262144)
    and (model_result_json is null or pg_catalog.octet_length(model_result_json::text) <= 4096)
  ),
  constraint agent_tool_calls_status_check check (
    status in ('running', 'ok', 'proposed', 'conflict', 'refused', 'unavailable', 'cancelled')
    and (outcome_reason is null or outcome_reason ~ '^[a-z][a-z0-9_]{0,63}$')
  ),
  constraint agent_tool_calls_lifecycle_check check (
    (status = 'running') = (completed_at is null)
  ),
  constraint agent_tool_calls_result_check check (
    status not in ('ok', 'proposed')
    or (result_kind is not null and result_json is not null and model_result_json is not null)
  ),
  constraint agent_tool_calls_personal_data_check check (
    personal_data in ('none', 'candidate', 'contact')
    and pg_catalog.cardinality(subject_person_ids) <= 500
  )
);

comment on table app.agent_tool_calls is
  'One tool the agent called during a turn: its input, its result for the screen and the trimmed result the model saw. Written only by the private.*_agent_* doors. input_json, result_json and model_result_json can hold candidate and contact snapshots, so they are personal data; subject_person_ids names the people they concern.';
comment on column app.agent_tool_calls.id is
  'Supplied by the runner and also the tool call''s idempotency key: beginning the same id with the same payload replays, with another payload it is refused.';
comment on column app.agent_tool_calls.ordinal is
  'Position in the conversation, shared with agent_messages.ordinal.';
comment on column app.agent_tool_calls.provider_call_id is
  'The model provider''s own id for the call, unique within the turn.';
comment on column app.agent_tool_calls.tier is
  'The tool contract''s risk tier, copied so a read can show what kind of action ran.';
comment on column app.agent_tool_calls.result_json is
  'The full result the screen renders, at most 256 KiB.';
comment on column app.agent_tool_calls.model_result_json is
  'The trimmed projection of the result that was sent back to the model, at most 4 KiB.';
comment on column app.agent_tool_calls.personal_data is
  'What kind of personal data the call touched: none, candidate or contact.';
comment on column app.agent_tool_calls.subject_person_ids is
  'People the call''s snapshots concern, so a retention or erasure job can find and redact them.';

create index agent_tool_calls_subject_people_idx
  on app.agent_tool_calls using gin (subject_person_ids);

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'agent_conversations', 'agent_turns', 'agent_messages', 'agent_tool_calls'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- Internal helpers (no grant). Callers hold the conversation row lock.
-- ---------------------------------------------------------------------------

create function private.close_agent_turn(
  p_turn_id uuid, p_status text, p_error_code text, p_run_error_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  turn_record app.agent_turns%rowtype;
  closed_at timestamptz := pg_catalog.transaction_timestamp();
begin
  update app.agent_turns as turn_row
  set status = p_status,
    runner_token = null,
    lease_expires_at = null,
    completed_at = closed_at,
    error_code = p_error_code,
    stop_requested_at = case when p_status = 'cancelled' then closed_at end
  where turn_row.id = p_turn_id
  returning turn_row.* into turn_record;

  update app.agent_messages as message_row
  set status = case when p_status = 'succeeded' then 'complete' else 'cancelled' end,
    updated_at = closed_at
  where message_row.turn_id = p_turn_id
    and message_row.status = 'streaming';

  update app.agent_tool_calls as tool_row
  set status = 'cancelled',
    outcome_reason = case p_status
      when 'cancelled' then 'turn_stopped'
      when 'interrupted' then 'turn_interrupted'
      else 'turn_failed'
    end,
    completed_at = closed_at
  where tool_row.turn_id = p_turn_id
    and tool_row.status = 'running';

  update app.ai_runs as run_row
  set status = case p_status
      when 'succeeded' then 'succeeded'
      when 'cancelled' then 'cancelled'
      else 'failed'
    end::app.work_status,
    error_code = case when p_status in ('failed', 'interrupted') then p_run_error_code end,
    input_token_count = turn_record.input_tokens,
    output_token_count = turn_record.output_tokens,
    total_token_count = turn_record.input_tokens + turn_record.output_tokens,
    cost_minor = case
      when turn_record.cost_micro_usd is null then 0
      else pg_catalog.ceil(turn_record.cost_micro_usd::numeric / 10000)::bigint
    end,
    cost_calculation_status = case
      when turn_record.cost_micro_usd is null then 'unknown' else 'calculated'
    end,
    usage_measurement_status = case
      when turn_record.step_count = 0 then 'unknown' else 'reported'
    end,
    tool_call_count = turn_record.tool_call_count,
    completed_at = closed_at
  where run_row.id = turn_record.ai_run_id;

  update app.agent_conversations as conversation_row
  set last_activity_at = closed_at,
    attention_at = case when p_status = 'cancelled' then conversation_row.attention_at else closed_at end,
    updated_at = closed_at
  where conversation_row.id = turn_record.conversation_id;
end
$function$;

create function private.interrupt_expired_agent_turns(p_conversation_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  expired_turn_id uuid;
begin
  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
  for no key update;

  for expired_turn_id in
    select turn_row.id
    from app.agent_turns as turn_row
    where turn_row.conversation_id = p_conversation_id
      and turn_row.status = 'running'
      and turn_row.lease_expires_at <= pg_catalog.transaction_timestamp()
    order by turn_row.sequence
    for update
  loop
    perform private.close_agent_turn(
      expired_turn_id, 'interrupted', null, 'turn_interrupted'
    );
  end loop;
end
$function$;

comment on function private.close_agent_turn(uuid, text, text, text) is
  'Internal: settles a running turn in one place for complete, fail, stop and interrupt. Sets the status, clears the runner fence, closes streaming messages and running tool calls, finishes the ai_runs row with the turn''s usage and moves the conversation''s activity and attention. The caller holds the conversation and turn locks. No grant.';
comment on function private.interrupt_expired_agent_turns(uuid) is
  'Internal: under the conversation row lock, marks every running turn of the conversation whose lease has passed as interrupted. Called by request, stop, archive, load and every runner door. No grant.';

-- ---------------------------------------------------------------------------
-- Turn doors
-- ---------------------------------------------------------------------------

create function private.request_agent_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_message_text text,
  p_focus_company_id uuid,
  p_focus_role_id uuid,
  p_idempotency_key uuid,
  p_retry_of_turn_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  conversation_id uuid,
  turn_id uuid,
  turn_sequence integer,
  turn_status text,
  runner_token uuid,
  lease_expires_at timestamptz,
  prompt_version_id uuid,
  provider text,
  model text,
  reasoning_effort text,
  prompt_template text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  normalized_text text;
  command_hash text;
  existing_turn app.agent_turns%rowtype;
  latest_turn app.agent_turns%rowtype;
  conversation_record app.agent_conversations%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  conversation_value uuid;
  running_count integer;
  recent_count integer;
  new_turn_id uuid := pg_catalog.gen_random_uuid();
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_token uuid := pg_catalog.gen_random_uuid();
  new_sequence integer;
  new_lease timestamptz := pg_catalog.transaction_timestamp() + interval '330 seconds';
  member_ordinal integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  normalized_text := pg_catalog.btrim(
    pg_catalog.normalize(p_message_text, 'NFC'), E' \t\r\n');
  if p_idempotency_key is null or p_correlation_id is null
    or (p_message_text is null) = (p_retry_of_turn_id is null)
    or (p_retry_of_turn_id is not null and p_conversation_id is null)
    or (p_focus_role_id is not null and p_focus_company_id is null)
    or (p_message_text is not null
      and pg_catalog.char_length(normalized_text) not between 1 and 8000)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  -- One request at a time per Member makes the replay check, the running-turn
  -- limit and the request-rate limit hold under concurrency.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'agent_turn.member:' || p_actor_member_id::text, 0));

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'request_agent_turn',
      'actorMemberId', p_actor_member_id,
      'conversationId', p_conversation_id,
      'text', normalized_text,
      'focusCompanyId', p_focus_company_id,
      'focusRoleId', p_focus_role_id,
      'retryOfTurnId', p_retry_of_turn_id)::text,
    'UTF8'), 'sha256'), 'hex');

  select turn_row.* into existing_turn
  from app.agent_turns as turn_row
  where turn_row.requested_by_member_id = p_actor_member_id
    and turn_row.idempotency_key = p_idempotency_key;
  if existing_turn.id is not null then
    if existing_turn.request_hash <> command_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
    else
      return query select 'replayed'::text, existing_turn.conversation_id,
        existing_turn.id, existing_turn.sequence, existing_turn.status,
        null::uuid, null::timestamptz, null::uuid, null::text, null::text,
        null::text, null::text;
    end if;
    return;
  end if;

  if p_conversation_id is not null then
    select conversation_row.* into conversation_record
    from app.agent_conversations as conversation_row
    where conversation_row.id = p_conversation_id
      and conversation_row.owner_member_id = p_actor_member_id
    for no key update;
    if conversation_record.id is null then
      return query select 'not_found'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
      return;
    end if;
    if conversation_record.archived_at is not null then
      return query select 'conversation_archived'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
      return;
    end if;

    perform private.interrupt_expired_agent_turns(conversation_record.id);

    if (p_focus_company_id is not null or p_focus_role_id is not null)
      and (p_focus_company_id is distinct from conversation_record.company_id
        or p_focus_role_id is distinct from conversation_record.role_id)
    then
      return query select 'invalid_request'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
      return;
    end if;

    if exists (
      select 1 from app.agent_turns as running_turn
      where running_turn.active_conversation_id = conversation_record.id
    ) then
      return query select 'turn_in_progress'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
      return;
    end if;

    if p_retry_of_turn_id is not null then
      select turn_row.* into latest_turn
      from app.agent_turns as turn_row
      where turn_row.conversation_id = conversation_record.id
      order by turn_row.sequence desc
      limit 1;
      if latest_turn.id is distinct from p_retry_of_turn_id
        or latest_turn.status not in ('failed', 'interrupted', 'cancelled')
      then
        return query select 'retry_not_allowed'::text, null::uuid, null::uuid,
          null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
          null::text, null::text, null::text, null::text;
        return;
      end if;
    end if;
  end if;

  select pg_catalog.count(*)::integer into running_count
  from app.agent_turns as turn_row
  where turn_row.requested_by_member_id = p_actor_member_id
    and turn_row.status = 'running'
    and turn_row.lease_expires_at > now_ts;
  if running_count >= 3 then
    return query select 'member_turn_limit'::text, null::uuid, null::uuid,
      null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  select pg_catalog.count(*)::integer into recent_count
  from app.agent_turns as turn_row
  where turn_row.requested_by_member_id = p_actor_member_id
    and turn_row.started_at > now_ts - interval '10 minutes';
  if recent_count >= 30 then
    return query select 'member_rate_limited'::text, null::uuid, null::uuid,
      null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'agent_chat_turn'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null;
  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text;
    return;
  end if;

  if p_conversation_id is null then
    if p_focus_company_id is not null and not exists (
      select 1
      from app.companies as company_row
      where company_row.id = p_focus_company_id
        and company_row.status = 'active'::app.company_status
        and (p_focus_role_id is null or exists (
          select 1 from app.roles as role_row
          where role_row.id = p_focus_role_id
            and role_row.company_id = company_row.id))
    ) then
      return query select 'focus_not_found'::text, null::uuid, null::uuid,
        null::integer, null::text, null::uuid, null::timestamptz, null::uuid,
        null::text, null::text, null::text, null::text;
      return;
    end if;

    conversation_value := pg_catalog.gen_random_uuid();
    insert into app.agent_conversations (
      id, owner_member_id, company_id, role_id, focus_source,
      last_activity_at, last_viewed_at
    ) values (
      conversation_value, p_actor_member_id, p_focus_company_id,
      p_focus_role_id,
      case when p_focus_company_id is not null then 'member' end,
      now_ts, now_ts
    );
    new_sequence := 1;
  else
    conversation_value := conversation_record.id;
    select coalesce(pg_catalog.max(turn_row.sequence), 0) + 1 into new_sequence
    from app.agent_turns as turn_row
    where turn_row.conversation_id = conversation_value;
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, started_at
  ) values (
    new_run_id, 'agent_chat_turn', prompt_record.id, prompt_record.provider,
    prompt_record.model_default, 'processing'::app.work_status,
    new_turn_id::text,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'turnId', new_turn_id,
      'promptVersionId', prompt_record.id,
      'schemaVersion', 1),
    now_ts
  );

  insert into app.agent_turns (
    id, conversation_id, sequence, requested_by_member_id, idempotency_key,
    request_hash, retry_of_turn_id, status, runner_token, lease_expires_at,
    prompt_version_id, provider, model, ai_run_id, correlation_id, started_at
  ) values (
    new_turn_id, conversation_value, new_sequence, p_actor_member_id,
    p_idempotency_key, command_hash, p_retry_of_turn_id, 'running', new_token,
    new_lease, prompt_record.id, prompt_record.provider,
    prompt_record.model_default, new_run_id, p_correlation_id, now_ts
  );

  if p_retry_of_turn_id is null then
    update app.agent_conversations as conversation_row
    set last_ordinal = conversation_row.last_ordinal + 1
    where conversation_row.id = conversation_value
    returning conversation_row.last_ordinal into member_ordinal;

    insert into app.agent_messages (
      conversation_id, turn_id, ordinal, author, text, status
    ) values (
      conversation_value, new_turn_id, member_ordinal, 'member',
      normalized_text, 'complete'
    );
  end if;

  update app.agent_conversations as conversation_row
  set last_activity_at = now_ts, updated_at = now_ts
  where conversation_row.id = conversation_value;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.turn_requested', 'agent_turn', new_turn_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'turnSequence', new_sequence,
      'newConversation', p_conversation_id is null,
      'retry', p_retry_of_turn_id is not null,
      'promptVersionId', prompt_record.id),
    now_ts
  );

  return query select 'started'::text, conversation_value, new_turn_id,
    new_sequence, 'running'::text, new_token, new_lease, prompt_record.id,
    prompt_record.provider, prompt_record.model_default,
    prompt_record.reasoning_effort, prompt_record.prompt_template;
end
$function$;

create function private.record_agent_turn_step(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_step_index integer,
  p_assistant_text text,
  p_display_json jsonb,
  p_provider_state_json jsonb,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_micro_usd bigint,
  p_final boolean
)
returns table (outcome text, message_id uuid, message_ordinal integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
  message_record app.agent_messages%rowtype;
  step_text text := coalesce(p_assistant_text, '');
  new_ordinal integer;
  new_message_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_step_index is null
    or p_step_index < 0 or p_final is null
    or p_input_tokens is null or p_input_tokens not between 0 and 100000000
    or p_output_tokens is null or p_output_tokens not between 0 and 100000000
    or (p_cost_micro_usd is not null
      and p_cost_micro_usd not between 0 and 1000000000000)
    or pg_catalog.char_length(step_text) > 20000
    or (p_display_json is not null
      and pg_catalog.octet_length(p_display_json::text) > 32768)
    or (p_provider_state_json is not null
      and pg_catalog.octet_length(p_provider_state_json::text) > 65536)
  then
    return query select 'invalid_request'::text, null::uuid, null::integer;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::uuid, null::integer;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::uuid, null::integer;
    return;
  end if;

  if p_step_index > 7 then
    return query select 'limit_reached'::text, null::uuid, null::integer;
    return;
  end if;

  select message_row.* into message_record
  from app.agent_messages as message_row
  where message_row.turn_id = p_turn_id
    and message_row.step_index = p_step_index;

  if message_record.id is null then
    update app.agent_conversations as conversation_row
    set last_ordinal = conversation_row.last_ordinal + 1, updated_at = now_ts
    where conversation_row.id = conversation_value
    returning conversation_row.last_ordinal into new_ordinal;

    new_message_id := pg_catalog.gen_random_uuid();
    insert into app.agent_messages (
      id, conversation_id, turn_id, ordinal, step_index, author, text,
      display_json, provider_state_json, status, created_at, updated_at
    ) values (
      new_message_id, conversation_value, p_turn_id, new_ordinal,
      p_step_index, 'assistant', step_text, p_display_json,
      p_provider_state_json,
      case when p_final then 'complete' else 'streaming' end, now_ts, now_ts
    );
  elsif message_record.status = 'complete' then
    -- A final write that was applied but not acknowledged may be sent again;
    -- anything else cannot reopen a finished step.
    if message_record.text = step_text
      and message_record.display_json is not distinct from p_display_json
      and message_record.provider_state_json is not distinct from p_provider_state_json
      and p_final
    then
      return query select 'recorded'::text, message_record.id, message_record.ordinal;
    else
      return query select 'invalid_request'::text, null::uuid, null::integer;
    end if;
    return;
  else
    new_message_id := message_record.id;
    new_ordinal := message_record.ordinal;
    update app.agent_messages as message_row
    set text = step_text,
      display_json = p_display_json,
      provider_state_json = p_provider_state_json,
      status = case when p_final then 'complete' else 'streaming' end,
      updated_at = now_ts
    where message_row.id = message_record.id;
  end if;

  if p_final then
    update app.agent_turns as turn_row
    set step_count = turn_row.step_count + 1,
      input_tokens = turn_row.input_tokens + p_input_tokens,
      output_tokens = turn_row.output_tokens + p_output_tokens,
      cost_micro_usd = case
        when turn_row.cost_micro_usd is null or p_cost_micro_usd is null then null
        else turn_row.cost_micro_usd + p_cost_micro_usd
      end
    where turn_row.id = p_turn_id;
  end if;

  return query select 'recorded'::text, new_message_id, new_ordinal;
end
$function$;

create function private.begin_agent_tool_call(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_tool_call_id uuid,
  p_provider_call_id text,
  p_tool_name text,
  p_tool_version integer,
  p_tier text,
  p_personal_data text,
  p_input_json jsonb
)
returns table (
  outcome text, tool_call_id uuid, tool_call_ordinal integer, tool_call_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
  tool_record app.agent_tool_calls%rowtype;
  new_ordinal integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::text;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_tool_call_id is null
    or p_provider_call_id is null
    or pg_catalog.char_length(p_provider_call_id) not between 1 and 255
    or p_tool_name is null or p_tool_name !~ '^[a-z][a-z0-9_]{2,63}$'
    or p_tool_version is null or p_tool_version <= 0
    or p_tier is null or p_tier not in (
      'read', 'ai_work', 'internal_edit', 'stop', 'spend', 'reach_people',
      'hard_to_undo', 'candidate_decision')
    or p_personal_data is null
    or p_personal_data not in ('none', 'candidate', 'contact')
    or p_input_json is null
    or pg_catalog.octet_length(p_input_json::text) > 16384
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::uuid, null::integer, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::uuid, null::integer, null::text;
    return;
  end if;

  select tool_row.* into tool_record
  from app.agent_tool_calls as tool_row
  where tool_row.id = p_tool_call_id;
  if tool_record.id is not null then
    if tool_record.turn_id = p_turn_id
      and tool_record.provider_call_id = p_provider_call_id
      and tool_record.tool_name = p_tool_name
      and tool_record.tool_version = p_tool_version
      and tool_record.tier = p_tier
      and tool_record.personal_data = p_personal_data
      and tool_record.input_json = p_input_json
    then
      return query select 'replayed'::text, tool_record.id, tool_record.ordinal,
        tool_record.status;
    else
      return query select 'idempotency_conflict'::text, null::uuid, null::integer,
        null::text;
    end if;
    return;
  end if;

  if exists (
    select 1 from app.agent_tool_calls as tool_row
    where tool_row.turn_id = p_turn_id
      and tool_row.provider_call_id = p_provider_call_id
  ) then
    return query select 'idempotency_conflict'::text, null::uuid, null::integer,
      null::text;
    return;
  end if;

  if turn_record.tool_call_count >= 16 then
    return query select 'limit_reached'::text, null::uuid, null::integer, null::text;
    return;
  end if;

  update app.agent_conversations as conversation_row
  set last_ordinal = conversation_row.last_ordinal + 1, updated_at = now_ts
  where conversation_row.id = conversation_value
  returning conversation_row.last_ordinal into new_ordinal;

  insert into app.agent_tool_calls (
    id, conversation_id, turn_id, ordinal, provider_call_id, tool_name,
    tool_version, tier, input_json, status, personal_data, started_at
  ) values (
    p_tool_call_id, conversation_value, p_turn_id, new_ordinal,
    p_provider_call_id, p_tool_name, p_tool_version, p_tier, p_input_json,
    'running', p_personal_data, now_ts
  );

  update app.agent_turns as turn_row
  set tool_call_count = turn_row.tool_call_count + 1
  where turn_row.id = p_turn_id;

  return query select 'begun'::text, p_tool_call_id, new_ordinal, 'running'::text;
end
$function$;

create function private.settle_agent_tool_call(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_tool_call_id uuid,
  p_status text,
  p_outcome_reason text,
  p_result_kind text,
  p_result_json jsonb,
  p_model_result_json jsonb,
  p_subject_person_ids uuid[]
)
returns table (outcome text, tool_call_id uuid, tool_call_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
  tool_record app.agent_tool_calls%rowtype;
  subjects uuid[] := coalesce(p_subject_person_ids, '{}'::uuid[]);
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_tool_call_id is null
    or p_status is null
    or p_status not in ('ok', 'proposed', 'conflict', 'refused', 'unavailable', 'cancelled')
    or (p_outcome_reason is not null
      and p_outcome_reason !~ '^[a-z][a-z0-9_]{0,63}$')
    or (p_result_kind is not null
      and p_result_kind !~ '^[a-z][a-z0-9_]{2,63}$')
    or (p_result_json is not null
      and pg_catalog.octet_length(p_result_json::text) > 262144)
    or (p_model_result_json is not null
      and pg_catalog.octet_length(p_model_result_json::text) > 4096)
    or (p_status in ('ok', 'proposed')
      and (p_result_kind is null or p_result_json is null
        or p_model_result_json is null))
    or pg_catalog.cardinality(subjects) > 500
    or exists (select 1 from pg_catalog.unnest(subjects) as subject(person_id)
      where subject.person_id is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::uuid, null::text;
    return;
  end if;

  select tool_row.* into tool_record
  from app.agent_tool_calls as tool_row
  where tool_row.id = p_tool_call_id
    and tool_row.turn_id = p_turn_id
  for update;
  if tool_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  if tool_record.status <> 'running' then
    return query select 'already_settled'::text, tool_record.id, tool_record.status;
    return;
  end if;

  update app.agent_tool_calls as tool_row
  set status = p_status,
    outcome_reason = p_outcome_reason,
    result_kind = p_result_kind,
    result_json = p_result_json,
    model_result_json = p_model_result_json,
    subject_person_ids = subjects,
    completed_at = now_ts
  where tool_row.id = p_tool_call_id;

  return query select 'settled'::text, p_tool_call_id, p_status;
end
$function$;

create function private.complete_agent_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid
)
returns table (outcome text, turn_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::text;
    return;
  end if;

  if exists (
    select 1 from app.agent_tool_calls as tool_row
    where tool_row.turn_id = p_turn_id and tool_row.status = 'running'
  ) then
    return query select 'tool_call_open'::text, null::text;
    return;
  end if;

  perform private.close_agent_turn(p_turn_id, 'succeeded', null, null);

  return query select 'completed'::text, 'succeeded'::text;
end
$function$;

create function private.fail_agent_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_error_code text
)
returns table (outcome text, turn_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_error_code is null
    or p_error_code not in (
      'provider_authentication_failed', 'provider_rate_limited',
      'provider_refused', 'provider_timeout', 'provider_unavailable',
      'provider_unknown_failure', 'model_output_invalid',
      'turn_deadline_exceeded', 'configuration_unavailable',
      'context_too_large')
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::text;
    return;
  end if;

  perform private.close_agent_turn(p_turn_id, 'failed', p_error_code, p_error_code);

  return query select 'failed'::text, 'failed'::text;
end
$function$;

create function private.stop_agent_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, turn_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  if p_turn_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  join app.agent_conversations as conversation_row
    on conversation_row.id = turn_row.conversation_id
  where turn_row.id = p_turn_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;

  if turn_record.status = 'cancelled' then
    return query select 'already_stopped'::text, turn_record.status;
    return;
  end if;
  if turn_record.status <> 'running' then
    return query select 'already_settled'::text, turn_record.status;
    return;
  end if;

  perform private.close_agent_turn(p_turn_id, 'cancelled', null, null);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.turn_stopped', 'agent_turn', p_turn_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'turnSequence', turn_record.sequence),
    pg_catalog.transaction_timestamp()
  );

  return query select 'stopped'::text, 'cancelled'::text;
end
$function$;

create function private.load_agent_turn_control(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid
)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  turn_record app.agent_turns%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::timestamptz;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null then
    return query select 'invalid_request'::text, null::timestamptz;
    return;
  end if;

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if turn_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  -- Stop clears the token, so a stopped turn is recognized by its status.
  if turn_record.status = 'cancelled' then
    return query select 'stopped'::text, null::timestamptz;
  elsif turn_record.status = 'running'
    and turn_record.runner_token = p_runner_token
    and turn_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'running'::text, turn_record.lease_expires_at;
  else
    return query select 'stale'::text, null::timestamptz;
  end if;
end
$function$;

-- ---------------------------------------------------------------------------
-- Read doors
-- ---------------------------------------------------------------------------

create function private.load_agent_conversation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_before_ordinal integer,
  p_limit integer
)
returns table (outcome text, conversation_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  is_owner boolean;
  has_more boolean;
  items_json jsonb;
  turns_json jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null or p_limit is null or p_limit not between 1 and 200
    or (p_before_ordinal is not null and p_before_ordinal < 1)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id;
  if conversation_record.id is null
    or (conversation_record.owner_member_id <> p_actor_member_id
      and conversation_record.visibility <> 'link')
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  is_owner := conversation_record.owner_member_id = p_actor_member_id;

  if exists (
    select 1 from app.agent_turns as turn_row
    where turn_row.conversation_id = p_conversation_id
      and turn_row.status = 'running'
      and turn_row.lease_expires_at <= now_ts
  ) then
    perform private.interrupt_expired_agent_turns(p_conversation_id);
  end if;

  if is_owner then
    update app.agent_conversations as conversation_row
    set last_viewed_at = greatest(conversation_row.last_viewed_at, now_ts)
    where conversation_row.id = p_conversation_id;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id;

  with message_items as (
    select message_row.ordinal,
      pg_catalog.jsonb_build_object(
        'kind', 'message',
        'ordinal', message_row.ordinal,
        'id', message_row.id,
        'turnId', message_row.turn_id,
        'author', message_row.author,
        'text', message_row.text,
        'status', message_row.status,
        'stepIndex', message_row.step_index,
        'display', message_row.display_json,
        'createdAt', message_row.created_at) as item
    from app.agent_messages as message_row
    where message_row.conversation_id = p_conversation_id
      and (p_before_ordinal is null or message_row.ordinal < p_before_ordinal)
    order by message_row.ordinal desc
    limit p_limit + 1
  ), tool_items as (
    select tool_row.ordinal,
      pg_catalog.jsonb_build_object(
        'kind', 'tool_call',
        'ordinal', tool_row.ordinal,
        'id', tool_row.id,
        'turnId', tool_row.turn_id,
        'toolName', tool_row.tool_name,
        'toolVersion', tool_row.tool_version,
        'tier', tool_row.tier,
        'status', tool_row.status,
        'outcomeReason', tool_row.outcome_reason,
        'personalData', tool_row.personal_data,
        'resultKind', tool_row.result_kind,
        'result', tool_row.result_json,
        'startedAt', tool_row.started_at,
        'completedAt', tool_row.completed_at) as item
    from app.agent_tool_calls as tool_row
    where tool_row.conversation_id = p_conversation_id
      and (p_before_ordinal is null or tool_row.ordinal < p_before_ordinal)
    order by tool_row.ordinal desc
    limit p_limit + 1
  ), newest as (
    select merged.ordinal, merged.item
    from (
      select message_items.ordinal, message_items.item from message_items
      union all
      select tool_items.ordinal, tool_items.item from tool_items
    ) as merged
    order by merged.ordinal desc
    limit p_limit + 1
  )
  select coalesce(pg_catalog.bool_or(ranked.item_position > p_limit), false),
    coalesce(
      pg_catalog.jsonb_agg(ranked.item order by ranked.ordinal)
        filter (where ranked.item_position <= p_limit),
      '[]'::jsonb)
  into has_more, items_json
  from (
    select newest.ordinal, newest.item,
      pg_catalog.row_number() over (order by newest.ordinal desc) as item_position
    from newest
  ) as ranked;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id', turn_row.id,
      'sequence', turn_row.sequence,
      'status', turn_row.status,
      'errorCode', turn_row.error_code,
      'retryOfTurnId', turn_row.retry_of_turn_id,
      'stepCount', turn_row.step_count,
      'toolCallCount', turn_row.tool_call_count,
      'startedAt', turn_row.started_at,
      'completedAt', turn_row.completed_at)
    order by turn_row.sequence), '[]'::jsonb)
  into turns_json
  from app.agent_turns as turn_row
  where turn_row.conversation_id = p_conversation_id
    and (
      turn_row.id in (
        select (item.value ->> 'turnId')::uuid
        from pg_catalog.jsonb_array_elements(items_json) as item(value))
      or turn_row.sequence = (
        select pg_catalog.max(latest_turn.sequence)
        from app.agent_turns as latest_turn
        where latest_turn.conversation_id = p_conversation_id)
    );

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'conversation', pg_catalog.jsonb_build_object(
      'id', conversation_record.id,
      'title', conversation_record.title,
      'titleSource', conversation_record.title_source,
      'companyId', conversation_record.company_id,
      'roleId', conversation_record.role_id,
      'focusSource', conversation_record.focus_source,
      'visibility', conversation_record.visibility,
      'archivedAt', conversation_record.archived_at,
      'lastActivityAt', conversation_record.last_activity_at,
      'createdAt', conversation_record.created_at,
      'lockVersion', conversation_record.lock_version::text,
      'isOwner', is_owner),
    'turns', turns_json,
    'items', items_json,
    'hasMore', has_more);
end
$function$;

create function private.list_agent_conversations(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_view text,
  p_query text,
  p_before_activity_at timestamptz,
  p_before_id uuid,
  p_limit integer
)
returns table (outcome text, conversations_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  search_text text := pg_catalog.btrim(
    pg_catalog.normalize(p_query, 'NFC'), E' \t\r\n');
  search_query tsquery;
  has_more boolean;
  items_json jsonb;
  last_item jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_view is null or p_view not in ('recent', 'archived')
    or p_limit is null or p_limit not between 1 and 50
    or (p_before_activity_at is null) <> (p_before_id is null)
    or pg_catalog.char_length(search_text) > 200
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if search_text <> '' then
    search_query := pg_catalog.websearch_to_tsquery(
      'pg_catalog.simple'::pg_catalog.regconfig, search_text);
  end if;

  select coalesce(pg_catalog.bool_or(ranked.item_position > p_limit), false),
    coalesce(
      pg_catalog.jsonb_agg(ranked.item order by ranked.item_position)
        filter (where ranked.item_position <= p_limit),
      '[]'::jsonb)
  into has_more, items_json
  from (
    select page.item,
      pg_catalog.row_number() over (
        order by page.last_activity_at desc, page.id desc) as item_position
    from (
      select conversation_row.id, conversation_row.last_activity_at,
        pg_catalog.jsonb_build_object(
          'id', conversation_row.id,
          'title', conversation_row.title,
          'titleSource', conversation_row.title_source,
          'companyId', conversation_row.company_id,
          'roleId', conversation_row.role_id,
          'visibility', conversation_row.visibility,
          'archivedAt', conversation_row.archived_at,
          'lastActivityAt', conversation_row.last_activity_at,
          'createdAt', conversation_row.created_at,
          'lockVersion', conversation_row.lock_version::text,
          'unread', coalesce(
            conversation_row.attention_at > conversation_row.last_viewed_at, false),
          'hasRunningTurn', exists (
            select 1 from app.agent_turns as turn_row
            where turn_row.active_conversation_id = conversation_row.id
              and turn_row.lease_expires_at > now_ts)) as item
      from app.agent_conversations as conversation_row
      where conversation_row.owner_member_id = p_actor_member_id
        and (conversation_row.archived_at is null) = (p_view = 'recent')
        and (p_before_activity_at is null
          or (conversation_row.last_activity_at, conversation_row.id)
            < (p_before_activity_at, p_before_id))
        and (search_query is null
          or pg_catalog.to_tsvector('pg_catalog.simple'::pg_catalog.regconfig,
            coalesce(conversation_row.title, '')) @@ search_query
          or exists (
            select 1 from app.agent_messages as message_row
            where message_row.conversation_id = conversation_row.id
              and message_row.search_tsv @@ search_query))
      order by conversation_row.last_activity_at desc, conversation_row.id desc
      limit p_limit + 1
    ) as page
  ) as ranked;

  -- The cursor carries the timestamp as the database printed it, so paging does
  -- not lose the microseconds a client Date would drop.
  last_item := items_json -> (pg_catalog.jsonb_array_length(items_json) - 1);
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'items', items_json,
    'hasMore', has_more,
    'nextCursor', case when has_more then pg_catalog.jsonb_build_object(
      'id', last_item -> 'id',
      'lastActivityAt', last_item -> 'lastActivityAt') end);
end
$function$;

-- ---------------------------------------------------------------------------
-- Change doors
-- ---------------------------------------------------------------------------

create function private.rename_agent_conversation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_expected_lock_version bigint,
  p_title text,
  p_source text,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint, title text, title_source text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  new_title text := pg_catalog.btrim(
    pg_catalog.normalize(p_title, 'NFC'), E' \t\r\n');
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::text, null::text;
    return;
  end if;

  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
    or p_source is null or p_source not in ('agent', 'member')
    or new_title is null or pg_catalog.char_length(new_title) not between 1 and 120
  then
    return query select 'invalid_request'::text, null::bigint, null::text, null::text;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::bigint, null::text, null::text;
    return;
  end if;

  if p_source = 'agent' and conversation_record.title_source = 'member' then
    return query select 'title_locked'::text, conversation_record.lock_version,
      conversation_record.title, conversation_record.title_source;
    return;
  end if;
  if conversation_record.title = new_title
    and conversation_record.title_source = p_source
  then
    return query select 'unchanged'::text, conversation_record.lock_version,
      conversation_record.title, conversation_record.title_source;
    return;
  end if;
  if conversation_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conversation_record.lock_version,
      conversation_record.title, conversation_record.title_source;
    return;
  end if;

  next_version := conversation_record.lock_version + 1;
  update app.agent_conversations as conversation_row
  set title = new_title, title_source = p_source,
    lock_version = next_version, updated_at = now_ts
  where conversation_row.id = p_conversation_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.conversation_renamed', 'agent_conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('titleSource', p_source), now_ts
  );

  return query select 'renamed'::text, next_version, new_title, p_source;
end
$function$;

create function private.archive_agent_conversation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint;
    return;
  end if;

  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;

  if conversation_record.archived_at is not null then
    return query select 'already_archived'::text, conversation_record.lock_version;
    return;
  end if;
  if conversation_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conversation_record.lock_version;
    return;
  end if;

  perform private.interrupt_expired_agent_turns(p_conversation_id);
  if exists (
    select 1 from app.agent_turns as turn_row
    where turn_row.active_conversation_id = p_conversation_id
  ) then
    return query select 'turn_in_progress'::text, conversation_record.lock_version;
    return;
  end if;

  next_version := conversation_record.lock_version + 1;
  update app.agent_conversations as conversation_row
  set archived_at = now_ts, archived_by_member_id = p_actor_member_id,
    lock_version = next_version, updated_at = now_ts
  where conversation_row.id = p_conversation_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.conversation_archived', 'agent_conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('archived', true), now_ts
  );

  return query select 'archived'::text, next_version;
end
$function$;

create function private.restore_agent_conversation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint;
    return;
  end if;

  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;

  if conversation_record.archived_at is null then
    return query select 'not_archived'::text, conversation_record.lock_version;
    return;
  end if;
  if conversation_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conversation_record.lock_version;
    return;
  end if;

  next_version := conversation_record.lock_version + 1;
  update app.agent_conversations as conversation_row
  set archived_at = null, archived_by_member_id = null,
    lock_version = next_version, updated_at = now_ts
  where conversation_row.id = p_conversation_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.conversation_restored', 'agent_conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('archived', false), now_ts
  );

  return query select 'restored'::text, next_version;
end
$function$;

create function private.set_agent_conversation_focus(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_expected_lock_version bigint,
  p_company_id uuid,
  p_role_id uuid,
  p_source text,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint;
    return;
  end if;

  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
    or (p_role_id is not null and p_company_id is null)
    or (p_company_id is not null
      and (p_source is null or p_source not in ('member', 'agent')))
  then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;

  if p_company_id is not null and not exists (
    select 1
    from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and (p_role_id is null or exists (
        select 1 from app.roles as role_row
        where role_row.id = p_role_id and role_row.company_id = company_row.id))
  ) then
    return query select 'focus_not_found'::text, conversation_record.lock_version;
    return;
  end if;

  if conversation_record.company_id is not distinct from p_company_id
    and conversation_record.role_id is not distinct from p_role_id
  then
    return query select 'unchanged'::text, conversation_record.lock_version;
    return;
  end if;
  if conversation_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conversation_record.lock_version;
    return;
  end if;

  next_version := conversation_record.lock_version + 1;
  update app.agent_conversations as conversation_row
  set company_id = p_company_id, role_id = p_role_id,
    focus_source = case when p_company_id is not null then p_source end,
    lock_version = next_version, updated_at = now_ts
  where conversation_row.id = p_conversation_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.conversation_focus_set', 'agent_conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id, 'roleId', p_role_id, 'focusSource', p_source),
    now_ts
  );

  return query select 'focused'::text, next_version;
end
$function$;

create function private.mark_agent_conversation_viewed(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid
)
returns table (outcome text, last_viewed_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  viewed_at timestamptz;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::timestamptz;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'invalid_request'::text, null::timestamptz;
    return;
  end if;

  update app.agent_conversations as conversation_row
  set last_viewed_at = greatest(
    conversation_row.last_viewed_at, pg_catalog.transaction_timestamp())
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  returning conversation_row.last_viewed_at into viewed_at;
  if viewed_at is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  return query select 'viewed'::text, viewed_at;
end
$function$;

create function private.set_agent_conversation_visibility(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_expected_lock_version bigint,
  p_visibility text,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint;
    return;
  end if;

  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
    or p_visibility is null or p_visibility not in ('private', 'link')
  then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;

  if conversation_record.visibility = p_visibility then
    return query select 'unchanged'::text, conversation_record.lock_version;
    return;
  end if;
  if conversation_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conversation_record.lock_version;
    return;
  end if;

  next_version := conversation_record.lock_version + 1;
  update app.agent_conversations as conversation_row
  set visibility = p_visibility, lock_version = next_version, updated_at = now_ts
  where conversation_row.id = p_conversation_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.conversation_visibility_set', 'agent_conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('visibility', p_visibility), now_ts
  );

  return query select 'updated'::text, next_version;
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.request_agent_turn(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, uuid) is
  'PRO-570. Active-Member request for one agent turn, in a new conversation (p_conversation_id null) or the owner''s own, with either message text or a retry of the latest failed, interrupted or cancelled turn. Enforces one running turn per conversation, 3 running turns and 30 requests per 10 minutes per Member, and pins the active agent_chat_turn prompt. Marks an expired turn of the conversation interrupted first. The Member''s idempotency key replays the turn with a null runner_token. Outcomes: started, replayed, actor_forbidden, invalid_request, not_found, conversation_archived, focus_not_found, retry_not_allowed, turn_in_progress, member_turn_limit, member_rate_limited, prompt_unavailable, idempotency_conflict. Web only.';
comment on function private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean) is
  'PRO-570. Runner write of one assistant step, fenced on the turn''s runner_token and lease: streaming while p_final is false, complete when true. Usage and step count are added once, on the final write. Outcomes: recorded, stale, limit_reached, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.begin_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, integer, text, text, jsonb) is
  'PRO-570. Runner start of a tool call, fenced on the runner token. The tool call id is its idempotency key: the same payload replays, another payload is refused. Outcomes: begun, replayed, idempotency_conflict, stale, limit_reached, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]) is
  'PRO-570. Runner settlement of a running tool call with its status, result and the people it concerns, fenced on the runner token. Outcomes: settled, already_settled, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.complete_agent_turn(uuid, uuid, uuid, uuid) is
  'PRO-570. Runner completion of a turn, fenced on the runner token and refused while a tool call is still running. Frees the running slot, completes the ai_runs row with the turn''s usage and marks the conversation unread. Outcomes: completed, tool_call_open, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.fail_agent_turn(uuid, uuid, uuid, uuid, text) is
  'PRO-570. Runner failure of a turn with a closed error code, fenced on the runner token. Cancels streaming messages and running tool calls, fails the ai_runs row and marks the conversation unread. Outcomes: failed, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.stop_agent_turn(uuid, uuid, uuid, uuid) is
  'PRO-570. Owner''s Stop of a running turn: marks it cancelled, clears the runner token so the slot is free and later runner writes are stale, keeps streaming text as cancelled messages. Outcomes: stopped, already_stopped, already_settled, invalid_request, not_found, actor_forbidden. Audited; web only.';
comment on function private.load_agent_turn_control(uuid, uuid, uuid, uuid) is
  'PRO-570. Runner''s cheap read of whether to keep going: running with the lease, stopped, or stale (wrong or cleared token, expired lease, settled). Writes nothing. Outcomes: running, stopped, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.load_agent_conversation(uuid, uuid, uuid, integer, integer) is
  'PRO-570. Active-Member read of one conversation page (items before an ordinal, in ordinal order) with turn summaries. The owner reads it, and so does any active Member when visibility is link; otherwise not_found. Marks expired turns interrupted and, for the owner, advances last_viewed_at. Never returns provider_state_json, input_json or model_result_json. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.list_agent_conversations(uuid, uuid, text, text, timestamptz, uuid, integer) is
  'PRO-570. The owner''s own conversations, recent or archived, newest activity first with keyset paging and an optional search over titles and the Member''s own messages (never assistant text or tool results). Outcomes: loaded, invalid_request, actor_forbidden. Read-only; web only.';
comment on function private.rename_agent_conversation(uuid, uuid, uuid, bigint, text, text, uuid) is
  'PRO-570. Owner rename with a lock_version compare-and-set; an agent rename never replaces a member title. Outcomes: renamed, unchanged, title_locked, conflict, invalid_request, not_found, actor_forbidden. Audited without the title; web only.';
comment on function private.archive_agent_conversation(uuid, uuid, uuid, bigint, uuid) is
  'PRO-570. Owner archive with a lock_version compare-and-set, refused while a turn is running. Outcomes: archived, already_archived, turn_in_progress, conflict, invalid_request, not_found, actor_forbidden. Audited; web only.';
comment on function private.restore_agent_conversation(uuid, uuid, uuid, bigint, uuid) is
  'PRO-570. Owner restore of an archived conversation with a lock_version compare-and-set. Outcomes: restored, not_archived, conflict, invalid_request, not_found, actor_forbidden. Audited; web only.';
comment on function private.set_agent_conversation_focus(uuid, uuid, uuid, bigint, uuid, uuid, text, uuid) is
  'PRO-570. Owner or agent-proposed focus change with a lock_version compare-and-set; the Company must be active and the Role must belong to it, and a null Company clears the focus. Outcomes: focused, unchanged, focus_not_found, conflict, invalid_request, not_found, actor_forbidden. Audited; web only.';
comment on function private.mark_agent_conversation_viewed(uuid, uuid, uuid) is
  'PRO-570. Owner marks the conversation read by moving last_viewed_at forward. Does not move lock_version. Outcomes: viewed, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.set_agent_conversation_visibility(uuid, uuid, uuid, bigint, text, uuid) is
  'PRO-570. Owner switches a conversation between private and link with a lock_version compare-and-set. Outcomes: updated, unchanged, conflict, invalid_request, not_found, actor_forbidden. Audited; web only.';

revoke all privileges on function
  private.close_agent_turn(uuid, text, text, text),
  private.interrupt_expired_agent_turns(uuid),
  private.request_agent_turn(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, uuid),
  private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean),
  private.begin_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, integer, text, text, jsonb),
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]),
  private.complete_agent_turn(uuid, uuid, uuid, uuid),
  private.fail_agent_turn(uuid, uuid, uuid, uuid, text),
  private.stop_agent_turn(uuid, uuid, uuid, uuid),
  private.load_agent_turn_control(uuid, uuid, uuid, uuid),
  private.load_agent_conversation(uuid, uuid, uuid, integer, integer),
  private.list_agent_conversations(uuid, uuid, text, text, timestamptz, uuid, integer),
  private.rename_agent_conversation(uuid, uuid, uuid, bigint, text, text, uuid),
  private.archive_agent_conversation(uuid, uuid, uuid, bigint, uuid),
  private.restore_agent_conversation(uuid, uuid, uuid, bigint, uuid),
  private.set_agent_conversation_focus(uuid, uuid, uuid, bigint, uuid, uuid, text, uuid),
  private.mark_agent_conversation_viewed(uuid, uuid, uuid),
  private.set_agent_conversation_visibility(uuid, uuid, uuid, bigint, text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.request_agent_turn(uuid, uuid, uuid, text, uuid, uuid, uuid, uuid, uuid),
  private.record_agent_turn_step(uuid, uuid, uuid, uuid, integer, text, jsonb, jsonb, integer, integer, bigint, boolean),
  private.begin_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, integer, text, text, jsonb),
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]),
  private.complete_agent_turn(uuid, uuid, uuid, uuid),
  private.fail_agent_turn(uuid, uuid, uuid, uuid, text),
  private.stop_agent_turn(uuid, uuid, uuid, uuid),
  private.load_agent_turn_control(uuid, uuid, uuid, uuid),
  private.load_agent_conversation(uuid, uuid, uuid, integer, integer),
  private.list_agent_conversations(uuid, uuid, text, text, timestamptz, uuid, integer),
  private.rename_agent_conversation(uuid, uuid, uuid, bigint, text, text, uuid),
  private.archive_agent_conversation(uuid, uuid, uuid, bigint, uuid),
  private.restore_agent_conversation(uuid, uuid, uuid, bigint, uuid),
  private.set_agent_conversation_focus(uuid, uuid, uuid, bigint, uuid, uuid, text, uuid),
  private.mark_agent_conversation_viewed(uuid, uuid, uuid),
  private.set_agent_conversation_visibility(uuid, uuid, uuid, bigint, text, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.agent_messages') is null
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regprocedure('private.close_agent_turn(uuid,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.interrupt_expired_agent_turns(uuid)') is null
    or pg_catalog.to_regprocedure('private.request_agent_turn(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.record_agent_turn_step(uuid,uuid,uuid,uuid,integer,text,jsonb,jsonb,integer,integer,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.begin_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,integer,text,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid[])') is null
    or pg_catalog.to_regprocedure('private.complete_agent_turn(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.fail_agent_turn(uuid,uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.stop_agent_turn(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_turn_control(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_conversation(uuid,uuid,uuid,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.list_agent_conversations(uuid,uuid,text,text,timestamptz,uuid,integer)') is null
    or pg_catalog.to_regprocedure('private.rename_agent_conversation(uuid,uuid,uuid,bigint,text,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.archive_agent_conversation(uuid,uuid,uuid,bigint,uuid)') is null
    or pg_catalog.to_regprocedure('private.restore_agent_conversation(uuid,uuid,uuid,bigint,uuid)') is null
    or pg_catalog.to_regprocedure('private.set_agent_conversation_focus(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.mark_agent_conversation_viewed(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.set_agent_conversation_visibility(uuid,uuid,uuid,bigint,text,uuid)') is null then
    raise exception 'Agent conversation storage objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: four new tables, doors nothing calls yet and one widened
-- ai_runs check an older build never reaches. Only the head moves; the web
-- minimum moves when the streaming route that calls the doors ships.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113230000', '20261101021046', null);

reset search_path;
reset role;

commit;
