begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-651. A Role's Activity page shows what each cycle did and cost, and what the Role
-- has spent this UTC month on everything else, and a Member sets the Role's monthly cap
-- from it. Nothing here adds a table or a column: the cap lives in the settings row's
-- existing nullable column and its existing check, and every figure is read from rows
-- the paid doors already write.
--
-- What the cap counts is not always what a provider reported. A search, a lookup or an
-- agent call whose cost is not known is counted at an estimate (its reserve or the
-- standard price), so the page shows three numbers for every cost: what the cap counted
-- (charged), the part of it whose real cost is known, and how many paid calls have no
-- known cost. A cycle's search and agent costs add up to its stored cost, and a month's
-- parts add up to private.autonomous_sourcing_month_spend_micro_usd, which every paid
-- door reads; the web repository fails closed when either does not.
--
-- The cap door applies the engine's own pause decision (private.autonomous_sourcing_
-- advance_state) under the locks of the switch and the sweep, so a cap below this
-- month's spend pauses the Role with monthly_cap_reached and a raised cap clears that
-- pause by exactly the sweep's rules, and the sweep that follows writes nothing. It
-- opens no cycle and writes no outbox event. Nothing here calls a provider.

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_searches',
    'autonomous_sourcing_company_lookups',
    'autonomous_sourcing_cycle_personas',
    'autonomous_sourcing_judgement_batches',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_results',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_target_list_builds',
    'autonomous_sourcing_target_proposals',
    'autonomous_sourcing_learning_runs',
    'ai_runs',
    'idempotency_records',
    'audit_events',
    'role_brains',
    'company_brains',
    'roles',
    'companies',
    'members'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing activity relies on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.autonomous_sourcing_advance_state(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_monthly_cap_reached(uuid)')
      is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_waiting_results(uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_review_counts(uuid)')
      is null
    or pg_catalog.to_regprocedure('private.advance_autonomous_sourcing_role(uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_month_spend_micro_usd(uuid)')
      is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_role_inflight_micro_usd(uuid)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)') is null then
    raise exception 'A function the autonomous sourcing activity relies on is missing.';
  end if;
  if (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_learning_runs'::pg_catalog.regclass
        and attribute_row.attname in ('ai_cost_micro_usd', 'attempt_count')
        and not attribute_row.attisdropped) <> 2
    or (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_company_lookups'::pg_catalog.regclass
        and attribute_row.attname in ('cost_micro_usd', 'cost_reported', 'proposal_id')
        and not attribute_row.attisdropped) <> 3
    or (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.ai_runs'::pg_catalog.regclass
        and attribute_row.attname in ('cost_micro_usd', 'cost_calculation_status')
        and not attribute_row.attisdropped) <> 2
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname = 'reject_sample'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
        and attribute_row.attname = 'ai_cost_micro_usd'
        and not attribute_row.attisdropped) then
    raise exception 'A column the autonomous sourcing activity relies on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_ai_attempt_costs(text,text,integer)') is not null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_cycle_spend(uuid)')
      is not null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_month_spend_parts(uuid)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_cycle_decision_counts(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_activity(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing_monthly_cap(uuid,uuid,uuid,bigint,bigint,uuid,uuid)')
      is not null then
    raise exception 'The autonomous sourcing activity already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- What the agent calls of one row cost, found through their deterministic AI run keys:
-- the persona, judgement and learning doors name attempt n of a row
-- <prefix><n>, for n from 1 to the row's attempt count, and the unique index on
-- (capability, idempotency_key) makes each a single lookup. known is the calculated
-- cost; unknown counts the settled runs whose cost was not calculated, a run refused
-- before it was billed included. A run still processing is neither.
create function private.autonomous_sourcing_ai_attempt_costs(
  p_capability text,
  p_key_prefix text,
  p_attempts integer
)
returns table (known_micro_usd bigint, unknown_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    coalesce(pg_catalog.sum(run_row.cost_micro_usd) filter (
      where run_row.cost_calculation_status = 'calculated'), 0)::bigint,
    (pg_catalog.count(*) filter (
      where run_row.cost_calculation_status in ('unpriced', 'unknown')))::integer
  from pg_catalog.generate_series(1, greatest(p_attempts, 0)) as attempt(attempt_number)
  join app.ai_runs as run_row
    on run_row.capability = p_capability
    and run_row.idempotency_key = p_key_prefix || attempt.attempt_number::text;
$function$;

-- One cycle's spend in the two kinds the cap counts. exa_charged is the cost stored on
-- the cycle's searches and company lookups, ai_charged the cost stored on its persona
-- rows and judgement batches; every paid door adds the same amount to its own row and to
-- cycles.cost_micro_usd in one transaction, so the two add up to the cycle's cost. known
-- is the part whose cost the provider reported or the application calculated, unknown the
-- number of paid calls without one: a search or lookup flagged cost_reported false (a
-- not_sent row has no flag and is neither), and a settled agent run that was not
-- calculated. calls_in_flight are the calls paid for whose cost is not recorded yet.
create function private.autonomous_sourcing_cycle_spend(p_cycle_id uuid)
returns table (
  exa_charged bigint,
  exa_known bigint,
  exa_unknown integer,
  ai_charged bigint,
  ai_known bigint,
  ai_unknown integer,
  calls_in_flight integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    searches.charged_value + lookups.charged_value,
    searches.known_value + lookups.known_value,
    searches.unknown_value + lookups.unknown_value,
    agents.charged_value,
    agents.known_value,
    agents.unknown_value,
    flight.call_count
  from (
    select
      coalesce(pg_catalog.sum(search_row.cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(search_row.cost_micro_usd) filter (
        where search_row.cost_reported), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (where search_row.cost_reported is false))::integer
        as unknown_value
    from app.autonomous_sourcing_searches as search_row
    where search_row.cycle_id = p_cycle_id
  ) as searches
  cross join (
    select
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint as charged_value,
      coalesce(pg_catalog.sum(lookup_row.cost_micro_usd) filter (
        where lookup_row.cost_reported), 0)::bigint as known_value,
      (pg_catalog.count(*) filter (where lookup_row.cost_reported is false))::integer
        as unknown_value
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.cycle_id = p_cycle_id
  ) as lookups
  cross join (
    select
      (coalesce((
        select pg_catalog.sum(persona_row.cost_micro_usd)
        from app.autonomous_sourcing_cycle_personas as persona_row
        where persona_row.cycle_id = p_cycle_id), 0)
      + coalesce((
        select pg_catalog.sum(batch_row.cost_micro_usd)
        from app.autonomous_sourcing_judgement_batches as batch_row
        where batch_row.cycle_id = p_cycle_id), 0))::bigint as charged_value,
      coalesce(pg_catalog.sum(attempt.known_micro_usd), 0)::bigint as known_value,
      coalesce(pg_catalog.sum(attempt.unknown_count), 0)::integer as unknown_value
    from (
      select 'autonomous_sourcing_persona'::text as capability,
        'autonomous-sourcing-persona:' || persona_row.id::text || ':' as key_prefix,
        persona_row.attempt_count::integer as attempts
      from app.autonomous_sourcing_cycle_personas as persona_row
      where persona_row.cycle_id = p_cycle_id
      union all
      select 'autonomous_sourcing_judgement'::text,
        'autonomous-sourcing-judgement:' || batch_row.id::text || ':',
        batch_row.attempt_count::integer
      from app.autonomous_sourcing_judgement_batches as batch_row
      where batch_row.cycle_id = p_cycle_id
    ) as agent_call
    cross join lateral private.autonomous_sourcing_ai_attempt_costs(
      agent_call.capability, agent_call.key_prefix, agent_call.attempts) as attempt
  ) as agents
  cross join (
    select (
      (select pg_catalog.count(*) from app.autonomous_sourcing_company_lookups as lookup_row
        where lookup_row.cycle_id = p_cycle_id and lookup_row.status = 'dispatching')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_searches as search_row
        where search_row.cycle_id = p_cycle_id and search_row.status = 'dispatched')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_cycle_personas as persona_row
        where persona_row.cycle_id = p_cycle_id and persona_row.status = 'drafting')
      + (select pg_catalog.count(*) from app.autonomous_sourcing_judgement_batches as batch_row
        where batch_row.cycle_id = p_cycle_id and batch_row.status = 'claimed')
    )::integer as call_count
  ) as flight;
$function$;

-- A Role's spend this UTC month by source, each attributed by its own created_at the
-- way private.autonomous_sourcing_month_spend_micro_usd attributes it: cycles by the
-- cycle's cost, the lookups that belong to no cycle (a recommended proposal's, and a
-- Member's company check), the agent cost of the target list builds and of the learning
-- runs. The lookup of a proposal is part of its build. The four rows add up to that
-- function's number.
create function private.autonomous_sourcing_month_spend_parts(p_role_id uuid)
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
declare
  month_start timestamptz := pg_catalog.timezone('UTC',
    pg_catalog.date_trunc('month',
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())));
begin
  return query
  select 'cycles'::text,
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(spend.exa_charged), 0)::bigint,
    coalesce(pg_catalog.sum(spend.exa_known), 0)::bigint,
    coalesce(pg_catalog.sum(spend.exa_unknown), 0)::integer,
    coalesce(pg_catalog.sum(spend.ai_charged), 0)::bigint,
    coalesce(pg_catalog.sum(spend.ai_known), 0)::bigint,
    coalesce(pg_catalog.sum(spend.ai_unknown), 0)::integer
  from app.autonomous_sourcing_cycles as cycle_row
  cross join lateral private.autonomous_sourcing_cycle_spend(cycle_row.id) as spend
  where cycle_row.role_id = p_role_id and cycle_row.created_at >= month_start;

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
    where build_row.role_id = p_role_id and build_row.created_at >= month_start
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
      and lookup_row.created_at >= month_start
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
    and lookup_row.created_at >= month_start;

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
  where run_row.role_id = p_role_id and run_row.created_at >= month_start;
end
$function$;

-- What the Members did with one cycle's results: the current approvals and rejections (a
-- decision a later one supersedes is not counted, so a changed mind counts once, the same
-- predicate private.autonomous_sourcing_cycle_review_counts reads) and how many of the
-- cycle's results were drawn into the reject sample, the ones the judge turned away that
-- a Member was shown anyway.
create function private.autonomous_sourcing_cycle_decision_counts(p_cycle_id uuid)
returns table (approved integer, rejected integer, reject_samples integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (pg_catalog.count(decision_row.id) filter (
      where decision_row.decision = 'approved'))::integer,
    (pg_catalog.count(decision_row.id) filter (
      where decision_row.decision = 'rejected'))::integer,
    (select pg_catalog.count(distinct result_row.id)::integer
      from app.autonomous_sourcing_judgements as judgement_row
      join app.autonomous_sourcing_results as result_row
        on result_row.id = judgement_row.result_id
        and result_row.role_id = cycle_row.role_id
        and result_row.reject_sample
      where judgement_row.cycle_id = cycle_row.id
        and judgement_row.role_id = cycle_row.role_id
        and judgement_row.status = 'judged'
        and judgement_row.verdict = 'no')
  from app.autonomous_sourcing_cycles as cycle_row
  left join app.autonomous_sourcing_review_decisions as decision_row
    on decision_row.cycle_id = cycle_row.id
    and decision_row.role_id = cycle_row.role_id
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
  where cycle_row.id = p_cycle_id
  group by cycle_row.id, cycle_row.role_id;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Web read: what the Role's cycles did and cost
-- ---------------------------------------------------------------------------

-- Read by an active Member, under no lock, in one snapshot. The settings and the cap, the
-- month's spend by source, the Role's cycles newest first (at most 100, one more row read
-- to say whether there are more) and this month's spend outside cycles (at most 100 rows).
-- spentMicroUsd and inFlightMicroUsd are the numbers the paid doors read; capReached is
-- the sweep's own predicate. A Role that was never switched on has no settings row and
-- reads hasSettings false with lock version 0.
create function private.load_autonomous_sourcing_activity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  settings_json jsonb,
  month_json jsonb,
  cycles_json jsonb,
  cycles_truncated boolean,
  other_json jsonb,
  other_truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  month_start timestamp;
  month_start_time timestamptz;
  effective_cap bigint;
  parts_value jsonb;
  cycles_value jsonb;
  cycles_cut boolean;
  other_value jsonb;
  other_cut boolean;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::jsonb,
      null::boolean, null::jsonb, null::boolean;
    return;
  end if;
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::jsonb,
      null::boolean, null::jsonb, null::boolean;
    return;
  end if;

  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  effective_cap := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  month_start := pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  month_start_time := pg_catalog.timezone('UTC', month_start);

  select pg_catalog.jsonb_object_agg(
    case part.source
      when 'cycles' then 'cycles'
      when 'target_list_builds' then 'targetListBuilds'
      when 'company_checks' then 'companyChecks'
      else 'learningRuns' end,
    pg_catalog.jsonb_build_object(
      'count', part.item_count,
      'exa', case when part.source = 'learning_runs' then null
        else pg_catalog.jsonb_build_object(
          'chargedMicroUsd', part.exa_charged,
          'knownMicroUsd', part.exa_known,
          'unknownCount', part.exa_unknown) end,
      'ai', case when part.source = 'company_checks' then null
        else pg_catalog.jsonb_build_object(
          'chargedMicroUsd', part.ai_charged,
          'knownMicroUsd', part.ai_known,
          'unknownCount', part.ai_unknown) end))
  into parts_value
  from private.autonomous_sourcing_month_spend_parts(p_role_id) as part;

  -- The results a Member can decide, counted once for every cycle the page lists.
  with waiting as (
    select waiting_row.cycle_id, pg_catalog.count(*)::integer as waiting_count
    from private.autonomous_sourcing_waiting_results(p_role_id, null) as waiting_row
    group by waiting_row.cycle_id
  ),
  listed as (
    select cycle_row.*,
      pg_catalog.row_number() over (order by cycle_row.cycle_number desc) as list_position
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
    order by cycle_row.cycle_number desc
    limit 101
  )
  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'cycleId', listed.id,
        'cycleNumber', listed.cycle_number,
        'status', listed.status,
        'trigger', listed.trigger,
        'stopReason', listed.stop_reason,
        'failureReason', listed.failure_reason,
        'createdAt', listed.created_at,
        'startedAt', listed.started_at,
        'completedAt', listed.completed_at,
        'counts', pg_catalog.jsonb_build_object(
          'companiesPlanned', listed.companies_planned,
          'searched', listed.searches_count,
          'profilesFound', listed.profiles_found,
          'judged', listed.judged_count,
          'queued', listed.queued_count,
          'rejectSamples', decisions.reject_samples,
          'waiting', coalesce(waiting.waiting_count, 0),
          'approved', decisions.approved,
          'rejected', decisions.rejected),
        'spend', pg_catalog.jsonb_build_object(
          'chargedMicroUsd', listed.cost_micro_usd,
          'exa', pg_catalog.jsonb_build_object(
            'chargedMicroUsd', spend.exa_charged,
            'knownMicroUsd', spend.exa_known,
            'unknownCount', spend.exa_unknown),
          'ai', pg_catalog.jsonb_build_object(
            'chargedMicroUsd', spend.ai_charged,
            'knownMicroUsd', spend.ai_known,
            'unknownCount', spend.ai_unknown),
          'callsInFlight', spend.calls_in_flight))
      order by listed.cycle_number desc) filter (where listed.list_position <= 100),
      '[]'::jsonb),
    pg_catalog.count(*) > 100
  into cycles_value, cycles_cut
  from listed
  cross join lateral private.autonomous_sourcing_cycle_spend(listed.id) as spend
  cross join lateral private.autonomous_sourcing_cycle_decision_counts(listed.id)
    as decisions
  left join waiting on waiting.cycle_id = listed.id;

  -- This month's spend that belongs to no cycle: one row per target list build (with
  -- its proposals' lookups), per Member company check and per learning run.
  with other_rows as (
    select 'target_list_build'::text as kind, build_row.id as row_id,
      build_row.created_at as row_created_at, build_row.status as row_status,
      pg_catalog.jsonb_build_object(
        'chargedMicroUsd', proposal_lookups.charged_value,
        'knownMicroUsd', proposal_lookups.known_value,
        'unknownCount', proposal_lookups.unknown_value) as exa,
      pg_catalog.jsonb_build_object(
        'chargedMicroUsd', build_row.ai_cost_micro_usd,
        'knownMicroUsd', case when run_row.cost_calculation_status = 'calculated'
          then run_row.cost_micro_usd else 0 end,
        'unknownCount', case when run_row.cost_calculation_status
          in ('unpriced', 'unknown') then 1 else 0 end) as ai
    from app.autonomous_sourcing_target_list_builds as build_row
    left join app.ai_runs as run_row on run_row.id = build_row.ai_run_id
    cross join lateral (
      select
        coalesce(pg_catalog.sum(lookup_row.cost_micro_usd), 0)::bigint as charged_value,
        coalesce(pg_catalog.sum(lookup_row.cost_micro_usd) filter (
          where lookup_row.cost_reported), 0)::bigint as known_value,
        (pg_catalog.count(*) filter (where lookup_row.cost_reported is false))::integer
          as unknown_value
      from app.autonomous_sourcing_target_proposals as proposal_row
      join app.autonomous_sourcing_company_lookups as lookup_row
        on lookup_row.proposal_id = proposal_row.id
        and lookup_row.role_id = proposal_row.role_id
        and lookup_row.cycle_id is null
        and lookup_row.created_at >= month_start_time
      where proposal_row.build_id = build_row.id
    ) as proposal_lookups
    where build_row.role_id = p_role_id and build_row.created_at >= month_start_time
    union all
    select 'company_check'::text, lookup_row.id, lookup_row.created_at, lookup_row.status,
      pg_catalog.jsonb_build_object(
        'chargedMicroUsd', coalesce(lookup_row.cost_micro_usd, 0),
        'knownMicroUsd', case when lookup_row.cost_reported
          then lookup_row.cost_micro_usd else 0 end,
        'unknownCount', case when lookup_row.cost_reported is false then 1 else 0 end),
      null::jsonb
    from app.autonomous_sourcing_company_lookups as lookup_row
    where lookup_row.role_id = p_role_id
      and lookup_row.cycle_id is null
      and lookup_row.proposal_id is null
      and lookup_row.created_at >= month_start_time
    union all
    select 'learning_run'::text, run_row.id, run_row.created_at, run_row.status,
      null::jsonb,
      pg_catalog.jsonb_build_object(
        'chargedMicroUsd', run_row.ai_cost_micro_usd,
        'knownMicroUsd', attempt.known_micro_usd,
        'unknownCount', attempt.unknown_count)
    from app.autonomous_sourcing_learning_runs as run_row
    cross join lateral private.autonomous_sourcing_ai_attempt_costs(
      'autonomous_sourcing_learning',
      'autonomous-sourcing-learning:' || run_row.id::text || ':',
      run_row.attempt_count::integer) as attempt
    where run_row.role_id = p_role_id and run_row.created_at >= month_start_time
  ),
  ranked as (
    select other_rows.*,
      pg_catalog.row_number() over (
        order by other_rows.row_created_at desc, other_rows.row_id desc) as list_position
    from other_rows
  )
  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'kind', ranked.kind,
        'id', ranked.row_id,
        'createdAt', ranked.row_created_at,
        'status', ranked.row_status,
        'exa', ranked.exa,
        'ai', ranked.ai)
      order by ranked.list_position) filter (where ranked.list_position <= 100),
      '[]'::jsonb),
    pg_catalog.count(*) > 100
  into other_value, other_cut
  from ranked;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'hasSettings', settings_record.role_id is not null,
      'enabled', coalesce(settings_record.enabled, false),
      'lockVersion', coalesce(settings_record.lock_version, 0),
      'pauseReason', settings_record.pause_reason,
      'monthlyCapMicroUsd', settings_record.monthly_cap_micro_usd,
      'policyMonthlyCapMicroUsd', policy_record.monthly_role_cap_micro_usd,
      'effectiveCapMicroUsd', effective_cap),
    pg_catalog.jsonb_build_object(
      'monthStartsAt', month_start_time,
      'monthResetsAt', pg_catalog.timezone('UTC', month_start + interval '1 month'),
      'spentMicroUsd', private.autonomous_sourcing_month_spend_micro_usd(p_role_id),
      'inFlightMicroUsd', private.autonomous_sourcing_role_inflight_micro_usd(p_role_id),
      'capReached', private.autonomous_sourcing_monthly_cap_reached(p_role_id),
      'parts', parts_value),
    cycles_value, cycles_cut, other_value, other_cut;
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. Web command: set a Role's monthly cap
-- ---------------------------------------------------------------------------

