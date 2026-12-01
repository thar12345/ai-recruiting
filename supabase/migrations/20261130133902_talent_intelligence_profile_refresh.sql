begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-765. A stored profile is a photograph: it is written when a search finds a person and is never looked
-- at again unless a later search happens to return them. A refresh asks Crustdata for one person by
-- LinkedIn URL at three moments: when the talent pool is about to match the person to a Role (pool_match),
-- when they wait in a Role's Ready pool and their profile is older than the policy's stale age
-- (ready_pool), and when a Member asks (member). A refresh row is the request, the paid attempt and the
-- answer; app.person_moves holds a change of current employer a refresh found.
--
-- Who is asked of whom. Every refreshable person is asked of Crustdata by LinkedIn URL, a person Exa found
-- included: Exa has no lookup of one person by identifier, only a free-text search, so the Crustdata
-- person enrich is the one single-person lookup there is. Refreshable means the person exists and is not
-- merged, has a current snapshot whose provider is crust or exa, and holds a LinkedIn URL identifier.
--
-- How often. A person is asked about at most once in the policy's minimum interval, whoever asks. The
-- profile's date is the later of the current snapshot's own date (for Exa the crawl date when it is
-- readable, never later than the time the snapshot was stored) and the last completed check that found a
-- profile. A failed, ambiguous or interrupted paid attempt also holds the person for the interval, and a
-- person Crustdata did not return waits the policy's not-found days. private.person_profile_refresh_next_eligible_at
-- is that rule, and the domain's personProfileRefreshNextEligibleAt is its twin, held equal by shared
-- vectors.
--
-- Where the money is fenced. Begin writes the reservation under the talent intelligence cap with the
-- purpose profile_refresh, and the dispatching row, in one transaction before the call. A unique index on
-- (person, UTC day of dispatch) makes a second paid attempt for one person on one day impossible, and the
-- reservation key person-profile-refresh:<refresh id>:<attempt> is unique for all time. A call a crash left
-- behind is ended interrupted by the next claim after 15 minutes and charged its reserve; it is never sent
-- again. Provider calls run outside every transaction.
--
-- How the answer is stored. The record door writes the identifiers, the snapshot and the person with the
-- statements of private.persist_sourcing_run_chunk_bound, copied word for word and marked below. That door
-- needs a running sourcing run and its job, which a refresh does not have, and the sourcing doors are not
-- changed here; scripts/database/talent-intelligence-profile-refresh-catalogue.test.ts and pgTAP 371 fail
-- when the copies differ from the original. Suppression is checked for the request's Role when one is set,
-- at request, at begin and at record, and an answer for a suppressed person is never stored. An identical
-- profile adds no snapshot; the check is recorded and only the last-checked time moves. A new current
-- snapshot makes the career facts claim name the person snapshot_changed, so facts are rebuilt by the job
-- that owns them.
--
-- Doors, none of which raises for a business refusal:
--   private.request_person_profile_refresh                  web     a Member asks for a refresh
--   private.load_person_profile_refreshes                   web     when a person was last checked, and moves
--   private.request_person_profile_refresh_for_pool_match   worker  the talent pool asks before matching
--   private.queue_ready_pool_profile_refreshes              worker  tops up the Ready pool requests
--   private.claim_person_profile_refreshes                  worker  settles crashes, expires, names the next
--   private.begin_person_profile_refresh                    worker  re-checks, paces, reserves, fences
--   private.read_profile_career_history                     worker  the career history of a profile
--   private.record_person_profile_refresh                   worker  settles the spend and stores the answer
--
-- Lock order. Request takes the person's advisory key, then inserts the refresh row. Begin takes the
-- refresh row, the Crustdata pacing gate, the spend day and the reservation. Record takes the refresh row,
-- the pacing gate only to record a retry-after, the spend day and the reservation, then the provider and
-- URL identifiers, the person row and the snapshot (for share), then inserts the move. Claim takes stale
-- dispatching rows with skip locked, then the spend day and reservation of each, then expires pending rows
-- with skip locked. The queue door takes its own advisory key before any person key. The persist doors take
-- job, run, identifiers and person and never a refresh, day or pacing row while holding an identifier, so
-- the orders have no cycle.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.people') is null
    or pg_catalog.to_regclass('app.person_identifiers') is null
    or pg_catalog.to_regclass('app.person_profile_snapshots') is null
    or pg_catalog.to_regclass('app.candidacies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.company_suppressions') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.provider_connections') is null
    or pg_catalog.to_regclass('app.crust_token_rate_gate') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_days') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_reservations') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regprocedure('private.reserve_talent_intelligence_spend(text,text,bigint)') is null
    or pg_catalog.to_regprocedure('private.settle_talent_intelligence_spend(uuid,text,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.ensure_talent_intelligence_spend_day(date)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.admit_crust_token_rate(uuid,text,numeric,boolean)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regprocedure('private.resolve_candidate_names(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.ensure_global_provider_connection_id(text)') is null
    or pg_catalog.to_regprocedure('private.career_history_of_snapshot(text,integer,jsonb)') is null
    or pg_catalog.to_regprocedure('private.person_career_facts_snapshot_is_usable(text,integer,timestamptz)') is null
    or pg_catalog.to_regprocedure('private.person_employment_stint_link(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.career_facts_json_keys_are(jsonb,text[])') is null
    or pg_catalog.to_regprocedure('private.career_facts_json_text(jsonb,integer)') is null
    or pg_catalog.to_regprocedure('private.persist_sourcing_run_chunk_bound(uuid,uuid,jsonb,uuid,boolean)') is null
    or not private.talent_intelligence_spend_purpose_is_known('profile_refresh')
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 36
  then
    raise exception 'The profile refresh prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.person_profile_refreshes') is not null
    or pg_catalog.to_regclass('app.person_moves') is not null
    or pg_catalog.to_regclass('app.person_profile_refresh_queue_cursor') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'profile_refresh_stale_after_days', 'profile_refresh_min_interval_days',
          'profile_refresh_not_found_retry_days', 'profile_refresh_reserve_micro_usd',
          'profile_refresh_daily_limit_micro_usd')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like '%person\_profile\_refresh%'
          or proc_row.proname like '%person\_profile\_fresh%'
          or proc_row.proname like '%person\_profile\_observed%'
          or proc_row.proname = 'read_profile_career_history'))
  then
    raise exception 'A profile refresh object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the five settings of a profile refresh
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version 1
-- and every later version read these values without an update. The checks are wider than the limits a
-- Member may move a setting between, as the company enrichment settings are, so a limit can be tightened
-- without a restore refusing an older row. The credit price a refresh settles at is the company
-- enrichment's crustdata_credit_price_micro_usd, which is one Crustdata price.
alter table app.talent_intelligence_policy_versions
  add column profile_refresh_stale_after_days smallint not null default 120,
  add column profile_refresh_min_interval_days smallint not null default 30,
  add column profile_refresh_not_found_retry_days smallint not null default 90,
  add column profile_refresh_reserve_micro_usd bigint not null default 600000,
  add column profile_refresh_daily_limit_micro_usd bigint not null default 10000000,
  add constraint talent_intelligence_policy_versions_refresh_stale_days_check check (
    profile_refresh_stale_after_days between 1 and 3650),
  add constraint talent_intelligence_policy_versions_refresh_interval_check check (
    profile_refresh_min_interval_days between 1 and 3650),
  add constraint talent_intelligence_policy_versions_refresh_notfound_check check (
    profile_refresh_not_found_retry_days between 1 and 3650),
  add constraint talent_intelligence_policy_versions_refresh_reserve_check check (
    profile_refresh_reserve_micro_usd between 1 and 10000000),
  add constraint talent_intelligence_policy_versions_refresh_daily_limit_check check (
    profile_refresh_daily_limit_micro_usd between 0 and 1000000000);

comment on column app.talent_intelligence_policy_versions.profile_refresh_stale_after_days is
  'PRO-765. A profile as old as this many days is stale: the hourly job queues a person waiting in a Ready pool, and a Member sees the profile as stale. Read at each run.';
comment on column app.talent_intelligence_policy_versions.profile_refresh_min_interval_days is
  'PRO-765. A person is asked about at most once in this many days, whoever asks, counted from the later of the profile''s date and the last completed check, and from a failed, ambiguous or interrupted paid attempt. Read at each request.';
comment on column app.talent_intelligence_policy_versions.profile_refresh_not_found_retry_days is
  'PRO-765. A person Crustdata did not return is not asked about again for this many days. Read at each request.';
comment on column app.talent_intelligence_policy_versions.profile_refresh_reserve_micro_usd is
  'PRO-765. What one refresh holds under the talent intelligence cap before its call, in millionths of a dollar. A reported cost settles it, and a call that crashed or whose answer was unreadable is charged this amount. Read at each reservation.';
comment on column app.talent_intelligence_policy_versions.profile_refresh_daily_limit_micro_usd is
  'PRO-765. The most refreshes may hold and spend in one UTC day, in millionths of a dollar; the talent intelligence cap still applies. 0 pauses refreshes. Read at each reservation.';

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
    (41, 'profile_refresh_daily_limit_micro_usd', 'integer', 0, 500000000)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages. PRO-765 added the profile refresh stale age, minimum interval, not found wait, reserve and daily limit.';

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.person_profile_refreshes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  requested_for text not null,
  role_id uuid,
  requested_by_member_id uuid,
  idempotency_key text not null,
  correlation_id uuid not null,
  status text not null default 'pending',
  outcome text,
  result_code text,
  attempts smallint not null default 0,
  not_before timestamptz,
  provider_connection_id uuid,
  reservation_id uuid,
  reserved_micro_usd bigint,
  credit_price_micro_usd bigint,
  credits_used_milli bigint,
  cost_micro_usd bigint,
  cost_reported boolean,
  previous_snapshot_id uuid,
  result_snapshot_id uuid,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  dispatched_at timestamptz,
  dispatched_on date,
  checked_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint person_profile_refreshes_pkey primary key (id),
  constraint person_profile_refreshes_idempotency_key_key unique (idempotency_key),
  constraint person_profile_refreshes_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint person_profile_refreshes_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint person_profile_refreshes_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint person_profile_refreshes_connection_fkey
    foreign key (provider_connection_id) references app.provider_connections (id) on delete restrict,
  constraint person_profile_refreshes_reservation_fkey
    foreign key (reservation_id) references app.talent_intelligence_spend_reservations (id)
    on delete restrict,
  constraint person_profile_refreshes_previous_snapshot_fkey
    foreign key (previous_snapshot_id) references app.person_profile_snapshots (id)
    on delete restrict,
  constraint person_profile_refreshes_result_snapshot_fkey
    foreign key (result_snapshot_id) references app.person_profile_snapshots (id)
    on delete restrict,
  constraint person_profile_refreshes_requested_for_check check (
    requested_for in ('member', 'pool_match', 'ready_pool')),
  constraint person_profile_refreshes_requester_check check (
    (requested_for = 'member') = (requested_by_member_id is not null)),
  constraint person_profile_refreshes_role_scope_check check (
    requested_for = 'member' or role_id is not null),
  constraint person_profile_refreshes_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint person_profile_refreshes_status_check check (
    status in ('pending', 'dispatching', 'completed', 'failed', 'ambiguous', 'interrupted',
      'not_sent')),
  constraint person_profile_refreshes_outcome_check check (
    outcome in ('changed', 'unchanged', 'moved', 'not_found')),
  constraint person_profile_refreshes_result_code_check check (
    result_code in ('provider_redacted', 'payload_refused', 'identity_conflict',
      'identity_ambiguous', 'suppressed', 'snapshot_redacted', 'provider_failed',
      'provider_timeout', 'provider_unavailable', 'lookup_interrupted', 'merged',
      'not_refreshable', 'no_linkedin_url', 'role_unavailable', 'no_longer_due',
      'connection_unavailable', 'expired', 'retries_exhausted')),
  constraint person_profile_refreshes_attempts_check check (attempts between 0 and 3),
  constraint person_profile_refreshes_reserve_check check (
    reserved_micro_usd between 1 and 10000000),
  constraint person_profile_refreshes_price_check check (
    credit_price_micro_usd between 1 and 10000000),
  constraint person_profile_refreshes_credits_check check (
    credits_used_milli between 0 and 1000000),
  constraint person_profile_refreshes_cost_check check (
    cost_micro_usd between 0 and 1000000000),
  constraint person_profile_refreshes_lock_version_check check (lock_version >= 0),
  constraint person_profile_refreshes_dispatched_on_check check (
    dispatched_on is null
    or (dispatched_at is not null
      and dispatched_on = pg_catalog.date(pg_catalog.timezone('UTC', dispatched_at)))),
  constraint person_profile_refreshes_state_check check (
    case status
      when 'pending' then
        outcome is null and result_code is null and reservation_id is null
        and provider_connection_id is null and reserved_micro_usd is null
        and credit_price_micro_usd is null and dispatched_at is null and dispatched_on is null
        and checked_at is null and previous_snapshot_id is null
      when 'dispatching' then
        outcome is null and result_code is null and reservation_id is not null
        and provider_connection_id is not null and reserved_micro_usd is not null
        and credit_price_micro_usd is not null and dispatched_at is not null
        and dispatched_on is not null and checked_at is null
      when 'completed' then
        outcome is not null and checked_at is not null and reservation_id is not null
        and dispatched_at is not null and dispatched_on is not null
        and (result_code is null
          or (result_code = 'provider_redacted' and outcome = 'not_found'))
      when 'not_sent' then
        outcome is null and result_code is not null and checked_at is not null
        and reservation_id is null and dispatched_at is null and dispatched_on is null
        and previous_snapshot_id is null
      else
        outcome is null and result_code is not null and checked_at is not null
        and reservation_id is not null and dispatched_at is not null
        and dispatched_on is not null
    end),
  constraint person_profile_refreshes_cost_state_check check (
    (status in ('completed', 'failed', 'ambiguous', 'interrupted'))
      = (cost_micro_usd is not null and cost_reported is not null)
    and coalesce(cost_reported, false) = (credits_used_milli is not null)),
  constraint person_profile_refreshes_result_snapshot_state_check check (
    result_snapshot_id is null
    or (status = 'completed' and outcome in ('changed', 'unchanged', 'moved')))
);

