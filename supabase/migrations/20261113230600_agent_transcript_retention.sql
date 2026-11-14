begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-577. A tool call keeps full snapshots of what a tool returned, including
-- candidate and contact data. Twelve months after a call that touched personal
-- data finished, one worker door replaces its input, result and model
-- projection with a marker; the Member's words, the assistant's text and its
-- display payload stay, by product decision. A proposal the call made names
-- the same people, so the same statement replaces the proposal's payload and
-- display with the marker, keeps its hash and ends it for good. Provider state
-- is only replayed for recent turns, so the same door drops it for old ones. The conversation
-- read also says, live, which of a call's people are suppressed for the
-- conversation's Company, so the screen can label them and withhold contact
-- actions. A call that never closed is dated by its start.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.agent_messages') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.agent_proposed_actions') is null
    or pg_catalog.to_regclass('app.company_suppressions') is null
    or pg_catalog.to_regclass('app.company_suppression_identifiers') is null
    or pg_catalog.to_regclass('app.person_identifiers') is null
    or pg_catalog.to_regclass('app.contact_methods') is null
    or pg_catalog.to_regprocedure('private.load_agent_conversation(uuid,uuid,uuid,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid[])') is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regprocedure('private.normalize_email(text)') is null then
    raise exception 'Agent transcript retention prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Columns, constraints and indexes
-- ---------------------------------------------------------------------------

alter table app.agent_tool_calls add column redacted_at timestamptz;

alter table app.agent_tool_calls
  add constraint agent_tool_calls_redaction_check check (
    redacted_at is null
    or (
      personal_data <> 'none'
      and input_json = '{"redacted":true}'::jsonb
      and (result_json is null or result_json = '{"redacted":true}'::jsonb)
      and (
        model_result_json is null
        or model_result_json = '{"redacted":true}'::jsonb
      )
    )
  );

alter table app.agent_tool_calls
  add constraint agent_tool_calls_subjects_personal_check check (
    personal_data <> 'none' or pg_catalog.cardinality(subject_person_ids) = 0
  );

comment on column app.agent_tool_calls.redacted_at is
  'When retention replaced input_json, result_json and model_result_json with {"redacted":true}. Set only by private.redact_expired_agent_transcripts, never on a call without personal data. Status, result_kind, outcome_reason, tier, tool_name and subject_person_ids are kept: they are tokens and ids, and the ids are how an erasure job finds the person.';

alter table app.agent_proposed_actions add column redacted_at timestamptz;

-- A redacted proposal can never be confirmed: no confirmable state is allowed
-- alongside the marker, so no door, present or future, can put one back.
alter table app.agent_proposed_actions
  add constraint agent_proposed_actions_redaction_check check (
    redacted_at is null
    or (
      status not in ('pending', 'confirming')
      and payload_json = '{"redacted":true}'::jsonb
      and display_json = '{"redacted":true}'::jsonb
    )
  );

comment on column app.agent_proposed_actions.redacted_at is
  'When retention replaced payload_json and display_json with {"redacted":true}, together with the tool call that made the proposal. Set only by private.redact_expired_agent_transcripts. A redacted proposal is never pending or confirming, so it cannot be confirmed: payload_sha256 is kept as the record of what was proposed, and nothing can execute the marker. A proposal that was still pending is expired, and one still confirming has failed with outcome_code payload_redacted.';

comment on column app.agent_proposed_actions.payload_json is
  'What a confirmation executes, at most 64 KiB. A batch carries items, each with a unique key, so the Member can leave items out. The executor re-validates it; nothing outside it is trusted. PRO-577: {"redacted":true} once retention redacted it (redacted_at is set), and then the proposal is never confirmable.';
comment on column app.agent_proposed_actions.display_json is
  'What the card draws for the payload, at most 16 KiB. Never executed. PRO-577: {"redacted":true} once retention redacted it, together with payload_json.';
comment on column app.agent_proposed_actions.payload_sha256 is
  'SHA-256 of payload_json::text, computed in SQL (jsonb text is canonical). The card reads it back and sends it with Confirm. PRO-577: kept when retention redacts the payload, so it records what was proposed but no longer matches payload_json, and no state that could confirm it remains.';

create index agent_tool_calls_redaction_due_idx
  on app.agent_tool_calls (completed_at, id)
  where redacted_at is null and personal_data <> 'none';

create index agent_messages_provider_state_idx
  on app.agent_messages (turn_id)
  where provider_state_json is not null;

-- ---------------------------------------------------------------------------
-- Live suppression of a set of people
-- ---------------------------------------------------------------------------

