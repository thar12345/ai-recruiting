begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-652. The market is every company a switched-on Role lists, kept once however many
-- Roles name it, so the later market tickets (a Crustdata backfill, a daily Exa snapshot,
-- signals, news) have one table to refresh and one daily budget to spend from.
--
-- A company is tracked the moment Exa confirms it on a switched-on Role's list: through
-- the lookup record door (a Role Brain company, or one a Member added), through the
-- merge of a target list build (a recommended company), and when a Role is switched on
-- with companies already listed. A company becomes dormant only after the dormancy pass
-- has seen, for the policy's number of days in a row, neither a Role pointing at it nor a
-- live signal; any later tracking brings it back. "A Role points at it" is derived from
-- the target list and never stored, so there is one predicate for it.
--
-- The daily budget is a ledger: one run row per UTC day with the cap copied from the
-- policy, and one reservation per paid call. A reservation holds the call's worst-case
-- price until its reported cost replaces it, so a crash never lets a day overspend.
--
-- The market tables neither read nor are read by company_facts and its two siblings:
-- those are a 30-day evaluator cache and a miss overwrites a row with nulls.
-- Nothing here calls a provider, and nothing calls the reserve or settle doors yet.

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_target_company_sources',
    'autonomous_sourcing_target_proposals',
    'roles',
    'companies'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the market company tracking relies on is missing: %',
        table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_listed_target_ids(uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)',
    'private.merge_autonomous_sourcing_target_list_build(uuid)',
    'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market company tracking relies on is missing: %',
        function_signature;
    end if;
  end loop;
  foreach table_name in array array[
    'market_companies', 'market_refresh_runs', 'market_refresh_spend_reservations'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is not null then
      raise exception 'The market company tracking tables already exist: %', table_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'market_daily_cap_micro_usd'
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_market_targets(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.track_market_company(text,text,text,text)') is not null
    or pg_catalog.to_regprocedure(
      'private.track_autonomous_sourcing_market_targets(uuid,uuid[])') is not null
    or pg_catalog.to_regprocedure('private.ensure_market_refresh_run(date)') is not null
    or pg_catalog.to_regprocedure('private.market_refresh_reserve_micro_usd(uuid,text)')
      is not null
    or pg_catalog.to_regprocedure('private.settle_market_company_tracking(date)') is not null
    or pg_catalog.to_regprocedure('private.reserve_market_refresh_spend(text,text,uuid)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.settle_market_refresh_spend(uuid,text,bigint,boolean)') is not null then
    raise exception 'The market company tracking objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The market numbers, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row
-- trigger, so version 1 reads these values without an update and every insert that
-- lists its own columns keeps working.
alter table app.autonomous_sourcing_policy_versions
  add column market_daily_cap_micro_usd bigint not null default 50000000,
  add column market_lookup_reserve_micro_usd bigint not null default 7000,
  add column market_news_reserve_micro_usd bigint not null default 500000,
  add column market_credit_price_micro_usd bigint not null default 300000,
  add column market_backfill_reserve_credits smallint not null default 2,
  add column market_top_companies smallint not null default 50,
  add column market_dormant_after_days smallint not null default 90,
  add constraint autonomous_sourcing_policy_versions_market_cap_check check (
    market_daily_cap_micro_usd > 0),
  add constraint autonomous_sourcing_policy_versions_market_lookup_check check (
    market_lookup_reserve_micro_usd > 0),
  add constraint autonomous_sourcing_policy_versions_market_news_check check (
    market_news_reserve_micro_usd > 0),
  add constraint autonomous_sourcing_policy_versions_market_credit_check check (
    market_credit_price_micro_usd > 0),
  add constraint autonomous_sourcing_policy_versions_market_backfill_check check (
    market_backfill_reserve_credits between 1 and 100),
  add constraint autonomous_sourcing_policy_versions_market_top_check check (
    market_top_companies between 1 and 500),
  add constraint autonomous_sourcing_policy_versions_market_dormant_check check (
    market_dormant_after_days between 1 and 3650);

comment on column app.autonomous_sourcing_policy_versions.market_daily_cap_micro_usd is
  'PRO-652. The most the market refresh may spend in one UTC day, in millionths of a US dollar. 50000000 is $50. A run row copies it when the day''s row is created, so a later policy version does not change a day already started.';
comment on column app.autonomous_sourcing_policy_versions.market_lookup_reserve_micro_usd is
  'PRO-652. What one Exa company lookup holds against the day''s cap until its cost is reported, in millionths of a US dollar. 7000 is the price of a five result lookup.';
comment on column app.autonomous_sourcing_policy_versions.market_news_reserve_micro_usd is
  'PRO-652. What one news research call holds against the day''s cap until its cost is reported, in millionths of a US dollar. A placeholder until the news research is built.';
comment on column app.autonomous_sourcing_policy_versions.market_credit_price_micro_usd is
  'PRO-652. What one Crustdata credit costs, in millionths of a US dollar. 300000 is $0.30.';
comment on column app.autonomous_sourcing_policy_versions.market_backfill_reserve_credits is
  'PRO-652. How many Crustdata credits one company backfill holds against the day''s cap, from 1 to 100. The reserve is this many credits at the credit price.';
comment on column app.autonomous_sourcing_policy_versions.market_top_companies is
  'PRO-652. How many market companies a target list shows, from 1 to 500.';
comment on column app.autonomous_sourcing_policy_versions.market_dormant_after_days is
  'PRO-652. How many days in a row a company has no Role pointing at it and no live signal before the dormancy pass makes it dormant, from 1 to 3650.';

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.market_companies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  exa_company_id text not null,
  name text not null,
  domain text,
  crust_company_id text,
  industries text[] not null default '{}',
  latest_headcount integer,
  latest_stage text,
  latest_snapshot_on date,
  entry_reason text not null,
  tracking_status text not null default 'tracked',
  tracking_changed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  quiet_since date,
  backfill_status text not null default 'pending',
  openness_score integer,
  openness_scored_on date,
  consecutive_misses smallint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_companies_pkey primary key (id),
  constraint market_companies_exa_company_key unique (exa_company_id),
  constraint market_companies_exa_company_check check (
    pg_catalog.btrim(exa_company_id) <> ''
    and pg_catalog.char_length(exa_company_id) <= 64),
  constraint market_companies_name_check check (
    pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 300),
  constraint market_companies_domain_check check (
    domain is null
    or (pg_catalog.btrim(domain) <> '' and pg_catalog.char_length(domain) <= 253)),
  constraint market_companies_crust_company_check check (
    crust_company_id is null
    or (pg_catalog.btrim(crust_company_id) <> ''
      and pg_catalog.char_length(crust_company_id) <= 64)),
  constraint market_companies_headcount_check check (
    latest_headcount is null or latest_headcount >= 0),
  constraint market_companies_stage_check check (
    latest_stage is null
    or pg_catalog.char_length(pg_catalog.btrim(latest_stage)) between 1 and 100),
  constraint market_companies_entry_reason_check check (
    entry_reason in ('role_target', 'peer', 'news_event')),
  constraint market_companies_tracking_status_check check (
    tracking_status in ('tracked', 'dormant')),
  constraint market_companies_quiet_check check (
    tracking_status <> 'dormant' or quiet_since is not null),
  constraint market_companies_backfill_status_check check (
    backfill_status in ('pending', 'completed', 'not_found', 'failed')),
  constraint market_companies_openness_check check (
    (openness_score is null) = (openness_scored_on is null)
    and (openness_score is null or openness_score >= 0)),
  constraint market_companies_misses_check check (consecutive_misses >= 0),
  constraint market_companies_lock_version_check check (lock_version >= 0)
);

comment on table app.market_companies is
  'PRO-652. One row per Exa company id that a switched-on Role lists or a later signal names, kept once however many Roles name it. Written only by private.track_market_company and the dormancy pass. Whether a Role points at a company is derived by joining the target list (private.autonomous_sourcing_market_targets) and is never stored here. This table neither reads nor is read by company_facts, company_headcount_history or company_funding_rounds: those are a 30-day evaluator cache and a miss overwrites a row with nulls. Holds company names and domains, no personal data.';
comment on column app.market_companies.exa_company_id is
  'Exa''s id for the company: at most 64 characters, as on a target company, and the key of the table.';
comment on column app.market_companies.entry_reason is
  'Why the row was first written: role_target for a company a Role lists, peer or news_event for the later market tickets. Set on insert and never changed.';
comment on column app.market_companies.tracking_status is
  'tracked while the company is refreshed, dormant once the dormancy pass found no Role pointing at it and no live signal for the policy''s number of days. Tracking brings a dormant company back.';
comment on column app.market_companies.quiet_since is
  'The UTC day the dormancy pass first saw neither a Role pointing at the company nor a live signal. Null while either holds. A dormant company always has it.';
comment on column app.market_companies.backfill_status is
  'Where the one-time Crustdata backfill stands: pending, completed, not_found or failed.';
comment on column app.market_companies.openness_score is
  'The company''s latest hiring openness score, null until one is scored. A score above zero is a live signal that keeps the company tracked. Written with openness_scored_on.';
comment on column app.market_companies.consecutive_misses is
  'How many refreshes in a row found nothing new for the company.';

create unique index market_companies_crust_company_key
  on app.market_companies (crust_company_id)
  where crust_company_id is not null;
create index market_companies_status_idx
  on app.market_companies (tracking_status, exa_company_id);

create table app.market_refresh_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  run_date date not null,
  policy_version_id uuid not null,
  daily_cap_micro_usd bigint not null,
  reserved_micro_usd bigint not null default 0,
  cost_micro_usd bigint not null default 0,
  admitted_count integer not null default 0,
  settled_count integer not null default 0,
  tracking_settled_at timestamptz,
  tracked_count integer,
  dormant_count integer,
  revived_count integer,
  dormanted_count integer,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_refresh_runs_pkey primary key (id),
  constraint market_refresh_runs_run_date_key unique (run_date),
  constraint market_refresh_runs_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint market_refresh_runs_cap_check check (daily_cap_micro_usd > 0),
  constraint market_refresh_runs_amounts_check check (
    reserved_micro_usd >= 0 and cost_micro_usd >= 0),
  constraint market_refresh_runs_counts_check check (
    admitted_count >= 0 and settled_count >= 0 and settled_count <= admitted_count),
  constraint market_refresh_runs_tracking_check check (
    (tracking_settled_at is null) = (tracked_count is null)
    and (tracked_count is null) = (dormant_count is null)
    and (tracked_count is null) = (revived_count is null)
    and (tracked_count is null) = (dormanted_count is null)
    and (tracked_count is null or (
      tracked_count >= 0 and dormant_count >= 0 and revived_count >= 0
      and dormanted_count >= 0))),
  constraint market_refresh_runs_lock_version_check check (lock_version >= 0)
);

