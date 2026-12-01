begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-758. What a tracked company looked like on a past day, read from what is already stored: its headcount
-- points (Crustdata's backfill and Exa's daily snapshots), its funding rounds, its team headcount by month and
-- its listing day. No provider is called, nothing is fetched for a company that was not tracked and no table is
-- created.
--
-- One worker door, private.load_market_company_as_of, answers for up to 1000 (company, day, team) pairs. It
-- decides nothing: for each requested day it returns the stored observations either side of it and the
-- TypeScript module (company-as-of in the domain package) applies the tolerance, the nearest point, the stage
-- and the early joiner and growth rules. The true nearest point to a day is always one of the two next to it,
-- so the observations a batch carries for several days of one company are exact for each of them, and SQL has
-- no window of its own.
--
-- What the door returns for each distinct requested company, by company id: the tracking status (untracked for
-- an id with no market company), the listing day, the UTC day the newest funding read that stored its answer
-- settled, every latest funding round (private.latest_market_funding_rounds), for each requested day and each
-- provider the latest headcount point on or before it and the earliest after it, and for each requested pair
-- with a team the team's month on or before the day and the one after it (every label of the team summed). A
-- company's figures only: no name, domain, investor or person.
--
-- Policy. Three typed columns: the calendar months within which a point counts as the company's headcount on a
-- day (it also bounds team months and how long after the last funding read a day is still covered), the
-- headcount an early joiner joined under, and the stage rank an early joiner joined before. A rank is the
-- position in the domain's stage list, 5 is series_c.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_company_headcount_points') is null
    or pg_catalog.to_regclass('app.market_company_enrichment_fetches') is null
    or pg_catalog.to_regclass('app.market_funding_rounds') is null
    or pg_catalog.to_regclass('app.market_company_function_headcount_points') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regprocedure('private.latest_market_funding_rounds(uuid)') is null
    or pg_catalog.to_regprocedure('private.latest_market_company_function_headcount(uuid)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 27
  then
    raise exception 'The company as of prerequisites are missing.';
  end if;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'company_as_of_headcount_tolerance_months', 'company_early_joiner_headcount_under',
          'company_early_joiner_before_stage_rank')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname = 'load_market_company_as_of')
  then
    raise exception 'A company as of object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the three settings of the as of reads
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1 and
-- every later version read these values without an update.
alter table app.talent_intelligence_policy_versions
  add column company_as_of_headcount_tolerance_months smallint not null default 3,
  add column company_early_joiner_headcount_under integer not null default 50,
  add column company_early_joiner_before_stage_rank smallint not null default 5,
  add constraint talent_intelligence_policy_versions_as_of_tolerance_check check (
    company_as_of_headcount_tolerance_months between 1 and 12),
  add constraint talent_intelligence_policy_versions_early_headcount_check check (
    company_early_joiner_headcount_under between 2 and 100000),
  add constraint talent_intelligence_policy_versions_early_stage_check check (
    company_early_joiner_before_stage_rank between 1 and 11);

comment on column app.talent_intelligence_policy_versions.company_as_of_headcount_tolerance_months is
  'PRO-758. Whole calendar months either side of a day within which a stored headcount point counts as the company''s headcount on that day, and a team month as its team''s. A funding read also covers the days up to this many months after it. Outside it the answer is unknown, never stretched. Read at each as of read.';
comment on column app.talent_intelligence_policy_versions.company_early_joiner_headcount_under is
  'PRO-758. A person joined early when the company then had fewer people than this, in people and exclusive. 50 is under fifty. Read at each as of read.';
comment on column app.talent_intelligence_policy_versions.company_early_joiner_before_stage_rank is
  'PRO-758. A person joined early when the company had not yet reached the stage of this rank, the position in the domain''s stage list from 1 (pre_seed) to 11 (public). 5 is series_c. Read at each as of read.';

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
    (30, 'company_early_joiner_before_stage_rank', 'integer', 1, 11)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings.';

-- ---------------------------------------------------------------------------
-- 2. The batch door
-- ---------------------------------------------------------------------------

