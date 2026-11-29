begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-755. Three more market signals that a rule over stored figures raises and ends, each from what the
-- monthly company enrichment (PRO-754) already stored. No provider is called and no table is created.
--
--   recent_raise        company-wide. The newest stored funding round is less than the policy's months old.
--   function_shrinking  one signal for each team that matches. A team has shrunk by at least the policy's
--                       share over the policy's months, it was not tiny, and it shrank by at least the
--                       policy's gap more than the company did. It always names its function.
--   hiring_slowdown     company-wide. Open jobs fell by at least the policy's share against the average of
--                       the months before, from an average that was not tiny, and no company-wide news
--                       hiring_freeze is live.
--
-- Every rule is evaluated in TypeScript and SQL only stores and reads; a series stored longer ago than the
-- policy's fresh days is judged unknown, and an open signal then ends as data_stale after the existing grace
-- days. The evidence is figures, a round type token and days, never a person or text.
--
-- A team signal is not company-wide. It never counts in a company's openness score, never arms the queue-first
-- stamp and is never recorded in a search's market_signal_kinds. The same now holds for a leadership arrival
-- that names a function. The searches check lists the fourteen kinds a search may record, every kind but
-- function_shrinking. A company's open data signals are unique by kind and function, so two functions can be
-- open at once.
--
-- The thresholds are twelve talent intelligence policy settings, merged by private.market_signal_rules_in_force
-- into the document the worker reads, as the two news fades were. The stored rules document, its validator and
-- its default are unchanged, so every stored policy version and change snapshot stays valid. A Member's change
-- of any of the twelve makes an evaluation in flight answer policy_changed.
--
-- Doors. The read door is dropped and created again with one more result column, enrichment_json, and the
-- function of each signal; the fingerprint also covers the newest completed enrichment and the count of its
-- observations, so an evaluation read before a new enrichment is told stale. The apply door is patched in place
-- by exact text (each marker must occur once, or the migration refuses): its derivation is schema 2 with a
-- fixed seventeen slots (the five company-wide rules and function_shrinking for each of twelve functions) and
-- its score check counts company-wide signals only. The review metrics door counts the two company-wide kinds
-- as buckets. Signatures and outcome sets do not change.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.market_signals') is null
    or pg_catalog.to_regclass('app.market_signal_changes') is null
    or pg_catalog.to_regclass('app.market_company_enrichment_fetches') is null
    or pg_catalog.to_regclass('app.market_funding_rounds') is null
    or pg_catalog.to_regclass('app.market_company_function_headcount_points') is null
    or pg_catalog.to_regclass('app.market_company_open_jobs_points') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regprocedure('private.latest_market_funding_rounds(uuid)') is null
    or pg_catalog.to_regprocedure('private.latest_market_company_function_headcount(uuid)') is null
    or pg_catalog.to_regprocedure('private.latest_market_company_open_jobs(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)') is null
    or pg_catalog.to_regprocedure('private.market_signal_input_fingerprint(uuid)') is null
    or pg_catalog.to_regprocedure('private.market_signal_json(app.market_signals)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_market_signal_kinds(uuid)') is null
    or pg_catalog.to_regprocedure('private.read_market_signal_inputs(uuid,uuid,integer)') is null
    or pg_catalog.to_regprocedure(
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)')
      is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 15
  then
    raise exception 'The data signal kind prerequisites are missing.';
  end if;
  if pg_catalog.to_regprocedure('private.market_signal_enrichment_json(uuid,date)') is not null
    or exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'market_signals_function_required_check')
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'market_recent_raise_months', 'market_recent_raise_strength_level',
          'market_function_shrinking_months', 'market_function_shrinking_min_decline_percent',
          'market_function_shrinking_high_decline_percent',
          'market_function_shrinking_min_team_headcount',
          'market_function_shrinking_min_gap_percent', 'market_hiring_slowdown_average_months',
          'market_hiring_slowdown_min_drop_percent',
          'market_hiring_slowdown_min_average_open_jobs',
          'market_hiring_slowdown_strength_level', 'market_enrichment_fresh_days')
        and not attribute_row.attisdropped)
  then
    raise exception 'A data signal kind object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the twelve settings of the data rules
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1 and
-- every later version read these values without an update. A strength is a level, 1 low, 2 medium or 3 high,
-- because the policy holds integers only.
alter table app.talent_intelligence_policy_versions
  add column market_recent_raise_months smallint not null default 6,
  add column market_recent_raise_strength_level smallint not null default 2,
  add column market_function_shrinking_months smallint not null default 6,
  add column market_function_shrinking_min_decline_percent smallint not null default 15,
  add column market_function_shrinking_high_decline_percent smallint not null default 30,
  add column market_function_shrinking_min_team_headcount integer not null default 10,
  add column market_function_shrinking_min_gap_percent smallint not null default 5,
  add column market_hiring_slowdown_average_months smallint not null default 6,
  add column market_hiring_slowdown_min_drop_percent smallint not null default 50,
  add column market_hiring_slowdown_min_average_open_jobs integer not null default 10,
  add column market_hiring_slowdown_strength_level smallint not null default 1,
  add column market_enrichment_fresh_days smallint not null default 62,
  add constraint talent_intelligence_policy_versions_raise_months_check check (
    market_recent_raise_months between 1 and 36),
  add constraint talent_intelligence_policy_versions_raise_strength_check check (
    market_recent_raise_strength_level between 1 and 3),
  add constraint talent_intelligence_policy_versions_shrink_months_check check (
    market_function_shrinking_months between 3 and 24),
  add constraint talent_intelligence_policy_versions_shrink_min_decline_check check (
    market_function_shrinking_min_decline_percent between 1 and 100),
  add constraint talent_intelligence_policy_versions_shrink_high_decline_check check (
    market_function_shrinking_high_decline_percent between 1 and 100),
  add constraint talent_intelligence_policy_versions_shrink_min_team_check check (
    market_function_shrinking_min_team_headcount between 1 and 10000),
  add constraint talent_intelligence_policy_versions_shrink_min_gap_check check (
    market_function_shrinking_min_gap_percent between 1 and 100),
  add constraint talent_intelligence_policy_versions_slowdown_months_check check (
    market_hiring_slowdown_average_months between 3 and 12),
  add constraint talent_intelligence_policy_versions_slowdown_min_drop_check check (
    market_hiring_slowdown_min_drop_percent between 1 and 100),
  add constraint talent_intelligence_policy_versions_slowdown_min_average_check check (
    market_hiring_slowdown_min_average_open_jobs between 1 and 100000),
  add constraint talent_intelligence_policy_versions_slowdown_strength_check check (
    market_hiring_slowdown_strength_level between 1 and 3),
  add constraint talent_intelligence_policy_versions_enrichment_fresh_check check (
    market_enrichment_fresh_days between 31 and 365);