comment on table app.market_refresh_runs is
  'PRO-652. One row per UTC day of market refresh spend. daily_cap_micro_usd is copied from the policy when the row is created and never changes. reserved_micro_usd is the sum of the day''s reservations still held and cost_micro_usd the sum of their settled costs, kept by private.reserve_market_refresh_spend and private.settle_market_refresh_spend, which lock this row first. The tracking columns are written once by the dormancy pass. No personal data.';
comment on column app.market_refresh_runs.run_date is
  'The UTC day. A reservation belongs to the day of the instant it was admitted, so a settle after midnight updates the earlier day.';
comment on column app.market_refresh_runs.tracking_settled_at is
  'When the dormancy pass ran for the day. The pass runs once a day: its counts and this instant are null together until it has.';

create table app.market_refresh_spend_reservations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  run_id uuid not null,
  purpose text not null,
  reserve_key text not null,
  market_company_id uuid,
  reserved_micro_usd bigint not null,
  status text not null default 'reserved',
  cost_micro_usd bigint,
  cost_reported boolean,
  reserved_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint market_refresh_spend_reservations_pkey primary key (id),
  constraint market_refresh_spend_reservations_key_key unique (reserve_key),
  constraint market_refresh_spend_reservations_run_fkey
    foreign key (run_id) references app.market_refresh_runs (id) on delete restrict,
  constraint market_refresh_spend_reservations_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete restrict,
  constraint market_refresh_spend_reservations_purpose_check check (
    purpose in ('exa_company_lookup', 'crustdata_backfill', 'news_research')),
  constraint market_refresh_spend_reservations_key_check check (
    pg_catalog.char_length(reserve_key) between 1 and 200),
  constraint market_refresh_spend_reservations_amount_check check (reserved_micro_usd > 0),
  constraint market_refresh_spend_reservations_status_check check (
    status in ('reserved', 'settled', 'not_sent')),
  constraint market_refresh_spend_reservations_cost_check check (
    (status = 'reserved') = (cost_micro_usd is null)
    and (cost_micro_usd is null) = (cost_reported is null)
    and (cost_micro_usd is null or cost_micro_usd between 0 and 1000000000)),
  constraint market_refresh_spend_reservations_settled_check check (
    (status = 'reserved') = (settled_at is null))
);

