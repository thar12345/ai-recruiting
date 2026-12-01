begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-761. How long people usually stay, per tracked company and team and per company size band and team,
-- computed from the stints Provena already holds (app.person_employment_stints). No provider is called and
-- nothing is spent. The table holds aggregates only: a median in whole months, the number of stays behind it
-- and the day it was computed. It names no person, title or employer.
--
-- What counts. One observation is one completed employer span of one person at one tracked company, so a
-- person who left and came back counts once. Its representative stint is the span's last job, which must be
-- linked to a tracked company and have a team other than other; that job's company and team name the group.
-- A span counts only when it is not current, both its start and its end are known to the month, it ended on
-- or after a cut-off (a policy number of whole years before the figures month) and it lasted 1 to 1200
-- months, counted inclusively. private.tenure_baseline_span_months is that rule; the domain's
-- tenureSpanMonths is its twin and shared vectors hold the two equal. A person who is merged, or whose
-- career facts are not built, counts for nothing.
--
-- Groups. A company group is the spans of one company and team. A size band group is the spans of the
-- companies of one size band (private.talent_company_size_band of the company's latest headcount) in one
-- team; a company with no headcount is in no band group. A group with no eligible span has no row.
--
-- Where the logic lives. SQL selects, counts and detects what changed; TypeScript decides. The claim door
-- returns, for each group that is due, the histogram of months and its md5 fingerprint. The domain computes
-- the median, whether the sample reaches its minimum and which level answers a read. The write door stores
-- what the worker computed after checking it is consistent with the current policy. A group is due when it
-- has no row, its fingerprint, run settings or rule version differ from the row's, or the row has no spans
-- left (then it is deleted). A row written under a newer rule version is never due and never overwritten.
--
-- Doors, all worker only, none of which raises for a business refusal:
--   private.claim_tenure_baseline_groups   the groups that are due, with their histograms and fingerprints
--   private.write_tenure_baselines         stores or deletes the baselines the worker computed
--   private.load_tenure_baselines          the stored baselines of up to 1000 (company, team) pairs
--
-- Bias, stated plainly. The people are those Provena sourced, who were findable and in a role, so very short
-- stays are under-counted; and only completed stays count, so people who are still there are left out and the
-- median leans short. A person who left and came back is one span, so the time away counts as tenure, which
-- leans the other way. A figure is never stored or returned without the number of stays
-- behind it, and below the policy's minimum (at least 10) no figure is stored at all.
--
-- Lock order. Claim and load take no lock: MVCC reads of the stints, facts, people, market companies and
-- baselines. Write reads the current policy without a lock, then in key order takes a key share of the
-- market company a company row names and upserts or deletes the baseline row. A key share is not blocked by
-- the market doors' no key update locks, and no career facts or market door waits on a baseline row, so the
-- order has no cycle. One compute run works at a time.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.person_employment_stints') is null
    or pg_catalog.to_regclass('app.person_career_facts') is null
    or pg_catalog.to_regclass('app.people') is null
    or pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.person_career_facts_figures_month_is_valid(date)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.career_facts_json_keys_are(jsonb,text[])') is null
    or pg_catalog.to_regprocedure('private.career_facts_json_integer(jsonb,numeric,numeric)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname = 'latest_headcount' and not attribute_row.attisdropped)
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 30
  then
    raise exception 'The tenure baseline prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.tenure_baselines') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'tenure_baseline_min_company_stints', 'tenure_baseline_min_size_band_stints',
          'tenure_baseline_max_age_years', 'tenure_typical_from_percent',
          'tenure_longer_from_percent', 'tenure_much_longer_from_percent')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like '%tenure%' or proc_row.proname like 'talent_company_size_band%'))
  then
    raise exception 'A tenure baseline object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the six settings of the tenure baselines
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1
-- and every later version read these values without an update. The two minimums can never be set below 10:
-- a baseline of fewer stays is not a figure. The three comparison percentages have disjoint ranges, so a
-- person is shorter, typical, longer and much longer in that order whatever a Member sets.
alter table app.talent_intelligence_policy_versions
  add column tenure_baseline_min_company_stints smallint not null default 10,
  add column tenure_baseline_min_size_band_stints smallint not null default 30,
  add column tenure_baseline_max_age_years smallint not null default 6,
  add column tenure_typical_from_percent smallint not null default 75,
  add column tenure_longer_from_percent smallint not null default 125,
  add column tenure_much_longer_from_percent smallint not null default 200,
  add constraint talent_intelligence_policy_versions_tenure_min_company_check check (
    tenure_baseline_min_company_stints between 10 and 1000),
  add constraint talent_intelligence_policy_versions_tenure_min_band_check check (
    tenure_baseline_min_size_band_stints between 10 and 10000),
  add constraint talent_intelligence_policy_versions_tenure_max_age_check check (
    tenure_baseline_max_age_years between 1 and 30),
  add constraint talent_intelligence_policy_versions_tenure_typical_check check (
    tenure_typical_from_percent between 1 and 99),
  add constraint talent_intelligence_policy_versions_tenure_longer_check check (
    tenure_longer_from_percent between 101 and 199),
  add constraint talent_intelligence_policy_versions_tenure_much_longer_check check (
    tenure_much_longer_from_percent between 200 and 1000);

comment on column app.talent_intelligence_policy_versions.tenure_baseline_min_company_stints is
  'PRO-761. The fewest completed stays a company and team baseline needs to hold a median, in stays. Never below 10. Read at each weekly run, and again at each read, so raising it hides a stored figure at once.';