comment on column app.talent_intelligence_policy_versions.market_recent_raise_months is
  'PRO-755. A recent raise holds while the newest stored funding round is fewer whole months old than this. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_recent_raise_strength_level is
  'PRO-755. The strength of a recent raise signal: 1 low, 2 medium, 3 high. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_function_shrinking_months is
  'PRO-755. How many calendar months back from the newest stored month a team''s headcount is compared with. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_function_shrinking_min_decline_percent is
  'PRO-755. The least share a team must have shrunk by, in whole percent and inclusive, for a function shrinking signal. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_function_shrinking_high_decline_percent is
  'PRO-755. The share, in whole percent and inclusive, from which a function shrinking signal is high and not medium. Not held above the minimum: below it every team signal is high. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_function_shrinking_min_team_headcount is
  'PRO-755. The fewest people a team had at the start of the comparison for a function shrinking signal. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_function_shrinking_min_gap_percent is
  'PRO-755. How many percentage points more than the company a team must have shrunk, inclusive, for a function shrinking signal. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_hiring_slowdown_average_months is
  'PRO-755. How many months before the newest stored month the open jobs average is taken over. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_hiring_slowdown_min_drop_percent is
  'PRO-755. The least share open jobs must have fallen by against that average, in whole percent and inclusive, for a hiring slowdown signal. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_hiring_slowdown_min_average_open_jobs is
  'PRO-755. The fewest open jobs that average must be, inclusive, for a hiring slowdown signal. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_hiring_slowdown_strength_level is
  'PRO-755. The strength of a hiring slowdown signal: 1 low, 2 medium, 3 high. Merged into the market rules in force and read at each evaluation.';
comment on column app.talent_intelligence_policy_versions.market_enrichment_fresh_days is
  'PRO-755. How many days ago the newest stored answer of a series may have settled for a rule that reads it to be judged. A rule over an older series is unknown, and its open signal ends as stale after the grace days. Merged into the market rules in force and read at each evaluation.';

create or replace function private.talent_intelligence_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (2, 'reservation_timeout_minutes', 'integer', 5, 1440),
    (3, 'company_lookup_reserve_micro_usd', 'integer', 1000, 100000),
    (4, 'peer_tracking_daily_limit', 'integer', 0, 200),
    (5, 'manual_refresh_daily_limit', 'integer', 0, 10),
    (6, 'manual_refresh_max_companies', 'integer', 1, 2000),
    (7, 'refresh_headcount_move_min_percent', 'integer', 1, 100),
    (8, 'refresh_headcount_move_min_people', 'integer', 1, 10000),
    (9, 'refresh_openness_move_min_points', 'integer', 1, 100),
    (10, 'market_leadership_arrival_fade_months', 'integer', 1, 120),
    (11, 'market_tender_offer_fade_months', 'integer', 1, 120),
    (12, 'company_enrichment_reserve_micro_usd', 'integer', 100000, 5000000),
    (13, 'crustdata_credit_price_micro_usd', 'integer', 10000, 2000000),
    (14, 'company_enrichment_daily_limit_micro_usd', 'integer', 0, 500000000),
    (15, 'company_enrichment_not_found_retry_days', 'integer', 30, 365),
    (16, 'market_recent_raise_months', 'integer', 1, 36),
    (17, 'market_recent_raise_strength_level', 'integer', 1, 3),
    (18, 'market_function_shrinking_months', 'integer', 3, 24),
    (19, 'market_function_shrinking_min_decline_percent', 'integer', 1, 100),
    (20, 'market_function_shrinking_high_decline_percent', 'integer', 1, 100),
    (21, 'market_function_shrinking_min_team_headcount', 'integer', 1, 10000),
    (22, 'market_function_shrinking_min_gap_percent', 'integer', 1, 100),
    (23, 'market_hiring_slowdown_average_months', 'integer', 3, 12),
    (24, 'market_hiring_slowdown_min_drop_percent', 'integer', 1, 100),
    (25, 'market_hiring_slowdown_min_average_open_jobs', 'integer', 1, 100000),
    (26, 'market_hiring_slowdown_strength_level', 'integer', 1, 3),
    (27, 'market_enrichment_fresh_days', 'integer', 31, 365)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh.';

-- ---------------------------------------------------------------------------
-- 2. Signal checks and the open rule key
-- ---------------------------------------------------------------------------

alter table app.market_signals
  drop constraint market_signals_kind_check,
  drop constraint market_signals_origin_kind_check,
  drop constraint market_signals_function_check,
  add constraint market_signals_kind_check check (
    kind in (
      'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
      'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change',
      'leadership_arrival', 'tender_offer', 'recent_raise', 'function_shrinking',
      'hiring_slowdown')),
  add constraint market_signals_origin_kind_check check (
    (origin = 'data_rule')
    = (kind in (
      'stalled_funding', 'headcount_shrinking', 'vesting_cohort', 'recent_raise',
      'function_shrinking', 'hiring_slowdown'))),
  add constraint market_signals_function_check check (
    function_key is null
    or (kind in ('leadership_arrival', 'function_shrinking')
      and function_key <> 'other'
      and private.talent_role_function_is_known(function_key))),
  add constraint market_signals_function_required_check check (
    kind <> 'function_shrinking' or function_key is not null);

