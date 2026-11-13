-- Locking: this migration holds ACCESS EXCLUSIVE on app.audit_events from the
-- first column add until commit. That covers the three column adds, the check
-- of every existing row against the three foreign keys and the shape check, and
-- both index builds. Every read and write of the audit trail waits for that
-- whole span, so audit writes from the web and worker runtimes queue behind it.
-- lock_timeout bounds the wait to start, statement_timeout bounds each
-- statement, and either one aborts the migration cleanly.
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
  if pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.agent_proposed_actions') is null
    or pg_catalog.to_regprocedure('private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_v3_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_valid(jsonb)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.agent_tool_calls'::pg_catalog.regclass
        and constraint_row.conname = 'agent_tool_calls_pkey'
        and constraint_row.contype = 'p'
    ) then
    raise exception 'Agent audit context prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- A tool call names its turn through one key, so the audit row's pair of
-- columns below can point at a call and prove it belongs to that turn.
-- ---------------------------------------------------------------------------

alter table app.agent_tool_calls
  add constraint agent_tool_calls_id_turn_key unique (id, turn_id);

-- ---------------------------------------------------------------------------
-- Audit columns. Every one is nullable: a row nobody caused through the agent
-- keeps all three null, as every row did before this migration.
-- ---------------------------------------------------------------------------

alter table app.audit_events
  add column agent_turn_id uuid,
  add column agent_tool_call_id uuid,
  add column agent_proposed_action_id uuid;

-- The constraints are added directly, not as not valid and then validated: the
-- column adds above already hold ACCESS EXCLUSIVE until commit, so splitting
-- the validation out would not shorten the lock.
alter table app.audit_events
  add constraint audit_events_agent_turn_fkey
    foreign key (agent_turn_id)
    references app.agent_turns (id) on delete restrict,
  add constraint audit_events_agent_tool_call_fkey
    foreign key (agent_tool_call_id, agent_turn_id)
    references app.agent_tool_calls (id, turn_id) on delete restrict,
  add constraint audit_events_agent_proposed_action_fkey
    foreign key (agent_proposed_action_id)
    references app.agent_proposed_actions (id) on delete restrict,
  add constraint audit_events_agent_shape_check check (
    (agent_tool_call_id is null or agent_turn_id is not null)
    and (
      (agent_turn_id is null and agent_proposed_action_id is null)
      or actor_kind = 'member'::app.actor_kind
    )
    and (agent_proposed_action_id is null or agent_turn_id is null)
  );

create index audit_events_agent_turn_idx
  on app.audit_events (agent_turn_id)
  where agent_turn_id is not null;
create index audit_events_agent_proposal_idx
  on app.audit_events (agent_proposed_action_id)
  where agent_proposed_action_id is not null;

comment on column app.audit_events.agent_turn_id is
  'The agent turn a Member acted through: the row was written by a tool the turn ran, so it reads "Member X via agent turn Y". Filled by private.stamp_audit_agent_context from a context value the web host sets for one transaction, never by a door; null for everything else.';
comment on column app.audit_events.agent_tool_call_id is
  'The tool call of that turn that caused the row. Needs agent_turn_id, and the pair must name one call of that turn.';
comment on column app.audit_events.agent_proposed_action_id is
  'The proposed action a Member confirmed that caused the row. The actor is the Member who clicked. Exclusive with agent_turn_id: a confirmation is the Member''s own click, not a tool the turn ran. The settle door writes it explicitly; the dismiss door leaves it null because resource_id already names the proposal.';
comment on constraint audit_events_agent_shape_check on app.audit_events is
  'A tool call needs its turn, a turn or a proposal needs a Member actor, and a row is caused by a turn or a confirmation, never both.';

