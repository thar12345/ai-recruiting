begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-653. A market company's headcount history is fetched from Crustdata once, ever. A
-- release operator confirms one bulk request for the companies tracked so far, and a daily
-- automatic request covers the companies tracked after it. Each company is identified first,
-- which is free, and only a company Crustdata identified with confidence is paid for.
--
-- The provider has no idempotency key, so a fetch row is the fence, as a company lookup's is:
-- it is written, with the reservation under the day's market cap, before the paid call, and a
-- company has at most one fetch that is not not_sent or refused. A fetch left dispatching by a
-- crash becomes interrupted and is charged the reserve, an answer nobody could read becomes
-- ambiguous, and either way the company is uncertain and is never paid for again.
--
-- Every worker door locks the request, then its job run, then, where it needs it, the account's
-- Crustdata pacing gate, then the day's run row, then the market company, then the fetch, and
-- the fetch's reservation last. The gate comes ahead of the run row so that a market row stays
-- the last lock a door takes: no door waits for the gate while it holds a run row, a market row
-- or a fetch, and what the market tracking, the dormancy pass and the reserve and settle doors
-- lock is the run row and then market rows, an order every door here follows, and none of them
-- takes the gate. A circle of waits would need one of those to hold a later lock and ask for an
-- earlier one. Nothing calls the new doors yet.

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'members',
    'job_runs',
    'idempotency_records',
    'outbox_events',
    'audit_events',
    'crust_token_rate_gate',
    'market_companies',
    'market_refresh_runs',
    'market_refresh_spend_reservations'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the headcount backfill relies on is missing: %', table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.reject_immutable_product_row()',
    'private.admit_crust_token_rate(uuid,text,numeric,boolean)',
    'private.ensure_market_refresh_run(date)',
    'private.market_refresh_reserve_micro_usd(uuid,text)',
    'private.reserve_market_refresh_spend(text,text,uuid)',
    'private.settle_market_refresh_spend(uuid,text,bigint,boolean)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the headcount backfill relies on is missing: %',
        function_signature;
    end if;
  end loop;
  foreach table_name in array array[
    'market_headcount_backfill_requests',
    'market_headcount_backfill_fetches',
    'market_company_headcount_points'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is not null then
      raise exception 'The headcount backfill tables already exist: %', table_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'market_backfill_daily_limit_micro_usd'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname = 'backfill_reason_code'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_headcount_backfill_scope', 'interrupt_market_headcount_fetches',
          'market_headcount_claim_job', 'finish_market_headcount_backfill',
          'prepare_market_headcount_backfill', 'claim_market_headcount_backfill',
          'admit_market_backfill_fetch', 'record_market_company_identity',
          'settle_market_headcount_fetch', 'release_market_headcount_backfill',
          'complete_market_headcount_backfill', 'dead_letter_market_headcount_backfill',
          'queue_market_headcount_backfill_runs')) then
    raise exception 'The headcount backfill objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The backfill's share of the day's cap, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger,
-- so version 1 reads $40 without an update. The market cap still binds every purpose through
-- the reserve door, and this limit keeps the backfill from taking the whole day from the Exa
-- snapshots and the news research. It is checked on its own, like the cap and the reserves, so
-- a version with a smaller cap need not repeat it: a limit above the cap is the cap, because the
-- reserve door refuses first.
alter table app.autonomous_sourcing_policy_versions
  add column market_backfill_daily_limit_micro_usd bigint not null default 40000000,
  add constraint autonomous_sourcing_policy_versions_market_limit_check check (
    market_backfill_daily_limit_micro_usd > 0);

comment on column app.autonomous_sourcing_policy_versions.market_backfill_daily_limit_micro_usd is
  'PRO-653. The most the Crustdata headcount backfill may hold and spend in one UTC day, in millionths of a US dollar. 40000000 is $40, which leaves the rest of the cap to the Exa snapshots and the news research. A limit above market_daily_cap_micro_usd changes nothing, because the cap is checked as well. It is read from the policy version the day''s run row was created under.';

-- ---------------------------------------------------------------------------
-- 2. What a market company records about its backfill
-- ---------------------------------------------------------------------------

-- Every existing row is pending with no Crustdata id, so the new columns are null and the
-- replaced checks hold for them. A company that was paid for, or whose paid call may have
-- been sent, always has the Crustdata id the call used.
alter table app.market_companies
  drop constraint market_companies_backfill_status_check,
  add column backfill_reason_code text,
  add column crust_match_confidence numeric(4,3),
  add column backfill_settled_at timestamptz,
  add constraint market_companies_backfill_status_check check (
    backfill_status in ('pending', 'completed', 'not_found', 'failed', 'uncertain')),
  add constraint market_companies_backfill_reason_check check (
    backfill_reason_code is null or backfill_reason_code in (
      'no_confident_match', 'ambiguous_match', 'name_refused', 'crust_company_duplicate',
      'fetch_interrupted', 'fetch_ambiguous',
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
      'provider_endpoint_unavailable')),
  add constraint market_companies_backfill_reason_status_check check (
    case backfill_status
      when 'pending' then backfill_reason_code is null
      when 'completed' then backfill_reason_code is null
      when 'not_found' then backfill_reason_code is not null
        and backfill_reason_code in (
          'no_confident_match', 'ambiguous_match', 'name_refused',
          'crust_company_duplicate')
      when 'uncertain' then backfill_reason_code is not null
        and backfill_reason_code in ('fetch_interrupted', 'fetch_ambiguous')
      when 'failed' then backfill_reason_code is not null
        and backfill_reason_code not in (
          'no_confident_match', 'ambiguous_match', 'name_refused',
          'crust_company_duplicate', 'fetch_interrupted', 'fetch_ambiguous')
      else true
    end),
  add constraint market_companies_crust_confidence_check check (
    (crust_company_id is null) = (crust_match_confidence is null)
    and (crust_match_confidence is null or crust_match_confidence between 0 and 1)),
  add constraint market_companies_backfill_time_check check (
    (backfill_status = 'pending') = (backfill_settled_at is null)),
  add constraint market_companies_backfill_crust_check check (
    backfill_status not in ('completed', 'failed', 'uncertain')
    or crust_company_id is not null);

comment on column app.market_companies.backfill_status is
  'Where the one-time Crustdata backfill stands: pending, completed, not_found (no confident Crustdata match, so nothing was paid), failed (the paid call answered with an error), or uncertain (the paid call may have been sent and its answer is unknown). Only pending is ever fetched, and a company is paid for at most once.';
comment on column app.market_companies.backfill_reason_code is
  'PRO-653. Why the backfill is not pending or completed: a closed code, never provider text. Null while pending or completed.';
comment on column app.market_companies.crust_match_confidence is
  'PRO-653. How confident Crustdata''s free identify was in the company stored in crust_company_id, from 0 to 1. Set together with it.';
comment on column app.market_companies.backfill_settled_at is
  'PRO-653. When the backfill left pending. Null exactly while pending.';
comment on column app.market_companies.crust_company_id is
  'Crustdata''s id for the company, set by the backfill''s identify step when exactly one confident candidate matched and no other market company holds the id. Unique.';
comment on column app.market_companies.industries is
  'The industries Crustdata''s identify listed for the company, at most 10, as it wrote them. Set with crust_company_id.';

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

create table app.market_headcount_backfill_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  kind text not null,
  requested_by_member_id uuid,
  expected_company_count integer not null,
  credit_ceiling integer not null,
  committed_credits_milli bigint not null default 0,
  reported_credits_milli bigint not null default 0,
  status text not null default 'queued',
  stop_reason text,
  fetched_count integer not null default 0,
  unresolved_count integer not null default 0,
  uncertain_count integer not null default 0,
  refused_count integer not null default 0,
  failed_count integer not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  lock_version bigint not null default 0,
  constraint market_headcount_backfill_requests_pkey primary key (id),
  constraint market_headcount_backfill_requests_member_fkey
    foreign key (requested_by_member_id)
    references app.members (id) on delete restrict,
  constraint market_headcount_backfill_requests_kind_check check (
    kind in ('bulk', 'automatic')),
  constraint market_headcount_backfill_requests_member_check check (
    (kind = 'bulk') = (requested_by_member_id is not null)),
  constraint market_headcount_backfill_requests_count_check check (
    expected_company_count between 1 and 10000),
  constraint market_headcount_backfill_requests_ceiling_check check (
    credit_ceiling between 1 and 20000),
  constraint market_headcount_backfill_requests_credits_check check (
    committed_credits_milli >= 0
    and reported_credits_milli >= 0
    and reported_credits_milli <= committed_credits_milli),
  constraint market_headcount_backfill_requests_status_check check (
    status in ('queued', 'running', 'waiting_for_cap', 'completed', 'ceiling_reached',
      'failed')),
  constraint market_headcount_backfill_requests_stop_reason_check check (
    stop_reason is null or stop_reason in (
      'ceiling_reached', 'cap_reached', 'daily_limit_reached',
      'provider_not_configured', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled',
      'provider_endpoint_unavailable', 'workflow_retries_exhausted')),
  constraint market_headcount_backfill_requests_stop_status_check check (
    case status
      when 'queued' then stop_reason is null
      when 'running' then stop_reason is null
      when 'completed' then stop_reason is null
      when 'waiting_for_cap' then stop_reason is not null
        and stop_reason in ('cap_reached', 'daily_limit_reached')
      when 'ceiling_reached' then stop_reason is not null
        and stop_reason = 'ceiling_reached'
      when 'failed' then stop_reason is not null
        and stop_reason in (
          'provider_not_configured', 'provider_authentication_failed',
          'provider_credits_exhausted', 'provider_not_entitled',
          'provider_endpoint_unavailable', 'workflow_retries_exhausted')
      else true
    end),
  constraint market_headcount_backfill_requests_counts_check check (
    fetched_count >= 0 and unresolved_count >= 0 and uncertain_count >= 0
    and refused_count >= 0 and failed_count >= 0),
  constraint market_headcount_backfill_requests_completed_check check (
    (status in ('completed', 'ceiling_reached', 'failed')) = (completed_at is not null)),
  constraint market_headcount_backfill_requests_lock_version_check check (lock_version >= 0)
);

