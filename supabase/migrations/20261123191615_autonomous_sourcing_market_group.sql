begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-657. The market group of a Role's target list. In the claim that opens each cycle, the market
-- companies that fit the Role are added to its list: they share an industry with the companies the Role
-- points at, their latest headcount is fresh and at or above a floor, and they have a fresh openness score
-- above zero, best score first, five a cycle and never more than 30 queued market-only companies. The one
-- order of a Role's target companies gains two inputs and keeps its signature and shape: a company that
-- gained a strong signal after the Role listed it is searched first until the Role's next dispatched search
-- of it, and inside the market group a fresher, higher openness score sorts first, after the smoothed
-- approval. The score only orders and the signal only reorders the companies a Role already holds or
-- fits: neither is stored on a target, sent in a search request or shown to the judge.
--
-- Nothing here takes a market row lock. The select, the order, the gate and the search snapshot read the
-- market rows and signals under MVCC, and the only write to a market row is the two columns the signals
-- apply door sets on the row it already holds, so the order every door takes its locks in is unchanged: run
-- row, cycle, target, then market rows in ascending order, signals last. The marker is a stamp on the
-- market row and a predicate derived per target, so the apply door never writes a target or a search row,
-- which would take target locks after a market lock and invert the order the merge and record hooks use.
--
-- The claim does take one lock the cycle claim never took before: the Role's row for no key update, after
-- the cycle and its job run and before it writes any target, in the order the dispatch door already takes
-- them (cycle, job run, Company for share, Role). A build merge holds the Role row from the start of its
-- terminal door and lists its recommendations in proposal order on the same unique index on the Exa id the
-- claim inserts market companies into in score order, so without a lock they share first, two companies
-- both list in opposite order would each wait for the other's uncommitted entry and Postgres would end one
-- with a deadlock. With it the second door waits for the first's whole transaction. The Member doors that
-- change a listed target lock the open cycle first and never the Role, and the door that adds a company
-- locks the Role but never a cycle, so none can hold the Role and wait for the cycle the claim holds.
--
-- Nothing in this migration calls a provider, writes an outbox row, a job run or a cycle, or adds a policy
-- version: the pinned versions take the defaults of the four new columns.

do $check$
declare
  function_signature text;
  column_name text;
begin
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_target_order(uuid)',
    'private.autonomous_sourcing_target_group_rank(text)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)',
    'private.autonomous_sourcing_company_approval_stats(uuid)',
    'private.autonomous_sourcing_target_exclusions(uuid)',
    'private.autonomous_sourcing_market_targets(uuid)',
    'private.autonomous_sourcing_targets_exhausted(uuid)',
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.claim_autonomous_sourcing_cycle(uuid)',
    'private.mark_autonomous_sourcing_search_dispatched(uuid,uuid,uuid,text,integer)',
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
    'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)',
    'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market group relies on is missing: %', function_signature;
    end if;
  end loop;
  foreach column_name in array array[
    'market_companies.industries', 'market_companies.latest_headcount',
    'market_companies.latest_snapshot_on', 'market_companies.openness_score',
    'market_companies.openness_scored_on', 'market_companies.tracking_status',
    'market_signals.is_live', 'market_signals.strength', 'market_signals.kind',
    'autonomous_sourcing_searches.dispatched_at',
    'autonomous_sourcing_settings.enabled_changed_at'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = (
          'app.' || pg_catalog.split_part(column_name, '.', 1))::pg_catalog.regclass
        and attribute_row.attname = pg_catalog.split_part(column_name, '.', 2)
        and not attribute_row.attisdropped)
    then
      raise exception 'A column the market group relies on is missing: %', column_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'market_targets_per_cycle', 'market_targets_max', 'market_fit_min_headcount',
          'market_fit_headcount_max_age_days')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in ('queue_first_signal_at', 'queue_first_signal_id')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
        and attribute_row.attname = 'market_signal_kinds'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_company_matched_industries', 'market_company_fit',
          'market_openness_is_fresh', 'market_openness_fresh_score',
          'autonomous_sourcing_role_market_industries',
          'autonomous_sourcing_market_candidates',
          'autonomous_sourcing_market_signal_kinds', 'select_market_target_companies'))
  then
    raise exception 'The market group objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The numbers, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1
-- and every version a cycle has pinned read these values without an update. A policy version with
-- market_targets_per_cycle set to 0 turns the group off.
alter table app.autonomous_sourcing_policy_versions
  add column market_targets_per_cycle smallint not null default 5,
  add column market_targets_max smallint not null default 30,
  add column market_fit_min_headcount integer not null default 200,
  add column market_fit_headcount_max_age_days smallint not null default 30,
  add constraint autonomous_sourcing_policy_versions_market_targets_check check (
    market_targets_per_cycle between 0 and 50 and market_targets_max between 0 and 500),
  add constraint autonomous_sourcing_policy_versions_market_fit_check check (
    market_fit_min_headcount between 1 and 10000000
    and market_fit_headcount_max_age_days between 1 and 365);