comment on column app.talent_intelligence_policy_versions.tenure_baseline_min_size_band_stints is
  'PRO-761. The fewest completed stays a size band and team baseline needs to hold a median, in stays. Never below 10. Read at each weekly run, and again at each read.';
comment on column app.talent_intelligence_policy_versions.tenure_baseline_max_age_years is
  'PRO-761. A stay that ended more than this many whole years before the month the figures are counted to is left out, because tenure habits change. Read at each weekly run.';
comment on column app.talent_intelligence_policy_versions.tenure_typical_from_percent is
  'PRO-761. A person''s months at their employer are shorter than usual below this percent of the baseline median, and typical from it. 75 is three quarters. Read at each comparison.';
comment on column app.talent_intelligence_policy_versions.tenure_longer_from_percent is
  'PRO-761. A person''s months at their employer are longer than usual from this percent of the baseline median. 125 is a quarter more. Read at each comparison.';
comment on column app.talent_intelligence_policy_versions.tenure_much_longer_from_percent is
  'PRO-761. A person''s months at their employer are much longer than usual from this percent of the baseline median. 200 is twice. Read at each comparison.';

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
    (27, 'market_enrichment_fresh_days', 'integer', 31, 365),
    (28, 'company_as_of_headcount_tolerance_months', 'integer', 1, 12),
    (29, 'company_early_joiner_headcount_under', 'integer', 2, 100000),
    (30, 'company_early_joiner_before_stage_rank', 'integer', 1, 11),
    (31, 'tenure_baseline_min_company_stints', 'integer', 10, 1000),
    (32, 'tenure_baseline_min_size_band_stints', 'integer', 10, 10000),
    (33, 'tenure_baseline_max_age_years', 'integer', 1, 30),
    (34, 'tenure_typical_from_percent', 'integer', 1, 99),
    (35, 'tenure_longer_from_percent', 'integer', 101, 199),
    (36, 'tenure_much_longer_from_percent', 'integer', 200, 1000)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages.';

-- ---------------------------------------------------------------------------
-- 2. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The size band of a headcount: the eight bands of the domain's companySizeBands. Null for no headcount and
-- for a negative one. scripts/database/talent-intelligence-tenure-baseline-catalogue.test.ts fails when
-- this differs from companySizeBandOf.
create function private.talent_company_size_band(p_headcount integer)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_headcount >= 10001 then 'over_10000'
    when p_headcount >= 5001 then '5001_to_10000'
    when p_headcount >= 1001 then '1001_to_5000'
    when p_headcount >= 501 then '501_to_1000'
    when p_headcount >= 201 then '201_to_500'
    when p_headcount >= 51 then '51_to_200'
    when p_headcount >= 11 then '11_to_50'
    when p_headcount >= 0 then 'up_to_10'
  end;
$function$;

create function private.talent_company_size_band_is_known(p_band text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_band in (
      'up_to_10', '11_to_50', '51_to_200', '201_to_500', '501_to_1000', '1001_to_5000',
      '5001_to_10000', 'over_10000'), false);
$function$;

-- The months an employer span counts as, or null when it does not count: it is current (or not known to be
-- complete), it lacks a start or an end, either is only a year, it ended before the cut-off month, or it is
-- not 1 to 1200 months. The months are inclusive, end - start + 1. The domain's tenureSpanMonths is the same
-- rule and the shared vectors in pgTAP 370 hold the two equal.
create function private.tenure_baseline_span_months(
  p_start date,
  p_start_precision text,
  p_end date,
  p_end_precision text,
  p_is_current boolean,
  p_cutoff date
)
returns integer
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_is_current is distinct from false then null
    when p_start is null or p_end is null then null
    when p_start_precision is distinct from 'month' or p_end_precision is distinct from 'month' then null
    when p_cutoff is null or p_end < p_cutoff then null
    else (
      select case when span_row.months between 1 and 1200 then span_row.months end
      from (select
        (pg_catalog.date_part('year', p_end)::integer * 12
          + pg_catalog.date_part('month', p_end)::integer)
        - (pg_catalog.date_part('year', p_start)::integer * 12
          + pg_catalog.date_part('month', p_start)::integer) + 1 as months) as span_row)
  end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Table
-- ---------------------------------------------------------------------------

create table app.tenure_baselines (
  id uuid not null default pg_catalog.gen_random_uuid(),
  level text not null,
  market_company_id uuid,
  size_band text,
  function_key text not null,
  status text not null,
  median_months smallint,
  stint_count integer not null,
  input_fingerprint text not null,
  settings_digest text not null,
  rule_version smallint not null,
  policy_version integer not null,
  computed_on date not null,
  computed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint tenure_baselines_pkey primary key (id),
  constraint tenure_baselines_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete cascade,
  constraint tenure_baselines_level_check check (level in ('company', 'size_band')),
  constraint tenure_baselines_company_level_check check (
    (level = 'company') = (market_company_id is not null)),
  constraint tenure_baselines_band_level_check check (
    (level = 'size_band') = (size_band is not null)),
  constraint tenure_baselines_band_check check (
    size_band is null or private.talent_company_size_band_is_known(size_band)),
  constraint tenure_baselines_function_check check (
    private.talent_role_function_is_known(function_key) and function_key <> 'other'),
  constraint tenure_baselines_status_check check (status in ('usable', 'insufficient')),
  constraint tenure_baselines_median_check check (
    (status = 'usable') = (median_months is not null)),
  constraint tenure_baselines_median_range_check check (median_months between 1 and 1200),
  constraint tenure_baselines_count_check check (stint_count between 1 and 10000000),
  constraint tenure_baselines_fingerprint_check check (input_fingerprint ~ '^[0-9a-f]{32}$'),
  constraint tenure_baselines_digest_check check (settings_digest ~ '^[0-9a-f]{32}$'),
  constraint tenure_baselines_rule_check check (rule_version between 1 and 32767),
  constraint tenure_baselines_policy_check check (policy_version > 0),
  constraint tenure_baselines_computed_on_check check (computed_on >= date '2026-11-01')
);