-- A company may hold one open data signal of each kind and, for a team, of each function. A null function
-- is one value here, so two open company-wide signals of a kind still conflict.
drop index app.market_signals_one_open_rule_key;
create unique index market_signals_one_open_rule_key
  on app.market_signals (market_company_id, kind, function_key) nulls not distinct
  where origin = 'data_rule' and ended_on is null;

comment on table app.market_signals is
  'PRO-655, PRO-756. One row per dated signal that a market company is more open to hiring away its people: a data rule over the headcount points, the Exa snapshots and the stored company enrichment (stalled funding, headcount shrinking, vesting cohort, recent raise, function shrinking, hiring slowdown) or news research (the other nine kinds). occurred_on is the event day; ended_on is set only for a data rule, on the first day the rule is false; no fade day is stored. is_live is a dated projection, as of market_companies.openness_scored_on: derived from occurred_on, ended_on and the rules in force (the stored fades, the talent intelligence fades and the thresholds of the talent intelligence data rules) by the TypeScript domain, written only by private.apply_market_company_signals together with the change log and the score, and never an input to a rule. At most one data rule signal of a kind and function is open per company. A signal that names a function (a function shrinking, which always does, and a leadership arrival that heads a function) is about that team: it does not count in the company''s score, does not arm the queue-first stamp and is not recorded on a search. No personal data: a news signal holds a source link, company figures and an AI run id.';
comment on column app.market_signals.kind is
  'One of fifteen kinds. stalled_funding, headcount_shrinking, vesting_cohort, recent_raise, function_shrinking and hiring_slowdown are data rules; layoffs, hiring_freeze, down_round, leadership_exits, acquired, rto_mandate, strategy_change, leadership_arrival and tender_offer come from news research.';
comment on column app.market_signals.function_key is
  'PRO-756. The function a team signal is about, from the closed role function list without other: always set on function_shrinking (PRO-755), set on a leadership arrival that heads a function, and null for a company-wide signal. Never a person.';
comment on column app.market_signals.evidence_json is
  'The figures a data rule found (percentages in basis points, headcounts, the scale between providers, a round''s day, type and amount, open jobs and their average), at most 4096 bytes. Company figures only: never a person.';
comment on column app.market_signals.dedupe_key is
  'Names the event so it is recorded once: kind:occurred_on for a data rule, kind:function:occurred_on for a function shrinking (a new round gives stalled funding or recent raise a new key and ends the old signal), a news source''s own key for news research, which includes the function when the signal has one.';

-- ---------------------------------------------------------------------------
-- 3. Searches: the fourteen kinds a dispatched search may record
-- ---------------------------------------------------------------------------

-- Only widened. function_shrinking is left out: it names a team, and a search is for one role.
alter table app.autonomous_sourcing_searches
  drop constraint autonomous_sourcing_searches_market_kinds_check,
  add constraint autonomous_sourcing_searches_market_kinds_check check (
    market_signal_kinds is null
    or market_signal_kinds <@ array[
      'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
      'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change',
      'leadership_arrival', 'tender_offer', 'recent_raise', 'hiring_slowdown']);

comment on column app.autonomous_sourcing_searches.market_signal_kinds is
  'PRO-657. The sorted kinds of the company''s live company-wide market signals (PRO-755) at the moment the search was dispatched (a signal that names a function is left out), an empty array when it was scored and nothing company-wide was live, and null while the search is only planned or when the company is not tracked, was never scored or its score was stale. Kinds only, never a score or a figure; no persona, search request or judge reads it.';