-- Reads without a lock and writes nothing. A day is refused when it is before 1900 or after today (UTC), and a
-- team when it is other or not in the closed list, so one bad pair refuses the whole batch and nothing is
-- partly answered. The three arrays are read together by position.
create function private.load_market_company_as_of(
  p_market_company_ids uuid[],
  p_as_of_dates date[],
  p_function_keys text[]
)
returns table (outcome text, settings_json jsonb, companies_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  policy_record app.talent_intelligence_policy_versions%rowtype;
begin
  if p_market_company_ids is null or p_as_of_dates is null or p_function_keys is null
    or pg_catalog.array_ndims(p_market_company_ids) is distinct from 1
    or pg_catalog.array_ndims(p_as_of_dates) is distinct from 1
    or pg_catalog.array_ndims(p_function_keys) is distinct from 1
    or pg_catalog.cardinality(p_market_company_ids) not between 1 and 1000
    or pg_catalog.cardinality(p_as_of_dates)
      is distinct from pg_catalog.cardinality(p_market_company_ids)
    or pg_catalog.cardinality(p_function_keys)
      is distinct from pg_catalog.cardinality(p_market_company_ids)
    or exists (
      select 1 from pg_catalog.unnest(p_market_company_ids) as id_row (value)
      where id_row.value is null)
    or exists (
      select 1 from pg_catalog.unnest(p_as_of_dates) as day_row (value)
      where day_row.value is null or day_row.value < date '1900-01-01' or day_row.value > today)
    or exists (
      select 1 from pg_catalog.unnest(p_function_keys) as function_row (value)
      where function_row.value is not null
        and (function_row.value = 'other'
          or not private.talent_role_function_is_known(function_row.value)))
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();

  return query
  with pair_rows as (
    select distinct pair_row.company_id, pair_row.as_of, pair_row.function_key
    from rows from (
      pg_catalog.unnest(p_market_company_ids), pg_catalog.unnest(p_as_of_dates),
      pg_catalog.unnest(p_function_keys)) as pair_row (company_id, as_of, function_key)),
  company_rows as (
    select distinct pair_row.company_id from pair_rows as pair_row),
  date_rows as (
    select distinct pair_row.company_id, pair_row.as_of from pair_rows as pair_row),
  point_rows as (
    select distinct date_row.company_id, neighbour.provider, neighbour.observed_on,
      neighbour.headcount
    from date_rows as date_row
    cross join (values ('crust'), ('exa')) as provider_row (provider)
    cross join lateral (
      (select point_row.provider, point_row.observed_on, point_row.headcount
       from app.market_company_headcount_points as point_row
       where point_row.market_company_id = date_row.company_id
         and point_row.provider = provider_row.provider
         and point_row.observed_on <= date_row.as_of
       order by point_row.observed_on desc
       limit 1)
      union all
      (select point_row.provider, point_row.observed_on, point_row.headcount
       from app.market_company_headcount_points as point_row
       where point_row.market_company_id = date_row.company_id
         and point_row.provider = provider_row.provider
         and point_row.observed_on > date_row.as_of
       order by point_row.observed_on asc
       limit 1)
    ) as neighbour),
  pair_function_rows as (
    select distinct pair_row.company_id, pair_row.function_key
    from pair_rows as pair_row
    where pair_row.function_key is not null),
  month_rows as (
    select pair_function_row.company_id, picked.function_key, picked.period_month,
      picked.observed_on, picked.headcount, picked.label_count
    from pair_function_rows as pair_function_row
    cross join lateral (
      -- The series of one requested team of one company is read once, as the months of its labels summed,
      -- and each day asked of that pair looks only inside it.
      with team_months as (
        select team_row.function_key, team_row.period_month,
          pg_catalog.max(team_row.observed_on) as observed_on,
          pg_catalog.sum(team_row.headcount) as headcount,
          pg_catalog.count(*) as label_count
        from private.latest_market_company_function_headcount(pair_function_row.company_id) as team_row
        where team_row.function_key = pair_function_row.function_key
        group by team_row.function_key, team_row.period_month)
      select distinct neighbour.function_key, neighbour.period_month, neighbour.observed_on,
        neighbour.headcount, neighbour.label_count
      from pair_rows as pair_row
      cross join lateral (
        (select month_row.function_key, month_row.period_month, month_row.observed_on,
           month_row.headcount, month_row.label_count
         from team_months as month_row
         where month_row.observed_on <= pair_row.as_of
         order by month_row.observed_on desc, month_row.period_month desc
         limit 1)
        union all
        (select month_row.function_key, month_row.period_month, month_row.observed_on,
           month_row.headcount, month_row.label_count
         from team_months as month_row
         where month_row.observed_on > pair_row.as_of
         order by month_row.observed_on asc, month_row.period_month asc
         limit 1)
      ) as neighbour
      where pair_row.company_id = pair_function_row.company_id
        and pair_row.function_key = pair_function_row.function_key
    ) as picked)
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'policyVersion', policy_record.version_number,
      'headcountToleranceMonths', policy_record.company_as_of_headcount_tolerance_months,
      'earlyJoinerHeadcountUnder', policy_record.company_early_joiner_headcount_under,
      'earlyJoinerBeforeStageRank', policy_record.company_early_joiner_before_stage_rank),
    (select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'marketCompanyId', company_row.company_id,
        'trackingStatus', coalesce(market_row.tracking_status, 'untracked'),
        'listedOn', pg_catalog.to_char(market_row.listed_on, 'YYYY-MM-DD'),
        'fundingStoredOn', (
          select pg_catalog.to_char(
            pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.max(fetch_row.settled_at))),
            'YYYY-MM-DD')
          from app.market_company_enrichment_fetches as fetch_row
          where fetch_row.market_company_id = company_row.company_id
            and fetch_row.status = 'completed'
            and fetch_row.result_code is null
            and fetch_row.funding_status = 'stored'),
        'rounds', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'announcedOn', pg_catalog.to_char(round_row.announced_on, 'YYYY-MM-DD'),
              'roundType', round_row.round_type,
              'amountUsd', round_row.amount_usd)
            order by round_row.announced_on, round_row.round_type)
          from private.latest_market_funding_rounds(company_row.company_id) as round_row),
          '[]'::jsonb),
        'headcountPoints', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'provider', point_row.provider,
              'observedOn', pg_catalog.to_char(point_row.observed_on, 'YYYY-MM-DD'),
              'headcount', point_row.headcount)
            order by point_row.provider, point_row.observed_on)
          from point_rows as point_row
          where point_row.company_id = company_row.company_id),
          '[]'::jsonb),
        'functionMonths', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'functionKey', month_row.function_key,
              'periodMonth', pg_catalog.to_char(month_row.period_month, 'YYYY-MM-DD'),
              'observedOn', pg_catalog.to_char(month_row.observed_on, 'YYYY-MM-DD'),
              'headcount', month_row.headcount,
              'labelCount', month_row.label_count)
            order by month_row.function_key, month_row.period_month)
          from month_rows as month_row
          where month_row.company_id = company_row.company_id),
          '[]'::jsonb))
      order by company_row.company_id)
     from company_rows as company_row
     left join app.market_companies as market_row on market_row.id = company_row.company_id);
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.load_market_company_as_of(uuid[], date[], text[]) is
  'PRO-758. Worker only. Reads, without a lock and writing nothing, what a set of questions about companies on past days needs: for up to 1000 (company, day, team) pairs read by position, the current policy version and the three as of settings, and for each distinct company its tracking status (untracked for an id with no market company), listing day, the UTC day its newest funding read that stored its answer settled, every latest funding round, the headcount points of each provider on either side of each requested day, and for each pair with a team the team month on either side of the day, every label of the team summed with the count of labels. The rules that read those figures are in TypeScript. Refuses the whole batch when an array is null, not one dimensional, of differing or out of range length, holds a null, holds a day before 1900 or after today (UTC), or names a team that is other or not in the closed list. Closed outcomes: loaded, invalid_request.';

