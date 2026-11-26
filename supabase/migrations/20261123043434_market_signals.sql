begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-655. A market company is more open to hiring away its people when something has gone wrong
-- for it: a layoff, a stalled funding round, a shrinking headcount. A market signal is one dated
-- fact of that kind. Three kinds are derived from the figures the market tickets already keep (the
-- headcount points and the Exa snapshots), seven come from news research that a later ticket
-- writes, and each carries a strength. A company's openness score is the sum of the weights of
-- its live signals.
--
-- Whether a signal is live, and what the score is, are worked out in exactly one place: the
-- TypeScript domain (packages/domain/src/market-signals). SQL never evaluates a fade or a rule.
-- A signal row stores its event day and, for a data rule, the day the rule stopped holding. The
-- fade months, the thresholds and the weights are one policy value, market_signal_rules_json,
-- which this migration only validates the shape of. is_live and the company's score are a dated
-- projection that one worker door, apply_market_company_signals, rewrites together after every
-- evaluation, so the signals shown always add up to the score shown. Nothing reads either as an
-- input to a rule, and no fade day is stored: a longer fade is taken up by the next evaluation.
--
-- apply_market_company_signals locks the company's market row, then that company's signals, and
-- no other market row, run row or job row, so it takes its place after every door that takes the
-- run row, the job row or the Crustdata pacing gate first: the dormancy pass, the reserve and
-- settle doors, the daily snapshot doors and the backfill doors all take market rows last, in
-- ascending order, and none takes a signal. It refuses, without writing, a derivation made from
-- inputs that have since changed (stale), under rules that have since changed (policy_changed) or
-- on another day (expired). Nothing in this migration calls a provider.

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'ai_runs',
    'autonomous_sourcing_policy_versions',
    'market_companies',
    'market_company_headcount_points',
    'market_company_snapshots'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the market signals rely on is missing: %', table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.reject_immutable_product_row()'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market signals rely on is missing: %', function_signature;
    end if;
  end loop;
  if (select pg_catalog.count(*)
    from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
      and attribute_row.attname in (
        'openness_score', 'openness_scored_on', 'tracking_status', 'lock_version')
      and not attribute_row.attisdropped) <> 4
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'market_companies_openness_check'
        and constraint_row.conrelid = 'app.market_companies'::pg_catalog.regclass)
  then
    raise exception 'A market company column or constraint the market signals rely on is missing.';
  end if;
  if pg_catalog.to_regclass('app.market_signals') is not null
    or pg_catalog.to_regclass('app.market_signal_changes') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'market_signal_rules_json'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in (
          'openness_policy_version_id', 'openness_rule_version', 'listed_on')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_signal_json_keys_match', 'market_signal_json_integer_in',
          'market_signal_rule_ranges', 'market_signal_rules_are_valid',
          'market_signal_input_fingerprint', 'read_market_signal_inputs',
          'apply_market_company_signals'))
  then
    raise exception 'The market signal objects already exist.';
  end if;
  if exists (
    select 1 from app.market_companies as company_row
    where company_row.openness_score is not null
      or company_row.openness_scored_on is not null)
  then
    raise exception 'A market company already has an openness score.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The rules: a policy value, validated by shape only
-- ---------------------------------------------------------------------------

-- Helpers of the validator. They read their argument and nothing else, and no role may call them.
create function private.market_signal_json_keys_match(p_value jsonb, p_keys text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_value is not null
    and pg_catalog.jsonb_typeof(p_value) = 'object'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value) as key_name)
      = pg_catalog.cardinality(p_keys)
    and not exists (
      select 1 from pg_catalog.jsonb_object_keys(p_value) as key_name
      where key_name <> all (p_keys));
$function$;