comment on table app.tenure_baselines is
  'PRO-761. How long people usually stay at one employer: for a tracked company and team, or for the companies of a size band and a team, the median of completed employer stays in whole months with the number of stays behind it. Aggregates only: no person, title or employer name. Written only by private.write_tenure_baselines, which stores what the weekly job computed; rebuildable from app.person_employment_stints. A row below the policy minimum is insufficient and holds no median. The people are those Provena sourced, who were findable and in a role, so very short stays are under-counted, and only completed stays count, so people who are still there are left out and the median leans short, while a person who left and came back is one span whose time away counts as tenure.';
comment on column app.tenure_baselines.level is
  'company when the row is one tracked company and team, size_band when it is the companies of one size band and a team.';
comment on column app.tenure_baselines.median_months is
  'The median length of the completed stays, in whole months (the floor of the mean of the two middle values for an even count). Null exactly when the row is insufficient. Never read without stint_count.';
comment on column app.tenure_baselines.stint_count is
  'How many completed employer stays the median is of. Always at least 1; a group with no eligible stay has no row.';
comment on column app.tenure_baselines.input_fingerprint is
  'The md5 of the histogram of months the row was computed from. The next claim recomputes the group only when it differs.';
comment on column app.tenure_baselines.settings_digest is
  'The md5 of the three settings a run reads, the two minimums and the age limit, as the write door read them from the current policy. The next claim recomputes the group only when it differs, so a save of an unrelated setting makes nothing due.';
comment on column app.tenure_baselines.rule_version is
  'The version of the rule that picked and counted the stays. A write never lowers it.';
comment on column app.tenure_baselines.policy_version is
  'The number of the policy version the row was computed under, for the record. The policy version table is recreated by migrations, so this is a number, not a reference. Whether a row is due for a changed policy is decided by settings_digest.';
comment on column app.tenure_baselines.computed_on is
  'The UTC day the row was written.';

create unique index tenure_baselines_company_key
  on app.tenure_baselines (market_company_id, function_key)
  where level = 'company';
create unique index tenure_baselines_size_band_key
  on app.tenure_baselines (size_band, function_key)
  where level = 'size_band';

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['tenure_baselines'] loop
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
-- 5. Worker doors
-- ---------------------------------------------------------------------------