-- A cap is null (the policy's cap) or a whole number of dollars from 1 to 10,000, in
-- millionths. It takes the switch's locks in the switch's order and waits for them, so it
-- never deadlocks with the sweep, Resume or the switch. After the write it applies the
-- engine's own pause decision, and nothing else of it: a cap below what the Role has
-- spent pauses it as monthly_cap_reached, a cap that lifts the cause clears the pause, and
-- while a cycle or a target list build is open nothing is paused and pause_deferred says
-- so. The audit row of a pause or a clear has the sweep's shape with the Member as actor.
-- The Resume mark (pause_override_*) is never touched: it covers queue_full and
-- low_approval only, and the decision reads it as the sweep does.
create function private.set_autonomous_sourcing_monthly_cap(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_monthly_cap_micro_usd bigint,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  monthly_cap_micro_usd bigint,
  effective_cap_micro_usd bigint,
  pause_reason text,
  pause_deferred boolean,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  state_record record;
  request_scope text;
  request_hash text;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  current_effective bigint;
  next_effective bigint;
  next_lock bigint;
  result_outcome text := 'saved';
  result_deferred boolean := false;
  result_pause text;
  result_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::bigint, null::text,
      false, null::bigint, false;
    return;
  end if;

  -- A cap is whole dollars from 1 to 10,000, in millionths of a dollar.
  if p_role_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null
    or (p_monthly_cap_micro_usd is not null
      and (p_monthly_cap_micro_usd not between 1000000 and 10000000000
        or p_monthly_cap_micro_usd % 1000000 <> 0)) then
    return query select 'invalid_request'::text, null::bigint, null::bigint, null::text,
      false, null::bigint, false;
    return;
  end if;

  -- Company, then Role, then both Brains, then the settings row, as the switch locks, and
  -- waiting for each.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::bigint, null::bigint, null::text,
      false, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::bigint, null::bigint, null::text,
      false, null::bigint, false;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = company_record.id
  for share;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;
  select * into policy_record from private.current_autonomous_sourcing_policy();
  current_effective := coalesce(
    settings_record.monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);

  request_scope := 'autonomous_sourcing.monthly_cap:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'set_autonomous_sourcing_monthly_cap',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'monthlyCapMicroUsd', p_monthly_cap_micro_usd,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the Role as it is now,
  -- so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_settings'
      or idempotency_record.resource_id is distinct from p_role_id then
      return query select 'idempotency_conflict'::text,
        settings_record.monthly_cap_micro_usd, current_effective,
        settings_record.pause_reason, false, settings_record.lock_version, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'monthlyCapMicroUsd')::bigint,
      (idempotency_record.response_json ->> 'effectiveCapMicroUsd')::bigint,
      idempotency_record.response_json ->> 'pauseReason',
      (idempotency_record.response_json ->> 'pauseDeferred')::boolean,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  -- A cap belongs to the switch's row, and the first row is made by switching on.
  if settings_record.role_id is null then
    return query select 'not_switched_on'::text, null::bigint, current_effective,
      null::text, false, 0::bigint, false;
    return;
  end if;

  -- The cap already is what was asked for: nothing to write or audit. This comes before
  -- the compare-and-set, so a stale repeat never reports a conflict.
  if settings_record.monthly_cap_micro_usd is not distinct from p_monthly_cap_micro_usd then
    return query select 'unchanged'::text, settings_record.monthly_cap_micro_usd,
      current_effective, settings_record.pause_reason, false,
      settings_record.lock_version, false;
    return;
  end if;

  if settings_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, settings_record.monthly_cap_micro_usd,
      current_effective, settings_record.pause_reason, false,
      settings_record.lock_version, false;
    return;
  end if;

  next_effective := coalesce(
    p_monthly_cap_micro_usd, policy_record.monthly_role_cap_micro_usd);
  update app.autonomous_sourcing_settings as setting_row set
    monthly_cap_micro_usd = p_monthly_cap_micro_usd,
    lock_version = setting_row.lock_version + 1,
    updated_at = changed_time
  where setting_row.role_id = p_role_id
  returning setting_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.monthly_cap_changed', 'role', p_role_id, 'member'::app.actor_kind,
    p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'monthlyCapMicroUsd', settings_record.monthly_cap_micro_usd,
      'effectiveCapMicroUsd', current_effective,
      'lockVersion', settings_record.lock_version),
    pg_catalog.jsonb_build_object(
      'monthlyCapMicroUsd', p_monthly_cap_micro_usd,
      'effectiveCapMicroUsd', next_effective,
      'lockVersion', next_lock,
      'monthSpentMicroUsd', private.autonomous_sourcing_month_spend_micro_usd(p_role_id)),
    changed_time);

  -- The engine's own decision, read after the write under the locks held, and applied
  -- the way the sweep applies it: a first pause condition that differs from the stored
  -- pause is written, and a stored pause whose cause has gone is cleared. A Role that is
  -- off is not paused. No cycle opens here.
  if settings_record.enabled then
    select state_row.* into state_record
    from private.autonomous_sourcing_advance_state(p_role_id) as state_row;
    if state_record.pause_condition is not null then
      if settings_record.pause_reason is distinct from state_record.pause_condition then
        update app.autonomous_sourcing_settings as setting_row set
          pause_reason = state_record.pause_condition,
          paused_at = changed_time,
          lock_version = setting_row.lock_version + 1,
          updated_at = changed_time
        where setting_row.role_id = p_role_id;
        insert into app.audit_events (
          action, resource_type, resource_id, actor_kind, member_id, request_id,
          correlation_id, after_json, occurred_at
        ) values (
          'autonomous_sourcing.paused', 'role', p_role_id, 'member'::app.actor_kind,
          p_actor_member_id, p_idempotency_key, p_correlation_id,
          pg_catalog.jsonb_build_object(
            'roleId', p_role_id,
            'reason', state_record.pause_condition,
            'previousReason', settings_record.pause_reason,
            'undecidedTotal', state_record.undecided_total,
            'latestCycleNumber', state_record.latest_cycle_number),
          changed_time);
        result_outcome := 'paused';
      end if;
    elsif state_record.cleared_reason is not null then
      update app.autonomous_sourcing_settings as setting_row set
        pause_reason = null,
        paused_at = null,
        lock_version = setting_row.lock_version + 1,
        updated_at = changed_time
      where setting_row.role_id = p_role_id;
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, member_id, request_id,
        correlation_id, after_json, occurred_at
      ) values (
        'autonomous_sourcing.unpaused', 'role', p_role_id, 'member'::app.actor_kind,
        p_actor_member_id, p_idempotency_key, p_correlation_id,
        pg_catalog.jsonb_build_object(
          'roleId', p_role_id,
          'reason', state_record.cleared_reason),
        changed_time);
      result_outcome := 'unpaused';
    end if;
    result_deferred := state_record.state in (
        'waiting_for_cycle', 'waiting_for_target_list_build')
      and private.autonomous_sourcing_monthly_cap_reached(p_role_id);
  end if;

  select setting_row.pause_reason, setting_row.lock_version
  into result_pause, result_lock
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object(
      'monthlyCapMicroUsd', p_monthly_cap_micro_usd,
      'effectiveCapMicroUsd', next_effective,
      'pauseReason', result_pause,
      'pauseDeferred', result_deferred,
      'lockVersion', result_lock),
    changed_time, changed_time, changed_time + interval '24 hours');

  return query select result_outcome, p_monthly_cap_micro_usd, next_effective,
    result_pause, result_deferred, result_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_ai_attempt_costs(text, text, integer) is
  'PRO-651. What the agent calls of one row cost, found through their deterministic AI run keys <prefix><n> for n from 1 to the row''s attempt count: known is the sum of the calculated costs, unknown counts the settled runs whose cost was unpriced or unknown, a run refused before it was billed included. A run still processing is neither. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_spend(uuid) is
  'PRO-651. One cycle''s spend in two kinds: Exa (searches and company lookups) and agent (persona rows and judgement batches), each as the cost the cap counted (charged), the part whose cost is known and the number of paid calls with no known cost, plus the calls paid for whose cost is not recorded yet. The two charged amounts add up to cycles.cost_micro_usd. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_month_spend_parts(uuid) is
  'PRO-651. A Role''s UTC month spend by source, each attributed by its own created_at as private.autonomous_sourcing_month_spend_micro_usd attributes it: cycles, target_list_builds (agent cost and the lookups of their proposals), company_checks (Member company lookups with no cycle) and learning_runs. The charged amounts of the four rows add up to that function''s number. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_cycle_decision_counts(uuid) is
  'PRO-651. One cycle''s current approvals and rejections, a superseded decision left out, and the number of its results drawn into the reject sample that have a judged no judgement in the cycle. Helper, granted to no runtime.';