create function private.agent_suppressed_person_ids(
  p_company_id uuid,
  p_person_ids uuid[]
)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  with subject as (
    select distinct subject_row.person_id
    from pg_catalog.unnest(p_person_ids) as subject_row(person_id)
    where subject_row.person_id is not null
  ), identifier as (
    select identifier_row.person_id,
      'linkedin_url'::text as kind,
      private.normalize_linkedin_url(identifier_row.raw_value) as normalized_value
    from app.person_identifiers as identifier_row
    where identifier_row.kind = 'linkedin_url'
      and identifier_row.person_id in (select subject.person_id from subject)
    union all
    select contact.person_id,
      'email'::text,
      private.normalize_email(contact.value::text)
    from app.contact_methods as contact
    where contact.kind = 'email'
      and contact.person_id in (select subject.person_id from subject)
  )
  select coalesce(
    pg_catalog.array_agg(matched.person_id order by matched.person_id),
    '{}'::uuid[])
  from (
    select subject.person_id
    from subject
    join app.company_suppressions as suppression
      on suppression.person_id = subject.person_id
    where suppression.is_active
      and (p_company_id is null or suppression.company_id = p_company_id)
    union
    select identifier.person_id
    from identifier
    join app.company_suppression_identifiers as suppressed
      on suppressed.kind = identifier.kind
      and suppressed.normalized_value = identifier.normalized_value
    join app.company_suppressions as suppression
      on suppression.id = suppressed.suppression_id
    where suppression.is_active
      and (p_company_id is null or suppressed.company_id = p_company_id)
  ) as matched;
$function$;

comment on function private.agent_suppressed_person_ids(uuid, uuid[]) is
  'PRO-577. Which of p_person_ids are suppressed right now: by an active company_suppressions row naming the person, or one carrying a LinkedIn or email identifier the person has. With a Company, only its suppressions count. With a null Company it fails closed: a person is suppressed when any active suppression in any Company matches, whether or not the person is a candidate there. Only the given people''s identifiers are normalised. Internal helper of the conversation read; no grant.';

-- ---------------------------------------------------------------------------
-- Redaction door
-- ---------------------------------------------------------------------------