-- Names up to p_limit groups that are due, with the histogram each is computed from. It holds no lock and no
-- lease: one compute run works at a time and the write is a compare-and-set on the rule version, so a claim
-- is only a suggestion of what is due. Takes no lock and writes nothing.
--
-- The eligible spans are those of people who are not merged and whose career facts are built, one for each
-- (person, employer span): the span's last job (highest title ordinal), which must be linked and have a team
-- other than other, counted by private.tenure_baseline_span_months with the cut-off the current policy's age
-- limit gives from p_figures_as_of. They are grouped by company and team and by size band and team.
--
-- A group is due when it has a histogram and no row (missing), when its row has a lower rule version than
-- p_rule_version (rule_changed), other run settings (policy_changed: the two minimums and the age limit, not
-- the policy version, so an unrelated save makes nothing due) or another fingerprint
-- (inputs_changed), and when a row has no histogram left (empty, to be deleted). A row with a higher rule
-- version is never due. Order: empty, then the reasons in the order above, then the key. p_excluded holds
-- the keys this run could not settle, so a run always ends.
--
-- groups_json is [{key, level, marketCompanyId, sizeBand, functionKey, reason, fingerprint, histogram}],
-- histogram being [[months, count], ...] by ascending months, and null with the fingerprint for an empty
-- group; no person, title or employer is named. settings_json holds the three settings of a run. p_limit is 1
-- to 500, p_rule_version 1 to 32767, p_figures_as_of the first day of the current UTC month or the one
-- before, and p_excluded at most 5000 keys with none null, else invalid_request. Outcomes: claimed, empty,
-- invalid_request.
create function private.claim_tenure_baseline_groups(
  p_figures_as_of date,
  p_rule_version integer,
  p_limit integer,
  p_excluded text[]
)
returns table (
  outcome text,
  policy_version integer,
  settings_json jsonb,
  cutoff_month date,
  groups_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
  cutoff date;
  chosen jsonb;
  digest text;
begin
  if p_limit is null or p_limit not between 1 and 500
    or p_rule_version is null or p_rule_version not between 1 and 32767
    or not private.person_career_facts_figures_month_is_valid(p_figures_as_of)
    or p_excluded is null
    or (pg_catalog.cardinality(p_excluded) > 0
      and pg_catalog.array_ndims(p_excluded) is distinct from 1)
    or pg_catalog.cardinality(p_excluded) > 5000
    or exists (
      select 1 from pg_catalog.unnest(p_excluded) as excluded_row (key)
      where excluded_row.key is null)
  then
    return query select 'invalid_request'::text, null::integer, null::jsonb, null::date,
      null::jsonb;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  cutoff := (p_figures_as_of
    - pg_catalog.make_interval(years => policy_record.tenure_baseline_max_age_years))::date;
  digest := pg_catalog.md5(
    policy_record.tenure_baseline_min_company_stints::text || ':'
    || policy_record.tenure_baseline_min_size_band_stints::text || ':'
    || policy_record.tenure_baseline_max_age_years::text);

  with last_jobs as (
    -- The span columns are equal on every job of a span, so the cheap necessary conditions of the span rule
    -- cut the rows before they are sorted and before the helper, which is the rule's one authority, runs.
    select distinct on (stint_row.person_id, stint_row.employer_span_ordinal)
      stint_row.market_company_id, stint_row.function_key, stint_row.link_status,
      stint_row.span_start_month, stint_row.span_start_precision, stint_row.span_end_month,
      stint_row.span_end_precision, stint_row.span_is_current
    from app.person_employment_stints as stint_row
    join app.person_career_facts as facts_row
      on facts_row.person_id = stint_row.person_id and facts_row.build_status = 'built'
    join app.people as person_row
      on person_row.id = stint_row.person_id and person_row.merged_into_person_id is null
    where not stint_row.span_is_current
      and stint_row.span_start_month is not null and stint_row.span_end_month >= cutoff
      and stint_row.span_start_precision = 'month' and stint_row.span_end_precision = 'month'
    order by stint_row.person_id, stint_row.employer_span_ordinal, stint_row.title_ordinal desc),
  spans as (
    select job_row.market_company_id, job_row.function_key,
      private.tenure_baseline_span_months(
        job_row.span_start_month, job_row.span_start_precision, job_row.span_end_month,
        job_row.span_end_precision, job_row.span_is_current, cutoff) as months
    from last_jobs as job_row
    where job_row.link_status = 'linked' and job_row.function_key <> 'other'),
  company_months as (
    select span_row.market_company_id, span_row.function_key, span_row.months,
      pg_catalog.count(*)::bigint as stays
    from spans as span_row
    where span_row.months is not null
    group by span_row.market_company_id, span_row.function_key, span_row.months),
  company_bands as (
    select company_row.id as market_company_id,
      private.talent_company_size_band(company_row.latest_headcount) as size_band
    from app.market_companies as company_row
    where company_row.id in (select month_row.market_company_id from company_months as month_row)),
  histogram_rows as (
    select 'company'::text as level, month_row.market_company_id, null::text as size_band,
      month_row.function_key, month_row.months, month_row.stays
    from company_months as month_row
    union all
    select 'size_band'::text, null::uuid, band_row.size_band, month_row.function_key,
      month_row.months, pg_catalog.sum(month_row.stays)::bigint
    from company_months as month_row
    join company_bands as band_row on band_row.market_company_id = month_row.market_company_id
    where band_row.size_band is not null
    group by band_row.size_band, month_row.function_key, month_row.months),
  computed as (
    select histogram_row.level, histogram_row.market_company_id, histogram_row.size_band,
      histogram_row.function_key,
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_array(histogram_row.months, histogram_row.stays)
        order by histogram_row.months) as histogram
    from histogram_rows as histogram_row
    group by histogram_row.level, histogram_row.market_company_id, histogram_row.size_band,
      histogram_row.function_key),
  computed_keyed as (
    select case computed_row.level
        when 'company' then 'company:' || computed_row.market_company_id::text || ':'
          || computed_row.function_key
        else 'size_band:' || computed_row.size_band || ':' || computed_row.function_key
      end as key,
      computed_row.level, computed_row.market_company_id, computed_row.size_band,
      computed_row.function_key, computed_row.histogram,
      pg_catalog.md5(computed_row.histogram::text) as fingerprint
    from computed as computed_row),
  stored_keyed as (
    select case stored_row.level
        when 'company' then 'company:' || stored_row.market_company_id::text || ':'
          || stored_row.function_key
        else 'size_band:' || stored_row.size_band || ':' || stored_row.function_key
      end as key,
      stored_row.level, stored_row.market_company_id, stored_row.size_band,
      stored_row.function_key, stored_row.input_fingerprint, stored_row.rule_version,
      stored_row.settings_digest
    from app.tenure_baselines as stored_row),
  joined as (
    select coalesce(computed_row.key, stored_row.key) as key,
      coalesce(computed_row.level, stored_row.level) as level,
      coalesce(computed_row.market_company_id, stored_row.market_company_id) as market_company_id,
      coalesce(computed_row.size_band, stored_row.size_band) as size_band,
      coalesce(computed_row.function_key, stored_row.function_key) as function_key,
      computed_row.histogram, computed_row.fingerprint,
      case
        when stored_row.key is not null and stored_row.rule_version > p_rule_version then null
        when computed_row.key is null then 'empty'
        when stored_row.key is null then 'missing'
        when stored_row.rule_version < p_rule_version then 'rule_changed'
        when stored_row.settings_digest <> digest then 'policy_changed'
        when stored_row.input_fingerprint <> computed_row.fingerprint then 'inputs_changed'
      end as reason
    from computed_keyed as computed_row
    full outer join stored_keyed as stored_row on stored_row.key = computed_row.key),
  due as (
    select joined_row.*,
      case joined_row.reason
        when 'empty' then 0 when 'missing' then 1 when 'rule_changed' then 2
        when 'policy_changed' then 3 else 4 end as band
    from joined as joined_row
    where joined_row.reason is not null
      and not (joined_row.key = any (p_excluded))),
  picked as (
    select due_row.* from due as due_row
    order by due_row.band, due_row.key collate "C"
    limit p_limit)
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'key', picked_row.key,
      'level', picked_row.level,
      'marketCompanyId', picked_row.market_company_id,
      'sizeBand', picked_row.size_band,
      'functionKey', picked_row.function_key,
      'reason', picked_row.reason,
      'fingerprint', picked_row.fingerprint,
      'histogram', picked_row.histogram)
    order by picked_row.band, picked_row.key collate "C"), '[]'::jsonb)
  into chosen
  from picked as picked_row;

  return query select
    case when pg_catalog.jsonb_array_length(chosen) = 0 then 'empty' else 'claimed' end,
    policy_record.version_number,
    pg_catalog.jsonb_build_object(
      'minCompanyStints', policy_record.tenure_baseline_min_company_stints,
      'minSizeBandStints', policy_record.tenure_baseline_min_size_band_stints,
      'maxAgeYears', policy_record.tenure_baseline_max_age_years),
    cutoff, chosen;
