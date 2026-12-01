begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-754. Once a calendar month, a tracked market company is enriched from Crustdata with one paid
-- /company/enrich call that asks for its funding rounds, its headcount by function and its open jobs. Each
-- call is reserved under the talent intelligence cap with the purpose company_enrichment, and a fetch row
-- written with the reservation before the call is the fence: a company has at most one fetch of a UTC month
-- that is not refused or unsent, so it is never paid for twice in a month. The one-time headcount backfill,
-- its own ledger and its limit are untouched.
--
-- Four tables. app.market_company_enrichment_fetches is the ledger, one row per attempt. The other three
-- are append-only histories keyed by the fetch that wrote them: app.market_funding_rounds (one row per
-- round, a firm lead investor list only when it is proven, no valuation),
-- app.market_company_function_headcount_points (one row per company, provider label and month, with the
-- function from the closed list) and app.market_company_open_jobs_points (company totals by month). A later
-- fetch that disagrees about a key adds a newer observation; the latest helpers and the read door return
-- the newest per key.
--
-- Policy. Four typed columns: the reserve one call holds, the price of a Crustdata credit that turns the
-- credits a call reports into money, the most enrichment may hold and spend in one UTC day, and how many
-- days a company Crustdata does not know waits before it is asked about again.
--
-- Doors, all worker only, none of which raises for a business refusal:
--   private.claim_market_company_enrichments           settles the calls a crash left behind, then names the next companies
--   private.begin_market_company_enrichment            admits a free identify or a paid call; the paid call writes its fence
--   private.record_market_company_enrichment_identity  records what the free identify found
--   private.record_market_company_enrichment           settles a paid call and stores what it answered
--   private.read_market_company_enrichment             what is stored for one company, latest observation per key
--
-- Lock order. begin: the company's advisory key, the Crustdata pacing gate, the talent intelligence day
-- row (also taken inside the reserve), the reservation, then the new fetch row. Identity: the advisory key,
-- the market company row, then the new fetch row. Record: the pacing gate (only to record a retry-after),
-- the fetch row, the day row, the reservation. Claim: each stale fetch row (skip locked, at most one
-- hundred), the day row, the reservation. No door here takes a market refresh run, a tracking request or a
-- job row, and no door outside this file takes the advisory key or a fetch row, so the order has no cycle.
-- The advisory key is the only lock a door waits on that another door of this file also holds; the
-- transaction that holds it never makes a provider call.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_company_identifiers') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_days') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_reservations') is null
    or pg_catalog.to_regclass('app.crust_token_rate_gate') is null
    or pg_catalog.to_regprocedure('private.reserve_talent_intelligence_spend(text,text,bigint)') is null
    or pg_catalog.to_regprocedure(
      'private.settle_talent_intelligence_spend(uuid,text,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.ensure_talent_intelligence_spend_day(date)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_intelligence_policy_limits()') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.admit_crust_token_rate(uuid,text,numeric,boolean)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_market_targets(uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 11
  then
    raise exception 'The company enrichment prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.market_company_enrichment_fetches') is not null
    or pg_catalog.to_regclass('app.market_funding_rounds') is not null
    or pg_catalog.to_regclass('app.market_company_function_headcount_points') is not null
    or pg_catalog.to_regclass('app.market_company_open_jobs_points') is not null
    or pg_catalog.to_regprocedure('private.claim_market_company_enrichments(integer,uuid[])') is not null
    or pg_catalog.to_regprocedure('private.market_company_enrichment_period(timestamp with time zone)')
      is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'company_enrichment_reserve_micro_usd', 'crustdata_credit_price_micro_usd',
          'company_enrichment_daily_limit_micro_usd', 'company_enrichment_not_found_retry_days')
        and not attribute_row.attisdropped)
  then
    raise exception 'A company enrichment object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the reserve, the credit price, the daily share and the retry
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1
-- and every later version read these values without an update.
alter table app.talent_intelligence_policy_versions
  add column company_enrichment_reserve_micro_usd bigint not null default 600000,
  add column crustdata_credit_price_micro_usd bigint not null default 300000,
  add column company_enrichment_daily_limit_micro_usd bigint not null default 40000000,
  add column company_enrichment_not_found_retry_days smallint not null default 90,
  add constraint talent_intelligence_policy_versions_enrichment_reserve_check check (
    company_enrichment_reserve_micro_usd between 1 and 10000000),
  add constraint talent_intelligence_policy_versions_credit_price_check check (
    crustdata_credit_price_micro_usd between 1 and 10000000),
  add constraint talent_intelligence_policy_versions_enrichment_limit_check check (
    company_enrichment_daily_limit_micro_usd between 0 and 1000000000),
  add constraint talent_intelligence_policy_versions_not_found_days_check check (
    company_enrichment_not_found_retry_days between 1 and 3650);

comment on column app.talent_intelligence_policy_versions.company_enrichment_reserve_micro_usd is
  'PRO-754. What one company enrichment call holds against the talent intelligence cap until its cost is reported, in millionths of a US dollar. 600000 is $0.60: two credits at the credit price. Read when a call is admitted and fixed on its fetch row.';
comment on column app.talent_intelligence_policy_versions.crustdata_credit_price_micro_usd is
  'PRO-754. What one Crustdata credit costs, in millionths of a US dollar, used to price the credits a call reports. 300000 is $0.30. Read when a call is admitted and fixed on its fetch row, so a later change does not reprice a call in flight.';
comment on column app.talent_intelligence_policy_versions.company_enrichment_daily_limit_micro_usd is
  'PRO-754. The most company enrichment may hold and spend in one UTC day under the talent intelligence cap, in millionths of a US dollar. 40000000 is $40, about 66 companies a day. 0 pauses enrichment. A limit above what the cap leaves is the cap. Read when a call is admitted.';
comment on column app.talent_intelligence_policy_versions.company_enrichment_not_found_retry_days is
  'PRO-754. Whole days a company Crustdata does not know waits, from the day it was found missing, before the next enrichment asks about it again. Read when companies are claimed.';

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
    (15, 'company_enrichment_not_found_retry_days', 'integer', 30, 365)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days.';

-- ---------------------------------------------------------------------------
-- 2. Helpers the table checks read
-- ---------------------------------------------------------------------------

-- The first day of the UTC month an instant falls in.
create function private.market_company_enrichment_period(p_at timestamptz)
returns date
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', p_at))::pg_catalog.date;
$function$;

-- A lead investor list is at most ten names, each trimmed and 1 to 200 characters. A list is never cut: one
-- that breaks a rule is stored as null, which means unknown.
create function private.market_lead_investors_are_valid(p_names text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.cardinality(p_names) between 0 and 10
    and coalesce(pg_catalog.array_ndims(p_names), 1) = 1
    and not exists (
      select 1 from pg_catalog.unnest(p_names) as name_row(name)
      where name_row.name is null
        or name_row.name <> pg_catalog.btrim(name_row.name)
        or pg_catalog.char_length(name_row.name) not between 1 and 200),
    false);
$function$;

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