-- ---------------------------------------------------------------------------
-- The stamp. Doors write audit rows with no knowledge of the agent: the web host
-- opens a context for the one transaction a tool call or a confirmed proposal
-- runs in, and this trigger turns it into the three columns after proving it
-- against the live turn or proposal. A forged, stale or mismatched context
-- raises, which aborts the door's whole transaction, so the write rolls back.
-- ---------------------------------------------------------------------------

create function private.stamp_audit_agent_context()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  raw_context text := pg_catalog.current_setting('provena.agent_context', true);
  context_value pg_catalog.jsonb;
  context_kind text;
  turn_value uuid;
  tool_call_value uuid;
  runner_token_value uuid;
  proposal_value uuid;
  confirm_key_value uuid;
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  -- A transaction-local setting reads as '' after its transaction ended, so an
  -- empty value is as unset as a missing one. Explicit column values a door or a
  -- restore wrote stay as they are.
  if raw_context is null or raw_context = '' then
    return new;
  end if;

  begin
    context_value := raw_context::pg_catalog.jsonb;
  exception when others then
    raise exception using errcode = '22023', message = 'agent_context_invalid';
  end;

  if pg_catalog.jsonb_typeof(context_value) is distinct from 'object'
    or context_value -> 'v' is distinct from '1'::pg_catalog.jsonb
    or pg_catalog.jsonb_typeof(context_value -> 'kind') is distinct from 'string'
  then
    raise exception using errcode = '22023', message = 'agent_context_invalid';
  end if;
  context_kind := context_value ->> 'kind';

  if context_kind = 'turn' then
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(context_value)) <> 5
      or not (context_value ?& array['turnId', 'toolCallId', 'runnerToken'])
      or pg_catalog.jsonb_typeof(context_value -> 'turnId') is distinct from 'string'
      or (context_value ->> 'turnId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(context_value -> 'toolCallId') is distinct from 'string'
      or (context_value ->> 'toolCallId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(context_value -> 'runnerToken') is distinct from 'string'
      or (context_value ->> 'runnerToken') !~ uuid_pattern
    then
      raise exception using errcode = '22023', message = 'agent_context_invalid';
    end if;
    turn_value := (context_value ->> 'turnId')::uuid;
    tool_call_value := (context_value ->> 'toolCallId')::uuid;
    runner_token_value := (context_value ->> 'runnerToken')::uuid;
  elsif context_kind = 'proposal' then
    if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(context_value)) <> 4
      or not (context_value ?& array['proposedActionId', 'confirmKey'])
      or pg_catalog.jsonb_typeof(context_value -> 'proposedActionId') is distinct from 'string'
      or (context_value ->> 'proposedActionId') !~ uuid_pattern
      or pg_catalog.jsonb_typeof(context_value -> 'confirmKey') is distinct from 'string'
      or (context_value ->> 'confirmKey') !~ uuid_pattern
    then
      raise exception using errcode = '22023', message = 'agent_context_invalid';
    end if;
    proposal_value := (context_value ->> 'proposedActionId')::uuid;
    confirm_key_value := (context_value ->> 'confirmKey')::uuid;
  else
    raise exception using errcode = '22023', message = 'agent_context_invalid';
  end if;

  -- A system, provider or person row a door writes as a side effect of the
  -- Member's action is not the Member's act, so it stays unstamped.
  if new.actor_kind <> 'member'::app.actor_kind then
    return new;
  end if;

  -- A turn past its lease has lost the runner fence (load_agent_turn_control
  -- answers stale), so its context is as stale as a settled turn's.
  -- Plain reads, deliberately without locks: the runner's doors lock the
  -- conversation and then the turn, and a lock taken here in the opposite
  -- order could deadlock them. A write that commits within milliseconds of a
  -- Stop therefore keeps its attribution.
  if context_kind = 'turn' then
    if not exists (
      select 1
      from app.agent_turns as turn_row
      inner join app.agent_tool_calls as call_row on call_row.turn_id = turn_row.id
      where turn_row.id = turn_value
        and turn_row.status = 'running'
        and turn_row.lease_expires_at > pg_catalog.transaction_timestamp()
        and turn_row.runner_token = runner_token_value
        and turn_row.requested_by_member_id = new.member_id
        and call_row.id = tool_call_value
        and call_row.status = 'running'
    )
      or (new.agent_turn_id is not null and new.agent_turn_id <> turn_value)
      or (new.agent_tool_call_id is not null and new.agent_tool_call_id <> tool_call_value)
      or new.agent_proposed_action_id is not null
    then
      raise exception using errcode = '42501', message = 'agent_context_rejected';
    end if;
    new.agent_turn_id := turn_value;
    new.agent_tool_call_id := tool_call_value;
  else
    if not exists (
      select 1
      from app.agent_proposed_actions as proposal_row
      where proposal_row.id = proposal_value
        and proposal_row.status = 'confirming'
        and proposal_row.confirm_idempotency_key = confirm_key_value
        and proposal_row.confirmed_by_member_id = new.member_id
    )
      or (new.agent_proposed_action_id is not null and new.agent_proposed_action_id <> proposal_value)
      or new.agent_turn_id is not null
      or new.agent_tool_call_id is not null
    then
      raise exception using errcode = '42501', message = 'agent_context_rejected';
    end if;
    new.agent_proposed_action_id := proposal_value;
  end if;

  return new;
end
$function$;

comment on function private.stamp_audit_agent_context() is
  'PRO-580. Before-insert trigger on app.audit_events that fills agent_turn_id and agent_tool_call_id, or agent_proposed_action_id, from the transaction-local setting provena.agent_context. Unset or empty: the row is untouched. Malformed (22023 agent_context_invalid) or not true of the live world (42501 agent_context_rejected): raises, so the door''s transaction rolls back. A turn context needs a running turn with an unexpired lease holding that runner token, requested by the row''s Member, and a running tool call of that turn. A proposal context needs a confirming proposal holding that confirm key, confirmed by the row''s Member. A row whose actor is not a Member is left unstamped. Reads without locks, so a write committing within milliseconds of a Stop keeps its attribution. No grant.';

revoke all privileges on function private.stamp_audit_agent_context()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

create trigger audit_events_agent_context
before insert on app.audit_events
for each row execute function private.stamp_audit_agent_context();

-- ---------------------------------------------------------------------------
-- Settle door: the confirmation context cannot cover it, because settling moves
-- the proposal out of confirming before the audit row is written. Only the audit
-- insert changes, and the job watch block PRO-579 added is kept as it is; the
-- signature, outcomes and grant are as before.
-- ---------------------------------------------------------------------------

create or replace function private.settle_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid,
  p_confirm_key uuid,
  p_status text,
  p_outcome_code text,
  p_result_json jsonb,
  p_correlation_id uuid
)
returns table (outcome text, proposal_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  proposal_record app.agent_proposed_actions%rowtype;
  new_ordinal integer;
  run_record app.sourcing_runs%rowtype;
  watch_state text;
  opened_watch_id uuid;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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

  if p_proposal_id is null or p_confirm_key is null or p_correlation_id is null
    or p_status is null
    or p_status not in ('executed', 'partially_executed', 'failed', 'stale')
    or p_outcome_code is null or p_outcome_code !~ '^[a-z][a-z0-9_]{0,63}$'
    or (p_result_json is not null and (
      pg_catalog.jsonb_typeof(p_result_json) <> 'object'
      or pg_catalog.octet_length(p_result_json::text) > 8192))
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select proposal_row.conversation_id into conversation_value
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;

  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id
  for update;

  if proposal_record.owner_member_id <> p_actor_member_id then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  -- Another click took over after the lease, or the proposal already ended:
  -- this writer lost the fence and must not overwrite the winner.
  if proposal_record.status <> 'confirming'
    or proposal_record.confirm_idempotency_key is distinct from p_confirm_key
  then
    return query select 'stale'::text, proposal_record.status;
    return;
  end if;

  update app.agent_proposed_actions as proposal_row
  set status = p_status,
    outcome_code = p_outcome_code,
    result_json = p_result_json,
    confirming_lease_expires_at = null,
    settled_at = now_ts,
    lock_version = proposal_row.lock_version + 1,
    updated_at = now_ts
  where proposal_row.id = p_proposal_id;

  -- Ids and tokens only: no payload, display or result text. The proposal is
  -- named here rather than by the confirm context, because this status change
  -- ends the confirming state that context is checked against.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    agent_proposed_action_id, after_json, occurred_at
  ) values (
    'agent.proposed_action_settled', 'agent_proposed_action', p_proposal_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    p_proposal_id,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'toolCallId', proposal_record.tool_call_id,
      'toolName', proposal_record.tool_name,
      'status', p_status,
      'outcomeCode', p_outcome_code),
    now_ts
  );

  -- The next turn's history says how the proposal ended without any of its
  -- content: tokens and an id.
  update app.agent_conversations as conversation_row
  set last_ordinal = conversation_row.last_ordinal + 1,
    last_activity_at = now_ts,
    updated_at = now_ts
  where conversation_row.id = conversation_value
  returning conversation_row.last_ordinal into new_ordinal;

  insert into app.agent_messages (
    conversation_id, turn_id, ordinal, author, text, status
  ) values (
    conversation_value, proposal_record.turn_id, new_ordinal, 'system',
    pg_catalog.format(
      'Proposed action %s (%s) settled: %s.',
      p_proposal_id, proposal_record.tool_name, p_status),
    'complete'
  );

  -- An executed search starts a watch on its run, so the run's own status
  -- changes reach this conversation. The run is read under a share lock: a
  -- status write either committed before it, and the watch starts from it, or
  -- waits for this transaction, and its trigger then finds the watch. A run
  -- that is not this Role's search opens no watch, and the proposal still
  -- settles: refusing here would leave it held forever.
  if p_status = 'executed'
    and proposal_record.tool_name = 'sourcing_run_search'
    and pg_catalog.jsonb_typeof(p_result_json -> 'runId') = 'string'
    and (p_result_json ->> 'runId') ~ uuid_pattern
  then
    select run_row.* into run_record
    from app.sourcing_runs as run_row
    where run_row.id = (p_result_json ->> 'runId')::uuid
    for share;

    if run_record.id is not null
      and private.is_search_run_source(run_record.source)
      and run_record.role_id = proposal_record.role_id
    then
      watch_state := coalesce(
        private.agent_job_state_for_run_status(run_record.status::pg_catalog.text),
        'searching');
      -- A run that already settled opens its watch queued and moves it through
      -- the notification helper, so the settle time, the chat's attention and
      -- the system note have one writer and the home and the dot agree.
      insert into app.agent_job_watches (
        conversation_id, tool_call_id, resource_type, resource_id, state
      ) values (
        conversation_value, proposal_record.tool_call_id, 'sourcing_run',
        run_record.id,
        case when watch_state in ('done', 'failed', 'stopped')
          then 'queued' else watch_state end
      )
      on conflict (conversation_id, resource_type, resource_id) do nothing
      returning agent_job_watches.id into opened_watch_id;
      if opened_watch_id is not null
        and watch_state in ('done', 'failed', 'stopped')
      then
        perform private.notify_agent_job_watch(
          'sourcing_run', run_record.id, watch_state);
      end if;
    end if;
  end if;

  return query select 'settled'::text, p_status;