comment on table app.person_profile_refreshes is
  'PRO-765. One request to look at a person''s profile again, the one paid Crustdata attempt it makes and what the attempt found. pending is a request nobody has sent, dispatching a paid attempt whose reservation is held, completed an answer (changed, unchanged, moved or not_found), failed an error that was charged, ambiguous a call that may have been charged and whose answer is unknown, interrupted a call a crash left behind and charged its reserve, not_sent a request that ended before any call. A person has at most one pending or dispatching row, and at most one paid attempt in a UTC day. Written only by the refresh doors. Personal data: it names a person and the profile that was found.';
comment on column app.person_profile_refreshes.requested_for is
  'member when a Member asked (a Role is optional), pool_match when the talent pool is about to match the person to a Role, ready_pool when the person waits in a Role''s Ready pool and the profile is stale. The last two always name the Role.';
comment on column app.person_profile_refreshes.idempotency_key is
  'member:<member id>:<key>, pool-match:<key> or ready-pool:<person id>:<UTC day>. A repeated key with the same request is the same row; with another request it is refused.';
comment on column app.person_profile_refreshes.attempts is
  'How many paid attempts were begun. A call the provider refused before any charge returns the row to pending with the attempt counted, and the third refusal ends it not_sent with retries_exhausted.';
comment on column app.person_profile_refreshes.not_before is
  'The earliest time a pending row may be claimed again after a provider refusal.';
comment on column app.person_profile_refreshes.reservation_id is
  'The ledger reservation of the paid attempt, set exactly while the row holds or has settled one. A refused attempt''s reservation is not_sent and stays in the ledger under its key.';
comment on column app.person_profile_refreshes.credit_price_micro_usd is
  'The policy''s Crustdata credit price when the attempt began, so a later change does not reprice it.';
comment on column app.person_profile_refreshes.cost_reported is
  'True when Crustdata reported the credits the attempt used, false when the cost is the reserve as an estimate.';
comment on column app.person_profile_refreshes.previous_snapshot_id is
  'The person''s current snapshot when the attempt began. An outcome of unchanged means it is still the current one after the answer was stored.';
comment on column app.person_profile_refreshes.result_snapshot_id is
  'The person''s current snapshot after a stored answer: a new one when the outcome is changed or moved, the same one when it is unchanged.';
comment on column app.person_profile_refreshes.dispatched_on is
  'The UTC day of the paid attempt; the unique index on it and the person allows one paid attempt a day.';

create unique index person_profile_refreshes_one_open_key
  on app.person_profile_refreshes (person_id)
  where status in ('pending', 'dispatching');
create unique index person_profile_refreshes_one_dispatch_a_day_key
  on app.person_profile_refreshes (person_id, dispatched_on)
  where status in ('dispatching', 'completed', 'failed', 'ambiguous', 'interrupted');
create index person_profile_refreshes_person_idx
  on app.person_profile_refreshes (person_id, requested_at desc);
create index person_profile_refreshes_due_idx
  on app.person_profile_refreshes (requested_at)
  where status = 'pending';
create index person_profile_refreshes_claim_idx
  on app.person_profile_refreshes (requested_for, requested_at, id)
  where status = 'pending';
create index person_profile_refreshes_dispatching_idx
  on app.person_profile_refreshes (dispatched_at)
  where status = 'dispatching';

create table app.person_moves (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  refresh_id uuid not null,
  from_market_company_id uuid,
  to_market_company_id uuid,
  from_name text,
  to_name text,
  moved_month date,
  detected_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_moves_pkey primary key (id),
  constraint person_moves_refresh_key unique (refresh_id),
  constraint person_moves_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint person_moves_refresh_fkey
    foreign key (refresh_id) references app.person_profile_refreshes (id) on delete restrict,
  constraint person_moves_from_company_fkey
    foreign key (from_market_company_id) references app.market_companies (id) on delete restrict,
  constraint person_moves_to_company_fkey
    foreign key (to_market_company_id) references app.market_companies (id) on delete restrict,
  constraint person_moves_from_name_check check (
    from_name is null
    or (from_name = pg_catalog.btrim(from_name)
      and pg_catalog.char_length(from_name) between 1 and 300)),
  constraint person_moves_to_name_check check (
    to_name is null
    or (to_name = pg_catalog.btrim(to_name)
      and pg_catalog.char_length(to_name) between 1 and 300)),
  constraint person_moves_month_check check (
    moved_month is null
    or (pg_catalog.date_part('day', moved_month) = 1
      and moved_month between date '1900-01-01' and date '2100-01-01')),
  constraint person_moves_to_check check (
    to_name is not null or to_market_company_id is not null),
  constraint person_moves_distinct_company_check check (
    from_market_company_id is null
    or from_market_company_id is distinct from to_market_company_id)
);

comment on table app.person_moves is
  'PRO-765. A change of current employer a profile refresh found: the previous and the new employer by name and, when a tracked company holds the identifier, by company, and the month the new job started when the profile gives one. One row at most for a refresh. Personal data: a named person''s change of employer. TI-15''s erasure door deletes it. Written only by private.record_person_profile_refresh.';
comment on column app.person_moves.moved_month is
  'The first day of the month the new job started, only when the profile dates it to the month. Null when it gives a year or nothing.';

create index person_moves_person_idx
  on app.person_moves (person_id, detected_at desc);

-- Where the Ready pool queue's walk of candidacies stands. The queue looks at one window of candidacies a
-- run, by candidacy id after this cursor, and moves the cursor on whatever the window held, so people that
-- cannot be refreshed (no URL, checked recently, only approved on an archived Role) never keep an eligible
-- person out of a later window. The walk wraps to the start when a window comes back short. One row, written
-- only by private.queue_ready_pool_profile_refreshes under its advisory lock. The window size is an operator's
-- tuning knob in the table, not a Member setting.
create table app.person_profile_refresh_queue_cursor (
  singleton boolean not null default true,
  after_candidacy_id uuid,
  window_size integer not null default 2000,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_profile_refresh_queue_cursor_pkey primary key (singleton),
  constraint person_profile_refresh_queue_cursor_one_row_check check (singleton),
  constraint person_profile_refresh_queue_cursor_window_check check (
    window_size between 1 and 10000)
);
insert into app.person_profile_refresh_queue_cursor (singleton) values (true);

comment on table app.person_profile_refresh_queue_cursor is
  'PRO-765. The one row that keeps the place of the Ready pool queue''s walk of candidacies between runs. Written only by private.queue_ready_pool_profile_refreshes. No personal data.';
comment on column app.person_profile_refresh_queue_cursor.after_candidacy_id is
  'The last candidacy id of the window the previous run looked at, or null when the next run starts from the lowest id. Not a foreign key: a deleted candidacy only moves the walk on.';
comment on column app.person_profile_refresh_queue_cursor.window_size is
  'How many candidacies, by id, one run looks at. A run that finds fewer starts the walk again from the lowest id.';

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['person_profile_refreshes', 'person_moves',
    'person_profile_refresh_queue_cursor'] loop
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

-- The date a snapshot's profile is as of. An Exa schema 5 profile carries the provider's own crawl date
-- (observedAt), which can be months older than the time the snapshot was stored, so that date is used when
-- it is a readable UTC timestamp of the shape the normaliser writes, and never later than the time the
-- snapshot was stored. Any other snapshot, and an unreadable date, is as of the time it was stored.
create function private.person_profile_observed_at(
  p_provider text,
  p_schema integer,
  p_profile jsonb,
  p_observed_at timestamptz
)
returns timestamptz
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  crawled_at timestamptz;
begin
  if p_provider = 'exa' and p_schema = 5
    and pg_catalog.jsonb_typeof(p_profile -> 'observedAt') = 'string'
    and (p_profile ->> 'observedAt')
      ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
  then
    crawled_at := (p_profile ->> 'observedAt')::timestamptz;
    return least(crawled_at, p_observed_at);
  end if;
  return p_observed_at;
exception when invalid_datetime_format or datetime_field_overflow then
  return p_observed_at;
end
$function$;