end
$function$;

-- Stores or deletes the baselines the worker computed from a claim. p_baselines is a JSON array of 1 to 500
-- objects with exactly the keys key, level, marketCompanyId, sizeBand, functionKey, action, status,
-- medianMonths, stintCount and fingerprint. The key must be the one its level, company or band and team
-- compose and no key may repeat. An upsert has a status, a stint count from 1 to 10 million, a fingerprint
-- of 32 hex digits, and a median from 1 to 1200 exactly when the status is usable; a delete has those four
-- values null. Anything else is invalid_request and nothing is written. A request whose policy version is
-- not the current one is policy_changed and writes nothing, so a baseline is never stored under a minimum
-- that is no longer in force. A usable status must agree with the current policy's minimum for its level,
-- else invalid_request, so a worker that read stale settings can never store a figure below the minimum.
--
-- Each element, in key order: a company row whose company no longer exists is skipped (company_missing), a
-- row stored under a higher rule version is skipped (older_rule), a delete removes the row (counted only
-- when one existed) and an upsert stores the row with the day it was written. The rule version is compared
-- in the statement itself, so a newer rule can never be overwritten, whatever runs concurrently. written
-- answers how many rows were stored and deleted and skipped_json the elements that were skipped, as
-- [{key, reason}]. Outcomes: written, policy_changed, invalid_request.
create function private.write_tenure_baselines(
  p_rule_version integer,
  p_policy_version integer,
  p_baselines jsonb
)
returns table (outcome text, written integer, deleted integer, skipped_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
  element record;
  stored_count integer := 0;
  deleted_count integer := 0;
  skipped jsonb := '[]'::jsonb;
  touched_id uuid;
  digest text;
  today date := pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
begin
  if p_rule_version is null or p_rule_version not between 1 and 32767
    or p_policy_version is null or p_policy_version < 1
    or p_baselines is null or pg_catalog.jsonb_typeof(p_baselines) <> 'array'
    or pg_catalog.jsonb_array_length(p_baselines) not between 1 and 500
    or (select pg_catalog.count(distinct element_row.value -> 'key')
      from pg_catalog.jsonb_array_elements(p_baselines) as element_row (value))
      <> pg_catalog.jsonb_array_length(p_baselines)
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_baselines) as element_row (value)
      cross join lateral (select
        case when pg_catalog.jsonb_typeof(element_row.value -> 'key') = 'string'
          then element_row.value ->> 'key' end as key,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'level') = 'string'
          then element_row.value ->> 'level' end as level,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'marketCompanyId') = 'string'
            and (element_row.value ->> 'marketCompanyId')
              ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (element_row.value ->> 'marketCompanyId')::uuid end as company_id,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'sizeBand') = 'string'
          then element_row.value ->> 'sizeBand' end as band,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'functionKey') = 'string'
          then element_row.value ->> 'functionKey' end as function_key,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'action') = 'string'
          then element_row.value ->> 'action' end as action,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'status') = 'string'
          then element_row.value ->> 'status' end as status,
        case when pg_catalog.jsonb_typeof(element_row.value -> 'fingerprint') = 'string'
          then element_row.value ->> 'fingerprint' end as fingerprint
      ) as field_row
      where not coalesce(
        private.career_facts_json_keys_are(element_row.value, array[
          'key', 'level', 'marketCompanyId', 'sizeBand', 'functionKey', 'action', 'status',
          'medianMonths', 'stintCount', 'fingerprint'])
        and field_row.level in ('company', 'size_band')
        and field_row.function_key is not null
        and field_row.function_key <> 'other'
        and private.talent_role_function_is_known(field_row.function_key)
        and field_row.action in ('upsert', 'delete')
        and field_row.key = case field_row.level
          when 'company' then 'company:' || field_row.company_id::text || ':'
            || field_row.function_key
          else 'size_band:' || field_row.band || ':' || field_row.function_key end
        and case field_row.level
          when 'company' then field_row.company_id is not null
            and element_row.value -> 'sizeBand' = 'null'::jsonb
          else private.talent_company_size_band_is_known(field_row.band)
            and element_row.value -> 'marketCompanyId' = 'null'::jsonb end
        and case field_row.action
          when 'upsert' then field_row.status in ('usable', 'insufficient')
            and private.career_facts_json_integer(element_row.value -> 'stintCount', 1, 10000000)
            and field_row.fingerprint ~ '^[0-9a-f]{32}$'
            and case field_row.status
              when 'usable' then private.career_facts_json_integer(
                element_row.value -> 'medianMonths', 1, 1200)
              else element_row.value -> 'medianMonths' = 'null'::jsonb end
          else element_row.value -> 'status' = 'null'::jsonb
            and element_row.value -> 'medianMonths' = 'null'::jsonb
            and element_row.value -> 'stintCount' = 'null'::jsonb
            and element_row.value -> 'fingerprint' = 'null'::jsonb end,
        false))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::jsonb;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  if policy_record.version_number <> p_policy_version then
    return query select 'policy_changed'::text, null::integer, null::integer, null::jsonb;
    return;
  end if;

  digest := pg_catalog.md5(
    policy_record.tenure_baseline_min_company_stints::text || ':'
    || policy_record.tenure_baseline_min_size_band_stints::text || ':'
    || policy_record.tenure_baseline_max_age_years::text);

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_baselines) as element_row (value)
    where element_row.value ->> 'action' = 'upsert'
      and (element_row.value ->> 'status' = 'usable')
        is distinct from ((element_row.value ->> 'stintCount')::numeric::integer >=
          case element_row.value ->> 'level'
            when 'company' then policy_record.tenure_baseline_min_company_stints
            else policy_record.tenure_baseline_min_size_band_stints end))
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::jsonb;
    return;
  end if;

  for element in
    select element_row.value as body
    from pg_catalog.jsonb_array_elements(p_baselines) as element_row (value)
    order by element_row.value ->> 'key' collate "C"
  loop
    if element.body ->> 'level' = 'company' then
      perform 1 from app.market_companies as company_row
      where company_row.id = (element.body ->> 'marketCompanyId')::uuid
      for key share;
      if not found then
        skipped := skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'key', element.body ->> 'key', 'reason', 'company_missing'));
        continue;
      end if;
    end if;

    touched_id := null;
    if element.body ->> 'action' = 'delete' then
      if element.body ->> 'level' = 'company' then
        delete from app.tenure_baselines as stored_row
        where stored_row.level = 'company'
          and stored_row.market_company_id = (element.body ->> 'marketCompanyId')::uuid
          and stored_row.function_key = element.body ->> 'functionKey'
          and stored_row.rule_version <= p_rule_version
        returning stored_row.id into touched_id;
      else
        delete from app.tenure_baselines as stored_row
        where stored_row.level = 'size_band'
          and stored_row.size_band = element.body ->> 'sizeBand'
          and stored_row.function_key = element.body ->> 'functionKey'
          and stored_row.rule_version <= p_rule_version
        returning stored_row.id into touched_id;
      end if;
      if touched_id is not null then
        deleted_count := deleted_count + 1;
      elsif element.body ->> 'level' = 'company' and exists (
        select 1 from app.tenure_baselines as stored_row
        where stored_row.level = 'company'
          and stored_row.market_company_id = (element.body ->> 'marketCompanyId')::uuid
          and stored_row.function_key = element.body ->> 'functionKey')
        or element.body ->> 'level' = 'size_band' and exists (
        select 1 from app.tenure_baselines as stored_row
        where stored_row.level = 'size_band'
          and stored_row.size_band = element.body ->> 'sizeBand'
          and stored_row.function_key = element.body ->> 'functionKey')
      then
        skipped := skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'key', element.body ->> 'key', 'reason', 'older_rule'));
      end if;
    elsif element.body ->> 'level' = 'company' then
      insert into app.tenure_baselines as stored_row (
        level, market_company_id, size_band, function_key, status, median_months, stint_count,
        input_fingerprint, settings_digest, rule_version, policy_version, computed_on, computed_at)
      values (
        'company', (element.body ->> 'marketCompanyId')::uuid, null, element.body ->> 'functionKey',
        element.body ->> 'status', (element.body ->> 'medianMonths')::numeric::smallint,
        (element.body ->> 'stintCount')::numeric::integer, element.body ->> 'fingerprint',
        digest, p_rule_version, p_policy_version, today, pg_catalog.transaction_timestamp())
      on conflict (market_company_id, function_key) where level = 'company' do update set
        status = excluded.status, median_months = excluded.median_months,
        stint_count = excluded.stint_count, input_fingerprint = excluded.input_fingerprint,
        settings_digest = excluded.settings_digest,
        rule_version = excluded.rule_version, policy_version = excluded.policy_version,
        computed_on = excluded.computed_on, computed_at = excluded.computed_at
      where stored_row.rule_version <= excluded.rule_version
      returning stored_row.id into touched_id;
      if touched_id is not null then
        stored_count := stored_count + 1;
      else
        skipped := skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'key', element.body ->> 'key', 'reason', 'older_rule'));
      end if;
    else
      insert into app.tenure_baselines as stored_row (
        level, market_company_id, size_band, function_key, status, median_months, stint_count,
        input_fingerprint, settings_digest, rule_version, policy_version, computed_on, computed_at)
      values (
        'size_band', null, element.body ->> 'sizeBand', element.body ->> 'functionKey',
        element.body ->> 'status', (element.body ->> 'medianMonths')::numeric::smallint,
        (element.body ->> 'stintCount')::numeric::integer, element.body ->> 'fingerprint',
        digest, p_rule_version, p_policy_version, today, pg_catalog.transaction_timestamp())
      on conflict (size_band, function_key) where level = 'size_band' do update set
        status = excluded.status, median_months = excluded.median_months,
        stint_count = excluded.stint_count, input_fingerprint = excluded.input_fingerprint,
        settings_digest = excluded.settings_digest,
        rule_version = excluded.rule_version, policy_version = excluded.policy_version,
        computed_on = excluded.computed_on, computed_at = excluded.computed_at
      where stored_row.rule_version <= excluded.rule_version
      returning stored_row.id into touched_id;
      if touched_id is not null then
        stored_count := stored_count + 1;
      else
        skipped := skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'key', element.body ->> 'key', 'reason', 'older_rule'));
      end if;
    end if;
  end loop;

  return query select 'written'::text, stored_count, deleted_count, skipped;