comment on table app.market_headcount_backfill_requests is
  'PRO-653. One request to fetch the Crustdata headcount history of the pending market companies: bulk when a release operator confirms it for the companies tracked so far, automatic when the daily cron queues it for the companies tracked after the first bulk request. At most one request is active (queued, running or waiting for the cap). credit_ceiling is the most credits it may commit over its lifetime, and committed_credits_milli is, over its fetches that were sent, the reported credits or, when none were reported or the call is still in flight, the credits held against the day''s cap. The day''s cap and the backfill''s daily limit bind separately: a request that meets either waits for the next UTC day. Written only by the backfill doors. No personal data.';
comment on column app.market_headcount_backfill_requests.credit_ceiling is
  'Whole credits, from 1 to 20000. The run ends ceiling_reached when committing one more company would pass it. Below the company count times the reserve is allowed: the run then stops early and leaves the rest pending.';
comment on column app.market_headcount_backfill_requests.reported_credits_milli is
  'The credits the provider reported, in thousandths, over the request''s fetches. Never above committed_credits_milli.';
comment on column app.market_headcount_backfill_requests.stop_reason is
  'Why the request is not simply running or completed: ceiling_reached, a day''s cap or daily limit (waiting_for_cap), or a closed failure code. Null otherwise.';
comment on column app.market_headcount_backfill_requests.completed_at is
  'When the request reached completed, ceiling_reached or failed. Null exactly while it is active.';

create unique index market_headcount_backfill_requests_one_active_key
  on app.market_headcount_backfill_requests ((true))
  where status in ('queued', 'running', 'waiting_for_cap');

create table app.market_headcount_backfill_fetches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  request_id uuid not null,
  job_run_id uuid not null,
  market_company_id uuid not null,
  crust_company_id text not null,
  reservation_id uuid not null,
  reserved_credits_milli integer not null,
  status text not null default 'dispatching',
  error_code text,
  credits_used_milli bigint,
  credits_reported boolean,
  cost_micro_usd bigint,
  point_count integer,
  first_observed_on date,
  last_observed_on date,
  dispatched_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint market_headcount_backfill_fetches_pkey primary key (id),
  constraint market_headcount_backfill_fetches_company_key unique (id, market_company_id),
  constraint market_headcount_backfill_fetches_reservation_key unique (reservation_id),
  constraint market_headcount_backfill_fetches_request_fkey
    foreign key (request_id)
    references app.market_headcount_backfill_requests (id) on delete restrict,
  constraint market_headcount_backfill_fetches_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_headcount_backfill_fetches_company_fkey
    foreign key (market_company_id)
    references app.market_companies (id) on delete restrict,
  constraint market_headcount_backfill_fetches_reservation_fkey
    foreign key (reservation_id)
    references app.market_refresh_spend_reservations (id) on delete restrict,
  constraint market_headcount_backfill_fetches_crust_check check (
    crust_company_id ~ '^[1-9][0-9]{0,18}$'),
  constraint market_headcount_backfill_fetches_reserve_check check (
    reserved_credits_milli between 1000 and 100000),
  constraint market_headcount_backfill_fetches_status_check check (
    status in ('dispatching', 'completed', 'refused', 'failed', 'ambiguous', 'interrupted',
      'not_sent')),
  constraint market_headcount_backfill_fetches_error_code_check check (
    error_code is null or error_code in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
      'provider_endpoint_unavailable', 'fetch_interrupted')),
  constraint market_headcount_backfill_fetches_error_status_check check (
    case status
      when 'dispatching' then error_code is null
      when 'completed' then error_code is null
      when 'interrupted' then error_code is not null and error_code = 'fetch_interrupted'
      when 'not_sent' then error_code is null or error_code <> 'fetch_interrupted'
      when 'refused' then error_code is not null and error_code <> 'fetch_interrupted'
      when 'failed' then error_code is not null and error_code <> 'fetch_interrupted'
      when 'ambiguous' then error_code is not null and error_code <> 'fetch_interrupted'
      else true
    end),
  constraint market_headcount_backfill_fetches_credits_check check (
    credits_used_milli is null or credits_used_milli between 0 and 1000000),
  constraint market_headcount_backfill_fetches_credits_pair_check check (
    (credits_reported is true) = (credits_used_milli is not null)
    and (status in ('dispatching', 'refused', 'not_sent')) = (credits_reported is null)),
  constraint market_headcount_backfill_fetches_cost_check check (
    (status = 'dispatching') = (cost_micro_usd is null)
    and (cost_micro_usd is null or cost_micro_usd between 0 and 1000000000)
    and (status not in ('refused', 'not_sent') or cost_micro_usd = 0)),
  constraint market_headcount_backfill_fetches_settled_check check (
    (status = 'dispatching') = (settled_at is null)),
  constraint market_headcount_backfill_fetches_points_check check (
    (status = 'completed') = (point_count is not null)
    and (point_count is null or point_count between 0 and 5000)
    and (coalesce(point_count, 0) = 0) = (first_observed_on is null)
    and (first_observed_on is null) = (last_observed_on is null)
    and (first_observed_on is null or first_observed_on <= last_observed_on))
);

comment on table app.market_headcount_backfill_fetches is
  'PRO-653. One row per intent to fetch one market company''s headcount history from Crustdata, written as dispatching, with its reservation under the day''s cap, before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a company has at most one fetch that is not not_sent or refused, ever, and a dispatching row left by a crash becomes interrupted, is charged the reserve and is never sent again. Written only by the backfill doors. Holds a Crustdata id and cost, no personal data.';
comment on column app.market_headcount_backfill_fetches.reserved_credits_milli is
  'The credits, in thousandths, the fetch held against the request''s ceiling and the day''s cap when it was admitted: the policy''s backfill reserve of the day''s run row.';
comment on column app.market_headcount_backfill_fetches.status is
  'dispatching until settled, then completed (the answer was read, with no points or some), refused (rejected before any charge, so the company can be fetched later), failed (an error that reported a charge), ambiguous (the call may have been charged and the answer is unknown), interrupted (a crash left it dispatching; charged the reserve) or not_sent (never reached the provider).';
comment on column app.market_headcount_backfill_fetches.credits_used_milli is
  'What the provider reported in thousandths of a credit. Null when it reported none, and while the fetch is dispatching, refused or not sent.';
comment on column app.market_headcount_backfill_fetches.credits_reported is
  'True when the provider reported the credits, false when the cost is the reserve because it did not or the answer was lost. Null while dispatching, refused or not sent.';
comment on column app.market_headcount_backfill_fetches.cost_micro_usd is
  'What the fetch cost in millionths of a US dollar: the reported credits at the credit price rounded up, or the reserve when none were reported. 0 for a refused or unsent fetch. Null while dispatching.';

create unique index market_headcount_backfill_fetches_one_paid_key
  on app.market_headcount_backfill_fetches (market_company_id)
  where status not in ('not_sent', 'refused');
create index market_headcount_backfill_fetches_request_idx
  on app.market_headcount_backfill_fetches (request_id, status);

create table app.market_company_headcount_points (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  fetch_id uuid not null,
  provider text not null,
  observed_on date not null,
  headcount integer not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_company_headcount_points_pkey primary key (id),
  constraint market_company_headcount_points_key
    unique (market_company_id, provider, observed_on),
  constraint market_company_headcount_points_fetch_fkey
    foreign key (fetch_id, market_company_id)
    references app.market_headcount_backfill_fetches (id, market_company_id)
    on delete restrict,
  constraint market_company_headcount_points_provider_check check (provider = 'crust'),
  constraint market_company_headcount_points_observed_check check (
    observed_on >= date '1990-01-01'
    and observed_on <= pg_catalog.date(pg_catalog.timezone('UTC', created_at)) + 1),
  constraint market_company_headcount_points_headcount_check check (
    headcount between 0 and 10000000)
);

comment on table app.market_company_headcount_points is
  'PRO-653. One headcount a provider observed for a market company on a day, immutable. Every point names the provider and the fetch it came from, and a company has at most one point per provider and day. Read by the later market signals. Holds a count and a day, no personal data.';
comment on column app.market_company_headcount_points.provider is
  'Who observed the headcount: crust. A later provider widens the check.';
comment on column app.market_company_headcount_points.observed_on is
  'The day the headcount was observed, from 1990-01-01 to one day after the fetch was recorded.';

create index market_company_headcount_points_company_idx
  on app.market_company_headcount_points (market_company_id, observed_on);