comment on table app.market_refresh_spend_reservations is
  'PRO-652. One row per paid market call, written by private.reserve_market_refresh_spend before the call is made and ended by private.settle_market_refresh_spend. It holds the call''s worst-case price against its day''s run row while reserved. reserve_key is the caller''s own key, so a retry of the same call finds its reservation instead of holding the price twice. No personal data.';
comment on column app.market_refresh_spend_reservations.cost_micro_usd is
  'The call''s cost once settled, in millionths of a US dollar: what the provider reported, or the caller''s estimate when cost_reported is false. It may exceed the reserve. 0 for a call that was never sent. Null while reserved.';
comment on column app.market_refresh_spend_reservations.cost_reported is
  'Whether the provider reported cost_micro_usd. False when a caller settled an estimate after a crash. Null while reserved.';

create index market_refresh_spend_reservations_run_idx
  on app.market_refresh_spend_reservations (run_id, status);

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'market_companies', 'market_refresh_runs', 'market_refresh_spend_reservations'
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
-- 4. Helpers
-- ---------------------------------------------------------------------------

-- The one predicate for "a Role points at this company": the Role's switch is on, the
-- Role and its Company are active, and the target is listed, confirmed by Exa
-- (queued, searching or exhausted, so never a lookup still to come, one Exa did not
-- know, or a company the engine dropped), not removed by a Member, not covered by an
-- exclusion, and on the list for a reason other than the market itself, so a market
-- target can never keep its own company alive. A paused Role still points. A null Role
-- means every Role.
create function private.autonomous_sourcing_market_targets(p_role_id uuid)
returns table (
  role_id uuid,
  target_company_id uuid,
  exa_company_id text,
  name text,
  domain text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select target_row.role_id, target_row.id, target_row.provider_company_id,
    target_row.name, target_row.domain
  from app.autonomous_sourcing_settings as setting_row
  join app.roles as role_row on role_row.id = setting_row.role_id
  join app.companies as company_row on company_row.id = role_row.company_id
  cross join lateral private.autonomous_sourcing_listed_target_ids(role_row.id) as listed
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = listed.target_company_id
  where setting_row.enabled
    and (p_role_id is null or role_row.id = p_role_id)
    and role_row.status = 'active'::app.role_status
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
    and target_row.provider = 'exa'
    and target_row.provider_company_id is not null
    and target_row.status in ('queued', 'searching', 'exhausted')
    and not target_row.excluded
    and not private.autonomous_sourcing_target_is_excluded(role_row.id, target_row.id)
    and (target_row.source_group <> 'market'
      or exists (
        select 1 from app.autonomous_sourcing_target_company_sources as source_row
        where source_row.target_company_id = target_row.id
          and source_row.source_group <> 'market'));
$function$;

-- Tracks one company and never raises: an input that fails validation answers
-- invalid_request, so the record door, which runs after a paid call, cannot lose the
-- answer to it. The insert waits on a concurrent insert of the same company and then
-- does nothing, so two Roles confirming one company leave one row and no
-- unique_violation. An existing row is locked, then revived if it is dormant or has its
-- quiet day cleared. The name and entry reason are set on insert only.
create function private.track_market_company(
  p_exa_company_id text,
  p_name text,
  p_domain text,
  p_entry_reason text
)
returns table (outcome text, market_company_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  tracked_time timestamptz := pg_catalog.transaction_timestamp();
  new_id uuid;
  changed_id uuid;
  previous_status text;
begin
  if p_exa_company_id is null
    or pg_catalog.btrim(p_exa_company_id) = ''
    or pg_catalog.char_length(p_exa_company_id) > 64
    or p_name is null
    or pg_catalog.char_length(pg_catalog.btrim(p_name)) not between 1 and 300
    or (p_domain is not null and (
      pg_catalog.btrim(p_domain) = '' or pg_catalog.char_length(p_domain) > 253))
    or p_entry_reason is null
    or p_entry_reason not in ('role_target', 'peer', 'news_event')
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  insert into app.market_companies as company_row (
    exa_company_id, name, domain, entry_reason, tracking_status, tracking_changed_at,
    created_at, updated_at
  ) values (
    p_exa_company_id, p_name, p_domain, p_entry_reason, 'tracked', tracked_time,
    tracked_time, tracked_time
  )
  on conflict (exa_company_id) do nothing
  returning company_row.id into new_id;
  if new_id is not null then
    return query select 'tracked'::text, new_id;
    return;
  end if;

  update app.market_companies as company_row set
    tracking_status = 'tracked',
    tracking_changed_at = case when locked.tracking_status = 'dormant'
      then tracked_time else company_row.tracking_changed_at end,
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = tracked_time
  from (
    select market_row.id, market_row.tracking_status
    from app.market_companies as market_row
    where market_row.exa_company_id = p_exa_company_id
    for update
  ) as locked
  where company_row.id = locked.id
    and (company_row.tracking_status = 'dormant' or company_row.quiet_since is not null)
  returning company_row.id, locked.tracking_status into changed_id, previous_status;
  if changed_id is not null then
    return query select
      case when previous_status = 'dormant' then 'revived' else 'already_tracked' end::text,
      changed_id;
    return;
  end if;

  return query select 'already_tracked'::text, market_row.id
  from app.market_companies as market_row
  where market_row.exa_company_id = p_exa_company_id;
end
$function$;

-- Tracks the companies a Role (or every Role) points at, one company at a time in
-- ascending Exa id order, so two callers that overlap take the market rows in the same
-- order and cannot wait on each other. A caller takes no other lock after this. The
-- ids narrow it to the targets just confirmed. Returns how many companies it added or
-- brought back.
create function private.track_autonomous_sourcing_market_targets(
  p_role_id uuid,
  p_target_company_ids uuid[]
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  pointed record;
  tracked record;
  changed_total integer := 0;
begin
  for pointed in
    select distinct on (market.exa_company_id)
      market.exa_company_id, market.name, market.domain
    from private.autonomous_sourcing_market_targets(p_role_id) as market
    where p_target_company_ids is null
      or market.target_company_id = any (p_target_company_ids)
    order by market.exa_company_id, market.target_company_id
  loop
    select result.* into tracked
    from private.track_market_company(
      pointed.exa_company_id, pointed.name, pointed.domain, 'role_target') as result;
    if tracked.outcome in ('tracked', 'revived') then
      changed_total := changed_total + 1;
    end if;
  end loop;
  return changed_total;
end
$function$;

-- What one call for a purpose holds against the day's cap, from a policy version.
-- Null for a purpose the ledger does not know.
create function private.market_refresh_reserve_micro_usd(
  p_policy_version_id uuid,
  p_purpose text
)
returns bigint
language sql
stable
security definer
set search_path = ''
as $function$
  select case p_purpose
    when 'exa_company_lookup' then policy_row.market_lookup_reserve_micro_usd
    when 'news_research' then policy_row.market_news_reserve_micro_usd
    when 'crustdata_backfill' then
      policy_row.market_backfill_reserve_credits::bigint
        * policy_row.market_credit_price_micro_usd
  end
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = p_policy_version_id;
$function$;

-- The run row of a UTC day, created from the current policy when the day has none, and
-- returned locked. The insert waits on a concurrent insert of the same day and then
-- does nothing, and the select that follows takes the lock that serializes the day's
-- reserve, settle and dormancy calls.
create function private.ensure_market_refresh_run(p_run_date date)
returns app.market_refresh_runs
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  run_record app.market_refresh_runs%rowtype;
begin
  policy_record := private.current_autonomous_sourcing_policy();
  insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
  values (p_run_date, policy_record.id, policy_record.market_daily_cap_micro_usd)
  on conflict (run_date) do nothing;
  select run_row.* into run_record
  from app.market_refresh_runs as run_row
  where run_row.run_date = p_run_date
  for update;
  return run_record;
end
$function$;

-- The daily dormancy pass for one UTC day, run once from inside the daily refresh's own
-- door. It locks the run row, then every market row (and inserts a pointed company that
-- has none) in ascending Exa id order in one sweep, and only then judges, in new
-- statements that read what the sweep waited for: a company with a Role pointing at it
-- or a live signal (an openness score above zero) has its quiet day cleared and is
-- revived if dormant; a tracked company with neither gets its quiet day set the first
-- time, and goes dormant once the quiet day is the policy's number of days old. Judging
-- after locking means a confirmation that committed first is seen, and one that comes
-- later waits for the pass and then revives what it dormanted. The day is settled once.
create function private.settle_market_company_tracking(p_run_date date)
returns table (outcome text, revived integer, quieted integer, dormanted integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.market_refresh_runs%rowtype;
  dormant_after_days integer;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  sweep record;
  revived_total integer;
  cleared_total integer;
  dormanted_total integer;
  quieted_total integer;
  tracked_total integer;
  dormant_total integer;
begin
  if p_run_date is null then
    raise exception using errcode = '22023',
      message = 'The dormancy pass needs the UTC day it settles.';
  end if;
  run_record := private.ensure_market_refresh_run(p_run_date);
  if run_record.tracking_settled_at is not null then
    return query select 'already_settled'::text, 0, 0, 0;
    return;
  end if;
  select policy_row.market_dormant_after_days into strict dormant_after_days
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  for sweep in
    with pointed as materialized (
      select distinct on (target.exa_company_id)
        target.exa_company_id, target.name, target.domain
      from private.autonomous_sourcing_market_targets(null) as target
      order by target.exa_company_id, target.target_company_id
    )
    select keys.exa_company_id, pointed.name, pointed.domain
    from (
      select market_row.exa_company_id from app.market_companies as market_row
      union
      select pointed_row.exa_company_id from pointed as pointed_row
    ) as keys
    left join pointed on pointed.exa_company_id = keys.exa_company_id
    order by keys.exa_company_id
  loop
    perform 1 from app.market_companies as market_row
    where market_row.exa_company_id = sweep.exa_company_id
    for update;
    if not found and sweep.name is not null then
      perform private.track_market_company(
        sweep.exa_company_id, sweep.name, sweep.domain, 'role_target');
    end if;
  end loop;

  update app.market_companies as company_row set
    tracking_status = 'tracked',
    tracking_changed_at = settled_time,
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'dormant'
    and (coalesce(company_row.openness_score, 0) > 0
      or company_row.exa_company_id in (
        select target.exa_company_id
        from private.autonomous_sourcing_market_targets(null) as target));
  get diagnostics revived_total = row_count;

  update app.market_companies as company_row set
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is not null
    and (coalesce(company_row.openness_score, 0) > 0
      or company_row.exa_company_id in (
        select target.exa_company_id
        from private.autonomous_sourcing_market_targets(null) as target));
  get diagnostics cleared_total = row_count;

  update app.market_companies as company_row set
    tracking_status = 'dormant',
    tracking_changed_at = settled_time,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is not null
    and company_row.quiet_since <= p_run_date - dormant_after_days
    and coalesce(company_row.openness_score, 0) = 0
    and company_row.exa_company_id not in (
      select target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target);
  get diagnostics dormanted_total = row_count;

  update app.market_companies as company_row set
    quiet_since = p_run_date,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is null
    and coalesce(company_row.openness_score, 0) = 0
    and company_row.exa_company_id not in (
      select target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target);
  get diagnostics quieted_total = row_count;

  select pg_catalog.count(*) filter (where market_row.tracking_status = 'tracked'),
    pg_catalog.count(*) filter (where market_row.tracking_status = 'dormant')
  into tracked_total, dormant_total
  from app.market_companies as market_row;

  update app.market_refresh_runs as run_row set
    tracking_settled_at = settled_time,
    tracked_count = tracked_total,
    dormant_count = dormant_total,
    revived_count = revived_total,
    dormanted_count = dormanted_total,
    lock_version = run_row.lock_version + 1,
    updated_at = settled_time
  where run_row.id = run_record.id;

  return query select 'settled'::text, revived_total, quieted_total, dormanted_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Worker doors: reserve room under the day's cap, then settle the call
-- ---------------------------------------------------------------------------

-- Admits a request at its worst-case price, or answers cap_reached and writes nothing.
-- A request whose key already holds a reservation answers admitted again with
-- was_replayed, so a retry never holds the price twice, and a key reused for another
-- purpose or company is invalid. Hitting the cap exactly is admitted. A day with no run
-- row yet is created only when the request fits the current policy's cap, so a request
-- over the cap writes no row. The run row lock is the only lock taken before the
-- insert, so two requests at the cap serialize: the second sees the first's
-- reservation and answers cap_reached. The price comes from the run row's policy
-- version, the same version its cap was copied from.
create function private.reserve_market_refresh_spend(
  p_reserve_key text,
  p_purpose text,
  p_market_company_id uuid
)
returns table (
  outcome text,
  reservation_id uuid,
  reserved_micro_usd bigint,
  remaining_micro_usd bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  reservation_record app.market_refresh_spend_reservations%rowtype;
  run_record app.market_refresh_runs%rowtype;
  current_policy app.autonomous_sourcing_policy_versions%rowtype;
  price bigint;
  new_id uuid;
begin
  if p_reserve_key is null
    or pg_catalog.char_length(p_reserve_key) not between 1 and 200
    or p_purpose is null
    or p_purpose not in ('exa_company_lookup', 'crustdata_backfill', 'news_research')
    or (p_market_company_id is not null and not exists (
      select 1 from app.market_companies as company_row
      where company_row.id = p_market_company_id))
  then
    return query select 'invalid_request'::text, null::uuid, null::bigint, null::bigint,
      false;
    return;
  end if;

  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.reserve_key = p_reserve_key;
  if reservation_record.id is null then
    select run_row.* into run_record
    from app.market_refresh_runs as run_row
    where run_row.run_date = today;
    if run_record.id is null then
      current_policy := private.current_autonomous_sourcing_policy();
      price := private.market_refresh_reserve_micro_usd(current_policy.id, p_purpose);
      if price > current_policy.market_daily_cap_micro_usd then
        return query select 'cap_reached'::text, null::uuid, null::bigint,
          current_policy.market_daily_cap_micro_usd, false;
        return;
      end if;
    end if;
    run_record := private.ensure_market_refresh_run(today);
    select reservation_row.* into reservation_record
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.reserve_key = p_reserve_key;
  end if;

  if reservation_record.id is not null then
    if reservation_record.purpose is distinct from p_purpose
      or reservation_record.market_company_id is distinct from p_market_company_id then
      return query select 'invalid_request'::text, null::uuid, null::bigint, null::bigint,
        false;
      return;
    end if;
    select run_row.* into run_record
    from app.market_refresh_runs as run_row
    where run_row.id = reservation_record.run_id;
    return query select 'admitted'::text, reservation_record.id,
      reservation_record.reserved_micro_usd,
      greatest(run_record.daily_cap_micro_usd - run_record.cost_micro_usd
        - run_record.reserved_micro_usd, 0::bigint),
      true;
    return;
  end if;

  price := private.market_refresh_reserve_micro_usd(run_record.policy_version_id, p_purpose);
  if run_record.cost_micro_usd + run_record.reserved_micro_usd + price
    > run_record.daily_cap_micro_usd then
    return query select 'cap_reached'::text, null::uuid, null::bigint,
      greatest(run_record.daily_cap_micro_usd - run_record.cost_micro_usd
        - run_record.reserved_micro_usd, 0::bigint),
      false;
    return;
  end if;

  insert into app.market_refresh_spend_reservations (
    run_id, purpose, reserve_key, market_company_id, reserved_micro_usd
  ) values (
    run_record.id, p_purpose, p_reserve_key, p_market_company_id, price
  ) returning id into new_id;
  update app.market_refresh_runs as run_row set
    reserved_micro_usd = run_row.reserved_micro_usd + price,
    admitted_count = run_row.admitted_count + 1,
    lock_version = run_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where run_row.id = run_record.id;

  return query select 'admitted'::text, new_id, price,
    run_record.daily_cap_micro_usd - run_record.cost_micro_usd
      - run_record.reserved_micro_usd - price,
    false;
end
$function$;

-- Ends a reservation: settled swaps the held price for the cost, which may be higher than
-- the reserve and is what the provider reported, or the caller's estimate when
-- cost_reported is false after a crash; not_sent gives the held price back and costs
-- nothing. The run row is locked before the reservation, the order reserve takes, so the
-- two cannot wait on each other, and a reserve waiting behind a settle sees the headroom
-- it freed. A reservation that is no longer reserved answers unchanged and writes
-- nothing. It belongs to the run row of the day it was admitted, whatever day it is now.
create function private.settle_market_refresh_spend(
  p_reservation_id uuid,
  p_outcome text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  reservation_run_id uuid;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_reservation_id is null
    or p_outcome is null
    or p_outcome not in ('settled', 'not_sent')
    or p_cost_micro_usd is null
    or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or (p_outcome = 'not_sent' and p_cost_micro_usd <> 0)
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select reservation_row.run_id into reservation_run_id
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = p_reservation_id;
  if reservation_run_id is null then
    return query select 'not_found'::text;
    return;
  end if;

  perform 1 from app.market_refresh_runs as run_row
  where run_row.id = reservation_run_id
  for update;
  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = p_reservation_id
  for update;
  if reservation_record.status <> 'reserved' then
    return query select 'unchanged'::text;
    return;
  end if;

  update app.market_refresh_spend_reservations as reservation_row set
    status = p_outcome,
    cost_micro_usd = p_cost_micro_usd,
    cost_reported = p_cost_reported,
    settled_at = settled_time
  where reservation_row.id = reservation_record.id;
  update app.market_refresh_runs as run_row set
    reserved_micro_usd = run_row.reserved_micro_usd - reservation_record.reserved_micro_usd,
    cost_micro_usd = run_row.cost_micro_usd + p_cost_micro_usd,
    settled_count = run_row.settled_count + case when p_outcome = 'settled' then 1 else 0 end,
    lock_version = run_row.lock_version + 1,
    updated_at = settled_time
  where run_row.id = reservation_run_id;

  return query select p_outcome;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The three doors that confirm a company or switch a Role on also track it
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a replaced
-- body that differs refuses the migration instead of silently skipping a change.
-- Signatures, result shapes and outcome sets stay as they were. Tracking is the last
-- thing each of them does with a lock, and it never raises.
do $patch$
declare
  patches text[][] := array[
    -- A company the lookup resolved and no other target holds is tracked once it is
    -- listed. A duplicate is dropped, and the company it duplicates was tracked when
    -- that one was confirmed.
    array[
      'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)',
      $old$      if duplicate_found then
        update app.autonomous_sourcing_target_companies as target_row set
          status = 'dropped',$old$,
      $new$      if not duplicate_found then
        perform private.track_autonomous_sourcing_market_targets(
          target_record.role_id, array[target_record.id]);
      end if;
      if duplicate_found then
        update app.autonomous_sourcing_target_companies as target_row set
          status = 'dropped',$new$
    ],
    -- The build's merged companies are tracked after the merge loop, in ascending Exa
    -- id order, so the loop's own locks never interleave with market locks.
    array[
      'private.merge_autonomous_sourcing_target_list_build(uuid)',
      $old$      and source_row.ordinal is distinct from refreshed_base + kept.position;
  end if;
$old$,
      $new$      and source_row.ordinal is distinct from refreshed_base + kept.position;
  end if;

  perform private.track_autonomous_sourcing_market_targets(
    build_record.role_id,
    array(
      select proposal_row.target_company_id
      from app.autonomous_sourcing_target_proposals as proposal_row
      where proposal_row.build_id = build_record.id
        and proposal_row.merge_outcome is not null));
$new$
    ],
    -- Switching a Role on tracks the companies it already lists.
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$    perform private.queue_autonomous_sourcing_target_list_build(
      p_role_id, 'switch_on', p_actor_member_id, p_correlation_id, true);
  end if;$old$,
      $new$    perform private.queue_autonomous_sourcing_target_list_build(
      p_role_id, 'switch_on', p_actor_member_id, p_correlation_id, true);
    perform private.track_autonomous_sourcing_market_targets(p_role_id, null);
  end if;$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

comment on function private.record_autonomous_sourcing_target_lookup(
  uuid, text, text, text, text, bigint, boolean, text) is
  'PRO-632, PRO-642, PRO-644, PRO-652. Worker only. Settles one lookup, of a cycle, of a Member-added company or of a recommended proposal: the provider was paid whatever the answer was, so no claim is checked. A lookup with a cycle adds its cost to the cycle; one without a cycle is counted in the Role''s month spend through its own row. A proposal is confirmed, not confirmed or uncertain and never becomes a target here. A company that duplicates a listed one is dropped and its sources move to the listed one. A company that is confirmed and listed on a switched-on Role is also tracked as a market company, as the last lock the door takes; tracking answers invalid_request instead of raising, so a paid answer is never lost to it. Closed outcomes: recorded, late_cost_recorded, unchanged, invalid_request, not_found.';
comment on function private.merge_autonomous_sourcing_target_list_build(uuid) is
  'PRO-644, PRO-652. Idempotent. Merges a build''s confirmed proposals into the Role''s list in the agent''s order: a listed company gets a recommended source only, a new one is added queued, one a Member removed or an exclusion covers is dropped, a repeat in the build is dropped, and earlier recommendations the build did not repeat follow it. Never writes a column of an existing target. Then tracks the companies the build merged, in ascending Exa id order, as market companies. Helper, granted to no runtime.';
comment on function private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid) is
  'PRO-631, PRO-644, PRO-649, PRO-652. Active-Member command that switches autonomous sourcing on or off for a Role. Switching on is refused unless the Role is active and unarchived in an active Company, its Role Brain is approved and current, and the Company has a current Company Brain; switching off is always allowed. A request that asks for the state the Role already has returns unchanged with no write, before the lock-version compare-and-set. A change writes the settings row (clearing any pause and its override), one autonomous_sourcing.enabled or autonomous_sourcing.disabled audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed. Switching on also records the client company''s exclusion, asks for a target list build and tracks the companies the Role already lists as market companies. It opens no cycle and writes no outbox row of its own. Closed outcomes: enabled, disabled, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, role_brain_not_approved, company_brain_missing, state_conflict, idempotency_conflict. Web only.';

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_market_targets(uuid) is
  'PRO-652. The one predicate for "a Role points at a market company", for one Role or, given null, every Role: the Role''s switch is on (a paused Role still counts), the Role and its Company are active and unarchived, and the target is listed, confirmed by Exa as queued, searching or exhausted, not removed, not covered by an exclusion and on the list for a reason other than the market. Helper, granted to no runtime.';
comment on function private.track_market_company(text, text, text, text) is
  'PRO-652. Tracks one company by its Exa id: inserted as tracked, brought back from dormant (revived), or left as it is with any quiet day cleared (already_tracked). Never raises: an input that fails the table''s own checks answers invalid_request and writes nothing. Closed outcomes: tracked, revived, already_tracked, invalid_request. Helper, granted to no runtime.';
comment on function private.track_autonomous_sourcing_market_targets(uuid, uuid[]) is
  'PRO-652. Tracks the companies a Role, or every Role when null, points at, narrowed to the given target ids when any, one company at a time in ascending Exa id order so overlapping callers take the market rows in the same order. Returns how many companies it added or brought back. Helper, granted to no runtime.';
comment on function private.market_refresh_reserve_micro_usd(uuid, text) is
  'PRO-652. What one paid market call for a purpose holds against the day''s cap under a policy version: the lookup reserve, the news reserve, or the backfill credits at the credit price. Null for an unknown purpose. Helper, granted to no runtime.';
comment on function private.ensure_market_refresh_run(date) is
  'PRO-652. The run row of a UTC day, created from the current policy when the day has none (its cap is copied and never changes), and returned locked for update. Helper, granted to no runtime.';
comment on function private.settle_market_company_tracking(date) is
  'PRO-652. The daily dormancy pass for a UTC day, called from inside the refresh''s own door. Locks the run row and then every market row in ascending Exa id order, inserts pointed companies that have no row, then clears the quiet day of companies a Role points at or that are live (reviving dormant ones), makes a tracked company with neither dormant once its quiet day is the policy''s number of days old, and sets the quiet day the first time it sees neither. The day is settled once: a repeat answers already_settled. Writes the counts on the run row. Helper, granted to no runtime.';
comment on function private.reserve_market_refresh_spend(text, text, uuid) is
  'PRO-652. Worker only. Admits one paid market call at its worst-case price under the UTC day''s cap, or answers cap_reached and writes nothing. A key that already holds a reservation answers admitted with was_replayed. Hitting the cap exactly is admitted. Closed outcomes: admitted, cap_reached, invalid_request.';
comment on function private.settle_market_refresh_spend(uuid, text, bigint, boolean) is
  'PRO-652. Worker only. Ends a reservation, settled with the cost (which may exceed the reserve) or not_sent with nothing spent, under the run row''s lock. A reservation already ended answers unchanged and writes nothing. Closed outcomes: settled, not_sent, unchanged, not_found, invalid_request.';

revoke all privileges on function
  private.autonomous_sourcing_market_targets(uuid),
  private.track_market_company(text, text, text, text),
  private.track_autonomous_sourcing_market_targets(uuid, uuid[]),
  private.market_refresh_reserve_micro_usd(uuid, text),
  private.ensure_market_refresh_run(date),
  private.settle_market_company_tracking(date),
  private.reserve_market_refresh_spend(text, text, uuid),
  private.settle_market_refresh_spend(uuid, text, bigint, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.reserve_market_refresh_spend(text, text, uuid),
  private.settle_market_refresh_spend(uuid, text, bigint, boolean)
to provena_worker;

-- A Role that is already switched on has no tracking call of its own to wait for, so the
-- companies it already lists are tracked here, once, in the same transaction.
select private.track_autonomous_sourcing_market_targets(null, null);

do $check$
declare
  table_name text;
  door text;
  helper text;
begin
  foreach table_name in array array[
    'market_companies', 'market_refresh_runs', 'market_refresh_spend_reservations'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = pg_catalog.to_regclass('app.' || table_name)) then
      raise exception 'A market table has no row level security: %', table_name;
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
      raise exception 'A market table does not have exactly the backup read policy: %',
        table_name;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_table_privilege(runtime_role.role_name,
        pg_catalog.to_regclass('app.' || table_name), 'select,insert,update,delete')
    ) or not pg_catalog.has_table_privilege('provena_backup',
      pg_catalog.to_regclass('app.' || table_name), 'select') then
      raise exception 'A market table has the wrong table privileges: %', table_name;
    end if;
  end loop;

  foreach door in array array[
    'private.reserve_market_refresh_spend(text,text,uuid)',
    'private.settle_market_refresh_spend(uuid,text,bigint,boolean)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a market spend door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A market spend door is callable by a role other than the worker: %',
        door;
    end if;
  end loop;

  foreach helper in array array[
    'private.autonomous_sourcing_market_targets(uuid)',
    'private.track_market_company(text,text,text,text)',
    'private.track_autonomous_sourcing_market_targets(uuid,uuid[])',
    'private.market_refresh_reserve_micro_usd(uuid,text)',
    'private.ensure_market_refresh_run(date)',
    'private.settle_market_company_tracking(date)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A market helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'autonomous_sourcing_market_targets', 'track_market_company',
        'track_autonomous_sourcing_market_targets', 'market_refresh_reserve_micro_usd',
        'ensure_market_refresh_run', 'settle_market_company_tracking',
        'reserve_market_refresh_spend', 'settle_market_refresh_spend')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 8 then
    raise exception 'A market function is not security definer with an empty search path.';
  end if;

  if (select pg_catalog.count(*)
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.market_daily_cap_micro_usd = 50000000
      and policy_row.market_lookup_reserve_micro_usd = 7000
      and policy_row.market_news_reserve_micro_usd = 500000
      and policy_row.market_credit_price_micro_usd = 300000
      and policy_row.market_backfill_reserve_credits = 2
      and policy_row.market_top_companies = 50
      and policy_row.market_dormant_after_days = 90) <> 1 then
    raise exception 'Policy version 1 does not carry the market defaults.';
  end if;

  foreach helper in array array[
    'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)',
    'private.merge_autonomous_sourcing_target_list_build(uuid)',
    'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'
  ] loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(helper::pg_catalog.regprocedure),
      'track_autonomous_sourcing_market_targets') = 0 then
      raise exception 'A patched function does not track market companies: %', helper;
    end if;
  end loop;

  if exists (
    select 1
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and pg_catalog.strpos(proc_row.prosrc, 'market_compan') > 0
      and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
  ) then
    raise exception 'A private function names both the market tables and company_facts.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three new tables, seven defaulted policy columns
-- that no deployed door lists or returns, and eight functions nothing deployed calls. Three
-- existing bodies are replaced with their signatures, result shapes and outcome sets
-- unchanged, and the tracking they gain never raises and writes only the new table, so an
-- older web or worker build that reaches them is served as before. No runtime calls
-- anything new yet, so no runtime minimum moves and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122154202', '20261117030958', null);

reset search_path;
reset role;

commit;