comment on column app.autonomous_sourcing_policy_versions.market_targets_per_cycle is
  'PRO-657. How many fitting market companies one cycle adds to a Role''s target list, from 0 to 50. 0 turns the market group off.';
comment on column app.autonomous_sourcing_policy_versions.market_targets_max is
  'PRO-657. The most queued market-only companies a Role''s list may hold, from 0 to 500: the claim adds only what fits under it, and a company a Member removed or an exclusion covers does not count. 0, or a list that already holds that many, leaves no room: the claim adds none and the cycle blocker and the exhausted check see no market company to plan, as with market_targets_per_cycle 0.';
comment on column app.autonomous_sourcing_policy_versions.market_fit_min_headcount is
  'PRO-657. The fewest people a market company may have, from its latest headcount, to be added to a Role''s list, from 1 to 10000000.';
comment on column app.autonomous_sourcing_policy_versions.market_fit_headcount_max_age_days is
  'PRO-657. The oldest snapshot, in days before the UTC day of the claim, that a market company''s latest headcount may come from, from 1 to 365.';

-- ---------------------------------------------------------------------------
-- 2. Columns
-- ---------------------------------------------------------------------------

alter table app.market_companies
  add column queue_first_signal_at timestamptz,
  add column queue_first_signal_id uuid,
  add constraint market_companies_queue_first_signal_fkey
    foreign key (queue_first_signal_id)
    references app.market_signals (id) on delete restrict,
  add constraint market_companies_queue_first_pair_check check (
    (queue_first_signal_at is null) = (queue_first_signal_id is null));

comment on column app.market_companies.queue_first_signal_at is
  'PRO-657. When the signals apply door last counted a high strength signal for the company as gained (a data rule that held, or news counted for the first time). Written only by private.apply_market_company_signals on the row it already holds and read only through private.autonomous_sourcing_target_order, which puts the company first on a Role''s list for as long as the stamp is later than the Role''s company row, the engine''s last switch and the Role''s latest dispatched search of it. Null with queue_first_signal_id.';
comment on column app.market_companies.queue_first_signal_id is
  'PRO-657. The signal that armed the stamp; it must still be live for the stamp to count. Null with queue_first_signal_at.';

alter table app.autonomous_sourcing_searches
  add column market_signal_kinds text[],
  add constraint autonomous_sourcing_searches_market_kinds_check check (
    market_signal_kinds is null
    or market_signal_kinds <@ array[
      'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
      'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change']);

comment on column app.autonomous_sourcing_searches.market_signal_kinds is
  'PRO-657. The sorted kinds of the company''s live market signals at the moment the search was dispatched, an empty array when it was scored and nothing was live, and null while the search is only planned or when the company is not tracked, was never scored or its score was stale. Kinds only, never a score or a figure; no persona, search request or judge reads it.';

-- ---------------------------------------------------------------------------
-- 3. The fit rule and the freshness rule, as pure helpers
-- ---------------------------------------------------------------------------

-- The twin of marketIndustryKey, isMarketCompanyFit and marketOpennessFreshScore in the domain package:
-- packages/domain/src/market-signals/fit.vectors.json is executed by both, and scripts/database/
-- market-signals-fit-vectors.test.ts keeps the literal in suite 349 equal to it. An industry's key is
-- lower(btrim(label)): spaces only are trimmed, as btrim does, and a blank label has none.
create function private.market_company_matched_industries(
  p_industries text[],
  p_role_industry_keys text[]
)
returns text[]
language sql
immutable
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(first_label.label order by first_label.position), '{}')
  from (
    select distinct on (pg_catalog.lower(pg_catalog.btrim(industry.label)))
      industry.label as label, industry.position as position
    from pg_catalog.unnest(coalesce(p_industries, '{}'::text[]))
      with ordinality as industry(label, position)
    where pg_catalog.btrim(industry.label) <> ''
      and pg_catalog.lower(pg_catalog.btrim(industry.label))
        = any (coalesce(p_role_industry_keys, '{}'::text[]))
    order by pg_catalog.lower(pg_catalog.btrim(industry.label)), industry.position
  ) as first_label;
$function$;