comment on function private.load_autonomous_sourcing_activity(uuid, uuid, uuid) is
  'PRO-651. Web only. Active-Member read, under no lock and in one snapshot, of a Role''s cap and settings, its UTC month spend by source with the number the paid doors read and the sweep''s cap predicate, its cycles newest first (at most 100, with a flag for more) with their stored counts and spend, and this month''s spend outside cycles (at most 100 rows, with a flag for more). Writes nothing. Outcomes: loaded, actor_forbidden, role_not_found.';
comment on function private.set_autonomous_sourcing_monthly_cap(uuid, uuid, uuid, bigint, bigint, uuid, uuid) is
  'PRO-651. Web only. Active-Member command that sets a Role''s monthly cap, null for the policy''s or whole dollars from 1 to 10,000 in millionths, under the switch''s locks and a settings lock version compare-and-set, with one autonomous_sourcing.monthly_cap_changed audit row and a 24 hour idempotency record. A Role never switched on answers not_switched_on. It then applies the engine''s pause decision, private.autonomous_sourcing_advance_state, as the sweep does: a new pause condition is written (outcome paused, one autonomous_sourcing.paused row), a stored pause whose cause has gone is cleared (unpaused, one autonomous_sourcing.unpaused row), and pause_deferred says a cycle or build is open while the cap is reached. It opens no cycle and writes no outbox event. Closed outcomes: saved, paused, unpaused, unchanged, replayed, not_switched_on, state_conflict, idempotency_conflict, actor_forbidden, invalid_request, role_not_found.';

