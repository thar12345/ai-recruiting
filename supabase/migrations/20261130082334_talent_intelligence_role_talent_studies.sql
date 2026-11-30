begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-760. A role study keeps counts of who holds a Role's kind of job at companies like the client's, never
-- the people. For a Role whose brief is ready, one paid Crustdata /person/search samples the people who
-- currently hold the Role's function and seniority at the companies of a comparison set, and the study keeps,
-- for each previous employer, how many sampled people came from there, their share, their median months
-- there and how many joined their current company early; for each title, how many use it; and the median
-- months the sampled people have held the current job. No person, name, profile, URL or provider response is
-- stored: the worker reads the answer, counts it and drops it inside one step. No column of these tables can
-- hold a person.
--
-- Four tables. app.role_talent_studies is the study, one row per request, its fence and its figures.
-- app.role_talent_study_feeders and app.role_title_families hold the counts of a settled study.
-- app.role_talent_study_cursors holds the place of the sweep that asks which Roles need a study, so a walk
-- over more Roles than one run reads resumes where it stopped.
--
-- A study is queued, then sampling while its one paid call is out, then completed, thin (a sample below the
-- policy's minimum) or failed. A refused call goes back to queued with a not_before time. At most one study
-- of a Role is queued or sampling (a partial unique index), so one runs at a time per Role. A request is made
-- at most once for a brief fingerprint in an age window: an active study is already_active, a settled study of
-- the fingerprint younger than the policy's age is already_current (a failed one is recently_failed for the
-- worker and may be retried by a Member), and an older one, or one for a new fingerprint, is requested. The
-- fingerprint exists only in TypeScript, so the caller passes it.
--
-- Where the money is fenced. Begin writes the reservation under the talent intelligence cap with the purpose
-- role_study, sized from the sample limit, and the sampling row, in one transaction before the call. The
-- reservation key role-talent-study:<study id>:<attempt> is unique for all time, and a sampling row is never
-- begun again, so a study is sent at most once per attempt. A call a crash left behind is ended interrupted
-- by the next claim after 15 minutes and charged its reserve; it is never sent again. A call that was paid
-- for settles its spend whatever the answer: a result the door cannot read is a payload_refused failure that
-- settles, not a refusal that leaves the reservation to time out. Provider calls run outside every
-- transaction.
--
-- Doors, none of which raises for a business refusal:
--   private.request_role_talent_study              worker  the sweep asks for a study of one Role
--   private.request_role_talent_study_for_member   web     a Member asks, which also writes the event
--   private.walk_role_talent_study_roles           worker  the next window of Roles by key, from a stored cursor
--   private.claim_role_talent_study                worker  settles crashes, names the next due study
--   private.read_role_talent_study_companies       worker  the market companies a comparison set is chosen from
--   private.begin_role_talent_study                worker  paces, applies the daily share and the cap, fences
--   private.end_role_talent_study                  worker  ends a study that cannot be sampled, with no spend
--   private.complete_role_talent_study             worker  settles the spend and stores the counts
--   private.read_role_talent_study_feeder_peers    worker  the visible feeders nobody tracks
--   private.load_role_talent_study                 worker  the latest usable study of a Role
--   private.load_role_talent_study_for_member      web     the same for an active Member
--
-- Lock order. Request takes the Role's advisory key, then inserts. Begin takes the Role's advisory key, the
-- study row, the Crustdata pacing gate, the spend day row (also taken inside the reserve), the reservation,
-- then updates the study. Complete takes the study row, the pacing gate only to record a retry-after, the
-- spend day row, the reservation, then inserts the feeders and titles. Claim takes stale sampling rows with
-- skip locked, then the spend day row and reservation of each. End takes the study row. The walk takes its
-- cursor row with skip locked. No door here takes a market row, a tracking request or another module's ledger
-- row for update, and no door outside this file takes the advisory key or a study row, so the order has no
-- cycle. No transaction that holds a lock makes a provider call.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_company_identifiers') is null
    or pg_catalog.to_regclass('app.crust_token_rate_gate') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_days') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_reservations') is null
    or pg_catalog.to_regprocedure('private.reserve_talent_intelligence_spend(text,text,bigint)') is null
    or pg_catalog.to_regprocedure(
      'private.settle_talent_intelligence_spend(uuid,text,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.ensure_talent_intelligence_spend_day(date)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_intelligence_policy_limits()') is null
    or pg_catalog.to_regprocedure('private.admit_crust_token_rate(uuid,text,numeric,boolean)') is null
    or pg_catalog.to_regprocedure('private.find_market_company_by_identifier(text,text)') is null
    or pg_catalog.to_regprocedure('private.market_company_identifier_value_is_valid(text,text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.enrichment_timestamp(timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.load_market_company_as_of(uuid[],date[],text[])') is null
    or not private.talent_intelligence_spend_purpose_is_known('role_study')
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 41
  then
    raise exception 'The role study prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.role_talent_studies') is not null
    or pg_catalog.to_regclass('app.role_talent_study_feeders') is not null
    or pg_catalog.to_regclass('app.role_title_families') is not null
    or pg_catalog.to_regclass('app.role_talent_study_cursors') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'role_study_max_age_days', 'role_study_sample_limit', 'role_study_minimum_sample',
          'role_study_feeder_minimum_people', 'role_study_title_minimum_people',
          'role_study_minimum_companies', 'role_study_size_range_percent',
          'role_study_reserve_micro_usd_per_result', 'role_study_daily_limit_micro_usd',
          'role_study_peer_tracking_count')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private' and proc_row.proname like '%role\_talent\_stud%')
  then
    raise exception 'A role study object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the ten settings of a role study
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1
-- and every later version read these values without an update. The checks are wider than the limits a
-- Member may move a setting between, so a limit can be tightened without a restore refusing an older row.
-- The credit price a study settles at is the company enrichment's crustdata_credit_price_micro_usd, which is
-- one Crustdata price.
alter table app.talent_intelligence_policy_versions
  add column role_study_max_age_days smallint not null default 60,
  add column role_study_sample_limit smallint not null default 300,
  add column role_study_minimum_sample smallint not null default 30,
  add column role_study_feeder_minimum_people smallint not null default 3,
  add column role_study_title_minimum_people smallint not null default 3,
  add column role_study_minimum_companies smallint not null default 10,
  add column role_study_size_range_percent smallint not null default 300,
  add column role_study_reserve_micro_usd_per_result bigint not null default 9000,
  add column role_study_daily_limit_micro_usd bigint not null default 15000000,
  add column role_study_peer_tracking_count smallint not null default 5,
  add constraint talent_intelligence_policy_versions_role_study_age_check check (
    role_study_max_age_days between 1 and 3650),
  add constraint talent_intelligence_policy_versions_role_study_sample_check check (
    role_study_sample_limit between 1 and 500),
  add constraint talent_intelligence_policy_versions_role_study_minimum_check check (
    role_study_minimum_sample between 1 and 500),
  add constraint talent_intelligence_policy_versions_role_study_feeder_check check (
    role_study_feeder_minimum_people between 3 and 1000),
  add constraint talent_intelligence_policy_versions_role_study_title_check check (
    role_study_title_minimum_people between 1 and 1000),
  add constraint talent_intelligence_policy_versions_role_study_companies_check check (
    role_study_minimum_companies between 1 and 50),
  add constraint talent_intelligence_policy_versions_role_study_size_check check (
    role_study_size_range_percent between 101 and 10000),
  add constraint talent_intelligence_policy_versions_role_study_reserve_check check (
    role_study_reserve_micro_usd_per_result between 1 and 10000000),
  add constraint talent_intelligence_policy_versions_role_study_limit_check check (
    role_study_daily_limit_micro_usd between 0 and 1000000000),
  add constraint talent_intelligence_policy_versions_role_study_peers_check check (
    role_study_peer_tracking_count between 0 and 1000);

comment on column app.talent_intelligence_policy_versions.role_study_max_age_days is
  'PRO-760. Whole days a settled role study counts as current for its brief; after them the sweep requests another, and a failed study blocks the sweep for as long. Read when a study is requested.';
comment on column app.talent_intelligence_policy_versions.role_study_sample_limit is
  'PRO-760. The most people one role study asks the provider for, which is also the number its reservation is sized from. Fixed on the study when it begins.';
comment on column app.talent_intelligence_policy_versions.role_study_minimum_sample is
  'PRO-760. A study whose eligible sample is smaller than this many people ends thin: its counts are stored and marked. Read when the study is settled, from the version the study began under.';
comment on column app.talent_intelligence_policy_versions.role_study_feeder_minimum_people is
  'PRO-760. A previous employer that fewer sampled people came from is stored but never returned by a read. The limits keep it at 3 or more so no figure points at one or two people, and an employer with fewer than 3 is never stored. Read at every read.';
comment on column app.talent_intelligence_policy_versions.role_study_title_minimum_people is
  'PRO-760. A title family that fewer sampled people use is dropped when the study is settled. Read when the study is settled, from the version the study began under.';
comment on column app.talent_intelligence_policy_versions.role_study_minimum_companies is
  'PRO-760. When fewer companies than this qualify for the comparison set and the client size is known, the size range widens once. Read when the comparison set is chosen.';
comment on column app.talent_intelligence_policy_versions.role_study_size_range_percent is
  'PRO-760. The size range of the comparison set as a percentage of the client headcount H: from H times 100 divided by this to H times this divided by 100, so 300 is a third to three times. A widened range doubles it. Read when the comparison set is chosen.';
comment on column app.talent_intelligence_policy_versions.role_study_reserve_micro_usd_per_result is
  'PRO-760. What each person asked for holds against the talent intelligence cap until the cost is reported, in millionths of a US dollar. 9000 is $0.009: 0.03 credit at the credit price. The reservation is the sample limit times this. Read when a study begins.';
comment on column app.talent_intelligence_policy_versions.role_study_daily_limit_micro_usd is
  'PRO-760. The most role studies may hold and spend in one UTC day under the talent intelligence cap, in millionths of a US dollar. 15000000 is $15. 0 pauses studies. A study that would pass it waits for the next UTC day. Read when a study begins.';