-- Null when the company fits, else the first rule it breaks: no_role_industries, no_industries,
-- industry_mismatch, headcount_unknown, headcount_stale, headcount_below_floor. A snapshot dated after the
-- day is not stale.
create function private.market_company_fit(
  p_industries text[],
  p_role_industry_keys text[],
  p_headcount integer,
  p_snapshot_on date,
  p_min_headcount integer,
  p_max_age_days integer,
  p_as_of date
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when coalesce(pg_catalog.cardinality(p_role_industry_keys), 0) = 0
      then 'no_role_industries'
    when not exists (
      select 1 from pg_catalog.unnest(coalesce(p_industries, '{}'::text[])) as industry(label)
      where pg_catalog.btrim(industry.label) <> '')
      then 'no_industries'
    when pg_catalog.cardinality(
      private.market_company_matched_industries(p_industries, p_role_industry_keys)) = 0
      then 'industry_mismatch'
    when p_headcount is null or p_snapshot_on is null then 'headcount_unknown'
    when p_as_of - p_snapshot_on > p_max_age_days then 'headcount_stale'
    when p_headcount < p_min_headcount then 'headcount_below_floor'
    else null
  end;
$function$;

-- A score counts for two days after the UTC day it was scored on, and a company never scored has none.
create function private.market_openness_is_fresh(p_scored_on date, p_as_of date)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_scored_on is not null and p_scored_on >= p_as_of - 2;
$function$;

create function private.market_openness_fresh_score(
  p_score integer,
  p_scored_on date,
  p_as_of date
)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select case when private.market_openness_is_fresh(p_scored_on, p_as_of)
    then coalesce(p_score, 0) else 0 end;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Who may be added, and the snapshot a search keeps
-- ---------------------------------------------------------------------------

-- The industries of the companies a Role points at, as keys: the Role's switch is on, its Role and Company
-- are active, and the target is listed, confirmed by Exa, not removed, not covered by an exclusion and not
-- a market-only company (private.autonomous_sourcing_market_targets). Empty when none has an industry.
create function private.autonomous_sourcing_role_market_industries(p_role_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.array_agg(role_keys.industry_key order by role_keys.industry_key), '{}')
  from (
    select distinct pg_catalog.lower(pg_catalog.btrim(industry.label)) as industry_key
    from private.autonomous_sourcing_market_targets(p_role_id) as pointed
    join app.market_companies as market_row
      on market_row.exa_company_id = pointed.exa_company_id
    cross join lateral pg_catalog.unnest(market_row.industries) as industry(label)
    where pg_catalog.btrim(industry.label) <> ''
  ) as role_keys;
$function$;

-- How many market companies a cycle of a Role may still add under a policy version: the version's number
-- a cycle, or what is left under its maximum of queued market-only targets, whichever is less, never
-- below zero. A queued market-only target is a queued target with a market source and no other, that
-- the Role's switch and exclusions leave on its list; a removed one, a dropped one and one an exclusion
-- covers do not count. Both the select and the candidates read it, so the claim, the cycle blocker and the
-- exhausted check agree on whether the group has room. Reads under MVCC and locks nothing.
create function private.autonomous_sourcing_market_room(
  p_role_id uuid,
  p_policy_version_id uuid
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.max(greatest(0, least(
    policy_row.market_targets_per_cycle::integer,
    policy_row.market_targets_max::integer - (
      select pg_catalog.count(*)::integer
      from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = p_role_id
        and target_row.source_group = 'market'
        and target_row.status = 'queued'
        and not target_row.excluded
        and not exists (
          select 1 from app.autonomous_sourcing_target_company_sources as source_row
          where source_row.target_company_id = target_row.id
            and source_row.source_group <> 'market')
        and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id))))), 0)
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = p_policy_version_id;
$function$;