end
$function$;

-- The stored baselines of up to 1000 (company, team) pairs, read by position, for the one reader of them:
-- the application's loadTenureBaselines, which applies the fallback and the comparison. A vendor source of
-- tenure would replace the body of this door, not its readers. Takes no lock and writes nothing.
--
-- baselines_json holds one object for each distinct requested pair, ordered by company and team, with exactly
-- the keys marketCompanyId, functionKey, tracked (false for an id with no market company), sizeBand (the band
-- of the company's latest headcount, null when it has none), company and sizeBandBaseline. The last two are
-- {status, medianMonths, stintCount, computedOn}, or null when there is no row; a team other has none.
-- settings_json holds the six settings, which a reader applies again, so a raised minimum hides a stored
-- figure at once. Refuses the whole batch when an array is null, not one dimensional, of differing or out of
-- range length, holds a null, or names a team that is not in the closed list. Outcomes: loaded,
-- invalid_request.
create function private.load_tenure_baselines(
  p_market_company_ids uuid[],
  p_function_keys text[]
)
returns table (outcome text, policy_version integer, settings_json jsonb, baselines_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
begin
  if p_market_company_ids is null or p_function_keys is null
    or pg_catalog.array_ndims(p_market_company_ids) is distinct from 1
    or pg_catalog.array_ndims(p_function_keys) is distinct from 1
    or pg_catalog.cardinality(p_market_company_ids) not between 1 and 1000
    or pg_catalog.cardinality(p_function_keys)
      is distinct from pg_catalog.cardinality(p_market_company_ids)
    or exists (
      select 1 from pg_catalog.unnest(p_market_company_ids) as id_row (value)
      where id_row.value is null)
    or exists (
      select 1 from pg_catalog.unnest(p_function_keys) as function_row (value)
      where function_row.value is null
        or not private.talent_role_function_is_known(function_row.value))
  then
    return query select 'invalid_request'::text, null::integer, null::jsonb, null::jsonb;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();

  return query
  with pair_rows as (
    select distinct pair_row.company_id, pair_row.function_key
    from rows from (
      pg_catalog.unnest(p_market_company_ids), pg_catalog.unnest(p_function_keys))
      as pair_row (company_id, function_key)),
  banded as (
    select pair_row.company_id, pair_row.function_key, company_row.id is not null as tracked,
      private.talent_company_size_band(company_row.latest_headcount) as size_band
    from pair_rows as pair_row
    left join app.market_companies as company_row on company_row.id = pair_row.company_id)
  select 'loaded'::text, policy_record.version_number,
    pg_catalog.jsonb_build_object(
      'minCompanyStints', policy_record.tenure_baseline_min_company_stints,
      'minSizeBandStints', policy_record.tenure_baseline_min_size_band_stints,
      'maxAgeYears', policy_record.tenure_baseline_max_age_years,
      'typicalFromPercent', policy_record.tenure_typical_from_percent,
      'longerFromPercent', policy_record.tenure_longer_from_percent,
      'muchLongerFromPercent', policy_record.tenure_much_longer_from_percent),
    (select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'marketCompanyId', banded_row.company_id,
        'functionKey', banded_row.function_key,
        'tracked', banded_row.tracked,
        'sizeBand', banded_row.size_band,
        'company', (
          select pg_catalog.jsonb_build_object(
            'status', stored_row.status,
            'medianMonths', stored_row.median_months,
            'stintCount', stored_row.stint_count,
            'computedOn', pg_catalog.to_char(stored_row.computed_on, 'YYYY-MM-DD'))
          from app.tenure_baselines as stored_row
          where stored_row.level = 'company'
            and stored_row.market_company_id = banded_row.company_id
            and stored_row.function_key = banded_row.function_key),
        'sizeBandBaseline', (
          select pg_catalog.jsonb_build_object(
            'status', stored_row.status,
            'medianMonths', stored_row.median_months,
            'stintCount', stored_row.stint_count,
            'computedOn', pg_catalog.to_char(stored_row.computed_on, 'YYYY-MM-DD'))
          from app.tenure_baselines as stored_row
          where stored_row.level = 'size_band'
            and stored_row.size_band = banded_row.size_band
            and stored_row.function_key = banded_row.function_key))
      order by banded_row.company_id, banded_row.function_key)
     from banded as banded_row);
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.talent_company_size_band(integer) is
  'PRO-761. The size band of a headcount: up_to_10, 11_to_50, 51_to_200, 201_to_500, 501_to_1000, 1001_to_5000, 5001_to_10000 or over_10000. Null for a null or negative headcount. The domain''s companySizeBandOf is the same rule and a catalogue test holds them equal. Helper, granted to no runtime.';