end
$function$;

comment on function private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid) is
  'PRO-576, PRO-579, PRO-580. Records how a confirmed proposal ended (executed, partially_executed, failed or stale), fenced on the confirming status and the click''s key so a click that lost the proposal to a takeover cannot overwrite it. Audits ids and tokens only, stamped with the proposal, and adds a token-only system note to the conversation. An executed sourcing_run_search whose result names a search run of the proposal''s Role also opens a watch on that run, in its current state, under a share lock on the run; any other result opens none and still settles. Outcomes: settled, stale (the fence was lost), invalid_request, not_found, actor_forbidden. Web only; no tool or route reaches it.';

revoke all privileges on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- Reading what a turn did.
-- ---------------------------------------------------------------------------

create function private.load_agent_turn_audit(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid
)
returns table (outcome text, actions_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  turn_owner uuid;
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

  if p_turn_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select turn_row.requested_by_member_id into turn_owner
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id;

  -- Only the Member the turn answered reads its trail.
  if turn_owner is null or turn_owner <> p_actor_member_id then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  -- Neither the before and after content nor the request fingerprint leaves.
  return query
  select 'loaded'::text,
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'action', listed.action,
          'resourceType', listed.resource_type,
          'resourceId', listed.resource_id,
          'occurredAt', listed.occurred_at,
          'toolCallId', listed.agent_tool_call_id,
          'proposedActionId', listed.agent_proposed_action_id,
          'via', case
            when listed.agent_proposed_action_id is not null then 'proposal'
            else 'tool_call'
          end)
        order by listed.occurred_at, listed.recorded_at, listed.id),
      '[]'::pg_catalog.jsonb)
  from (
    select audit.id, audit.action, audit.resource_type, audit.resource_id,
      audit.occurred_at, audit.recorded_at, audit.agent_tool_call_id,
      audit.agent_proposed_action_id
    from app.audit_events as audit
    where audit.agent_turn_id = p_turn_id
      or audit.agent_proposed_action_id in (
        select proposal_row.id
        from app.agent_proposed_actions as proposal_row
        where proposal_row.turn_id = p_turn_id)
    order by audit.occurred_at, audit.recorded_at, audit.id
    limit 200
  ) as listed;