create trigger market_company_headcount_points_immutable
  before update or delete on app.market_company_headcount_points
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 4. The job run of a backfill
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same update, so a
-- leased job can never be observed half-claimed. A continuation is a second job of the same
-- request, which is why the subject is the request and the attempt is always 1.
alter table app.job_runs
  add constraint job_runs_market_headcount_backfill_shape_check check (
    job_type <> 'backfill-market-headcount-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'market_headcount_backfill_request'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_market_headcount_backfill_shape_check;

-- ---------------------------------------------------------------------------
-- 5. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'market_headcount_backfill_requests',
    'market_headcount_backfill_fetches',
    'market_company_headcount_points'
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
-- 6. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The companies a request of a kind would cover, in ascending Exa id order: pending,
-- tracked, with a paid fetch never made, and tracked no later than the instant. A bulk request
-- covers every such company. An automatic request covers only those tracked after the first
-- bulk request ever created, so it covers none while there has been no bulk request, and a
-- company tracked before the first one is left to a later bulk request.
create function private.market_headcount_backfill_scope(p_kind text, p_as_of timestamptz)
returns table (market_company_id uuid, exa_company_id text)
language sql
stable
security definer
set search_path = ''
as $function$
  select company_row.id, company_row.exa_company_id
  from app.market_companies as company_row
  where company_row.backfill_status = 'pending'
    and company_row.tracking_status = 'tracked'
    and company_row.created_at <= p_as_of
    and (p_kind = 'bulk'
      or (p_kind = 'automatic'
        and company_row.created_at > (
          select pg_catalog.min(first_row.created_at)
          from app.market_headcount_backfill_requests as first_row
          where first_row.kind = 'bulk')))
    and not exists (
      select 1 from app.market_headcount_backfill_fetches as fetch_row
      where fetch_row.market_company_id = company_row.id
        and fetch_row.status not in ('not_sent', 'refused'))
  order by company_row.exa_company_id;
$function$;

-- Ends what a lapsed claimant left in flight. A fetch still dispatching may have been sent
-- and charged, so it is never sent again: it becomes interrupted at the reserve price with the
-- cost not reported, and its company becomes uncertain. The caller holds the request and the
-- job run. The day's run rows are locked first, oldest day first, then each company and
-- fetch in ascending Exa id order, the order every door takes.
create function private.interrupt_market_headcount_fetches(p_request_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_pointer record;
  leftover record;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
  interrupted_count integer := 0;
begin
  for run_pointer in
    select distinct run_row.id, run_row.run_date
    from app.market_headcount_backfill_fetches as fetch_row
    join app.market_refresh_spend_reservations as reservation_row
      on reservation_row.id = fetch_row.reservation_id
    join app.market_refresh_runs as run_row on run_row.id = reservation_row.run_id
    where fetch_row.request_id = p_request_id
      and fetch_row.status = 'dispatching'
    order by run_row.run_date
  loop
    perform 1 from app.market_refresh_runs as run_row
    where run_row.id = run_pointer.id
    for update;
  end loop;

  for leftover in
    select fetch_row.id, fetch_row.market_company_id, fetch_row.reservation_id
    from app.market_headcount_backfill_fetches as fetch_row
    join app.market_companies as company_row on company_row.id = fetch_row.market_company_id
    where fetch_row.request_id = p_request_id
      and fetch_row.status = 'dispatching'
    order by company_row.exa_company_id, fetch_row.id
  loop
    perform 1 from app.market_companies as company_row
    where company_row.id = leftover.market_company_id
    for update;
    perform 1 from app.market_headcount_backfill_fetches as fetch_row
    where fetch_row.id = leftover.id and fetch_row.status = 'dispatching'
    for update;
    if not found then
      continue;
    end if;
    select reservation_row.* into reservation_record
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.id = leftover.reservation_id;
    perform private.settle_market_refresh_spend(
      reservation_record.id, 'settled', reservation_record.reserved_micro_usd, false);
    update app.market_headcount_backfill_fetches as fetch_row set
      status = 'interrupted',
      error_code = 'fetch_interrupted',
      credits_reported = false,
      cost_micro_usd = reservation_record.reserved_micro_usd,
      settled_at = interrupted_time
    where fetch_row.id = leftover.id;
    update app.market_companies as company_row set
      backfill_status = 'uncertain',
      backfill_reason_code = 'fetch_interrupted',
      backfill_settled_at = interrupted_time,
      lock_version = company_row.lock_version + 1,
      updated_at = interrupted_time
    where company_row.id = leftover.market_company_id
      and company_row.backfill_status = 'pending';
    interrupted_count := interrupted_count + 1;
  end loop;

  if interrupted_count > 0 then
    update app.market_headcount_backfill_requests as request_row set
      uncertain_count = request_row.uncertain_count + interrupted_count,
      lock_version = request_row.lock_version + 1,
      updated_at = interrupted_time
    where request_row.id = p_request_id;
  end if;
end
$function$;

-- The fence every worker door opens with. It locks the request, then its job run, the
-- order every door takes, and returns the request only while the job run is processing under
-- the claim, its lease is live and the request is running. A null row means the claim is
-- stale, and nothing was written.
create function private.market_headcount_claim_job(p_job_id uuid, p_claim_token uuid)
returns app.market_headcount_backfill_requests
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_id_value uuid;
  request_record app.market_headcount_backfill_requests%rowtype;
  job_record app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return null;
  end if;
  select job_row.subject_id into request_id_value
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'backfill-market-headcount-v1'
    and job_row.subject_type = 'market_headcount_backfill_request';
  if request_id_value is null then
    return null;
  end if;
  select request_row.* into request_record
  from app.market_headcount_backfill_requests as request_row
  where request_row.id = request_id_value
  for update;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;
  if request_record.id is null
    or job_record.id is null
    or request_record.status <> 'running'
    or job_record.status <> 'processing'
    or job_record.claim_token is distinct from p_claim_token
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;
  return request_record;
end
$function$;

-- Ends a request and its job run. The caller holds both. What a lapsed claimant left in
-- flight is settled first. A request that is not waiting for the cap is finished: the
-- audit row names the counts and the stop reason and no company.
create function private.finish_market_headcount_backfill(
  p_request_id uuid,
  p_job_id uuid,
  p_status text,
  p_stop_reason text,
  p_job_status text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.market_headcount_backfill_requests%rowtype;
  job_record app.job_runs%rowtype;
  finished_time timestamptz := pg_catalog.transaction_timestamp();
  summary jsonb;
begin
  perform private.interrupt_market_headcount_fetches(p_request_id);

  update app.market_headcount_backfill_requests as request_row set
    status = p_status,
    stop_reason = p_stop_reason,
    completed_at = case when p_status in ('completed', 'ceiling_reached', 'failed')
      then finished_time end,
    lock_version = request_row.lock_version + 1,
    updated_at = finished_time
  where request_row.id = p_request_id
  returning request_row.* into request_record;

  select job_row.* into job_record from app.job_runs as job_row
  where job_row.id = p_job_id;

  summary := pg_catalog.jsonb_build_object(
    'status', p_status,
    'stopReason', p_stop_reason,
    'fetched', request_record.fetched_count,
    'unresolved', request_record.unresolved_count,
    'uncertain', request_record.uncertain_count,
    'refused', request_record.refused_count,
    'failed', request_record.failed_count,
    'committedCreditsMilli', request_record.committed_credits_milli,
    'reportedCreditsMilli', request_record.reported_credits_milli);

  update app.job_runs as job_row set
    status = p_job_status::app.work_status,
    error_code = case when p_job_status = 'succeeded' then null else p_stop_reason end,
    output_summary_json = summary,
    completed_at = finished_time,
    heartbeat_at = finished_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_id;

  if p_status in ('completed', 'ceiling_reached', 'failed') then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id, after_json,
      occurred_at
    ) values (
      'market_headcount.backfill_finished',
      'market_headcount_backfill_request', p_request_id,
      'system'::app.actor_kind, job_record.correlation_id,
      pg_catalog.jsonb_build_object('requestId', p_request_id, 'jobRunId', p_job_id)
        || summary,
      finished_time);
  end if;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. The operator door: inspect what a bulk request would do, or confirm one
-- ---------------------------------------------------------------------------

-- Inspect writes nothing, creates no run row and makes no call: it counts the pending
-- tracked companies and prices them at the current policy. Confirm needs the count the
-- operator inspected, a ceiling in whole credits and a key, queues one request through an
-- idempotent record, and writes the request, its job run, the outbox event and the audit row
-- in the one transaction. A refusal after the key is recorded is recorded on it as failed, so
-- a repeat of the same request answers the same thing. Two keys racing meet at the
-- one-active-request index, so the second is told a request is active.
create function private.prepare_market_headcount_backfill(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_expected_company_count integer default null,
  p_credit_ceiling integer default null,
  p_idempotency_key uuid default null,
  p_correlation_id uuid default null,
  p_confirm boolean default false
)
returns table (
  outcome text,
  company_count integer,
  projected_credits bigint,
  projected_micro_usd bigint,
  companies_per_day integer,
  projected_days integer,
  uncertain_count integer,
  uncertain_company_ids uuid[],
  request_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  actor_record app.members%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  inserted_idempotency_id uuid;
  request_hash text;
  refusal text;
  violated_constraint text;
  reserve_micro_usd bigint;
  counted integer;
  per_day integer;
  days integer;
  credits bigint;
  uncertain_total integer;
  uncertain_ids uuid[];
  created_request_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  prepared_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active';
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::integer, null::bigint, null::bigint,
      null::integer, null::integer, null::integer, null::uuid[], null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;
  if p_confirm is null then
    return query select 'invalid_request'::text, null::integer, null::bigint, null::bigint,
      null::integer, null::integer, null::integer, null::uuid[], null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  policy_record := private.current_autonomous_sourcing_policy();
  reserve_micro_usd := policy_record.market_backfill_reserve_credits::bigint
    * policy_record.market_credit_price_micro_usd;
  select pg_catalog.count(*)::integer into counted
  from private.market_headcount_backfill_scope('bulk', prepared_time);
  credits := counted::bigint * policy_record.market_backfill_reserve_credits;
  per_day := pg_catalog.floor(
    least(policy_record.market_backfill_daily_limit_micro_usd,
      policy_record.market_daily_cap_micro_usd)::numeric / reserve_micro_usd)::integer;
  days := case when counted = 0 or per_day = 0 then null
    else pg_catalog.ceil(counted::numeric / per_day)::integer end;

  if not p_confirm then
    select pg_catalog.count(*)::integer,
      coalesce(pg_catalog.array_agg(uncertain_row.id order by uncertain_row.exa_company_id)
        filter (where uncertain_row.rank <= 100), '{}'::uuid[])
    into uncertain_total, uncertain_ids
    from (
      select company_row.id, company_row.exa_company_id,
        pg_catalog.row_number() over (order by company_row.exa_company_id) as rank
      from app.market_companies as company_row
      where company_row.backfill_status = 'uncertain'
    ) as uncertain_row;
    return query select 'inspected'::text, counted, credits, credits * policy_record.market_credit_price_micro_usd,
      per_day, days, uncertain_total, uncertain_ids, null::uuid, null::uuid, null::uuid,
      false;
    return;
  end if;

  if p_expected_company_count is null or p_expected_company_count not between 1 and 10000
    or p_credit_ceiling is null or p_credit_ceiling not between 1 and 20000
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::integer, null::bigint, null::bigint,
      null::integer, null::integer, null::integer, null::uuid[], null::uuid, null::uuid,
      null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'actorMemberId', p_actor_member_id, 'actorAuthUserId', p_actor_auth_user_id,
      'expectedCompanyCount', p_expected_company_count,
      'creditCeiling', p_credit_ceiling)::text, 'UTF8'), 'sha256'), 'hex');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'market_headcount.backfill.request', p_idempotency_key::text, request_hash,
    'processing', prepared_time, prepared_time + interval '7 days'
  ) on conflict (scope, idempotency_key) do nothing
  returning id into inserted_idempotency_id;
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'market_headcount.backfill.request'
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::integer, null::bigint,
      null::bigint, null::integer, null::integer, null::integer, null::uuid[], null::uuid,
      null::uuid, null::uuid, false;
    return;
  end if;
  if idempotency_record.status = 'completed' then
    return query select 'replayed'::text, p_expected_company_count, null::bigint,
      null::bigint, null::integer, null::integer, null::integer, null::uuid[],
      (idempotency_record.response_json ->> 'requestId')::uuid,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid, true;
    return;
  elsif idempotency_record.status = 'failed' then
    return query select idempotency_record.response_json ->> 'outcome', counted, credits,
      credits * policy_record.market_credit_price_micro_usd, per_day, days,
      null::integer, null::uuid[], null::uuid, null::uuid, null::uuid, false;
    return;
  end if;
  if inserted_idempotency_id is null then
    return query select 'idempotency_conflict'::text, null::integer, null::bigint,
      null::bigint, null::integer, null::integer, null::integer, null::uuid[], null::uuid,
      null::uuid, null::uuid, false;
    return;
  end if;

  if counted = 0 then
    refusal := 'nothing_to_backfill';
  elsif counted <> p_expected_company_count then
    refusal := 'count_mismatch';
  elsif exists (
    select 1 from app.market_headcount_backfill_requests as request_row
    where request_row.status in ('queued', 'running', 'waiting_for_cap')
  ) then
    refusal := 'active_request_exists';
  end if;

  if refusal is null then
    begin
      insert into app.market_headcount_backfill_requests (
        id, kind, requested_by_member_id, expected_company_count, credit_ceiling,
        created_at, updated_at
      ) values (
        created_request_id, 'bulk', actor_record.id, p_expected_company_count,
        p_credit_ceiling, prepared_time, prepared_time
      );
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint
        is distinct from 'market_headcount_backfill_requests_one_active_key' then
        raise;
      end if;
      refusal := 'active_request_exists';
    end;
  end if;

  if refusal is not null then
    update app.idempotency_records as record_row set
      status = 'failed',
      response_json = pg_catalog.jsonb_build_object('outcome', refusal),
      completed_at = prepared_time
    where record_row.id = idempotency_record.id;
    return query select refusal, counted, credits,
      credits * policy_record.market_credit_price_micro_usd, per_day, days,
      null::integer, null::uuid[], null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  -- The job run's outbox foreign key is not deferrable, so the event is written first.
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id, 'market_headcount_backfill_request', created_request_id,
    'provena/market-headcount.backfill.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', null,
      'roleId', null,
      'candidacyId', null,
      'recordId', created_job_id),
    1, 'market-headcount.backfill.requested.v1:' || created_job_id::text,
    p_correlation_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
    idempotency_key, input_json, correlation_id, workflow_outbox_event_id
  ) values (
    created_job_id, 'backfill-market-headcount-v1', 'bulk',
    'market_headcount_backfill_request', created_request_id,
    'pending'::app.work_status, 1, created_request_id::text,
    pg_catalog.jsonb_build_object('requestId', created_request_id, 'kind', 'bulk'),
    p_correlation_id, created_outbox_id
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'market_headcount.backfill_requested', 'market_headcount_backfill_request',
    created_request_id, 'member'::app.actor_kind, actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'requestId', created_request_id,
      'jobRunId', created_job_id,
      'outboxEventId', created_outbox_id,
      'kind', 'bulk',
      'expectedCompanyCount', p_expected_company_count,
      'creditCeiling', p_credit_ceiling),
    prepared_time
  );
  update app.idempotency_records as record_row set
    status = 'completed',
    resource_type = 'market_headcount_backfill_request',
    resource_id = created_request_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'requestId', created_request_id, 'jobId', created_job_id,
      'outboxEventId', created_outbox_id),
    completed_at = prepared_time
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, counted, credits,
    credits * policy_record.market_credit_price_micro_usd, per_day, days,
    null::integer, null::uuid[], created_request_id, created_job_id, created_outbox_id,
    false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Worker doors