comment on function private.talent_company_size_band_is_known(text) is
  'PRO-761. True for one of the eight size bands, false for anything else including null. The baseline table''s check reads it. Helper, granted to no runtime.';
comment on function private.tenure_baseline_span_months(date, text, date, text, boolean, date) is
  'PRO-761. The months, counted inclusively, of a completed employer span that counts toward a tenure baseline, or null when it does not: current, missing a start or end, a start or end known only to the year, ended before the cut-off month, or not 1 to 1200 months. The domain''s tenureSpanMonths is the same rule and the shared vectors in pgTAP 370 hold them equal. Helper, granted to no runtime.';
comment on function private.claim_tenure_baseline_groups(date, integer, integer, text[]) is
  'PRO-761. Worker only. Names up to p_limit (1 to 500) tenure baseline groups that are due, each with the histogram of months it is computed from and the md5 fingerprint of it: missing (no row), rule_changed, policy_changed, inputs_changed (the fingerprint differs) and empty (a row whose spans are gone, to be deleted). A row under a higher rule version is never due; p_excluded (at most 5000 keys) is skipped. Reads the eligible spans of people who are not merged and whose career facts are built, one per employer span, through private.tenure_baseline_span_months and the current policy''s age limit, grouped by company and team and by size band and team. Returns the policy version, the three run settings, the cut-off month and groups that name keys, a company or band, a team, a reason, a fingerprint and a histogram, never a person, title or employer. Takes no lock and writes nothing. Closed outcomes: claimed, empty, invalid_request.';