comment on column app.talent_intelligence_policy_versions.role_study_peer_tracking_count is
  'PRO-760. How many of a settled study''s visible feeders that nobody tracks are asked to be tracked as peers. 0 asks none. Read when the study has run.';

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
    (36, 'tenure_much_longer_from_percent', 'integer', 200, 1000),
    (37, 'profile_refresh_stale_after_days', 'integer', 30, 730),
    (38, 'profile_refresh_min_interval_days', 'integer', 7, 365),
    (39, 'profile_refresh_not_found_retry_days', 'integer', 30, 365),
    (40, 'profile_refresh_reserve_micro_usd', 'integer', 100000, 5000000),
    (41, 'profile_refresh_daily_limit_micro_usd', 'integer', 0, 500000000),
    (42, 'role_study_max_age_days', 'integer', 7, 365),
    (43, 'role_study_sample_limit', 'integer', 30, 500),
    (44, 'role_study_minimum_sample', 'integer', 10, 500),
    (45, 'role_study_feeder_minimum_people', 'integer', 3, 50),
    (46, 'role_study_title_minimum_people', 'integer', 2, 50),
    (47, 'role_study_minimum_companies', 'integer', 1, 50),
    (48, 'role_study_size_range_percent', 'integer', 110, 2000),
    (49, 'role_study_reserve_micro_usd_per_result', 'integer', 1000, 100000),
    (50, 'role_study_daily_limit_micro_usd', 'integer', 0, 500000000),
    (51, 'role_study_peer_tracking_count', 'integer', 0, 25)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages. PRO-765 added the profile refresh stale age, minimum interval, not found wait, reserve and daily limit. PRO-760 added the role study age, sample limit, minimum sample, feeder and title minimums, minimum companies, size range, reserve per result, daily limit and peer count.';

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.role_talent_studies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  brief_fingerprint text not null,
  request_reason text not null,
  requested_by_member_id uuid,
  idempotency_key text not null,
  correlation_id uuid not null,
  status text not null default 'queued',
  result_code text,
  attempts smallint not null default 0,
  not_before timestamptz,
  policy_version_id uuid,
  comparison_market_company_ids uuid[],
  comparison_widened boolean,
  comparison_candidates_truncated boolean,
  size_basis text,
  industry_source text,
  client_headcount integer,
  function_key text,
  seniority_min text,
  seniority_max text,
  sample_limit smallint,
  reservation_id uuid,
  reserved_micro_usd bigint,
  credit_price_micro_usd bigint,
  credits_used_milli bigint,
  cost_micro_usd bigint,
  provider_row_count integer,
  dropped_count integer,
  sample_size integer,
  pool_estimate bigint,
  median_role_tenure_months smallint,
  role_tenure_sample_size integer,
  feeders_omitted integer,
  titles_omitted integer,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  dispatched_at timestamptz,
  settled_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint role_talent_studies_pkey primary key (id),
  constraint role_talent_studies_idempotency_key_key unique (idempotency_key),
  constraint role_talent_studies_role_fkey
    foreign key (role_id) references app.roles (id) on delete cascade,
  constraint role_talent_studies_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint role_talent_studies_policy_fkey
    foreign key (policy_version_id) references app.talent_intelligence_policy_versions (id)
    on delete restrict,
  constraint role_talent_studies_reservation_fkey
    foreign key (reservation_id) references app.talent_intelligence_spend_reservations (id)
    on delete restrict,
  constraint role_talent_studies_fingerprint_check check (brief_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint role_talent_studies_reason_check check (
    request_reason in ('first', 'brief_changed', 'aged', 'member')),
  constraint role_talent_studies_requester_check check (
    (request_reason = 'member') = (requested_by_member_id is not null)),
  constraint role_talent_studies_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint role_talent_studies_status_check check (
    status in ('queued', 'sampling', 'completed', 'thin', 'failed')),
  constraint role_talent_studies_result_code_check check (
    result_code in ('brief_not_ready', 'role_unavailable', 'brief_changed',
      'function_not_sampleable', 'no_comparison_companies', 'companies_unreadable', 'provider_failed',
      'payload_refused',
      'provider_ambiguous', 'interrupted', 'retries_exhausted')),
  constraint role_talent_studies_attempts_check check (attempts between 0 and 3),
  constraint role_talent_studies_comparison_check check (
    comparison_market_company_ids is null
    or (pg_catalog.array_ndims(comparison_market_company_ids) = 1
      and pg_catalog.cardinality(comparison_market_company_ids) between 1 and 50)),
  constraint role_talent_studies_size_basis_check check (
    size_basis in ('client_stage', 'client_market', 'unknown')),
  constraint role_talent_studies_industry_source_check check (
    industry_source in ('client', 'named', 'none')),
  constraint role_talent_studies_client_headcount_check check (
    client_headcount between 0 and 10000000),
  constraint role_talent_studies_function_check check (
    function_key is null
    or (private.talent_role_function_is_known(function_key) and function_key <> 'other')),
  constraint role_talent_studies_seniority_check check (
    (seniority_min is null) = (seniority_max is null)
    and (seniority_min is null
      or (pg_catalog.array_position(
          array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'],
          seniority_min) is not null
        and pg_catalog.array_position(
          array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'],
          seniority_max) is not null
        and pg_catalog.array_position(
          array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'],
          seniority_min)
        <= pg_catalog.array_position(
          array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'],
          seniority_max)))),
  constraint role_talent_studies_sample_limit_check check (sample_limit between 1 and 500),
  constraint role_talent_studies_reserve_check check (
    reserved_micro_usd between 1 and 1000000000),
  constraint role_talent_studies_price_check check (
    credit_price_micro_usd between 1 and 10000000),
  constraint role_talent_studies_credits_check check (credits_used_milli between 0 and 1000000),
  constraint role_talent_studies_cost_check check (cost_micro_usd between 0 and 1000000000),
  constraint role_talent_studies_counts_check check (
    provider_row_count between 0 and 500 and dropped_count between 0 and 500
    and sample_size between 0 and 500
    and (sample_size is null or sample_size + dropped_count = provider_row_count)),
  constraint role_talent_studies_pool_check check (
    pool_estimate between 0 and 9007199254740991),
  constraint role_talent_studies_tenure_check check (
    median_role_tenure_months between 0 and 1200
    and role_tenure_sample_size between 0 and 500
    and (role_tenure_sample_size is null or role_tenure_sample_size <= sample_size)
    and ((median_role_tenure_months is not null) = (coalesce(role_tenure_sample_size, 0) >= 1))),
  constraint role_talent_studies_omitted_check check (
    feeders_omitted >= 0 and titles_omitted >= 0),
  constraint role_talent_studies_lock_version_check check (lock_version >= 0),
  constraint role_talent_studies_state_check check (
    case
      when status = 'queued' then
        result_code is null and policy_version_id is null
        and comparison_market_company_ids is null and comparison_widened is null
        and comparison_candidates_truncated is null
        and size_basis is null and industry_source is null and client_headcount is null
        and function_key is null and seniority_min is null and sample_limit is null
        and reservation_id is null and reserved_micro_usd is null
        and credit_price_micro_usd is null and credits_used_milli is null
        and cost_micro_usd is null and dispatched_at is null and settled_at is null
        and provider_row_count is null and dropped_count is null and sample_size is null
        and pool_estimate is null and median_role_tenure_months is null
        and role_tenure_sample_size is null and feeders_omitted is null
        and titles_omitted is null
      when status = 'sampling' then
        result_code is null and policy_version_id is not null
        and comparison_market_company_ids is not null and comparison_widened is not null
        and comparison_candidates_truncated is not null
        and size_basis is not null and industry_source is not null
        and function_key is not null and seniority_min is not null and sample_limit is not null
        and reservation_id is not null and reserved_micro_usd is not null
        and credit_price_micro_usd is not null and credits_used_milli is null
        and cost_micro_usd is null and dispatched_at is not null and settled_at is null
        and provider_row_count is null and dropped_count is null and sample_size is null
        and pool_estimate is null and median_role_tenure_months is null
        and role_tenure_sample_size is null and feeders_omitted is null
        and titles_omitted is null
      when status in ('completed', 'thin') then
        result_code is null and policy_version_id is not null
        and comparison_market_company_ids is not null and comparison_widened is not null
        and comparison_candidates_truncated is not null
        and size_basis is not null and industry_source is not null
        and function_key is not null and seniority_min is not null and sample_limit is not null
        and reservation_id is not null and reserved_micro_usd is not null
        and credit_price_micro_usd is not null and cost_micro_usd is not null
        and dispatched_at is not null and settled_at is not null
        and provider_row_count is not null and dropped_count is not null
        and sample_size is not null and role_tenure_sample_size is not null
        and feeders_omitted is not null and titles_omitted is not null
      else
        result_code is not null and settled_at is not null
        and (reservation_id is not null) = (cost_micro_usd is not null)
        and (reservation_id is not null) = (dispatched_at is not null)
        and provider_row_count is null and dropped_count is null and sample_size is null
        and pool_estimate is null and median_role_tenure_months is null
        and role_tenure_sample_size is null and feeders_omitted is null
        and titles_omitted is null
    end)
);

comment on table app.role_talent_studies is
  'PRO-760. One request to study who holds a Role''s kind of job at companies like the client''s, the one paid Crustdata search it makes and the counts it found. queued is a request nobody has sent (not_before holds it back after a refusal or until the next UTC day), sampling a paid call whose reservation is held, completed and thin a settled sample (thin below the policy minimum), failed an end with a result code. A Role has at most one queued or sampling study. Written only by the role study doors. No personal data: it holds counts, the comparison companies and the settings the study ran under, never a person, a name, a profile or an identifier of anyone sampled.';
comment on column app.role_talent_studies.brief_fingerprint is
  'PRO-760. The fingerprint of the Role''s brief the study was requested for, a SHA-256 in hex that exists only in TypeScript; the caller passes it. A study answers for that brief only.';
comment on column app.role_talent_studies.request_reason is
  'PRO-760. first when the Role had no study, brief_changed when none was for this fingerprint, aged when the latest for it was older than the policy''s age, member when a Member asked.';
comment on column app.role_talent_studies.idempotency_key is
  'PRO-760. auto:<role id>:<fingerprint>:<UTC day> for the sweep and member:<member id>:<key> for a Member. A repeated key with the same request is the same study; with another request it is refused.';
comment on column app.role_talent_studies.attempts is
  'PRO-760. How many paid attempts were begun. A call the provider refused before any charge returns the study to queued with the attempt counted, and the third refusal ends it failed with retries_exhausted.';
comment on column app.role_talent_studies.not_before is
  'PRO-760. The earliest time a queued study may be claimed: after a provider refusal, or until the next UTC day when the daily share or the cap was reached.';
comment on column app.role_talent_studies.comparison_market_company_ids is
  'PRO-760. The market companies the search named, in the order the comparison set chose them, at most 50. Set when the study begins.';
comment on column app.role_talent_studies.comparison_widened is
  'PRO-760. True when fewer companies than the policy minimum qualified at the first size range and the range was doubled once.';
comment on column app.role_talent_studies.comparison_candidates_truncated is
  'PRO-760. True when more than 2000 tracked companies shared an industry with the client, so the candidates the comparison set was chosen from were the first 2000 by key and not all of them.';
comment on column app.role_talent_studies.size_basis is
  'PRO-760. Where the client size came from: client_stage (the brief''s stage), client_market (the client''s own market row) or unknown, in which case no size range applies.';
comment on column app.role_talent_studies.industry_source is
  'PRO-760. Where the industries of the comparison set came from: the client''s own market row, the industries of the companies the brief names, or none.';
comment on column app.role_talent_studies.sample_limit is
  'PRO-760. The most people the search asked for, fixed from the policy when the study began.';
comment on column app.role_talent_studies.reservation_id is
  'PRO-760. The ledger reservation of the paid attempt, set exactly while the study holds or has settled one. A refused attempt''s reservation is not_sent and stays in the ledger under its key.';
comment on column app.role_talent_studies.credit_price_micro_usd is
  'PRO-760. The policy''s Crustdata credit price when the attempt began, so a later change does not reprice it.';
comment on column app.role_talent_studies.credits_used_milli is
  'PRO-760. The credits Crustdata reported for the call, null when it reported none and the cost is the reserve as an estimate.';
comment on column app.role_talent_studies.provider_row_count is
  'PRO-760. How many rows the provider returned. The sample size and the dropped count add up to it.';
comment on column app.role_talent_studies.dropped_count is
  'PRO-760. How many returned rows were not counted: no current job at a company of the set with the Role''s function and seniority together.';
comment on column app.role_talent_studies.sample_size is
  'PRO-760. How many returned rows counted. Every median here is kept with the number of people it is over.';
comment on column app.role_talent_studies.pool_estimate is
  'PRO-760. The total count the provider reported for the search, an estimate of how many people match; null when it reported none, never invented.';
comment on column app.role_talent_studies.median_role_tenure_months is
  'PRO-760. The median whole months the sampled people have held the current job, over role_tenure_sample_size people. Null when no sampled person has a usable start.';
comment on column app.role_talent_studies.feeders_omitted is
  'PRO-760. How many previous employers were not stored: those with fewer than three people, the floor below which an employer would point at one or two people, and those beyond the 500 kept.';
comment on column app.role_talent_studies.titles_omitted is
  'PRO-760. How many title families at or above the minimum beyond the 200 kept were not stored.';

create unique index role_talent_studies_active_key
  on app.role_talent_studies (role_id)
  where status in ('queued', 'sampling');
create index role_talent_studies_role_fingerprint_idx
  on app.role_talent_studies (role_id, brief_fingerprint, settled_at desc)
  where status in ('completed', 'thin', 'failed');
create index role_talent_studies_role_settled_idx
  on app.role_talent_studies (role_id, settled_at desc)
  where status in ('completed', 'thin');
create index role_talent_studies_due_idx
  on app.role_talent_studies ((request_reason <> 'member'), requested_at, id)
  where status = 'queued';
create index role_talent_studies_sampling_idx
  on app.role_talent_studies (dispatched_at, id)
  where status = 'sampling';