create table app.market_company_enrichment_fetches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  period_month date not null,
  stage text not null,
  crust_company_id text,
  reservation_id uuid,
  reserved_micro_usd bigint,
  credit_price_micro_usd bigint,
  status text not null default 'dispatching',
  result_code text,
  credits_used_milli bigint,
  credits_reported boolean,
  cost_micro_usd bigint,
  funding_status text,
  function_headcount_status text,
  open_jobs_status text,
  rows_added integer,
  items_dropped integer,
  dispatched_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint market_company_enrichment_fetches_pkey primary key (id),
  constraint market_company_enrichment_fetches_company_key unique (id, market_company_id),
  constraint market_company_enrichment_fetches_reservation_key unique (reservation_id),
  constraint market_company_enrichment_fetches_company_fkey
    foreign key (market_company_id)
    references app.market_companies (id) on delete restrict,
  constraint market_company_enrichment_fetches_reservation_fkey
    foreign key (reservation_id)
    references app.talent_intelligence_spend_reservations (id) on delete restrict,
  constraint market_company_enrichment_fetches_period_check check (
    pg_catalog.date_part('day', period_month) = 1
    and period_month >= date '2026-01-01'),
  constraint market_company_enrichment_fetches_crust_check check (
    crust_company_id is null or crust_company_id ~ '^[1-9][0-9]{0,18}$'),
  constraint market_company_enrichment_fetches_money_check check (
    (reserved_micro_usd is null or reserved_micro_usd between 1 and 1000000000)
    and (credit_price_micro_usd is null or credit_price_micro_usd between 1 and 10000000)),
  constraint market_company_enrichment_fetches_stage_check check (
    stage in ('identify', 'enrich')
    and case stage
      when 'identify' then
        status in ('not_found', 'unresolved')
        and crust_company_id is null and reservation_id is null
        and reserved_micro_usd is null and credit_price_micro_usd is null
        and credits_used_milli is null and credits_reported is null
        and cost_micro_usd is null and settled_at is not null
      else
        status <> 'unresolved'
        and crust_company_id is not null and reservation_id is not null
        and reserved_micro_usd is not null and credit_price_micro_usd is not null
    end),
  constraint market_company_enrichment_fetches_status_check check (
    status in ('dispatching', 'completed', 'not_found', 'unresolved', 'refused', 'failed',
      'ambiguous', 'interrupted', 'not_sent')),
  constraint market_company_enrichment_fetches_result_check check (
    result_code is null or result_code in (
      'no_confident_match', 'name_refused', 'ambiguous_match', 'crust_company_duplicate',
      'identity_conflict', 'payload_refused', 'fetch_interrupted',
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
      'provider_endpoint_unavailable')),
  constraint market_company_enrichment_fetches_result_status_check check (
    case status
      when 'dispatching' then result_code is null
      when 'completed' then result_code is null or result_code = 'payload_refused'
      when 'not_found' then
        case stage
          when 'identify' then result_code is not null
            and result_code in ('no_confident_match', 'name_refused')
          else result_code is null
        end
      when 'unresolved' then result_code is not null
        and result_code in ('ambiguous_match', 'crust_company_duplicate', 'identity_conflict')
      when 'interrupted' then result_code is not null and result_code = 'fetch_interrupted'
      when 'refused' then result_code is not null and result_code like 'provider\_%'
      when 'failed' then result_code is not null and result_code like 'provider\_%'
      when 'ambiguous' then result_code is not null and result_code like 'provider\_%'
      when 'not_sent' then result_code is null or result_code like 'provider\_%'
      else false
    end),
  constraint market_company_enrichment_fetches_credits_check check (
    credits_used_milli is null or credits_used_milli between 0 and 1000000),
  constraint market_company_enrichment_fetches_credits_pair_check check (
    stage = 'identify'
    or ((credits_reported is true) = (credits_used_milli is not null)
      and (status in ('dispatching', 'refused', 'not_sent')) = (credits_reported is null))),
  constraint market_company_enrichment_fetches_cost_check check (
    case stage
      when 'identify' then cost_micro_usd is null
      else (status = 'dispatching') = (cost_micro_usd is null)
        and (cost_micro_usd is null or cost_micro_usd between 0 and 1000000000)
        and (status not in ('refused', 'not_sent') or cost_micro_usd = 0)
    end),
  constraint market_company_enrichment_fetches_funding_status_check check (
    funding_status is null or funding_status in ('stored', 'absent', 'unrecognized')),
  constraint market_company_enrichment_fetches_function_status_check check (
    function_headcount_status is null
    or function_headcount_status in ('stored', 'absent', 'unrecognized')),
  constraint market_company_enrichment_fetches_jobs_status_check check (
    open_jobs_status is null or open_jobs_status in ('stored', 'absent', 'unrecognized')),
  constraint market_company_enrichment_fetches_series_check check (
    case when status = 'completed' then
      funding_status is not null and function_headcount_status is not null
      and open_jobs_status is not null and rows_added is not null and items_dropped is not null
      and rows_added >= 0 and items_dropped >= 0
    else
      funding_status is null and function_headcount_status is null
      and open_jobs_status is null and rows_added is null and items_dropped is null
    end),
  constraint market_company_enrichment_fetches_settled_check check (
    (status = 'dispatching') = (settled_at is null))
);

comment on table app.market_company_enrichment_fetches is
  'PRO-754. One row per attempt to enrich one market company from Crustdata: the free identify of a company that has no Crustdata id (stage identify, written once it ended) and the paid /company/enrich call (stage enrich, written as dispatching with its reservation under the talent intelligence cap before the call and settled after it). The provider has no idempotency key, so the row is the fence: a company has at most one fetch of a UTC month that is not refused or not_sent, so it is never paid for twice in a month. A dispatching row left by a crash becomes interrupted at the next claim, is charged the reserve and is not sent again that month. Separate from app.market_headcount_backfill_fetches, whose fence is for ever. Written only by the company enrichment doors. Holds a Crustdata id and a cost, no personal data.';
comment on column app.market_company_enrichment_fetches.period_month is
  'The first day of the UTC month the fetch was made for. A company has at most one fetch of a month whose status is not refused or not_sent.';
comment on column app.market_company_enrichment_fetches.stage is
  'identify for the free lookup of a company with no Crustdata id (it ends not_found or unresolved and carries no money), enrich for the paid call.';
comment on column app.market_company_enrichment_fetches.reservation_id is
  'The talent intelligence reservation held for the paid call, written in the same transaction as the row.';
comment on column app.market_company_enrichment_fetches.reserved_micro_usd is
  'What the call held when it was admitted: the policy''s enrichment reserve, fixed here.';
comment on column app.market_company_enrichment_fetches.credit_price_micro_usd is
  'The policy''s Crustdata credit price when the call was admitted, fixed here so the cost is priced as the call was planned.';
comment on column app.market_company_enrichment_fetches.status is
  'dispatching until settled. completed: the answer was read (its rows are stored, or none when the payload was refused). not_found: Crustdata does not know the company (an identify that found no confident match, or an enrich answer with no match), retried after the policy''s retry days. unresolved: the identity is uncertain (ambiguous candidates, an id another company holds, or ids that disagree), retried next month. refused: rejected before any charge, so the company can be fetched again this month. failed: an error that reported a charge. ambiguous: the call may have been charged and the answer is unknown. interrupted: a crash left it dispatching, charged the reserve. not_sent: it never reached the provider.';
comment on column app.market_company_enrichment_fetches.result_code is
  'A closed code, never provider text: the identity reason, payload_refused (a paid answer the database refused to store, its spend settled), fetch_interrupted, or a provider error code.';
comment on column app.market_company_enrichment_fetches.credits_used_milli is
  'What the provider reported, in thousandths of a credit. Null when it reported none, and for a call that is dispatching, refused or not sent.';
comment on column app.market_company_enrichment_fetches.credits_reported is
  'True when the provider reported the credits, false when the cost is the reserve because it did not or the answer was lost. Null while dispatching, refused or not sent.';
comment on column app.market_company_enrichment_fetches.cost_micro_usd is
  'What the call cost in millionths of a US dollar: the reported credits at the fixed credit price rounded up (at most $1000), or the reserve when none were reported. 0 for a refused or unsent call. Null while dispatching.';
comment on column app.market_company_enrichment_fetches.funding_status is
  'What was made of the funding series of a completed answer: stored (also when it held no rounds), absent (Crustdata sent none) or unrecognized (a shape the repository has not seen, so nothing was stored).';
comment on column app.market_company_enrichment_fetches.rows_added is
  'How many observation rows the answer added, across the three histories. A value equal to the newest stored observation of its key adds no row.';
comment on column app.market_company_enrichment_fetches.items_dropped is
  'How many items of the answer were left out because they broke a bound, such as a day with no calendar date or a month beyond the last 120.';

create unique index market_company_enrichment_fetches_one_month_key
  on app.market_company_enrichment_fetches (market_company_id, period_month)
  where status not in ('refused', 'not_sent');
create index market_company_enrichment_fetches_company_idx
  on app.market_company_enrichment_fetches (market_company_id, settled_at);
create index market_company_enrichment_fetches_dispatching_idx
  on app.market_company_enrichment_fetches (dispatched_at)
  where status = 'dispatching';

create table app.market_funding_rounds (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  fetch_id uuid not null,
  provider text not null,
  round_key text not null,
  announced_on date not null,
  round_type text not null,
  amount_usd bigint,
  lead_investors text[],
  observed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_funding_rounds_pkey primary key (id),
  constraint market_funding_rounds_key
    unique (market_company_id, provider, round_key, fetch_id),
  constraint market_funding_rounds_fetch_fkey
    foreign key (fetch_id, market_company_id)
    references app.market_company_enrichment_fetches (id, market_company_id)
    on delete restrict,
  constraint market_funding_rounds_provider_check check (provider = 'crust'),
  constraint market_funding_rounds_type_check check (round_type ~ '^[a-z0-9_]{1,80}$'),
  constraint market_funding_rounds_announced_check check (
    announced_on >= date '1900-01-01'
    and announced_on <= pg_catalog.date(pg_catalog.timezone('UTC', observed_at)) + 1),
  constraint market_funding_rounds_key_check check (
    round_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}:[a-z0-9_]{1,80}$'
    and round_key = pg_catalog.to_char(announced_on, 'YYYY-MM-DD') || ':' || round_type),
  constraint market_funding_rounds_amount_check check (
    amount_usd is null or amount_usd between 0 and 10000000000000),
  constraint market_funding_rounds_investors_check check (
    lead_investors is null or private.market_lead_investors_are_valid(lead_investors))
);

comment on table app.market_funding_rounds is
  'PRO-754. One observation of one funding round of a market company, immutable: the round (its day and round type are its key), the amount, and the lead investors when they are proven to be firms. A later fetch that disagrees about a round adds a newer row, and the newest per round_key is the one read (private.latest_market_funding_rounds). Never a person, and no valuation: Crustdata''s valuation is not stored until a recorded answer shows it. Separate from app.company_funding_rounds, the sourcing checklist''s own rounds. Holds amounts and firm names, no personal data.';
comment on column app.market_funding_rounds.round_key is
  'announced_on and round_type joined by a colon, the key of the round across fetches.';
comment on column app.market_funding_rounds.amount_usd is
  'The announced amount in whole US dollars, 0 to 10^13. Null when Crustdata gave none or one outside that range.';
comment on column app.market_funding_rounds.lead_investors is
  'The firms that led the round, at most ten. Null means unknown: it is stored whenever the answer did not prove that every name is a firm, never a partial list. An empty list means the answer named no lead.';

create index market_funding_rounds_company_idx
  on app.market_funding_rounds (market_company_id, round_key, observed_at);

create trigger market_funding_rounds_immutable
  before update or delete on app.market_funding_rounds
  for each row execute function private.reject_immutable_product_row();