-- ---------------------------------------------------------------------------

-- Leases the job of a request for one step. A live lease is busy and a finished job or
-- request is stale. What the previous claimant left in flight is settled first, because it may
-- have been sent and is never sent again. A queued request, or one waiting for the cap whose
-- continuation job this is, starts running. The batch is the next companies of the request's
-- scope after the one the caller last handled, ten at most in ascending Exa id order, as
-- market company ids only; the caller reads each name from the identify admission.
create function private.claim_market_headcount_backfill(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_after_market_company_id uuid default null
)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  request_status text,
  batch_company_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  request_id_value uuid;
  request_record app.market_headcount_backfill_requests%rowtype;
  job_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  claimed_time timestamptz := pg_catalog.transaction_timestamp();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  after_exa_company_id text;
  batch uuid[];
begin
  if p_job_id is null or p_outbox_event_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::text,
      null::uuid[];
    return;
  end if;
  select job_row.subject_id into request_id_value
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'backfill-market-headcount-v1'
    and job_row.subject_type = 'market_headcount_backfill_request'
    and job_row.workflow_outbox_event_id = p_outbox_event_id;
  if request_id_value is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::text,
      null::uuid[];
    return;
  end if;
  select request_row.* into request_record
  from app.market_headcount_backfill_requests as request_row
  where request_row.id = request_id_value
  for update;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;
  if request_record.id is null or job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::text,
      null::uuid[];
    return;
  end if;

  if request_record.status in ('completed', 'ceiling_reached', 'failed')
    or job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
  then
    return query select 'stale'::text, null::uuid, null::timestamptz, request_record.status,
      null::uuid[];
    return;
  end if;
  if job_record.status = 'processing' and job_record.lease_expires_at > claimed_time then
    return query select 'busy'::text, null::uuid, job_record.lease_expires_at,
      request_record.status, null::uuid[];
    return;
  end if;

  -- The previous claimant's lease lapsed: whatever it left in flight is not sent again.
  perform private.interrupt_market_headcount_fetches(request_record.id);

  if request_record.status in ('queued', 'waiting_for_cap') then
    update app.market_headcount_backfill_requests as request_row set
      status = 'running',
      stop_reason = null,
      lock_version = request_row.lock_version + 1,
      updated_at = claimed_time
    where request_row.id = request_record.id
    returning request_row.status into request_record.status;
  end if;
  update app.job_runs as job_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1,
    started_at = coalesce(job_row.started_at, claimed_time),
    heartbeat_at = claimed_time
  where job_row.id = job_record.id;

  if p_after_market_company_id is not null then
    select company_row.exa_company_id into after_exa_company_id
    from app.market_companies as company_row
    where company_row.id = p_after_market_company_id;
  end if;
  select coalesce(pg_catalog.array_agg(scoped.market_company_id order by scoped.exa_company_id),
    '{}'::uuid[])
  into batch
  from (
    select scope_row.market_company_id, scope_row.exa_company_id
    from private.market_headcount_backfill_scope(
      request_record.kind, request_record.created_at) as scope_row
    where after_exa_company_id is null or scope_row.exa_company_id > after_exa_company_id
    order by scope_row.exa_company_id
    limit 10
  ) as scoped;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    request_record.status, batch;
end
$function$;