create table app.role_talent_study_feeders (
  study_id uuid not null,
  rank smallint not null,
  employer_key text not null,
  provider_company_id text,
  market_company_id uuid,
  company_name text not null,
  people_count integer not null,
  share_bp integer not null,
  median_tenure_months smallint,
  tenure_sample_size integer not null,
  early_joiner_count integer not null,
  early_joiner_known_count integer not null,
  constraint role_talent_study_feeders_pkey primary key (study_id, rank),
  constraint role_talent_study_feeders_employer_key_key unique (study_id, employer_key),
  constraint role_talent_study_feeders_study_fkey
    foreign key (study_id) references app.role_talent_studies (id) on delete cascade,
  constraint role_talent_study_feeders_market_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete set null,
  constraint role_talent_study_feeders_rank_check check (rank between 1 and 500),
  constraint role_talent_study_feeders_key_check check (
    employer_key ~ '^crust:[1-9][0-9]{0,18}$'
    or (employer_key like 'name:%' and pg_catalog.char_length(employer_key) between 6 and 305)),
  constraint role_talent_study_feeders_provider_id_check check (
    (provider_company_id is null) = (employer_key !~ '^crust:')
    and (provider_company_id is null
      or (provider_company_id ~ '^[1-9][0-9]{0,18}$'
        and employer_key = 'crust:' || provider_company_id))),
  constraint role_talent_study_feeders_name_check check (
    company_name = pg_catalog.btrim(company_name)
    and pg_catalog.char_length(company_name) between 1 and 300),
  constraint role_talent_study_feeders_people_check check (people_count >= 3),
  constraint role_talent_study_feeders_share_check check (share_bp between 0 and 10000),
  constraint role_talent_study_feeders_tenure_check check (
    median_tenure_months between 0 and 1200
    and tenure_sample_size between 0 and people_count
    and ((median_tenure_months is null) = (tenure_sample_size = 0))),
  constraint role_talent_study_feeders_early_check check (
    early_joiner_count >= 0 and early_joiner_count <= early_joiner_known_count
    and early_joiner_known_count <= people_count)
);

comment on table app.role_talent_study_feeders is
  'PRO-760. For one settled study, a previous employer of the sampled people and how many came from there: the count, the share in basis points of the sample, the median whole months those people spent there (over tenure_sample_size people) and how many of them joined their current company early. Stored only at three people or more, the hard floor, and returned only at or above the policy''s feeder minimum, so no figure points at one or two people and no row holds one. No personal data: counts of an employer, never a person.';
comment on column app.role_talent_study_feeders.employer_key is
  'PRO-760. crust:<provider company id> when the past job carried one, else name:<the folded name>. One company seen both ways appears twice.';
comment on column app.role_talent_study_feeders.market_company_id is
  'PRO-760. The market company of the provider id when the study was settled; null for a name-only employer and for one Provena did not know. A read of the peers looks the company up again.';
comment on column app.role_talent_study_feeders.share_bp is
  'PRO-760. The floor of people_count times 10000 divided by the study''s sample size.';
comment on column app.role_talent_study_feeders.early_joiner_known_count is
  'PRO-760. How many of the people had an answer to whether they joined their current company early: a yes or a no. The rest are unknown, not counted as no.';

create table app.role_title_families (
  study_id uuid not null,
  ordinal smallint not null,
  normalized_title text,
  title text not null,
  people_count integer not null,
  constraint role_title_families_pkey primary key (study_id, ordinal),
  constraint role_title_families_study_fkey
    foreign key (study_id) references app.role_talent_studies (id) on delete cascade,
  constraint role_title_families_ordinal_check check (ordinal between 1 and 200),
  constraint role_title_families_normalized_check check (
    normalized_title is null
    or (normalized_title = pg_catalog.btrim(normalized_title)
      and pg_catalog.char_length(normalized_title) between 1 and 200)),
  constraint role_title_families_title_check check (
    title = pg_catalog.btrim(title) and pg_catalog.char_length(title) between 1 and 200),
  constraint role_title_families_people_check check (people_count >= 2)
);

comment on table app.role_title_families is
  'PRO-760. For one settled study, a title the sampled people use for the Role, the count of people who use it and the provider''s normalised title it is grouped under (null when the provider sent none or was not confident). Titles used by fewer people than the policy minimum are dropped before they are stored. No personal data: counts of a title, never a person.';
comment on column app.role_title_families.title is
  'PRO-760. The most frequent written form of the title among the people who use it, ignoring case and spacing.';

create unique index role_title_families_key
  on app.role_title_families (study_id, (coalesce(normalized_title, '')), title);

create table app.role_talent_study_cursors (
  walk text not null,
  after_role_id uuid,
  laps_completed bigint not null default 0,
  last_lap_completed_at timestamptz,
  scanned_total bigint not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_talent_study_cursors_pkey primary key (walk),
  constraint role_talent_study_cursors_walk_check check (walk in ('role_sweep')),
  constraint role_talent_study_cursors_counts_check check (
    laps_completed >= 0 and scanned_total >= 0),
  constraint role_talent_study_cursors_lap_check check (
    (laps_completed = 0) = (last_lap_completed_at is null))
);

comment on table app.role_talent_study_cursors is
  'PRO-760. Where the sweep that asks which Roles need a study has got to, by Role key, so a walk over more Roles than one run reads resumes where it stopped instead of starting again. One row per walk. No personal data.';
comment on column app.role_talent_study_cursors.after_role_id is
  'PRO-760. The last Role key the walk read; null at the start of a lap. A Role that was deleted since is no problem: the walk reads keys greater than it.';

insert into app.role_talent_study_cursors (walk) values ('role_sweep');

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'role_talent_studies', 'role_talent_study_feeders', 'role_title_families',
    'role_talent_study_cursors'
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
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a Role may be studied: it is not archived and its Company is active and not archived. The sweep
-- studies active Roles only; a Member may ask about any Role in scope.
create function private.role_talent_study_role_in_scope(p_role_id uuid, p_active_only boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select true
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and (not p_active_only or role_row.status = 'active'::app.role_status)), false);
$function$;

-- Whether a JSON value is an object with exactly these keys.
create function private.role_talent_study_keys_are(p_value jsonb, p_keys text[])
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

-- Whether a JSON value is a whole number between two bounds, or null when that is allowed.
create function private.role_talent_study_int_in(
  p_value jsonb,
  p_minimum numeric,
  p_maximum numeric,
  p_nullable boolean
)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  number_value numeric;
begin
  if p_value is null then
    return false;
  end if;
  if pg_catalog.jsonb_typeof(p_value) = 'null' then
    return coalesce(p_nullable, false);
  end if;
  if pg_catalog.jsonb_typeof(p_value) <> 'number' then
    return false;
  end if;
  number_value := (p_value #>> '{}')::numeric;
  return number_value = pg_catalog.trunc(number_value)
    and number_value between p_minimum and p_maximum;
exception
  when data_exception then
    return false;
end
$function$;

-- Whether a JSON value is a trimmed string of 1 to a maximum number of characters, or null when allowed.
create function private.role_talent_study_text_in(p_value jsonb, p_maximum integer, p_nullable boolean)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case pg_catalog.jsonb_typeof(p_value)
    when 'string' then
      (p_value #>> '{}') = pg_catalog.btrim(p_value #>> '{}')
      and pg_catalog.char_length(p_value #>> '{}') between 1 and p_maximum
    when 'null' then coalesce(p_nullable, false)
    else false
  end;
$function$;

-- Whether a sampled answer is exactly the counts the worker builds, with every bound, relation and order the
-- tables rely on. It never raises: an answer it cannot read is not valid. The title minimum is the one of the
-- policy version the study began under.
create function private.role_talent_study_result_is_valid(p_result jsonb, p_title_minimum integer)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  sample_size integer;
  feeder_item record;
  title_item record;
  item jsonb;
  count_value integer;
  entry_key text;
  previous_count integer;
  previous_key text;
  seen_keys text[] := '{}';
  seen_titles text[] := '{}';
  title_total bigint := 0;
begin
  if p_result is null or p_title_minimum is null
    or not private.role_talent_study_keys_are(p_result, array[
      'providerRowCount', 'droppedCount', 'sampleSize', 'poolEstimate', 'medianRoleTenureMonths',
      'roleTenureSampleSize', 'feeders', 'feedersOmitted', 'titles', 'titlesOmitted'])
  then
    return false;
  end if;
  if not private.role_talent_study_int_in(p_result -> 'providerRowCount', 0, 500, false)
    or not private.role_talent_study_int_in(p_result -> 'droppedCount', 0, 500, false)
    or not private.role_talent_study_int_in(p_result -> 'sampleSize', 0, 500, false)
    or not private.role_talent_study_int_in(p_result -> 'poolEstimate', 0, 9007199254740991, true)
    or not private.role_talent_study_int_in(p_result -> 'medianRoleTenureMonths', 0, 1200, true)
    or not private.role_talent_study_int_in(p_result -> 'roleTenureSampleSize', 0, 500, false)
    or not private.role_talent_study_int_in(p_result -> 'feedersOmitted', 0, 1000000, false)
    or not private.role_talent_study_int_in(p_result -> 'titlesOmitted', 0, 1000000, false)
    or pg_catalog.jsonb_typeof(p_result -> 'feeders') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_result -> 'titles') is distinct from 'array'
  then
    return false;
  end if;

  sample_size := (p_result ->> 'sampleSize')::numeric::integer;
  if sample_size + (p_result ->> 'droppedCount')::numeric::integer
      is distinct from (p_result ->> 'providerRowCount')::numeric::integer
    or (p_result ->> 'roleTenureSampleSize')::numeric::integer > sample_size
    or (pg_catalog.jsonb_typeof(p_result -> 'medianRoleTenureMonths') = 'number')
      is distinct from ((p_result ->> 'roleTenureSampleSize')::numeric::integer >= 1)
    or pg_catalog.jsonb_array_length(p_result -> 'feeders') > 500
    or pg_catalog.jsonb_array_length(p_result -> 'titles') > 200
    or (sample_size = 0 and (pg_catalog.jsonb_array_length(p_result -> 'feeders') > 0
      or pg_catalog.jsonb_array_length(p_result -> 'titles') > 0))
  then
    return false;
  end if;

  for feeder_item in
    select element.value as item_value, element.position as item_position
    from pg_catalog.jsonb_array_elements(p_result -> 'feeders')
      with ordinality as element (value, position)
  loop
    item := feeder_item.item_value;
    if not private.role_talent_study_keys_are(item, array[
        'rank', 'employerKey', 'providerCompanyId', 'companyName', 'peopleCount', 'shareBp',
        'medianTenureMonths', 'tenureSampleSize', 'earlyJoinerCount', 'earlyJoinerKnownCount'])
    then
      return false;
    end if;
    if not private.role_talent_study_int_in(item -> 'rank', 1, 500, false)
      or not private.role_talent_study_int_in(item -> 'peopleCount', 3, 500, false)
      or not private.role_talent_study_int_in(item -> 'shareBp', 0, 10000, false)
      or not private.role_talent_study_int_in(item -> 'medianTenureMonths', 0, 1200, true)
      or not private.role_talent_study_int_in(item -> 'tenureSampleSize', 0, 500, false)
      or not private.role_talent_study_int_in(item -> 'earlyJoinerCount', 0, 500, false)
      or not private.role_talent_study_int_in(item -> 'earlyJoinerKnownCount', 0, 500, false)
      or not private.role_talent_study_text_in(item -> 'employerKey', 400, false)
      or not private.role_talent_study_text_in(item -> 'companyName', 300, false)
      or not private.role_talent_study_text_in(item -> 'providerCompanyId', 19, true)
    then
      return false;
    end if;
    count_value := (item ->> 'peopleCount')::numeric::integer;
    entry_key := item ->> 'employerKey';
    if (item ->> 'rank')::numeric <> feeder_item.item_position
      or count_value > sample_size
      or (item ->> 'shareBp')::numeric::integer <> (count_value * 10000) / sample_size
      or (entry_key !~ '^crust:[1-9][0-9]{0,18}$'
        and not (entry_key like 'name:%' and pg_catalog.char_length(entry_key) between 6 and 305))
      or (item -> 'providerCompanyId' = 'null'::jsonb) is distinct from (entry_key !~ '^crust:')
      or (item -> 'providerCompanyId' <> 'null'::jsonb
        and ((item ->> 'providerCompanyId') !~ '^[1-9][0-9]{0,18}$'
          or entry_key <> 'crust:' || (item ->> 'providerCompanyId')))
      or (item ->> 'tenureSampleSize')::numeric > count_value
      or (item -> 'medianTenureMonths' = 'null'::jsonb)
        is distinct from ((item ->> 'tenureSampleSize')::numeric = 0)
      or (item ->> 'earlyJoinerCount')::numeric > (item ->> 'earlyJoinerKnownCount')::numeric
      or (item ->> 'earlyJoinerKnownCount')::numeric > count_value
      or entry_key = any (seen_keys)
      or (previous_count is not null
        and (count_value > previous_count
          or (count_value = previous_count
            and not (previous_key collate pg_catalog."C" < entry_key collate pg_catalog."C"))))
    then
      return false;
    end if;
    seen_keys := seen_keys || entry_key;
    previous_count := count_value;
    previous_key := entry_key;
  end loop;

  previous_count := null;
  for title_item in
    select element.value as item_value
    from pg_catalog.jsonb_array_elements(p_result -> 'titles') as element (value)
  loop
    item := title_item.item_value;
    if not private.role_talent_study_keys_are(item, array['normalizedTitle', 'title', 'peopleCount']) then
      return false;
    end if;
    if not private.role_talent_study_text_in(item -> 'normalizedTitle', 200, true)
      or not private.role_talent_study_text_in(item -> 'title', 200, false)
      or not private.role_talent_study_int_in(item -> 'peopleCount', greatest(2, p_title_minimum), 500, false)
    then
      return false;
    end if;
    count_value := (item ->> 'peopleCount')::numeric::integer;
    entry_key := coalesce(item ->> 'normalizedTitle', '') || E'\x01' || (item ->> 'title');
    if count_value > sample_size or entry_key = any (seen_titles)
      or (previous_count is not null and count_value > previous_count)
    then
      return false;
    end if;
    seen_titles := seen_titles || entry_key;
    previous_count := count_value;
    title_total := title_total + count_value;
  end loop;
  return title_total <= sample_size;
exception
  when data_exception then
    return false;
end
$function$;

-- A market company as the study's read door gives it: its key, its Crustdata id, its headcount, its industry
-- labels as the tracker compares them (trimmed of spaces, lower-cased, never empty, once each, the first 100
-- of at most 200 characters in key order) and whether it is tracked. No name, domain or any other column.
create function private.role_talent_study_company_json(p_company app.market_companies)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'marketCompanyId', p_company.id,
    'crustCompanyId', p_company.crust_company_id,
    'headcount', p_company.latest_headcount,
    'industryKeys', coalesce((
      select pg_catalog.jsonb_agg(bounded_row.key order by bounded_row.key)
      from (
        select distinct key_row.key
        from (
          select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
          from pg_catalog.unnest(p_company.industries) as label_row (label)
        ) as key_row
        where key_row.key is not null and pg_catalog.char_length(key_row.key) <= 200
        order by key_row.key
        limit 100
      ) as bounded_row), '[]'::pg_catalog.jsonb),
    'trackingStatus', p_company.tracking_status);
$function$;

-- The policy settings a study reads, by column name, and the number of the version. The same shape from the
-- claim and from begin, which pins the version the study then runs under.
create function private.role_talent_study_settings_json(p_policy app.talent_intelligence_policy_versions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'policyVersion', p_policy.version_number,
    'role_study_max_age_days', p_policy.role_study_max_age_days,
    'role_study_sample_limit', p_policy.role_study_sample_limit,
    'role_study_minimum_sample', p_policy.role_study_minimum_sample,
    'role_study_feeder_minimum_people', p_policy.role_study_feeder_minimum_people,
    'role_study_title_minimum_people', p_policy.role_study_title_minimum_people,
    'role_study_minimum_companies', p_policy.role_study_minimum_companies,
    'role_study_size_range_percent', p_policy.role_study_size_range_percent,
    'role_study_reserve_micro_usd_per_result', p_policy.role_study_reserve_micro_usd_per_result,
    'role_study_daily_limit_micro_usd', p_policy.role_study_daily_limit_micro_usd,
    'role_study_peer_tracking_count', p_policy.role_study_peer_tracking_count);
$function$;

-- A settled study as a reader sees it: the quality, when it ran, whether it was widened, the sample size, the
-- medians with their sizes, the feeders at or above the larger of the setting and three (by rank) with the
-- number below it, and the title families. Never the reservation, the cost, the key, the Member or the ids
-- of the comparison companies.
create function private.role_talent_study_json(p_study app.role_talent_studies, p_feeder_minimum integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'studyId', p_study.id,
    'roleId', p_study.role_id,
    'quality', case p_study.status when 'thin' then 'thin' else 'usable' end,
    'briefFingerprint', p_study.brief_fingerprint,
    'ranAt', private.enrichment_timestamp(p_study.settled_at),
    'widened', p_study.comparison_widened,
    'sizeBasis', p_study.size_basis,
    'industrySource', p_study.industry_source,
    'comparisonCompanyCount', pg_catalog.cardinality(p_study.comparison_market_company_ids),
    'sampleSize', p_study.sample_size,
    'poolEstimate', p_study.pool_estimate,
    'medianRoleTenureMonths', p_study.median_role_tenure_months,
    'roleTenureSampleSize', p_study.role_tenure_sample_size,
    'feeders', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', feeder_row.rank,
          'providerCompanyId', feeder_row.provider_company_id,
          'marketCompanyId', feeder_row.market_company_id,
          'companyName', feeder_row.company_name,
          'peopleCount', feeder_row.people_count,
          'shareBp', feeder_row.share_bp,
          'medianTenureMonths', feeder_row.median_tenure_months,
          'tenureSampleSize', feeder_row.tenure_sample_size,
          'earlyJoinerCount', feeder_row.early_joiner_count,
          'earlyJoinerKnownCount', feeder_row.early_joiner_known_count)
        order by feeder_row.rank)
      from app.role_talent_study_feeders as feeder_row
      where feeder_row.study_id = p_study.id
        and feeder_row.people_count >= greatest(p_feeder_minimum, 3)), '[]'::pg_catalog.jsonb),
    'hiddenFeederCount', (
      select pg_catalog.count(*)
      from app.role_talent_study_feeders as feeder_row
      where feeder_row.study_id = p_study.id
        and feeder_row.people_count < greatest(p_feeder_minimum, 3))
      + coalesce(p_study.feeders_omitted, 0),
    'titles', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'normalizedTitle', title_row.normalized_title,
          'title', title_row.title,
          'peopleCount', title_row.people_count)
        order by title_row.ordinal)
      from app.role_title_families as title_row
      where title_row.study_id = p_study.id), '[]'::pg_catalog.jsonb));