-- ---------------------------------------------------------------------------
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The rules the evaluation and the news grounding read: the stored document with the two talent intelligence
-- fades and the three data rules' null fades merged into fadeMonths, and the four groups of the talent
-- intelligence data rules added. The stored document is not changed. The domain's parseMarketSignalRules reads
-- this document and refuses the stored one.
create or replace function private.market_signal_rules_in_force(
  p_policy app.autonomous_sourcing_policy_versions
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_set(
      (p_policy).market_signal_rules_json,
      '{fadeMonths}',
      ((p_policy).market_signal_rules_json -> 'fadeMonths')
        || pg_catalog.jsonb_build_object(
          'leadership_arrival', talent_policy.market_leadership_arrival_fade_months,
          'tender_offer', talent_policy.market_tender_offer_fade_months,
          'recent_raise', null,
          'function_shrinking', null,
          'hiring_slowdown', null))
    || pg_catalog.jsonb_build_object(
      'recentRaise', pg_catalog.jsonb_build_object(
        'months', talent_policy.market_recent_raise_months,
        'strength', case talent_policy.market_recent_raise_strength_level
          when 1 then 'low' when 2 then 'medium' else 'high' end),
      'functionShrinking', pg_catalog.jsonb_build_object(
        'months', talent_policy.market_function_shrinking_months,
        'minimumDeclinePercent', talent_policy.market_function_shrinking_min_decline_percent,
        'highDeclinePercent', talent_policy.market_function_shrinking_high_decline_percent,
        'minimumTeamHeadcount', talent_policy.market_function_shrinking_min_team_headcount,
        'minimumGapPercent', talent_policy.market_function_shrinking_min_gap_percent),
      'hiringSlowdown', pg_catalog.jsonb_build_object(
        'averageMonths', talent_policy.market_hiring_slowdown_average_months,
        'minimumDropPercent', talent_policy.market_hiring_slowdown_min_drop_percent,
        'minimumAverageOpenJobs', talent_policy.market_hiring_slowdown_min_average_open_jobs,
        'strength', case talent_policy.market_hiring_slowdown_strength_level
          when 1 then 'low' when 2 then 'medium' else 'high' end),
      'enrichment', pg_catalog.jsonb_build_object(
        'freshDays', talent_policy.market_enrichment_fresh_days))
  from private.current_talent_intelligence_policy() as talent_policy;
$function$;

-- What the evaluation reads of the stored company enrichment: the day each series was last stored (the UTC day
-- of the newest completed answer whose status for that series was stored) and the newest observation of each
-- key inside the window the rules can reach. Rounds announced up to a day ago are kept for 37 months (the
-- recent raise policy is at most 36), the newest 100. Team and open jobs months are kept for 38 months: 24
-- months of comparison and up to 12 months between the newest stored month and today before a series is too
-- old to judge, and one to spare. The newest 4800 team points are kept, the most one answer may store, so a
-- company whose labels changed over the window loses its oldest months and reads as unknown, never as a wrong
-- figure. A company with nothing stored gets three nulls and empty lists.
create function private.market_signal_enrichment_json(p_market_company_id uuid, p_today date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'fundingStoredOn', (
      select pg_catalog.to_char(pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.max(fetch_row.settled_at))), 'YYYY-MM-DD')
      from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = p_market_company_id
        and fetch_row.status = 'completed' and fetch_row.result_code is null
        and fetch_row.funding_status = 'stored'),
    'functionHeadcountStoredOn', (
      select pg_catalog.to_char(pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.max(fetch_row.settled_at))), 'YYYY-MM-DD')
      from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = p_market_company_id
        and fetch_row.status = 'completed' and fetch_row.result_code is null
        and fetch_row.function_headcount_status = 'stored'),
    'openJobsStoredOn', (
      select pg_catalog.to_char(pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.max(fetch_row.settled_at))), 'YYYY-MM-DD')
      from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = p_market_company_id
        and fetch_row.status = 'completed' and fetch_row.result_code is null
        and fetch_row.open_jobs_status = 'stored'),
    'fundingRounds', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'announcedOn', pg_catalog.to_char(kept.announced_on, 'YYYY-MM-DD'),
          'roundType', kept.round_type,
          'amountUsd', kept.amount_usd)
        order by kept.announced_on, kept.round_key)
      from (
        select round_row.round_key, round_row.announced_on, round_row.round_type,
          round_row.amount_usd
        from private.latest_market_funding_rounds(p_market_company_id) as round_row
        where round_row.announced_on <= p_today
          and round_row.announced_on
            >= (p_today - pg_catalog.make_interval(months => 37))::pg_catalog.date
        order by round_row.announced_on desc, round_row.round_key
        limit 100
      ) as kept),
      '[]'::jsonb),
    'functionHeadcount', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'functionKey', kept.function_key,
          'providerLabel', kept.provider_label,
          'periodMonth', pg_catalog.to_char(kept.period_month, 'YYYY-MM-DD'),
          'observedOn', pg_catalog.to_char(kept.observed_on, 'YYYY-MM-DD'),
          'headcount', kept.headcount)
        order by kept.period_month, kept.provider_label)
      from (
        select point_row.function_key, point_row.provider_label, point_row.period_month,
          point_row.observed_on, point_row.headcount
        from private.latest_market_company_function_headcount(p_market_company_id) as point_row
        where point_row.period_month
          >= (p_today - (pg_catalog.date_part('day', p_today)::pg_catalog.int4 - 1)
            - pg_catalog.make_interval(months => 38))::pg_catalog.date
        order by point_row.period_month desc, point_row.provider_label
        limit 4800
      ) as kept),
      '[]'::jsonb),
    'openJobs', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'periodMonth', pg_catalog.to_char(point_row.period_month, 'YYYY-MM-DD'),
          'observedOn', pg_catalog.to_char(point_row.observed_on, 'YYYY-MM-DD'),
          'openJobs', point_row.open_jobs)
        order by point_row.period_month)
      from private.latest_market_company_open_jobs(p_market_company_id) as point_row
      where point_row.period_month
        >= (p_today - (pg_catalog.date_part('day', p_today)::pg_catalog.int4 - 1)
          - pg_catalog.make_interval(months => 38))::pg_catalog.date),
      '[]'::jsonb));
$function$;

-- Everything an evaluation reads about one market company, now including the newest completed enrichment and
-- the count of the observations it stored.
create or replace function private.market_signal_input_fingerprint(p_market_company_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.md5(pg_catalog.format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s',
    company_row.lock_version,
    company_row.tracking_status,
    company_row.listed_on,
    company_row.listed_on_origin,
    (select pg_catalog.count(*)
      from app.market_company_headcount_points as point_row
      where point_row.market_company_id = company_row.id),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', pg_catalog.max(point_row.created_at)),
        'YYYYMMDDHH24MISSUS')
      from app.market_company_headcount_points as point_row
      where point_row.market_company_id = company_row.id),
    (select snapshot_row.id
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.market_company_id = company_row.id
        and snapshot_row.status = 'observed' and snapshot_row.matched
      order by snapshot_row.snapshot_on desc, snapshot_row.id desc
      limit 1),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', snapshot_row.settled_at), 'YYYYMMDDHH24MISSUS')
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.market_company_id = company_row.id
        and snapshot_row.status = 'observed' and snapshot_row.matched
      order by snapshot_row.snapshot_on desc, snapshot_row.id desc
      limit 1),
    (select pg_catalog.count(*)
      from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', pg_catalog.max(signal_row.updated_at)),
        'YYYYMMDDHH24MISSUS')
      from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id),
    (select fetch_row.id
      from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = company_row.id
        and fetch_row.status = 'completed' and fetch_row.result_code is null
      order by fetch_row.settled_at desc, fetch_row.id desc
      limit 1),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', fetch_row.settled_at), 'YYYYMMDDHH24MISSUS')
      from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = company_row.id
        and fetch_row.status = 'completed' and fetch_row.result_code is null
      order by fetch_row.settled_at desc, fetch_row.id desc
      limit 1),
    (select pg_catalog.count(*)
      from app.market_funding_rounds as round_row
      where round_row.market_company_id = company_row.id)
    + (select pg_catalog.count(*)
      from app.market_company_function_headcount_points as team_row
      where team_row.market_company_id = company_row.id)
    + (select pg_catalog.count(*)
      from app.market_company_open_jobs_points as jobs_row
      where jobs_row.market_company_id = company_row.id)))
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
$function$;