end
$function$;

comment on function private.load_agent_turn_audit(uuid, uuid, uuid) is
  'PRO-580. The audit actions of one agent turn, oldest first and at most 200: the rows its tool calls caused and the rows its proposals'' confirmations caused (via tool_call or proposal), each with action, resource, time and the tool call or proposal. Never returns before_json, after_json, ip_hash or user_agent. Only the Member the turn answered reads it. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';

revoke all privileges on function private.load_agent_turn_audit(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_turn_audit(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- Decision context version 4: version 3 (a decision made in the chat) plus where
-- the decision came from. No door writes it yet; the validator lands first so the
-- writer and the training export can rely on one closed shape.
-- ---------------------------------------------------------------------------

create function private.review_decision_context_v4_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object'
    or not (p_value ?& array[
      'schemaVersion', 'view', 'turnId', 'cardOrdinal', 'cardsShown', 'band',
      'promptVersionId', 'dwellMs', 'dialogOpenMs', 'firstReasonCode', 'source',
      'proposedActionId'])
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value)) <> 12
    or pg_catalog.jsonb_typeof(p_value -> 'schemaVersion') <> 'number'
    or p_value ->> 'schemaVersion' <> '4'
    or pg_catalog.jsonb_typeof(p_value -> 'view') <> 'string'
    or p_value ->> 'view' <> 'chat'
    or pg_catalog.jsonb_typeof(p_value -> 'turnId') <> 'string'
    or p_value ->> 'turnId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'promptVersionId') <> 'string'
    or p_value ->> 'promptVersionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardOrdinal') <> 'number'
    or p_value ->> 'cardOrdinal' !~ '^[1-9][0-9]{0,8}$'
    or pg_catalog.jsonb_typeof(p_value -> 'cardsShown') <> 'number'
    or p_value ->> 'cardsShown' !~ '^[1-9][0-9]{0,8}$'
    or (p_value ->> 'cardsShown')::integer < (p_value ->> 'cardOrdinal')::integer
    or pg_catalog.jsonb_typeof(p_value -> 'band') <> 'string'
    or p_value ->> 'band' not in ('match', 'near_miss')
    or pg_catalog.jsonb_typeof(p_value -> 'source') <> 'string'
    or p_value ->> 'source' not in ('member', 'agent_proposal')
  then return false; end if;

  -- The proposal is named exactly when the Member confirmed one.
  if p_value ->> 'source' = 'agent_proposal' then
    if pg_catalog.jsonb_typeof(p_value -> 'proposedActionId') <> 'string'
      or p_value ->> 'proposedActionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'proposedActionId') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dwellMs') = 'number' then
    if p_value ->> 'dwellMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dwellMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dwellMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') = 'number' then
    if p_value ->> 'dialogOpenMs' !~ '^(0|[1-9][0-9]{0,8})$'
      or (p_value ->> 'dialogOpenMs')::integer > 86400000
    then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'dialogOpenMs') <> 'null' then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') = 'string' then
    if p_value ->> 'firstReasonCode' !~ '^[a-z_]{1,64}$' then return false; end if;
  elsif pg_catalog.jsonb_typeof(p_value -> 'firstReasonCode') <> 'null' then
    return false;
  end if;

  return true;