-- The one definition of how fresh a person's profile is: the later of the current snapshot's date and the
-- latest completed check that found a profile (changed, unchanged or moved; a not_found check found
-- nothing). Null when the person has no current snapshot. The readiness work and the talent pool read
-- this, so a profile is old by one rule.
create function private.person_profile_fresh_at(p_person_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $function$
  select greatest(
    (select private.person_profile_observed_at(
        snapshot_row.provider, snapshot_row.profile_schema_version, snapshot_row.profile_json,
        snapshot_row.observed_at)
      from app.people as person_row
      join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = person_row.current_profile_snapshot_id
      where person_row.id = p_person_id),
    (select pg_catalog.max(refresh_row.checked_at)
      from app.person_profile_refreshes as refresh_row
      where refresh_row.person_id = p_person_id and refresh_row.status = 'completed'
        and refresh_row.outcome in ('changed', 'unchanged', 'moved')));
$function$;

-- The first moment a person may be asked about again: the latest of the fresh date and the last failed
-- dispatch, each plus the minimum interval, and the last not-found check plus the not-found wait. Days are
-- 24 hours. Null when nothing holds the person back. The domain's personProfileRefreshNextEligibleAt is the
-- same rule and the shared vectors in pgTAP 371 hold the two equal.
create function private.person_profile_refresh_next_eligible_at(
  p_fresh_at timestamptz,
  p_last_failed_dispatch_at timestamptz,
  p_last_not_found_at timestamptz,
  p_min_interval_days integer,
  p_not_found_retry_days integer
)
returns timestamptz
language sql
immutable
security definer
set search_path = ''
as $function$
  select greatest(
    p_fresh_at + pg_catalog.make_interval(hours => p_min_interval_days * 24),
    p_last_failed_dispatch_at + pg_catalog.make_interval(hours => p_min_interval_days * 24),
    p_last_not_found_at + pg_catalog.make_interval(hours => p_not_found_retry_days * 24));
$function$;

-- The LinkedIn URL a refresh asks for, in the canonical https://www. form: the person's primary URL
-- identifier first, then the one seen last. An identifier the shared normaliser cannot read is passed over.
create function private.person_profile_refresh_linkedin_url(p_person_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select 'https://www.' || private.normalize_linkedin_url(identifier_row.raw_value)
  from app.person_identifiers as identifier_row
  where identifier_row.person_id = p_person_id and identifier_row.kind = 'linkedin_url'
    and identifier_row.provider_connection_id is null
    and private.normalize_linkedin_url(identifier_row.raw_value) is not null
  order by identifier_row.is_primary desc, identifier_row.last_seen_at desc, identifier_row.id
  limit 1;
$function$;

-- Why a person cannot be refreshed, or null when they can: merged into another person, no current snapshot,
-- a snapshot that is neither Crustdata's nor Exa's (an import), or no LinkedIn URL to ask for.
create function private.person_profile_refresh_refreshability(p_person_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  person_record app.people%rowtype;
  snapshot_provider text;
begin
  select person_row.* into person_record
  from app.people as person_row
  where person_row.id = p_person_id;
  if person_record.id is null or person_record.merged_into_person_id is not null then
    return 'merged';
  end if;
  select snapshot_row.provider into snapshot_provider
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = person_record.current_profile_snapshot_id;
  if not found then
    return 'no_profile';
  end if;
  if snapshot_provider is null or snapshot_provider not in ('crust', 'exa') then
    return 'unsupported_source';
  end if;
  if private.person_profile_refresh_linkedin_url(p_person_id) is null then
    return 'no_linkedin_url';
  end if;
  return null;
end
$function$;

-- What holds a person back: the fresh date, when the next request may be made, and whether the not-found
-- wait is what sets that time. The last failed dispatch is the latest paid attempt that ended failed,
-- ambiguous or interrupted; the last not-found check is the latest completed one that found nobody.
create function private.person_profile_refresh_eligibility(
  p_person_id uuid,
  p_min_interval_days integer,
  p_not_found_retry_days integer
)
returns table (fresh_at timestamptz, next_eligible_at timestamptz, not_found_wins boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  fresh_value timestamptz := private.person_profile_fresh_at(p_person_id);
  failed_value timestamptz;
  not_found_value timestamptz;
  next_value timestamptz;
  other_value timestamptz;
begin
  select pg_catalog.max(refresh_row.dispatched_at) into failed_value
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = p_person_id
    and refresh_row.status in ('failed', 'ambiguous', 'interrupted');
  select pg_catalog.max(refresh_row.checked_at) into not_found_value
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = p_person_id and refresh_row.status = 'completed'
    and refresh_row.outcome = 'not_found';
  next_value := private.person_profile_refresh_next_eligible_at(
    fresh_value, failed_value, not_found_value, p_min_interval_days, p_not_found_retry_days);
  other_value := private.person_profile_refresh_next_eligible_at(
    fresh_value, failed_value, null, p_min_interval_days, p_not_found_retry_days);
  return query select fresh_value, next_value,
    not_found_value is not null and (other_value is null or next_value > other_value);
end
$function$;

-- Why a request cannot be made now, as one row, or no row when it can: not refreshable (merged, no_profile,
-- unsupported_source or no_linkedin_url), already_requested (a pending or dispatching row), or
-- recently_checked or not_found_recently with the time the person may be asked again.
create function private.person_profile_refresh_blocker(
  p_person_id uuid,
  p_min_interval_days integer,
  p_not_found_retry_days integer
)
returns table (reason text, next_eligible_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  refreshability text := private.person_profile_refresh_refreshability(p_person_id);
  eligibility record;
begin
  if refreshability is not null then
    return query select refreshability, null::timestamptz;
    return;
  end if;
  if exists (
    select 1 from app.person_profile_refreshes as refresh_row
    where refresh_row.person_id = p_person_id and refresh_row.status in ('pending', 'dispatching')
  ) then
    return query select 'already_requested'::text, null::timestamptz;
    return;
  end if;
  select eligibility_row.next_eligible_at, eligibility_row.not_found_wins into eligibility
  from private.person_profile_refresh_eligibility(
    p_person_id, p_min_interval_days, p_not_found_retry_days) as eligibility_row;
  if eligibility.next_eligible_at is not null
    and eligibility.next_eligible_at > pg_catalog.transaction_timestamp()
  then
    return query select
      case when eligibility.not_found_wins then 'not_found_recently' else 'recently_checked' end,
      eligibility.next_eligible_at;
  end if;
end
$function$;

-- The Company of a Role that a refresh may be requested for: the Role is not archived and its Company is
-- active and not archived. Null otherwise, and for no Role.
create function private.person_profile_refresh_role_company(p_role_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select role_row.company_id
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;
$function$;

-- What a request looks like to a caller: never the cost, the reservation, the Member, a snapshot or the key.
create function private.person_profile_refresh_json(p_row app.person_profile_refreshes)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'refreshId', p_row.id,
    'requestedFor', p_row.requested_for,
    'roleId', p_row.role_id,
    'status', p_row.status,
    'outcome', p_row.outcome,
    'resultCode', p_row.result_code,
    'requestedAt', p_row.requested_at,
    'checkedAt', p_row.checked_at);
$function$;

-- Whether a code is one the adapter reports, or payload_refused, the code the worker gives an answer whose
-- profile the sourcing normaliser refuses.
create function private.person_profile_refresh_error_code_is_known(p_code text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(p_code in (
    'provider_not_configured', 'provider_invalid_request', 'provider_authentication_failed',
    'provider_credits_exhausted', 'provider_not_entitled', 'provider_rate_limited',
    'provider_unavailable', 'provider_timeout', 'provider_response_malformed',
    'provider_response_oversized', 'provider_response_over_cardinality',
    'provider_identity_ambiguous', 'payload_refused'), false);
$function$;

-- Whether an object value is JSON null or a trimmed string of 1 to a maximum number of characters.
create function private.person_profile_refresh_json_text_or_null(p_value jsonb, p_maximum integer)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_value = 'null'::jsonb or private.career_facts_json_text(p_value, p_maximum);
$function$;

-- Whether the row of a matched answer is the normalised row of a Crustdata profile, key for key: the exact
-- keys, the bounds the sourcing normaliser's schema applies (in characters, after the trim), at least one
-- identity, a canonical LinkedIn URL, a schema 4 profile and a sha-256 checksum.
create function private.person_profile_refresh_row_is_valid(p_row jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.career_facts_json_keys_are(p_row, array[
      'providerPersonId', 'linkedinUrl', 'firstName', 'lastName', 'fullName', 'headline',
      'currentTitle', 'currentCompanyName', 'photoUrl', 'profileJson', 'contentChecksum'])
    and private.person_profile_refresh_json_text_or_null(p_row -> 'providerPersonId', 200)
    and private.person_profile_refresh_json_text_or_null(p_row -> 'firstName', 150)
    and private.person_profile_refresh_json_text_or_null(p_row -> 'lastName', 150)
    and private.career_facts_json_text(p_row -> 'fullName', 300)
    and private.person_profile_refresh_json_text_or_null(p_row -> 'headline', 500)
    and private.person_profile_refresh_json_text_or_null(p_row -> 'currentTitle', 300)
    and private.person_profile_refresh_json_text_or_null(p_row -> 'currentCompanyName', 300)
    and (p_row -> 'photoUrl' = 'null'::jsonb
      or (private.career_facts_json_text(p_row -> 'photoUrl', 2048)
        and (p_row ->> 'photoUrl') ~ '^https?://'))
    and (p_row -> 'providerPersonId' <> 'null'::jsonb or p_row -> 'linkedinUrl' <> 'null'::jsonb)
    and (p_row -> 'linkedinUrl' = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(p_row -> 'linkedinUrl') = 'string'
        and (p_row ->> 'linkedinUrl')
          = 'https://www.' || private.normalize_linkedin_url(p_row ->> 'linkedinUrl')))
    and pg_catalog.jsonb_typeof(p_row -> 'profileJson') = 'object'
    and (p_row -> 'profileJson' -> 'schemaVersion') = '4'::jsonb
    and pg_catalog.jsonb_typeof(p_row -> 'contentChecksum') = 'string'
    and (p_row ->> 'contentChecksum') ~ '^[0-9a-f]{64}$', false);
$function$;

-- Whether a month a new job started is one a move may carry: the first day of a month from 1900-01-01 to the
-- first day of the month after the one p_now is in, in UTC. A month the profile gives outside it is a
-- profile's mistake, so the application drops the month and keeps the move. The domain's
-- personProfileMovedMonthIsInRange is the same rule and the shared vectors in pgTAP 371 hold the two equal.
create function private.person_profile_refresh_moved_month_is_valid(p_month text, p_now timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    case when p_month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$'
      then p_month::date >= date '1900-01-01'
        and p_month::date <= (pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', p_now))
          + interval '1 month')::date
      else false end, false);
$function$;

-- Whether a move is the exact object the worker builds from a detected change of employer: bounded names,
-- company ids and domains, a provider for the previous employer, and a moved month that is null or one
-- private.person_profile_refresh_moved_month_is_valid accepts.
create function private.person_profile_refresh_move_is_valid(p_move jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.career_facts_json_keys_are(p_move, array[
      'fromName', 'fromProvider', 'fromProviderCompanyId', 'fromDomain', 'toName',
      'toProviderCompanyId', 'toDomain', 'movedMonth'])
    and private.person_profile_refresh_json_text_or_null(p_move -> 'fromName', 300)
    and pg_catalog.jsonb_typeof(p_move -> 'fromProvider') = 'string'
    and (p_move ->> 'fromProvider') in ('crust', 'exa')
    and private.person_profile_refresh_json_text_or_null(p_move -> 'fromProviderCompanyId', 200)
    and private.person_profile_refresh_json_text_or_null(p_move -> 'fromDomain', 253)
    and private.person_profile_refresh_json_text_or_null(p_move -> 'toName', 300)
    and private.person_profile_refresh_json_text_or_null(p_move -> 'toProviderCompanyId', 200)
    and private.person_profile_refresh_json_text_or_null(p_move -> 'toDomain', 253)
    and (p_move -> 'movedMonth' = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(p_move -> 'movedMonth') = 'string'
        and private.person_profile_refresh_moved_month_is_valid(
          p_move ->> 'movedMonth', pg_catalog.transaction_timestamp()))), false);
$function$;

-- Makes one request, or says why not, under the person's advisory key. In order: person_not_found; when a
-- Role is given, role_not_found (archived, or its Company is not active) and suppressed (the Role's Company
-- suppresses the person). Then the key's replay: the same key with the same person, origin, Role and Member
-- is the stored request (requested, was_created false), another tuple is idempotency_conflict. Then the
-- blocker: already_requested (with the open row), recently_checked or not_found_recently (with the time
-- the person may be asked again) or not_refreshable (with the reason). Otherwise the row is inserted and,
-- when asked, the outbox row that wakes the worker, in one sub-transaction, so a key or open-row collision
-- from a concurrent caller is read again and answered, never raised.
create function private.queue_person_profile_refresh(
  p_person_id uuid,
  p_requested_for text,
  p_role_id uuid,
  p_member_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_emit_event boolean
)
returns table (
  outcome text,
  refresh_id uuid,
  next_eligible_at timestamptz,
  reason text,
  was_created boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
  existing_record app.person_profile_refreshes%rowtype;
  blocker record;
  company_id_value uuid;
  new_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (select 1 from app.people as person_row where person_row.id = p_person_id) then
    return query select 'person_not_found'::text, null::uuid, null::timestamptz, null::text, false;
    return;
  end if;
  if p_role_id is not null then
    company_id_value := private.person_profile_refresh_role_company(p_role_id);
    if company_id_value is null then
      return query select 'role_not_found'::text, null::uuid, null::timestamptz, null::text, false;
      return;
    end if;
    if private.find_person_suppression(company_id_value, p_person_id) is not null then
      return query select 'suppressed'::text, null::uuid, null::timestamptz, null::text, false;
      return;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('person-profile-refresh:' || p_person_id::text, 0));

  select refresh_row.* into existing_record
  from app.person_profile_refreshes as refresh_row
  where refresh_row.idempotency_key = p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.person_id = p_person_id and existing_record.requested_for = p_requested_for
      and existing_record.role_id is not distinct from p_role_id
      and existing_record.requested_by_member_id is not distinct from p_member_id
    then
      return query select 'requested'::text, existing_record.id, null::timestamptz, null::text,
        false;
    else
      return query select 'idempotency_conflict'::text, null::uuid, null::timestamptz,
        null::text, false;
    end if;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  select blocker_row.reason, blocker_row.next_eligible_at into blocker
  from private.person_profile_refresh_blocker(
    p_person_id, policy_record.profile_refresh_min_interval_days,
    policy_record.profile_refresh_not_found_retry_days) as blocker_row;
  if blocker.reason is not null then
    if blocker.reason = 'already_requested' then
      return query select 'already_requested'::text, refresh_row.id, null::timestamptz,
        null::text, false
      from app.person_profile_refreshes as refresh_row
      where refresh_row.person_id = p_person_id and refresh_row.status in ('pending', 'dispatching');
    elsif blocker.reason in ('recently_checked', 'not_found_recently') then
      return query select blocker.reason, null::uuid, blocker.next_eligible_at, null::text, false;
    else
      return query select 'not_refreshable'::text, null::uuid, null::timestamptz,
        blocker.reason, false;
    end if;
    return;
  end if;

  begin
    insert into app.person_profile_refreshes (
      id, person_id, requested_for, role_id, requested_by_member_id, idempotency_key,
      correlation_id
    ) values (
      new_id, p_person_id, p_requested_for, p_role_id, p_member_id, p_idempotency_key,
      p_correlation_id);
    if p_emit_event then
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id
      ) values (
        outbox_id, 'person_profile_refresh', new_id,
        'provena/person-profile-refresh.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'correlationId', p_correlation_id,
          'causationId', null,
          'outboxEventId', outbox_id,
          'companyId', null,
          'roleId', null,
          'candidacyId', null,
          'recordId', new_id),
        1, 'person-profile-refresh.requested.v1:' || new_id::text, p_correlation_id);
    end if;
  exception when unique_violation then
    select refresh_row.* into existing_record
    from app.person_profile_refreshes as refresh_row
    where refresh_row.idempotency_key = p_idempotency_key;
    if existing_record.id is not null then
      if existing_record.person_id = p_person_id and existing_record.requested_for = p_requested_for
        and existing_record.role_id is not distinct from p_role_id
        and existing_record.requested_by_member_id is not distinct from p_member_id
      then
        return query select 'requested'::text, existing_record.id, null::timestamptz,
          null::text, false;
      else
        return query select 'idempotency_conflict'::text, null::uuid, null::timestamptz,
          null::text, false;
      end if;
    else
      return query select 'already_requested'::text, refresh_row.id, null::timestamptz,
        null::text, false
      from app.person_profile_refreshes as refresh_row
      where refresh_row.person_id = p_person_id and refresh_row.status in ('pending', 'dispatching');
    end if;
    return;
  end;
  return query select 'requested'::text, new_id, null::timestamptz, null::text, true;
end
$function$;

-- Ends the paid attempts a crash left behind: up to a hundred dispatching rows that have been dispatching
-- for 15 minutes or more are taken, oldest first and skipping a row another transaction holds, and each
-- one's reservation is settled at its reserve as an estimate (cost_reported false). The row ends
-- interrupted, charged that reserve, and is never sent again. A reservation that timed out meanwhile is
-- settled late, which charges the cost the same way; any other answer is a fault and raises. Returns how
-- many rows it ended.
create function private.interrupt_stale_person_profile_refreshes(p_now timestamptz)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  stale_record app.person_profile_refreshes%rowtype;
  settled_outcome text;
  interrupted integer := 0;
begin
  for stale_record in
    select refresh_row.*
    from app.person_profile_refreshes as refresh_row
    where refresh_row.status = 'dispatching'
      and refresh_row.dispatched_at <= p_now - pg_catalog.make_interval(mins => 15)
    order by refresh_row.dispatched_at, refresh_row.id
    limit 100
    for update skip locked
  loop
    select settle_row.outcome into settled_outcome
    from private.settle_talent_intelligence_spend(
      stale_record.reservation_id, 'settled', stale_record.reserved_micro_usd, false) as settle_row;
    if settled_outcome is distinct from 'settled' and settled_outcome is distinct from 'late_settled'
    then
      raise exception using errcode = '55000',
        message = 'A profile refresh reservation did not settle.';
    end if;
    update app.person_profile_refreshes as refresh_row set
      status = 'interrupted',
      result_code = 'lookup_interrupted',
      credits_used_milli = null,
      cost_micro_usd = stale_record.reserved_micro_usd,
      cost_reported = false,
      checked_at = p_now,
      updated_at = p_now,
      lock_version = refresh_row.lock_version + 1
    where refresh_row.id = stale_record.id;
    interrupted := interrupted + 1;
  end loop;
  return interrupted;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Web doors
-- ---------------------------------------------------------------------------

-- A Member asks for a refresh. Checks, in order: the active Member pair, the request's shape (a person, a
-- correlation id and a key of 1 to 128 characters; a key is namespaced by the Member so two Members cannot
-- collide), then private.queue_person_profile_refresh with the origin member, and the event that wakes the
-- worker. A Role is optional; with one, that Role's client suppression applies. A people row is global, so a
-- request with no Role checks none. The answer names the request or its blocker and never the cost.
-- Outcomes: requested, already_requested, recently_checked, not_found_recently, suppressed,
-- not_refreshable, person_not_found, role_not_found, idempotency_conflict, invalid_request,
-- actor_forbidden.
create function private.request_person_profile_refresh(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_person_id uuid,
  p_role_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  refresh_json jsonb,
  next_eligible_at timestamptz,
  reason text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
  refresh_record app.person_profile_refreshes%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::timestamptz, null::text;
    return;
  end if;
  if p_person_id is null or p_correlation_id is null or p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 128
  then
    return query select 'invalid_request'::text, null::jsonb, null::timestamptz, null::text;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_person_profile_refresh(
    p_person_id, 'member', p_role_id, p_actor_member_id,
    'member:' || p_actor_member_id::text || ':' || p_idempotency_key, p_correlation_id, true
  ) as queue_row;
  if queued.refresh_id is not null then
    select refresh_row.* into refresh_record
    from app.person_profile_refreshes as refresh_row
    where refresh_row.id = queued.refresh_id;
  end if;
  return query select queued.outcome,
    case when refresh_record.id is not null
      then private.person_profile_refresh_json(refresh_record) end,
    queued.next_eligible_at, queued.reason;
end
$function$;

-- What an active Member sees of one person's refreshes. Checks the active Member pair, then the person
-- (person_not_found). refresh_json holds personId; profileObservedAt, the date of the current profile;
-- lastCheckedAt and lastOutcome of the latest completed refresh; stale, whether the profile is as old as the
-- policy's stale age; nextEligibleAt, when a new request may be made (null once it may); refreshable;
-- openRefresh, the pending or dispatching request; refreshes, the latest ten, newest first; and moves, the
-- latest five changes of employer, which name the employers. No cost, Member, key or snapshot id is
-- returned. Takes no lock and writes nothing.
-- Outcomes: loaded, person_not_found, actor_forbidden.
create function private.load_person_profile_refreshes(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_person_id uuid
)
returns table (outcome text, refresh_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  policy_record app.talent_intelligence_policy_versions%rowtype;
  eligibility record;
  last_record app.person_profile_refreshes%rowtype;
  open_record app.person_profile_refreshes%rowtype;
  observed_value timestamptz;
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
  if p_person_id is null
    or not exists (select 1 from app.people as person_row where person_row.id = p_person_id)
  then
    return query select 'person_not_found'::text, null::jsonb;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  select eligibility_row.fresh_at, eligibility_row.next_eligible_at into eligibility
  from private.person_profile_refresh_eligibility(
    p_person_id, policy_record.profile_refresh_min_interval_days,
    policy_record.profile_refresh_not_found_retry_days) as eligibility_row;
  select private.person_profile_observed_at(
    snapshot_row.provider, snapshot_row.profile_schema_version, snapshot_row.profile_json,
    snapshot_row.observed_at) into observed_value
  from app.people as person_row
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = person_row.current_profile_snapshot_id
  where person_row.id = p_person_id;
  select refresh_row.* into last_record
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = p_person_id and refresh_row.status = 'completed'
  order by refresh_row.checked_at desc, refresh_row.id
  limit 1;
  select refresh_row.* into open_record
  from app.person_profile_refreshes as refresh_row
  where refresh_row.person_id = p_person_id and refresh_row.status in ('pending', 'dispatching');

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'personId', p_person_id,
    'profileObservedAt', observed_value,
    'lastCheckedAt', last_record.checked_at,
    'lastOutcome', last_record.outcome,
    'stale', coalesce(eligibility.fresh_at
      <= now_ts - pg_catalog.make_interval(hours => policy_record.profile_refresh_stale_after_days * 24),
      false),
    'nextEligibleAt', case when eligibility.next_eligible_at > now_ts
      then eligibility.next_eligible_at end,
    'refreshable', private.person_profile_refresh_refreshability(p_person_id) is null,
    'openRefresh', case when open_record.id is not null
      then private.person_profile_refresh_json(open_record) end,
    'refreshes', coalesce((
      select pg_catalog.jsonb_agg(private.person_profile_refresh_json(refresh_row)
        order by refresh_row.requested_at desc, refresh_row.id)
      from app.person_profile_refreshes as refresh_row
      where refresh_row.id in (
        select recent_row.id
        from app.person_profile_refreshes as recent_row
        where recent_row.person_id = p_person_id
        order by recent_row.requested_at desc, recent_row.id
        limit 10)), '[]'::jsonb),
    'moves', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'fromName', move_row.from_name,
          'toName', move_row.to_name,
          'fromMarketCompanyId', move_row.from_market_company_id,
          'toMarketCompanyId', move_row.to_market_company_id,
          'movedMonth', move_row.moved_month,
          'detectedAt', move_row.detected_at)
        order by move_row.detected_at desc, move_row.id)
      from (
        select moves.*
        from app.person_moves as moves
        where moves.person_id = p_person_id
        order by moves.detected_at desc, moves.id
        limit 5) as move_row), '[]'::jsonb));
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors
-- ---------------------------------------------------------------------------