create function private.redact_expired_agent_transcripts(
  p_batch_size integer,
  p_now timestamptz
)
returns table (redacted_tool_calls integer, cleared_provider_states integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  marker constant jsonb := '{"redacted":true}'::jsonb;
  cutoff timestamptz;
  tool_calls_done integer;
  provider_states_done integer;
begin
  -- A worker clock that runs ahead must not redact early, so a time more than
  -- five minutes past the database's is refused.
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 250
    or p_now is null
    or p_now > pg_catalog.transaction_timestamp() + interval '5 minutes'
  then
    raise exception using errcode = '22023',
      message = 'Agent transcript redaction input is invalid.';
  end if;

  -- Month arithmetic follows the session time zone, so it is done in UTC.
  cutoff := ((p_now at time zone 'UTC') - interval '12 months') at time zone 'UTC';

  -- The proposals of the claimed calls are redacted by the same rule in the
  -- same statement, so a call is never redacted while its proposal still holds
  -- the payload, and the batch limit is the batch of calls. A proposal still
  -- pending or confirming is ended first: a year after the fact it is long
  -- expired, and the marker must never be executable.
  with claimed as (
    select tool_row.id
    from app.agent_tool_calls as tool_row
    where tool_row.redacted_at is null
      and tool_row.personal_data <> 'none'
      and (
        tool_row.completed_at <= cutoff
        or (tool_row.completed_at is null and tool_row.started_at <= cutoff)
      )
    order by coalesce(tool_row.completed_at, tool_row.started_at),
      tool_row.id
    limit p_batch_size
    for update of tool_row skip locked
  ), redacted as (
    update app.agent_tool_calls as tool_row
    set input_json = marker,
      result_json = case when tool_row.result_json is null then null else marker end,
      model_result_json = case
        when tool_row.model_result_json is null then null else marker end,
      redacted_at = pg_catalog.transaction_timestamp()
    from claimed
    where tool_row.id = claimed.id
    returning tool_row.id
  ), redacted_proposals as (
    update app.agent_proposed_actions as proposal_row
    set payload_json = marker,
      display_json = marker,
      status = case proposal_row.status
        when 'pending' then 'expired'
        when 'confirming' then 'failed'
        else proposal_row.status end,
      outcome_code = case proposal_row.status
        when 'confirming' then 'payload_redacted'
        else proposal_row.outcome_code end,
      confirming_lease_expires_at = null,
      settled_at = coalesce(
        proposal_row.settled_at, pg_catalog.transaction_timestamp()),
      lock_version = proposal_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp(),
      redacted_at = pg_catalog.transaction_timestamp()
    from claimed
    where proposal_row.tool_call_id = claimed.id
      and proposal_row.redacted_at is null
    returning proposal_row.id
  )
  select pg_catalog.count(*)::integer into tool_calls_done from redacted;

  with claimed as (
    select message_row.id
    from app.agent_messages as message_row
    join app.agent_turns as turn_row on turn_row.id = message_row.turn_id
    where message_row.provider_state_json is not null
      and coalesce(turn_row.completed_at, turn_row.started_at) <= cutoff
    order by coalesce(turn_row.completed_at, turn_row.started_at),
      message_row.id
    limit p_batch_size
    for update of message_row skip locked
  ), cleared as (
    update app.agent_messages as message_row
    set provider_state_json = null
    from claimed
    where message_row.id = claimed.id
    returning message_row.id
  )
  select pg_catalog.count(*)::integer into provider_states_done from cleared;

  return query select tool_calls_done, provider_states_done;
end
$function$;

comment on function private.redact_expired_agent_transcripts(integer, timestamptz) is
  'PRO-577. Worker-only retention sweep of agent chat. Redacts up to p_batch_size tool calls that touched personal data (personal_data candidate or contact) and finished 12 months or more before p_now, or never finished and started that long ago: input_json, result_json and model_result_json become {"redacted":true} (a null result stays null) and redacted_at is set. The proposals those calls made are redacted in the same statement and not counted apart: payload_json and display_json become the marker, payload_sha256 and every id and token column stay, redacted_at is set, a pending proposal becomes expired and a confirming one failed (payload_redacted), so a redacted proposal is never confirmable. Separately nulls provider_state_json on up to p_batch_size assistant messages of turns that ended, or never ended and started, that long ago. Member and assistant text, display_json, status, result_kind and subject_person_ids are kept. Idempotent (redacted rows and null states are not selected), for update skip locked, writes no audit or outbox row. Raises 22023 when the batch size is outside 1-250, p_now is null or p_now is more than five minutes ahead of the database. Returns the tool calls redacted and the provider states cleared; a count below the batch size means that kind is drained.';

-- ---------------------------------------------------------------------------
-- Settlement refuses subjects on a call without personal data
-- ---------------------------------------------------------------------------

create or replace function private.settle_agent_tool_call(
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

  -- A call without personal data names nobody, so retention can rely on
  -- "none" meaning there is nothing to find or redact.
  if tool_record.personal_data = 'none' and pg_catalog.cardinality(subjects) > 0 then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;

  -- A call settles as proposed only with the proposal it created, named by the
  -- result the screen renders; any other end of a call withdraws that proposal.
  if p_status = 'proposed' and not exists (
    select 1
    from app.agent_proposed_actions as proposal_row
    where proposal_row.id = tool_record.proposed_action_id
      and proposal_row.tool_call_id = p_tool_call_id
      and proposal_row.status = 'pending'
      and proposal_row.id::text = p_result_json ->> 'proposalId'
  ) then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;
  if p_status <> 'proposed' then
    update app.agent_proposed_actions as proposal_row
    set status = 'cancelled',
      outcome_code = 'tool_not_proposed',
      settled_at = now_ts,
      lock_version = proposal_row.lock_version + 1,
      updated_at = now_ts
    where proposal_row.tool_call_id = p_tool_call_id
      and proposal_row.status = 'pending';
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

-- ---------------------------------------------------------------------------
-- Conversation read: redaction and live suppression flags
-- ---------------------------------------------------------------------------

create or replace function private.load_agent_conversation(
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
  ), tool_rows as (
    select tool_row.*
    from app.agent_tool_calls as tool_row
    where tool_row.conversation_id = p_conversation_id
      and (p_before_ordinal is null or tool_row.ordinal < p_before_ordinal)
    order by tool_row.ordinal desc
    limit p_limit + 1
  ), suppressed as (
    -- One lookup for the page. A redacted row never takes part, so a person
    -- named only by expired data is not looked up and no flag outlives it.
    select suppressed_row.person_id
    from pg_catalog.unnest(
      private.agent_suppressed_person_ids(
        conversation_record.company_id,
        array(
          select distinct subject.person_id
          from tool_rows
          cross join lateral pg_catalog.unnest(tool_rows.subject_person_ids)
            as subject(person_id)
          where tool_rows.redacted_at is null))
    ) as suppressed_row(person_id)
  ), tool_items as (
    select tool_rows.ordinal,
      pg_catalog.jsonb_build_object(
        'kind', 'tool_call',
        'ordinal', tool_rows.ordinal,
        'id', tool_rows.id,
        'turnId', tool_rows.turn_id,
        'toolName', tool_rows.tool_name,
        'toolVersion', tool_rows.tool_version,
        'tier', tool_rows.tier,
        'status', tool_rows.status,
        'outcomeReason', tool_rows.outcome_reason,
        'personalData', tool_rows.personal_data,
        'resultKind', tool_rows.result_kind,
        'result', case when tool_rows.redacted_at is null
          then tool_rows.result_json end,
        'redactedAt', tool_rows.redacted_at,
        'checkedPersonIds', case when tool_rows.redacted_at is null
          then coalesce((
            select pg_catalog.jsonb_agg(subject.person_id order by subject.person_id)
            from (
              select distinct checked.person_id
              from pg_catalog.unnest(tool_rows.subject_person_ids)
                as checked(person_id)
            ) as subject), '[]'::jsonb)
          else '[]'::jsonb end,
        'suppressedPersonIds', case when tool_rows.redacted_at is null
          then coalesce((
            select pg_catalog.jsonb_agg(subject.person_id order by subject.person_id)
            from (
              select distinct listed.person_id
              from pg_catalog.unnest(tool_rows.subject_person_ids)
                as listed(person_id)
              where listed.person_id in (
                select suppressed.person_id from suppressed)
            ) as subject), '[]'::jsonb)
          else '[]'::jsonb end,
        'startedAt', tool_rows.started_at,
        'completedAt', tool_rows.completed_at) as item
    from tool_rows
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

comment on function private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]) is
  'PRO-570, PRO-577. Runner settlement of a running tool call with its status, result and the people it concerns, fenced on the runner token. A call without personal data may not name people: that settles nothing and answers invalid_request. Outcomes: settled, already_settled, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.load_agent_conversation(uuid, uuid, uuid, integer, integer) is
  'PRO-570, PRO-577. Active-Member read of one conversation page (items before an ordinal, in ordinal order) with turn summaries. The owner reads it, and so does any active Member when visibility is link; otherwise not_found. Marks expired turns interrupted and, for the owner, advances last_viewed_at. A tool call carries redactedAt and its result is null once retention redacted it. It also carries checkedPersonIds, the people the call concerns that this read looked up, and suppressedPersonIds, those of them suppressed right now for the conversation''s Company (in any Company when the conversation has no focus). Both are looked up once per page and empty for a redacted call, so a person absent from checkedPersonIds was never checked. Never returns provider_state_json, input_json or model_result_json. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';

revoke all privileges on function
  private.agent_suppressed_person_ids(uuid, uuid[]),
  private.redact_expired_agent_transcripts(integer, timestamptz),
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]),
  private.load_agent_conversation(uuid, uuid, uuid, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]),
  private.load_agent_conversation(uuid, uuid, uuid, integer, integer)