-- The market companies a Role could be given, best first. Fit comes before order: a tracked company
-- that fits, has a fresh score above zero, has no target on the Role in any state (a removed or dropped
-- one stays listed, so its Exa id blocks it) and that no active exclusion of the Role covers. The order is
-- the fresh score, the headcount, then the Exa id. Nothing is returned for a Role whose switch is off or
-- whose Role or Company is inactive (it has no company it points at), or when the group has no room under
-- the policy version (it adds none, or the Role already holds its maximum). Reads under MVCC and locks
-- nothing.
create function private.autonomous_sourcing_market_candidates(
  p_role_id uuid,
  p_policy_version_id uuid
)
returns table (
  market_company_id uuid,
  exa_company_id text,
  name text,
  domain text,
  fresh_score integer,
  matched_industries text[],
  candidate_rank bigint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    fitting.market_company_id,
    fitting.exa_company_id,
    fitting.name,
    fitting.domain,
    fitting.fresh_score,
    fitting.matched_industries,
    pg_catalog.row_number() over (
      order by fitting.fresh_score desc, fitting.latest_headcount desc,
        fitting.exa_company_id collate pg_catalog."C")
  from (
    select
      market_row.id as market_company_id,
      market_row.exa_company_id as exa_company_id,
      market_row.name as name,
      market_row.domain as domain,
      market_row.latest_headcount as latest_headcount,
      private.market_openness_fresh_score(
        market_row.openness_score, market_row.openness_scored_on, clock.today) as fresh_score,
      private.market_company_matched_industries(
        market_row.industries, role_set.industry_keys) as matched_industries
    from app.autonomous_sourcing_policy_versions as policy_row
    cross join (
      select pg_catalog.date(
        pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) as today
    ) as clock
    cross join (
      select private.autonomous_sourcing_role_market_industries(p_role_id) as industry_keys
    ) as role_set
    cross join (
      select private.autonomous_sourcing_market_room(p_role_id, p_policy_version_id) as room
    ) as room_row
    join app.market_companies as market_row on market_row.tracking_status = 'tracked'
    where policy_row.id = p_policy_version_id
      and room_row.room > 0
      and private.market_company_fit(
        market_row.industries, role_set.industry_keys, market_row.latest_headcount,
        market_row.latest_snapshot_on, policy_row.market_fit_min_headcount,
        policy_row.market_fit_headcount_max_age_days, clock.today) is null
      and private.market_openness_fresh_score(
        market_row.openness_score, market_row.openness_scored_on, clock.today) > 0
      and not exists (
        select 1 from app.autonomous_sourcing_target_companies as target_row
        where target_row.role_id = p_role_id
          and target_row.provider = 'exa'
          and target_row.provider_company_id = market_row.exa_company_id)
      and not exists (
        select 1 from app.autonomous_sourcing_exclusions as exclusion_row
        where exclusion_row.role_id = p_role_id
          and exclusion_row.lifted_at is null
          and private.autonomous_sourcing_exclusion_matches(
            exclusion_row.target_company_id, exclusion_row.provider_company_id,
            exclusion_row.domain, exclusion_row.name_key, null,
            market_row.exa_company_id, market_row.domain, market_row.name, null))
  ) as fitting;
$function$;

-- The kinds of a company's live signals as a search is dispatched: null when the company is not tracked,
-- was never scored or its score is stale, an empty array when it is scored and nothing is live, otherwise
-- the distinct live kinds in byte order.
create function private.autonomous_sourcing_market_signal_kinds(p_target_company_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when market_row.id is null or market_row.tracking_status <> 'tracked'
      or not private.market_openness_is_fresh(
        market_row.openness_scored_on,
        pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))
      then null
    else array(
      select live_kind.kind
      from (
        select distinct signal_row.kind as kind
        from app.market_signals as signal_row
        where signal_row.market_company_id = market_row.id and signal_row.is_live
      ) as live_kind
      order by live_kind.kind collate pg_catalog."C")
  end
  from app.autonomous_sourcing_target_companies as target_row
  left join app.market_companies as market_row
    on target_row.provider = 'exa' and market_row.exa_company_id = target_row.provider_company_id
  where target_row.id = p_target_company_id;
$function$;

-- Adds the fitting market companies to a Role's list as a queued, market-only target each with one market
-- source naming the shared industries, up to the policy's number a cycle and never past its maximum of
-- queued market-only targets. The caller is the cycle claim: it holds the cycle and its job run, in the
-- claim's queued to planning step only, and the Member doors that change the list take the open cycle
-- first, so they wait for it. The claim holds the Role row for no key update before it calls this, as a
-- build merge does before it lists a recommendation, so the two never insert targets of one Role at once:
-- the second waits for the first's whole transaction and then finds the companies listed, so neither a
-- unique_violation nor a deadlock on the unique index reaches the claim, and the on conflict clause only
-- covers a writer that holds no Role lock. Returns how many companies were added. Reads market rows
-- without a lock, so it never waits on the signals apply door.
create function private.select_market_target_companies(p_cycle_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  chosen record;
  selected_time timestamptz := pg_catalog.transaction_timestamp();
  room integer;
  added_id uuid;
  added_ids uuid[] := array[]::uuid[];
  next_ordinal integer;
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null
    or not exists (
      select 1 from app.autonomous_sourcing_settings as setting_row
      where setting_row.role_id = cycle_record.role_id and setting_row.enabled)
  then
    return 0;
  end if;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  room := private.autonomous_sourcing_market_room(
    cycle_record.role_id, cycle_record.policy_version_id);
  if room <= 0 then
    return 0;
  end if;

  select coalesce(pg_catalog.max(source_row.ordinal), 0) into next_ordinal
  from app.autonomous_sourcing_target_company_sources as source_row
  where source_row.role_id = cycle_record.role_id and source_row.source_group = 'market';

  for chosen in
    select candidate.*
    from private.autonomous_sourcing_market_candidates(
      cycle_record.role_id, cycle_record.policy_version_id) as candidate
    order by candidate.candidate_rank
  loop
    exit when pg_catalog.cardinality(added_ids) >= room;
    added_id := null;
    insert into app.autonomous_sourcing_target_companies as target_row (
      role_id, provider, provider_company_id, name, domain, source_group, status,
      created_at, updated_at
    ) values (
      cycle_record.role_id, 'exa', chosen.exa_company_id, chosen.name, chosen.domain,
      'market', 'queued', selected_time, selected_time
    )
    on conflict (role_id, provider, provider_company_id)
      where provider_company_id is not null do nothing
    returning target_row.id into added_id;
    if added_id is null then
      continue;
    end if;
    next_ordinal := next_ordinal + 1;
    insert into app.autonomous_sourcing_target_company_sources (
      role_id, target_company_id, source_group, reason, ordinal, first_seen_at, last_seen_at
    ) values (
      cycle_record.role_id, added_id, 'market',
      pg_catalog.left(pg_catalog.array_to_string(chosen.matched_industries, ', '), 1000),
      next_ordinal, selected_time, selected_time);
    added_ids := added_ids || added_id;
  end loop;

  if pg_catalog.cardinality(added_ids) > 0 then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.market_targets_added', 'role', cycle_record.role_id,
      'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', cycle_record.role_id,
        'cycleId', cycle_record.id,
        'policyVersionId', policy_record.id,
        'addedCount', pg_catalog.cardinality(added_ids),
        'targetCompanyIds', pg_catalog.to_jsonb(added_ids)),
      selected_time);
  end if;
  return pg_catalog.cardinality(added_ids);
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The order: queue-first and the openness score
-- ---------------------------------------------------------------------------