-- The talent pool asks before it matches a person to a Role. Worker only. The Role is required; the key is
-- namespaced pool-match:. The rules, the event and the answers are those of the Member door.
-- Outcomes: requested, already_requested, recently_checked, not_found_recently, suppressed,
-- not_refreshable, person_not_found, role_not_found, idempotency_conflict, invalid_request.
create function private.request_person_profile_refresh_for_pool_match(
  p_person_id uuid,
  p_role_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  refresh_json jsonb,
  next_eligible_at timestamptz,
  reason text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
  refresh_record app.person_profile_refreshes%rowtype;
begin
  if p_person_id is null or p_role_id is null or p_correlation_id is null
    or p_idempotency_key is null or pg_catalog.char_length(p_idempotency_key) not between 1 and 128
  then
    return query select 'invalid_request'::text, null::jsonb, null::timestamptz, null::text;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_person_profile_refresh(
    p_person_id, 'pool_match', p_role_id, null, 'pool-match:' || p_idempotency_key,
    p_correlation_id, true) as queue_row;
  if queued.refresh_id is not null then
    select refresh_row.* into refresh_record
    from app.person_profile_refreshes as refresh_row
    where refresh_row.id = queued.refresh_id;
  end if;
  return query select queued.outcome,
    case when refresh_record.id is not null
      then private.person_profile_refresh_json(refresh_record) end,
    queued.next_eligible_at, queued.reason;
end
$function$;

-- Tops up the Ready pool's open requests to p_limit, for the hourly run. It walks the candidacies a window
-- at a time, by candidacy id after the cursor in app.person_profile_refresh_queue_cursor, and looks at one
-- window a run (window_size candidacies, 2000 unless the owner changed it). The window is taken by primary key
-- before any join or filter, so a run costs the window and never the Ready pool, and the cursor moves to the
-- window's last id whatever the window held, so people that cannot be refreshed never keep an eligible
-- person out of a later window. A window that comes back short wraps the walk to the lowest id.
--
-- Within the window it takes the people with an approved candidacy (cpl_approved) whose current snapshot is
-- Crustdata's or Exa's, who are not merged and hold a LinkedIn URL identifier, with no check that found a
-- profile since the stale age and no open or already queued request today. Of those it keeps the people
-- who are unblocked by the interval, the not-found wait and a failed attempt, and refreshable, and whose
-- profile is stale by private.person_profile_fresh_at (the rule the interval reads, so an Exa crawl date
-- counts), each with one Role: the one whose candidacy changed last, among the Roles that are not archived,
-- whose Company is active and does not suppress the person. The stalest profiles of the window come first,
-- then the person id, and the request is made through private.queue_person_profile_refresh with the origin
-- ready_pool, the key ready-pool:<person>:<UTC day> and no event, so the hourly claim finds it. It tops up to
-- p_limit minus the open ready_pool rows, so a run that finds the pool full queues nothing and does not move
-- the cursor. p_limit is 1 to 200 and the correlation id is required, else invalid_request. A queue lock
-- taken first keeps two queue runs from waiting on each other's person locks and from sharing a window.
-- Outcomes: queued, empty, invalid_request.
create function private.queue_ready_pool_profile_refreshes(p_limit integer, p_correlation_id uuid)
returns table (outcome text, queued_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  today_text text := pg_catalog.to_char(pg_catalog.timezone('UTC', now_ts), 'YYYY-MM-DD');
  policy_record app.talent_intelligence_policy_versions%rowtype;
  cursor_record app.person_profile_refresh_queue_cursor%rowtype;
  threshold timestamptz;
  room integer;
  window_start uuid;
  window_last uuid;
  window_count integer;
  pick record;
  queued record;
  created integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 200 or p_correlation_id is null then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('person-profile-refresh-queue', 0));
  policy_record := private.current_talent_intelligence_policy();
  threshold := now_ts
    - pg_catalog.make_interval(hours => policy_record.profile_refresh_stale_after_days * 24);
  select p_limit - pg_catalog.count(*)::integer into room
  from app.person_profile_refreshes as refresh_row
  where refresh_row.requested_for = 'ready_pool' and refresh_row.status in ('pending', 'dispatching');
  if room <= 0 then
    return query select 'empty'::text, 0;
    return;
  end if;

  select cursor_row.* into cursor_record
  from app.person_profile_refresh_queue_cursor as cursor_row
  where cursor_row.singleton
  for update;
  if cursor_record.singleton is null then
    raise exception using errcode = '55000',
      message = 'The profile refresh queue cursor row is missing.';
  end if;
  window_start := coalesce(cursor_record.after_candidacy_id,
    '00000000-0000-0000-0000-000000000000'::uuid);
  select pg_catalog.count(*)::integer, (pg_catalog.array_agg(window_row.id order by window_row.id desc))[1]
  into window_count, window_last
  from (
    select candidacy_row.id
    from app.candidacies as candidacy_row
    where candidacy_row.id > window_start
    order by candidacy_row.id
    limit cursor_record.window_size
  ) as window_row;
  update app.person_profile_refresh_queue_cursor as cursor_row set
    after_candidacy_id = case when window_count < cursor_record.window_size then null else window_last end,
    updated_at = now_ts
  where cursor_row.singleton;
  if window_count = 0 then
    return query select 'empty'::text, 0;
    return;
  end if;

  for pick in
    with pool as (
      select distinct candidacy_row.person_id
      from app.candidacies as candidacy_row
      where candidacy_row.id > window_start and candidacy_row.id <= window_last
        and candidacy_row.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
    ),
    candidates as (
      select person_row.id as person_id
      from pool as pool_row
      join app.people as person_row on person_row.id = pool_row.person_id
      join app.person_profile_snapshots as snapshot_row
        on snapshot_row.id = person_row.current_profile_snapshot_id
      where person_row.merged_into_person_id is null
        and snapshot_row.provider in ('crust', 'exa')
        and (snapshot_row.provider = 'exa' or snapshot_row.observed_at <= threshold)
        and exists (
          select 1 from app.person_identifiers as identifier_row
          where identifier_row.person_id = person_row.id and identifier_row.kind = 'linkedin_url'
            and identifier_row.provider_connection_id is null)
        and not exists (
          select 1 from app.person_profile_refreshes as checked_row
          where checked_row.person_id = person_row.id and checked_row.status = 'completed'
            and checked_row.outcome in ('changed', 'unchanged', 'moved')
            and checked_row.checked_at > threshold)
        and not exists (
          select 1 from app.person_profile_refreshes as open_row
          where open_row.person_id = person_row.id and open_row.status in ('pending', 'dispatching'))
        and not exists (
          select 1 from app.person_profile_refreshes as today_row
          where today_row.idempotency_key = 'ready-pool:' || person_row.id::text || ':' || today_text)
    )
    select candidate_row.person_id, role_row.role_id, eligibility.fresh_at
    from candidates as candidate_row
    cross join lateral private.person_profile_refresh_eligibility(
      candidate_row.person_id, policy_record.profile_refresh_min_interval_days,
      policy_record.profile_refresh_not_found_retry_days) as eligibility
    cross join lateral (
      select candidacy_row.role_id
      from app.candidacies as candidacy_row
      join app.roles as scope_row on scope_row.id = candidacy_row.role_id
      join app.companies as company_row on company_row.id = scope_row.company_id
      where candidacy_row.person_id = candidate_row.person_id
        and candidacy_row.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
        and scope_row.archived_at is null
        and company_row.status = 'active'::app.company_status
        and company_row.archived_at is null
        and private.find_person_suppression(scope_row.company_id, candidate_row.person_id) is null
      order by candidacy_row.updated_at desc, candidacy_row.id
      limit 1
    ) as role_row
    where eligibility.fresh_at <= threshold
      and (eligibility.next_eligible_at is null or eligibility.next_eligible_at <= now_ts)
      and private.person_profile_refresh_refreshability(candidate_row.person_id) is null
    order by eligibility.fresh_at, candidate_row.person_id
    limit room
  loop
    select queue_row.* into queued
    from private.queue_person_profile_refresh(
      pick.person_id, 'ready_pool', pick.role_id, null,
      'ready-pool:' || pick.person_id::text || ':' || today_text, p_correlation_id, false
    ) as queue_row;
    if queued.was_created then
      created := created + 1;
    end if;
  end loop;

  return query select case when created > 0 then 'queued' else 'empty' end, created;
end
$function$;

-- Settles the paid attempts a crash left behind (private.interrupt_stale_person_profile_refreshes), ends
-- the pending requests nobody worked in 14 days (not_sent, expired; at most 500 a call, skipping rows another
-- transaction holds), then names up to p_limit pending requests that are not in p_excluded and not waiting
-- on a refused provider (not_before): a Member's first, then the talent pool's, then the Ready pool's,
-- oldest first. refreshes_json is [{refreshId, requestedFor}]: no person, Role or profile is named. It takes
-- no lock on the rows it names, because begin fences each one. p_limit is 1 to 20 and p_excluded at most 500
-- ids, one-dimensional, none null, else invalid_request. interrupted_count is how many attempts were ended.
-- Outcomes: claimed, empty, invalid_request.
create function private.claim_person_profile_refreshes(p_limit integer, p_excluded uuid[])
returns table (outcome text, interrupted_count integer, refreshes_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  interrupted integer;
  chosen jsonb;
begin
  if p_limit is null or p_limit not between 1 and 20
    or p_excluded is null
    or (pg_catalog.cardinality(p_excluded) > 0
      and pg_catalog.array_ndims(p_excluded) is distinct from 1)
    or pg_catalog.cardinality(p_excluded) > 500
    or exists (
      select 1 from pg_catalog.unnest(p_excluded) as excluded_row (id)
      where excluded_row.id is null)
  then
    return query select 'invalid_request'::text, null::integer, null::jsonb;
    return;
  end if;

  interrupted := private.interrupt_stale_person_profile_refreshes(now_ts);

  with expiring as (
    select refresh_row.id
    from app.person_profile_refreshes as refresh_row
    where refresh_row.status = 'pending'
      and refresh_row.requested_at <= now_ts - pg_catalog.make_interval(days => 14)
    order by refresh_row.requested_at, refresh_row.id
    limit 500
    for update skip locked
  )
  update app.person_profile_refreshes as refresh_row set
    status = 'not_sent',
    result_code = 'expired',
    checked_at = now_ts,
    updated_at = now_ts,
    lock_version = refresh_row.lock_version + 1
  from expiring as expiring_row
  where refresh_row.id = expiring_row.id;

  -- Each origin is read in its own order through person_profile_refreshes_claim_idx, at most p_limit rows
  -- each, so the claim never sorts the pending rows; the three short lists are then ranked by origin.
  select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'refreshId', next_row.id, 'requestedFor', next_row.requested_for)
      order by next_row.origin_rank, next_row.requested_at, next_row.id), '[]'::jsonb)
  into chosen
  from (
    select ranked_row.id, ranked_row.requested_for, ranked_row.requested_at, ranked_row.origin_rank
    from (
      (select refresh_row.id, refresh_row.requested_for, refresh_row.requested_at, 0 as origin_rank
        from app.person_profile_refreshes as refresh_row
        where refresh_row.status = 'pending' and refresh_row.requested_for = 'member'
          and (refresh_row.not_before is null or refresh_row.not_before <= now_ts)
          and not (refresh_row.id = any (p_excluded))
        order by refresh_row.requested_at, refresh_row.id
        limit p_limit)
      union all
      (select refresh_row.id, refresh_row.requested_for, refresh_row.requested_at, 1
        from app.person_profile_refreshes as refresh_row
        where refresh_row.status = 'pending' and refresh_row.requested_for = 'pool_match'
          and (refresh_row.not_before is null or refresh_row.not_before <= now_ts)
          and not (refresh_row.id = any (p_excluded))
        order by refresh_row.requested_at, refresh_row.id
        limit p_limit)
      union all
      (select refresh_row.id, refresh_row.requested_for, refresh_row.requested_at, 2
        from app.person_profile_refreshes as refresh_row
        where refresh_row.status = 'pending' and refresh_row.requested_for = 'ready_pool'
          and (refresh_row.not_before is null or refresh_row.not_before <= now_ts)
          and not (refresh_row.id = any (p_excluded))
        order by refresh_row.requested_at, refresh_row.id
        limit p_limit)
    ) as ranked_row
    order by ranked_row.origin_rank, ranked_row.requested_at, ranked_row.id
    limit p_limit
  ) as next_row;

  return query select
    case when pg_catalog.jsonb_array_length(chosen) = 0 then 'empty' else 'claimed' end,
    interrupted, chosen;