comment on function private.write_tenure_baselines(integer, integer, jsonb) is
  'PRO-761. Worker only. Stores or deletes up to 500 baselines the worker computed from a claim, each an object with exactly the keys key, level, marketCompanyId, sizeBand, functionKey, action, status, medianMonths, stintCount and fingerprint. Refuses the whole request (invalid_request, nothing written) for a malformed element, a repeated or mismatched key, a median without usable or a usable status that disagrees with the current minimum; answers policy_changed, writing nothing, when the policy version is not the current one. In key order it skips a company that no longer exists (company_missing) and a row under a higher rule version (older_rule, compared in the statement itself), deletes or upserts the rest, and answers how many were stored and deleted and which were skipped. Takes a key share of each company a company row names. Closed outcomes: written, policy_changed, invalid_request.';
comment on function private.load_tenure_baselines(uuid[], text[]) is
  'PRO-761. Worker only. The one read of tenure baselines: for up to 1000 (company, team) pairs read by position, the current policy version and the six tenure settings and, for each distinct pair, whether the company is tracked, its size band from its latest headcount and the stored company and size band rows as {status, medianMonths, stintCount, computedOn} or null. It decides nothing: the fallback and the comparison are the domain''s, and a vendor source would replace this door''s body, not its readers. Refuses the whole batch for a null, not one dimensional, differing or out of range arrays, a null element or a team that is not in the closed list. Takes no lock and writes nothing. Closed outcomes: loaded, invalid_request.';

revoke all privileges on function
  private.talent_company_size_band(integer),
  private.talent_company_size_band_is_known(text),
  private.tenure_baseline_span_months(date, text, date, text, boolean, date),
  private.claim_tenure_baseline_groups(date, integer, integer, text[]),
  private.write_tenure_baselines(integer, integer, jsonb),
  private.load_tenure_baselines(uuid[], text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.claim_tenure_baseline_groups(date, integer, integer, text[]),
  private.write_tenure_baselines(integer, integer, jsonb),
  private.load_tenure_baselines(uuid[], text[])
to provena_worker;

-- ---------------------------------------------------------------------------
-- 7. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door text;
begin
  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 36
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and constraint_row.contype = 'c'
        and constraint_row.conname in (
          'talent_intelligence_policy_versions_tenure_min_company_check',
          'talent_intelligence_policy_versions_tenure_min_band_check',
          'talent_intelligence_policy_versions_tenure_max_age_check',
          'talent_intelligence_policy_versions_tenure_typical_check',
          'talent_intelligence_policy_versions_tenure_longer_check',
          'talent_intelligence_policy_versions_tenure_much_longer_check')
        and constraint_row.convalidated) <> 6
  then
    raise exception 'A tenure baseline policy limit or constraint is missing.';
  end if;

  if not exists (
    select 1 from app.talent_intelligence_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.tenure_baseline_min_company_stints = 10
      and policy_row.tenure_baseline_min_size_band_stints = 30
      and policy_row.tenure_baseline_max_age_years = 6
      and policy_row.tenure_typical_from_percent = 75
      and policy_row.tenure_longer_from_percent = 125
      and policy_row.tenure_much_longer_from_percent = 200)
  then
    raise exception 'Policy version 1 does not hold the default tenure baseline settings.';
  end if;

  if not exists (
      select 1 from pg_catalog.pg_class as class_row
      where class_row.oid = 'app.tenure_baselines'::pg_catalog.regclass
        and class_row.relrowsecurity)
    or not exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app' and policy_row.tablename = 'tenure_baselines'
        and policy_row.policyname = 'backup_select')
    or exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
      where pg_catalog.has_table_privilege(
        runtime_role.role_name, 'app.tenure_baselines', 'SELECT,INSERT,UPDATE,DELETE'))
  then
    raise exception 'The tenure baseline table is not closed to every runtime.';
  end if;

  foreach door in array array[
    'private.claim_tenure_baseline_groups(date,integer,integer,text[])',
    'private.write_tenure_baselines(integer,integer,jsonb)',
    'private.load_tenure_baselines(uuid[],text[])'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a tenure baseline door.';
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A tenure baseline door is callable by a role other than the worker.';
    end if;
    if exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = door::pg_catalog.regprocedure
        and (not proc_row.prosecdef
          or proc_row.proconfig is distinct from array['search_path=""']
          or proc_row.prosrc like '%full_name%'
          or proc_row.prosrc like '%employer_name%'))
    then
      raise exception 'A tenure baseline door is not a security definer that names no person.';
    end if;
  end loop;

  if exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid in (
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
          'app.tenure_baselines'::pg_catalog.regclass)
        and pg_catalog.char_length(constraint_row.conname) >= 63)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid in (
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
          'app.tenure_baselines'::pg_catalog.regclass)
        and attribute_row.attnum > 0 and not attribute_row.attisdropped
        and pg_catalog.char_length(attribute_row.attname) >= 63)
  then
    raise exception 'A tenure baseline identifier is too long.';
  end if;
end
$check$;

-- Additive: six defaulted columns, one table and three doors the new worker build calls, so the ledger floor
-- and the web minimum stay where the previous head left them and the worker's minimum moves. The settings
-- document of the policy gains six keys, so a deployed web build whose exact-key reader does not know them
-- refuses it until the web build of this release is deployed, the window the earlier policy migrations
-- accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133901', '20261130133859', null);

reset search_path;
reset role;

commit;