create function private.market_signal_json_integer_in(
  p_value jsonb,
  p_minimum numeric,
  p_maximum numeric
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_value is not null
    and pg_catalog.jsonb_typeof(p_value) = 'number'
    and (p_value #>> '{}')::pg_catalog.numeric
      = pg_catalog.trunc((p_value #>> '{}')::pg_catalog.numeric)
    and (p_value #>> '{}')::pg_catalog.numeric between p_minimum and p_maximum;
$function$;

-- The inclusive integer range of every number in a rule group. The domain's
-- marketSignalRuleRanges holds the same table, and the catalogue test fails when they differ.
create function private.market_signal_rule_ranges()
returns table (group_name text, key_name text, minimum integer, maximum integer)
language sql
immutable
security definer
set search_path = ''
as $function$
  select ranges.group_name, ranges.key_name, ranges.minimum, ranges.maximum
  from (values
    ('acquired', 'floorBp', 0, 10000),
    ('acquired', 'peakMonth', 1, 119),
    ('headcount', 'crustToleranceDays', 0, 60),
    ('headcount', 'exaToleranceDays', 0, 30),
    ('headcount', 'freshDays', 0, 60),
    ('headcount', 'maximumPairs', 1, 12),
    ('headcount', 'maximumScaleBp', 10000, 100000),
    ('headcount', 'minimumBaseHeadcount', 1, 10000),
    ('headcount', 'minimumScaleBp', 1, 10000),
    ('headcount', 'pairToleranceDays', 0, 60),
    ('headcountShrinking', 'highDeclineBp', 1, 10000),
    ('headcountShrinking', 'longMonths', 1, 60),
    ('headcountShrinking', 'minimumDeclineBp', 1, 10000),
    ('headcountShrinking', 'shortMonths', 1, 60),
    ('stalledFunding', 'maximumMonths', 1, 60),
    ('stalledFunding', 'minimumGrowthBp', 0, 100000),
    ('stalledFunding', 'minimumMonths', 1, 60),
    ('stalledFunding', 'roundAnchorToleranceDays', 0, 60),
    ('stalledFunding', 'snapshotFreshDays', 1, 365),
    ('vestingCohort', 'mediumGrowthBp', 1, 100000),
    ('vestingCohort', 'minimumGrowthBp', 1, 100000),
    ('vestingCohort', 'surgeEndMonthsAgo', 1, 60),
    ('vestingCohort', 'surgeStartMonthsAgo', 1, 60)
  ) as ranges(group_name, key_name, minimum, maximum);
$function$;

-- Whether a rules document has the shape the TypeScript reader accepts: exactly the keys it
-- knows, every number an integer in its range, the ten kinds in the fade table with no fade on a
-- kind a rule writes, and the cross checks it applies. It evaluates nothing: no fade, threshold
-- or weight is ever read by SQL.
create function private.market_signal_rules_are_valid(p_rules jsonb)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  group_key text;
  group_value jsonb;
  range_row record;
  kind_name text;
  token jsonb;
  token_total integer;
begin
  if not private.market_signal_json_keys_match(p_rules, array[
      'schemaVersion', 'fadeMonths', 'weights', 'acquired', 'unknownGraceDays',
      'headcount', 'headcountShrinking', 'stalledFunding', 'vestingCohort'])
    or not private.market_signal_json_integer_in(p_rules -> 'schemaVersion', 1, 1)
    or not private.market_signal_json_integer_in(p_rules -> 'unknownGraceDays', 0, 365)
  then
    return false;
  end if;

  group_value := p_rules -> 'fadeMonths';
  if not private.market_signal_json_keys_match(group_value, array[
    'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
    'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change'])
  then
    return false;
  end if;
  foreach kind_name in array array[
    'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
    'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change'
  ] loop
    if kind_name in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort') then
      if pg_catalog.jsonb_typeof(group_value -> kind_name) <> 'null' then
        return false;
      end if;
    elsif not private.market_signal_json_integer_in(group_value -> kind_name, 1, 120) then
      return false;
    end if;
  end loop;

  group_value := p_rules -> 'weights';
  if not private.market_signal_json_keys_match(group_value, array['low', 'medium', 'high'])
    or not private.market_signal_json_integer_in(group_value -> 'low', 1, 1000)
    or not private.market_signal_json_integer_in(group_value -> 'medium', 1, 1000)
    or not private.market_signal_json_integer_in(group_value -> 'high', 1, 1000)
  then
    return false;
  end if;

  foreach group_key in array array[
    'acquired', 'headcount', 'headcountShrinking', 'stalledFunding', 'vestingCohort'
  ] loop
    group_value := p_rules -> group_key;
    if not private.market_signal_json_keys_match(
      group_value,
      (select pg_catalog.array_agg(ranges.key_name::text)
        from private.market_signal_rule_ranges() as ranges
        where ranges.group_name = group_key)
      || case when group_key = 'stalledFunding'
        then array['roundTokens']::text[] else array[]::text[] end)
    then
      return false;
    end if;
    for range_row in
      select ranges.key_name, ranges.minimum, ranges.maximum
      from private.market_signal_rule_ranges() as ranges
      where ranges.group_name = group_key
    loop
      if not private.market_signal_json_integer_in(
        group_value -> range_row.key_name, range_row.minimum, range_row.maximum)
      then
        return false;
      end if;
    end loop;
  end loop;

  group_value := (p_rules -> 'stalledFunding') -> 'roundTokens';
  if pg_catalog.jsonb_typeof(group_value) <> 'array' then
    return false;
  end if;
  token_total := pg_catalog.jsonb_array_length(group_value);
  if token_total not between 1 and 40 then
    return false;
  end if;
  for token in select element from pg_catalog.jsonb_array_elements(group_value) as element loop
    if pg_catalog.jsonb_typeof(token) <> 'string'
      or (token #>> '{}') !~ '^[a-z0-9][a-z0-9_]{0,79}$'
    then
      return false;
    end if;
  end loop;
  if (select pg_catalog.count(distinct element #>> '{}')
    from pg_catalog.jsonb_array_elements(group_value) as element) <> token_total
  then
    return false;
  end if;

  return (p_rules #>> '{fadeMonths,acquired}')::pg_catalog.int4
      > (p_rules #>> '{acquired,peakMonth}')::pg_catalog.int4
    and (p_rules #>> '{headcount,minimumScaleBp}')::pg_catalog.int4 <= 10000
    and (p_rules #>> '{headcount,maximumScaleBp}')::pg_catalog.int4 >= 10000
    and (p_rules #>> '{headcountShrinking,shortMonths}')::pg_catalog.int4
      < (p_rules #>> '{headcountShrinking,longMonths}')::pg_catalog.int4
    and (p_rules #>> '{headcountShrinking,highDeclineBp}')::pg_catalog.int4
      >= (p_rules #>> '{headcountShrinking,minimumDeclineBp}')::pg_catalog.int4
    and (p_rules #>> '{stalledFunding,maximumMonths}')::pg_catalog.int4
      >= (p_rules #>> '{stalledFunding,minimumMonths}')::pg_catalog.int4
    and (p_rules #>> '{vestingCohort,surgeEndMonthsAgo}')::pg_catalog.int4
      < (p_rules #>> '{vestingCohort,surgeStartMonthsAgo}')::pg_catalog.int4
    and (p_rules #>> '{vestingCohort,mediumGrowthBp}')::pg_catalog.int4
      >= (p_rules #>> '{vestingCohort,minimumGrowthBp}')::pg_catalog.int4;
end
$function$;

-- Version 1 takes the default without a new row: a version is immutable, and the row the
-- foundation migration seeded is the one every table here points at. The defaults are the Phase 5
-- placeholders the project owner accepted. The vesting window is 54 and 42 months because the
-- Crustdata headcount probe found history that reaches back about 5.3 years.
alter table app.autonomous_sourcing_policy_versions
  add column market_signal_rules_json jsonb not null default
    '{"acquired":{"floorBp":5000,"peakMonth":12},"fadeMonths":{"acquired":24,"down_round":12,"headcount_shrinking":null,"hiring_freeze":6,"layoffs":9,"leadership_exits":6,"rto_mandate":9,"stalled_funding":null,"strategy_change":6,"vesting_cohort":null},"headcount":{"crustToleranceDays":10,"exaToleranceDays":3,"freshDays":7,"maximumPairs":4,"maximumScaleBp":13333,"minimumBaseHeadcount":20,"minimumScaleBp":7500,"pairToleranceDays":7},"headcountShrinking":{"highDeclineBp":2000,"longMonths":12,"minimumDeclineBp":1000,"shortMonths":6},"schemaVersion":1,"stalledFunding":{"maximumMonths":60,"minimumGrowthBp":2000,"minimumMonths":24,"roundAnchorToleranceDays":10,"roundTokens":["pre_seed","seed","angel","series_a","series_b","series_c","series_d","series_e","series_f","series_g","series_h","series_unknown","venture_round"],"snapshotFreshDays":30},"unknownGraceDays":14,"vestingCohort":{"mediumGrowthBp":6000,"minimumGrowthBp":3000,"surgeEndMonthsAgo":42,"surgeStartMonthsAgo":54},"weights":{"high":30,"low":10,"medium":20}}'::jsonb,
  add constraint autonomous_sourcing_policy_versions_market_signal_rules_check check (
    private.market_signal_rules_are_valid(market_signal_rules_json));

comment on column app.autonomous_sourcing_policy_versions.market_signal_rules_json is
  'PRO-655. The market signal rules: the fade months of the ten kinds of signal (none for the three that hold while a rule is true), the weight of each strength, how an acquisition builds up to its peak month, the grace days an open data signal survives a rule that cannot be judged, and the thresholds of the three data rules. Only the TypeScript domain reads the numbers, and the database validates the shape. A change takes effect at the next evaluation of each company.';

-- ---------------------------------------------------------------------------
-- 2. What a company's last evaluation was made under, and whether it is listed
-- ---------------------------------------------------------------------------

-- Nothing deployed writes an openness column (the dormancy pass only reads the score), so the
-- check that the score and its day are null together widens to the two new columns without
-- refusing a row any deployed writer can produce: a company is either unscored or scored with all
-- four. listed_on has a lower bound only, because a listing can be recorded after the day the row
-- was written.
alter table app.market_companies
  add column openness_policy_version_id uuid,
  add column openness_rule_version text,
  add column listed_on date,
  drop constraint market_companies_openness_check,
  add constraint market_companies_openness_check check (
    (openness_score is null) = (openness_scored_on is null)
    and (openness_score is null) = (openness_policy_version_id is null)
    and (openness_score is null) = (openness_rule_version is null)
    and (openness_score is null or openness_score >= 0)),
  add constraint market_companies_openness_policy_fkey
    foreign key (openness_policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  add constraint market_companies_openness_rule_version_check check (
    openness_rule_version is null
    or openness_rule_version ~ '^market-signal-rules-v[0-9]+$'),
  add constraint market_companies_listed_on_check check (
    listed_on is null or listed_on >= date '1900-01-01');

comment on column app.market_companies.openness_score is
  'The company''s latest hiring openness score, null until one is scored: the sum of the weights of its live signals as of openness_scored_on, worked out in TypeScript and written by private.apply_market_company_signals with the day, the policy version and the rule version. A score above zero means some signal is live, and keeps the company tracked. Zero for a dormant company once scored.';
comment on column app.market_companies.openness_policy_version_id is
  'PRO-655. The policy version whose market signal rules the latest evaluation used. Null with openness_score.';
comment on column app.market_companies.openness_rule_version is
  'PRO-655. The version of the rules document format the latest evaluation used, such as market-signal-rules-v1. Null with openness_score.';
comment on column app.market_companies.listed_on is
  'PRO-655. The day the company was listed on an exchange, when a Member or a news source said so. A listed company has no stalled funding. Null when unknown. Written by the doors of the tickets that record a listing, which refuse a future day.';

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

create table app.market_signals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  kind text not null,
  origin text not null,
  strength text not null,
  occurred_on date not null,
  ended_on date,
  last_confirmed_on date,
  is_live boolean not null default false,
  source_url text,
  evidence_json jsonb not null default '{}'::jsonb,
  rule_version text,
  policy_version_id uuid,
  ai_run_id uuid,
  dedupe_key text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_signals_pkey primary key (id),
  constraint market_signals_company_key unique (id, market_company_id),
  constraint market_signals_dedupe_key unique (market_company_id, dedupe_key),
  constraint market_signals_company_fkey
    foreign key (market_company_id)
    references app.market_companies (id) on delete restrict,
  constraint market_signals_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint market_signals_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint market_signals_kind_check check (
    kind in (
      'layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze', 'down_round',
      'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change')),
  constraint market_signals_origin_check check (
    origin in ('data_rule', 'news_research')),
  constraint market_signals_origin_kind_check check (
    (origin = 'data_rule')
    = (kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort'))),
  constraint market_signals_strength_check check (
    strength in ('low', 'medium', 'high')),
  constraint market_signals_occurred_check check (
    occurred_on >= date '1990-01-01'
    and occurred_on <= pg_catalog.date(pg_catalog.timezone('UTC', created_at))),
  constraint market_signals_ended_check check (
    (ended_on is null or ended_on >= occurred_on)
    and (origin = 'data_rule' or ended_on is null)),
  constraint market_signals_live_check check (
    not (is_live and ended_on is not null)),
  constraint market_signals_confirmed_check check (
    (origin = 'data_rule') = (last_confirmed_on is not null)
    and (last_confirmed_on is null or last_confirmed_on >= occurred_on)),
  constraint market_signals_source_url_check check (
    (origin = 'news_research') = (source_url is not null)
    and (source_url is null
      or (source_url ~ '^https://' and pg_catalog.char_length(source_url) <= 2048))),
  constraint market_signals_evidence_check check (
    pg_catalog.jsonb_typeof(evidence_json) = 'object'
    and pg_catalog.octet_length(evidence_json::pg_catalog.text) <= 4096),
  constraint market_signals_rule_check check (
    (origin = 'data_rule') = (rule_version is not null)
    and (origin = 'data_rule') = (policy_version_id is not null)
    and (rule_version is null or rule_version ~ '^market-signal-rules-v[0-9]+$')),
  constraint market_signals_ai_run_check check (
    origin = 'news_research' or ai_run_id is null),
  constraint market_signals_dedupe_check check (
    pg_catalog.char_length(dedupe_key) between 1 and 200),
  constraint market_signals_lock_version_check check (lock_version >= 0)
);

comment on table app.market_signals is
  'PRO-655. One row per dated signal that a market company is more open to hiring away its people: a data rule over the headcount points and the Exa snapshots (stalled funding, headcount shrinking, vesting cohort) or news research (the other seven kinds). occurred_on is the event day; ended_on is set only for a data rule, on the first day the rule is false; no fade day is stored. is_live is a dated projection, as of market_companies.openness_scored_on: derived from occurred_on, ended_on and the policy''s fade months by the TypeScript domain, written only by private.apply_market_company_signals together with the change log and the score, and never an input to a rule. At most one data rule signal of a kind is open per company. No personal data: a news signal holds a source link, company figures and an AI run id.';
comment on column app.market_signals.kind is
  'One of ten kinds. stalled_funding, headcount_shrinking and vesting_cohort are data rules; layoffs, hiring_freeze, down_round, leadership_exits, acquired, rto_mandate and strategy_change come from news research.';
comment on column app.market_signals.occurred_on is
  'The day the event happened, or for a data rule the first day it held (the round day plus the minimum months for stalled funding). Never later than the day the row was created.';
comment on column app.market_signals.ended_on is
  'The first day a data rule was no longer true, or its grace period lapsed, or the company went dormant. Null while open. Always null for a news signal, which only fades.';
comment on column app.market_signals.last_confirmed_on is
  'The latest day a data rule found its signal true. A rule that cannot be judged ends the signal only after the policy''s grace days have passed since this day. Null for a news signal.';
comment on column app.market_signals.is_live is
  'Whether the signal counted in the company''s score as of market_companies.openness_scored_on. A dated projection, rewritten by every evaluation; read by the screens and the ranking, never by a rule.';
comment on column app.market_signals.source_url is
  'The https link a news signal was found at. Required for news research, null for a data rule.';
comment on column app.market_signals.evidence_json is
  'The figures a data rule found (percentages in basis points, headcounts, the scale between providers), at most 4096 bytes. Company figures only: never a person.';
comment on column app.market_signals.rule_version is
  'The rules document version a data rule signal was last confirmed under. Null for a news signal.';
comment on column app.market_signals.policy_version_id is
  'The policy version a data rule signal was last confirmed under. Null for a news signal.';
comment on column app.market_signals.ai_run_id is
  'The AI run that read the news for a news signal. Null for a data rule.';
comment on column app.market_signals.dedupe_key is
  'Names the event so it is recorded once: kind:occurred_on for a data rule (a new round gives stalled funding a new key and ends the old signal), a news source''s own key for news research.';

create unique index market_signals_one_open_rule_key
  on app.market_signals (market_company_id, kind)
  where origin = 'data_rule' and ended_on is null;
create index market_signals_live_idx
  on app.market_signals (market_company_id)
  where is_live;

create table app.market_signal_changes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_signal_id uuid not null,
  market_company_id uuid not null,
  change text not null,
  reason text not null,
  changed_on date not null,
  policy_version_id uuid not null,
  rule_version text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_signal_changes_pkey primary key (id),
  constraint market_signal_changes_signal_fkey
    foreign key (market_signal_id, market_company_id)
    references app.market_signals (id, market_company_id) on delete restrict,
  constraint market_signal_changes_company_fkey
    foreign key (market_company_id)
    references app.market_companies (id) on delete restrict,
  constraint market_signal_changes_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint market_signal_changes_change_check check (change in ('gained', 'lost')),
  constraint market_signal_changes_reason_check check (
    case change
      when 'gained' then reason in ('rule_true', 'fade_extended', 'recorded')
      else reason in ('no_longer_true', 'data_stale', 'faded', 'company_dormant')
    end),
  constraint market_signal_changes_rule_version_check check (
    rule_version ~ '^market-signal-rules-v[0-9]+$')
);

comment on table app.market_signal_changes is
  'PRO-655. The append-only daily change log: one row for every change in whether a signal is live, written in the same transaction as the change by private.apply_market_company_signals. A signal''s rows alternate and start with gained, and its latest row is gained exactly when market_signals.is_live is true. Never updated or deleted. No personal data.';
comment on column app.market_signal_changes.reason is
  'Why the signal changed: gained as rule_true (a data rule held), recorded (news first counted) or fade_extended (a longer fade brought it back); lost as no_longer_true (a data rule stopped holding), data_stale (the grace days lapsed), faded (its fade months passed) or company_dormant.';
comment on column app.market_signal_changes.changed_on is
  'The UTC day of the evaluation that found the change.';

create index market_signal_changes_day_idx
  on app.market_signal_changes (changed_on, market_company_id);
create index market_signal_changes_signal_idx
  on app.market_signal_changes (market_signal_id, created_at);

create trigger market_signal_changes_immutable
  before update or delete on app.market_signal_changes
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['market_signals', 'market_signal_changes'] loop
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
-- 5. The optimistic fence
-- ---------------------------------------------------------------------------

-- A digest of everything an evaluation reads about a company, so a derivation made from inputs that
-- have since changed is refused. It does not rely on other doors bumping a version: it counts the
-- headcount points and takes the latest point's time, the latest observed snapshot's id and
-- settlement, the signals' count and latest update, the tracking status and the listing day, and it
-- includes the row's own lock version so two applies from one read never both succeed.
create function private.market_signal_input_fingerprint(p_market_company_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.md5(pg_catalog.format('%s|%s|%s|%s|%s|%s|%s|%s|%s',
    company_row.lock_version,
    company_row.tracking_status,
    company_row.listed_on,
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
      where signal_row.market_company_id = company_row.id)))
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors
-- ---------------------------------------------------------------------------

-- Reads what an evaluation needs, and takes no lock. With a company id it reads that one company
-- (a company the refresh job just recorded an answer for), whatever its status and whether it was
-- scored today. Without one it reads the next page of companies to score today: every tracked
-- company, and every dormant company whose score is not yet zero, that has not been scored on the
-- UTC day, by ascending id after the cursor. The day is the UTC day of this transaction, the one
-- clock the evaluation is given. Closed outcomes: read (one row a company), empty (a page with
-- nothing to score), not_found, invalid_request. remaining_count is how many companies a page
-- would still select from the start, so a caller can report what it left unscored.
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
      false, 0;
    return;
  end if;
  policy_record := private.current_autonomous_sourcing_policy();

  if p_market_company_id is not null then
    perform 1 from app.market_companies as company_row
    where company_row.id = p_market_company_id;
    if not found then
      return query select 'not_found'::text, today, policy_record.id,
        policy_record.market_signal_rules_json, null::uuid, null::text, null::date,
        null::text, null::jsonb, null::jsonb, null::jsonb, false, 0;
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
        null::text, null::jsonb, null::jsonb, null::jsonb, false, remaining;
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
    more, remaining
  from app.market_companies as company_row
  where company_row.id = any (selected)
  order by company_row.id;
end
$function$;

-- Applies one company's evaluation: the signals the data rules found, the change log rows for
-- every signal whose liveness flipped, and the score, in one transaction. Nothing is evaluated
-- here. The derivation is checked for consistency and written, or refused with nothing written.
--
-- It locks the company's market row and then that company's signals, and takes no other lock. It
-- answers expired when the day is no longer the UTC day, stale when the inputs it was derived from
-- have changed (a refresh job recorded an answer, another evaluation applied, a signal was
-- recorded, the company went dormant or was listed), policy_changed when the rules or the policy
-- version are no longer the current ones, and invalid_request for a derivation that is not
-- consistent: unknown keys, a kind that is not a data rule or repeated, a dedupe key that does not
-- name the kind and day, a live id that is not this company's or that this pass ends, a score above
-- zero with nothing live or the reverse, or a dormant company with a score or a live signal.
--
-- For a data rule found true: an open signal with the same key has its strength and evidence
-- restated and its confirmation day moved; an open signal with another key ends as no_longer_true
-- and the new one is inserted, or reopened when an ended one has the key. A rule found false ends
-- its open signal as no_longer_true, one found stale ends it as data_stale, and one found unknown
-- leaves it. A dormant company ends every open data signal as company_dormant. Then is_live is set
-- from the derivation, and a change row is written for every flip: a lost signal with the reason
-- it ended (faded when nothing ended it, company_dormant for a dormant company) and a gained one
-- as rule_true for a data rule, recorded for a news signal that was never counted before and
-- fade_extended for one that was.
create function private.apply_market_company_signals(
  p_market_company_id uuid,
  p_input_fingerprint text,
  p_as_of date,
  p_policy_version_id uuid,
  p_rules_json jsonb,
  p_rule_version text,
  p_derivation jsonb
)
returns table (
  outcome text,
  gained_count integer,
  lost_count integer,
  openness_score integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  applied_time timestamptz := pg_catalog.transaction_timestamp();
  company_record app.market_companies%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  data_kinds constant text[] := array['stalled_funding', 'headcount_shrinking', 'vesting_cohort'];
  derived_score integer;
  rule_entries jsonb;
  rule_entry jsonb;
  rule_kind text;
  rule_state text;
  rule_occurred date;
  rule_dedupe text;
  seen_kinds text[] := array[]::text[];
  id_text text;
  derived_live_ids uuid[] := array[]::uuid[];
  open_row app.market_signals%rowtype;
  earlier_row app.market_signals%rowtype;
  plan jsonb := '[]'::jsonb;
  plan_entry jsonb;
  ending jsonb := '{}'::jsonb;
  target_ids uuid[] := array[]::uuid[];
  reopened_ids uuid[] := array[]::uuid[];
  inserted_ids uuid[] := array[]::uuid[];
  inserted_id uuid;
  previous_live uuid[];
  final_live uuid[];
  insert_count integer := 0;
  signal_row app.market_signals%rowtype;
  now_live boolean;
  was_live boolean;
  change_reason text;
  gained integer := 0;
  lost integer := 0;
begin
  if p_market_company_id is null
    or p_input_fingerprint is null or p_input_fingerprint !~ '^[0-9a-f]{32}$'
    or p_as_of is null
    or p_policy_version_id is null
    or p_rules_json is null
    or p_rule_version is null or p_rule_version !~ '^market-signal-rules-v[0-9]+$'
    or p_derivation is null
  then
    return query select 'invalid_request'::text, 0, 0, null::integer;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if company_record.id is null then
    return query select 'not_found'::text, 0, 0, null::integer;
    return;
  end if;
  perform 1 from app.market_signals as signal_lock
  where signal_lock.market_company_id = p_market_company_id
  order by signal_lock.id
  for update;

  if p_as_of <> today then
    return query select 'expired'::text, 0, 0, null::integer;
    return;
  end if;
  if p_input_fingerprint is distinct from
    private.market_signal_input_fingerprint(p_market_company_id)
  then
    return query select 'stale'::text, 0, 0, null::integer;
    return;
  end if;
  policy_record := private.current_autonomous_sourcing_policy();
  if p_policy_version_id <> policy_record.id
    or p_rules_json is distinct from policy_record.market_signal_rules_json
  then
    return query select 'policy_changed'::text, 0, 0, null::integer;
    return;
  end if;

  -- The derivation is read and planned first, so a refusal has written nothing.
  begin
    if not private.market_signal_json_keys_match(
        p_derivation, array['schemaVersion', 'score', 'rules', 'liveSignalIds'])
      or not private.market_signal_json_integer_in(p_derivation -> 'schemaVersion', 1, 1)
      or not private.market_signal_json_integer_in(p_derivation -> 'score', 0, 10000)
      or pg_catalog.jsonb_typeof(p_derivation -> 'rules') <> 'array'
      or pg_catalog.jsonb_typeof(p_derivation -> 'liveSignalIds') <> 'array'
    then
      return query select 'invalid_request'::text, 0, 0, null::integer;
      return;
    end if;
    derived_score := (p_derivation ->> 'score')::pg_catalog.int4;
    rule_entries := p_derivation -> 'rules';

    for id_text in
      select element #>> '{}'
      from pg_catalog.jsonb_array_elements(p_derivation -> 'liveSignalIds') as element
    loop
      if id_text is null
        or id_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then
        return query select 'invalid_request'::text, 0, 0, null::integer;
        return;
      end if;
      derived_live_ids := derived_live_ids || id_text::pg_catalog.uuid;
    end loop;
    if (select pg_catalog.count(distinct live_id) from pg_catalog.unnest(derived_live_ids)
        as live_id) <> pg_catalog.cardinality(derived_live_ids)
      or (select pg_catalog.count(*) from app.market_signals as signal_check
        where signal_check.market_company_id = p_market_company_id
          and signal_check.id = any (derived_live_ids))
        <> pg_catalog.cardinality(derived_live_ids)
    then
      return query select 'invalid_request'::text, 0, 0, null::integer;
      return;
    end if;

    if company_record.tracking_status = 'dormant' then
      if pg_catalog.jsonb_array_length(rule_entries) <> 0
        or derived_score <> 0
        or pg_catalog.cardinality(derived_live_ids) <> 0
      then
        return query select 'invalid_request'::text, 0, 0, null::integer;
        return;
      end if;
      for open_row in
        select signal_open.*
        from app.market_signals as signal_open
        where signal_open.market_company_id = p_market_company_id
          and signal_open.origin = 'data_rule' and signal_open.ended_on is null
      loop
        ending := ending || pg_catalog.jsonb_build_object(
          open_row.id::pg_catalog.text, 'company_dormant');
        plan := plan || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'endId', open_row.id, 'endReason', 'company_dormant', 'act', 'none'));
      end loop;
    else
      if pg_catalog.jsonb_array_length(rule_entries) <> 3 then
        return query select 'invalid_request'::text, 0, 0, null::integer;
        return;
      end if;
      for rule_entry in select element from pg_catalog.jsonb_array_elements(rule_entries) as element
      loop
        if not private.market_signal_json_keys_match(rule_entry, array[
            'kind', 'state', 'strength', 'occurredOn', 'dedupeKey', 'evidence', 'live'])
          or pg_catalog.jsonb_typeof(rule_entry -> 'kind') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'state') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'live') <> 'boolean'
        then
          return query select 'invalid_request'::text, 0, 0, null::integer;
          return;
        end if;
        rule_kind := rule_entry ->> 'kind';
        rule_state := rule_entry ->> 'state';
        if rule_kind <> all (data_kinds)
          or rule_kind = any (seen_kinds)
          or rule_state not in ('true', 'false', 'unknown', 'stale')
          or (rule_entry ->> 'live')::pg_catalog.bool is distinct from (rule_state = 'true')
        then
          return query select 'invalid_request'::text, 0, 0, null::integer;
          return;
        end if;
        seen_kinds := seen_kinds || rule_kind;

        select signal_open.* into open_row
        from app.market_signals as signal_open
        where signal_open.market_company_id = p_market_company_id
          and signal_open.kind = rule_kind
          and signal_open.origin = 'data_rule' and signal_open.ended_on is null;

        if rule_state <> 'true' then
          if pg_catalog.jsonb_typeof(rule_entry -> 'strength') <> 'null'
            or pg_catalog.jsonb_typeof(rule_entry -> 'occurredOn') <> 'null'
            or pg_catalog.jsonb_typeof(rule_entry -> 'dedupeKey') <> 'null'
            or pg_catalog.jsonb_typeof(rule_entry -> 'evidence') <> 'null'
          then
            return query select 'invalid_request'::text, 0, 0, null::integer;
            return;
          end if;
          if open_row.id is not null and rule_state in ('false', 'stale') then
            change_reason := case rule_state when 'false' then 'no_longer_true'
              else 'data_stale' end;
            ending := ending || pg_catalog.jsonb_build_object(
              open_row.id::pg_catalog.text, change_reason);
            plan := plan || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
              'endId', open_row.id, 'endReason', change_reason, 'act', 'none'));
          end if;
          continue;
        end if;

        if pg_catalog.jsonb_typeof(rule_entry -> 'strength') <> 'string'
          or (rule_entry ->> 'strength') not in ('low', 'medium', 'high')
          or pg_catalog.jsonb_typeof(rule_entry -> 'occurredOn') <> 'string'
          or (rule_entry ->> 'occurredOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          or pg_catalog.jsonb_typeof(rule_entry -> 'dedupeKey') <> 'string'
          or pg_catalog.jsonb_typeof(rule_entry -> 'evidence') <> 'object'
          or pg_catalog.octet_length((rule_entry -> 'evidence')::pg_catalog.text) > 4096
        then
          return query select 'invalid_request'::text, 0, 0, null::integer;
          return;
        end if;
        rule_occurred := (rule_entry ->> 'occurredOn')::pg_catalog.date;
        rule_dedupe := rule_entry ->> 'dedupeKey';
        if rule_occurred < date '1990-01-01' or rule_occurred > today
          or rule_dedupe <> rule_kind || ':' || (rule_entry ->> 'occurredOn')
        then
          return query select 'invalid_request'::text, 0, 0, null::integer;
          return;
        end if;

        select signal_same.* into earlier_row
        from app.market_signals as signal_same
        where signal_same.market_company_id = p_market_company_id
          and signal_same.dedupe_key = rule_dedupe;
        if earlier_row.id is not null
          and (earlier_row.kind <> rule_kind or earlier_row.origin <> 'data_rule')
        then
          return query select 'invalid_request'::text, 0, 0, null::integer;
          return;
        end if;

        if open_row.id is not null and open_row.dedupe_key = rule_dedupe then
          target_ids := target_ids || open_row.id;
          plan := plan || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'act', 'update', 'targetId', open_row.id, 'entry', rule_entry));
          continue;
        end if;
        if open_row.id is not null then
          ending := ending || pg_catalog.jsonb_build_object(
            open_row.id::pg_catalog.text, 'no_longer_true');
        end if;
        if earlier_row.id is not null then
          target_ids := target_ids || earlier_row.id;
          reopened_ids := reopened_ids || earlier_row.id;
        else
          insert_count := insert_count + 1;
        end if;
        plan := plan || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'endId', open_row.id,
          'endReason', case when open_row.id is null then null else 'no_longer_true' end,
          'act', case when earlier_row.id is null then 'insert' else 'reopen' end,
          'targetId', earlier_row.id,
          'entry', rule_entry));
      end loop;
    end if;
  exception
    when invalid_datetime_format or datetime_field_overflow
      or invalid_text_representation or numeric_value_out_of_range
    then
      return query select 'invalid_request'::text, 0, 0, null::integer;
      return;
  end;

  if exists (
    select 1 from pg_catalog.unnest(derived_live_ids) as live_id
    where ending ? live_id::pg_catalog.text)
  then
    return query select 'invalid_request'::text, 0, 0, null::integer;
    return;
  end if;
  final_live := array(
    select distinct live_id
    from pg_catalog.unnest(derived_live_ids || target_ids) as live_id);
  if (derived_score > 0) is distinct from
    (pg_catalog.cardinality(final_live) + insert_count > 0)
  then
    return query select 'invalid_request'::text, 0, 0, null::integer;
    return;
  end if;

  previous_live := array(
    select signal_live.id from app.market_signals as signal_live
    where signal_live.market_company_id = p_market_company_id and signal_live.is_live);

  for plan_entry in select element from pg_catalog.jsonb_array_elements(plan) as element loop
    if (plan_entry ->> 'endId') is not null then
      update app.market_signals as signal_end set
        ended_on = today,
        is_live = false,
        lock_version = signal_end.lock_version + 1,
        updated_at = applied_time
      where signal_end.id = (plan_entry ->> 'endId')::pg_catalog.uuid;
    end if;
    rule_entry := plan_entry -> 'entry';
    if plan_entry ->> 'act' in ('update', 'reopen') then
      update app.market_signals as signal_row set
        strength = rule_entry ->> 'strength',
        evidence_json = rule_entry -> 'evidence',
        last_confirmed_on = today,
        rule_version = p_rule_version,
        policy_version_id = p_policy_version_id,
        ended_on = null,
        lock_version = signal_row.lock_version + 1,
        updated_at = applied_time
      where signal_row.id = (plan_entry ->> 'targetId')::pg_catalog.uuid;
    elsif plan_entry ->> 'act' = 'insert' then
      insert into app.market_signals (
        market_company_id, kind, origin, strength, occurred_on, last_confirmed_on, is_live,
        evidence_json, rule_version, policy_version_id, dedupe_key, created_at, updated_at
      ) values (
        p_market_company_id, rule_entry ->> 'kind', 'data_rule', rule_entry ->> 'strength',
        (rule_entry ->> 'occurredOn')::pg_catalog.date, today, false,
        rule_entry -> 'evidence', p_rule_version, p_policy_version_id,
        rule_entry ->> 'dedupeKey', applied_time, applied_time
      ) returning id into inserted_id;
      inserted_ids := inserted_ids || inserted_id;
    end if;
  end loop;
  final_live := final_live || inserted_ids;

  for signal_row in
    select signal_all.*
    from app.market_signals as signal_all
    where signal_all.market_company_id = p_market_company_id
    order by signal_all.id
  loop
    was_live := signal_row.id = any (previous_live);
    now_live := signal_row.id = any (final_live);
    if signal_row.is_live is distinct from now_live then
      update app.market_signals as signal_flip set
        is_live = now_live,
        lock_version = signal_flip.lock_version + 1,
        updated_at = applied_time
      where signal_flip.id = signal_row.id;
    end if;
    if was_live = now_live then
      continue;
    end if;
    if now_live then
      change_reason := case
        when signal_row.origin = 'data_rule' then 'rule_true'
        when exists (
          select 1 from app.market_signal_changes as change_row
          where change_row.market_signal_id = signal_row.id) then 'fade_extended'
        else 'recorded'
      end;
      gained := gained + 1;
    else
      change_reason := case
        when company_record.tracking_status = 'dormant' then 'company_dormant'
        else coalesce(ending ->> signal_row.id::pg_catalog.text, 'faded')
      end;
      lost := lost + 1;
    end if;
    insert into app.market_signal_changes (
      market_signal_id, market_company_id, change, reason, changed_on, policy_version_id,
      rule_version, created_at
    ) values (
      signal_row.id, p_market_company_id,
      case when now_live then 'gained' else 'lost' end, change_reason, today,
      p_policy_version_id, p_rule_version, applied_time
    );
  end loop;

  update app.market_companies as company_row set
    openness_score = derived_score,
    openness_scored_on = today,
    openness_policy_version_id = p_policy_version_id,
    openness_rule_version = p_rule_version,
    lock_version = company_row.lock_version + 1,
    updated_at = applied_time
  where company_row.id = p_market_company_id;

  return query select 'applied'::text, gained, lost, derived_score;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_signal_json_keys_match(jsonb, text[]) is
  'PRO-655. Whether a jsonb value is an object with exactly the given keys. Helper of the rules validator, granted to no runtime.';
comment on function private.market_signal_json_integer_in(jsonb, numeric, numeric) is
  'PRO-655. Whether a jsonb value is a number with no fraction between the two bounds, inclusive. Helper of the rules validator, granted to no runtime.';
comment on function private.market_signal_rule_ranges() is
  'PRO-655. The inclusive integer range of every number in the market signal rule groups. The domain''s marketSignalRuleRanges holds the same table. Helper of the rules validator, granted to no runtime.';
comment on function private.market_signal_rules_are_valid(jsonb) is
  'PRO-655. Whether a market signal rules document has the shape the TypeScript reader accepts: exactly its keys, integers in their ranges, the ten kinds in the fade table with none on a data rule kind, and the cross checks. Validates shape only and evaluates nothing. Helper, granted to no runtime.';
comment on function private.market_signal_input_fingerprint(uuid) is
  'PRO-655. A digest of everything an evaluation reads about one market company: its lock version, tracking status and listing day, the count and latest time of its headcount points, its latest observed snapshot and its signals. The optimistic fence of private.apply_market_company_signals. Helper, granted to no runtime.';
comment on function private.read_market_signal_inputs(uuid, uuid, integer) is
  'PRO-655. Worker only. Reads, without a lock, what an evaluation needs for one market company (with an id) or for the next page of 1 to 50 companies to score today (without one: every tracked company and every dormant company whose score is not zero, not yet scored on the UTC day, by ascending id after the cursor): the UTC day, the current policy version and rules, the tracking status, the listing day, the input fingerprint, the headcount points of the last 62 months, the latest matched snapshot''s funding and the signals open, live or within 121 months. Closed outcomes: read, empty, not_found, invalid_request.';
comment on function private.apply_market_company_signals(
  uuid, text, date, uuid, jsonb, text, jsonb) is
  'PRO-655. Worker only. Writes one company''s evaluation made in TypeScript: the data rule signals, a change log row for every flip in liveness, is_live and the score with its day, policy version and rule version, in one transaction. Locks the company''s market row and then its signals and nothing else. Refuses without writing: expired (not the UTC day), stale (inputs changed since the read), policy_changed (other rules), invalid_request (an inconsistent derivation, or a dormant company with a score), not_found. Closed outcomes: applied, stale, policy_changed, expired, not_found, invalid_request.';

revoke all privileges on function
  private.market_signal_json_keys_match(jsonb, text[]),
  private.market_signal_json_integer_in(jsonb, numeric, numeric),
  private.market_signal_rule_ranges(),
  private.market_signal_rules_are_valid(jsonb),
  private.market_signal_input_fingerprint(uuid),
  private.read_market_signal_inputs(uuid, uuid, integer),
  private.apply_market_company_signals(uuid, text, date, uuid, jsonb, text, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.read_market_signal_inputs(uuid, uuid, integer),
  private.apply_market_company_signals(uuid, text, date, uuid, jsonb, text, jsonb)
to provena_worker;

do $check$
declare
  table_name text;
  door text;
  helper text;
begin
  foreach table_name in array array['market_signals', 'market_signal_changes'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = pg_catalog.to_regclass('app.' || table_name)) then
      raise exception 'A market signal table has no row level security: %', table_name;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app' and policy_row.tablename = table_name
        and policy_row.policyname = 'backup_select'
        and policy_row.roles = array['provena_backup']::name[]
    ) or exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app' and policy_row.tablename = table_name
        and policy_row.policyname <> 'backup_select'
    ) then
      raise exception 'A market signal table does not have exactly the backup read policy: %',
        table_name;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_table_privilege(runtime_role.role_name,
        'app.' || table_name, 'select,insert,update,delete')
    ) or not pg_catalog.has_table_privilege('provena_backup',
      'app.' || table_name, 'select') then
      raise exception 'A market signal table has the wrong table privileges: %', table_name;
    end if;
  end loop;

  if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.market_signal_changes'::pg_catalog.regclass
        and trigger_row.tgname = 'market_signal_changes_immutable'
        and not trigger_row.tgisinternal)
    or pg_catalog.to_regclass('app.market_signals_one_open_rule_key') is null
    or pg_catalog.to_regclass('app.market_signals_live_idx') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_policy_versions_market_signal_rules_check'
        and constraint_row.convalidated)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'market_companies_openness_check'
        and constraint_row.convalidated)
  then
    raise exception 'The market signal indexes, checks or trigger are missing.';
  end if;

  if not exists (
    select 1 from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1
      and private.market_signal_rules_are_valid(policy_row.market_signal_rules_json)
      and policy_row.market_signal_rules_json #>> '{vestingCohort,surgeStartMonthsAgo}' = '54'
      and policy_row.market_signal_rules_json #>> '{vestingCohort,surgeEndMonthsAgo}' = '42')
  then
    raise exception 'Policy version 1 does not hold the default market signal rules.';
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
    'private.market_signal_json_keys_match(jsonb,text[])',
    'private.market_signal_json_integer_in(jsonb,numeric,numeric)',
    'private.market_signal_rule_ranges()',
    'private.market_signal_rules_are_valid(jsonb)',
    'private.market_signal_input_fingerprint(uuid)'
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

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_signal_json_keys_match', 'market_signal_json_integer_in',
        'market_signal_rule_ranges', 'market_signal_rules_are_valid',
        'market_signal_input_fingerprint', 'read_market_signal_inputs',
        'apply_market_company_signals')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 7 then
    raise exception 'A market signal function is not security definer with an empty search path.';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and pg_catalog.strpos(proc_row.prosrc, 'market_signal') > 0
      and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
  ) then
    raise exception 'A private function names both the market signals and company_facts.';
  end if;
end
$check$;

-- Purely additive for every deployed build, so the ledger floor stays: two new tables, a policy
-- column with a default that no deployed reader selects by name (the doors that read the policy row
-- select the columns they use, or whole rows into a record that takes the new column), three
-- nullable columns on the market companies, and seven functions nothing deployed calls. The
-- openness check widens from two columns null together to four, and no deployed writer writes any
-- openness column (the dormancy pass only reads the score), so no row a deployed build can write is
-- refused. Only the worker that calls the two new doors needs this revision, so only the worker's
-- minimum moves when it ships.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123043434', '20261117030958', null);

reset search_path;
reset role;

commit;