-- Same signature and result shape as before. The mentioned group still sorts ahead of everything but a
-- pin, then come the companies the market gave a Role a strong signal for after it listed them, then the
-- group, the smoothed approval and, inside the market group only, the fresh openness score, then the
-- position in the group and the id. A company is queue-first for a Role while its market row's stamp is
-- later than the target's creation, the engine's last switch and the Role's latest dispatched search of
-- it, the signal that armed it is still live and the score is fresh: no write clears it, the dispatch
-- stamps the search. With no market data every input is false or null and the order is what it was.
create or replace function private.autonomous_sourcing_target_order(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    ranked.target_id,
    pg_catalog.row_number() over (
      order by (ranked.excluded or ranked.ruled), ranked.pinned_at nulls last,
        coalesce(
          ranked.group_rank = private.autonomous_sourcing_target_group_rank('mentioned'),
          false) desc,
        ranked.queue_first desc,
        ranked.group_rank nulls last,
        ((ranked.approved_count + 1)::numeric / (ranked.decided_count + 2)) desc,
        case when ranked.group_rank = private.autonomous_sourcing_target_group_rank('market')
          then ranked.fresh_score end desc nulls last,
        ranked.source_ordinal nulls last, ranked.target_id)
  from (
    select
      target_row.id as target_id,
      target_row.excluded as excluded,
      (ruled.exclusion_id is not null) as ruled,
      target_row.pinned_at as pinned_at,
      best.group_rank as group_rank,
      best.source_ordinal as source_ordinal,
      coalesce(stats.decided_count, 0) as decided_count,
      coalesce(stats.approved_count, 0) as approved_count,
      private.market_openness_fresh_score(
        market_row.openness_score, market_row.openness_scored_on, clock.today) as fresh_score,
      coalesce(
        market_row.queue_first_signal_at is not null
        and market_row.queue_first_signal_at > greatest(
          target_row.created_at,
          setting_row.enabled_changed_at,
          (select pg_catalog.max(search_row.dispatched_at)
            from app.autonomous_sourcing_searches as search_row
            where search_row.target_company_id = target_row.id))
        and exists (
          select 1 from app.market_signals as signal_row
          where signal_row.id = market_row.queue_first_signal_id and signal_row.is_live)
        and private.market_openness_is_fresh(market_row.openness_scored_on, clock.today),
        false) as queue_first
    from app.autonomous_sourcing_target_companies as target_row
    cross join (
      select pg_catalog.date(
        pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) as today
    ) as clock
    left join lateral (
      select
        private.autonomous_sourcing_target_group_rank(source_row.source_group) as group_rank,
        source_row.ordinal as source_ordinal
      from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id
      order by group_rank, source_ordinal
      limit 1
    ) as best on true
    left join private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
      on ruled.target_company_id = target_row.id
    left join private.autonomous_sourcing_company_approval_stats(p_role_id) as stats
      on stats.target_company_id = target_row.id
    left join app.autonomous_sourcing_settings as setting_row
      on setting_row.role_id = target_row.role_id
    left join app.market_companies as market_row
      on target_row.provider = 'exa'
      and market_row.exa_company_id = target_row.provider_company_id
    where target_row.role_id = p_role_id
  ) as ranked;
$function$;

comment on function private.autonomous_sourcing_target_order(uuid) is
  'PRO-639, PRO-640, PRO-641, PRO-648, PRO-657. The one order of a Role''s target companies: removed companies and companies an exclusion covers last, pinned ones first by when they were pinned, the mentioned group, then queue-first companies (a strong market signal arrived after the Role listed the company, its signal is still live and its score fresh, and the Role has not dispatched a search of it since), then best group, then smoothed approval (approved plus 1 over decided plus 2, best first, current non-sample decisions only), then inside the market group the fresh openness score, then position in the group and id. With no market data the order is the approval order. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 6. Where the gate, the claim, the signals door and the dispatch change
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a replaced body that differs
-- refuses the migration instead of silently skipping an enforcement point. Signatures, result shapes and
-- outcome sets stay as they were, so a deployed worker or web build reads them the same way.
do $patch$
declare
  patches text[][] := array[
    -- A company the claim adds is a queued target like any other, so the planner and the search stage
    -- take it through the order with the same caps. The claim adds them once: the step runs only while the
    -- cycle is queued.
    array[
      'private.claim_autonomous_sourcing_cycle(uuid)',
      $old$  if cycle_record.status = 'queued' then
    insert into app.autonomous_sourcing_target_companies as target_row ($old$,
      $new$  if cycle_record.status = 'queued' then
    -- The Role row comes after the cycle and its job run and before any target is written, the order of
    -- the dispatch door and of a build merge, so the merge and this claim never insert targets of one
    -- Role together and neither holds a target while it waits for the other.
    perform 1 from app.companies as company_row
    where company_row.id = (
      select role_row.company_id from app.roles as role_row
      where role_row.id = cycle_record.role_id)
    for share;
    perform 1 from app.roles as role_row
    where role_row.id = cycle_record.role_id
    for no key update;

    insert into app.autonomous_sourcing_target_companies as target_row ($new$
    ],
    array[
      'private.claim_autonomous_sourcing_cycle(uuid)',
      $old$    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',$old$,
      $new$    -- Fitting market companies join the list in the claim that opens the cycle, under the cycle's
    -- lock and the job run's, so a retried claim finds the cycle planning and adds none.
    perform private.select_market_target_companies(cycle_record.id);

    update app.autonomous_sourcing_cycles as cycle_row set
      status = 'planning',$new$
    ],
    -- A Role whose only remaining options are market companies is not refused: the claim would add them.
    array[
      'private.autonomous_sourcing_cycle_blocker(uuid)',
      $old$  ) then
    return 'no_target_companies';$old$,
      $new$  ) and not exists (
    select 1 from private.autonomous_sourcing_market_candidates(
      p_role_id, policy_record.id)
  ) then
    return 'no_target_companies';$new$
    ],
    -- ...and is not exhausted for the same reason.
    array[
      'private.autonomous_sourcing_targets_exhausted(uuid)',
      $old$      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
  ) then
    return false;$old$,
      $new$      and not private.autonomous_sourcing_target_is_excluded(p_role_id, target_row.id)
  ) or exists (
    select 1 from private.autonomous_sourcing_market_candidates(
      p_role_id,
      (select policy_row.id from private.current_autonomous_sourcing_policy() as policy_row))
  ) then
    return false;$new$
    ],
    -- The signals apply door arms the queue-first stamp on the market row it already holds, for a high
    -- strength signal it counts for the first time or brings back by a rule; a longer fade and a strength
    -- change on a live signal do not. It writes no other row.
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$  gained integer := 0;
  lost integer := 0;