create table app.market_company_function_headcount_points (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  fetch_id uuid not null,
  provider text not null,
  function_key text not null,
  provider_label text not null,
  period_month date not null,
  observed_on date not null,
  headcount integer not null,
  observed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_company_function_headcount_points_pkey primary key (id),
  constraint market_company_function_headcount_points_key
    unique (market_company_id, provider, provider_label, period_month, fetch_id),
  constraint market_company_function_headcount_points_fetch_fkey
    foreign key (fetch_id, market_company_id)
    references app.market_company_enrichment_fetches (id, market_company_id)
    on delete restrict,
  constraint market_company_function_headcount_points_provider_check check (provider = 'crust'),
  constraint market_company_function_headcount_points_function_check check (
    private.talent_role_function_is_known(function_key)),
  constraint market_company_function_headcount_points_label_check check (
    provider_label = pg_catalog.btrim(provider_label)
    and pg_catalog.char_length(provider_label) between 1 and 100),
  constraint market_company_function_headcount_points_month_check check (
    pg_catalog.date_part('day', period_month) = 1
    and period_month >= date '2000-01-01'
    and period_month <= pg_catalog.date(pg_catalog.timezone('UTC', observed_at))),
  constraint market_company_function_headcount_points_observed_check check (
    observed_on >= period_month
    and observed_on <= period_month + 30
    and pg_catalog.date_part('month', observed_on) = pg_catalog.date_part('month', period_month)),
  constraint market_company_function_headcount_points_headcount_check check (
    headcount between 0 and 10000000)
);

comment on table app.market_company_function_headcount_points is
  'PRO-754. One observation of the headcount of one team of a market company in one month, immutable: the provider''s own label for the team, the function it maps to in the closed role function list (other, with the label kept, for a label no function matches), the last day of the month Crustdata reported and the count. The newest observation per label and month is the one read (private.latest_market_company_function_headcount). Counts only, no person.';
comment on column app.market_company_function_headcount_points.provider_label is
  'The team name as Crustdata wrote it, trimmed, 1 to 100 characters.';
comment on column app.market_company_function_headcount_points.function_key is
  'The function the label maps to, from the closed role function list. other for a label that matches none.';

create index market_company_function_headcount_points_company_idx
  on app.market_company_function_headcount_points (market_company_id, function_key, period_month);

create trigger market_company_function_headcount_points_immutable
  before update or delete on app.market_company_function_headcount_points
  for each row execute function private.reject_immutable_product_row();

create table app.market_company_open_jobs_points (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  fetch_id uuid not null,
  provider text not null,
  period_month date not null,
  observed_on date not null,
  open_jobs integer not null,
  observed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_company_open_jobs_points_pkey primary key (id),
  constraint market_company_open_jobs_points_key
    unique (market_company_id, provider, period_month, fetch_id),
  constraint market_company_open_jobs_points_fetch_fkey
    foreign key (fetch_id, market_company_id)
    references app.market_company_enrichment_fetches (id, market_company_id)
    on delete restrict,
  constraint market_company_open_jobs_points_provider_check check (provider = 'crust'),
  constraint market_company_open_jobs_points_month_check check (
    pg_catalog.date_part('day', period_month) = 1
    and period_month >= date '2000-01-01'
    and period_month <= pg_catalog.date(pg_catalog.timezone('UTC', observed_at))),
  constraint market_company_open_jobs_points_observed_check check (
    observed_on >= period_month
    and observed_on <= period_month + 30
    and pg_catalog.date_part('month', observed_on) = pg_catalog.date_part('month', period_month)),
  constraint market_company_open_jobs_points_jobs_check check (
    open_jobs between 0 and 10000000)
);

comment on table app.market_company_open_jobs_points is
  'PRO-754. One observation of how many jobs a market company had open in one month, immutable: the last day of the month Crustdata reported and the company total. Company totals only: no per-function shape of open jobs has been seen, so none is stored. The newest observation per month is the one read (private.latest_market_company_open_jobs). A count and a day, no personal data.';

create index market_company_open_jobs_points_company_idx
  on app.market_company_open_jobs_points (market_company_id, period_month);

create trigger market_company_open_jobs_points_immutable
  before update or delete on app.market_company_open_jobs_points
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'market_company_enrichment_fetches',
    'market_funding_rounds',
    'market_company_function_headcount_points',
    'market_company_open_jobs_points'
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
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- A company's Crustdata id: held once (known), not held (identify), or held two ways that disagree or in a
-- form that is not a Crustdata id (conflict). The id is read from the company row and from its crust_id
-- identifiers, so an id the company holds in either place counts.
create function private.market_company_enrichment_crust_id(p_market_company_id uuid)
returns table (state text, crust_company_id text)
language sql
stable
security definer
set search_path = ''
as $function$
  with held as (
    select company_row.crust_company_id as value
    from app.market_companies as company_row
    where company_row.id = p_market_company_id
      and company_row.crust_company_id is not null
    union
    select identifier_row.value
    from app.market_company_identifiers as identifier_row
    where identifier_row.market_company_id = p_market_company_id
      and identifier_row.kind = 'crust_id'
  )
  select
    case
      when pg_catalog.count(*) = 0 then 'identify'
      when pg_catalog.count(*) = 1 and pg_catalog.min(held.value) ~ '^[1-9][0-9]{0,18}$'
        then 'known'
      else 'conflict'
    end,
    case
      when pg_catalog.count(*) = 1 and pg_catalog.min(held.value) ~ '^[1-9][0-9]{0,18}$'
        then pg_catalog.min(held.value)
    end
  from held;
$function$;

-- Whether a company is not worked at an instant: not tracked (dormant, or no such company), a fetch of the
-- instant's UTC month that is not refused or not_sent, or a not_found that settled less than the given
-- number of days ago. The claim and the doors use the one rule.
create function private.market_company_enrichment_is_blocked(
  p_market_company_id uuid,
  p_at timestamptz,
  p_not_found_retry_days integer
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    not exists (
      select 1 from app.market_companies as company_row
      where company_row.id = p_market_company_id
        and company_row.tracking_status = 'tracked')
    or exists (
      select 1 from app.market_company_enrichment_fetches as fetch_row
      where fetch_row.market_company_id = p_market_company_id
        and ((fetch_row.status not in ('refused', 'not_sent')
            and fetch_row.period_month = private.market_company_enrichment_period(p_at))
          or (fetch_row.status = 'not_found'
            and fetch_row.settled_at
              > p_at - pg_catalog.make_interval(days => p_not_found_retry_days)))),
    true);
$function$;

-- The newest observation of each key of a company, for the readers of this data. Observations are never
-- changed, so the newest is the one with the latest observed_at (a fetch recorded later), and the fetch id
-- only settles an exact tie.
create function private.latest_market_funding_rounds(p_market_company_id uuid)
returns table (
  round_key text,
  announced_on date,
  round_type text,
  amount_usd bigint,
  lead_investors text[],
  observed_at timestamptz,
  fetch_id uuid
)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (round_row.round_key)
    round_row.round_key, round_row.announced_on, round_row.round_type, round_row.amount_usd,
    round_row.lead_investors, round_row.observed_at, round_row.fetch_id
  from app.market_funding_rounds as round_row
  where round_row.market_company_id = p_market_company_id
    and round_row.provider = 'crust'
  order by round_row.round_key, round_row.observed_at desc, round_row.fetch_id desc;
$function$;

create function private.latest_market_company_function_headcount(p_market_company_id uuid)
returns table (
  function_key text,
  provider_label text,
  period_month date,
  observed_on date,
  headcount integer,
  observed_at timestamptz,
  fetch_id uuid
)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (point_row.provider_label, point_row.period_month)
    point_row.function_key, point_row.provider_label, point_row.period_month,
    point_row.observed_on, point_row.headcount, point_row.observed_at, point_row.fetch_id
  from app.market_company_function_headcount_points as point_row
  where point_row.market_company_id = p_market_company_id
    and point_row.provider = 'crust'
  order by point_row.provider_label, point_row.period_month, point_row.observed_at desc,
    point_row.fetch_id desc;
$function$;

create function private.latest_market_company_open_jobs(p_market_company_id uuid)
returns table (
  period_month date,
  observed_on date,
  open_jobs integer,
  observed_at timestamptz,
  fetch_id uuid
)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (point_row.period_month)
    point_row.period_month, point_row.observed_on, point_row.open_jobs, point_row.observed_at,
    point_row.fetch_id
  from app.market_company_open_jobs_points as point_row
  where point_row.market_company_id = p_market_company_id
    and point_row.provider = 'crust'
  order by point_row.period_month, point_row.observed_at desc, point_row.fetch_id desc;
$function$;

-- The exact keys of a JSON object.
create function private.market_company_enrichment_keys_are(p_value jsonb, p_keys text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when pg_catalog.jsonb_typeof(p_value) = 'object' then
      (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value))
        = pg_catalog.cardinality(p_keys)
      and p_value ?& p_keys
    else false
  end;
$function$;