-- Admits one call for one company: the free identify or the paid enrich.
--
-- identify answers the name and the website to send. company_enrich writes the paid fetch.
-- The checks that need no write come first, so a refusal that is known writes nothing and
-- spends none of the account's pacing: the claim, the company, a fetch that already exists,
-- and the request's ceiling. Then the pacing gate, then the day's run row, then the company
-- under its lock with the same checks again, the ceiling under the run row's policy, the
-- backfill's daily limit, and last the reservation under the day's cap and the fetch row. The
-- ceiling is checked before the cap and the limit, so a request that is at its ceiling ends
-- as such whatever the day holds. Hitting the limit or the cap exactly is admitted. The gate
-- is taken after the request and the job run and before the run row and the company, the
-- one order of the whole feature.
create function private.admit_market_backfill_fetch(
  p_job_id uuid,
  p_claim_token uuid,
  p_market_company_id uuid,
  p_endpoint text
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
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  request_record app.market_headcount_backfill_requests%rowtype;
  company_record app.market_companies%rowtype;
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  reserved record;
  admission jsonb;
  reserve_credits_milli integer;
  reserve_micro_usd bigint;
  used_micro_usd bigint;
  new_fetch_id uuid := pg_catalog.gen_random_uuid();
  admitted_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_market_company_id is null
    or p_endpoint is null or p_endpoint not in ('identify', 'company_enrich') then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  request_record := private.market_headcount_claim_job(p_job_id, p_claim_token);
  if request_record.id is null then
    return query select 'stale'::text, null::uuid, null::text, null::text, null::text,
      null::timestamptz;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::text,
      null::timestamptz;
    return;
  end if;
  if exists (
    select 1 from app.market_headcount_backfill_fetches as fetch_row
    where fetch_row.market_company_id = company_record.id
      and fetch_row.status not in ('not_sent', 'refused')
  ) then
    return query select 'already_dispatched'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  if not exists (
    select 1
    from private.market_headcount_backfill_scope(
      request_record.kind, request_record.created_at) as scope_row
    where scope_row.market_company_id = company_record.id
  ) then
    return query select 'not_eligible'::text, null::uuid, null::text, null::text, null::text,
      null::timestamptz;
    return;
  end if;
  if p_endpoint = 'identify' and company_record.crust_company_id is not null then
    return query select 'already_identified'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  if p_endpoint = 'company_enrich' then
    if company_record.crust_company_id is null then
      return query select 'not_eligible'::text, null::uuid, null::text, null::text,
        null::text, null::timestamptz;
      return;
    end if;
    policy_record := private.current_autonomous_sourcing_policy();
    if request_record.committed_credits_milli
      + policy_record.market_backfill_reserve_credits::bigint * 1000
      > request_record.credit_ceiling::bigint * 1000 then
      return query select 'ceiling_reached'::text, null::uuid, null::text, null::text,
        null::text, null::timestamptz;
      return;
    end if;
  end if;

  admission := private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), p_endpoint,
    case p_endpoint when 'identify' then 30 else 15 end, true);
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

  if p_endpoint = 'identify' then
    return query select 'admitted'::text, null::uuid, company_record.name,
      company_record.domain, null::text, null::timestamptz;
    return;
  end if;

  run_record := private.ensure_market_refresh_run(today);
  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if exists (
    select 1 from app.market_headcount_backfill_fetches as fetch_row
    where fetch_row.market_company_id = company_record.id
      and fetch_row.status not in ('not_sent', 'refused')
  ) then
    return query select 'already_dispatched'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  if company_record.crust_company_id is null or not exists (
    select 1
    from private.market_headcount_backfill_scope(
      request_record.kind, request_record.created_at) as scope_row
    where scope_row.market_company_id = company_record.id
  ) then
    return query select 'not_eligible'::text, null::uuid, null::text, null::text, null::text,
      null::timestamptz;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;
  reserve_credits_milli := policy_record.market_backfill_reserve_credits * 1000;
  if request_record.committed_credits_milli + reserve_credits_milli
    > request_record.credit_ceiling::bigint * 1000 then
    return query select 'ceiling_reached'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;
  reserve_micro_usd := private.market_refresh_reserve_micro_usd(
    run_record.policy_version_id, 'crustdata_backfill');
  select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.cost_micro_usd
      else 0 end), 0)::bigint
  into used_micro_usd
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.run_id = run_record.id
    and reservation_row.purpose = 'crustdata_backfill';
  if used_micro_usd + reserve_micro_usd
    > policy_record.market_backfill_daily_limit_micro_usd then
    return query select 'daily_limit_reached'::text, null::uuid, null::text, null::text,
      null::text, null::timestamptz;
    return;
  end if;

  select reserve_row.* into reserved
  from private.reserve_market_refresh_spend(
    'crustdata_backfill:' || new_fetch_id::text, 'crustdata_backfill',
    company_record.id) as reserve_row;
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
  insert into app.market_headcount_backfill_fetches (
    id, request_id, job_run_id, market_company_id, crust_company_id, reservation_id,
    reserved_credits_milli, status, dispatched_at
  ) values (
    new_fetch_id, request_record.id, p_job_id, company_record.id,
    company_record.crust_company_id, reserved.reservation_id, reserve_credits_milli,
    'dispatching', admitted_time
  );
  update app.market_headcount_backfill_requests as request_row set
    committed_credits_milli = request_row.committed_credits_milli + reserve_credits_milli,
    lock_version = request_row.lock_version + 1,
    updated_at = admitted_time
  where request_row.id = request_record.id;

  return query select 'admitted'::text, new_fetch_id, null::text, null::text,
    company_record.crust_company_id, null::timestamptz;
end
$function$;