$function$;

-- The one place a study is requested, under the Role's advisory key: the replay of the key, the Role's
-- active study, then the rule. A Role with no study is requested as first; no study for this fingerprint as
-- brief_changed; a settled completed or thin study of it younger than the policy's age is already_current
-- and an older one aged; a failed one younger than the age is recently_failed for the worker and is
-- retried for a Member, older is aged. A Member's request is recorded as member whatever made it due.
-- With p_emit_event the outbox row that wakes the worker is written in the same transaction.
create function private.queue_role_talent_study(
  p_role_id uuid,
  p_fingerprint text,
  p_member_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_emit_event boolean
)
returns table (outcome text, study_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  policy_record app.talent_intelligence_policy_versions%rowtype;
  existing_record app.role_talent_studies%rowtype;
  active_record app.role_talent_studies%rowtype;
  latest_record app.role_talent_studies%rowtype;
  reason_value text;
  company_id_value uuid;
  new_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('role-talent-study:' || p_role_id::text, 0));

  select study_row.* into existing_record
  from app.role_talent_studies as study_row
  where study_row.idempotency_key = p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.role_id = p_role_id and existing_record.brief_fingerprint = p_fingerprint
      and existing_record.requested_by_member_id is not distinct from p_member_id
    then
      return query select 'requested'::text, existing_record.id, existing_record.request_reason;
    else
      return query select 'idempotency_conflict'::text, null::uuid, null::text;
    end if;
    return;
  end if;

  select study_row.* into active_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.status in ('queued', 'sampling');
  if active_record.id is not null then
    return query select 'already_active'::text, active_record.id, null::text;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  select study_row.* into latest_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.brief_fingerprint = p_fingerprint
    and study_row.status in ('completed', 'thin', 'failed')
  order by study_row.settled_at desc, study_row.id desc
  limit 1;
  if latest_record.id is null then
    reason_value := case
      when exists (
        select 1 from app.role_talent_studies as study_row where study_row.role_id = p_role_id)
      then 'brief_changed' else 'first' end;
  elsif latest_record.settled_at > now_ts
    - pg_catalog.make_interval(days => policy_record.role_study_max_age_days)
  then
    if latest_record.status in ('completed', 'thin') then
      return query select 'already_current'::text, latest_record.id, null::text;
      return;
    end if;
    if p_member_id is null then
      return query select 'recently_failed'::text, latest_record.id, null::text;
      return;
    end if;
    reason_value := 'member';
  else
    reason_value := 'aged';
  end if;
  if p_member_id is not null then
    reason_value := 'member';
  end if;

  begin
    insert into app.role_talent_studies (
      id, role_id, brief_fingerprint, request_reason, requested_by_member_id, idempotency_key,
      correlation_id
    ) values (
      new_id, p_role_id, p_fingerprint, reason_value, p_member_id, p_idempotency_key,
      p_correlation_id);
    if p_emit_event then
      select role_row.company_id into company_id_value
      from app.roles as role_row where role_row.id = p_role_id;
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id
      ) values (
        outbox_id, 'role_talent_study', new_id, 'provena/role-talent-study.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', outbox_id,
          'companyId', company_id_value,
          'roleId', p_role_id,
          'candidacyId', null,
          'recordId', new_id),
        1, 'role-talent-study.requested.v1:' || new_id::text, p_correlation_id);
    end if;
  exception when unique_violation then
    select study_row.* into existing_record
    from app.role_talent_studies as study_row
    where study_row.idempotency_key = p_idempotency_key;
    if existing_record.id is not null then
      if existing_record.role_id = p_role_id and existing_record.brief_fingerprint = p_fingerprint
        and existing_record.requested_by_member_id is not distinct from p_member_id
      then
        return query select 'requested'::text, existing_record.id, existing_record.request_reason;
      else
        return query select 'idempotency_conflict'::text, null::uuid, null::text;
      end if;
    else
      return query select 'already_active'::text, study_row.id, null::text
      from app.role_talent_studies as study_row
      where study_row.role_id = p_role_id and study_row.status in ('queued', 'sampling');
    end if;
    return;
  end;
  return query select 'requested'::text, new_id, reason_value;
end
$function$;

-- Ends the paid calls a crash left behind: up to a hundred sampling studies that have been sampling for 15
-- minutes or more are taken, oldest first and skipping a row another transaction holds, and each one's
-- reservation is settled at its reserve as an estimate (cost_reported false). The study ends failed with
-- interrupted, charged that reserve, and is never sent again. A reservation that timed out meanwhile is
-- settled late, which charges the cost the same way; any other answer is a fault and raises. Returns how
-- many it ended.
create function private.role_talent_study_settle_interrupted(p_now timestamptz)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  stale_record app.role_talent_studies%rowtype;
  settled_outcome text;
  interrupted integer := 0;
begin
  for stale_record in
    select study_row.*
    from app.role_talent_studies as study_row
    where study_row.status = 'sampling'
      and study_row.dispatched_at <= p_now - pg_catalog.make_interval(mins => 15)
    order by study_row.dispatched_at, study_row.id
    limit 100
    for update skip locked
  loop
    select settle_row.outcome into settled_outcome
    from private.settle_talent_intelligence_spend(
      stale_record.reservation_id, 'settled', stale_record.reserved_micro_usd, false) as settle_row;
    if settled_outcome is distinct from 'settled' and settled_outcome is distinct from 'late_settled'
    then
      raise exception using errcode = '55000',
        message = 'A role study reservation did not settle.';
    end if;
    update app.role_talent_studies as study_row set
      status = 'failed',
      result_code = 'interrupted',
      credits_used_milli = null,
      cost_micro_usd = stale_record.reserved_micro_usd,
      settled_at = p_now,
      updated_at = p_now,
      lock_version = study_row.lock_version + 1
    where study_row.id = stale_record.id;
    interrupted := interrupted + 1;
  end loop;
  return interrupted;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Web doors
-- ---------------------------------------------------------------------------