-- Whether a JSON value is a whole number from 0 up to a maximum.
create function private.market_company_enrichment_count_is_valid(p_value jsonb, p_maximum numeric)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  number_value numeric;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'number' then
    return false;
  end if;
  number_value := (p_value #>> '{}')::numeric;
  return number_value = pg_catalog.trunc(number_value) and number_value between 0 and p_maximum;
exception
  when data_exception then
    return false;
end
$function$;

-- The calendar day a JSON string writes as YYYY-MM-DD. Null when it is not one.
create function private.market_company_enrichment_day_of(p_value jsonb)
returns date
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  day_value date;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'string'
    or (p_value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    return null;
  end if;
  day_value := (p_value #>> '{}')::date;
  if pg_catalog.to_char(day_value, 'YYYY-MM-DD') <> (p_value #>> '{}') then
    return null;
  end if;
  return day_value;
exception
  when data_exception then
    return null;
end
$function$;

create function private.market_company_enrichment_round_is_valid(p_round jsonb, p_today date)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  announced date;
begin
  if not private.market_company_enrichment_keys_are(
      p_round, array['amountUsd', 'announcedOn', 'leadInvestors', 'roundKey', 'roundType'])
    or pg_catalog.jsonb_typeof(p_round -> 'roundKey') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_round -> 'roundType') is distinct from 'string'
  then
    return false;
  end if;
  announced := private.market_company_enrichment_day_of(p_round -> 'announcedOn');
  if announced is null or announced < date '1900-01-01' or announced > p_today + 1
    or (p_round ->> 'roundType') !~ '^[a-z0-9_]{1,80}$'
    or (p_round ->> 'roundKey')
      <> pg_catalog.to_char(announced, 'YYYY-MM-DD') || ':' || (p_round ->> 'roundType')
  then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_round -> 'amountUsd') <> 'null'
    and not private.market_company_enrichment_count_is_valid(
      p_round -> 'amountUsd', 10000000000000)
  then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_round -> 'leadInvestors') = 'array' then
    if pg_catalog.jsonb_array_length(p_round -> 'leadInvestors') > 10
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_round -> 'leadInvestors') as name_row(value)
        where pg_catalog.jsonb_typeof(name_row.value) <> 'string'
          or (name_row.value #>> '{}') <> pg_catalog.btrim(name_row.value #>> '{}')
          or pg_catalog.char_length(name_row.value #>> '{}') not between 1 and 200)
    then
      return false;
    end if;
  elsif pg_catalog.jsonb_typeof(p_round -> 'leadInvestors') <> 'null' then
    return false;
  end if;
  return true;
end
$function$;

create function private.market_company_enrichment_month_point_is_valid(
  p_point jsonb,
  p_this_month date
)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  month_day date := private.market_company_enrichment_day_of(p_point -> 'periodMonth');
  observed_day date := private.market_company_enrichment_day_of(p_point -> 'observedOn');
begin
  return month_day is not null and observed_day is not null
    and pg_catalog.date_part('day', month_day) = 1
    and month_day >= date '2000-01-01' and month_day <= p_this_month
    and observed_day >= month_day and observed_day <= month_day + 30
    and pg_catalog.date_part('month', observed_day) = pg_catalog.date_part('month', month_day);
end
$function$;

create function private.market_company_enrichment_function_point_is_valid(
  p_point jsonb,
  p_this_month date
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return private.market_company_enrichment_keys_are(
      p_point,
      array['functionKey', 'headcount', 'observedOn', 'periodMonth', 'providerLabel'])
    and pg_catalog.jsonb_typeof(p_point -> 'functionKey') = 'string'
    and private.talent_role_function_is_known(p_point ->> 'functionKey')
    and pg_catalog.jsonb_typeof(p_point -> 'providerLabel') = 'string'
    and (p_point ->> 'providerLabel') = pg_catalog.btrim(p_point ->> 'providerLabel')
    and pg_catalog.char_length(p_point ->> 'providerLabel') between 1 and 100
    and private.market_company_enrichment_count_is_valid(p_point -> 'headcount', 10000000)
    and private.market_company_enrichment_month_point_is_valid(p_point, p_this_month);
end
$function$;

create function private.market_company_enrichment_open_jobs_point_is_valid(
  p_point jsonb,
  p_this_month date
)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
begin
  return private.market_company_enrichment_keys_are(
      p_point, array['observedOn', 'openJobs', 'periodMonth'])
    and private.market_company_enrichment_count_is_valid(p_point -> 'openJobs', 10000000)
    and private.market_company_enrichment_month_point_is_valid(p_point, p_this_month);
end
$function$;

-- Whether a whole payload may be stored: the exact keys, a closed status for each series, no row of a series
-- that is not stored, each array within its size, each element valid and no key twice. The record door
-- checks it before it writes anything, so a bad answer is refused with its spend settled instead of
-- raising after the money was spent.
create function private.market_company_enrichment_payload_is_valid(
  p_payload jsonb,
  p_observed_at timestamptz
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  today date := pg_catalog.date(pg_catalog.timezone('UTC', p_observed_at));
  this_month date := private.market_company_enrichment_period(p_observed_at);
begin
  if not private.market_company_enrichment_keys_are(
      p_payload,
      array['droppedCount', 'functionHeadcount', 'functionHeadcountStatus', 'fundingRounds',
        'fundingStatus', 'openJobs', 'openJobsStatus'])
    or not private.market_company_enrichment_count_is_valid(
      p_payload -> 'droppedCount', 1000000000)
    or pg_catalog.jsonb_typeof(p_payload -> 'fundingRounds') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_payload -> 'functionHeadcount') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_payload -> 'openJobs') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_payload -> 'fundingStatus') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_payload -> 'functionHeadcountStatus') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_payload -> 'openJobsStatus') is distinct from 'string'
  then
    return false;
  end if;
  if (p_payload ->> 'fundingStatus') not in ('stored', 'absent', 'unrecognized')
    or (p_payload ->> 'functionHeadcountStatus') not in ('stored', 'absent', 'unrecognized')
    or (p_payload ->> 'openJobsStatus') not in ('stored', 'absent', 'unrecognized')
    or pg_catalog.jsonb_array_length(p_payload -> 'fundingRounds') > 100
    or pg_catalog.jsonb_array_length(p_payload -> 'functionHeadcount') > 4800
    or pg_catalog.jsonb_array_length(p_payload -> 'openJobs') > 120
  then
    return false;
  end if;
  if ((p_payload ->> 'fundingStatus') <> 'stored'
      and pg_catalog.jsonb_array_length(p_payload -> 'fundingRounds') > 0)
    or ((p_payload ->> 'functionHeadcountStatus') <> 'stored'
      and pg_catalog.jsonb_array_length(p_payload -> 'functionHeadcount') > 0)
    or ((p_payload ->> 'openJobsStatus') <> 'stored'
      and pg_catalog.jsonb_array_length(p_payload -> 'openJobs') > 0)
  then
    return false;
  end if;

  if exists (
      select 1 from pg_catalog.jsonb_array_elements(p_payload -> 'fundingRounds') as element(value)
      where not private.market_company_enrichment_round_is_valid(element.value, today))
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_payload -> 'fundingRounds') as element(value)
      group by element.value ->> 'roundKey' having pg_catalog.count(*) > 1)
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_payload -> 'functionHeadcount') as element(value)
      where not private.market_company_enrichment_function_point_is_valid(
        element.value, this_month))
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_payload -> 'functionHeadcount') as element(value)
      group by element.value ->> 'providerLabel', element.value ->> 'periodMonth'
      having pg_catalog.count(*) > 1)
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_payload -> 'openJobs') as element(value)
      where not private.market_company_enrichment_open_jobs_point_is_valid(
        element.value, this_month))
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_payload -> 'openJobs') as element(value)
      group by element.value ->> 'periodMonth' having pg_catalog.count(*) > 1)
  then
    return false;
  end if;
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors
-- ---------------------------------------------------------------------------