revoke all privileges on function
  private.autonomous_sourcing_ai_attempt_costs(text, text, integer),
  private.autonomous_sourcing_cycle_spend(uuid),
  private.autonomous_sourcing_month_spend_parts(uuid),
  private.autonomous_sourcing_cycle_decision_counts(uuid),
  private.load_autonomous_sourcing_activity(uuid, uuid, uuid),
  private.set_autonomous_sourcing_monthly_cap(uuid, uuid, uuid, bigint, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_autonomous_sourcing_activity(uuid, uuid, uuid),
  private.set_autonomous_sourcing_monthly_cap(uuid, uuid, uuid, bigint, bigint, uuid, uuid)
to provena_web;

do $check$
declare
  door text;
  helper text;
begin
  foreach door in array array[
    'private.load_autonomous_sourcing_activity(uuid,uuid,uuid)',
    'private.set_autonomous_sourcing_monthly_cap(uuid,uuid,uuid,bigint,bigint,uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'The web runtime cannot call an activity door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'An activity door is callable by a role other than the web runtime: %',
        door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_ai_attempt_costs(text,text,integer)',
    'private.autonomous_sourcing_cycle_spend(uuid)',
    'private.autonomous_sourcing_month_spend_parts(uuid)',
    'private.autonomous_sourcing_cycle_decision_counts(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'An activity helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'autonomous_sourcing_ai_attempt_costs', 'autonomous_sourcing_cycle_spend',
        'autonomous_sourcing_month_spend_parts', 'autonomous_sourcing_cycle_decision_counts',
        'load_autonomous_sourcing_activity', 'set_autonomous_sourcing_monthly_cap')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 6 then
    raise exception 'An activity function is not security definer with an empty search path.';
  end if;
end
$check$;

-- Additive for a deployed build: four helpers and two doors nothing deployed calls, and no
-- table, column, constraint or existing function is touched. A deployed web build reads the
-- effective cap through the unchanged Role door, and a deployed worker's paid doors read the
-- stored cap on their next call. Only the new web build calls the two doors, so the web
-- minimum moves to this revision; the worker minimum and the ledger floor stay.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122125555', '20261117030958', null);

reset search_path;
reset role;

commit;