create or replace function private.market_signal_json(p_signal app.market_signals)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'signalId', p_signal.id,
    'kind', p_signal.kind,
    'functionKey', p_signal.function_key,
    'strength', p_signal.strength,
    'origin', p_signal.origin,
    'occurredOn', p_signal.occurred_on,
    'sourceUrl', p_signal.source_url,
    'publisher', case when p_signal.origin = 'news_research'
      then p_signal.evidence_json ->> 'publisher' end);
$function$;

create or replace function private.autonomous_sourcing_market_signal_kinds(p_target_company_id uuid)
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
          and signal_row.function_key is null
      ) as live_kind
      order by live_kind.kind collate pg_catalog."C")
  end
  from app.autonomous_sourcing_target_companies as target_row
  left join app.market_companies as market_row
    on target_row.provider = 'exa' and market_row.exa_company_id = target_row.provider_company_id
  where target_row.id = p_target_company_id;
$function$;

-- ---------------------------------------------------------------------------
-- 5. The read door: the enrichment document and the function of each signal
-- ---------------------------------------------------------------------------

-- The result gains enrichment_json after signals_json, so the door is dropped and created again. A worker built
-- for the earlier head selects its columns by name and keeps working until its rules parser refuses the rules
-- in force. Every row that is not a read answers null for the new column.
drop function private.read_market_signal_inputs(uuid, uuid, integer);

create function private.read_market_signal_inputs(
  p_market_company_id uuid,
  p_after_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  as_of date,
  policy_version_id uuid,
  rules_json jsonb,
  market_company_id uuid,
  tracking_status text,
  listed_on date,
  input_fingerprint text,
  points_json jsonb,
  funding_json jsonb,
  signals_json jsonb,
  enrichment_json jsonb,
  has_more boolean,
  remaining_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  selected uuid[];
  more boolean := false;
  remaining integer := 0;
begin
  if (p_market_company_id is null and (p_limit is null or p_limit not between 1 and 50))
    or (p_market_company_id is not null and (p_after_id is not null or p_limit is not null))
  then
    return query select 'invalid_request'::text, null::date, null::uuid, null::jsonb,
      null::uuid, null::text, null::date, null::text, null::jsonb, null::jsonb, null::jsonb,
      null::jsonb, false, 0;
    return;
  end if;
  policy_record := private.current_autonomous_sourcing_policy();
  policy_record.market_signal_rules_json := private.market_signal_rules_in_force(policy_record);

  if p_market_company_id is not null then
    perform 1 from app.market_companies as company_row
    where company_row.id = p_market_company_id;
    if not found then
      return query select 'not_found'::text, today, policy_record.id,
        policy_record.market_signal_rules_json, null::uuid, null::text, null::date,
        null::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, false, 0;
      return;
    end if;
    selected := array[p_market_company_id];
  else
    select pg_catalog.count(*)::integer into remaining
    from app.market_companies as company_row
    where (company_row.tracking_status = 'tracked'
        or (company_row.tracking_status = 'dormant'
          and company_row.openness_score is distinct from 0))
      and company_row.openness_scored_on is distinct from today;
    select pg_catalog.array_agg(page.id order by page.id) into selected
    from (
      select company_row.id
      from app.market_companies as company_row
      where (company_row.tracking_status = 'tracked'
          or (company_row.tracking_status = 'dormant'
            and company_row.openness_score is distinct from 0))
        and company_row.openness_scored_on is distinct from today
        and (p_after_id is null or company_row.id > p_after_id)
      order by company_row.id
      limit p_limit + 1
    ) as page;
    if selected is null then
      return query select 'empty'::text, today, policy_record.id,
        policy_record.market_signal_rules_json, null::uuid, null::text, null::date,
        null::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, false, remaining;
      return;
    end if;
    if pg_catalog.cardinality(selected) > p_limit then
      more := true;
      selected := selected[1:p_limit];
    end if;
  end if;

  return query
  select 'read'::text, today, policy_record.id, policy_record.market_signal_rules_json,
    company_row.id, company_row.tracking_status, company_row.listed_on,
    private.market_signal_input_fingerprint(company_row.id),
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'provider', point_row.provider,
          'observedOn', pg_catalog.to_char(point_row.observed_on, 'YYYY-MM-DD'),
          'headcount', point_row.headcount)
        order by point_row.observed_on, point_row.provider)
      from app.market_company_headcount_points as point_row
      where point_row.market_company_id = company_row.id
        and point_row.observed_on
          >= (today - pg_catalog.make_interval(months => 62))::pg_catalog.date),
      '[]'::jsonb),
    (select pg_catalog.jsonb_build_object(
        'snapshotOn', pg_catalog.to_char(snapshot_row.snapshot_on, 'YYYY-MM-DD'),
        'lastRoundToken', snapshot_row.last_round_token,
        'lastRoundOn', pg_catalog.to_char(snapshot_row.last_round_on, 'YYYY-MM-DD'),
        'fundingTotalUsd', snapshot_row.funding_total_usd)
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.market_company_id = company_row.id
        and snapshot_row.status = 'observed' and snapshot_row.matched
      order by snapshot_row.snapshot_on desc, snapshot_row.id desc
      limit 1),
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', signal_row.id,
          'kind', signal_row.kind,
          'functionKey', signal_row.function_key,
          'origin', signal_row.origin,
          'strength', signal_row.strength,
          'occurredOn', pg_catalog.to_char(signal_row.occurred_on, 'YYYY-MM-DD'),
          'endedOn', pg_catalog.to_char(signal_row.ended_on, 'YYYY-MM-DD'),
          'lastConfirmedOn', pg_catalog.to_char(signal_row.last_confirmed_on, 'YYYY-MM-DD'),
          'isLive', signal_row.is_live,
          'dedupeKey', signal_row.dedupe_key)
        order by signal_row.occurred_on, signal_row.id)
      from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id
        and (signal_row.is_live
          or (signal_row.origin = 'data_rule' and signal_row.ended_on is null)
          or signal_row.occurred_on
            >= (today - pg_catalog.make_interval(months => 121))::pg_catalog.date)),
      '[]'::jsonb),
    private.market_signal_enrichment_json(company_row.id, today),
    more, remaining
  from app.market_companies as company_row
  where company_row.id = any (selected)
  order by company_row.id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Doors patched in place