-- Settles the paid calls a crash left behind, then names the next companies to work.
--
-- First, up to a hundred enrich rows that have been dispatching for 15 minutes or more are taken (oldest
-- first, skipping a row another transaction holds): each one's reservation is settled at its reserve as an
-- estimate (cost_reported false) and the row ends interrupted, charged that reserve and not sent again in its
-- month. A reservation that timed out in the meantime is settled late, which charges the cost the same way.
-- A reservation that answers anything else is a fault and raises.
--
-- Then up to p_limit tracked companies that are not in p_excluded and not blocked (see
-- private.market_company_enrichment_is_blocked), in band order: a company on the target list of an active
-- Role, then a company with no completed fetch, then the rest; within a band the company whose latest
-- attempt that was not refused or unsent is oldest first, a company never attempted first, then by id.
-- companies is [{marketCompanyId, band, identity, crustCompanyId}]: no name, no domain. p_limit is 1 to 20
-- and p_excluded holds at most 1000 ids and none null, else invalid_request. Outcomes: claimed, empty,
-- invalid_request. interrupted_count is how many calls were interrupted.
create function private.claim_market_company_enrichments(p_limit integer, p_excluded uuid[])
returns table (outcome text, interrupted_count integer, companies jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  excluded_ids uuid[] := coalesce(p_excluded, '{}'::uuid[]);
  retry_days integer;
  stale_fetch app.market_company_enrichment_fetches%rowtype;
  settled_outcome text;
  interrupted integer := 0;
  chosen jsonb;
begin
  if p_limit is null or p_limit not between 1 and 20
    or pg_catalog.cardinality(excluded_ids) > 1000
    or exists (select 1 from pg_catalog.unnest(excluded_ids) as excluded_row(id)
      where excluded_row.id is null)
  then
    return query select 'invalid_request'::text, null::integer, null::jsonb;
    return;
  end if;

  for stale_fetch in
    select fetch_row.*
    from app.market_company_enrichment_fetches as fetch_row
    where fetch_row.status = 'dispatching'
      and fetch_row.dispatched_at <= now_ts - pg_catalog.make_interval(mins => 15)
    order by fetch_row.dispatched_at, fetch_row.id
    limit 100
    for update skip locked
  loop
    select settle_row.outcome into settled_outcome
    from private.settle_talent_intelligence_spend(
      stale_fetch.reservation_id, 'settled', stale_fetch.reserved_micro_usd, false) as settle_row;
    if settled_outcome is distinct from 'settled' and settled_outcome is distinct from 'late_settled'
    then
      raise exception using errcode = '55000',
        message = 'A company enrichment reservation did not settle.';
    end if;
    update app.market_company_enrichment_fetches as fetch_row set
      status = 'interrupted',
      result_code = 'fetch_interrupted',
      credits_reported = false,
      cost_micro_usd = stale_fetch.reserved_micro_usd,
      settled_at = now_ts
    where fetch_row.id = stale_fetch.id;
    interrupted := interrupted + 1;
  end loop;

  select policy_row.company_enrichment_not_found_retry_days into retry_days
  from private.current_talent_intelligence_policy() as policy_row;

  with targets as materialized (
    select distinct target_row.exa_company_id
    from private.autonomous_sourcing_market_targets(null) as target_row
  ),
  candidates as (
    select company_row.id,
      case
        when company_row.exa_company_id in (select targets.exa_company_id from targets) then 1
        when not exists (
          select 1 from app.market_company_enrichment_fetches as completed_row
          where completed_row.market_company_id = company_row.id
            and completed_row.status = 'completed') then 2
        else 3
      end as band_rank,
      (select pg_catalog.max(attempt_row.settled_at)
        from app.market_company_enrichment_fetches as attempt_row
        where attempt_row.market_company_id = company_row.id
          and attempt_row.status not in ('refused', 'not_sent')) as last_attempt_at
    from app.market_companies as company_row
    where company_row.tracking_status = 'tracked'
      and not (company_row.id = any (excluded_ids))
      and not private.market_company_enrichment_is_blocked(company_row.id, now_ts, retry_days)
  ),
  next_companies as (
    select candidate_row.*
    from candidates as candidate_row
    order by candidate_row.band_rank, candidate_row.last_attempt_at nulls first, candidate_row.id
    limit p_limit
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'marketCompanyId', next_row.id,
      'band', case next_row.band_rank
        when 1 then 'role_target' when 2 then 'never_enriched' else 'oldest' end,
      'identity', identity_row.state,
      'crustCompanyId', identity_row.crust_company_id)
    order by next_row.band_rank, next_row.last_attempt_at nulls first, next_row.id),
    '[]'::jsonb)
  into chosen
  from next_companies as next_row
  cross join lateral private.market_company_enrichment_crust_id(next_row.id) as identity_row;

  return query select
    case when pg_catalog.jsonb_array_length(chosen) = 0 then 'empty' else 'claimed' end,
    interrupted, chosen;
end
$function$;

-- Admits a call for one company: a free identify or the paid call. Under the company's advisory key it
-- answers, in order, not_found (no such company), not_eligible (dormant, already fetched this month, or
-- not found less than the retry days ago) and identity_changed (an identify for a company that has an id, or
-- a paid call whose id is not the one the company holds). A paid call that the money would refuse takes
-- no pacing slot: a read that takes no lock (the gate comes before the day row in every path that holds
-- both) answers daily_limit_reached or cap_reached first, counting the holds the reserve would release as
-- stale as free. Then the account's Crustdata pacing: waiting gives the time the next call may be
-- admitted. An identify is admitted with the company's name and domain and nothing is written.
--
-- A paid call then needs room, decided under the day's row lock. What enrichment holds and has spent
-- today, plus the reserve, over the policy's daily limit answers daily_limit_reached, and the reserve over
-- the room the cap leaves answers cap_reached; neither writes anything. Otherwise the reservation (key
-- market-company-enrichment:<fetch id>, the purpose company_enrichment) and the dispatching fetch row, with
-- the reserve and the credit price fixed, are written in this transaction, before the call.
-- Outcomes: admitted, waiting, cap_reached, daily_limit_reached, not_eligible, identity_changed, not_found,
-- invalid_request.
create function private.begin_market_company_enrichment(
  p_market_company_id uuid,
  p_stage text,
  p_crust_company_id text
)
returns table (
  outcome text,
  fetch_id uuid,
  company_name text,
  company_domain text,
  crust_company_id text,
  next_eligible_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun_time timestamptz := pg_catalog.clock_timestamp();
  today date := pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  company_record app.market_companies%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  identity_record record;
  admission jsonb;
  day_record app.talent_intelligence_spend_days%rowtype;
  used_micro_usd bigint;
  stale_micro_usd bigint;
  reserved record;
  new_fetch_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_market_company_id is null or p_stage is null or p_stage not in ('identify', 'enrich')
    or (p_stage = 'identify' and p_crust_company_id is not null)
    or (p_stage = 'enrich'
      and (p_crust_company_id is null or p_crust_company_id !~ '^[1-9][0-9]{0,18}$'))
  then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('market-company-enrichment:' || p_market_company_id::text, 0));
  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  policy_record := private.current_talent_intelligence_policy();
  if private.market_company_enrichment_is_blocked(
    company_record.id, begun_time, policy_record.company_enrichment_not_found_retry_days)
  then
    return query select 'not_eligible'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  select identity_row.state, identity_row.crust_company_id into identity_record
  from private.market_company_enrichment_crust_id(company_record.id) as identity_row;
  if (p_stage = 'identify' and identity_record.state <> 'identify')
    or (p_stage = 'enrich'
      and (identity_record.state <> 'known'
        or identity_record.crust_company_id is distinct from p_crust_company_id))
  then
    return query select 'identity_changed'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;

  -- A paid call that the money would refuse anyway takes no pacing slot. This read takes no lock, because
  -- the gate comes before the day row in every path that holds both and the day row must not be taken
  -- first, and it creates nothing: a day with no row yet is read against the policy's cap. It counts the
  -- holds that the reserve would release as stale as free. The checks under the day's lock below decide.
  if p_stage = 'enrich' then
    select day_row.* into day_record
    from app.talent_intelligence_spend_days as day_row
    where day_row.spend_date = today;
    if day_record.id is null then
      used_micro_usd := 0;
      stale_micro_usd := 0;
    else
      select coalesce(pg_catalog.sum(case reservation_row.status
          when 'reserved' then reservation_row.reserved_micro_usd
          when 'settled' then reservation_row.settled_micro_usd
          else 0 end) filter (where reservation_row.purpose = 'company_enrichment'), 0)::bigint,
        coalesce(pg_catalog.sum(reservation_row.reserved_micro_usd) filter (
          where reservation_row.status = 'reserved'
            and reservation_row.release_after <= pg_catalog.transaction_timestamp()), 0)::bigint
      into used_micro_usd, stale_micro_usd
      from app.talent_intelligence_spend_reservations as reservation_row
      where reservation_row.spend_day_id = day_record.id;
    end if;
    if used_micro_usd + policy_record.company_enrichment_reserve_micro_usd
      > policy_record.company_enrichment_daily_limit_micro_usd
    then
      return query select 'daily_limit_reached'::text, null::uuid, null::text, null::text,
        null::text, null::timestamptz;
      return;
    end if;
    if (case when day_record.id is null then 0::bigint
        else day_record.spent_micro_usd + day_record.held_micro_usd - stale_micro_usd end)
        + policy_record.company_enrichment_reserve_micro_usd
      > coalesce(day_record.daily_cap_micro_usd, policy_record.daily_cap_micro_usd)
    then
      return query select 'cap_reached'::text, null::uuid, null::text, null::text,
        null::text, null::timestamptz;
      return;
    end if;
    day_record := null;
  end if;

  admission := private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(),
    case p_stage when 'identify' then 'identify' else 'company_enrich' end,
    case p_stage when 'identify' then 30 else 15 end, true);
  if admission ->> 'outcome' is distinct from 'admitted' then
    if admission ->> 'outcome' = 'waiting' then
      return query select 'waiting'::text, null::uuid, null::text, null::text, null::text,
        (admission ->> 'nextEligibleAt')::timestamptz;
    else
      return query select 'invalid_request'::text, null::uuid, null::text, null::text,
        null::text, null::timestamptz;
    end if;
    return;
  end if;

  if p_stage = 'identify' then
    return query select 'admitted'::text, null::uuid, company_record.name,
      company_record.domain, null::text, null::timestamptz;
    return;
  end if;

  day_record := private.ensure_talent_intelligence_spend_day(today);
  perform 1 from app.talent_intelligence_spend_days as day_row
  where day_row.id = day_record.id
  for update;
  select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.settled_micro_usd
      else 0 end), 0)::bigint
  into used_micro_usd
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.spend_day_id = day_record.id
    and reservation_row.purpose = 'company_enrichment';
  if used_micro_usd + policy_record.company_enrichment_reserve_micro_usd
    > policy_record.company_enrichment_daily_limit_micro_usd
  then
    return query select 'daily_limit_reached'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;

  select reserve_row.* into reserved
  from private.reserve_talent_intelligence_spend(
    'market-company-enrichment:' || new_fetch_id::text, 'company_enrichment',
    policy_record.company_enrichment_reserve_micro_usd) as reserve_row;
  if reserved.outcome = 'cap_reached' then
    return query select 'cap_reached'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  if reserved.outcome is distinct from 'admitted' then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;

  insert into app.market_company_enrichment_fetches (
    id, market_company_id, period_month, stage, crust_company_id, reservation_id,
    reserved_micro_usd, credit_price_micro_usd, status, dispatched_at
  ) values (
    new_fetch_id, company_record.id, private.market_company_enrichment_period(begun_time),
    'enrich', p_crust_company_id, reserved.reservation_id,
    policy_record.company_enrichment_reserve_micro_usd,
    policy_record.crustdata_credit_price_micro_usd, 'dispatching', begun_time
  );
  return query select 'admitted'::text, new_fetch_id, null::text, null::text,
    p_crust_company_id, null::timestamptz;