-- A Member asks for a study of a Role. Checks, in order: the active Member pair, the request's shape (a Role,
-- a fingerprint of 64 hex digits, a correlation id and a key of 1 to 128 characters; the key is namespaced by
-- the Member), the Role (any Role that is not archived in an active Company), then
-- private.queue_role_talent_study with the Member, which also writes the event that wakes the worker. A
-- failed study within the age does not block a Member.
-- Outcomes: requested, already_active, already_current, role_not_found, idempotency_conflict,
-- invalid_request, actor_forbidden.
create function private.request_role_talent_study_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_brief_fingerprint text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (outcome text, study_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text;
    return;
  end if;
  if p_role_id is null or p_correlation_id is null or p_brief_fingerprint is null
    or p_brief_fingerprint !~ '^[0-9a-f]{64}$'
    or p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 128
  then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;
  if not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::uuid, null::text;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_role_talent_study(
    p_role_id, p_brief_fingerprint, p_actor_member_id,
    'member:' || p_actor_member_id::text || ':' || p_idempotency_key, p_correlation_id, true
  ) as queue_row;
  return query select queued.outcome, queued.study_id, queued.reason;
end
$function$;

-- What an active Member sees of a Role's study: the latest usable study (completed or thin, by the time it
-- settled) with its feeders at or above the current minimum and its title families, or null; and the study
-- that is queued or sampling now, or null. A failed study is never the study, so a failure leaves the
-- previous one in place. Checks the active Member pair, then the Role as the request door does. Any active
-- Member may read: a study holds counts about the market and nothing of a client beyond the Role's own,
-- as the brief does. Takes no lock and writes nothing.
-- Outcomes: loaded, role_not_found, actor_forbidden.
create function private.load_role_talent_study_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, study_json jsonb, active_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  study_record app.role_talent_studies%rowtype;
  active_record app.role_talent_studies%rowtype;
  feeder_minimum integer;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if p_role_id is null or not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  feeder_minimum := (private.current_talent_intelligence_policy()).role_study_feeder_minimum_people;
  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.status in ('completed', 'thin')
  order by study_row.settled_at desc, study_row.id desc
  limit 1;
  select study_row.* into active_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.status in ('queued', 'sampling');
  return query select 'loaded'::text,
    case when study_record.id is not null
      then private.role_talent_study_json(study_record, feeder_minimum) end,
    case when active_record.id is not null then pg_catalog.jsonb_build_object(
      'studyId', active_record.id, 'status', active_record.status,
      'requestedAt', private.enrichment_timestamp(active_record.requested_at)) end;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors
-- ---------------------------------------------------------------------------