revoke all privileges on function
  private.load_market_company_as_of(uuid[], date[], text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_market_company_as_of(uuid[], date[], text[])
to provena_worker;

-- ---------------------------------------------------------------------------
-- 4. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door text := 'private.load_market_company_as_of(uuid[],date[],text[])';
begin
  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 30
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and constraint_row.contype = 'c'
        and constraint_row.conname in (
          'talent_intelligence_policy_versions_as_of_tolerance_check',
          'talent_intelligence_policy_versions_early_headcount_check',
          'talent_intelligence_policy_versions_early_stage_check')
        and constraint_row.convalidated) <> 3
  then
    raise exception 'A company as of policy limit or constraint is missing.';
  end if;

  if not exists (
    select 1 from app.talent_intelligence_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.company_as_of_headcount_tolerance_months = 3
      and policy_row.company_early_joiner_headcount_under = 50
      and policy_row.company_early_joiner_before_stage_rank = 5)
  then
    raise exception 'Policy version 1 does not hold the default company as of settings.';
  end if;

  if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
    raise exception 'The worker runtime cannot call the company as of door.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
  ) then
    raise exception 'The company as of door is callable by a role other than the worker.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.oid = door::pg_catalog.regprocedure
      and (not proc_row.prosecdef
        or proc_row.provolatile is distinct from 's'
        or proc_row.proconfig is distinct from array['search_path=""']
        or proc_row.prosrc like '%company_facts%'
        or proc_row.prosrc like '%company_headcount_history%'
        or proc_row.prosrc like '%company_funding_rounds%'))
  then
    raise exception 'The company as of door is not a stable security definer over the market tables.';
  end if;

  if exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and pg_catalog.char_length(constraint_row.conname) >= 63)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attnum > 0 and not attribute_row.attisdropped
        and pg_catalog.char_length(attribute_row.attname) >= 63)
  then
    raise exception 'A company as of identifier is too long.';
  end if;
end
$check$;

-- Additive: three defaulted columns and a door nothing calls yet, so the ledger floor and the web and worker
-- minimums stay where the previous head left them; the call of the door moves the worker's. The settings
-- document of the policy gains three keys, so a deployed web build whose exact-key reader does not know them
-- refuses it until the web build of this release is deployed, the window the two earlier policy migrations
-- accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133900', '20261130133859', null);

reset search_path;
reset role;

commit;