to provena_web;
grant execute on function
  private.redact_expired_agent_transcripts(integer, timestamptz)
to provena_worker;

do $check$
begin
  if not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
        and column_row.attname = 'redacted_at' and not column_row.attisdropped)
    or pg_catalog.to_regclass('app.agent_tool_calls_redaction_due_idx') is null
    or pg_catalog.to_regclass('app.agent_messages_provider_state_idx') is null
    or pg_catalog.to_regprocedure('private.agent_suppressed_person_ids(uuid,uuid[])') is null
    or pg_catalog.to_regprocedure('private.redact_expired_agent_transcripts(integer,timestamptz)') is null
    or not pg_catalog.has_function_privilege(
      'provena_worker',
      'private.redact_expired_agent_transcripts(integer,timestamptz)',
      'execute')
    or pg_catalog.has_function_privilege(
      'provena_web',
      'private.redact_expired_agent_transcripts(integer,timestamptz)',
      'execute')
    or pg_catalog.has_function_privilege(
      'provena_web', 'private.agent_suppressed_person_ids(uuid,uuid[])', 'execute')
    or pg_catalog.has_function_privilege(
      'provena_worker', 'private.agent_suppressed_person_ids(uuid,uuid[])', 'execute') then
    raise exception 'Agent transcript retention objects are incomplete.';
  end if;
end
$check$;

-- The web build decodes the two new tool call keys and the worker build calls
-- the new door, so both minimums move to this head. No deployed build calls
-- either, which keeps the ledger floor where it was.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113230600', '20261101021046', null);

reset search_path;
reset role;

commit;