-- The sweep asks for a study of one Role. Checks the shape (a Role, a fingerprint of 64 hex digits, a key of 1
-- to 160 characters and a correlation id), then that the Role is active in an active Company, then
-- private.queue_role_talent_study with no Member and no event. The caller computes the fingerprint of the
-- Role's brief, which exists only in TypeScript, and passes the Role's id, the fingerprint and the UTC day
-- as the key.
-- Outcomes: requested, already_active, already_current, recently_failed, role_not_found,
-- idempotency_conflict, invalid_request.
create function private.request_role_talent_study(
  p_role_id uuid,
  p_brief_fingerprint text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (outcome text, study_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
begin
  if p_role_id is null or p_correlation_id is null or p_brief_fingerprint is null
    or p_brief_fingerprint !~ '^[0-9a-f]{64}$'
    or p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 160
  then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;
  if not private.role_talent_study_role_in_scope(p_role_id, true) then
    return query select 'role_not_found'::text, null::uuid, null::text;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_role_talent_study(
    p_role_id, p_brief_fingerprint, null, 'auto:' || p_idempotency_key, p_correlation_id, false
  ) as queue_row;
  return query select queued.outcome, queued.study_id, queued.reason;
end
$function$;

-- The next window of Roles the sweep looks at, from the cursor kept in the database. The window is the next
-- p_scan_limit Roles by key, taken before anything is joined or filtered, so a run costs what it reads and
-- never what the table holds; the Roles in it that are active, in an active Company and have no queued or
-- sampling study are returned, and the cursor moves to the last key read, or back to the start once a window
-- is shorter than the limit (a lap). A walk another run holds is busy and reads nothing. The caller asks for
-- a study of each Role returned.
-- Outcomes: listed (with the keys, how many Roles the window read and whether the lap ended), busy,
-- invalid_request.
create function private.walk_role_talent_study_roles(p_scan_limit integer)
returns table (outcome text, role_ids uuid[], scanned_count integer, finished boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  cursor_after uuid;
  window_ids uuid[];
  window_size integer;
  last_scanned uuid;
  finished_value boolean;
  listed_ids uuid[];
begin
  if p_scan_limit is null or p_scan_limit not between 1 and 200 then
    return query select 'invalid_request'::text, null::uuid[], null::integer, null::boolean;
    return;
  end if;
  select cursor_row.after_role_id into cursor_after
  from app.role_talent_study_cursors as cursor_row
  where cursor_row.walk = 'role_sweep'
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::uuid[], null::integer, null::boolean;
    return;
  end if;

  window_ids := array(
    select role_row.id
    from app.roles as role_row
    where role_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)
    order by role_row.id
    limit p_scan_limit);
  window_size := pg_catalog.cardinality(window_ids);
  last_scanned := window_ids[window_size];
  finished_value := window_size < p_scan_limit;

  listed_ids := array(
    select role_row.id
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = any (window_ids)
      and role_row.archived_at is null
      and role_row.status = 'active'::app.role_status
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
      and not exists (
        select 1 from app.role_talent_studies as study_row
        where study_row.role_id = role_row.id and study_row.status in ('queued', 'sampling'))
    order by role_row.id);

  update app.role_talent_study_cursors as cursor_row set
    after_role_id = case when finished_value then null else last_scanned end,
    laps_completed = cursor_row.laps_completed + case when finished_value then 1 else 0 end,
    last_lap_completed_at = case when finished_value then now_ts
      else cursor_row.last_lap_completed_at end,
    scanned_total = cursor_row.scanned_total + window_size,
    updated_at = now_ts
  where cursor_row.walk = 'role_sweep';

  return query select 'listed'::text, listed_ids, window_size, finished_value;
end
$function$;

-- Ends the studies a crash left behind, then names one study to run. With an id it names that study when it
-- is queued and due (claimed), else says why not: sampling (busy), queued with a not_before in the future
-- (not_due), or no such study or one that already settled (not_found). Without an id it names the next due
-- queued study that is not excluded, a Member's first and then the oldest, read through the index that holds
-- that order; none is empty. A claimed study comes with the policy's settings by column name and the number
-- of the version. The claim changes nothing about the study itself: the begin door does.
-- Outcomes: claimed, empty, busy, not_due, not_found, invalid_request.
create function private.claim_role_talent_study(p_study_id uuid, p_excluded uuid[])
returns table (
  outcome text,
  study_id uuid,
  role_id uuid,
  brief_fingerprint text,
  settings_json jsonb,
  interrupted_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  interrupted integer;
  study_record app.role_talent_studies%rowtype;
begin
  if p_excluded is null
    or (pg_catalog.cardinality(p_excluded) > 0
      and pg_catalog.array_ndims(p_excluded) is distinct from 1)
    or pg_catalog.cardinality(p_excluded) > 500
    or exists (
      select 1 from pg_catalog.unnest(p_excluded) as excluded_row (id)
      where excluded_row.id is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::text, null::jsonb,
      null::integer;
    return;
  end if;

  interrupted := private.role_talent_study_settle_interrupted(now_ts);

  if p_study_id is not null then
    select study_row.* into study_record
    from app.role_talent_studies as study_row
    where study_row.id = p_study_id;
    if study_record.id is null or study_record.status not in ('queued', 'sampling') then
      return query select 'not_found'::text, null::uuid, null::uuid, null::text, null::jsonb,
        interrupted;
      return;
    end if;
    if study_record.status = 'sampling' then
      return query select 'busy'::text, null::uuid, null::uuid, null::text, null::jsonb, interrupted;
      return;
    end if;
    if study_record.not_before is not null and study_record.not_before > now_ts then
      return query select 'not_due'::text, null::uuid, null::uuid, null::text, null::jsonb,
        interrupted;
      return;
    end if;
  else
    select study_row.* into study_record
    from app.role_talent_studies as study_row
    where study_row.status = 'queued'
      and (study_row.not_before is null or study_row.not_before <= now_ts)
      and not (study_row.id = any (p_excluded))
    order by (study_row.request_reason <> 'member'), study_row.requested_at, study_row.id
    limit 1;
    if study_record.id is null then
      return query select 'empty'::text, null::uuid, null::uuid, null::text, null::jsonb, interrupted;
      return;
    end if;
  end if;

  return query select 'claimed'::text, study_record.id, study_record.role_id,
    study_record.brief_fingerprint,
    private.role_talent_study_settings_json(private.current_talent_intelligence_policy()),
    interrupted;
end
$function$;

-- The market companies a study's comparison set is chosen from, for a queued study, in one read. The client's
-- own market row is found by its domain. Each text the brief names for the Role is resolved to a market
-- company, tracked or dormant, by an exact domain identifier when the text is a valid domain, else by an
-- exact name (trimmed, lower-cased) that exactly one company has; a text that matches none or several is
-- counted in unresolvedNamedCount and never guessed. The candidates are tracked companies with a Crustdata id
-- and a headcount that share an industry label (trimmed, lower-cased) with the client's own row, or with the
-- named companies when the client has none, other than the client, taken by key and cut at 2000 with a flag
-- when more exist. Each company is its key, Crustdata id, headcount, industry labels and tracking status; no
-- name and no domain leaves the database.
-- Outcomes: read, not_found, invalid_request.
create function private.read_role_talent_study_companies(
  p_study_id uuid,
  p_client_domain text,
  p_named_texts text[]
)
returns table (outcome text, companies_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  client_id uuid;
  client_json jsonb;
  named_ids uuid[];
  unresolved integer;
  industry_keys text[];
  candidate_ids uuid[];
  truncated boolean := false;
begin
  if p_study_id is null or p_named_texts is null
    or (pg_catalog.cardinality(p_named_texts) > 0
      and pg_catalog.array_ndims(p_named_texts) is distinct from 1)
    or pg_catalog.cardinality(p_named_texts) > 50
    or exists (
      select 1 from pg_catalog.unnest(p_named_texts) as text_row (value)
      where text_row.value is null
        or pg_catalog.char_length(pg_catalog.btrim(text_row.value)) not between 1 and 300)
    or (p_client_domain is not null and pg_catalog.char_length(p_client_domain) > 2048)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.role_talent_studies as study_row
    where study_row.id = p_study_id and study_row.status = 'queued'
  ) then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  if p_client_domain is not null then
    select found_row.market_company_id into client_id
    from private.find_market_company_by_identifier('domain', p_client_domain) as found_row
    where found_row.outcome = 'found';
  end if;

  with texts as (
    select text_row.position as ord,
      pg_catalog.lower(pg_catalog.btrim(text_row.value)) as name_key,
      private.autonomous_sourcing_company_domain_key(text_row.value) as domain_key
    from pg_catalog.unnest(p_named_texts) with ordinality as text_row (value, position)
  ),
  by_domain as (
    select texts.ord, identifier_row.market_company_id
    from texts
    join app.market_company_identifiers as identifier_row
      on identifier_row.kind = 'domain' and identifier_row.value = texts.domain_key
    where texts.domain_key is not null
      and private.market_company_identifier_value_is_valid('domain', texts.domain_key)
  ),
  name_counts as (
    select pg_catalog.lower(pg_catalog.btrim(company_row.name)) as name_key,
      pg_catalog.count(*) as match_count,
      (pg_catalog.array_agg(company_row.id))[1] as only_id
    from app.market_companies as company_row
    where pg_catalog.lower(pg_catalog.btrim(company_row.name)) = any (
      select texts.name_key from texts)
    group by pg_catalog.lower(pg_catalog.btrim(company_row.name))
  ),
  resolved as (
    select texts.ord,
      coalesce(by_domain.market_company_id,
        case when name_counts.match_count = 1 then name_counts.only_id end) as market_company_id
    from texts
    left join by_domain on by_domain.ord = texts.ord
    left join name_counts on name_counts.name_key = texts.name_key
  )
  select coalesce((
      select pg_catalog.array_agg(first_row.market_company_id order by first_row.first_ord)
      from (
        select resolved.market_company_id, pg_catalog.min(resolved.ord) as first_ord
        from resolved
        where resolved.market_company_id is not null
        group by resolved.market_company_id
      ) as first_row), '{}'::uuid[]),
    (select pg_catalog.count(*) from resolved where resolved.market_company_id is null)::integer
  into named_ids, unresolved;

  select pg_catalog.array_agg(distinct key_row.key)
  into industry_keys
  from app.market_companies as company_row
  cross join lateral (
    select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
    from pg_catalog.unnest(company_row.industries) as label_row (label)
  ) as key_row
  where company_row.id = client_id and key_row.key is not null;
  if industry_keys is null then
    select pg_catalog.array_agg(distinct key_row.key)
    into industry_keys
    from app.market_companies as company_row
    cross join lateral (
      select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
      from pg_catalog.unnest(company_row.industries) as label_row (label)
    ) as key_row
    where company_row.id = any (named_ids) and key_row.key is not null;
  end if;

  if industry_keys is not null then
    candidate_ids := array(
      select company_row.id
      from app.market_companies as company_row
      where company_row.tracking_status = 'tracked'
        and company_row.crust_company_id is not null
        and company_row.latest_headcount is not null
        and (client_id is null or company_row.id <> client_id)
        and exists (
          select 1 from pg_catalog.unnest(company_row.industries) as label_row (label)
          where nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '')
            = any (industry_keys))
      order by company_row.id
      limit 2001);
    truncated := pg_catalog.cardinality(candidate_ids) > 2000;
    candidate_ids := candidate_ids[1:2000];
  end if;

  if client_id is not null then
    select private.role_talent_study_company_json(company_row) into client_json
    from app.market_companies as company_row where company_row.id = client_id;
  end if;

  return query select 'read'::text, pg_catalog.jsonb_build_object(
    'client', client_json,
    'named', coalesce((
      select pg_catalog.jsonb_agg(private.role_talent_study_company_json(company_row)
        order by named_row.position)
      from pg_catalog.unnest(named_ids) with ordinality as named_row (id, position)
      join app.market_companies as company_row on company_row.id = named_row.id),
      '[]'::pg_catalog.jsonb),
    'unresolvedNamedCount', unresolved,
    'candidates', coalesce((
      select pg_catalog.jsonb_agg(private.role_talent_study_company_json(company_row)
        order by company_row.id)
      from app.market_companies as company_row
      where company_row.id = any (coalesce(candidate_ids, '{}'::uuid[]))),
      '[]'::pg_catalog.jsonb),
    'candidatesTruncated', truncated);
end
$function$;

-- Admits the one paid call of a study, or holds it. The Role's advisory key, then the study row. A study that
-- is missing is not_found; one that is not queued, or is waiting on a refused provider or the next UTC day,
-- is not_eligible; one whose brief changed since the request is brief_changed and nothing is written (the
-- worker ends it). Then the account's Crustdata pacing: waiting names the time the next call may be admitted.
-- A call then needs room. Under the day's row lock, what studies hold and have spent today plus this
-- study's reserve over the policy's daily limit answers daily_limit_reached (a limit of 0 pauses studies),
-- and the reserve over what the cap leaves answers cap_reached; either sets not_before to the next UTC
-- midnight and writes no reservation. Otherwise the reservation (key role-talent-study:<study id>:<attempt>,
-- the purpose role_study, the policy's sample limit times the reserve per result) and the sampling row, with
-- the comparison set, the Role's function and seniority, the sample limit and the credit price fixed, are
-- written in this transaction, before the call. admitted returns the Crustdata ids in the comparison set's
-- order, the sample limit and the settings of the policy version the study now runs under.
-- Outcomes: admitted, waiting, daily_limit_reached, cap_reached, not_eligible, brief_changed, not_found,
-- invalid_request.
create function private.begin_role_talent_study(
  p_study_id uuid,
  p_brief_fingerprint text,
  p_comparison jsonb,
  p_function_key text,
  p_seniority_min text,
  p_seniority_max text
)
returns table (
  outcome text,
  crust_company_ids text[],
  sample_limit integer,
  settings_json jsonb,
  next_eligible_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  today date := pg_catalog.date(pg_catalog.timezone('UTC', now_ts));
  next_midnight timestamptz;
  ladder text[] := array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'];
  study_record app.role_talent_studies%rowtype;
  role_id_value uuid;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  comparison_ids uuid[];
  crust_ids text[];
  found_count integer;
  headcount_value numeric;
  admission jsonb;
  day_record app.talent_intelligence_spend_days%rowtype;
  used_micro_usd bigint;
  reserve_value bigint;
  reserved record;
begin
  if p_study_id is null or p_brief_fingerprint is null or p_brief_fingerprint !~ '^[0-9a-f]{64}$'
    or p_function_key is null or not private.talent_role_function_is_known(p_function_key)
    or p_function_key = 'other'
    or p_seniority_min is null or p_seniority_max is null
    or pg_catalog.array_position(ladder, p_seniority_min) is null
    or pg_catalog.array_position(ladder, p_seniority_max) is null
    or pg_catalog.array_position(ladder, p_seniority_min)
      > pg_catalog.array_position(ladder, p_seniority_max)
    or p_comparison is null
    or not private.role_talent_study_keys_are(p_comparison, array[
      'marketCompanyIds', 'widened', 'candidatesTruncated', 'sizeBasis', 'industrySource',
      'clientHeadcount'])
    or pg_catalog.jsonb_typeof(p_comparison -> 'marketCompanyIds') is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_comparison -> 'widened') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_comparison -> 'candidatesTruncated') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_comparison -> 'sizeBasis') is distinct from 'string'
    or (p_comparison ->> 'sizeBasis') not in ('client_stage', 'client_market', 'unknown')
    or pg_catalog.jsonb_typeof(p_comparison -> 'industrySource') is distinct from 'string'
    or (p_comparison ->> 'industrySource') not in ('client', 'named', 'none')
    or not private.role_talent_study_int_in(p_comparison -> 'clientHeadcount', 0, 10000000, true)
    or pg_catalog.jsonb_array_length(p_comparison -> 'marketCompanyIds') not between 1 and 50
    or exists (
      select 1 from pg_catalog.jsonb_array_elements(p_comparison -> 'marketCompanyIds') as element (value)
      where pg_catalog.jsonb_typeof(element.value) <> 'string'
        or (element.value #>> '{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  then
    return query select 'invalid_request'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  comparison_ids := array(
    select (element.value #>> '{}')::uuid
    from pg_catalog.jsonb_array_elements(p_comparison -> 'marketCompanyIds')
      with ordinality as element (value, position)
    order by element.position);
  if (select pg_catalog.count(distinct id_row.id) from pg_catalog.unnest(comparison_ids) as id_row (id))
    <> pg_catalog.cardinality(comparison_ids)
  then
    return query select 'invalid_request'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  headcount_value := case when pg_catalog.jsonb_typeof(p_comparison -> 'clientHeadcount') = 'number'
    then (p_comparison ->> 'clientHeadcount')::numeric end;

  select study_row.role_id into role_id_value
  from app.role_talent_studies as study_row
  where study_row.id = p_study_id;
  if role_id_value is null then
    return query select 'not_found'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('role-talent-study:' || role_id_value::text, 0));
  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.id = p_study_id
  for update;
  if study_record.id is null then
    return query select 'not_found'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  if study_record.status <> 'queued'
    or (study_record.not_before is not null and study_record.not_before > now_ts)
  then
    return query select 'not_eligible'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  if study_record.brief_fingerprint <> p_brief_fingerprint then
    return query select 'brief_changed'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;

  select pg_catalog.array_agg(market_row.crust_company_id order by ordinal_row.position),
    pg_catalog.count(*)::integer
  into crust_ids, found_count
  from pg_catalog.unnest(comparison_ids) with ordinality as ordinal_row (id, position)
  join app.market_companies as market_row on market_row.id = ordinal_row.id
  where market_row.crust_company_id ~ '^[1-9][0-9]{0,14}$'
    or (market_row.crust_company_id ~ '^[1-9][0-9]{15}$'
      and market_row.crust_company_id collate pg_catalog."C" <= '9007199254740991');
  if found_count is distinct from pg_catalog.cardinality(comparison_ids) then
    return query select 'invalid_request'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;

  admission := private.admit_crust_token_rate(pg_catalog.gen_random_uuid(), 'search', 30, true);
  if admission ->> 'outcome' is distinct from 'admitted' then
    if admission ->> 'outcome' = 'waiting' then
      return query select 'waiting'::text, null::text[], null::integer, null::jsonb,
        (admission ->> 'nextEligibleAt')::timestamptz;
    else
      return query select 'invalid_request'::text, null::text[], null::integer, null::jsonb,
        null::timestamptz;
    end if;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  reserve_value := policy_record.role_study_sample_limit::bigint
    * policy_record.role_study_reserve_micro_usd_per_result;
  next_midnight := pg_catalog.timezone('UTC', (today + 1)::timestamp);
  day_record := private.ensure_talent_intelligence_spend_day(today);
  select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.settled_micro_usd
      else 0 end), 0)::bigint
  into used_micro_usd
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.spend_day_id = day_record.id
    and reservation_row.purpose = 'role_study';
  if used_micro_usd + reserve_value > policy_record.role_study_daily_limit_micro_usd then
    update app.role_talent_studies as study_row set
      not_before = next_midnight, updated_at = now_ts, lock_version = study_row.lock_version + 1
    where study_row.id = study_record.id;
    return query select 'daily_limit_reached'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;

  select reserve_row.* into reserved
  from private.reserve_talent_intelligence_spend(
    'role-talent-study:' || study_record.id::text || ':' || (study_record.attempts + 1)::text,
    'role_study', reserve_value) as reserve_row;
  if reserved.outcome = 'cap_reached' then
    update app.role_talent_studies as study_row set
      not_before = next_midnight, updated_at = now_ts, lock_version = study_row.lock_version + 1
    where study_row.id = study_record.id;
    return query select 'cap_reached'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;
  if reserved.outcome is distinct from 'admitted' then
    return query select 'invalid_request'::text, null::text[], null::integer, null::jsonb,
      null::timestamptz;
    return;
  end if;

  update app.role_talent_studies as study_row set
    status = 'sampling',
    attempts = study_row.attempts + 1,
    not_before = null,
    policy_version_id = policy_record.id,
    comparison_market_company_ids = comparison_ids,
    comparison_widened = (p_comparison ->> 'widened')::boolean,
    comparison_candidates_truncated = (p_comparison ->> 'candidatesTruncated')::boolean,
    size_basis = p_comparison ->> 'sizeBasis',
    industry_source = p_comparison ->> 'industrySource',
    client_headcount = headcount_value::integer,
    function_key = p_function_key,
    seniority_min = p_seniority_min,
    seniority_max = p_seniority_max,
    sample_limit = policy_record.role_study_sample_limit,
    reservation_id = reserved.reservation_id,
    reserved_micro_usd = reserve_value,
    credit_price_micro_usd = policy_record.crustdata_credit_price_micro_usd,
    dispatched_at = now_ts,
    updated_at = now_ts,
    lock_version = study_row.lock_version + 1
  where study_row.id = study_record.id;

  return query select 'admitted'::text, crust_ids, policy_record.role_study_sample_limit::integer,
    private.role_talent_study_settings_json(policy_record), null::timestamptz;
end
$function$;

-- Ends a study that cannot be sampled, with no spend: the brief is no longer ready, the Role left scope, the
-- fingerprint moved on, the Role's function has no provider label, or no company qualified. Only a queued
-- study ends; one that is sampling or settled is unchanged. A study that ends this way blocks the sweep for
-- its fingerprint until the policy's age has passed, and the sweep requests a new one for a new fingerprint.
-- Outcomes: ended, unchanged, not_found, invalid_request.
create function private.end_role_talent_study(p_study_id uuid, p_result_code text)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  study_record app.role_talent_studies%rowtype;
begin
  if p_study_id is null or p_result_code is null or p_result_code not in (
    'brief_not_ready', 'role_unavailable', 'brief_changed', 'function_not_sampleable',
    'no_comparison_companies', 'companies_unreadable')
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.id = p_study_id
  for update;
  if study_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if study_record.status <> 'queued' then
    return query select 'unchanged'::text;
    return;
  end if;
  update app.role_talent_studies as study_row set
    status = 'failed',
    result_code = p_result_code,
    not_before = null,
    settled_at = now_ts,
    updated_at = now_ts,
    lock_version = study_row.lock_version + 1
  where study_row.id = study_record.id;
  return query select 'ended'::text;
end
$function$;

-- Settles the spend of one paid call and stores what it found, or sends the study back. The answer is
-- sampled (with the counts), failed (an error that was charged), ambiguous (a call that may have been charged),
-- refused (the provider refused before any charge, with its retry-after) or not_sent. Only a sampling study
-- changes; anything else is unchanged, which also covers a study the next claim already settled as
-- interrupted, so a spend is never settled twice. A refused or unsent call settles not_sent at no cost and
-- returns the study to queued with the attempt counted and not_before set to the later of the retry-after
-- and 15 minutes (the Crustdata pacing gate is held back for the retry-after), released; the third refusal
-- ends it failed with retries_exhausted. Every other answer settles at the credits reported times the
-- credit price fixed at begin, else at the reserve with the cost not reported. Failed is failed with
-- payload_refused for a malformed, oversized or over-cardinality answer and provider_failed otherwise,
-- ambiguous is failed with provider_ambiguous, and a sampled answer the door cannot read is failed with
-- payload_refused: it was paid for, so it settles. A sampled answer that reads is stored: the status is thin
-- when the sample is below the minimum of the policy version the study began under, else completed, and the
-- feeders (with the market company of each provider id) and title families are inserted. Nothing about a
-- person is in the answer or stored.
-- Outcomes: recorded, released, unchanged, not_found, invalid_request.
create function private.complete_role_talent_study(
  p_study_id uuid,
  p_answer text,
  p_credits_used_milli bigint,
  p_retry_after_ms bigint,
  p_error_code text,
  p_result jsonb
)
returns table (outcome text, status text, result_code text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  recorded_time timestamptz := pg_catalog.clock_timestamp();
  study_record app.role_talent_studies%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  gate_outcome text;
  settled_outcome text;
  cost bigint;
  reported boolean;
  unpaid boolean;
  final_status text;
  final_code text;
  readable boolean := false;
begin
  unpaid := p_answer in ('refused', 'not_sent');
  if p_study_id is null or p_answer is null
    or p_answer not in ('sampled', 'failed', 'ambiguous', 'refused', 'not_sent')
    or (p_credits_used_milli is not null
      and (p_credits_used_milli not between 0 and 1000000 or unpaid))
    or (p_retry_after_ms is not null
      and (p_retry_after_ms not between 0 and 86400250 or p_answer <> 'refused'))
    or (p_answer = 'sampled' and p_error_code is not null)
    or (p_answer in ('failed', 'ambiguous', 'refused') and (
      p_error_code is null or p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_response_over_cardinality')))
    or (p_answer = 'not_sent' and p_error_code is not null and p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_response_over_cardinality'))
    or (p_answer <> 'sampled' and p_result is not null)
  then
    return query select 'invalid_request'::text, null::text, null::text;
    return;
  end if;

  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.id = p_study_id
  for update;
  if study_record.id is null then
    return query select 'not_found'::text, null::text, null::text;
    return;
  end if;
  if study_record.status <> 'sampling' then
    return query select 'unchanged'::text, study_record.status, study_record.result_code;
    return;
  end if;

  if p_retry_after_ms is not null then
    gate_outcome := private.admit_crust_token_rate(
      pg_catalog.gen_random_uuid(), 'search', null, false) ->> 'outcome';
    if gate_outcome is distinct from 'locked' then
      raise exception using errcode = '55000',
        message = 'The Crustdata pacing gate could not be locked.';
    end if;
    update app.crust_token_rate_gate as gate_row set
      cooldown_until = greatest(gate_row.cooldown_until,
        pg_catalog.clock_timestamp() + p_retry_after_ms * interval '1 millisecond')
    where gate_row.singleton;
  end if;

  reported := p_credits_used_milli is not null and not unpaid;
  cost := case
    when unpaid then 0
    when p_credits_used_milli is null then study_record.reserved_micro_usd
    else least(pg_catalog.ceil(
      p_credits_used_milli::numeric * study_record.credit_price_micro_usd / 1000)::bigint,
      1000000000)
  end;
  select settle_row.outcome into settled_outcome
  from private.settle_talent_intelligence_spend(
    study_record.reservation_id,
    case when unpaid then 'not_sent' else 'settled' end,
    cost,
    reported) as settle_row;
  if settled_outcome is null
    or (unpaid and settled_outcome not in ('not_sent', 'unchanged'))
    or (not unpaid and settled_outcome not in ('settled', 'late_settled'))
  then
    raise exception using errcode = '55000',
      message = 'A role study reservation did not settle.';
  end if;

  if unpaid then
    if study_record.attempts < 3 then
      update app.role_talent_studies as study_row set
        status = 'queued',
        not_before = recorded_time + greatest(
          coalesce(p_retry_after_ms, 0) * interval '1 millisecond', interval '15 minutes'),
        policy_version_id = null,
        comparison_market_company_ids = null,
        comparison_widened = null,
        comparison_candidates_truncated = null,
        size_basis = null,
        industry_source = null,
        client_headcount = null,
        function_key = null,
        seniority_min = null,
        seniority_max = null,
        sample_limit = null,
        reservation_id = null,
        reserved_micro_usd = null,
        credit_price_micro_usd = null,
        dispatched_at = null,
        updated_at = recorded_time,
        lock_version = study_row.lock_version + 1
      where study_row.id = study_record.id;
      return query select 'released'::text, 'queued'::text, null::text;
    else
      update app.role_talent_studies as study_row set
        status = 'failed',
        result_code = 'retries_exhausted',
        not_before = null,
        policy_version_id = null,
        comparison_market_company_ids = null,
        comparison_widened = null,
        comparison_candidates_truncated = null,
        size_basis = null,
        industry_source = null,
        client_headcount = null,
        function_key = null,
        seniority_min = null,
        seniority_max = null,
        sample_limit = null,
        reservation_id = null,
        reserved_micro_usd = null,
        credit_price_micro_usd = null,
        dispatched_at = null,
        settled_at = recorded_time,
        updated_at = recorded_time,
        lock_version = study_row.lock_version + 1
      where study_row.id = study_record.id;
      return query select 'recorded'::text, 'failed'::text, 'retries_exhausted'::text;
    end if;
    return;
  end if;

  if p_answer = 'sampled' then
    select policy_row.* into policy_record
    from app.talent_intelligence_policy_versions as policy_row
    where policy_row.id = study_record.policy_version_id;
    readable := private.role_talent_study_result_is_valid(
      p_result, policy_record.role_study_title_minimum_people);
    if readable then
      final_status := case
        when (p_result ->> 'sampleSize')::numeric < policy_record.role_study_minimum_sample
        then 'thin' else 'completed' end;
    else
      final_status := 'failed';
      final_code := 'payload_refused';
    end if;
  elsif p_answer = 'ambiguous' then
    final_status := 'failed';
    final_code := 'provider_ambiguous';
  else
    final_status := 'failed';
    final_code := case when p_error_code in (
        'provider_response_malformed', 'provider_response_oversized',
        'provider_response_over_cardinality')
      then 'payload_refused' else 'provider_failed' end;
  end if;

  if readable then
    insert into app.role_talent_study_feeders (
      study_id, rank, employer_key, provider_company_id, market_company_id, company_name,
      people_count, share_bp, median_tenure_months, tenure_sample_size, early_joiner_count,
      early_joiner_known_count)
    select study_record.id, feeder."rank", feeder."employerKey", feeder."providerCompanyId",
      identifier_row.market_company_id, feeder."companyName", feeder."peopleCount",
      feeder."shareBp", feeder."medianTenureMonths", feeder."tenureSampleSize",
      feeder."earlyJoinerCount", feeder."earlyJoinerKnownCount"
    from pg_catalog.jsonb_to_recordset(p_result -> 'feeders') as feeder (
      "rank" integer, "employerKey" text, "providerCompanyId" text, "companyName" text,
      "peopleCount" integer, "shareBp" integer, "medianTenureMonths" integer,
      "tenureSampleSize" integer, "earlyJoinerCount" integer, "earlyJoinerKnownCount" integer)
    left join app.market_company_identifiers as identifier_row
      on identifier_row.kind = 'crust_id' and identifier_row.value = feeder."providerCompanyId";
    insert into app.role_title_families (study_id, ordinal, normalized_title, title, people_count)
    select study_record.id, element.position::smallint, element.value ->> 'normalizedTitle',
      element.value ->> 'title', (element.value ->> 'peopleCount')::numeric::integer
    from pg_catalog.jsonb_array_elements(p_result -> 'titles')
      with ordinality as element (value, position);
    update app.role_talent_studies as study_row set
      status = final_status,
      credits_used_milli = p_credits_used_milli,
      cost_micro_usd = cost,
      provider_row_count = (p_result ->> 'providerRowCount')::numeric::integer,
      dropped_count = (p_result ->> 'droppedCount')::numeric::integer,
      sample_size = (p_result ->> 'sampleSize')::numeric::integer,
      pool_estimate = (p_result ->> 'poolEstimate')::numeric::bigint,
      median_role_tenure_months = (p_result ->> 'medianRoleTenureMonths')::numeric::integer,
      role_tenure_sample_size = (p_result ->> 'roleTenureSampleSize')::numeric::integer,
      feeders_omitted = (p_result ->> 'feedersOmitted')::numeric::integer,
      titles_omitted = (p_result ->> 'titlesOmitted')::numeric::integer,
      settled_at = recorded_time,
      updated_at = recorded_time,
      lock_version = study_row.lock_version + 1
    where study_row.id = study_record.id;
  else
    update app.role_talent_studies as study_row set
      status = 'failed',
      result_code = final_code,
      credits_used_milli = p_credits_used_milli,
      cost_micro_usd = cost,
      settled_at = recorded_time,
      updated_at = recorded_time,
      lock_version = study_row.lock_version + 1
    where study_row.id = study_record.id;
  end if;
  return query select 'recorded'::text, final_status, final_code;
end
$function$;

-- The feeders of a settled study that nobody tracks, for the worker to ask to be tracked as peers: those with
-- at least the larger of the feeder minimum and three people, a Crustdata id, and no market company or one
-- that is dormant right now (the market company is looked up again, not read from the feeder row), by rank,
-- at most p_limit. A name-only feeder has no id and is never returned. Each is the provider id and the
-- company name as the provider gave it.
-- Outcomes: read, not_ready, not_found, invalid_request.
create function private.read_role_talent_study_feeder_peers(p_study_id uuid, p_limit integer)
returns table (outcome text, peers_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  study_record app.role_talent_studies%rowtype;
  feeder_minimum integer;
begin
  if p_study_id is null or p_limit is null or p_limit not between 0 and 25 then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.id = p_study_id;
  if study_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  if study_record.status not in ('completed', 'thin') then
    return query select 'not_ready'::text, null::jsonb;
    return;
  end if;
  feeder_minimum := greatest(
    (private.current_talent_intelligence_policy()).role_study_feeder_minimum_people, 3);
  return query select 'read'::text, coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'providerCompanyId', peer_row.provider_company_id, 'companyName', peer_row.company_name)
      order by peer_row.rank)
    from (
      select feeder_row.rank, feeder_row.provider_company_id, feeder_row.company_name
      from app.role_talent_study_feeders as feeder_row
      left join app.market_company_identifiers as identifier_row
        on identifier_row.kind = 'crust_id'
        and identifier_row.value = feeder_row.provider_company_id
      left join app.market_companies as market_row on market_row.id = identifier_row.market_company_id
      where feeder_row.study_id = study_record.id
        and feeder_row.people_count >= feeder_minimum
        and feeder_row.provider_company_id is not null
        and feeder_row.company_name <> feeder_row.employer_key
        and (market_row.id is null or market_row.tracking_status = 'dormant')
      order by feeder_row.rank
      limit p_limit
    ) as peer_row), '[]'::pg_catalog.jsonb);
end
$function$;

-- The latest usable study of a Role and the one that is queued or sampling, as the Member door gives them:
-- the latest completed or thin study by when it settled with its feeders at or above the current minimum, or
-- null, and the active study's id, status and request time, or null. A failed study is never the study. A
-- Role that does not exist is role_not_found; an archived Role is read like any other. Takes no lock and
-- writes nothing.
-- Outcomes: loaded, role_not_found.
create function private.load_role_talent_study(p_role_id uuid)
returns table (outcome text, study_json jsonb, active_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  study_record app.role_talent_studies%rowtype;
  active_record app.role_talent_studies%rowtype;
  feeder_minimum integer;
begin
  if p_role_id is null or not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  feeder_minimum := (private.current_talent_intelligence_policy()).role_study_feeder_minimum_people;
  select study_row.* into study_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.status in ('completed', 'thin')
  order by study_row.settled_at desc, study_row.id desc
  limit 1;
  select study_row.* into active_record
  from app.role_talent_studies as study_row
  where study_row.role_id = p_role_id and study_row.status in ('queued', 'sampling');
  return query select 'loaded'::text,
    case when study_record.id is not null
      then private.role_talent_study_json(study_record, feeder_minimum) end,
    case when active_record.id is not null then pg_catalog.jsonb_build_object(
      'studyId', active_record.id, 'status', active_record.status,
      'requestedAt', private.enrichment_timestamp(active_record.requested_at)) end;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.role_talent_study_role_in_scope(uuid, boolean) is
  'PRO-760. Whether a Role may be studied: it is not archived and its Company is active and not archived; with the second argument true the Role must also be active. Helper, granted to no runtime.';
comment on function private.role_talent_study_keys_are(jsonb, text[]) is
  'PRO-760. Whether a JSON value is an object with exactly the given keys. Helper, granted to no runtime.';
comment on function private.role_talent_study_int_in(jsonb, numeric, numeric, boolean) is
  'PRO-760. Whether a JSON value is a whole number between two bounds, or null when that is allowed. Never raises. Helper, granted to no runtime.';
comment on function private.role_talent_study_text_in(jsonb, integer, boolean) is
  'PRO-760. Whether a JSON value is a trimmed string of 1 to a maximum number of characters, or null when that is allowed. Helper, granted to no runtime.';
comment on function private.role_talent_study_result_is_valid(jsonb, integer) is
  'PRO-760. Whether a sampled answer is exactly the counts the worker builds: the ten keys, every bound, the sample size and dropped rows adding up to the provider''s rows, the feeders numbered from 1, ordered by people then key, with their shares, medians and early joiner counts consistent, and the titles at or above the minimum, ordered by people and without a repeat. Never raises. Helper, granted to no runtime.';
comment on function private.role_talent_study_company_json(app.market_companies) is
  'PRO-760. A market company as the companies read gives it: key, Crustdata id, headcount, industry labels (trimmed, lower-cased, once each) and tracking status; never a name or a domain. Helper, granted to no runtime.';
comment on function private.role_talent_study_settings_json(app.talent_intelligence_policy_versions) is
  'PRO-760. The ten role study settings by column name and the number of the policy version. Helper, granted to no runtime.';
comment on function private.role_talent_study_json(app.role_talent_studies, integer) is
  'PRO-760. A settled study as a reader sees it: quality, when it ran, widening, sample size, medians with their sizes, the feeders at or above the larger of the setting and three with the number below it, and the title families; never the reservation, cost, key, Member or comparison ids. Helper, granted to no runtime.';
comment on function private.queue_role_talent_study(uuid, text, uuid, text, uuid, boolean) is
  'PRO-760. The one place a study is requested, under the Role''s advisory key: the replay of the key, the active study, then the request rule, then the row and, when asked, the outbox event. Helper, granted to no runtime.';
comment on function private.role_talent_study_settle_interrupted(timestamptz) is
  'PRO-760. Ends up to a hundred paid calls that have been sampling for 15 minutes or more as failed with interrupted, charged their reserve, and returns how many. Helper, granted to no runtime.';
comment on function private.request_role_talent_study_for_member(uuid, uuid, uuid, text, text, uuid) is
  'PRO-760. Web only. An active Member asks for a study of a Role that is not archived in an active Company. Writes a queued study and the event that wakes the worker; a failed study within the age does not block. Outcomes: requested, already_active, already_current, role_not_found, idempotency_conflict, invalid_request, actor_forbidden.';
comment on function private.load_role_talent_study_for_member(uuid, uuid, uuid) is
  'PRO-760. Web only. What an active Member sees of a Role''s study: the latest usable study with its feeders at or above the current minimum, and the study that is queued or sampling. Takes no lock and writes nothing. Outcomes: loaded, role_not_found, actor_forbidden.';
comment on function private.request_role_talent_study(uuid, text, text, uuid) is
  'PRO-760. Worker only. The sweep asks for a study of one active Role for a brief fingerprint it computed, with the UTC day in the key; writes no event. Outcomes: requested, already_active, already_current, recently_failed, role_not_found, idempotency_conflict, invalid_request.';
comment on function private.walk_role_talent_study_roles(integer) is
  'PRO-760. Worker only. Reads the next window of Roles by key from the stored cursor, returns the active Roles in it that have no queued or sampling study, and moves the cursor. Outcomes: listed, busy, invalid_request.';
comment on function private.claim_role_talent_study(uuid, uuid[]) is
  'PRO-760. Worker only. Ends the paid calls a crash left behind, then names one study to run, a Member''s first, with the policy settings. Names no person. Outcomes: claimed, empty, busy, not_due, not_found, invalid_request.';
comment on function private.read_role_talent_study_companies(uuid, text, text[]) is
  'PRO-760. Worker only. The client''s market company, the companies the brief names that resolve to exactly one, and the tracked companies sharing an industry label, for the comparison set; no name or domain is returned. Outcomes: read, not_found, invalid_request.';
comment on function private.begin_role_talent_study(uuid, text, jsonb, text, text, text) is
  'PRO-760. Worker only. Paces the Crustdata call, applies the daily share and the cap, and writes the reservation and the sampling row before the call. Outcomes: admitted, waiting, daily_limit_reached, cap_reached, not_eligible, brief_changed, not_found, invalid_request.';
comment on function private.end_role_talent_study(uuid, text) is
  'PRO-760. Worker only. Ends a queued study that cannot be sampled with a result code and no spend. Outcomes: ended, unchanged, not_found, invalid_request.';
comment on function private.complete_role_talent_study(uuid, text, bigint, bigint, text, jsonb) is
  'PRO-760. Worker only. Settles the spend of one paid call and stores the counts it found, or sends the study back to queued after a refusal. A call that was paid for always settles, an unreadable answer included. Outcomes: recorded, released, unchanged, not_found, invalid_request.';
comment on function private.read_role_talent_study_feeder_peers(uuid, integer) is
  'PRO-760. Worker only. The visible feeders of a settled study that have a Crustdata id, a name of their own and no tracked market company, by rank, at most the limit. Outcomes: read, not_ready, not_found, invalid_request.';
comment on function private.load_role_talent_study(uuid) is
  'PRO-760. Worker only. The latest usable study of a Role and the one that is queued or sampling. A failed study is never the study. Takes no lock and writes nothing. Outcomes: loaded, role_not_found.';

revoke all privileges on function
  private.role_talent_study_role_in_scope(uuid, boolean),
  private.role_talent_study_keys_are(jsonb, text[]),
  private.role_talent_study_int_in(jsonb, numeric, numeric, boolean),
  private.role_talent_study_text_in(jsonb, integer, boolean),
  private.role_talent_study_result_is_valid(jsonb, integer),
  private.role_talent_study_company_json(app.market_companies),
  private.role_talent_study_settings_json(app.talent_intelligence_policy_versions),
  private.role_talent_study_json(app.role_talent_studies, integer),
  private.queue_role_talent_study(uuid, text, uuid, text, uuid, boolean),
  private.role_talent_study_settle_interrupted(timestamptz),
  private.request_role_talent_study_for_member(uuid, uuid, uuid, text, text, uuid),
  private.load_role_talent_study_for_member(uuid, uuid, uuid),
  private.request_role_talent_study(uuid, text, text, uuid),
  private.walk_role_talent_study_roles(integer),
  private.claim_role_talent_study(uuid, uuid[]),
  private.read_role_talent_study_companies(uuid, text, text[]),
  private.begin_role_talent_study(uuid, text, jsonb, text, text, text),
  private.end_role_talent_study(uuid, text),
  private.complete_role_talent_study(uuid, text, bigint, bigint, text, jsonb),
  private.read_role_talent_study_feeder_peers(uuid, integer),
  private.load_role_talent_study(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.request_role_talent_study_for_member(uuid, uuid, uuid, text, text, uuid),
  private.load_role_talent_study_for_member(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.request_role_talent_study(uuid, text, text, uuid),
  private.walk_role_talent_study_roles(integer),
  private.claim_role_talent_study(uuid, uuid[]),
  private.read_role_talent_study_companies(uuid, text, text[]),
  private.begin_role_talent_study(uuid, text, jsonb, text, text, text),
  private.end_role_talent_study(uuid, text),
  private.complete_role_talent_study(uuid, text, bigint, bigint, text, jsonb),
  private.read_role_talent_study_feeder_peers(uuid, integer),
  private.load_role_talent_study(uuid)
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
    'role_talent_studies', 'role_talent_study_feeders', 'role_title_families',
    'role_talent_study_cursors'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A role study table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_table_privilege(
        role_name, 'app.' || table_name, 'SELECT,INSERT,UPDATE,DELETE')
      then
        raise exception 'A role study table is open to a runtime: % for %', table_name, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 51
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.role_study_max_age_days = 60
        and policy_row.role_study_sample_limit = 300
        and policy_row.role_study_minimum_sample = 30
        and policy_row.role_study_feeder_minimum_people = 3
        and policy_row.role_study_title_minimum_people = 3
        and policy_row.role_study_minimum_companies = 10
        and policy_row.role_study_size_range_percent = 300
        and policy_row.role_study_reserve_micro_usd_per_result = 9000
        and policy_row.role_study_daily_limit_micro_usd = 15000000
        and policy_row.role_study_peer_tracking_count = 5)
    or (select pg_catalog.count(*) from app.role_talent_study_cursors) <> 1
    or pg_catalog.to_regclass('app.role_talent_studies_active_key') is null
    or pg_catalog.to_regclass('app.role_talent_studies_due_idx') is null
    or pg_catalog.to_regclass('app.role_talent_studies_sampling_idx') is null
    or pg_catalog.to_regclass('app.role_talent_studies_role_settled_idx') is null
    or pg_catalog.to_regclass('app.role_talent_studies_role_fingerprint_idx') is null
    or pg_catalog.to_regclass('app.role_title_families_key') is null
  then
    raise exception 'The role study objects are incomplete.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name,
      proc_row.provolatile as volatility
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private' and proc_row.proname like '%role\_talent\_stud%'
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and function_signature.function_name in (
          'request_role_talent_study_for_member', 'load_role_talent_study_for_member'))
        or (role_name = 'provena_worker' and function_signature.function_name in (
          'request_role_talent_study', 'walk_role_talent_study_roles', 'claim_role_talent_study',
          'read_role_talent_study_companies', 'begin_role_talent_study', 'end_role_talent_study',
          'complete_role_talent_study', 'read_role_talent_study_feeder_peers',
          'load_role_talent_study')))
      then
        raise exception 'A role study function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'A role study function is not a security definer: %',
        function_signature.signature;
    end if;
    if function_signature.function_name in (
      'load_role_talent_study', 'load_role_talent_study_for_member',
      'read_role_talent_study_companies', 'read_role_talent_study_feeder_peers')
      and function_signature.volatility <> 's'
    then
      raise exception 'A role study read door is not stable: %', function_signature.signature;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'request_role_talent_study', 'request_role_talent_study_for_member',
          'walk_role_talent_study_roles', 'claim_role_talent_study',
          'read_role_talent_study_companies', 'begin_role_talent_study', 'end_role_talent_study',
          'complete_role_talent_study', 'read_role_talent_study_feeder_peers',
          'load_role_talent_study', 'load_role_talent_study_for_member')) <> 11
  then
    raise exception 'A role study door is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and (class_row.relname like 'role\_talent\_stud%' or class_row.relname like 'role\_title\_famil%')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.role_talent_studies'::pg_catalog.regclass,
        'app.role_talent_study_feeders'::pg_catalog.regclass,
        'app.role_title_families'::pg_catalog.regclass,
        'app.role_talent_study_cursors'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.role_talent_studies'::pg_catalog.regclass,
        'app.role_talent_study_feeders'::pg_catalog.regclass,
        'app.role_title_families'::pg_catalog.regclass,
        'app.role_talent_study_cursors'::pg_catalog.regclass)
      and attribute_row.attnum > 0 and not attribute_row.attisdropped
      and pg_catalog.char_length(attribute_row.attname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.proname like '%role\_talent\_stud%'
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A role study identifier is too long.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.role_talent_studies'::pg_catalog.regclass,
        'app.role_talent_study_feeders'::pg_catalog.regclass,
        'app.role_title_families'::pg_catalog.regclass,
        'app.role_talent_study_cursors'::pg_catalog.regclass)
      and attribute_row.attnum > 0 and not attribute_row.attisdropped
      and (attribute_row.attname::text ~ '(person|linkedin|profile|email|url|phone|photo|headline)'
        or attribute_row.attname::text in ('full_name', 'first_name', 'last_name'))
  ) then
    raise exception 'A role study table has a column that could hold a person.';
  end if;
end
$check$;

-- Additive: ten defaulted policy columns, four tables, the walk's one cursor row and eleven doors. The two
-- web doors have no caller yet and the nine worker doors are called only by the worker build of this release,
-- an older worker never calling them, and the worker also calls the as of door of the company as of
-- migration, so the ledger floor and the web minimum stay where the previous head left them and the worker's
-- minimum moves. The settings document of the policy gains ten keys, so a deployed web build whose
-- exact-key reader does not know them refuses it until the web build of this release is deployed, the window
-- the earlier policy migrations accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130082334', '20261129184629', null);

reset search_path;
reset role;

commit;