-- Records what the free identify answered for one company. resolved stores Crustdata's id, the
-- industries it listed and the confidence, and the company stays pending for the paid fetch.
-- unresolved ends the company as not_found with a closed reason, and nothing is ever paid for
-- it. An id another market company already holds is the same ending with its own reason, found
-- by a read first and by the unique index when two identifications race. failed says the call
-- did not complete: the company stays pending, untouched. A company that is no longer pending,
-- already identified, dormant or already paid for is left as it is.
create function private.record_market_company_identity(
  p_job_id uuid,
  p_claim_token uuid,
  p_market_company_id uuid,
  p_outcome text,
  p_crust_company_id text,
  p_industries text[],
  p_confidence numeric,
  p_reason_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.market_headcount_backfill_requests%rowtype;
  company_record app.market_companies%rowtype;
  recorded_time timestamptz := pg_catalog.transaction_timestamp();
  duplicated boolean := false;
  violated_constraint text;
begin
  if p_job_id is null or p_claim_token is null or p_market_company_id is null
    or p_outcome is null or p_outcome not in ('resolved', 'unresolved', 'failed')
    or (p_outcome = 'resolved' and (
      p_crust_company_id is null or p_crust_company_id !~ '^[1-9][0-9]{0,18}$'
      or p_industries is null or pg_catalog.cardinality(p_industries) > 10
      or exists (
        select 1 from pg_catalog.unnest(p_industries) as industry(name)
        where industry.name is null or industry.name <> pg_catalog.btrim(industry.name)
          or pg_catalog.char_length(industry.name) not between 1 and 100)
      or p_confidence is null or p_confidence not between 0 and 1
      or p_reason_code is not null))
    or (p_outcome = 'unresolved' and (
      p_reason_code is null
      or p_reason_code not in ('no_confident_match', 'ambiguous_match', 'name_refused')
      or p_crust_company_id is not null or p_industries is not null
      or p_confidence is not null))
    or (p_outcome = 'failed' and (
      p_reason_code is not null or p_crust_company_id is not null
      or p_industries is not null or p_confidence is not null))
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  request_record := private.market_headcount_claim_job(p_job_id, p_claim_token);
  if request_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  if p_outcome = 'failed' then
    return query select 'left_pending'::text;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if company_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if company_record.crust_company_id is not null
    or not exists (
      select 1
      from private.market_headcount_backfill_scope(
        request_record.kind, request_record.created_at) as scope_row
      where scope_row.market_company_id = company_record.id)
  then
    return query select 'unchanged'::text;
    return;
  end if;

  if p_outcome = 'resolved' then
    if exists (
      select 1 from app.market_companies as other_row
      where other_row.crust_company_id = p_crust_company_id
        and other_row.id <> company_record.id
    ) then
      duplicated := true;
    else
      begin
        update app.market_companies as company_row set
          crust_company_id = p_crust_company_id,
          industries = p_industries,
          crust_match_confidence = p_confidence,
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
    end if;
    if not duplicated then
      return query select 'resolved'::text;
      return;
    end if;
  end if;

  update app.market_companies as company_row set
    backfill_status = 'not_found',
    backfill_reason_code = case when duplicated
      then 'crust_company_duplicate' else p_reason_code end,
    backfill_settled_at = recorded_time,
    lock_version = company_row.lock_version + 1,
    updated_at = recorded_time
  where company_row.id = company_record.id;
  update app.market_headcount_backfill_requests as request_row set
    unresolved_count = request_row.unresolved_count + 1,
    lock_version = request_row.lock_version + 1,
    updated_at = recorded_time
  where request_row.id = request_record.id;
  return query select case when duplicated then 'duplicate' else 'unresolved' end::text;
end
$function$;

-- Settles one fetch after its call, or after the call was refused or never made, and ends its
-- reservation under the day's cap with the cost. The points, the fetch row, the company and
-- the request's counters change together or not at all.
--
--   completed  the answer was read: its points are stored, the cost is the reported credits at
--              the credit price rounded up, or the reserve when none were reported
--   refused    rejected before any charge: the reservation is released, the company stays
--              pending, and a retry-after is recorded as a cooldown on the account's gate
--   failed     an error that reported a charge: the company ends failed
--   ambiguous  the call may have been charged: the company ends uncertain and is never paid
--              for again
--   not_sent   never reached the provider: the reservation is released
--
-- The gate is locked, when a cooldown is recorded, before the day's run row, the company and
-- the fetch, the order every door takes. The points are checked whole before anything is
-- written, so a bad answer is refused instead of raising after the money is spent.
create function private.settle_market_headcount_fetch(
  p_job_id uuid,
  p_claim_token uuid,
  p_fetch_id uuid,
  p_outcome text,
  p_error_code text,
  p_credits_used_milli bigint,
  p_points jsonb,
  p_retry_after_ms bigint
)
returns table (outcome text, point_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  request_record app.market_headcount_backfill_requests%rowtype;
  fetch_record app.market_headcount_backfill_fetches%rowtype;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  inserted_count integer := 0;
  first_day date;
  last_day date;
  credit_price bigint;
  cost bigint;
  reported boolean := p_credits_used_milli is not null;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_job_id is null or p_claim_token is null or p_fetch_id is null
    or p_outcome is null
    or p_outcome not in ('completed', 'refused', 'failed', 'ambiguous', 'not_sent')
    or (p_outcome in ('refused', 'failed', 'ambiguous') and (
      p_error_code is null or p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_endpoint_unavailable')))
    or (p_outcome = 'completed' and p_error_code is not null)
    or (p_outcome = 'not_sent' and p_error_code is not null and p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed', 'provider_response_oversized',
        'provider_endpoint_unavailable'))
    or (p_credits_used_milli is not null
      and (p_credits_used_milli not between 0 and 1000000
        or p_outcome in ('refused', 'not_sent')))
    or (p_retry_after_ms is not null
      and (p_retry_after_ms not between 0 and 86400250 or p_outcome <> 'refused'))
    or (p_outcome = 'completed' and (
      p_points is null or pg_catalog.jsonb_typeof(p_points) <> 'array'
      or pg_catalog.jsonb_array_length(p_points) > 5000))
    or (p_outcome <> 'completed' and p_points is not null)
  then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;

  if p_outcome = 'completed' then
    begin
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(p_points) as element(value)
        where pg_catalog.jsonb_typeof(element.value) <> 'object'
          or (select pg_catalog.array_agg(key_row.key order by key_row.key)
            from pg_catalog.jsonb_object_keys(element.value) as key_row(key))
            is distinct from array['headcount', 'observedOn']
          or pg_catalog.jsonb_typeof(element.value -> 'observedOn') <> 'string'
          or pg_catalog.jsonb_typeof(element.value -> 'headcount') <> 'number'
      ) then
        return query select 'invalid_request'::text, null::integer;
        return;
      end if;
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(p_points) as element(value)
        where (element.value ->> 'observedOn')::date < date '1990-01-01'
          or (element.value ->> 'observedOn')::date > today + 1
          or (element.value ->> 'headcount')::integer not between 0 and 10000000
      ) then
        return query select 'invalid_request'::text, null::integer;
        return;
      end if;
    exception
      when invalid_datetime_format or datetime_field_overflow
        or invalid_text_representation or numeric_value_out_of_range then
        return query select 'invalid_request'::text, null::integer;
        return;
    end;
  end if;

  request_record := private.market_headcount_claim_job(p_job_id, p_claim_token);
  if request_record.id is null then
    return query select 'stale'::text, null::integer;
    return;
  end if;
  select fetch_row.* into fetch_record
  from app.market_headcount_backfill_fetches as fetch_row
  where fetch_row.id = p_fetch_id
    and fetch_row.request_id = request_record.id;
  if fetch_record.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;
  if fetch_record.status <> 'dispatching' then
    return query select 'unchanged'::text, null::integer;
    return;
  end if;

  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = fetch_record.reservation_id;
  select policy_row.market_credit_price_micro_usd into strict credit_price
  from app.market_refresh_runs as run_row
  join app.autonomous_sourcing_policy_versions as policy_row
    on policy_row.id = run_row.policy_version_id
  where run_row.id = reservation_record.run_id;
  cost := case
    when p_outcome in ('refused', 'not_sent') then 0
    when p_credits_used_milli is null then reservation_record.reserved_micro_usd
    else pg_catalog.ceil(p_credits_used_milli::numeric * credit_price / 1000)::bigint
  end;
  if cost > 1000000000 then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;

  if p_outcome = 'refused' and p_retry_after_ms is not null then
    perform private.admit_crust_token_rate(
      pg_catalog.gen_random_uuid(), 'company_enrich', null, false);
    update app.crust_token_rate_gate as gate_row set
      cooldown_until = greatest(gate_row.cooldown_until,
        pg_catalog.clock_timestamp() + p_retry_after_ms * interval '1 millisecond')
    where gate_row.singleton;
  end if;

  perform 1 from app.market_refresh_runs as run_row
  where run_row.id = reservation_record.run_id
  for update;
  perform 1 from app.market_companies as company_row
  where company_row.id = fetch_record.market_company_id
  for update;
  perform 1 from app.market_headcount_backfill_fetches as fetch_row
  where fetch_row.id = fetch_record.id
  for update;

  perform private.settle_market_refresh_spend(
    reservation_record.id,
    case when p_outcome in ('refused', 'not_sent') then 'not_sent' else 'settled' end,
    cost, case when p_outcome in ('refused', 'not_sent') then false else reported end);

  if p_outcome = 'completed' then
    insert into app.market_company_headcount_points (
      market_company_id, fetch_id, provider, observed_on, headcount, created_at
    )
    select fetch_record.market_company_id, fetch_record.id, 'crust',
      (element.value ->> 'observedOn')::date, (element.value ->> 'headcount')::integer,
      settled_time
    from pg_catalog.jsonb_array_elements(p_points)
      with ordinality as element(value, ordinality)
    order by element.ordinality
    on conflict (market_company_id, provider, observed_on) do nothing;
    get diagnostics inserted_count = row_count;
    select pg_catalog.min(point.observed_on), pg_catalog.max(point.observed_on)
    into first_day, last_day
    from app.market_company_headcount_points as point
    where point.fetch_id = fetch_record.id;
  end if;

  update app.market_headcount_backfill_fetches as fetch_row set
    status = p_outcome,
    error_code = p_error_code,
    credits_used_milli = case when p_outcome in ('refused', 'not_sent') then null
      else p_credits_used_milli end,
    credits_reported = case when p_outcome in ('refused', 'not_sent') then null
      else reported end,
    cost_micro_usd = cost,
    point_count = case when p_outcome = 'completed' then inserted_count end,
    first_observed_on = case when p_outcome = 'completed' then first_day end,
    last_observed_on = case when p_outcome = 'completed' then last_day end,
    settled_at = settled_time
  where fetch_row.id = fetch_record.id;

  if p_outcome in ('completed', 'failed', 'ambiguous') then
    update app.market_companies as company_row set
      backfill_status = case p_outcome when 'completed' then 'completed'
        when 'failed' then 'failed' else 'uncertain' end,
      backfill_reason_code = case p_outcome when 'completed' then null
        when 'failed' then p_error_code else 'fetch_ambiguous' end,
      backfill_settled_at = settled_time,
      lock_version = company_row.lock_version + 1,
      updated_at = settled_time
    where company_row.id = fetch_record.market_company_id
      and company_row.backfill_status = 'pending';
  end if;

  update app.market_headcount_backfill_requests as request_row set
    committed_credits_milli = request_row.committed_credits_milli
      + case when p_outcome in ('refused', 'not_sent')
          then - fetch_record.reserved_credits_milli::bigint
        when p_credits_used_milli is not null
          then p_credits_used_milli - fetch_record.reserved_credits_milli
        else 0 end,
    reported_credits_milli = request_row.reported_credits_milli
      + case when p_outcome in ('refused', 'not_sent') then 0
        else coalesce(p_credits_used_milli, 0) end,
    fetched_count = request_row.fetched_count + case when p_outcome = 'completed' then 1 else 0 end,
    failed_count = request_row.failed_count + case when p_outcome = 'failed' then 1 else 0 end,
    uncertain_count = request_row.uncertain_count + case when p_outcome = 'ambiguous' then 1 else 0 end,
    refused_count = request_row.refused_count + case when p_outcome = 'refused' then 1 else 0 end,
    lock_version = request_row.lock_version + 1,
    updated_at = settled_time
  where request_row.id = request_record.id;

  return query select p_outcome, case when p_outcome = 'completed' then inserted_count end;
end
$function$;

-- Hands the job back after a step, so the next step claims cleanly. Nothing else changes.
create function private.release_market_headcount_backfill(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.market_headcount_backfill_requests%rowtype;
begin
  request_record := private.market_headcount_claim_job(p_job_id, p_claim_token);
  if request_record.id is null then
    return query select 'stale'::text;
    return;
  end if;
  update app.job_runs as job_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_row.id = p_job_id;
  return query select 'released'::text;
end
$function$;

-- Ends the job of a request with the reason the caller stopped, or none when every company
-- in scope was handled. No reason ends the request completed. ceiling_reached ends it for
-- good, and cap_reached or daily_limit_reached leave it waiting for the next UTC day, when the
-- daily door queues its continuation. A provider reason fails the request. Whatever a lapsed
-- claimant left in flight is settled first. A request that already ended answers replayed.
create function private.complete_market_headcount_backfill(
  p_job_id uuid,
  p_claim_token uuid,
  p_stop_reason text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_id_value uuid;
  request_record app.market_headcount_backfill_requests%rowtype;
  job_record app.job_runs%rowtype;
  target_status text;
begin
  if p_job_id is null or p_claim_token is null
    or (p_stop_reason is not null and p_stop_reason not in (
      'ceiling_reached', 'cap_reached', 'daily_limit_reached',
      'provider_not_configured', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled',
      'provider_endpoint_unavailable'))
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select job_row.subject_id into request_id_value
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'backfill-market-headcount-v1'
    and job_row.subject_type = 'market_headcount_backfill_request';
  if request_id_value is null then
    return query select 'not_found'::text;
    return;
  end if;
  select request_row.* into request_record
  from app.market_headcount_backfill_requests as request_row
  where request_row.id = request_id_value
  for update;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;
  if request_record.id is null or job_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if request_record.status in ('completed', 'ceiling_reached', 'failed') then
    return query select 'replayed'::text;
    return;
  end if;
  if request_record.status <> 'running'
    or job_record.status <> 'processing'
    or job_record.claim_token is distinct from p_claim_token
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  target_status := case
    when p_stop_reason is null then 'completed'
    when p_stop_reason = 'ceiling_reached' then 'ceiling_reached'
    when p_stop_reason in ('cap_reached', 'daily_limit_reached') then 'waiting_for_cap'
    else 'failed' end;
  perform private.finish_market_headcount_backfill(
    request_record.id, job_record.id, target_status, p_stop_reason,
    case when target_status = 'failed' then 'failed' else 'succeeded' end);
  return query select target_status;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that finishes wins
-- and an abandoned final claim becomes visible as retries exhausted. What a crash left in
-- flight is settled first.
create function private.dead_letter_market_headcount_backfill(p_job_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_id_value uuid;
  request_record app.market_headcount_backfill_requests%rowtype;
  job_record app.job_runs%rowtype;
begin
  if p_job_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_row.subject_id into request_id_value
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'backfill-market-headcount-v1'
    and job_row.subject_type = 'market_headcount_backfill_request';
  if request_id_value is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select request_row.* into request_record
  from app.market_headcount_backfill_requests as request_row
  where request_row.id = request_id_value
  for update;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;
  if request_record.id is null or job_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  if request_record.status in ('completed', 'ceiling_reached', 'failed')
    or job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_record.status = 'processing'
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.lease_expires_at;
    return;
  end if;

  perform private.finish_market_headcount_backfill(
    request_record.id, job_record.id, 'failed', 'workflow_retries_exhausted',
    'dead_lettered');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- The daily door. A request waiting for the cap on an earlier UTC day gets a continuation job
-- and event, unless one is already pending. With no request active, and a bulk request
-- confirmed at some time, the companies tracked since the first one get an automatic request
-- whose ceiling is the reserve for each, within the table's bounds. Before the first bulk
-- request it queues nothing. A request that raced it into the one-active index wins.
create function private.queue_market_headcount_backfill_runs()
returns table (
  outcome text,
  continued_count integer,
  automatic_request_id uuid,
  automatic_company_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  waiting_record app.market_headcount_backfill_requests%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  previous_outbox_id uuid;
  correlation uuid;
  continued integer := 0;
  counted integer;
  created_request_id uuid;
  created_job_id uuid;
  created_outbox_id uuid;
  automatic_count integer := null;
  violated_constraint text;
begin
  for waiting_record in
    select request_row.* from app.market_headcount_backfill_requests as request_row
    where request_row.status = 'waiting_for_cap'
    order by request_row.id
  loop
    select request_row.* into waiting_record
    from app.market_headcount_backfill_requests as request_row
    where request_row.id = waiting_record.id
    for update;
    if waiting_record.status <> 'waiting_for_cap'
      or pg_catalog.date(pg_catalog.timezone('UTC', waiting_record.updated_at)) >= today
      or exists (
        select 1 from app.job_runs as job_row
        where job_row.job_type = 'backfill-market-headcount-v1'
          and job_row.subject_id = waiting_record.id
          and job_row.status in ('pending', 'processing'))
    then
      continue;
    end if;
    select job_row.workflow_outbox_event_id, job_row.correlation_id
    into previous_outbox_id, correlation
    from app.job_runs as job_row
    where job_row.job_type = 'backfill-market-headcount-v1'
      and job_row.subject_id = waiting_record.id
    order by job_row.created_at desc, job_row.id desc
    limit 1;
    created_job_id := pg_catalog.gen_random_uuid();
    created_outbox_id := pg_catalog.gen_random_uuid();
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id
    ) values (
      created_outbox_id, 'market_headcount_backfill_request', waiting_record.id,
      'provena/market-headcount.backfill.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', correlation,
        'causationId', previous_outbox_id,
        'outboxEventId', created_outbox_id,
        'companyId', null,
        'roleId', null,
        'candidacyId', null,
        'recordId', created_job_id),
      1, 'market-headcount.backfill.requested.v1:' || created_job_id::text,
      correlation, previous_outbox_id
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
      idempotency_key, input_json, correlation_id, workflow_outbox_event_id
    ) values (
      created_job_id, 'backfill-market-headcount-v1', 'bulk',
      'market_headcount_backfill_request', waiting_record.id,
      'pending'::app.work_status, 1,
      waiting_record.id::text || ':' || pg_catalog.to_char(today, 'YYYY-MM-DD'),
      pg_catalog.jsonb_build_object(
        'requestId', waiting_record.id, 'kind', waiting_record.kind),
      correlation, created_outbox_id
    );
    continued := continued + 1;
  end loop;

  if exists (
      select 1 from app.market_headcount_backfill_requests as first_row
      where first_row.kind = 'bulk')
    and not exists (
      select 1 from app.market_headcount_backfill_requests as active_row
      where active_row.status in ('queued', 'running', 'waiting_for_cap'))
  then
    select pg_catalog.count(*)::integer into counted
    from private.market_headcount_backfill_scope('automatic', queued_time);
    if counted > 0 then
      policy_record := private.current_autonomous_sourcing_policy();
      created_request_id := pg_catalog.gen_random_uuid();
      created_job_id := pg_catalog.gen_random_uuid();
      created_outbox_id := pg_catalog.gen_random_uuid();
      correlation := pg_catalog.gen_random_uuid();
      begin
        insert into app.market_headcount_backfill_requests (
          id, kind, expected_company_count, credit_ceiling, created_at, updated_at
        ) values (
          created_request_id, 'automatic', least(counted, 10000),
          least(least(counted, 10000)::bigint * policy_record.market_backfill_reserve_credits,
            20000)::integer,
          queued_time, queued_time
        );
        automatic_count := least(counted, 10000);
      exception when unique_violation then
        get stacked diagnostics violated_constraint = constraint_name;
        if violated_constraint
          is distinct from 'market_headcount_backfill_requests_one_active_key' then
          raise;
        end if;
      end;
      if automatic_count is not null then
        insert into app.outbox_events (
          id, aggregate_type, aggregate_id, event_type, payload_json,
          payload_schema_version, idempotency_key, correlation_id
        ) values (
          created_outbox_id, 'market_headcount_backfill_request', created_request_id,
          'provena/market-headcount.backfill.requested.v1',
          pg_catalog.jsonb_build_object(
            'schemaVersion', 1,
            'correlationId', correlation,
            'causationId', null,
            'outboxEventId', created_outbox_id,
            'companyId', null,
            'roleId', null,
            'candidacyId', null,
            'recordId', created_job_id),
          1, 'market-headcount.backfill.requested.v1:' || created_job_id::text,
          correlation
        );
        insert into app.job_runs (
          id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
          idempotency_key, input_json, correlation_id, workflow_outbox_event_id
        ) values (
          created_job_id, 'backfill-market-headcount-v1', 'bulk',
          'market_headcount_backfill_request', created_request_id,
          'pending'::app.work_status, 1, created_request_id::text,
          pg_catalog.jsonb_build_object(
            'requestId', created_request_id, 'kind', 'automatic'),
          correlation, created_outbox_id
        );
        insert into app.audit_events (
          action, resource_type, resource_id, actor_kind, correlation_id, after_json,
          occurred_at
        ) values (
          'market_headcount.backfill_requested', 'market_headcount_backfill_request',
          created_request_id, 'system'::app.actor_kind, correlation,
          pg_catalog.jsonb_build_object(
            'requestId', created_request_id,
            'jobRunId', created_job_id,
            'outboxEventId', created_outbox_id,
            'kind', 'automatic',
            'expectedCompanyCount', automatic_count,
            'creditCeiling', least(
              automatic_count::bigint * policy_record.market_backfill_reserve_credits,
              20000)),
          queued_time);
      end if;
    end if;
  end if;

  return query select
    case when continued > 0 or automatic_count is not null
      then 'queued' else 'nothing_to_queue' end::text,
    continued,
    case when automatic_count is not null then created_request_id end,
    automatic_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_headcount_backfill_scope(text, timestamptz) is
  'PRO-653. The market companies a backfill request of a kind covers, in ascending Exa id order: pending, tracked, tracked no later than the instant and never paid for. A bulk request covers all of them. An automatic request covers only those tracked after the first bulk request ever created, so none while there has been no bulk request. Helper, granted to no runtime.';
comment on function private.interrupt_market_headcount_fetches(uuid) is
  'PRO-653. Ends what a lapsed claimant left in flight for a request: every dispatching fetch becomes interrupted at the reserve price with the cost not reported, its reservation is settled at the reserve, and its company becomes uncertain with fetch_interrupted, so it is never sent again. The caller holds the request and the job run. Takes the run rows, then each company and fetch in ascending Exa id order. Helper, granted to no runtime.';
comment on function private.market_headcount_claim_job(uuid, uuid) is
  'PRO-653. The fence every worker door opens with: locks the request and then its job run, and returns the request only while the job run is processing under the claim token with a live lease and the request is running. A null row means stale and nothing was written. Helper, granted to no runtime.';
comment on function private.finish_market_headcount_backfill(uuid, uuid, text, text, text) is
  'PRO-653. Ends a request and its job run after settling what a lapsed claimant left in flight, and writes the system audit row for a request that reached completed, ceiling_reached or failed. The caller holds both. Helper, granted to no runtime.';
comment on function private.prepare_market_headcount_backfill(
  uuid, uuid, integer, integer, uuid, uuid, boolean) is
  'PRO-653. Release operator only. Inspect, or confirm one bulk headcount backfill request. Inspect writes nothing and creates no run row: it counts the pending tracked companies, prices them at the current policy and answers how many fit in one day and how many days that is, with the uncertain companies. Confirm needs the inspected count, a ceiling of 1 to 20000 whole credits and a key, and writes the request, its job run, the outbox event and the audit row in one transaction through an idempotent record. A refusal after the key is recorded is recorded on it as failed. Closed outcomes: inspected, created, replayed, actor_forbidden, invalid_request, count_mismatch, nothing_to_backfill, active_request_exists, idempotency_conflict.';
comment on function private.claim_market_headcount_backfill(uuid, uuid, uuid) is
  'PRO-653. Worker only. Leases the job of a request for one step, settles what the previous claimant left in flight as interrupted, starts a queued request or the continuation of one waiting for the cap, and returns the next ten companies of its scope after the given one, as market company ids. A live lease is busy and a finished job or request is stale. Closed outcomes: claimed, busy, stale, not_found.';
comment on function private.admit_market_backfill_fetch(uuid, uuid, uuid, text) is
  'PRO-653. Worker only. Admits the free identify or the paid company_enrich of one company. A known refusal writes nothing and spends none of the account''s Crustdata pacing. The paid call is admitted only when the request''s ceiling, the backfill''s daily limit and the day''s market cap all have room, in that order, and writes the fetch as dispatching with its reservation in one step. A company with a fetch that was sent is already dispatched, and nothing is reserved for it. The pacing gate is taken after the request and the job run and before the run row and the company. Closed outcomes: admitted, waiting, already_identified, cap_reached, daily_limit_reached, ceiling_reached, already_dispatched, not_eligible, stale, not_found, invalid_request.';
comment on function private.record_market_company_identity(
  uuid, uuid, uuid, text, text, text[], numeric, text) is
  'PRO-653. Worker only. Records the free identify of one company: resolved stores Crustdata''s id, industries and confidence and leaves it pending, unresolved ends it as not_found with a closed reason, an id another market company holds ends it as not_found with crust_company_duplicate, and failed leaves it untouched. Nothing is ever paid for a company that is not found. Closed outcomes: resolved, unresolved, duplicate, left_pending, unchanged, stale, not_found, invalid_request.';
comment on function private.settle_market_headcount_fetch(
  uuid, uuid, uuid, text, text, bigint, jsonb, bigint) is
  'PRO-653. Worker only. Settles one fetch: completed stores the points and charges the reported credits, or the reserve when none were reported; refused releases the reservation, leaves the company pending and records a retry-after as a cooldown on the account''s gate; failed and ambiguous charge the cost and end the company failed or uncertain; not_sent releases the reservation. The points are checked whole before anything is written. Closed outcomes: completed, refused, failed, ambiguous, not_sent, unchanged, stale, not_found, invalid_request.';
comment on function private.release_market_headcount_backfill(uuid, uuid) is
  'PRO-653. Worker only. Hands the job back after a step so the next step claims cleanly. Closed outcomes: released, stale.';
comment on function private.complete_market_headcount_backfill(uuid, uuid, text) is
  'PRO-653. Worker only. Ends the job of a request: no reason completes it, ceiling_reached ends it, cap_reached or daily_limit_reached leave it waiting for the next UTC day, and a provider reason fails it. What a lapsed claimant left in flight is settled first. A request that already ended answers replayed. Closed outcomes: completed, ceiling_reached, waiting_for_cap, failed, replayed, stale, not_found, invalid_request.';
comment on function private.dead_letter_market_headcount_backfill(uuid) is
  'PRO-653. Worker only. The retries-exhausted state: waits out a live lease, settles what a crash left in flight and fails the request with workflow_retries_exhausted. Closed outcomes: dead_lettered, replayed, busy, not_found.';
comment on function private.queue_market_headcount_backfill_runs() is
  'PRO-653. Worker only, called daily. Queues a continuation job and event for a request that has waited for the cap since an earlier UTC day, and, with no request active and a bulk request confirmed at some time, an automatic request for the companies tracked since the first one, with a ceiling of the reserve for each. Before the first bulk request it queues nothing. Closed outcomes: queued, nothing_to_queue.';

revoke all privileges on function
  private.market_headcount_backfill_scope(text, timestamptz),
  private.interrupt_market_headcount_fetches(uuid),
  private.market_headcount_claim_job(uuid, uuid),
  private.finish_market_headcount_backfill(uuid, uuid, text, text, text),
  private.prepare_market_headcount_backfill(
    uuid, uuid, integer, integer, uuid, uuid, boolean),
  private.claim_market_headcount_backfill(uuid, uuid, uuid),
  private.admit_market_backfill_fetch(uuid, uuid, uuid, text),
  private.record_market_company_identity(uuid, uuid, uuid, text, text, text[], numeric, text),
  private.settle_market_headcount_fetch(uuid, uuid, uuid, text, text, bigint, jsonb, bigint),
  private.release_market_headcount_backfill(uuid, uuid),
  private.complete_market_headcount_backfill(uuid, uuid, text),
  private.dead_letter_market_headcount_backfill(uuid),
  private.queue_market_headcount_backfill_runs()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.prepare_market_headcount_backfill(
    uuid, uuid, integer, integer, uuid, uuid, boolean)
to provena_release_operator;

grant execute on function
  private.claim_market_headcount_backfill(uuid, uuid, uuid),
  private.admit_market_backfill_fetch(uuid, uuid, uuid, text),
  private.record_market_company_identity(uuid, uuid, uuid, text, text, text[], numeric, text),
  private.settle_market_headcount_fetch(uuid, uuid, uuid, text, text, bigint, jsonb, bigint),
  private.release_market_headcount_backfill(uuid, uuid),
  private.complete_market_headcount_backfill(uuid, uuid, text),
  private.dead_letter_market_headcount_backfill(uuid),
  private.queue_market_headcount_backfill_runs()
to provena_worker;

do $check$
declare
  table_name text;
  door text;
  helper text;
begin
  foreach table_name in array array[
    'market_headcount_backfill_requests',
    'market_headcount_backfill_fetches',
    'market_company_headcount_points'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = pg_catalog.to_regclass('app.' || table_name)) then
      raise exception 'A headcount backfill table has no row level security: %', table_name;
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
      raise exception 'A headcount backfill table does not have exactly the backup read policy: %',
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
      raise exception 'A headcount backfill table has the wrong table privileges: %',
        table_name;
    end if;
  end loop;

  if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.market_company_headcount_points'::pg_catalog.regclass
        and trigger_row.tgname = 'market_company_headcount_points_immutable'
        and not trigger_row.tgisinternal)
    or pg_catalog.to_regclass('app.market_headcount_backfill_fetches_one_paid_key') is null
    or pg_catalog.to_regclass('app.market_headcount_backfill_requests_one_active_key') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'job_runs_market_headcount_backfill_shape_check'
        and constraint_row.convalidated) then
    raise exception 'The headcount backfill indexes, trigger or job shape check are missing.';
  end if;

  foreach door in array array[
    'private.claim_market_headcount_backfill(uuid,uuid,uuid)',
    'private.admit_market_backfill_fetch(uuid,uuid,uuid,text)',
    'private.record_market_company_identity(uuid,uuid,uuid,text,text,text[],numeric,text)',
    'private.settle_market_headcount_fetch(uuid,uuid,uuid,text,text,bigint,jsonb,bigint)',
    'private.release_market_headcount_backfill(uuid,uuid)',
    'private.complete_market_headcount_backfill(uuid,uuid,text)',
    'private.dead_letter_market_headcount_backfill(uuid)',
    'private.queue_market_headcount_backfill_runs()'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a headcount backfill door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A headcount backfill worker door is callable by another role: %', door;
    end if;
  end loop;

  door := 'private.prepare_market_headcount_backfill(uuid,uuid,integer,integer,uuid,uuid,boolean)';
  if not pg_catalog.has_function_privilege('provena_release_operator', door, 'EXECUTE')
    or exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
    raise exception 'The headcount backfill operator door is not operator only.';
  end if;

  foreach helper in array array[
    'private.market_headcount_backfill_scope(text,timestamptz)',
    'private.interrupt_market_headcount_fetches(uuid)',
    'private.market_headcount_claim_job(uuid,uuid)',
    'private.finish_market_headcount_backfill(uuid,uuid,text,text,text)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A headcount backfill helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_headcount_backfill_scope', 'interrupt_market_headcount_fetches',
        'market_headcount_claim_job', 'finish_market_headcount_backfill',
        'prepare_market_headcount_backfill', 'claim_market_headcount_backfill',
        'admit_market_backfill_fetch', 'record_market_company_identity',
        'settle_market_headcount_fetch', 'release_market_headcount_backfill',
        'complete_market_headcount_backfill', 'dead_letter_market_headcount_backfill',
        'queue_market_headcount_backfill_runs')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 13 then
    raise exception 'A headcount backfill function is not security definer with an empty search path.';
  end if;

  if (select pg_catalog.count(*)
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.market_daily_cap_micro_usd = 50000000
      and policy_row.market_backfill_reserve_credits = 2
      and policy_row.market_credit_price_micro_usd = 300000
      and policy_row.market_backfill_daily_limit_micro_usd = 40000000) <> 1 then
    raise exception 'Policy version 1 does not carry the backfill daily limit.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three new tables, one defaulted policy column that no
-- deployed door lists or returns, four columns on the market table that no deployed door
-- writes, a status check that only gains a value, a job shape check that binds a job type no
-- deployed build creates, and thirteen functions nothing deployed calls. The operator door
-- has no caller until the release workflow is added, and no worker claims the new event
-- until the backfill function is deployed, so no runtime minimum moves and the ledger floor
-- stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122204847', '20261117030958', null);

reset search_path;
reset role;

commit;