-- ---------------------------------------------------------------------------

-- Each marker is the text now in force and must appear exactly once; a body that differs refuses the migration
-- instead of silently keeping the old behaviour. The apply door takes derivation schema 2: seventeen entries
-- with exact keys (the function is a string for function_shrinking and null for every other kind), no slot
-- twice, a dedupe key that names the function, the open signal and the earlier one matched by function, the
-- function written on an insert, a score that is above zero exactly when a company-wide signal is live (a
-- team signal is not counted), and no queue-first stamp for a signal that names a function. The metrics door
-- counts the two new company-wide kinds as buckets.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$  data_kinds constant text[] := array['stalled_funding', 'headcount_shrinking', 'vesting_cohort'];
$old$,
      $new$  data_kinds constant text[] := array[
    'stalled_funding', 'headcount_shrinking', 'vesting_cohort', 'recent_raise',
    'function_shrinking', 'hiring_slowdown'];
  function_kinds constant text[] := array['function_shrinking'];
  function_keys constant text[] := array[
    'sales', 'engineering', 'product', 'marketing', 'customer_success', 'operations',
    'finance', 'people', 'design', 'legal', 'research', 'consulting'];
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$  seen_kinds text[] := array[]::text[];
$old$,
      $new$  rule_function text;
  seen_slots text[] := array[]::text[];
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$  insert_count integer := 0;
$old$,
      $new$  insert_count integer := 0;
  insert_company_count integer := 0;
  company_live_count integer;
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$private.market_signal_json_integer_in(p_derivation -> 'schemaVersion', 1, 1)$old$,
      $new$private.market_signal_json_integer_in(p_derivation -> 'schemaVersion', 2, 2)$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$      if pg_catalog.jsonb_array_length(rule_entries) <> 3 then
$old$,
      $new$      if pg_catalog.jsonb_array_length(rule_entries) <> 17 then
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$            'kind', 'state', 'strength', 'occurredOn', 'dedupeKey', 'evidence', 'live'])
          or pg_catalog.jsonb_typeof(rule_entry -> 'kind') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'state') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'live') <> 'boolean'
$old$,
      $new$            'kind', 'functionKey', 'state', 'strength', 'occurredOn', 'dedupeKey', 'evidence',
            'live'])
          or pg_catalog.jsonb_typeof(rule_entry -> 'kind') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'functionKey') not in ('string', 'null')
          or pg_catalog.jsonb_typeof(rule_entry -> 'state') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'live') <> 'boolean'
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$        rule_state := rule_entry ->> 'state';
        if rule_kind <> all (data_kinds)
          or rule_kind = any (seen_kinds)
$old$,
      $new$        rule_state := rule_entry ->> 'state';
        rule_function := rule_entry ->> 'functionKey';
        if rule_kind <> all (data_kinds)
          or (rule_kind = any (function_kinds)) is distinct from (rule_function is not null)
          or (rule_function is not null and rule_function <> all (function_keys))
          or (rule_kind || ':' || coalesce(rule_function, '')) = any (seen_slots)
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$        seen_kinds := seen_kinds || rule_kind;
$old$,
      $new$        seen_slots := seen_slots || (rule_kind || ':' || coalesce(rule_function, ''));
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$          and signal_open.kind = rule_kind
          and signal_open.origin = 'data_rule' and signal_open.ended_on is null;
$old$,
      $new$          and signal_open.kind = rule_kind
          and signal_open.function_key is not distinct from rule_function
          and signal_open.origin = 'data_rule' and signal_open.ended_on is null;
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$          or rule_dedupe <> rule_kind || ':' || (rule_entry ->> 'occurredOn')
$old$,
      $new$          or rule_dedupe <> rule_kind || ':' || coalesce(rule_function || ':', '')
            || (rule_entry ->> 'occurredOn')
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$          and (earlier_row.kind <> rule_kind or earlier_row.origin <> 'data_rule')
$old$,
      $new$          and (earlier_row.kind <> rule_kind or earlier_row.origin <> 'data_rule'
            or earlier_row.function_key is distinct from rule_function)
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$          insert_count := insert_count + 1;
$old$,
      $new$          insert_count := insert_count + 1;
          if rule_function is null then
            insert_company_count := insert_company_count + 1;
          end if;
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$  if (derived_score > 0) is distinct from
    (pg_catalog.cardinality(final_live) + insert_count > 0)