end
$function$;

-- Records what the free identify found for one company, under the company's advisory key. It answers
-- not_found for no such company and not_eligible for a company that is blocked. resolved stores the id,
-- the confidence and, only when the company has none, the industries, in the one update that also moves
-- the company's lock_version, and the tracking trigger attaches the identifier. If the company already
-- holds this id it answers identified and changes nothing. If it holds another id, or its identifiers hold
-- another Crustdata id, it writes an unresolved identity_conflict row and answers conflict. If another
-- company holds the id, in the column or in an identifier, or the unique index says so when two identifies
-- race, it writes an unresolved crust_company_duplicate row and answers duplicate. not_found (no confident
-- match, or a name that cannot be sent) and unresolved (ambiguous candidates, or a company whose ids already
-- disagree and that the claim reported in conflict) write the identify row and answer recorded. No call is
-- made, so no money moves.
-- Outcomes: identified, conflict, duplicate, recorded, not_eligible, not_found, invalid_request.
create function private.record_market_company_enrichment_identity(
  p_market_company_id uuid,
  p_outcome text,
  p_crust_company_id text,
  p_confidence numeric,
  p_industries text[],
  p_reason_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  recorded_time timestamptz := pg_catalog.clock_timestamp();
  company_record app.market_companies%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  conflicting boolean;
  duplicated boolean := false;
  violated_constraint text;
begin
  if p_market_company_id is null
    or p_outcome is null or p_outcome not in ('resolved', 'not_found', 'unresolved')
    or (p_outcome = 'resolved' and (
      p_crust_company_id is null or p_crust_company_id !~ '^[1-9][0-9]{0,18}$'
      or p_confidence is null or p_confidence not between 0 and 1
      or p_industries is null or pg_catalog.cardinality(p_industries) > 10
      or coalesce(pg_catalog.array_ndims(p_industries), 1) <> 1
      or exists (
        select 1 from pg_catalog.unnest(p_industries) as industry(name)
        where industry.name is null or industry.name <> pg_catalog.btrim(industry.name)
          or pg_catalog.char_length(industry.name) not between 1 and 100)
      or p_reason_code is not null))
    or (p_outcome = 'not_found' and (
      p_reason_code is null or p_reason_code not in ('no_confident_match', 'name_refused')
      or p_crust_company_id is not null or p_confidence is not null or p_industries is not null))
    or (p_outcome = 'unresolved' and (
      p_reason_code is null or p_reason_code not in ('ambiguous_match', 'identity_conflict')
      or p_crust_company_id is not null or p_confidence is not null or p_industries is not null))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('market-company-enrichment:' || p_market_company_id::text, 0));
  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
  if company_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  policy_record := private.current_talent_intelligence_policy();
  if private.market_company_enrichment_is_blocked(
    company_record.id, recorded_time, policy_record.company_enrichment_not_found_retry_days)
  then
    return query select 'not_eligible'::text;
    return;
  end if;

  if p_outcome <> 'resolved' then
    insert into app.market_company_enrichment_fetches (
      market_company_id, period_month, stage, status, result_code, dispatched_at, settled_at
    ) values (
      company_record.id, private.market_company_enrichment_period(recorded_time), 'identify',
      case p_outcome when 'not_found' then 'not_found' else 'unresolved' end,
      p_reason_code, recorded_time, recorded_time);
    return query select 'recorded'::text;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if company_record.crust_company_id = p_crust_company_id then
    return query select 'identified'::text;
    return;
  end if;
  conflicting := company_record.crust_company_id is not null
    or exists (
      select 1 from app.market_company_identifiers as identifier_row
      where identifier_row.market_company_id = company_record.id
        and identifier_row.kind = 'crust_id'
        and identifier_row.value <> p_crust_company_id);
  if not conflicting then
    duplicated := exists (
        select 1 from app.market_companies as other_row
        where other_row.crust_company_id = p_crust_company_id
          and other_row.id <> company_record.id)
      or exists (
        select 1 from app.market_company_identifiers as identifier_row
        where identifier_row.kind = 'crust_id'
          and identifier_row.value = p_crust_company_id
          and identifier_row.market_company_id <> company_record.id);
    if not duplicated then
      begin
        update app.market_companies as company_row set
          crust_company_id = p_crust_company_id,
          crust_match_confidence = p_confidence,
          industries = case when company_row.industries = '{}'::text[]
            then p_industries else company_row.industries end,
          lock_version = company_row.lock_version + 1,
          updated_at = recorded_time
        where company_row.id = company_record.id;
      exception when unique_violation then
        get stacked diagnostics violated_constraint = constraint_name;
        if violated_constraint is distinct from 'market_companies_crust_company_key' then
          raise;
        end if;
        duplicated := true;
      end;
      if not duplicated then
        return query select 'identified'::text;
        return;
      end if;
    end if;
  end if;

  insert into app.market_company_enrichment_fetches (
    market_company_id, period_month, stage, status, result_code, dispatched_at, settled_at
  ) values (
    company_record.id, private.market_company_enrichment_period(recorded_time), 'identify',
    'unresolved', case when conflicting then 'identity_conflict' else 'crust_company_duplicate' end,
    recorded_time, recorded_time);
  return query select case when conflicting then 'conflict' else 'duplicate' end::text;
end
$function$;