end
$function$;

-- Admits one paid call, or ends or holds the request. It locks the refresh row and answers not_found (no
-- such row) or not_eligible (not pending, or waiting on a refused provider). The request is then checked
-- again, before any money moves, and ended (not_sent, with the code) when it no longer holds: the person
-- was merged (merged), is no longer refreshable (not_refreshable, no_linkedin_url), the Role is archived or
-- its Company inactive (role_unavailable), the Role's Company now suppresses the person (suppressed), a
-- Ready pool request whose person left the pool or whose profile is no longer stale (no_longer_due), a check
-- landed since the request or the interval has not passed (no_longer_due), or the Crustdata connection is
-- revoked (connection_unavailable). Then the account's Crustdata pacing: waiting gives the time the next call
-- may be admitted.
--
-- A call then needs room. Under the day's row lock, what refreshes hold and have spent today plus the
-- reserve over the policy's daily limit answers daily_limit_reached (a limit of 0 pauses refreshes), and the
-- reserve over what the cap leaves answers cap_reached; neither writes anything. Otherwise the reservation
-- (key person-profile-refresh:<refresh id>:<attempt>, the purpose profile_refresh) and the dispatching row,
-- with the reserve and the credit price fixed, are written in this transaction, before the call. A second
-- paid attempt for the person on the same UTC day violates the unique index, which rolls the sub-transaction
-- back, reservation included, and answers not_eligible. admitted returns the canonical URL to ask for, the
-- current snapshot, and its career history for the move rule (null when the snapshot is redacted or not
-- readable). No name, URL or profile is stored by this door.
-- Outcomes: admitted, waiting, cap_reached, daily_limit_reached, not_eligible, ended, not_found,
-- invalid_request.
create function private.begin_person_profile_refresh(p_refresh_id uuid)
returns table (
  outcome text,
  linkedin_url text,
  previous_snapshot_id uuid,
  previous_history jsonb,
  result_code text,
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
  refresh_record app.person_profile_refreshes%rowtype;
  policy_record app.talent_intelligence_policy_versions%rowtype;
  person_record app.people%rowtype;
  snapshot_record record;
  eligibility record;
  refreshability text;
  end_code text;
  company_id_value uuid;
  connection_id_value uuid;
  linkedin_value text;
  admission jsonb;
  day_record app.talent_intelligence_spend_days%rowtype;
  used_micro_usd bigint;
  reserved record;
  cap_hit boolean := false;
  reserve_refused boolean := false;
  history_value jsonb;
begin
  if p_refresh_id is null then
    return query select 'invalid_request'::text, null::text, null::uuid, null::jsonb,
      null::text, null::timestamptz;
    return;
  end if;

  select refresh_row.* into refresh_record
  from app.person_profile_refreshes as refresh_row
  where refresh_row.id = p_refresh_id
  for update;
  if refresh_record.id is null then
    return query select 'not_found'::text, null::text, null::uuid, null::jsonb, null::text,
      null::timestamptz;
    return;
  end if;
  if refresh_record.status <> 'pending'
    or (refresh_record.not_before is not null and refresh_record.not_before > now_ts)
  then
    return query select 'not_eligible'::text, null::text, null::uuid, null::jsonb, null::text,
      null::timestamptz;
    return;
  end if;

  policy_record := private.current_talent_intelligence_policy();
  refreshability := private.person_profile_refresh_refreshability(refresh_record.person_id);
  select eligibility_row.fresh_at, eligibility_row.next_eligible_at into eligibility
  from private.person_profile_refresh_eligibility(
    refresh_record.person_id, policy_record.profile_refresh_min_interval_days,
    policy_record.profile_refresh_not_found_retry_days) as eligibility_row;
  if refresh_record.role_id is not null then
    company_id_value := private.person_profile_refresh_role_company(refresh_record.role_id);
  end if;

  if refreshability = 'merged' then
    end_code := 'merged';
  elsif refreshability in ('no_profile', 'unsupported_source') then
    end_code := 'not_refreshable';
  elsif refreshability = 'no_linkedin_url' then
    end_code := 'no_linkedin_url';
  elsif refresh_record.role_id is not null and company_id_value is null then
    end_code := 'role_unavailable';
  elsif refresh_record.role_id is not null
    and private.find_person_suppression(company_id_value, refresh_record.person_id) is not null
  then
    end_code := 'suppressed';
  elsif refresh_record.requested_for = 'ready_pool'
    and (not exists (
        select 1 from app.candidacies as candidacy_row
        where candidacy_row.person_id = refresh_record.person_id
          and candidacy_row.role_id = refresh_record.role_id
          and candidacy_row.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state)
      or eligibility.fresh_at is null
      or eligibility.fresh_at > now_ts
        - pg_catalog.make_interval(hours => policy_record.profile_refresh_stale_after_days * 24))
  then
    end_code := 'no_longer_due';
  elsif eligibility.next_eligible_at is not null and eligibility.next_eligible_at > now_ts then
    end_code := 'no_longer_due';
  end if;
  if end_code is null then
    connection_id_value := private.ensure_global_provider_connection_id('crust');
    if connection_id_value is null then
      end_code := 'connection_unavailable';
    end if;
  end if;
  if end_code is not null then
    update app.person_profile_refreshes as refresh_row set
      status = 'not_sent',
      result_code = end_code,
      checked_at = now_ts,
      updated_at = now_ts,
      lock_version = refresh_row.lock_version + 1
    where refresh_row.id = refresh_record.id;
    return query select 'ended'::text, null::text, null::uuid, null::jsonb, end_code,
      null::timestamptz;
    return;
  end if;

  admission := private.admit_crust_token_rate(pg_catalog.gen_random_uuid(), 'profile', 15, true);
  if admission ->> 'outcome' is distinct from 'admitted' then
    if admission ->> 'outcome' = 'waiting' then
      return query select 'waiting'::text, null::text, null::uuid, null::jsonb, null::text,
        (admission ->> 'nextEligibleAt')::timestamptz;
    else
      return query select 'invalid_request'::text, null::text, null::uuid, null::jsonb,
        null::text, null::timestamptz;
    end if;
    return;
  end if;

  day_record := private.ensure_talent_intelligence_spend_day(today);
  select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.settled_micro_usd
      else 0 end), 0)::bigint
  into used_micro_usd
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.spend_day_id = day_record.id
    and reservation_row.purpose = 'profile_refresh';
  if used_micro_usd + policy_record.profile_refresh_reserve_micro_usd
    > policy_record.profile_refresh_daily_limit_micro_usd
  then
    return query select 'daily_limit_reached'::text, null::text, null::uuid, null::jsonb,
      null::text, null::timestamptz;
    return;
  end if;

  select person_row.* into person_record
  from app.people as person_row
  where person_row.id = refresh_record.person_id;
  linkedin_value := private.person_profile_refresh_linkedin_url(refresh_record.person_id);

  begin
    select reserve_row.* into reserved
    from private.reserve_talent_intelligence_spend(
      'person-profile-refresh:' || refresh_record.id::text || ':'
        || (refresh_record.attempts + 1)::text,
      'profile_refresh', policy_record.profile_refresh_reserve_micro_usd) as reserve_row;
    if reserved.outcome = 'cap_reached' then
      cap_hit := true;
    elsif reserved.outcome is distinct from 'admitted' then
      reserve_refused := true;
    else
      update app.person_profile_refreshes as refresh_row set
        status = 'dispatching',
        attempts = refresh_row.attempts + 1,
        not_before = null,
        provider_connection_id = connection_id_value,
        reservation_id = reserved.reservation_id,
        reserved_micro_usd = policy_record.profile_refresh_reserve_micro_usd,
        credit_price_micro_usd = policy_record.crustdata_credit_price_micro_usd,
        previous_snapshot_id = person_record.current_profile_snapshot_id,
        dispatched_at = now_ts,
        dispatched_on = today,
        updated_at = now_ts,
        lock_version = refresh_row.lock_version + 1
      where refresh_row.id = refresh_record.id;
    end if;
  exception when unique_violation then
    return query select 'not_eligible'::text, null::text, null::uuid, null::jsonb, null::text,
      null::timestamptz;
    return;
  end;
  if cap_hit then
    return query select 'cap_reached'::text, null::text, null::uuid, null::jsonb, null::text,
      null::timestamptz;
    return;
  end if;
  if reserve_refused then
    return query select 'invalid_request'::text, null::text, null::uuid, null::jsonb,
      null::text, null::timestamptz;
    return;
  end if;

  select snapshot_row.provider as provider, snapshot_row.profile_schema_version as schema_version,
    snapshot_row.profile_json as profile_json, snapshot_row.profile_redacted_at as redacted_at
  into snapshot_record
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = person_record.current_profile_snapshot_id;
  if snapshot_record.provider is not null
    and private.person_career_facts_snapshot_is_usable(
      snapshot_record.provider, snapshot_record.schema_version, snapshot_record.redacted_at)
  then
    history_value := private.career_history_of_snapshot(
      snapshot_record.provider, snapshot_record.schema_version, snapshot_record.profile_json);
  end if;

  return query select 'admitted'::text, linkedin_value, person_record.current_profile_snapshot_id,
    history_value, null::text, null::timestamptz;