$old$,
      $new$  select pg_catalog.count(*)::pg_catalog.int4 into company_live_count
  from app.market_signals as signal_company
  where signal_company.market_company_id = p_market_company_id
    and signal_company.id = any (final_live)
    and signal_company.function_key is null;
  if (derived_score > 0) is distinct from (company_live_count + insert_company_count > 0)
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$        market_company_id, kind, origin, strength, occurred_on, last_confirmed_on, is_live,
        evidence_json, rule_version, policy_version_id, dedupe_key, created_at, updated_at
      ) values (
        p_market_company_id, rule_entry ->> 'kind', 'data_rule', rule_entry ->> 'strength',
$old$,
      $new$        market_company_id, kind, function_key, origin, strength, occurred_on, last_confirmed_on,
        is_live, evidence_json, rule_version, policy_version_id, dedupe_key, created_at,
        updated_at
      ) values (
        p_market_company_id, rule_entry ->> 'kind', rule_entry ->> 'functionKey', 'data_rule',
        rule_entry ->> 'strength',
$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$      if signal_row.strength = 'high' and change_reason in ('rule_true', 'recorded') then
$old$,
      $new$      if signal_row.strength = 'high' and signal_row.function_key is null
        and change_reason in ('rule_true', 'recorded') then
$new$
    ],
    array[
      'private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)',
      $old$strategy_change,leadership_arrival,tender_offer,none,untracked$signals$$old$,
      $new$strategy_change,leadership_arrival,tender_offer,recent_raise,hiring_slowdown,none,untracked$signals$$new$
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
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions) is
  'PRO-756. The market signal rules the evaluation and the news grounding read: the policy row''s stored rules document with the talent intelligence policy merged in: the leadership arrival and tender offer fades, null fades for recent raise, function shrinking and hiring slowdown, and the groups recentRaise, functionShrinking, hiringSlowdown and enrichment. The stored document keeps ten fades and none of the groups. PRO-755 added the null fades and the four groups. Helper, granted to no runtime.';
comment on function private.market_signal_enrichment_json(uuid, date) is
  'PRO-755. What the evaluation reads of a market company''s stored enrichment: the day each series was last stored, the newest 100 funding rounds of the last 37 months, the newest observation of each team label and month of the last 38 (at most 4800) and of each open jobs month of the last 38. Reads without a lock. Helper, granted to no runtime.';
comment on function private.market_signal_input_fingerprint(uuid) is
  'PRO-655, PRO-658. A digest of everything an evaluation reads about one market company: its lock version, tracking status, listing day and the origin of that day, the count and latest time of its headcount points, its latest observed snapshot, its signals, its newest completed enrichment and the count of the observations enrichment stored (PRO-755). The optimistic fence of private.apply_market_company_signals. Helper, granted to no runtime.';
comment on function private.market_signal_json(app.market_signals) is
  'PRO-658. One market signal as a screen reads it: its id, kind, function (PRO-755), strength, origin, event day, source page and, for news, the publisher host from its evidence. No evidence figure leaves the database. Reads the projection; never derives liveness. Writes nothing. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_market_signal_kinds(uuid) is
  'PRO-657. The sorted kinds of the live company-wide market signals (PRO-755) of a target company''s market row (a signal that names a function is left out), an empty array when scored and nothing company-wide is live, null when the company is not tracked, never scored or its score is stale. Kept on a search as it is dispatched. Helper, granted to no runtime.';
comment on function private.read_market_signal_inputs(uuid, uuid, integer) is
  'PRO-655, PRO-756. Worker only. Reads, without a lock, what an evaluation needs for one market company (with an id) or for the next page of 1 to 50 companies to score today (without one: every tracked company and every dormant company whose score is not zero, not yet scored on the UTC day, by ascending id after the cursor): the UTC day, the current policy version and the market rules in force (the stored rules with the talent intelligence settings), the tracking status, the listing day, the input fingerprint, the headcount points of the last 62 months, the latest matched snapshot''s funding, the signals open, live or within 121 months with their function, and the stored enrichment document (PRO-755). Closed outcomes: read, empty, not_found, invalid_request.';
comment on function private.apply_market_company_signals(
  uuid, text, date, uuid, jsonb, text, jsonb) is
  'PRO-655, PRO-657, PRO-753, PRO-756. Worker only. Writes one company''s evaluation made in TypeScript: the data rule signals, a change log row for every flip in liveness, is_live and the score with its day, policy version and rule version, in one transaction. The derivation (PRO-755) is schema 2: seventeen rule slots, the five company-wide rules and function_shrinking for each of twelve functions. A changed score also appends one row to app.market_company_openness_changes with the score it replaced, null for a first score. A high strength company-wide signal counted as gained for a rule or recorded for the first time also stamps the market row''s queue-first columns; a signal that names a function neither stamps it nor counts in the score. Locks the company''s market row and then its signals and nothing else. Refuses without writing: expired (not the UTC day), stale (inputs changed since the read), policy_changed (other rules than the market rules in force, which include the talent intelligence settings), invalid_request (an inconsistent derivation, or a dormant company with a score), not_found. Closed outcomes: applied, stale, policy_changed, expired, not_found, invalid_request.';
comment on function private.load_autonomous_sourcing_review_metrics(
  uuid, uuid, uuid, timestamp with time zone, integer, text) is
  'PRO-660. Web only. Active-Member read of how well the review queue works, for one Role or every Role, as of a time and over a window of 30, 90 or 365 days or all (null), split by none, the judge prompt version or the settings version: for each group the queue''s and the reject sample''s shown, decided and approved counts, the queue by cycle (one Role: each cycle newest first; every Role: each cycle number oldest first with its Role count, at most 100), by verdict, by company group (four rows) and by market signal bucket (sixteen rows that overlap: the fourteen company-wide kinds, none and untracked; PRO-756 added leadership arrival and tender offer, PRO-755 recent raise and hiring slowdown). Across Roles it also lists each Role''s counts, most decided first (at most 500). Counts, version ids and numbers, and millisecond amounts only: no person, result, decision, name, note or reason. Takes no lock, reads one snapshot and writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, role_not_found.';