-- Settles one paid call after it was made, refused or never sent, and stores what it answered.
--
--   completed   the answer was read: the payload is checked whole first. A payload the database refuses
--               settles the spend, stores no row and ends completed with result_code payload_refused. A
--               payload that is valid adds a row only where it differs from the newest stored observation
--               of its key (a round: amount and lead investors; a team and month: the headcount, the day and
--               the function; a month of open jobs: the count and the day)
--   not_found   Crustdata does not know the company: no row, the company waits the retry days
--   refused     rejected before any charge: the reservation is given back as not_sent, the company can be
--               fetched again this month, and a retry-after is recorded as a cooldown on the account's gate
--   failed      an error that reported a charge (credits are required)
--   ambiguous   the call may have been charged and the answer is unknown: charged the reported credits or
--               the reserve, and retried next month
--   not_sent    the call never left the process: the reservation is given back
--
-- The cost is the reported credits at the credit price fixed on the fetch, rounded up and at most
-- $1000, or the reserve when none were reported; refused and not_sent cost nothing. The fetch row is locked
-- before the day row and the reservation. A row that is no longer dispatching (an interrupting claim
-- settled it) answers unchanged and charges nothing again. Observations carry the instant they were
-- recorded, from the clock, so a fetch recorded later is always the newer observation.
-- Outcomes: recorded, unchanged, not_found, invalid_request.
create function private.record_market_company_enrichment(
  p_fetch_id uuid,
  p_outcome text,
  p_error_code text,
  p_credits_used_milli bigint,
  p_retry_after_ms bigint,
  p_observations jsonb
)
returns table (outcome text, rows_added integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  recorded_time timestamptz := pg_catalog.clock_timestamp();
  fetch_record app.market_company_enrichment_fetches%rowtype;
  settled_outcome text;
  gate_outcome text;
  cost bigint;
  reported boolean := p_credits_used_milli is not null;
  result_code_value text := p_error_code;
  funding_value text;
  function_value text;
  jobs_value text;
  dropped_value integer := 0;
  added_total integer := 0;
  added_count integer;
begin
  if p_fetch_id is null or p_outcome is null
    or p_outcome not in ('completed', 'not_found', 'refused', 'failed', 'ambiguous', 'not_sent')
    or (p_outcome in ('completed', 'not_found') and p_error_code is not null)
    or (p_outcome in ('refused', 'failed', 'ambiguous') and (
      p_error_code is null or p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_endpoint_unavailable')))
    or (p_outcome = 'not_sent' and p_error_code is not null and p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_endpoint_unavailable'))
    or (p_credits_used_milli is not null
      and (p_credits_used_milli not between 0 and 1000000
        or p_outcome in ('refused', 'not_sent')))
    or (p_outcome = 'failed' and p_credits_used_milli is null)
    or (p_retry_after_ms is not null
      and (p_retry_after_ms not between 0 and 86400250 or p_outcome <> 'refused'))
    or (p_outcome = 'completed' and (
      p_observations is null or pg_catalog.jsonb_typeof(p_observations) <> 'object'))
    or (p_outcome <> 'completed' and p_observations is not null)
  then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;

  select fetch_row.* into fetch_record
  from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.id = p_fetch_id and fetch_row.stage = 'enrich';
  if fetch_record.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;
  if fetch_record.status <> 'dispatching' then
    return query select 'unchanged'::text, null::integer;
    return;
  end if;

  if p_outcome = 'refused' and p_retry_after_ms is not null then
    gate_outcome := private.admit_crust_token_rate(
      pg_catalog.gen_random_uuid(), 'company_enrich', null, false) ->> 'outcome';
    if gate_outcome is distinct from 'locked' then
      raise exception using errcode = '55000',
        message = 'The Crustdata pacing gate could not be locked.';
    end if;
    update app.crust_token_rate_gate as gate_row set
      cooldown_until = greatest(gate_row.cooldown_until,
        pg_catalog.clock_timestamp() + p_retry_after_ms * interval '1 millisecond')
    where gate_row.singleton;
  end if;

  select fetch_row.* into fetch_record
  from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.id = p_fetch_id
  for update;
  if fetch_record.status <> 'dispatching' then
    return query select 'unchanged'::text, null::integer;
    return;
  end if;

  cost := case
    when p_outcome in ('refused', 'not_sent') then 0
    when p_credits_used_milli is null then fetch_record.reserved_micro_usd
    else least(pg_catalog.ceil(
      p_credits_used_milli::numeric * fetch_record.credit_price_micro_usd / 1000)::bigint,
      1000000000)
  end;
  select settle_row.outcome into settled_outcome
  from private.settle_talent_intelligence_spend(
    fetch_record.reservation_id,
    case when p_outcome in ('refused', 'not_sent') then 'not_sent' else 'settled' end,
    cost,
    case when p_outcome in ('refused', 'not_sent') then false else reported end) as settle_row;
  if settled_outcome is null
    or (p_outcome in ('refused', 'not_sent') and settled_outcome not in ('not_sent', 'unchanged'))
    or (p_outcome not in ('refused', 'not_sent')
      and settled_outcome not in ('settled', 'late_settled'))
  then
    raise exception using errcode = '55000',
      message = 'A company enrichment reservation did not settle.';
  end if;

  if p_outcome = 'completed' then
    if private.market_company_enrichment_payload_is_valid(p_observations, recorded_time) then
      funding_value := p_observations ->> 'fundingStatus';
      function_value := p_observations ->> 'functionHeadcountStatus';
      jobs_value := p_observations ->> 'openJobsStatus';
      dropped_value := (p_observations ->> 'droppedCount')::integer;

      insert into app.market_funding_rounds (
        market_company_id, fetch_id, provider, round_key, announced_on, round_type, amount_usd,
        lead_investors, observed_at)
      select fetch_record.market_company_id, fetch_record.id, 'crust', item.round_key,
        item.announced_on, item.round_type, item.amount_usd, item.lead_investors, recorded_time
      from (
        select round_item."roundKey" as round_key, round_item."announcedOn" as announced_on,
          round_item."roundType" as round_type, round_item."amountUsd" as amount_usd,
          case when pg_catalog.jsonb_typeof(round_item."leadInvestors") = 'array' then
            coalesce((select pg_catalog.array_agg(name_row.name order by name_row.position)
              from pg_catalog.jsonb_array_elements_text(round_item."leadInvestors")
                with ordinality as name_row(name, position)), '{}'::text[])
          end as lead_investors
        from pg_catalog.jsonb_to_recordset(p_observations -> 'fundingRounds') as round_item(
          "roundKey" text, "announcedOn" date, "roundType" text, "amountUsd" bigint,
          "leadInvestors" jsonb)
      ) as item
      left join lateral (
        select latest_row.id, latest_row.amount_usd, latest_row.lead_investors
        from app.market_funding_rounds as latest_row
        where latest_row.market_company_id = fetch_record.market_company_id
          and latest_row.provider = 'crust'
          and latest_row.round_key = item.round_key
        order by latest_row.observed_at desc, latest_row.fetch_id desc
        limit 1
      ) as held on true
      where held.id is null
        or held.amount_usd is distinct from item.amount_usd
        or held.lead_investors is distinct from item.lead_investors;
      get diagnostics added_count = row_count;
      added_total := added_total + added_count;

      insert into app.market_company_function_headcount_points (
        market_company_id, fetch_id, provider, function_key, provider_label, period_month,
        observed_on, headcount, observed_at)
      select fetch_record.market_company_id, fetch_record.id, 'crust', item."functionKey",
        item."providerLabel", item."periodMonth", item."observedOn", item.headcount, recorded_time
      from pg_catalog.jsonb_to_recordset(p_observations -> 'functionHeadcount') as item(
        "functionKey" text, "providerLabel" text, "periodMonth" date, "observedOn" date,
        headcount integer)
      left join lateral (
        select latest_row.id, latest_row.function_key, latest_row.observed_on,
          latest_row.headcount
        from app.market_company_function_headcount_points as latest_row
        where latest_row.market_company_id = fetch_record.market_company_id
          and latest_row.provider = 'crust'
          and latest_row.provider_label = item."providerLabel"
          and latest_row.period_month = item."periodMonth"
        order by latest_row.observed_at desc, latest_row.fetch_id desc
        limit 1
      ) as held on true
      where held.id is null
        or held.headcount is distinct from item.headcount
        or held.observed_on is distinct from item."observedOn"
        or held.function_key is distinct from item."functionKey";
      get diagnostics added_count = row_count;
      added_total := added_total + added_count;

      insert into app.market_company_open_jobs_points (
        market_company_id, fetch_id, provider, period_month, observed_on, open_jobs, observed_at)
      select fetch_record.market_company_id, fetch_record.id, 'crust', item."periodMonth",
        item."observedOn", item."openJobs", recorded_time
      from pg_catalog.jsonb_to_recordset(p_observations -> 'openJobs') as item(
        "periodMonth" date, "observedOn" date, "openJobs" integer)
      left join lateral (
        select latest_row.id, latest_row.observed_on, latest_row.open_jobs
        from app.market_company_open_jobs_points as latest_row
        where latest_row.market_company_id = fetch_record.market_company_id
          and latest_row.provider = 'crust'
          and latest_row.period_month = item."periodMonth"
        order by latest_row.observed_at desc, latest_row.fetch_id desc
        limit 1
      ) as held on true
      where held.id is null
        or held.open_jobs is distinct from item."openJobs"
        or held.observed_on is distinct from item."observedOn";
      get diagnostics added_count = row_count;
      added_total := added_total + added_count;
    else
      result_code_value := 'payload_refused';
      funding_value := case
        when pg_catalog.jsonb_typeof(p_observations -> 'fundingStatus') = 'string'
          and (p_observations ->> 'fundingStatus') in ('stored', 'absent', 'unrecognized')
        then p_observations ->> 'fundingStatus' else 'unrecognized' end;
      function_value := case
        when pg_catalog.jsonb_typeof(p_observations -> 'functionHeadcountStatus') = 'string'
          and (p_observations ->> 'functionHeadcountStatus') in ('stored', 'absent', 'unrecognized')
        then p_observations ->> 'functionHeadcountStatus' else 'unrecognized' end;
      jobs_value := case
        when pg_catalog.jsonb_typeof(p_observations -> 'openJobsStatus') = 'string'
          and (p_observations ->> 'openJobsStatus') in ('stored', 'absent', 'unrecognized')
        then p_observations ->> 'openJobsStatus' else 'unrecognized' end;
    end if;
  end if;

  update app.market_company_enrichment_fetches as fetch_row set
    status = p_outcome,
    result_code = result_code_value,
    credits_used_milli = case when p_outcome in ('refused', 'not_sent') then null
      else p_credits_used_milli end,
    credits_reported = case when p_outcome in ('refused', 'not_sent') then null else reported end,
    cost_micro_usd = cost,
    funding_status = funding_value,
    function_headcount_status = function_value,
    open_jobs_status = jobs_value,
    rows_added = case when p_outcome = 'completed' then added_total end,
    items_dropped = case when p_outcome = 'completed' then dropped_value end,
    settled_at = recorded_time
  where fetch_row.id = fetch_record.id;

  return query select 'recorded'::text, case when p_outcome = 'completed' then added_total end;
end
$function$;

-- What is stored for one company, the newest observation of each key, for the worker. lastFetch is the
-- newest fetch of any stage (or null); lastCompletedAt is when the newest fetch that stored an answer
-- settled (a completed fetch that was not payload_refused), or null: the age of the data. The arrays are
-- ordered by day. Stable and lock free: it reads one snapshot.
-- Outcomes: loaded, not_found.
create function private.read_market_company_enrichment(p_market_company_id uuid)
returns table (outcome text, enrichment_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  last_fetch jsonb;
  last_completed timestamptz;
begin
  if p_market_company_id is null or not exists (
    select 1 from app.market_companies as company_row
    where company_row.id = p_market_company_id)
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
      'periodMonth', fetch_row.period_month,
      'stage', fetch_row.stage,
      'status', fetch_row.status,
      'resultCode', fetch_row.result_code,
      'settledAt', fetch_row.settled_at)
  into last_fetch
  from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.market_company_id = p_market_company_id
  order by fetch_row.dispatched_at desc, fetch_row.id desc
  limit 1;

  select pg_catalog.max(fetch_row.settled_at) into last_completed
  from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.market_company_id = p_market_company_id
    and fetch_row.status = 'completed' and fetch_row.result_code is null;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'lastFetch', last_fetch,
    'lastCompletedAt', last_completed,
    'fundingRounds', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'roundKey', round_row.round_key,
        'announcedOn', round_row.announced_on,
        'roundType', round_row.round_type,
        'amountUsd', round_row.amount_usd,
        'leadInvestors', round_row.lead_investors,
        'observedAt', round_row.observed_at)
        order by round_row.announced_on, round_row.round_key)
      from private.latest_market_funding_rounds(p_market_company_id) as round_row),
      '[]'::jsonb),
    'functionHeadcount', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'functionKey', point_row.function_key,
        'providerLabel', point_row.provider_label,
        'periodMonth', point_row.period_month,
        'observedOn', point_row.observed_on,
        'headcount', point_row.headcount,
        'observedAt', point_row.observed_at)
        order by point_row.period_month, point_row.provider_label)
      from private.latest_market_company_function_headcount(p_market_company_id) as point_row),
      '[]'::jsonb),
    'openJobs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'periodMonth', point_row.period_month,
        'observedOn', point_row.observed_on,
        'openJobs', point_row.open_jobs,
        'observedAt', point_row.observed_at)
        order by point_row.period_month)
      from private.latest_market_company_open_jobs(p_market_company_id) as point_row),
      '[]'::jsonb));
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_company_enrichment_period(timestamptz) is
  'PRO-754. The first day of the UTC month an instant falls in. Helper, granted to no runtime.';