exception when data_exception then return false;
end
$function$;

comment on function private.review_decision_context_v4_valid(jsonb) is
  'PRO-580: the closed shape of a decision context written from the chat that records where the decision came from: the version 3 keys with schemaVersion 4, plus source (member or agent_proposal) and proposedActionId, which is a uuid exactly when source is agent_proposal and null otherwise. Like version 3 it never admits a table, cards or focus view.';

revoke all privileges on function private.review_decision_context_v4_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create or replace function private.review_decision_context_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'object' then false
    when p_value -> 'schemaVersion' = '1'::pg_catalog.jsonb
      then private.review_decision_context_v1_valid(p_value)
    when p_value -> 'schemaVersion' = '2'::pg_catalog.jsonb
      then private.review_decision_context_v2_valid(p_value)
    when p_value -> 'schemaVersion' = '3'::pg_catalog.jsonb
      then private.review_decision_context_v3_valid(p_value)
    when p_value -> 'schemaVersion' = '4'::pg_catalog.jsonb
      then private.review_decision_context_v4_valid(p_value)
    else false
  end;
$function$;

-- ---------------------------------------------------------------------------
-- Self-check
-- ---------------------------------------------------------------------------

do $check$
begin
  if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.audit_events'::pg_catalog.regclass
        and trigger_row.tgname = 'audit_events_agent_context'
        and not trigger_row.tgisinternal
    )
    or (
      select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.audit_events'::pg_catalog.regclass
        and attribute_row.attname in (
          'agent_turn_id', 'agent_tool_call_id', 'agent_proposed_action_id')
        and not attribute_row.attisdropped
    ) <> 3
    or (
      select pg_catalog.count(*)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.audit_events'::pg_catalog.regclass
        and constraint_row.conname in (
          'audit_events_agent_turn_fkey', 'audit_events_agent_tool_call_fkey',
          'audit_events_agent_proposed_action_fkey', 'audit_events_agent_shape_check')
        and constraint_row.convalidated
    ) <> 4
    or pg_catalog.to_regprocedure('private.stamp_audit_agent_context()') is null
    or pg_catalog.to_regprocedure('private.load_agent_turn_audit(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.review_decision_context_v4_valid(jsonb)') is null then
    raise exception 'Agent audit context objects are incomplete.';
  end if;
end
$check$;

-- Additive for the schema: three nullable columns, a trigger that does nothing
-- without a context, a recreated settle door with the same signature and a
-- read door nothing called before. The web build is what opens a context, and
-- a new web build against a schema without the trigger would silently skip
-- attribution, so the web minimum moves to this revision and fails readiness
-- there. The worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113231000', '20261101021046', null);

reset search_path;
reset role;

commit;