revoke all privileges on function
  private.talent_intelligence_policy_limits(),
  private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions),
  private.market_signal_enrichment_json(uuid, date),
  private.market_signal_input_fingerprint(uuid),
  private.market_signal_json(app.market_signals),
  private.autonomous_sourcing_market_signal_kinds(uuid),
  private.read_market_signal_inputs(uuid, uuid, integer),
  private.apply_market_company_signals(uuid, text, date, uuid, jsonb, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.read_market_signal_inputs(uuid, uuid, integer),
  private.apply_market_company_signals(uuid, text, date, uuid, jsonb, text, jsonb)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 8. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door text;
  helper text;
  patched record;
begin
  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 27
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
          'market_signals_kind_check', 'market_signals_origin_kind_check',
          'market_signals_function_check', 'market_signals_function_required_check',
          'autonomous_sourcing_searches_market_kinds_check')
        and constraint_row.convalidated) <> 5
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and constraint_row.contype = 'c'
        and constraint_row.conname in (
          'talent_intelligence_policy_versions_raise_months_check',
          'talent_intelligence_policy_versions_raise_strength_check',
          'talent_intelligence_policy_versions_shrink_months_check',
          'talent_intelligence_policy_versions_shrink_min_decline_check',
          'talent_intelligence_policy_versions_shrink_high_decline_check',
          'talent_intelligence_policy_versions_shrink_min_team_check',
          'talent_intelligence_policy_versions_shrink_min_gap_check',
          'talent_intelligence_policy_versions_slowdown_months_check',
          'talent_intelligence_policy_versions_slowdown_min_drop_check',
          'talent_intelligence_policy_versions_slowdown_min_average_check',
          'talent_intelligence_policy_versions_slowdown_strength_check',
          'talent_intelligence_policy_versions_enrichment_fresh_check')
        and constraint_row.convalidated) <> 12
  then
    raise exception 'A data signal kind constraint is missing or not validated.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_indexes as index_row
    where index_row.schemaname = 'app'
      and index_row.indexname = 'market_signals_one_open_rule_key'
      and index_row.indexdef like '%(market_company_id, kind, function_key) NULLS NOT DISTINCT%'
      and index_row.indexdef like '%WHERE%')
  then
    raise exception 'The open rule key does not include the function.';
  end if;

  if not exists (
    select 1 from private.market_signal_rules_in_force(
      private.current_autonomous_sourcing_policy()) as rules_row
    where (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(rules_row -> 'fadeMonths')) = 15
      and rules_row -> 'fadeMonths' -> 'recent_raise' = 'null'::jsonb
      and rules_row #>> '{recentRaise,months}' = '6'
      and rules_row #>> '{recentRaise,strength}' = 'medium'
      and rules_row #>> '{functionShrinking,minimumTeamHeadcount}' = '10'
      and rules_row #>> '{hiringSlowdown,strength}' = 'low'
      and rules_row #>> '{enrichment,freshDays}' = '62')
  then
    raise exception 'The market rules in force do not carry the data rule settings.';
  end if;

  if not exists (
    select 1 from app.talent_intelligence_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.market_recent_raise_months = 6
      and policy_row.market_recent_raise_strength_level = 2
      and policy_row.market_function_shrinking_months = 6
      and policy_row.market_function_shrinking_min_decline_percent = 15
      and policy_row.market_function_shrinking_high_decline_percent = 30
      and policy_row.market_function_shrinking_min_team_headcount = 10
      and policy_row.market_function_shrinking_min_gap_percent = 5
      and policy_row.market_hiring_slowdown_average_months = 6
      and policy_row.market_hiring_slowdown_min_drop_percent = 50
      and policy_row.market_hiring_slowdown_min_average_open_jobs = 10
      and policy_row.market_hiring_slowdown_strength_level = 1
      and policy_row.market_enrichment_fresh_days = 62)
  then
    raise exception 'Policy version 1 does not hold the default data rule settings.';
  end if;

  foreach door in array array[
    'private.read_market_signal_inputs(uuid,uuid,integer)',
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a market signal door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A market signal door is callable by a role other than the worker: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.talent_intelligence_policy_limits()',
    'private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)',
    'private.market_signal_enrichment_json(uuid,date)',
    'private.market_signal_input_fingerprint(uuid)',
    'private.market_signal_json(app.market_signals)',
    'private.autonomous_sourcing_market_signal_kinds(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A market signal helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  for patched in
    select expected.signature, expected.fragment
    from (values
      ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
        'insert_company_count := insert_company_count + 1'),
      ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
        'signal_row.function_key is null'),
      ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
        'openness_evaluated_at = pg_catalog.clock_timestamp()'),
      ('private.read_market_signal_inputs(uuid,uuid,integer)',
        'private.market_signal_enrichment_json(company_row.id, today)'),
      ('private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)',
        'tender_offer,recent_raise,hiring_slowdown,none,untracked')
    ) as expected (signature, fragment)
  loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(patched.signature::pg_catalog.regprocedure),
      patched.fragment) = 0
    then
      raise exception 'The patched definition of % lost its new text.', patched.signature;
    end if;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_signal_rules_in_force', 'market_signal_enrichment_json',
        'market_signal_input_fingerprint', 'market_signal_json',
        'autonomous_sourcing_market_signal_kinds', 'read_market_signal_inputs',
        'apply_market_company_signals')
      and (not proc_row.prosecdef
        or proc_row.proconfig is distinct from array['search_path=""']))
  then
    raise exception 'A market signal function is not security definer with an empty search path.';
  end if;

  if exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid in (
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
          'app.market_signals'::pg_catalog.regclass)
        and pg_catalog.char_length(constraint_row.conname) >= 63)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attnum > 0 and not attribute_row.attisdropped
        and pg_catalog.char_length(attribute_row.attname) >= 63)
  then
    raise exception 'A data signal kind identifier is too long.';
  end if;
end
$check$;

-- A deployed worker's rules parser refuses the rules in force now (it knows twelve fades and no group), so a
-- recompute step throws and retries and nothing is written, and a news task ends configuration_unavailable
-- before any call, until the worker of this release is deployed. Its schema 1 derivation would be refused
-- anyway. A deployed worker selects the read door's columns by name, so the added column does not break it.
-- A deployed web build's exact-key readers refuse a signal that carries a function and the sixteen metrics
-- rows, so the beta market screens and the Metrics page show their read failure until the web build of this
-- release is deployed. Nothing is charged meanwhile, so the ledger's floor and the web minimum stay where the
-- previous head left them and only the worker's minimum moves to this revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129184629', '20261127081500', null);

reset search_path;
reset role;

commit;