end
$function$;

-- The career history of a profile, in the exact projection the career facts claim hands the worker: the
-- provider, the schema version, the collection evidence and the two job lists, and never a name, a school,
-- a location, a link or profile text. The move rule compares the history of the new profile, read here
-- before the answer is stored, with the history begin returned, so the one reader of both is the database's.
-- Reads no table. invalid_request unless the provider and schema are ones career facts reads (Crustdata 3 or
-- 4, Exa 5) and the profile is a JSON object.
-- Outcomes: read, invalid_request.
create function private.read_profile_career_history(
  p_provider text,
  p_schema_version integer,
  p_profile jsonb
)
returns table (outcome text, history jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_provider is null or p_schema_version is null
    or not private.person_career_facts_snapshot_is_usable(p_provider, p_schema_version, null)
    or pg_catalog.jsonb_typeof(p_profile) is distinct from 'object'
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  return query select 'read'::text,
    private.career_history_of_snapshot(p_provider, p_schema_version, p_profile);
end
$function$;

-- Settles one paid attempt and stores what it found. p_answer is one of matched, not_found, redacted,
-- failed, ambiguous and refused. Checks first, writing nothing, and answers invalid_request: the credits
-- (0 to 1000000 thousandths, never with refused), the retry-after (0 to 86400000 ms, only with refused), an
-- error code from private.person_profile_refresh_error_code_is_known (required for failed and refused,
-- for ambiguous one of provider_timeout and provider_unavailable, none otherwise), p_row present exactly
-- for matched and valid (private.person_profile_refresh_row_is_valid), and p_move null or valid and only
-- for matched. The row is then locked: no such row is not_found, a row that is not dispatching (a claim
-- interrupted it) is unchanged and charges nothing again. A retry-after sets the account's Crustdata
-- cooldown.
--
-- refused: the provider refused before any charge. The reservation is released (not_sent) and the row goes
-- back to pending with not_before at the later of the retry-after and 15 minutes, its attempt counted, and
-- answers released; the third refusal ends it not_sent with retries_exhausted and answers recorded. Any
-- other answer settles the reservation first, at the cost the reported credits and the attempt's credit
-- price give, or at the reserve as an estimate (cost_reported false) when none were reported:
--   not_found, redacted   completed, outcome not_found (result_code provider_redacted for redacted)
--   failed                failed (identity_ambiguous, payload_refused, else provider_failed)
--   ambiguous             ambiguous (provider_timeout, else provider_unavailable)
--   matched               the answer is stored as below
-- A matched answer for a person who is merged is failed with merged, and one for a person the request's
-- Role's Company suppresses is failed with suppressed, and nothing is stored. An identifier held by another
-- person, or a snapshot of another person, is failed with identity_conflict. A snapshot that was redacted
-- and holds the same profile is failed with snapshot_redacted. Otherwise the snapshot (when new), the
-- identifiers and the person are written with the statements of private.persist_sourcing_run_chunk_bound,
-- marked below. The outcome is unchanged when the person's current snapshot is still the one begin held,
-- and then the person is not written; otherwise changed. A changed answer with p_move links the two
-- employers through private.person_employment_stint_link; both linking to one tracked company is no move,
-- else a person_moves row is stored and the outcome is moved. A move sent with an unchanged answer is
-- ignored, so the door never fails after storing.
-- Outcomes: recorded (with the outcome and result code), released, unchanged, not_found, invalid_request.
create function private.record_person_profile_refresh(
  p_refresh_id uuid,
  p_answer text,
  p_credits_used_milli bigint,
  p_retry_after_ms bigint,
  p_error_code text,
  p_row jsonb,
  p_move jsonb
)
returns table (outcome text, refresh_outcome text, result_code text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  recorded_time timestamptz := pg_catalog.transaction_timestamp();
  refresh_record app.person_profile_refreshes%rowtype;
  gate_outcome text;
  settled_outcome text;
  cost bigint;
  reported boolean := p_credits_used_milli is not null;
  final_status text;
  final_outcome text;
  final_code text;
  result_snapshot uuid;
  merged_into uuid;
  suppression_company_id uuid;
  snapshot_owner uuid;
  snapshot_redacted timestamptz;
  current_before uuid;
  current_after uuid;
  from_link record;
  to_link record;
  from_company_id uuid;
  to_company_id uuid;
  connection_id_value uuid;
  provider_person_id_value text;
  linkedin_normalized_value text;
  first_name_value text;
  last_name_value text;
  full_name_value text;
  headline_value text;
  title_value text;
  company_name_value text;
  photo_url_value text;
  profile_json_value jsonb;
  profile_schema_version_value integer;
  checksum_value text;
  external_profile_id_value text;
  provider_identifier app.person_identifiers%rowtype;
  network_identifier app.person_identifiers%rowtype;
  person_id_value uuid;
  snapshot_id_value uuid;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  connection_record app.provider_connections%rowtype;
  evidence_scope_value text;
begin
  if p_refresh_id is null or p_answer is null
    or p_answer not in ('matched', 'not_found', 'redacted', 'failed', 'ambiguous', 'refused')
    or (p_credits_used_milli is not null
      and (p_credits_used_milli not between 0 and 1000000 or p_answer = 'refused'))
    or (p_retry_after_ms is not null
      and (p_retry_after_ms not between 0 and 86400000 or p_answer <> 'refused'))
    or (p_answer in ('matched', 'not_found', 'redacted') and p_error_code is not null)
    or (p_answer in ('failed', 'refused')
      and not private.person_profile_refresh_error_code_is_known(p_error_code))
    or (p_answer = 'refused' and p_error_code = 'payload_refused')
    or (p_answer = 'ambiguous'
      and (p_error_code is null or p_error_code not in ('provider_timeout', 'provider_unavailable')))
    or (p_answer = 'matched') is distinct from (p_row is not null)
    or (p_answer = 'matched' and not private.person_profile_refresh_row_is_valid(p_row))
    or (p_move is not null
      and (p_answer <> 'matched' or not private.person_profile_refresh_move_is_valid(p_move)))
  then
    return query select 'invalid_request'::text, null::text, null::text;
    return;
  end if;

  select refresh_row.* into refresh_record
  from app.person_profile_refreshes as refresh_row
  where refresh_row.id = p_refresh_id
  for update;
  if refresh_record.id is null then
    return query select 'not_found'::text, null::text, null::text;
    return;
  end if;
  if refresh_record.status <> 'dispatching' then
    return query select 'unchanged'::text, null::text, null::text;
    return;
  end if;

  if p_answer = 'refused' and p_retry_after_ms is not null then
    gate_outcome := private.admit_crust_token_rate(
      pg_catalog.gen_random_uuid(), 'profile', null, false) ->> 'outcome';
    if gate_outcome is distinct from 'locked' then
      raise exception using errcode = '55000',
        message = 'The Crustdata pacing gate could not be locked.';
    end if;
    update app.crust_token_rate_gate as gate_row set
      cooldown_until = greatest(gate_row.cooldown_until,
        pg_catalog.clock_timestamp() + p_retry_after_ms * interval '1 millisecond')
    where gate_row.singleton;
  end if;

  if p_answer = 'refused' then
    select settle_row.outcome into settled_outcome
    from private.settle_talent_intelligence_spend(
      refresh_record.reservation_id, 'not_sent', 0, false) as settle_row;
    if settled_outcome is null or settled_outcome not in ('not_sent', 'unchanged') then
      raise exception using errcode = '55000',
        message = 'A profile refresh reservation did not settle.';
    end if;
    if refresh_record.attempts < 3 then
      update app.person_profile_refreshes as refresh_row set
        status = 'pending',
        not_before = recorded_time + greatest(
          coalesce(p_retry_after_ms, 0) * interval '1 millisecond', interval '15 minutes'),
        provider_connection_id = null,
        reservation_id = null,
        reserved_micro_usd = null,
        credit_price_micro_usd = null,
        previous_snapshot_id = null,
        dispatched_at = null,
        dispatched_on = null,
        updated_at = recorded_time,
        lock_version = refresh_row.lock_version + 1
      where refresh_row.id = refresh_record.id;
      return query select 'released'::text, null::text, null::text;
    else
      update app.person_profile_refreshes as refresh_row set
        status = 'not_sent',
        result_code = 'retries_exhausted',
        not_before = null,
        provider_connection_id = null,
        reservation_id = null,
        reserved_micro_usd = null,
        credit_price_micro_usd = null,
        previous_snapshot_id = null,
        dispatched_at = null,
        dispatched_on = null,
        checked_at = recorded_time,
        updated_at = recorded_time,
        lock_version = refresh_row.lock_version + 1
      where refresh_row.id = refresh_record.id;
      return query select 'recorded'::text, null::text, 'retries_exhausted'::text;
    end if;
    return;
  end if;

  cost := case
    when p_credits_used_milli is null then refresh_record.reserved_micro_usd
    else least(pg_catalog.ceil(
      p_credits_used_milli::numeric * refresh_record.credit_price_micro_usd / 1000)::bigint,
      1000000000)
  end;
  select settle_row.outcome into settled_outcome
  from private.settle_talent_intelligence_spend(
    refresh_record.reservation_id, 'settled', cost, reported) as settle_row;
  if settled_outcome is null or settled_outcome not in ('settled', 'late_settled') then
    raise exception using errcode = '55000',
      message = 'A profile refresh reservation did not settle.';
  end if;

  if p_answer in ('not_found', 'redacted') then
    final_status := 'completed';
    final_outcome := 'not_found';
    final_code := case p_answer when 'redacted' then 'provider_redacted' end;
  elsif p_answer = 'failed' then
    final_status := 'failed';
    final_code := case p_error_code
      when 'provider_identity_ambiguous' then 'identity_ambiguous'
      when 'payload_refused' then 'payload_refused'
      else 'provider_failed' end;
  elsif p_answer = 'ambiguous' then
    final_status := 'ambiguous';
    final_code := p_error_code;
  else
    final_status := 'completed';
    provider_person_id_value := p_row ->> 'providerPersonId';
    linkedin_normalized_value := p_row ->> 'linkedinUrl';
    first_name_value := p_row ->> 'firstName';
    last_name_value := p_row ->> 'lastName';
    full_name_value := p_row ->> 'fullName';
    headline_value := p_row ->> 'headline';
    title_value := p_row ->> 'currentTitle';
    company_name_value := p_row ->> 'currentCompanyName';
    photo_url_value := p_row ->> 'photoUrl';
    profile_json_value := p_row -> 'profileJson';
    checksum_value := p_row ->> 'contentChecksum';
    profile_schema_version_value := coalesce(
      (profile_json_value ->> 'schemaVersion')::integer, 1
    );
    person_id_value := refresh_record.person_id;

    select person_row.merged_into_person_id into merged_into
    from app.people as person_row
    where person_row.id = person_id_value;
    if refresh_record.role_id is not null then
      select role_row.company_id into suppression_company_id
      from app.roles as role_row
      where role_row.id = refresh_record.role_id;
    end if;
    select connection_row.* into connection_record
    from app.provider_connections as connection_row
    where connection_row.id = refresh_record.provider_connection_id
      and connection_row.provider = 'crust';
    connection_id_value := connection_record.id;
    evidence_scope_value := 'search';

    if merged_into is not null then
      final_status := 'failed';
      final_code := 'merged';
    elsif suppression_company_id is not null
      and private.find_person_suppression(suppression_company_id, person_id_value) is not null
    then
      final_status := 'failed';
      final_code := 'suppressed';
    elsif connection_id_value is null then
      final_status := 'failed';
      final_code := 'connection_unavailable';
    else
      -- persist-parity:begin identifier lookups (private.persist_sourcing_run_chunk_bound)
    provider_identifier := null;
    if provider_person_id_value is not null then
      select identifier_row.* into provider_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'provider_person_id'
        and identifier_row.provider_connection_id = connection_id_value
        and identifier_row.normalized_value = provider_person_id_value
      for update;
    end if;

    network_identifier := null;
    if linkedin_normalized_value is not null then
      select identifier_row.* into network_identifier
      from app.person_identifiers as identifier_row
      where identifier_row.kind = 'linkedin_url'
        and identifier_row.provider_connection_id is null
        and identifier_row.normalized_value = linkedin_normalized_value
      for update;
    end if;
      -- persist-parity:end identifier lookups

      if (provider_identifier.id is not null and provider_identifier.person_id <> person_id_value)
        or (network_identifier.id is not null and network_identifier.person_id <> person_id_value)
      then
        final_status := 'failed';
        final_code := 'identity_conflict';
      else
        perform 1 from app.people as person_row where person_row.id = person_id_value for update;

        -- persist-parity:begin snapshot (private.persist_sourcing_run_chunk_bound)
    external_profile_id_value := coalesce(
      provider_person_id_value,
      'linkedin:' || pg_catalog.encode(
        extensions.digest(
          pg_catalog.convert_to(coalesce(linkedin_normalized_value, ''), 'UTF8'),
          'sha256'
        ), 'hex'
      )
    );

    insert into app.person_profile_snapshots (
      person_id, provider_connection_id, external_profile_id,
      profile_schema_version, first_name, last_name, full_name,
      current_headline, current_company_name, current_title, country_code,
      photo_url, evidence_scope, profile_json, content_checksum, observed_at,
      provider
    ) values (
      person_id_value, connection_id_value, external_profile_id_value,
      profile_schema_version_value,
      first_name_value, last_name_value, full_name_value, headline_value,
      company_name_value, title_value, null, photo_url_value, evidence_scope_value,
      profile_json_value, checksum_value, observed_at_value,
      connection_record.provider
    )
    on conflict (provider_connection_id, external_profile_id, content_checksum)
    do nothing;

    select snapshot_row.id into snapshot_id_value
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.provider_connection_id = connection_id_value
      and snapshot_row.external_profile_id = external_profile_id_value
      and snapshot_row.content_checksum = checksum_value;
        -- persist-parity:end snapshot

        select snapshot_row.person_id, snapshot_row.profile_redacted_at
        into snapshot_owner, snapshot_redacted
        from app.person_profile_snapshots as snapshot_row
        where snapshot_row.id = snapshot_id_value
        for share;
        if snapshot_owner is distinct from person_id_value then
          final_status := 'failed';
          final_code := 'identity_conflict';
        elsif snapshot_redacted is not null then
          final_status := 'failed';
          final_code := 'snapshot_redacted';
        else
          -- persist-parity:begin identifier inserts (private.persist_sourcing_run_chunk_bound)
    if provider_person_id_value is not null and provider_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'provider_person_id', connection_id_value,
        provider_person_id_value, provider_person_id_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'provider_person_id' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;

    if linkedin_normalized_value is not null and network_identifier.id is null then
      insert into app.person_identifiers (
        person_id, kind, provider_connection_id, raw_value, normalized_value,
        is_primary, first_seen_at, last_seen_at
      ) values (
        person_id_value, 'linkedin_url', null, linkedin_normalized_value,
        linkedin_normalized_value,
        not exists (
          select 1 from app.person_identifiers as primary_row
          where primary_row.person_id = person_id_value
            and primary_row.kind = 'linkedin_url' and primary_row.is_primary
        ),
        observed_at_value, observed_at_value
      );
    end if;
          -- persist-parity:end identifier inserts

          select person_row.current_profile_snapshot_id into current_before
          from app.people as person_row
          where person_row.id = person_id_value;
          if current_before is distinct from snapshot_id_value then
            -- persist-parity:begin person update (private.persist_sourcing_run_chunk_bound)
    update app.people as person_row
    set (first_name,last_name) = (
      select names.first_name,names.last_name from private.resolve_candidate_names(
        full_name_value,person_row.first_name,person_row.last_name) names),
      full_name = full_name_value,
      current_headline = coalesce(headline_value, person_row.current_headline),
      current_company_name = coalesce(company_name_value, person_row.current_company_name),
      current_title = coalesce(title_value, person_row.current_title),
      photo_url = coalesce(photo_url_value, person_row.photo_url),
      current_profile_snapshot_id = snapshot_id_value,
      updated_at = observed_at_value
    where person_row.id = person_id_value
      and (
        person_row.current_profile_snapshot_id is null
        or exists (
          select 1 from app.person_profile_snapshots as current_snapshot
          where current_snapshot.id = person_row.current_profile_snapshot_id
            and current_snapshot.observed_at <= observed_at_value
        )
      );
            -- persist-parity:end person update
          end if;
          select person_row.current_profile_snapshot_id into current_after
          from app.people as person_row
          where person_row.id = person_id_value;

          result_snapshot := current_after;
          final_outcome := case
            when current_after is not distinct from refresh_record.previous_snapshot_id
            then 'unchanged' else 'changed' end;

          if final_outcome = 'changed' and p_move is not null then
            select link_row.link_status, link_row.market_company_id into from_link
            from private.person_employment_stint_link(
              p_move ->> 'fromProvider', p_move ->> 'fromProviderCompanyId',
              p_move ->> 'fromDomain') as link_row;
            select link_row.link_status, link_row.market_company_id into to_link
            from private.person_employment_stint_link(
              'crust', p_move ->> 'toProviderCompanyId', p_move ->> 'toDomain') as link_row;
            from_company_id := case when from_link.link_status = 'linked'
              then from_link.market_company_id end;
            to_company_id := case when to_link.link_status = 'linked'
              then to_link.market_company_id end;
            if (from_company_id is null or from_company_id is distinct from to_company_id)
              and ((p_move ->> 'toName') is not null or to_company_id is not null)
            then
              insert into app.person_moves (
                person_id, refresh_id, from_market_company_id, to_market_company_id, from_name,
                to_name, moved_month, detected_at
              ) values (
                person_id_value, refresh_record.id, from_company_id, to_company_id,
                p_move ->> 'fromName', p_move ->> 'toName', (p_move ->> 'movedMonth')::date,
                recorded_time);
              final_outcome := 'moved';
            end if;
          end if;
        end if;
      end if;
    end if;
  end if;

  if final_status = 'failed' and p_answer = 'matched' then
    final_outcome := null;
    result_snapshot := null;
  end if;
  update app.person_profile_refreshes as refresh_row set
    status = final_status,
    outcome = final_outcome,
    result_code = final_code,
    credits_used_milli = p_credits_used_milli,
    cost_micro_usd = cost,
    cost_reported = reported,
    result_snapshot_id = result_snapshot,
    checked_at = recorded_time,
    updated_at = recorded_time,
    lock_version = refresh_row.lock_version + 1
  where refresh_row.id = refresh_record.id;
  return query select 'recorded'::text, final_outcome, final_code;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.person_profile_observed_at(text, integer, jsonb, timestamptz) is
  'PRO-765. The date a snapshot''s profile is as of: an Exa schema 5 profile''s own crawl date when it is a readable UTC timestamp, never later than the time the snapshot was stored; otherwise the time it was stored. Helper, granted to no runtime.';
comment on function private.person_profile_fresh_at(uuid) is
  'PRO-765. The one definition of profile freshness: the later of the current snapshot''s date and the latest completed refresh that found a profile. Null when the person has no current snapshot. The readiness work and the talent pool read it. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_next_eligible_at(timestamptz, timestamptz, timestamptz, integer, integer) is
  'PRO-765. The first moment a person may be asked about again: the fresh date and the last failed dispatch plus the interval days, the last not-found check plus the not-found days, whichever is latest, in 24-hour days. The domain''s personProfileRefreshNextEligibleAt is its twin and shared vectors hold the two equal. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_linkedin_url(uuid) is
  'PRO-765. The canonical https://www. LinkedIn URL a refresh asks for, primary identifier first; null when the person has none the shared normaliser can read. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_refreshability(uuid) is
  'PRO-765. Why a person cannot be refreshed: merged, no_profile, unsupported_source or no_linkedin_url; null when they can be. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_eligibility(uuid, integer, integer) is
  'PRO-765. The fresh date, the next time a request may be made and whether the not-found wait sets it. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_blocker(uuid, integer, integer) is
  'PRO-765. Why a request cannot be made now, as one row (the refreshability reason, already_requested, recently_checked or not_found_recently with the time), or no row. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_role_company(uuid) is
  'PRO-765. The Company of a Role a refresh may be requested for (the Role is not archived, the Company is active), else null. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_json(app.person_profile_refreshes) is
  'PRO-765. A request as a caller sees it: id, origin, Role, status, outcome, result code and the two times; never the cost, reservation, Member, snapshot or key. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_error_code_is_known(text) is
  'PRO-765. Whether a code is one the Crustdata adapter reports, or payload_refused. The domain''s personProfileRefreshErrorCodes is the same list. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_json_text_or_null(jsonb, integer) is
  'PRO-765. Whether a JSON value is null or a trimmed string of 1 to a maximum number of characters. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_row_is_valid(jsonb) is
  'PRO-765. Whether a matched answer''s row is the exact normalised row of a Crustdata profile, with the bounds the sourcing normaliser applies. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_moved_month_is_valid(text, timestamptz) is
  'PRO-765. Whether a month a new job started is the first day of a month from 1900-01-01 to the first day of the month after the one a time is in, in UTC. The domain''s personProfileMovedMonthIsInRange is the same rule. Helper, granted to no runtime.';
comment on function private.person_profile_refresh_move_is_valid(jsonb) is
  'PRO-765. Whether a move is the exact object the worker builds from a detected change of employer. Helper, granted to no runtime.';
comment on function private.queue_person_profile_refresh(uuid, text, uuid, uuid, text, uuid, boolean) is
  'PRO-765. The one place a request is made, under the person''s advisory key: the checks of the request doors, the key''s replay, the blocker, then the row and, when asked, the outbox event. Helper, granted to no runtime.';
comment on function private.interrupt_stale_person_profile_refreshes(timestamptz) is
  'PRO-765. Ends up to a hundred paid attempts that have been dispatching for 15 minutes or more as interrupted, charged their reserve, and returns how many. Helper, granted to no runtime.';
comment on function private.request_person_profile_refresh(uuid, uuid, uuid, uuid, text, uuid) is
  'PRO-765. Web only. An active Member asks for a refresh of one person, optionally for a Role. Writes a pending request and the event that wakes the worker; the answer never carries the cost. Outcomes: requested, already_requested, recently_checked, not_found_recently, suppressed, not_refreshable, person_not_found, role_not_found, idempotency_conflict, invalid_request, actor_forbidden.';
comment on function private.load_person_profile_refreshes(uuid, uuid, uuid) is
  'PRO-765. Web only. What an active Member sees of one person: when the profile is as of, the last check and what it found, whether it is stale, when a request may be made, the open request, the latest ten refreshes and the latest five moves. Takes no lock and writes nothing. Outcomes: loaded, person_not_found, actor_forbidden.';
comment on function private.request_person_profile_refresh_for_pool_match(uuid, uuid, text, uuid) is
  'PRO-765. Worker only. The talent pool asks for a refresh before it matches a person to a Role; the Role is required. Outcomes: requested, already_requested, recently_checked, not_found_recently, suppressed, not_refreshable, person_not_found, role_not_found, idempotency_conflict, invalid_request.';
comment on function private.queue_ready_pool_profile_refreshes(integer, uuid) is
  'PRO-765. Worker only. Tops up the open Ready pool requests to a limit with the stale, refreshable, unsuppressed people of the Ready pool, stalest profile of the window first, one Role each, looking at one window of candidacies by id a run and keeping its place in app.person_profile_refresh_queue_cursor. Outcomes: queued, empty, invalid_request.';
comment on function private.claim_person_profile_refreshes(integer, uuid[]) is
  'PRO-765. Worker only. Ends the paid attempts a crash left behind, expires requests nobody worked in 14 days, and names up to 20 pending requests, a Member''s first. Names no person. Outcomes: claimed, empty, invalid_request.';
comment on function private.begin_person_profile_refresh(uuid) is
  'PRO-765. Worker only. Checks one request again, applies the Crustdata pacing, the daily share and the cap, and writes the reservation and the dispatching row before the call. Outcomes: admitted, waiting, cap_reached, daily_limit_reached, not_eligible, ended, not_found, invalid_request.';
comment on function private.read_profile_career_history(text, integer, jsonb) is
  'PRO-765. Worker only. The career history of a profile in the projection the career facts claim uses, so the move rule reads both histories through one reader. Reads no table. Outcomes: read, invalid_request.';
comment on function private.record_person_profile_refresh(uuid, text, bigint, bigint, text, jsonb, jsonb) is
  'PRO-765. Worker only. Settles the spend of one paid attempt and stores the answer through the statements of the sourcing persist door, recording a change of employer when the worker found one. Outcomes: recorded, released, unchanged, not_found, invalid_request.';

revoke all privileges on function
  private.person_profile_observed_at(text, integer, jsonb, timestamptz),
  private.person_profile_fresh_at(uuid),
  private.person_profile_refresh_next_eligible_at(timestamptz, timestamptz, timestamptz, integer, integer),
  private.person_profile_refresh_linkedin_url(uuid),
  private.person_profile_refresh_refreshability(uuid),
  private.person_profile_refresh_eligibility(uuid, integer, integer),
  private.person_profile_refresh_blocker(uuid, integer, integer),
  private.person_profile_refresh_role_company(uuid),
  private.person_profile_refresh_json(app.person_profile_refreshes),
  private.person_profile_refresh_error_code_is_known(text),
  private.person_profile_refresh_json_text_or_null(jsonb, integer),
  private.person_profile_refresh_row_is_valid(jsonb),
  private.person_profile_refresh_moved_month_is_valid(text, timestamptz),
  private.person_profile_refresh_move_is_valid(jsonb),
  private.queue_person_profile_refresh(uuid, text, uuid, uuid, text, uuid, boolean),
  private.interrupt_stale_person_profile_refreshes(timestamptz),
  private.request_person_profile_refresh(uuid, uuid, uuid, uuid, text, uuid),
  private.load_person_profile_refreshes(uuid, uuid, uuid),
  private.request_person_profile_refresh_for_pool_match(uuid, uuid, text, uuid),
  private.queue_ready_pool_profile_refreshes(integer, uuid),
  private.claim_person_profile_refreshes(integer, uuid[]),
  private.begin_person_profile_refresh(uuid),
  private.read_profile_career_history(text, integer, jsonb),
  private.record_person_profile_refresh(uuid, text, bigint, bigint, text, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.request_person_profile_refresh(uuid, uuid, uuid, uuid, text, uuid),
  private.load_person_profile_refreshes(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.request_person_profile_refresh_for_pool_match(uuid, uuid, text, uuid),
  private.queue_ready_pool_profile_refreshes(integer, uuid),
  private.claim_person_profile_refreshes(integer, uuid[]),
  private.begin_person_profile_refresh(uuid),
  private.read_profile_career_history(text, integer, jsonb),
  private.record_person_profile_refresh(uuid, text, bigint, bigint, text, jsonb, jsonb)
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
  foreach table_name in array array['person_profile_refreshes', 'person_moves',
    'person_profile_refresh_queue_cursor'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
    then
      raise exception 'A profile refresh table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_table_privilege(
        role_name, 'app.' || table_name, 'SELECT,INSERT,UPDATE,DELETE')
      then
        raise exception 'A profile refresh table is open to a runtime: % for %',
          table_name, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 41
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.profile_refresh_stale_after_days = 120
        and policy_row.profile_refresh_min_interval_days = 30
        and policy_row.profile_refresh_not_found_retry_days = 90
        and policy_row.profile_refresh_reserve_micro_usd = 600000
        and policy_row.profile_refresh_daily_limit_micro_usd = 10000000)
    or pg_catalog.to_regclass('app.person_profile_refreshes_one_open_key') is null
    or pg_catalog.to_regclass('app.person_profile_refreshes_one_dispatch_a_day_key') is null
  then
    raise exception 'The profile refresh objects are incomplete.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%person\_profile\_refresh%'
        or proc_row.proname in (
          'person_profile_observed_at', 'person_profile_fresh_at', 'read_profile_career_history',
          'queue_ready_pool_profile_refreshes', 'claim_person_profile_refreshes',
          'begin_person_profile_refresh', 'record_person_profile_refresh',
          'load_person_profile_refreshes', 'interrupt_stale_person_profile_refreshes'))
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and function_signature.function_name in (
          'request_person_profile_refresh', 'load_person_profile_refreshes'))
        or (role_name = 'provena_worker' and function_signature.function_name in (
          'request_person_profile_refresh_for_pool_match', 'queue_ready_pool_profile_refreshes',
          'claim_person_profile_refreshes', 'begin_person_profile_refresh',
          'read_profile_career_history', 'record_person_profile_refresh')))
      then
        raise exception 'A profile refresh function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'A profile refresh function is not a security definer: %',
        function_signature.signature;
    end if;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'request_person_profile_refresh', 'load_person_profile_refreshes',
          'request_person_profile_refresh_for_pool_match', 'queue_ready_pool_profile_refreshes',
          'claim_person_profile_refreshes', 'begin_person_profile_refresh',
          'read_profile_career_history', 'record_person_profile_refresh')) <> 8
  then
    raise exception 'A profile refresh door is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and (class_row.relname like 'person\_profile\_refresh%'
        or class_row.relname like 'person\_moves%')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.person_profile_refreshes'::pg_catalog.regclass,
        'app.person_moves'::pg_catalog.regclass,
        'app.person_profile_refresh_queue_cursor'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.person_profile_refreshes'::pg_catalog.regclass,
        'app.person_moves'::pg_catalog.regclass)
      and attribute_row.attnum > 0 and not attribute_row.attisdropped
      and pg_catalog.char_length(attribute_row.attname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where (proc_row.proname like '%person\_profile\_refresh%'
        or proc_row.proname like 'person\_profile\_fresh%')
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A profile refresh identifier is too long.';
  end if;
end
$check$;

-- Additive: five defaulted policy columns, three tables, and eight doors. The two web doors have no caller yet
-- and the six worker doors are called only by the worker build of this release, an older worker never calling
-- them, so the ledger floor and the web minimum stay where the previous head left them and the worker's
-- minimum moves. The settings document of the policy gains five keys, so a deployed web build whose
-- exact-key reader does not know them refuses it until the web build of this release is deployed, the window
-- the earlier policy migrations accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133902', '20261130133859', null);

reset search_path;
reset role;

commit;