comment on function private.market_lead_investors_are_valid(text[]) is
  'PRO-754. Whether a lead investor list is at most ten names, each trimmed and 1 to 200 characters. Read by a table check. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_crust_id(uuid) is
  'PRO-754. The state of a company''s Crustdata id: known (held once, in the column or an identifier), identify (none) or conflict (two that disagree, or one that is not a Crustdata id), and the id when known. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_is_blocked(uuid, timestamptz, integer) is
  'PRO-754. Whether a company is not worked at an instant: not tracked, a fetch of the instant''s UTC month that is not refused or not_sent, or a not_found that settled less than the given days ago. Helper, granted to no runtime.';
comment on function private.latest_market_funding_rounds(uuid) is
  'PRO-754. The newest stored observation of each funding round of a company. Read by the signals and the as-of reads. Helper, granted to no runtime.';
comment on function private.latest_market_company_function_headcount(uuid) is
  'PRO-754. The newest stored observation of each team and month of a company. Helper, granted to no runtime.';
comment on function private.latest_market_company_open_jobs(uuid) is
  'PRO-754. The newest stored observation of each month of a company''s open jobs. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_keys_are(jsonb, text[]) is
  'PRO-754. Whether a JSON value is an object with exactly the given keys. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_count_is_valid(jsonb, numeric) is
  'PRO-754. Whether a JSON value is a whole number from 0 to a maximum. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_day_of(jsonb) is
  'PRO-754. The calendar day a JSON string writes as YYYY-MM-DD, or null. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_round_is_valid(jsonb, date) is
  'PRO-754. Whether one round of an enrichment payload may be stored. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_month_point_is_valid(jsonb, date) is
  'PRO-754. Whether the month and day of one point of an enrichment payload may be stored. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_function_point_is_valid(jsonb, date) is
  'PRO-754. Whether one team point of an enrichment payload may be stored. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_open_jobs_point_is_valid(jsonb, date) is
  'PRO-754. Whether one open jobs point of an enrichment payload may be stored. Helper, granted to no runtime.';
comment on function private.market_company_enrichment_payload_is_valid(jsonb, timestamptz) is
  'PRO-754. Whether a whole enrichment payload may be stored: exact keys, closed series statuses, bounded arrays, valid elements and no key twice. Helper, granted to no runtime.';
comment on function private.claim_market_company_enrichments(integer, uuid[]) is
  'PRO-754. Worker only. Settles the paid calls a crash left dispatching for 15 minutes (interrupted, charged the reserve), then names up to p_limit companies to enrich in band order, as ids and bands only. Closed outcomes: claimed, empty, invalid_request.';
comment on function private.begin_market_company_enrichment(uuid, text, text) is
  'PRO-754. Worker only. Admits a free identify or a paid enrichment call for one company: eligibility, identity and, for the paid call, the daily share and the cap (read without a lock first, so a refused call takes no pacing slot, and decided under the day''s lock), the account''s Crustdata pacing, then writes the reservation and the dispatching fetch row before the call. Closed outcomes: admitted, waiting, cap_reached, daily_limit_reached, not_eligible, identity_changed, not_found, invalid_request.';
comment on function private.record_market_company_enrichment_identity(uuid, text, text, numeric, text[], text) is
  'PRO-754. Worker only. Records what the free identify found: the id, confidence and industries on the company, or an identify row for no match, an uncertain match, an id another company holds or ids that disagree. Closed outcomes: identified, conflict, duplicate, recorded, not_eligible, not_found, invalid_request.';
comment on function private.record_market_company_enrichment(uuid, text, text, bigint, bigint, jsonb) is
  'PRO-754. Worker only. Settles one paid call and stores what it answered: spend first, then the checked payload as append-only observations where they differ from the newest stored one. A refusal records its retry-after as a cooldown on the account''s gate. Closed outcomes: recorded, unchanged, not_found, invalid_request.';
comment on function private.read_market_company_enrichment(uuid) is
  'PRO-754. Worker only. The newest stored observation of every key of a company, its last fetch and the time of its last stored answer. Closed outcomes: loaded, not_found.';

revoke all privileges on function
  private.market_company_enrichment_period(timestamptz),
  private.market_lead_investors_are_valid(text[]),
  private.market_company_enrichment_crust_id(uuid),
  private.market_company_enrichment_is_blocked(uuid, timestamptz, integer),
  private.latest_market_funding_rounds(uuid),
  private.latest_market_company_function_headcount(uuid),
  private.latest_market_company_open_jobs(uuid),
  private.market_company_enrichment_keys_are(jsonb, text[]),
  private.market_company_enrichment_count_is_valid(jsonb, numeric),
  private.market_company_enrichment_day_of(jsonb),
  private.market_company_enrichment_round_is_valid(jsonb, date),
  private.market_company_enrichment_month_point_is_valid(jsonb, date),
  private.market_company_enrichment_function_point_is_valid(jsonb, date),
  private.market_company_enrichment_open_jobs_point_is_valid(jsonb, date),
  private.market_company_enrichment_payload_is_valid(jsonb, timestamptz),
  private.claim_market_company_enrichments(integer, uuid[]),
  private.begin_market_company_enrichment(uuid, text, text),
  private.record_market_company_enrichment_identity(uuid, text, text, numeric, text[], text),
  private.record_market_company_enrichment(uuid, text, text, bigint, bigint, jsonb),
  private.read_market_company_enrichment(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.claim_market_company_enrichments(integer, uuid[]),
  private.begin_market_company_enrichment(uuid, text, text),
  private.record_market_company_enrichment_identity(uuid, text, text, numeric, text[], text),
  private.record_market_company_enrichment(uuid, text, text, bigint, bigint, jsonb),
  private.read_market_company_enrichment(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 8. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
  table_name text;
begin
  foreach table_name in array array[
    'market_company_enrichment_fetches', 'market_funding_rounds',
    'market_company_function_headcount_points', 'market_company_open_jobs_points'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
    then
      raise exception 'A company enrichment table lacks row-level security: %', table_name;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname in (
        'market_funding_rounds_immutable',
        'market_company_function_headcount_points_immutable',
        'market_company_open_jobs_points_immutable')
        and not trigger_row.tgisinternal) <> 3
    or (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 15
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.company_enrichment_reserve_micro_usd = 600000
        and policy_row.crustdata_credit_price_micro_usd = 300000
        and policy_row.company_enrichment_daily_limit_micro_usd = 40000000
        and policy_row.company_enrichment_not_found_retry_days = 90)
  then
    raise exception 'The company enrichment objects are incomplete.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name,
      proc_row.prosrc as source
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%market\_company\_enrichment%'
        or proc_row.proname in (
          'latest_market_funding_rounds', 'latest_market_company_function_headcount',
          'latest_market_company_open_jobs', 'market_lead_investors_are_valid'))
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        role_name = 'provena_worker' and function_signature.function_name in (
          'claim_market_company_enrichments', 'begin_market_company_enrichment',
          'record_market_company_enrichment_identity', 'record_market_company_enrichment',
          'read_market_company_enrichment'))
      then
        raise exception 'A company enrichment function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if pg_catalog.strpos(function_signature.source, 'company_facts') > 0
      or pg_catalog.strpos(function_signature.source, 'company_headcount_history') > 0
      or pg_catalog.strpos(function_signature.source, 'company_funding_rounds') > 0
    then
      raise exception 'A company enrichment function names the evaluator cache: %',
        function_signature.signature;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'claim_market_company_enrichments', 'begin_market_company_enrichment',
          'record_market_company_enrichment_identity', 'record_market_company_enrichment',
          'read_market_company_enrichment')) <> 5
  then
    raise exception 'A company enrichment door is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and (class_row.relname like 'market\_company\_enrichment\_%'
        or class_row.relname like 'market\_funding\_rounds%'
        or class_row.relname like 'market\_company\_function\_headcount\_points%'
        or class_row.relname like 'market\_company\_open\_jobs\_points%')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
      'app.market_company_enrichment_fetches'::pg_catalog.regclass,
      'app.market_funding_rounds'::pg_catalog.regclass,
      'app.market_company_function_headcount_points'::pg_catalog.regclass,
      'app.market_company_open_jobs_points'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.proname like '%market\_company\_enrichment%'
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A company enrichment identifier is too long.';
  end if;
end
$check$;

-- Purely additive for a deployed build: four new tables, four defaulted policy columns that no deployed door
-- reads, new helpers and five doors that only this release's worker calls. A deployed worker never calls
-- them, but the worker of this release does and would fail on an older database, so the worker's minimum
-- moves to this revision. The ledger's floor and the web minimum stay where the previous head left them, at the news signal kinds revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133857', '20261130133856', null);

reset search_path;
reset role;

commit;