begin$old$,
      $new$  gained integer := 0;
  lost integer := 0;
  armed_signal_id uuid;
begin$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$      gained := gained + 1;
$old$,
      $new$      gained := gained + 1;
      if signal_row.strength = 'high' and change_reason in ('rule_true', 'recorded') then
        armed_signal_id := signal_row.id;
      end if;
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$    openness_rule_version = p_rule_version,
$old$,
      $new$    openness_rule_version = p_rule_version,
    queue_first_signal_at = case when armed_signal_id is null
      then company_row.queue_first_signal_at else applied_time end,
    queue_first_signal_id = coalesce(armed_signal_id, company_row.queue_first_signal_id),
$new$
    ],
    -- A search keeps the kinds of the company's live signals as it is dispatched.
    array[
      'private.mark_autonomous_sourcing_search_dispatched(uuid,uuid,uuid,text,integer)',
      $old$    dispatched_at = dispatched_time,
$old$,
      $new$    dispatched_at = dispatched_time,
    market_signal_kinds = private.autonomous_sourcing_market_signal_kinds(
      search_record.target_company_id),
$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
  current_signature text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    if current_signature is distinct from patches[patch_index][1] then
      current_signature := patches[patch_index][1];
      select pg_catalog.pg_get_functiondef(
        current_signature::pg_catalog.regprocedure
      ) into strict definition;
    end if;
    marker := patches[patch_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    definition := pg_catalog.replace(definition, marker, patches[patch_index][3]);
    if patch_index = pg_catalog.array_length(patches, 1)
      or patches[patch_index + 1][1] is distinct from current_signature then
      execute definition;
    end if;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and the post-check
-- ---------------------------------------------------------------------------

comment on function private.market_company_matched_industries(text[], text[]) is
  'PRO-657. The labels of a company''s industries whose key (lower case without the spaces at its ends) is in a Role''s keys, one for each key as it was first written and in the company''s order. The twin of isMarketCompanyFit''s matches. Helper, granted to no runtime.';
comment on function private.market_company_fit(
  text[], text[], integer, date, integer, integer, date) is
  'PRO-657. Null when a market company fits a Role, else the first rule it breaks: no_role_industries, no_industries, industry_mismatch, headcount_unknown, headcount_stale or headcount_below_floor. The SQL twin of isMarketCompanyFit in the domain package; fit.vectors.json is executed by both. Helper, granted to no runtime.';
comment on function private.market_openness_is_fresh(date, date) is
  'PRO-657. Whether an openness score scored on a day still counts on another: it counts for two days after, and a company never scored has none. Helper, granted to no runtime.';
comment on function private.market_openness_fresh_score(integer, date, date) is
  'PRO-657. A market company''s openness score when it is fresh, else zero. The twin of marketOpennessFreshScore in the domain package. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_role_market_industries(uuid) is
  'PRO-657. The industry keys (lower case without the spaces at the ends) of the market companies a Role points at, from private.autonomous_sourcing_market_targets: a market-only target never counts. Empty when the Role''s switch is off or none has an industry. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_market_candidates(uuid, uuid) is
  'PRO-657. The market companies a Role could be given under a policy version, best first by fresh openness score, then headcount, then Exa id: tracked, fitting, with a fresh score above zero, with no target of the Role in any state and covered by no active exclusion. Nothing for a Role with no industries, or when the group has no room under the version (it adds none, or the Role already holds its maximum). Reads without a lock. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_market_room(uuid, uuid) is
  'PRO-657. How many market companies a cycle of a Role may still add under a policy version: the version''s number a cycle or what is left under its maximum of queued market-only targets, whichever is less, never below zero, and zero for an unknown version. Read by the select and by the candidates, so the claim, the cycle blocker and the exhausted check agree. Reads without a lock. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_market_signal_kinds(uuid) is
  'PRO-657. The sorted kinds of the live market signals of a target company''s market row, an empty array when scored and nothing is live, null when the company is not tracked, never scored or its score is stale. Kept on a search as it is dispatched. Helper, granted to no runtime.';
comment on function private.select_market_target_companies(uuid) is
  'PRO-657. Adds the fitting market companies to a cycle''s Role as queued market-only targets with one market source naming the shared industries, up to the policy''s number a cycle and never past its maximum of queued market-only targets, and writes one system audit row with ids and a count when it adds any. Called only by the cycle claim, under the cycle''s lock and the Role row''s, in its queued to planning step. Locks no market row. Helper, granted to no runtime.';
comment on function private.claim_autonomous_sourcing_cycle(uuid) is
  'PRO-632, PRO-633, PRO-634, PRO-635, PRO-657. Worker claim of one cycle''s job run with a 660 second lease. A live lease returns busy with its expiry; a finished cycle or job returns stale. A lapsed lease first settles the previous claimant''s dispatching lookups, drafting persona attempts, dispatched searches and claimed judgement batches as interrupted. The first claim moves the cycle from queued to planning and turns the pinned Role Brain version''s target_company items (at most 50, non-blank, one per normalized text) into mentioned targets, reusing a company the Role already has, and adds the fitting market companies to the Role''s list, holding the Role row for no key update from before it writes a target, as a build merge does. Returns the targets that still need a lookup. Outcomes: claimed, busy, stale, not_found. Worker only.';
comment on function private.autonomous_sourcing_cycle_blocker(uuid) is
  'PRO-632, PRO-657. The first reason a Role cannot start a cycle, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, cycle_active, sourcing_search_active (a Crust or Exa search run of the Role is queued, running, evaluating or partially completed), monthly_cap_reached (the month''s spend plus one lookup would pass the Role''s cap) or no_target_companies (the approved Role Brain version has no non-blank target_company item, the Role has no queued non-mentioned target and no market company could be added). The request door and the Role read both call it, so the button and the command agree. A helper; granted to no runtime role.';
comment on function private.autonomous_sourcing_targets_exhausted(uuid) is
  'PRO-649, PRO-657. Whether a Role has nothing left to plan: no queued company, and no Role Brain company of the approved version still to be looked up, that is neither removed nor covered by an exclusion, no market company a cycle could add, and no approved Role Brain company item that no cycle has read. Helper, granted to no runtime.';
comment on function private.apply_market_company_signals(
  uuid, text, date, uuid, jsonb, text, jsonb) is
  'PRO-655, PRO-657. Worker only. Writes one company''s evaluation made in TypeScript: the data rule signals, a change log row for every flip in liveness, is_live and the score with its day, policy version and rule version, in one transaction. A high strength signal counted as gained for a rule or recorded for the first time also stamps the market row''s queue-first columns. Locks the company''s market row and then its signals and nothing else. Refuses without writing: expired (not the UTC day), stale (inputs changed since the read), policy_changed (other rules), invalid_request (an inconsistent derivation, or a dormant company with a score), not_found. Closed outcomes: applied, stale, policy_changed, expired, not_found, invalid_request.';
comment on function private.mark_autonomous_sourcing_search_dispatched(
  uuid, uuid, uuid, text, integer) is
  'PRO-634, PRO-657. Worker door between the query and the provider. Under the Role''s no-key-update lock, which the normal search request also takes, it checks the caps and the wait again, then marks the planned search dispatched with its query and result count, the kinds of the company''s live market signals, and renews the lease. A refusal for a cap, the switch or an inactive Role marks the search not_sent; a normal search in the way returns waiting and writes nothing. Outcomes: dispatched, waiting, not_enabled, role_inactive, cycle_cap_reached, monthly_cap_reached, already_settled, stale, not_found, invalid_request. Worker only.';

revoke all privileges on function
  private.market_company_matched_industries(text[], text[]),
  private.market_company_fit(text[], text[], integer, date, integer, integer, date),
  private.market_openness_is_fresh(date, date),
  private.market_openness_fresh_score(integer, date, date),
  private.autonomous_sourcing_role_market_industries(uuid),
  private.autonomous_sourcing_market_room(uuid, uuid),
  private.autonomous_sourcing_market_candidates(uuid, uuid),
  private.autonomous_sourcing_market_signal_kinds(uuid),
  private.select_market_target_companies(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

do $check$
declare
  function_signature text;
  role_name text;
begin
  foreach function_signature in array array[
    'private.market_company_matched_industries(text[],text[])',
    'private.market_company_fit(text[],text[],integer,date,integer,integer,date)',
    'private.market_openness_is_fresh(date,date)',
    'private.market_openness_fresh_score(integer,date,date)',
    'private.autonomous_sourcing_role_market_industries(uuid)',
    'private.autonomous_sourcing_market_room(uuid,uuid)',
    'private.autonomous_sourcing_market_candidates(uuid,uuid)',
    'private.autonomous_sourcing_market_signal_kinds(uuid)',
    'private.select_market_target_companies(uuid)'
  ] loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role can execute a market group helper: % by %',
          function_signature, role_name;
      end if;
    end loop;
  end loop;
  if (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.market_targets_per_cycle = 5 and policy_row.market_targets_max = 30
        and policy_row.market_fit_min_headcount = 200
        and policy_row.market_fit_headcount_max_age_days = 30)
    <> (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions)
  then
    raise exception 'A policy version does not read the market group defaults.';
  end if;
  foreach function_signature in array array[
    'private.claim_autonomous_sourcing_cycle(uuid)|select_market_target_companies',
    'private.claim_autonomous_sourcing_cycle(uuid)|for no key update',
    'private.autonomous_sourcing_cycle_blocker(uuid)|autonomous_sourcing_market_candidates',
    'private.autonomous_sourcing_targets_exhausted(uuid)|autonomous_sourcing_market_candidates',
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)|queue_first_signal_id',
    'private.mark_autonomous_sourcing_search_dispatched(uuid,uuid,uuid,text,integer)|autonomous_sourcing_market_signal_kinds',
    'private.autonomous_sourcing_target_order(uuid)|market_openness_fresh_score'
  ] loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        pg_catalog.split_part(function_signature, '|', 1)::pg_catalog.regprocedure),
      pg_catalog.split_part(function_signature, '|', 2)) = 0
    then
      raise exception 'A body the market group changes does not carry its change: %',
        function_signature;
    end if;
  end loop;
  if pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure)
      ~* 'market_|openness|signal'
    or pg_catalog.pg_get_functiondef(
      'private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure)
      ~* 'market_|openness|signal'
  then
    raise exception 'A judge begin door reads market data.';
  end if;
end
$check$;

-- Purely additive for a deployed build: four defaulted policy columns, two nullable market company columns
-- and a nullable searches column that no deployed door lists or returns, and nine helpers nothing
-- deployed calls. The replaced and patched bodies keep their signatures, result shapes and outcome sets, a
-- target list or review read decodes a market group already, and the order returns the same two columns.
-- No runtime calls a door that exists only here, so the ledger floor stays at the previous head's and
-- neither runtime minimum moves.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123191615', '20261117030958', null);

reset search_path;
reset role;

commit;
