begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-661. What an approved candidate cost, and what became of the candidates after approval, for one
-- Role or every Role. The engine and chat-driven sourcing are compared on the same Roles, each as two
-- figures: search and judging, and including everything else the side spent on the Role. What happened
-- after approval is counted for each candidacy origin: contacted, replied, interested, and who set the
-- label. Computed on read from the rows that already exist, as of a time and over a window: no table,
-- column, index or rollup is added, so nothing here is backed up, restored or projected.
--
-- Definitions (the page, the domain package and pgTAP suite 354 read the same ones).
--   Scope: the cycles created at or before the as-of time T and, with a window of W days, after T minus W
--     times 24 hours (PRO-660's scope). Across Roles the Roles are the ones with such a cycle; for one Role
--     the scope is that Role. Costs and labels are read as they are now, not as of T.
--   Cost part: charged, known and unknown. Known is the cost the provider reported or the application
--     calculated. Unknown counts the paid calls whose cost is not known. The headline figures divide the
--     known cost, which is a floor, never the charged amount.
--   Engine: the cycles' own spend (PRO-651's cycle spend, summed), the approvals of PRO-660's helper (a
--     current approval as of T, the reject sample included), the spend of the Role outside any cycle in the
--     window (target list builds with their proposals' lookups, Member company checks, learning runs; the
--     same rules as PRO-651's month parts, ranged by the window) and the replay spend, which is its own line
--     and part of no other figure.
--   Chat-driven: the search runs of the window (private.is_search_run_source: Crustdata and Exa). An exa_search run records its
--     dollar cost, which may include a list-price estimate for a page the provider reported no cost for; a
--     crust_search run's spend is credits and has no dollar amount. A Role is exa_only, partly_crustdata,
--     crustdata_only or has no_chat_runs. Approvals are the distinct candidacies of origin sourcing with a
--     current approve review action as of T on a result of an exa_search run of the window. The judge of a
--     run is the AI runs named by its batches' deterministic keys; every attempt that did not settle as a
--     calculated cost is unknown, a missing run included. The conversation (legacy chat turns and agent chat
--     turns whose Role at turn start is this Role, with their company lookups) is counted for exa_only
--     Roles only. An agent turn has no Role of its own: its Role is the focus its conversation had when the
--     turn started, rebuilt from the focus audits, and a turn whose focus cannot be rebuilt is counted as
--     unattributed, never guessed.
--   After approval, for each origin: the candidacies of the scope's Roles whose first cpl_approved state
--     event at or before T falls in the window and whose latest state event at or before T is not
--     cpl_rejected; those with a first send at or before T (contacted); those with a replied state event at
--     or before T (replied); those whose latest matched conversation is labelled interested (interested).
--     The labelled count of the replied candidacies is split by the source of the label of that
--     conversation's latest reply. A candidacy whose label or label source is missing is unlabelled.
--
-- Doors:
--   private.autonomous_sourcing_replay_spend_between(role, from, to)             helper, no grant
--     A stub that returns one row of zeros. PRO-662 owns replay spend and replaces its body.
--   private.agent_turn_focus_role(conversation, turn start)                       helper, no grant
--   private.autonomous_sourcing_spend_parts_between(role, from, to)               helper, no grant
--   private.sourcing_run_metric_spend(run)                                        helper, no grant
--   private.sourcing_chat_conversation_spend_between(role, from, to)              helper, no grant
--   private.candidacy_outcome_metric_rows(roles, as-of, from)                     helper, no grant
--   private.load_autonomous_sourcing_outcome_metrics(actor, auth user, role, as-of, window days)  web
--     Reads only. The door is stable and takes no lock, so it waits for none and is waited for by none, and it
--     reads one snapshot. It writes no audit, outbox or idempotency row. It returns counts, micro-dollar
--     amounts, Role identifiers and closed codes: no person, candidacy, conversation, reply, run, turn,
--     result or decision identifier and no text.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_target_list_builds',
    'autonomous_sourcing_company_lookups',
    'autonomous_sourcing_learning_runs',
    'sourcing_runs',
    'sourcing_run_results',
    'sourcing_judgement_batches',
    'sourcing_chat_turns',
    'review_actions',
    'candidacies',
    'candidate_state_events',
    'campaign_memberships',
    'conversations',
    'replies',
    'messages',
    'agent_conversations',
    'agent_turns',
    'agent_tool_calls',
    'audit_events',
    'ai_runs',
    'members',
    'roles',
    'schema_revisions'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing outcome metrics rely on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)')
      is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_spend(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_month_spend_parts(uuid)') is null then
    raise exception 'A function the autonomous sourcing outcome metrics rely on is missing.';
  end if;
  if (select pg_catalog.count(*)
    from pg_catalog.pg_attribute as attribute_row
    where not attribute_row.attisdropped
      and ((attribute_row.attrelid = 'app.candidacies'::pg_catalog.regclass
          and attribute_row.attname = 'origin')
        or (attribute_row.attrelid = 'app.sourcing_runs'::pg_catalog.regclass
          and attribute_row.attname in ('source', 'cost_micro_usd', 'created_at', 'role_id'))
        or (attribute_row.attrelid = 'app.sourcing_chat_turns'::pg_catalog.regclass
          and attribute_row.attname in ('kind', 'cost_micro_usd', 'ai_run_id', 'created_at', 'role_id'))
        or (attribute_row.attrelid = 'app.sourcing_judgement_batches'::pg_catalog.regclass
          and attribute_row.attname in ('run_id', 'evaluation_job_id', 'batch_index', 'attempt_count'))
        or (attribute_row.attrelid = 'app.review_actions'::pg_catalog.regclass
          and attribute_row.attname in ('supersedes_review_action_id', 'occurred_at', 'action',
            'sourcing_run_result_id', 'candidacy_id'))
        or (attribute_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
          and attribute_row.attname in ('provider_cost_micro_usd', 'provider_dispatched_at',
            'tool_name', 'turn_id'))
        or (attribute_row.attrelid = 'app.agent_turns'::pg_catalog.regclass
          and attribute_row.attname in ('started_at', 'ai_run_id', 'conversation_id'))
        or (attribute_row.attrelid = 'app.replies'::pg_catalog.regclass
          and attribute_row.attname in ('current_label_source', 'received_at'))
        or (attribute_row.attrelid = 'app.conversations'::pg_catalog.regclass
          and attribute_row.attname in ('current_label', 'last_inbound_at', 'triage_state',
            'status', 'candidacy_id'))
        or (attribute_row.attrelid = 'app.campaign_memberships'::pg_catalog.regclass
          and attribute_row.attname = 'first_sent_at')
        or (attribute_row.attrelid = 'app.ai_runs'::pg_catalog.regclass
          and attribute_row.attname in ('cost_micro_usd', 'cost_calculation_status')))) <> 36 then
    raise exception 'A column the autonomous sourcing outcome metrics rely on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure('private.agent_turn_focus_role(uuid,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_spend_parts_between(uuid,timestamp with time zone,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure('private.sourcing_run_metric_spend(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.sourcing_chat_conversation_spend_between(uuid,timestamp with time zone,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.candidacy_outcome_metric_rows(uuid[],timestamp with time zone,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)')
      is not null then
    raise exception 'The autonomous sourcing outcome metrics already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Replay spend of a Role between two times: the exclusive start (null for no start) and the inclusive end.
-- One row, always. PRO-662 owns the replay accounting and replaces this body with the real figures; until
-- then no replay spend exists and the row is zeros. Replay spend is never part of a cycle's cost, so the
-- door reports it on its own line and adds it to no other figure.
create function private.autonomous_sourcing_replay_spend_between(
  p_role_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  replay_count integer,
  ai_charged bigint,
  ai_known bigint,
  ai_unknown integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select 0, 0::bigint, 0::bigint, 0;
$function$;

-- The Role an agent conversation was about when one of its turns started. The Role of a conversation is
-- mutable and every change writes an agent.conversation_focus_set audit with the new Role, so the latest
-- audit at or before the turn's start is the focus then (a focus with no Role is known, with a null Role).
-- A conversation that never changed focus has the Role it was created with. Otherwise the focus then is
-- not known: the conversation changed later and nothing says what it was before.
create function private.agent_turn_focus_role(p_conversation_id uuid, p_started_at timestamptz)
returns table (role_id uuid, known boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    case when latest.found then latest.role_id else conversation_row.role_id end,
    (coalesce(latest.found, false) or not exists (
      select 1 from app.audit_events as audit_row
      where audit_row.action = 'agent.conversation_focus_set'
        and audit_row.resource_type = 'agent_conversation'
        and audit_row.resource_id = conversation_row.id))
  from app.agent_conversations as conversation_row
  left join lateral (
    select true as found, (audit_row.after_json ->> 'roleId')::uuid as role_id
    from app.audit_events as audit_row
    where audit_row.action = 'agent.conversation_focus_set'
      and audit_row.resource_type = 'agent_conversation'
      and audit_row.resource_id = conversation_row.id
      and audit_row.occurred_at <= p_started_at
    order by audit_row.occurred_at desc, audit_row.id desc
    limit 1
  ) as latest on true
  where conversation_row.id = p_conversation_id;
$function$;

-- A Role's spend outside its cycles between two times (exclusive start, null for none; inclusive end), by
-- source and each attributed by its own created_at, with the rules and the columns of
-- private.autonomous_sourcing_month_spend_parts for its three sources outside cycles: the agent cost of the
-- target list builds with the lookups of their proposals, the lookups that belong to no cycle and no
-- proposal (a Member's company check) and the agent cost of the learning runs. Over the current UTC month
-- the three rows equal the month parts of those sources.
create function private.autonomous_sourcing_spend_parts_between(
  p_role_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  source text,
  item_count integer,
  exa_charged bigint,
  exa_known bigint,
  exa_unknown integer,
  ai_charged bigint,
  ai_known bigint,
  ai_unknown integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  return query
  select 'target_list_builds'::text,
    builds.item_count,
    proposal_lookups.charged_value,
    proposal_lookups.known_value,
    proposal_lookups.unknown_value,
    builds.charged_value,
    builds.known_value,
    builds.unknown_value
  from (
    select
      pg_catalog.count(*)::integer as item_count,
      coalesce(pg_catalog.sum(build_row.ai_cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(run_row.cost_micro_usd) filter (
        where run_row.cost_calculation_status = 'calculated'), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (
        where run_row.cost_calculation_status in ('unpriced', 'unknown')))::integer
        as unknown_value
    from app.autonomous_sourcing_target_list_builds as build_row
    left join app.ai_runs as run_row on run_row.id = build_row.ai_run_id
    where build_row.role_id = p_role_id
      and (p_from is null or build_row.created_at > p_from)
      and build_row.created_at <= p_to
  ) as builds
  cross join (
    select
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd) filter (
        where lookup_row.cost_reported), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (where lookup_row.cost_reported is false))::integer
        as unknown_value
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.role_id = p_role_id
      and lookup_row.cycle_id is null
      and lookup_row.proposal_id is not null
      and (p_from is null or lookup_row.created_at > p_from)
      and lookup_row.created_at <= p_to
  ) as proposal_lookups;

  return query
  select 'company_checks'::text,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint,
    coalesce(pg_catalog.sum(lookup_row.cost_micro_usd) filter (
      where lookup_row.cost_reported), 0)::bigint,
    (pg_catalog.count(*) filter (where lookup_row.cost_reported is false))::integer,
    0::bigint, 0::bigint, 0
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.role_id = p_role_id
    and lookup_row.cycle_id is null
    and lookup_row.proposal_id is null
    and (p_from is null or lookup_row.created_at > p_from)
    and lookup_row.created_at <= p_to;

  return query
  select 'learning_runs'::text,
    pg_catalog.count(*)::integer,
    0::bigint, 0::bigint, 0,
    coalesce(pg_catalog.sum(run_row.ai_cost_micro_usd), 0)::bigint,
    coalesce(pg_catalog.sum(attempt.known_micro_usd), 0)::bigint,
    coalesce(pg_catalog.sum(attempt.unknown_count), 0)::integer
  from app.autonomous_sourcing_learning_runs as run_row
  cross join lateral private.autonomous_sourcing_ai_attempt_costs(
    'autonomous_sourcing_learning',
    'autonomous-sourcing-learning:' || run_row.id::text || ':',
    run_row.attempt_count::integer) as attempt
  where run_row.role_id = p_role_id
    and (p_from is null or run_row.created_at > p_from)
    and run_row.created_at <= p_to;
end
$function$;

-- What one chat-driven search run cost. The search is the stored cost of the run (it may include the list
-- price of a page the provider reported no cost for, and nothing separates the two). The judge is the AI
-- runs of the run's judgement batches, found through their deterministic keys
-- <evaluation job>:<batch index>:<attempt> for every attempt the batch made: known is the sum of the
-- calculated costs, and every other attempt is unknown, an unpriced or unknown run, a run before costs were
-- recorded, a run still processing and an attempt whose run is missing included.
create function private.sourcing_run_metric_spend(p_run_id uuid)
returns table (
  search_stored_micro_usd bigint,
  judge_known_micro_usd bigint,
  judge_unknown integer,
  judge_runs integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    run_row.cost_micro_usd,
    coalesce(judge.known_value, 0)::bigint,
    (judge.attempts - judge.calculated)::integer,
    judge.attempts::integer
  from app.sourcing_runs as run_row
  cross join lateral (
    select
      pg_catalog.count(*) as attempts,
      pg_catalog.count(ai_row.id) filter (
        where ai_row.cost_calculation_status = 'calculated') as calculated,
      pg_catalog.sum(ai_row.cost_micro_usd) filter (
        where ai_row.cost_calculation_status = 'calculated') as known_value
    from app.sourcing_judgement_batches as batch_row
    cross join lateral pg_catalog.generate_series(1, batch_row.attempt_count::integer)
      as attempt(attempt_number)
    left join app.ai_runs as ai_row
      on ai_row.capability = 'sourcing_profile_judgement'
      and ai_row.idempotency_key = batch_row.evaluation_job_id::text || ':'
        || batch_row.batch_index::text || ':' || attempt.attempt_number::text
    where batch_row.run_id = run_row.id
  ) as judge
  where run_row.id = p_run_id;
$function$;

-- What the conversations about a Role cost between two times (exclusive start, null for none; inclusive
-- end). Legacy sourcing chat turns (kind message, with an AI run) of the Role by their creation: the AI cost
-- through the turn's run and the provider cost stored on the turn. Agent chat turns by their start whose
-- focus at start is the Role: the AI cost through the turn's run, and the company lookups of those turns,
-- known where the provider reported a cost and unknown where a lookup was dispatched with none. An AI run
-- that did not settle as a calculated cost is unknown. A turn whose focus is not known, in a conversation
-- whose Role is now this one, is counted as unattributed and in no cost.
create function private.sourcing_chat_conversation_spend_between(
  p_role_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  legacy_turns integer,
  legacy_ai_known bigint,
  legacy_ai_unknown integer,
  legacy_provider_micro_usd bigint,
  agent_turns integer,
  agent_ai_known bigint,
  agent_ai_unknown integer,
  agent_unattributed_turns integer,
  lookup_known_micro_usd bigint,
  lookup_unknown integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  return query
  with legacy as (
    select
      pg_catalog.count(*)::integer as turn_count,
      coalesce(pg_catalog.sum(ai_row.cost_micro_usd) filter (
        where ai_row.cost_calculation_status = 'calculated'), 0)::bigint as known_value,
      (pg_catalog.count(*) - pg_catalog.count(*) filter (
        where ai_row.cost_calculation_status = 'calculated'))::integer as unknown_value,
      coalesce(pg_catalog.sum(turn_row.cost_micro_usd), 0)::bigint as provider_value
    from app.sourcing_chat_turns as turn_row
    left join app.ai_runs as ai_row on ai_row.id = turn_row.ai_run_id
    where turn_row.role_id = p_role_id
      and turn_row.kind = 'message'
      and turn_row.ai_run_id is not null
      and (p_from is null or turn_row.created_at > p_from)
      and turn_row.created_at <= p_to
  ),
  focused as (
    select turn_row.id as turn_id, turn_row.ai_run_id, focus.role_id, focus.known,
      conversation_row.role_id as current_role_id
    from app.agent_turns as turn_row
    join app.agent_conversations as conversation_row
      on conversation_row.id = turn_row.conversation_id
    cross join lateral private.agent_turn_focus_role(conversation_row.id, turn_row.started_at)
      as focus
    where (p_from is null or turn_row.started_at > p_from)
      and turn_row.started_at <= p_to
      and (conversation_row.role_id = p_role_id
        or exists (
          select 1 from app.audit_events as audit_row
          where audit_row.action = 'agent.conversation_focus_set'
            and audit_row.resource_type = 'agent_conversation'
            and audit_row.resource_id = conversation_row.id
            and (audit_row.after_json ->> 'roleId') = p_role_id::text))
  ),
  attributed as (
    select focused.turn_id, focused.ai_run_id
    from focused
    where focused.known and focused.role_id = p_role_id
  ),
  agent as (
    select
      pg_catalog.count(*)::integer as turn_count,
      coalesce(pg_catalog.sum(ai_row.cost_micro_usd) filter (
        where ai_row.cost_calculation_status = 'calculated'), 0)::bigint as known_value,
      (pg_catalog.count(*) - pg_catalog.count(*) filter (
        where ai_row.cost_calculation_status = 'calculated'))::integer as unknown_value
    from attributed
    left join app.ai_runs as ai_row on ai_row.id = attributed.ai_run_id
  ),
  lookups as (
    select
      coalesce(pg_catalog.sum(call_row.provider_cost_micro_usd), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (
        where call_row.provider_dispatched_at is not null
          and call_row.provider_cost_micro_usd is null))::integer as unknown_value
    from app.agent_tool_calls as call_row
    where call_row.tool_name = 'company_lookup'
      and call_row.turn_id in (select attributed.turn_id from attributed)
  )
  select
    legacy.turn_count, legacy.known_value, legacy.unknown_value, legacy.provider_value,
    agent.turn_count, agent.known_value, agent.unknown_value,
    (select pg_catalog.count(*)::integer from focused
      where not focused.known and focused.current_role_id = p_role_id),
    lookups.known_value, lookups.unknown_value
  from legacy
  cross join agent
  cross join lookups;
end
$function$;

-- One row for each candidacy of the Roles that was approved in the window and not rejected since, with how
-- far it got: contacted (a first send at or before the as-of time), replied (contacted and a replied state
-- event at or before it), interested (replied and the candidacy's latest matched conversation is labelled
-- interested) and who set that label. The latest conversation is the matched triage conversation with the
-- greatest last inbound time, the greater identifier winning a tie; its label source is that of the
-- conversation's latest reply. Labels are read as they are now. No candidacy, person or conversation
-- identifier and no text is returned.
create function private.candidacy_outcome_metric_rows(
  p_role_ids uuid[],
  p_as_of timestamptz,
  p_from timestamptz
)
returns table (
  role_id uuid,
  origin text,
  contacted boolean,
  replied boolean,
  interested boolean,
  label_source text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    candidacy_row.role_id,
    candidacy_row.origin,
    contact.contacted,
    (contact.contacted and reply_event.replied),
    (contact.contacted and reply_event.replied and labelled.label_source is not null
      and labelled.label = 'interested'),
    case when contact.contacted and reply_event.replied then labelled.label_source end
  from app.candidacies as candidacy_row
  cross join lateral (
    select event_row.occurred_at
    from app.candidate_state_events as event_row
    where event_row.candidacy_id = candidacy_row.id
      and event_row.to_state = 'cpl_approved'
      and event_row.occurred_at <= p_as_of
    order by event_row.occurred_at, event_row.sequence_number
    limit 1
  ) as first_approval
  cross join lateral (
    select event_row.to_state
    from app.candidate_state_events as event_row
    where event_row.candidacy_id = candidacy_row.id
      and event_row.occurred_at <= p_as_of
    order by event_row.occurred_at desc, event_row.sequence_number desc
    limit 1
  ) as latest_state
  cross join lateral (
    select exists (
      select 1 from app.campaign_memberships as membership_row
      where membership_row.candidacy_id = candidacy_row.id
        and membership_row.first_sent_at <= p_as_of) as contacted
  ) as contact
  cross join lateral (
    select exists (
      select 1 from app.candidate_state_events as event_row
      where event_row.candidacy_id = candidacy_row.id
        and event_row.to_state = 'replied'
        and event_row.occurred_at <= p_as_of) as replied
  ) as reply_event
  left join lateral (
    select
      conversation_row.current_label::text as label,
      case when conversation_row.current_label is not null
        then latest_reply.current_label_source end as label_source
    from app.conversations as conversation_row
    left join lateral (
      select reply_row.current_label_source
      from app.replies as reply_row
      join app.messages as message_row on message_row.id = reply_row.message_id
      where message_row.conversation_id = conversation_row.id
      order by reply_row.received_at desc, reply_row.message_id desc
      limit 1
    ) as latest_reply on true
    where conversation_row.candidacy_id = candidacy_row.id
      and conversation_row.status <> 'unmatched'
      and conversation_row.triage_state is not null
    order by conversation_row.last_inbound_at desc nulls last, conversation_row.id desc
    limit 1
  ) as labelled on true
  where candidacy_row.role_id = any (p_role_ids)
    and (p_from is null or first_approval.occurred_at > p_from)
    and first_approval.occurred_at <= p_as_of
    and latest_state.to_state <> 'cpl_rejected';
$function$;

-- ---------------------------------------------------------------------------
-- 2. Web read: what an approved candidate cost and what came of it
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_outcome_metrics(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_as_of timestamptz,
  p_window_days integer
)
returns table (
  outcome text,
  metrics_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  window_start timestamptz;
  built_json jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_as_of is null
    or (p_window_days is not null and p_window_days not in (30, 90, 365)) then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if p_role_id is not null
    and not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  window_start := case when p_window_days is null then null
    else p_as_of - p_window_days * interval '24 hours' end;

  with scope_cycles as (
    select cycle_row.id as cycle_id, cycle_row.role_id
    from app.autonomous_sourcing_cycles as cycle_row
    where (p_role_id is null or cycle_row.role_id = p_role_id)
      and cycle_row.created_at <= p_as_of
      and (window_start is null or cycle_row.created_at > window_start)
  ),
  scope_roles as (
    select p_role_id as role_id
    where p_role_id is not null
    union
    select distinct scope_row.role_id
    from scope_cycles as scope_row
    where p_role_id is null
  ),
  approved_counts as (
    select shown_row.role_id,
      pg_catalog.count(*)::integer as approved_count
    from private.autonomous_sourcing_review_metric_rows(p_role_id, p_as_of, window_start)
      as shown_row
    where shown_row.current_decision = 'approved'
    group by shown_row.role_id
  ),
  cycle_spend as (
    select scope_row.role_id,
      pg_catalog.count(*)::integer as cycles_count,
      coalesce(pg_catalog.sum(spend.exa_charged), 0)::bigint as exa_charged,
      coalesce(pg_catalog.sum(spend.exa_known), 0)::bigint as exa_known,
      coalesce(pg_catalog.sum(spend.exa_unknown), 0)::integer as exa_unknown,
      coalesce(pg_catalog.sum(spend.ai_charged), 0)::bigint as ai_charged,
      coalesce(pg_catalog.sum(spend.ai_known), 0)::bigint as ai_known,
      coalesce(pg_catalog.sum(spend.ai_unknown), 0)::integer as ai_unknown,
      coalesce(pg_catalog.sum(spend.calls_in_flight), 0)::integer as calls_in_flight
    from scope_cycles as scope_row
    cross join lateral private.autonomous_sourcing_cycle_spend(scope_row.cycle_id) as spend
    group by scope_row.role_id
  ),
  outside_spend as (
    select scope_role.role_id,
      (coalesce(pg_catalog.sum(part.item_count) filter (
        where part.source = 'target_list_builds'), 0))::integer as tlb_count,
      (coalesce(pg_catalog.sum(part.exa_charged) filter (
        where part.source = 'target_list_builds'), 0))::bigint as tlb_exa_charged,
      (coalesce(pg_catalog.sum(part.exa_known) filter (
        where part.source = 'target_list_builds'), 0))::bigint as tlb_exa_known,
      (coalesce(pg_catalog.sum(part.exa_unknown) filter (
        where part.source = 'target_list_builds'), 0))::integer as tlb_exa_unknown,
      (coalesce(pg_catalog.sum(part.ai_charged) filter (
        where part.source = 'target_list_builds'), 0))::bigint as tlb_ai_charged,
      (coalesce(pg_catalog.sum(part.ai_known) filter (
        where part.source = 'target_list_builds'), 0))::bigint as tlb_ai_known,
      (coalesce(pg_catalog.sum(part.ai_unknown) filter (
        where part.source = 'target_list_builds'), 0))::integer as tlb_ai_unknown,
      (coalesce(pg_catalog.sum(part.item_count) filter (
        where part.source = 'company_checks'), 0))::integer as cc_count,
      (coalesce(pg_catalog.sum(part.exa_charged) filter (
        where part.source = 'company_checks'), 0))::bigint as cc_exa_charged,
      (coalesce(pg_catalog.sum(part.exa_known) filter (
        where part.source = 'company_checks'), 0))::bigint as cc_exa_known,
      (coalesce(pg_catalog.sum(part.exa_unknown) filter (
        where part.source = 'company_checks'), 0))::integer as cc_exa_unknown,
      (coalesce(pg_catalog.sum(part.item_count) filter (
        where part.source = 'learning_runs'), 0))::integer as lr_count,
      (coalesce(pg_catalog.sum(part.ai_charged) filter (
        where part.source = 'learning_runs'), 0))::bigint as lr_ai_charged,
      (coalesce(pg_catalog.sum(part.ai_known) filter (
        where part.source = 'learning_runs'), 0))::bigint as lr_ai_known,
      (coalesce(pg_catalog.sum(part.ai_unknown) filter (
        where part.source = 'learning_runs'), 0))::integer as lr_ai_unknown
    from scope_roles as scope_role
    cross join lateral private.autonomous_sourcing_spend_parts_between(
      scope_role.role_id, window_start, p_as_of) as part
    group by scope_role.role_id
  ),
  replay_spend as (
    select scope_role.role_id,
      replay.replay_count as replay_count,
      replay.ai_charged as replay_ai_charged,
      replay.ai_known as replay_ai_known,
      replay.ai_unknown as replay_ai_unknown
    from scope_roles as scope_role
    cross join lateral private.autonomous_sourcing_replay_spend_between(
      scope_role.role_id, window_start, p_as_of) as replay
  ),
  chat_search_runs as (
    select run_row.id as run_id, run_row.role_id, run_row.source::text as source
    from app.sourcing_runs as run_row
    where run_row.role_id in (select scope_role.role_id from scope_roles as scope_role)
      and private.is_search_run_source(run_row.source)
      and run_row.created_at <= p_as_of
      and (window_start is null or run_row.created_at > window_start)
  ),
  chat_roles as (
    select scope_role.role_id,
      (pg_catalog.count(*) filter (where search_run.source = 'exa_search'))::integer as exa_runs,
      (pg_catalog.count(*) filter (where search_run.source <> 'exa_search'))::integer as crust_runs,
      case
        when pg_catalog.count(*) filter (where search_run.source = 'exa_search') > 0 then
          case when pg_catalog.count(*) filter (where search_run.source <> 'exa_search') > 0
            then 'partly_crustdata' else 'exa_only' end
        else
          case when pg_catalog.count(*) filter (where search_run.source <> 'exa_search') > 0
            then 'crustdata_only' else 'no_chat_runs' end
      end as comparability
    from scope_roles as scope_role
    left join chat_search_runs as search_run on search_run.role_id = scope_role.role_id
    group by scope_role.role_id
  ),
  chat_approvals as (
    select approval.role_id,
      (pg_catalog.count(distinct approval.candidacy_id) filter (
        where approval.source = 'exa_search'))::integer as approved,
      (pg_catalog.count(distinct approval.candidacy_id) filter (
        where approval.source <> 'exa_search'))::integer as approved_crust
    from (
      select search_run.role_id, search_run.source, review_row.candidacy_id
      from chat_search_runs as search_run
      join app.sourcing_run_results as result_row on result_row.sourcing_run_id = search_run.run_id
      join app.review_actions as review_row on review_row.sourcing_run_result_id = result_row.id
      join app.candidacies as candidacy_row on candidacy_row.id = review_row.candidacy_id
      where review_row.action = 'approve'
        and review_row.occurred_at <= p_as_of
        and candidacy_row.origin = 'sourcing'
        and not exists (
          select 1 from app.review_actions as later_row
          where later_row.supersedes_review_action_id = review_row.id
            and later_row.occurred_at <= p_as_of)
    ) as approval
    group by approval.role_id
  ),
  chat_spend as (
    select search_run.role_id,
      coalesce(pg_catalog.sum(spend.search_stored_micro_usd), 0)::bigint as search_stored,
      coalesce(pg_catalog.sum(spend.judge_known_micro_usd), 0)::bigint as judge_known,
      coalesce(pg_catalog.sum(spend.judge_unknown), 0)::integer as judge_unknown
    from chat_search_runs as search_run
    cross join lateral private.sourcing_run_metric_spend(search_run.run_id) as spend
    where search_run.source = 'exa_search'
    group by search_run.role_id
  ),
  conversation_spend as (
    select chat_row.role_id,
      spend.legacy_turns,
      spend.agent_turns,
      spend.agent_unattributed_turns as unattributed_turns,
      (spend.legacy_ai_known + spend.agent_ai_known)::bigint as conv_ai_known,
      (spend.legacy_ai_unknown + spend.agent_ai_unknown)::integer as conv_ai_unknown,
      (spend.legacy_provider_micro_usd + spend.lookup_known_micro_usd)::bigint as provider_known,
      spend.lookup_unknown as provider_unknown
    from chat_roles as chat_row
    cross join lateral private.sourcing_chat_conversation_spend_between(
      chat_row.role_id, window_start, p_as_of) as spend
    where chat_row.comparability = 'exa_only'
  ),
  outcome_rows as (
    select * from private.candidacy_outcome_metric_rows(
      array(select scope_role.role_id from scope_roles as scope_role), p_as_of, window_start)
  ),
  outcome_counts as (
    select outcome_row.role_id,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing'))::integer as src_approved,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.contacted))::integer as src_contacted,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.replied))::integer as src_replied,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.interested))::integer as src_interested,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.replied and outcome_row.label_source = 'ai'))::integer as src_labelled_ai,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.replied and outcome_row.label_source = 'member'))::integer as src_labelled_member,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.replied and outcome_row.label_source is null))::integer as src_unlabelled,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.interested and outcome_row.label_source = 'ai'))::integer as src_interested_ai,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'sourcing' and outcome_row.interested and outcome_row.label_source = 'member'))::integer as src_interested_member,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing'))::integer as auto_approved,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.contacted))::integer as auto_contacted,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.replied))::integer as auto_replied,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.interested))::integer as auto_interested,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.replied and outcome_row.label_source = 'ai'))::integer as auto_labelled_ai,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.replied and outcome_row.label_source = 'member'))::integer as auto_labelled_member,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.replied and outcome_row.label_source is null))::integer as auto_unlabelled,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.interested and outcome_row.label_source = 'ai'))::integer as auto_interested_ai,
      (pg_catalog.count(*) filter (where outcome_row.origin = 'autonomous_sourcing' and outcome_row.interested and outcome_row.label_source = 'member'))::integer as auto_interested_member
    from outcome_rows as outcome_row
    group by outcome_row.role_id
  ),
  role_figures as (
    select
      scope_role.role_id,
      chat_row.comparability,
      coalesce(spend_row.cycles_count, 0)::integer as cycles_count,
      coalesce(approved_row.approved_count, 0)::integer as approved_count,
      coalesce(spend_row.exa_charged, 0)::bigint as exa_charged,
      coalesce(spend_row.exa_known, 0)::bigint as exa_known,
      coalesce(spend_row.exa_unknown, 0)::integer as exa_unknown,
      coalesce(spend_row.ai_charged, 0)::bigint as ai_charged,
      coalesce(spend_row.ai_known, 0)::bigint as ai_known,
      coalesce(spend_row.ai_unknown, 0)::integer as ai_unknown,
      coalesce(spend_row.calls_in_flight, 0)::integer as calls_in_flight,
      coalesce(outside_row.tlb_count, 0)::integer as tlb_count,
      coalesce(outside_row.tlb_exa_charged, 0)::bigint as tlb_exa_charged,
      coalesce(outside_row.tlb_exa_known, 0)::bigint as tlb_exa_known,
      coalesce(outside_row.tlb_exa_unknown, 0)::integer as tlb_exa_unknown,
      coalesce(outside_row.tlb_ai_charged, 0)::bigint as tlb_ai_charged,
      coalesce(outside_row.tlb_ai_known, 0)::bigint as tlb_ai_known,
      coalesce(outside_row.tlb_ai_unknown, 0)::integer as tlb_ai_unknown,
      coalesce(outside_row.cc_count, 0)::integer as cc_count,
      coalesce(outside_row.cc_exa_charged, 0)::bigint as cc_exa_charged,
      coalesce(outside_row.cc_exa_known, 0)::bigint as cc_exa_known,
      coalesce(outside_row.cc_exa_unknown, 0)::integer as cc_exa_unknown,
      coalesce(outside_row.lr_count, 0)::integer as lr_count,
      coalesce(outside_row.lr_ai_charged, 0)::bigint as lr_ai_charged,
      coalesce(outside_row.lr_ai_known, 0)::bigint as lr_ai_known,
      coalesce(outside_row.lr_ai_unknown, 0)::integer as lr_ai_unknown,
      coalesce(replay_row.replay_count, 0)::integer as replay_count,
      coalesce(replay_row.replay_ai_charged, 0)::bigint as replay_ai_charged,
      coalesce(replay_row.replay_ai_known, 0)::bigint as replay_ai_known,
      coalesce(replay_row.replay_ai_unknown, 0)::integer as replay_ai_unknown,
      chat_row.exa_runs::integer as exa_runs,
      chat_row.crust_runs::integer as crust_runs,
      (case when chat_row.comparability = 'exa_only' then 1 else 0 end)::integer as roles_exa_only,
      (case when chat_row.comparability = 'partly_crustdata' then 1 else 0 end)::integer as roles_partly_crustdata,
      (case when chat_row.comparability = 'crustdata_only' then 1 else 0 end)::integer as roles_crustdata_only,
      (case when chat_row.comparability = 'no_chat_runs' then 1 else 0 end)::integer as roles_no_chat_runs,
      coalesce(approval_row.approved, 0)::integer as chat_approved,
      coalesce(approval_row.approved_crust, 0)::integer as chat_approved_crust,
      coalesce(chat_spend_row.search_stored, 0)::bigint as search_stored,
      coalesce(chat_spend_row.judge_known, 0)::bigint as judge_known,
      coalesce(chat_spend_row.judge_unknown, 0)::integer as judge_unknown,
      (case when chat_row.comparability = 'exa_only' then 1 else 0 end)::integer as conv_roles,
      (case when chat_row.comparability = 'exa_only' then coalesce(approval_row.approved, 0) else 0 end)::integer as conv_approved,
      (case when chat_row.comparability = 'exa_only' then coalesce(chat_spend_row.search_stored, 0) else 0 end)::bigint as conv_search_stored,
      (case when chat_row.comparability = 'exa_only' then coalesce(chat_spend_row.judge_known, 0) else 0 end)::bigint as conv_judge_known,
      (case when chat_row.comparability = 'exa_only' then coalesce(chat_spend_row.judge_unknown, 0) else 0 end)::integer as conv_judge_unknown,
      coalesce(conversation_row.legacy_turns, 0)::integer as legacy_turns,
      coalesce(conversation_row.agent_turns, 0)::integer as agent_turns,
      coalesce(conversation_row.unattributed_turns, 0)::integer as unattributed_turns,
      coalesce(conversation_row.conv_ai_known, 0)::bigint as conv_ai_known,
      coalesce(conversation_row.conv_ai_unknown, 0)::integer as conv_ai_unknown,
      coalesce(conversation_row.provider_known, 0)::bigint as provider_known,
      coalesce(conversation_row.provider_unknown, 0)::integer as provider_unknown,
      coalesce(outcome_row.src_approved, 0)::integer as src_approved,
      coalesce(outcome_row.src_contacted, 0)::integer as src_contacted,
      coalesce(outcome_row.src_replied, 0)::integer as src_replied,
      coalesce(outcome_row.src_interested, 0)::integer as src_interested,
      coalesce(outcome_row.src_labelled_ai, 0)::integer as src_labelled_ai,
      coalesce(outcome_row.src_labelled_member, 0)::integer as src_labelled_member,
      coalesce(outcome_row.src_unlabelled, 0)::integer as src_unlabelled,
      coalesce(outcome_row.src_interested_ai, 0)::integer as src_interested_ai,
      coalesce(outcome_row.src_interested_member, 0)::integer as src_interested_member,
      coalesce(outcome_row.auto_approved, 0)::integer as auto_approved,
      coalesce(outcome_row.auto_contacted, 0)::integer as auto_contacted,
      coalesce(outcome_row.auto_replied, 0)::integer as auto_replied,
      coalesce(outcome_row.auto_interested, 0)::integer as auto_interested,
      coalesce(outcome_row.auto_labelled_ai, 0)::integer as auto_labelled_ai,
      coalesce(outcome_row.auto_labelled_member, 0)::integer as auto_labelled_member,
      coalesce(outcome_row.auto_unlabelled, 0)::integer as auto_unlabelled,
      coalesce(outcome_row.auto_interested_ai, 0)::integer as auto_interested_ai,
      coalesce(outcome_row.auto_interested_member, 0)::integer as auto_interested_member
    from scope_roles as scope_role
    join chat_roles as chat_row on chat_row.role_id = scope_role.role_id
    left join approved_counts as approved_row on approved_row.role_id = scope_role.role_id
    left join cycle_spend as spend_row on spend_row.role_id = scope_role.role_id
    left join outside_spend as outside_row on outside_row.role_id = scope_role.role_id
    left join replay_spend as replay_row on replay_row.role_id = scope_role.role_id
    left join chat_approvals as approval_row on approval_row.role_id = scope_role.role_id
    left join chat_spend as chat_spend_row on chat_spend_row.role_id = scope_role.role_id
    left join conversation_spend as conversation_row on conversation_row.role_id = scope_role.role_id
    left join outcome_counts as outcome_row on outcome_row.role_id = scope_role.role_id
  ),
  total_figure as (
    select
      coalesce(pg_catalog.sum(figure.cycles_count), 0)::integer as cycles_count,
      coalesce(pg_catalog.sum(figure.approved_count), 0)::integer as approved_count,
      coalesce(pg_catalog.sum(figure.exa_charged), 0)::bigint as exa_charged,
      coalesce(pg_catalog.sum(figure.exa_known), 0)::bigint as exa_known,
      coalesce(pg_catalog.sum(figure.exa_unknown), 0)::integer as exa_unknown,
      coalesce(pg_catalog.sum(figure.ai_charged), 0)::bigint as ai_charged,
      coalesce(pg_catalog.sum(figure.ai_known), 0)::bigint as ai_known,
      coalesce(pg_catalog.sum(figure.ai_unknown), 0)::integer as ai_unknown,
      coalesce(pg_catalog.sum(figure.calls_in_flight), 0)::integer as calls_in_flight,
      coalesce(pg_catalog.sum(figure.tlb_count), 0)::integer as tlb_count,
      coalesce(pg_catalog.sum(figure.tlb_exa_charged), 0)::bigint as tlb_exa_charged,
      coalesce(pg_catalog.sum(figure.tlb_exa_known), 0)::bigint as tlb_exa_known,
      coalesce(pg_catalog.sum(figure.tlb_exa_unknown), 0)::integer as tlb_exa_unknown,
      coalesce(pg_catalog.sum(figure.tlb_ai_charged), 0)::bigint as tlb_ai_charged,
      coalesce(pg_catalog.sum(figure.tlb_ai_known), 0)::bigint as tlb_ai_known,
      coalesce(pg_catalog.sum(figure.tlb_ai_unknown), 0)::integer as tlb_ai_unknown,
      coalesce(pg_catalog.sum(figure.cc_count), 0)::integer as cc_count,
      coalesce(pg_catalog.sum(figure.cc_exa_charged), 0)::bigint as cc_exa_charged,
      coalesce(pg_catalog.sum(figure.cc_exa_known), 0)::bigint as cc_exa_known,
      coalesce(pg_catalog.sum(figure.cc_exa_unknown), 0)::integer as cc_exa_unknown,
      coalesce(pg_catalog.sum(figure.lr_count), 0)::integer as lr_count,
      coalesce(pg_catalog.sum(figure.lr_ai_charged), 0)::bigint as lr_ai_charged,
      coalesce(pg_catalog.sum(figure.lr_ai_known), 0)::bigint as lr_ai_known,
      coalesce(pg_catalog.sum(figure.lr_ai_unknown), 0)::integer as lr_ai_unknown,
      coalesce(pg_catalog.sum(figure.replay_count), 0)::integer as replay_count,
      coalesce(pg_catalog.sum(figure.replay_ai_charged), 0)::bigint as replay_ai_charged,
      coalesce(pg_catalog.sum(figure.replay_ai_known), 0)::bigint as replay_ai_known,
      coalesce(pg_catalog.sum(figure.replay_ai_unknown), 0)::integer as replay_ai_unknown,
      coalesce(pg_catalog.sum(figure.exa_runs), 0)::integer as exa_runs,
      coalesce(pg_catalog.sum(figure.crust_runs), 0)::integer as crust_runs,
      coalesce(pg_catalog.sum(figure.roles_exa_only), 0)::integer as roles_exa_only,
      coalesce(pg_catalog.sum(figure.roles_partly_crustdata), 0)::integer as roles_partly_crustdata,
      coalesce(pg_catalog.sum(figure.roles_crustdata_only), 0)::integer as roles_crustdata_only,
      coalesce(pg_catalog.sum(figure.roles_no_chat_runs), 0)::integer as roles_no_chat_runs,
      coalesce(pg_catalog.sum(figure.chat_approved), 0)::integer as chat_approved,
      coalesce(pg_catalog.sum(figure.chat_approved_crust), 0)::integer as chat_approved_crust,
      coalesce(pg_catalog.sum(figure.search_stored), 0)::bigint as search_stored,
      coalesce(pg_catalog.sum(figure.judge_known), 0)::bigint as judge_known,
      coalesce(pg_catalog.sum(figure.judge_unknown), 0)::integer as judge_unknown,
      coalesce(pg_catalog.sum(figure.conv_roles), 0)::integer as conv_roles,
      coalesce(pg_catalog.sum(figure.conv_approved), 0)::integer as conv_approved,
      coalesce(pg_catalog.sum(figure.conv_search_stored), 0)::bigint as conv_search_stored,
      coalesce(pg_catalog.sum(figure.conv_judge_known), 0)::bigint as conv_judge_known,
      coalesce(pg_catalog.sum(figure.conv_judge_unknown), 0)::integer as conv_judge_unknown,
      coalesce(pg_catalog.sum(figure.legacy_turns), 0)::integer as legacy_turns,
      coalesce(pg_catalog.sum(figure.agent_turns), 0)::integer as agent_turns,
      coalesce(pg_catalog.sum(figure.unattributed_turns), 0)::integer as unattributed_turns,
      coalesce(pg_catalog.sum(figure.conv_ai_known), 0)::bigint as conv_ai_known,
      coalesce(pg_catalog.sum(figure.conv_ai_unknown), 0)::integer as conv_ai_unknown,
      coalesce(pg_catalog.sum(figure.provider_known), 0)::bigint as provider_known,
      coalesce(pg_catalog.sum(figure.provider_unknown), 0)::integer as provider_unknown,
      coalesce(pg_catalog.sum(figure.src_approved), 0)::integer as src_approved,
      coalesce(pg_catalog.sum(figure.src_contacted), 0)::integer as src_contacted,
      coalesce(pg_catalog.sum(figure.src_replied), 0)::integer as src_replied,
      coalesce(pg_catalog.sum(figure.src_interested), 0)::integer as src_interested,
      coalesce(pg_catalog.sum(figure.src_labelled_ai), 0)::integer as src_labelled_ai,
      coalesce(pg_catalog.sum(figure.src_labelled_member), 0)::integer as src_labelled_member,
      coalesce(pg_catalog.sum(figure.src_unlabelled), 0)::integer as src_unlabelled,
      coalesce(pg_catalog.sum(figure.src_interested_ai), 0)::integer as src_interested_ai,
      coalesce(pg_catalog.sum(figure.src_interested_member), 0)::integer as src_interested_member,
      coalesce(pg_catalog.sum(figure.auto_approved), 0)::integer as auto_approved,
      coalesce(pg_catalog.sum(figure.auto_contacted), 0)::integer as auto_contacted,
      coalesce(pg_catalog.sum(figure.auto_replied), 0)::integer as auto_replied,
      coalesce(pg_catalog.sum(figure.auto_interested), 0)::integer as auto_interested,
      coalesce(pg_catalog.sum(figure.auto_labelled_ai), 0)::integer as auto_labelled_ai,
      coalesce(pg_catalog.sum(figure.auto_labelled_member), 0)::integer as auto_labelled_member,
      coalesce(pg_catalog.sum(figure.auto_unlabelled), 0)::integer as auto_unlabelled,
      coalesce(pg_catalog.sum(figure.auto_interested_ai), 0)::integer as auto_interested_ai,
      coalesce(pg_catalog.sum(figure.auto_interested_member), 0)::integer as auto_interested_member,
      (select pg_catalog.min(single.comparability)
        from role_figures as single
        where p_role_id is not null) as comparability
    from role_figures as figure
  ),
  role_listed as (
    select figure.*,
      pg_catalog.row_number() over (
        order by figure.approved_count desc, figure.role_id) as list_position
    from role_figures as figure
  )
  select
    pg_catalog.jsonb_build_object(
      'scope', pg_catalog.jsonb_build_object(
        'roleId', p_role_id,
        'asOf', p_as_of,
        'windowStartsAt', window_start,
        'rolesIncluded', (select pg_catalog.count(*)::integer from scope_roles)))
    || (select pg_catalog.jsonb_build_object(
        'engine', pg_catalog.jsonb_build_object(
          'cycles', pg_catalog.jsonb_build_object(
            'count', total.cycles_count,
            'approved', total.approved_count,
            'callsInFlight', total.calls_in_flight,
            'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', total.exa_charged, 'knownMicroUsd', total.exa_known, 'unknownCount', total.exa_unknown),
            'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', total.ai_charged, 'knownMicroUsd', total.ai_known, 'unknownCount', total.ai_unknown)),
          'outsideCycles', pg_catalog.jsonb_build_object(
            'targetListBuilds', pg_catalog.jsonb_build_object(
              'count', total.tlb_count,
              'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', total.tlb_exa_charged, 'knownMicroUsd', total.tlb_exa_known, 'unknownCount', total.tlb_exa_unknown),
              'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', total.tlb_ai_charged, 'knownMicroUsd', total.tlb_ai_known, 'unknownCount', total.tlb_ai_unknown)),
            'companyChecks', pg_catalog.jsonb_build_object(
              'count', total.cc_count,
              'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', total.cc_exa_charged, 'knownMicroUsd', total.cc_exa_known, 'unknownCount', total.cc_exa_unknown)),
            'learningRuns', pg_catalog.jsonb_build_object(
              'count', total.lr_count,
              'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', total.lr_ai_charged, 'knownMicroUsd', total.lr_ai_known, 'unknownCount', total.lr_ai_unknown))),
          'replay', pg_catalog.jsonb_build_object(
            'count', total.replay_count,
            'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', total.replay_ai_charged, 'knownMicroUsd', total.replay_ai_known, 'unknownCount', total.replay_ai_unknown))),
        'chat', pg_catalog.jsonb_build_object(
          'comparability', total.comparability,
          'roleCounts', pg_catalog.jsonb_build_object(
            'exa_only', total.roles_exa_only,
            'partly_crustdata', total.roles_partly_crustdata,
            'crustdata_only', total.roles_crustdata_only,
            'no_chat_runs', total.roles_no_chat_runs),
          'exaRuns', total.exa_runs,
          'crustRuns', total.crust_runs,
          'approved', total.chat_approved,
          'approvedOnCrustdataRuns', total.chat_approved_crust,
          'search', pg_catalog.jsonb_build_object('storedMicroUsd', total.search_stored),
          'judge', pg_catalog.jsonb_build_object('knownMicroUsd', total.judge_known, 'unknownCount', total.judge_unknown),
          'conversation', pg_catalog.jsonb_build_object(
            'includedRoles', total.conv_roles,
            'approved', total.conv_approved,
            'search', pg_catalog.jsonb_build_object('storedMicroUsd', total.conv_search_stored),
            'judge', pg_catalog.jsonb_build_object('knownMicroUsd', total.conv_judge_known, 'unknownCount', total.conv_judge_unknown),
            'legacyTurns', total.legacy_turns,
            'agentTurns', total.agent_turns,
            'unattributedAgentTurns', total.unattributed_turns,
            'ai', pg_catalog.jsonb_build_object('knownMicroUsd', total.conv_ai_known, 'unknownCount', total.conv_ai_unknown),
            'providerLookups', pg_catalog.jsonb_build_object('knownMicroUsd', total.provider_known, 'unknownCount', total.provider_unknown))),
        'outcomes', pg_catalog.jsonb_build_object(
          'sourcing', pg_catalog.jsonb_build_object('approved', total.src_approved, 'contacted', total.src_contacted, 'replied', total.src_replied, 'interested', total.src_interested, 'labelledByAi', total.src_labelled_ai, 'labelledByMember', total.src_labelled_member, 'unlabelled', total.src_unlabelled, 'interestedByAi', total.src_interested_ai, 'interestedByMember', total.src_interested_member),
          'autonomous_sourcing', pg_catalog.jsonb_build_object('approved', total.auto_approved, 'contacted', total.auto_contacted, 'replied', total.auto_replied, 'interested', total.auto_interested, 'labelledByAi', total.auto_labelled_ai, 'labelledByMember', total.auto_labelled_member, 'unlabelled', total.auto_unlabelled, 'interestedByAi', total.auto_interested_ai, 'interestedByMember', total.auto_interested_member))) from total_figure as total)
    || pg_catalog.jsonb_build_object(
      'perRole', case when p_role_id is null then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('roleId', figure.role_id) || pg_catalog.jsonb_build_object(
        'engine', pg_catalog.jsonb_build_object(
          'cycles', pg_catalog.jsonb_build_object(
            'count', figure.cycles_count,
            'approved', figure.approved_count,
            'callsInFlight', figure.calls_in_flight,
            'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.exa_charged, 'knownMicroUsd', figure.exa_known, 'unknownCount', figure.exa_unknown),
            'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.ai_charged, 'knownMicroUsd', figure.ai_known, 'unknownCount', figure.ai_unknown)),
          'outsideCycles', pg_catalog.jsonb_build_object(
            'targetListBuilds', pg_catalog.jsonb_build_object(
              'count', figure.tlb_count,
              'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.tlb_exa_charged, 'knownMicroUsd', figure.tlb_exa_known, 'unknownCount', figure.tlb_exa_unknown),
              'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.tlb_ai_charged, 'knownMicroUsd', figure.tlb_ai_known, 'unknownCount', figure.tlb_ai_unknown)),
            'companyChecks', pg_catalog.jsonb_build_object(
              'count', figure.cc_count,
              'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.cc_exa_charged, 'knownMicroUsd', figure.cc_exa_known, 'unknownCount', figure.cc_exa_unknown)),
            'learningRuns', pg_catalog.jsonb_build_object(
              'count', figure.lr_count,
              'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.lr_ai_charged, 'knownMicroUsd', figure.lr_ai_known, 'unknownCount', figure.lr_ai_unknown))),
          'replay', pg_catalog.jsonb_build_object(
            'count', figure.replay_count,
            'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', figure.replay_ai_charged, 'knownMicroUsd', figure.replay_ai_known, 'unknownCount', figure.replay_ai_unknown))),
        'chat', pg_catalog.jsonb_build_object(
          'comparability', figure.comparability,
          'roleCounts', pg_catalog.jsonb_build_object(
            'exa_only', figure.roles_exa_only,
            'partly_crustdata', figure.roles_partly_crustdata,
            'crustdata_only', figure.roles_crustdata_only,
            'no_chat_runs', figure.roles_no_chat_runs),
          'exaRuns', figure.exa_runs,
          'crustRuns', figure.crust_runs,
          'approved', figure.chat_approved,
          'approvedOnCrustdataRuns', figure.chat_approved_crust,
          'search', pg_catalog.jsonb_build_object('storedMicroUsd', figure.search_stored),
          'judge', pg_catalog.jsonb_build_object('knownMicroUsd', figure.judge_known, 'unknownCount', figure.judge_unknown),
          'conversation', pg_catalog.jsonb_build_object(
            'includedRoles', figure.conv_roles,
            'approved', figure.conv_approved,
            'search', pg_catalog.jsonb_build_object('storedMicroUsd', figure.conv_search_stored),
            'judge', pg_catalog.jsonb_build_object('knownMicroUsd', figure.conv_judge_known, 'unknownCount', figure.conv_judge_unknown),
            'legacyTurns', figure.legacy_turns,
            'agentTurns', figure.agent_turns,
            'unattributedAgentTurns', figure.unattributed_turns,
            'ai', pg_catalog.jsonb_build_object('knownMicroUsd', figure.conv_ai_known, 'unknownCount', figure.conv_ai_unknown),
            'providerLookups', pg_catalog.jsonb_build_object('knownMicroUsd', figure.provider_known, 'unknownCount', figure.provider_unknown))),
        'outcomes', pg_catalog.jsonb_build_object(
          'sourcing', pg_catalog.jsonb_build_object('approved', figure.src_approved, 'contacted', figure.src_contacted, 'replied', figure.src_replied, 'interested', figure.src_interested, 'labelledByAi', figure.src_labelled_ai, 'labelledByMember', figure.src_labelled_member, 'unlabelled', figure.src_unlabelled, 'interestedByAi', figure.src_interested_ai, 'interestedByMember', figure.src_interested_member),
          'autonomous_sourcing', pg_catalog.jsonb_build_object('approved', figure.auto_approved, 'contacted', figure.auto_contacted, 'replied', figure.auto_replied, 'interested', figure.auto_interested, 'labelledByAi', figure.auto_labelled_ai, 'labelledByMember', figure.auto_labelled_member, 'unlabelled', figure.auto_unlabelled, 'interestedByAi', figure.auto_interested_ai, 'interestedByMember', figure.auto_interested_member)))
          order by figure.list_position)
        from role_listed as figure
        where figure.list_position <= 500), '[]'::jsonb) end,
      'perRoleTruncated', case when p_role_id is null
        then (select pg_catalog.count(*) from role_figures) > 500 end)
  into built_json;

  return query select 'loaded'::text, built_json;
end
$function$;

comment on function private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-661. A Role''s replay spend between two times (exclusive start, null for none; inclusive end): one row with a count and an AI cost part, always. A stub that returns zeros: PRO-662 owns replay accounting and replaces this body, keeping the signature, the one row and the rule that replay cost is never part of a cycle''s cost or of a judgement batch. Replay spend is reported on its own line and is part of no other figure. No grant.';
comment on function private.agent_turn_focus_role(uuid, timestamp with time zone) is
  'PRO-661. The Role an agent conversation was about when a turn started: the Role of the latest agent.conversation_focus_set audit at or before the start (known, with a null Role when the focus had none), the conversation''s own Role when it never changed focus, otherwise not known. No grant.';
comment on function private.autonomous_sourcing_spend_parts_between(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-661. A Role''s spend outside its cycles between two times (exclusive start, null for none; inclusive end), with the rules and the columns of autonomous_sourcing_month_spend_parts for target_list_builds, company_checks and learning_runs. Over the current UTC month its rows equal those month parts. No grant.';
comment on function private.sourcing_run_metric_spend(uuid) is
  'PRO-661. One chat-driven search run''s stored cost and its judge: the calculated cost of the AI runs the run''s judgement batches named by their deterministic keys, with every other attempt (unpriced, unknown, before cost recording, processing or missing) unknown. No grant.';
comment on function private.sourcing_chat_conversation_spend_between(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-661. What the conversations about a Role cost between two times (exclusive start, null for none; inclusive end): legacy sourcing chat turns and the agent chat turns whose focus at start was the Role, with their AI cost and company lookups, and the agent turns whose focus cannot be rebuilt in a conversation now about the Role. No grant.';
comment on function private.candidacy_outcome_metric_rows(uuid[], timestamp with time zone, timestamp with time zone) is
  'PRO-661. One row for each candidacy of the Roles approved in the window and not rejected since, with whether it was contacted, replied, interested and who set the label of its latest matched conversation. Labels are read as they are now. No identifier and no text. No grant.';
comment on function private.load_autonomous_sourcing_outcome_metrics(uuid, uuid, uuid, timestamp with time zone, integer) is
  'PRO-661. Web only. Active-Member read of what an approved candidate cost the engine and chat-driven sourcing and what came of the approved candidates (contacted, replied, interested), for one Role or every Role with a cycle in the window, as of a time and over a window of 30, 90 or 365 days or all (null). Returns counts, micro-dollar amounts, Role identifiers and closed codes only. Stable, no lock, one snapshot, no write.';

revoke all privileges on function
  private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone),
  private.agent_turn_focus_role(uuid, timestamp with time zone),
  private.autonomous_sourcing_spend_parts_between(uuid, timestamp with time zone, timestamp with time zone),
  private.sourcing_run_metric_spend(uuid),
  private.sourcing_chat_conversation_spend_between(uuid, timestamp with time zone, timestamp with time zone),
  private.candidacy_outcome_metric_rows(uuid[], timestamp with time zone, timestamp with time zone),
  private.load_autonomous_sourcing_outcome_metrics(uuid, uuid, uuid, timestamp with time zone, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_autonomous_sourcing_outcome_metrics(uuid, uuid, uuid, timestamp with time zone, integer)
to provena_web;

-- ---------------------------------------------------------------------------
-- 3. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door constant text :=
    'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)';
  helper text;
begin
  if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
    raise exception 'The web runtime cannot call the outcome metrics door.';
  end if;
  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
  ) then
    raise exception 'The outcome metrics door is callable by a role other than the web runtime.';
  end if;
  foreach helper in array array[
    'private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.agent_turn_focus_role(uuid,timestamp with time zone)',
    'private.autonomous_sourcing_spend_parts_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.sourcing_run_metric_spend(uuid)',
    'private.sourcing_chat_conversation_spend_between(uuid,timestamp with time zone,timestamp with time zone)',
    'private.candidacy_outcome_metric_rows(uuid[],timestamp with time zone,timestamp with time zone)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'An outcome metrics helper is callable by a runtime role: %', helper;
    end if;
  end loop;
  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'autonomous_sourcing_replay_spend_between', 'agent_turn_focus_role',
        'autonomous_sourcing_spend_parts_between', 'sourcing_run_metric_spend',
        'sourcing_chat_conversation_spend_between', 'candidacy_outcome_metric_rows',
        'load_autonomous_sourcing_outcome_metrics')
      and proc_row.prosecdef
      and proc_row.provolatile = 's'
      and proc_row.proconfig = array['search_path=""']) <> 7 then
    raise exception 'An outcome metrics function is not a stable security definer with an empty search path.';
  end if;
end
$check$;

-- Additive for a deployed build: six helpers and one web door that nothing deployed calls, and no table,
-- column, constraint or existing function is touched. Only the new web build calls the door, so the web
-- minimum moves to this revision; the worker minimum and the ledger floor stay.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261125001916', '20261117030958', null);

reset search_path;
reset role;

commit;
