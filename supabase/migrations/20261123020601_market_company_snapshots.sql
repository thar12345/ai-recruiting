begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-654. Once a UTC day the market refresh asks Exa about each tracked market company and
-- keeps the answer: a headcount, the funding total and the latest round when Exa knew the
-- company, or a miss when it did not. A snapshot is one row per company per day, and a miss
-- counts against the company without ever carrying a figure.
--
-- The provider has no idempotency key, so a snapshot row is the fence, as a company lookup's
-- is: it is written, with its reservation under the day's market cap, before the paid call,
-- and a company has at most one snapshot a day that is not not_sent. A row left dispatching by
-- a crash becomes uncertain and is charged the reserve, and the company is not asked again that
-- day. One reservation belongs to one row, keyed by the row's id, because a reserve key that has
-- been settled can never hold a price again.
--
-- The daily door runs the dormancy pass once and then queues one job a tracked company, oldest
-- snapshot first, for as many as the rest of the day's cap pays for at the lookup reserve. A job
-- not begun within its UTC day expires, so spend always lands on the run row of the day it was
-- queued for.
--
-- Every worker door locks the job run first. The doors then take the day's run row and
-- the market company last, the order the market tracking, the dormancy pass and the reserve and
-- settle doors already follow. A snapshot row is locked only by a door that holds its job run, so
-- where it sits in that order cannot make two doors wait for each other. Neither the Exa pacing
-- gate nor the Crustdata one is taken here: the worker admits a lookup through the shared Exa gate
-- in a transaction of its own, before it calls begin. The daily door takes the run row, then the
-- market rows in ascending Exa id order through the dormancy pass, and only inserts rows after
-- that. A matched snapshot with a headcount also appends one point to the headcount points table
-- of the Crustdata backfill, whose provider check and source columns are widened here for it.
-- Nothing in this migration calls a provider.

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'job_runs',
    'outbox_events',
    'market_companies',
    'market_refresh_runs',
    'market_refresh_spend_reservations',
    'market_company_headcount_points'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the market company snapshots rely on is missing: %', table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.ensure_market_refresh_run(date)',
    'private.settle_market_company_tracking(date)',
    'private.market_refresh_reserve_micro_usd(uuid,text)',
    'private.reserve_market_refresh_spend(text,text,uuid)',
    'private.settle_market_refresh_spend(uuid,text,bigint,boolean)',
    'private.reject_immutable_product_row()'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market company snapshots rely on is missing: %',
        function_signature;
    end if;
  end loop;
  if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'market_lookup_reserve_micro_usd'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.job_runs'::pg_catalog.regclass
        and attribute_row.attname = 'refresh_bucket'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'market_company_headcount_points_provider_check'
        and constraint_row.conrelid = 'app.market_company_headcount_points'::pg_catalog.regclass)
  then
    raise exception 'A column or constraint the market company snapshots rely on is missing.';
  end if;
  if pg_catalog.to_regclass('app.market_company_snapshots') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_refresh_runs'::pg_catalog.regclass
        and attribute_row.attname in (
          'snapshot_enqueued_at', 'snapshots_queued', 'snapshots_cap_deferred',
          'snapshot_stop_code')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_company_headcount_points'::pg_catalog.regclass
        and attribute_row.attname = 'snapshot_id'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'interrupt_market_company_refresh', 'end_market_company_refresh_job',
          'market_company_snapshot_result_code',
          'enqueue_market_data_refresh', 'claim_market_company_refresh',
          'begin_market_company_refresh', 'complete_market_company_refresh',
          'fail_market_company_refresh', 'dead_letter_market_company_refresh'))
  then
    raise exception 'The market company snapshot objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The day's run row: what the daily door queued and why the day stopped
-- ---------------------------------------------------------------------------

-- Every column is nullable or defaulted, and the reserve, settle and backfill doors that insert
-- a run row list their own columns, so they keep working as they are.
alter table app.market_refresh_runs
  add column snapshot_enqueued_at timestamptz,
  add column snapshots_queued integer not null default 0,
  add column snapshots_cap_deferred integer not null default 0,
  add column snapshot_stop_code text,
  add constraint market_refresh_runs_snapshots_check check (
    snapshots_queued >= 0 and snapshots_cap_deferred >= 0),
  add constraint market_refresh_runs_snapshot_stop_check check (
    snapshot_stop_code is null or snapshot_stop_code in (
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled'));

comment on column app.market_refresh_runs.snapshot_enqueued_at is
  'PRO-654. When the daily door finished queuing the day''s company lookups. The door runs once a day: a later call answers already_enqueued. Null until it has.';
comment on column app.market_refresh_runs.snapshots_queued is
  'PRO-654. How many company lookup jobs the daily door queued for the day.';
comment on column app.market_refresh_runs.snapshots_cap_deferred is
  'PRO-654. How many tracked companies the day''s cap could not pay for: the ones the daily door left out, and the jobs that ended cap_reached or expired. They come first the next day, because their last snapshot is the oldest.';
comment on column app.market_refresh_runs.snapshot_stop_code is
  'PRO-654. The provider answer that no later lookup can fix (authentication, credits or entitlement), set by the first lookup the provider refused. The rest of the day''s jobs end provider_refused_today without a call. Null while Exa accepts the account.';

-- ---------------------------------------------------------------------------
-- 2. The snapshot table
-- ---------------------------------------------------------------------------

create table app.market_company_snapshots (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  snapshot_on date not null,
  job_run_id uuid not null,
  reservation_id uuid not null,
  provider text not null default 'exa',
  status text not null default 'dispatching',
  matched boolean,
  headcount integer,
  funding_total_usd bigint,
  last_round_token text,
  last_round_on date,
  error_code text,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint market_company_snapshots_pkey primary key (id),
  constraint market_company_snapshots_company_key unique (id, market_company_id),
  constraint market_company_snapshots_reservation_key unique (reservation_id),
  constraint market_company_snapshots_company_fkey
    foreign key (market_company_id)
    references app.market_companies (id) on delete restrict,
  constraint market_company_snapshots_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_company_snapshots_reservation_fkey
    foreign key (reservation_id)
    references app.market_refresh_spend_reservations (id) on delete restrict,
  constraint market_company_snapshots_provider_check check (provider = 'exa'),
  constraint market_company_snapshots_status_check check (
    status in ('dispatching', 'observed', 'not_sent', 'uncertain', 'failed')),
  constraint market_company_snapshots_matched_check check (
    (status = 'observed') = (matched is not null)),
  constraint market_company_snapshots_headcount_check check (
    headcount is null or headcount between 1 and 10000000),
  constraint market_company_snapshots_funding_check check (
    funding_total_usd is null or funding_total_usd >= 0),
  constraint market_company_snapshots_round_token_check check (
    last_round_token is null or last_round_token ~ '^[a-z0-9][a-z0-9_]{0,79}$'),
  constraint market_company_snapshots_facts_check check (
    matched is true
    or (headcount is null and funding_total_usd is null
      and last_round_token is null and last_round_on is null)),
  constraint market_company_snapshots_error_code_check check (
    error_code is null or error_code in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'lookup_interrupted')),
  constraint market_company_snapshots_error_status_check check (
    case status
      when 'dispatching' then error_code is null
      when 'observed' then error_code is null
      when 'uncertain' then error_code is not null
      when 'failed' then error_code is not null and error_code <> 'lookup_interrupted'
      when 'not_sent' then error_code is not null and error_code <> 'lookup_interrupted'
      else true
    end),
  constraint market_company_snapshots_settled_check check (
    (status = 'dispatching') = (settled_at is null))
);

comment on table app.market_company_snapshots is
  'PRO-654. One row per intent to ask Exa about one tracked market company on one UTC day, written as dispatching, with its reservation under the day''s cap, before the paid call and settled after it. The provider has no idempotency key, so the row is the fence: a company has at most one snapshot a day that is not not_sent, and a dispatching row a crash left behind becomes uncertain, is charged the reserve and is never sent again. Spend lives on the reservation. Written only by the market refresh doors. This table neither reads nor is read by company_facts. Holds a headcount, a funding total and a round, no personal data.';
comment on column app.market_company_snapshots.snapshot_on is
  'The UTC day the snapshot is for: the day its job was queued, which the begin door requires to be the day it runs.';
comment on column app.market_company_snapshots.status is
  'dispatching until settled, then observed (Exa answered, with the company or without it), uncertain (the answer is unknown, or a crash left the row dispatching and it was charged the reserve), failed (Exa answered with an error after the call was sent) or not_sent (the call never reached Exa, so the company may be asked again that day).';
comment on column app.market_company_snapshots.matched is
  'For an observed row, whether Exa returned the company with exactly the Exa id the market company carries: a company with a similar name and another id is a miss. Null for every other status.';
comment on column app.market_company_snapshots.headcount is
  'The headcount Exa reported, at least 1. Null when it reported none or zero: a zero would read as a company that shrank to nothing. Null for a miss.';
comment on column app.market_company_snapshots.funding_total_usd is
  'The total funding Exa reported, in whole US dollars. Null when it reported none, and for a miss.';
comment on column app.market_company_snapshots.last_round_token is
  'Exa''s latest funding round as a lower-case token such as series_b, null when it named none, and for a miss.';
comment on column app.market_company_snapshots.error_code is
  'A closed provider error code, or lookup_interrupted for a row a crash left dispatching. Never provider text.';

create unique index market_company_snapshots_company_day_key
  on app.market_company_snapshots (market_company_id, snapshot_on)
  where status <> 'not_sent';
create index market_company_snapshots_job_idx
  on app.market_company_snapshots (job_run_id, status);

-- ---------------------------------------------------------------------------
-- 3. The headcount points table also holds what Exa observed
-- ---------------------------------------------------------------------------

-- A point still names exactly one source. A Crustdata point carries the fetch it came from, and an
-- Exa point the snapshot it came from, so each foreign key is checked for its own provider only:
-- the composite keys do not apply when a column is null. The Crustdata doors write provider crust
-- with a fetch id and no snapshot id, which the new check accepts, so a deployed worker is served
-- as before. The unique key, the day and headcount checks and the immutability trigger stay.
alter table app.market_company_headcount_points
  alter column fetch_id drop not null,
  add column snapshot_id uuid,
  drop constraint market_company_headcount_points_provider_check,
  add constraint market_company_headcount_points_provider_check check (
    provider in ('crust', 'exa')),
  add constraint market_company_headcount_points_snapshot_fkey
    foreign key (snapshot_id, market_company_id)
    references app.market_company_snapshots (id, market_company_id)
    on delete restrict,
  add constraint market_company_headcount_points_source_check check (
    case provider
      when 'crust' then fetch_id is not null and snapshot_id is null
      when 'exa' then snapshot_id is not null and fetch_id is null
      else true
    end);

comment on table app.market_company_headcount_points is
  'PRO-653, PRO-654. One headcount a provider observed for a market company on a day, immutable. A Crustdata point names the backfill fetch it came from and an Exa point the daily snapshot it came from, and a company has at most one point per provider and day. Read by the later market signals. Holds a count and a day, no personal data.';
comment on column app.market_company_headcount_points.provider is
  'Who observed the headcount: crust (from a backfill fetch) or exa (from a daily snapshot). A later provider widens the check.';
comment on column app.market_company_headcount_points.fetch_id is
  'PRO-653. The backfill fetch a crust point came from. Null for an exa point.';
comment on column app.market_company_headcount_points.snapshot_id is
  'PRO-654. The daily snapshot an exa point came from. Null for a crust point.';

-- ---------------------------------------------------------------------------
-- 4. The job run of a company lookup
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same update, so a leased
-- job can never be observed half-claimed. The subject is the market company and the bucket is the
-- UTC day the job is for, so a company has at most one job a day.
alter table app.job_runs
  add constraint job_runs_market_company_refresh_shape_check check (
    job_type <> 'refresh-market-company-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'market_company'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and refresh_bucket is not null
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_market_company_refresh_shape_check;

create unique index job_runs_market_company_refresh_day_key
  on app.job_runs (subject_id, refresh_bucket)
  where job_type = 'refresh-market-company-v1';

comment on column app.job_runs.refresh_bucket is
  'The UTC period a refresh job is for: the first day of the month for a Company Brain refresh, the UTC day for a market company lookup. Null for every other job.';

-- ---------------------------------------------------------------------------
-- 5. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['market_company_snapshots'] loop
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

-- Ends what a lapsed claimant left in flight. A snapshot still dispatching may have been sent and
-- charged, so it is never sent again: it becomes uncertain with lookup_interrupted at the
-- reserve's own price, with the cost not reported. No miss is counted, because nobody knows what
-- Exa answered. The caller holds the job run. The snapshot is locked first and then, inside the
-- settle, the day's run row and the reservation; a snapshot is only ever locked under its job run.
-- Returns how many snapshots it ended, 0 or 1.
create function private.interrupt_market_company_refresh(p_job_run_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  snapshot_record app.market_company_snapshots%rowtype;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select snapshot_row.* into snapshot_record
  from app.market_company_snapshots as snapshot_row
  where snapshot_row.job_run_id = p_job_run_id
    and snapshot_row.status = 'dispatching'
  for update;
  if snapshot_record.id is null then
    return 0;
  end if;

  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = snapshot_record.reservation_id;
  perform 1 from app.market_refresh_runs as run_row
  where run_row.id = reservation_record.run_id
  for update;
  perform private.settle_market_refresh_spend(
    reservation_record.id, 'settled', reservation_record.reserved_micro_usd, false);
  update app.market_company_snapshots as snapshot_row set
    status = 'uncertain',
    error_code = 'lookup_interrupted',
    settled_at = interrupted_time
  where snapshot_row.id = snapshot_record.id;
  return 1;
end
$function$;

-- Ends a job run with one result code: the two answers Exa gave succeed, retries exhausted
-- dead-letters it, and every other code fails it. The claim is cleared in the same update. The
-- caller holds the job run.
create function private.end_market_company_refresh_job(
  p_job_run_id uuid,
  p_result_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  ended_time timestamptz := pg_catalog.transaction_timestamp();
begin
  update app.job_runs as job_row set
    status = (case
      when p_result_code in ('observed', 'not_matched') then 'succeeded'
      when p_result_code = 'retries_exhausted' then 'dead_lettered'
      else 'failed'
    end)::app.work_status,
    error_code = case when p_result_code in ('observed', 'not_matched')
      then null else p_result_code end,
    output_summary_json = pg_catalog.jsonb_build_object('resultCode', p_result_code),
    completed_at = ended_time,
    heartbeat_at = ended_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_run_id;
end
$function$;

-- The result code a snapshot implies for its job: the two answers Exa gave, an unknown answer, an
-- error after the call was sent, or, for a call that never reached Exa, the provider code that
-- stopped it, with every code that names no refusal, rate limit or missing key reading as
-- unavailable. Null for a row still dispatching, which implies nothing yet.
create function private.market_company_snapshot_result_code(
  p_status text,
  p_matched boolean,
  p_error_code text
)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_status = 'observed' and p_matched then 'observed'
    when p_status = 'observed' then 'not_matched'
    when p_status = 'uncertain' then 'uncertain'
    when p_status = 'failed' then 'provider_failed'
    when p_status = 'not_sent' and p_error_code in (
      'provider_rate_limited', 'provider_not_configured',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled') then p_error_code
    when p_status = 'not_sent' then 'provider_unavailable'
  end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors
-- ---------------------------------------------------------------------------

-- The daily door. It locks the day's run row, settles the dormancy pass once, and queues one
-- job and one ids-only event for each tracked company that has no job today, oldest snapshot first
-- (a company with none comes first) and then by Exa id. How many it queues is the least of the
-- batch, the companies left, and what the rest of the cap pays for at the lookup reserve: the
-- room under the cap, less the jobs already queued today that hold no reservation yet. A call that
-- queued less than all of them and could still pay for more answers has_more, and the caller
-- calls again. The call that ends the queue stamps the run row, counts the companies it left out as
-- deferred, and makes every later call answer already_enqueued. A company with a job today is never
-- queued twice, whichever way the calls interleave, because every call holds the run row and the
-- partial unique index on the job run backs it.
create function private.enqueue_market_data_refresh(
  p_batch_size integer,
  p_correlation_id uuid
)
returns table (
  outcome text,
  run_date date,
  queued_count integer,
  cap_deferred_count integer,
  has_more boolean,
  tracking_outcome text,
  revived_count integer,
  dormanted_count integer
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
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  run_record app.market_refresh_runs%rowtype;
  pass record;
  pass_outcome text := 'already_settled';
  revived integer := 0;
  dormanted integer := 0;
  price bigint;
  open_without_reservation bigint;
  affordable bigint;
  candidate_total integer;
  to_queue integer;
  candidate record;
  created_job_id uuid;
  created_outbox_id uuid;
  queued integer := 0;
  deferred integer := 0;
  finished boolean;
begin
  if p_batch_size is null
    or p_batch_size not between 1 and 250
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::date, 0, 0, false, null::text, 0, 0;
    return;
  end if;

  run_record := private.ensure_market_refresh_run(today);
  if run_record.snapshot_enqueued_at is not null then
    return query select 'already_enqueued'::text, today, 0, 0, false, null::text, 0, 0;
    return;
  end if;

  if run_record.tracking_settled_at is null then
    select result.* into pass from private.settle_market_company_tracking(today) as result;
    pass_outcome := pass.outcome;
    revived := pass.revived;
    dormanted := pass.dormanted;
  end if;

  price := private.market_refresh_reserve_micro_usd(
    run_record.policy_version_id, 'exa_company_lookup');
  select pg_catalog.count(*) into open_without_reservation
  from app.job_runs as job_row
  where job_row.job_type = 'refresh-market-company-v1'
    and job_row.refresh_bucket = today
    and job_row.status in ('pending', 'processing')
    and not exists (
      select 1 from app.market_company_snapshots as snapshot_row
      where snapshot_row.job_run_id = job_row.id
        and snapshot_row.status = 'dispatching');
  affordable := greatest(
    greatest(run_record.daily_cap_micro_usd - run_record.cost_micro_usd
      - run_record.reserved_micro_usd, 0::bigint) / price - open_without_reservation,
    0::bigint);

  select pg_catalog.count(*)::integer into candidate_total
  from app.market_companies as company_row
  where company_row.tracking_status = 'tracked'
    and not exists (
      select 1 from app.job_runs as job_row
      where job_row.job_type = 'refresh-market-company-v1'
        and job_row.subject_id = company_row.id
        and job_row.refresh_bucket = today);
  to_queue := least(p_batch_size::bigint, affordable, candidate_total::bigint)::integer;

  for candidate in
    select company_row.id
    from app.market_companies as company_row
    where company_row.tracking_status = 'tracked'
      and not exists (
        select 1 from app.job_runs as job_row
        where job_row.job_type = 'refresh-market-company-v1'
          and job_row.subject_id = company_row.id
          and job_row.refresh_bucket = today)
    order by (
        select pg_catalog.max(snapshot_row.snapshot_on)
        from app.market_company_snapshots as snapshot_row
        where snapshot_row.market_company_id = company_row.id
          and snapshot_row.status <> 'not_sent') nulls first,
      company_row.exa_company_id
    limit to_queue
  loop
    created_job_id := pg_catalog.gen_random_uuid();
    created_outbox_id := pg_catalog.gen_random_uuid();
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      created_outbox_id, 'market_company', candidate.id,
      'provena/market-company.refresh.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', created_outbox_id,
        'companyId', null,
        'roleId', null,
        'candidacyId', null,
        'recordId', created_job_id),
      1, 'market-company.refresh.requested.v1:' || created_job_id::text,
      p_correlation_id
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
      idempotency_key, input_json, correlation_id, workflow_outbox_event_id, refresh_bucket
    ) values (
      created_job_id, 'refresh-market-company-v1', 'bulk', 'market_company', candidate.id,
      'pending'::app.work_status, 1,
      'market-company.refresh:' || candidate.id::text || ':'
        || pg_catalog.to_char(today, 'YYYY-MM-DD'),
      pg_catalog.jsonb_build_object('marketCompanyId', candidate.id),
      p_correlation_id, created_outbox_id, today
    );
    queued := queued + 1;
  end loop;

  if candidate_total - queued = 0 then
    finished := true;
  elsif affordable - queued <= 0 then
    finished := true;
    deferred := candidate_total - queued;
  else
    finished := false;
  end if;

  update app.market_refresh_runs as run_row set
    snapshots_queued = run_row.snapshots_queued + queued,
    snapshot_enqueued_at = case when finished then queued_time end,
    snapshots_cap_deferred = run_row.snapshots_cap_deferred + deferred,
    lock_version = run_row.lock_version + 1,
    updated_at = queued_time
  where run_row.id = run_record.id;

  return query select 'queued'::text, today, queued, deferred, not finished,
    pass_outcome, revived, dormanted;
end
$function$;

-- Claims a company's job for a lease of 660 seconds. A claim whose lease lapsed leaves the job
-- claimable, but a lookup it left dispatching is settled first and is never sent again: the job
-- then ends lookup_interrupted and the answer is interrupted. The company's Exa id and the text
-- sent to Exa are read here and never leave the worker's step: the text is the name and the website,
-- cut at 200 characters, as the recommended proposals of a target list build are.
create function private.claim_market_company_refresh(p_job_run_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  market_company_id uuid,
  exa_company_id text,
  query_text text,
  refresh_bucket date
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  job_run_record app.job_runs%rowtype;
  company_record app.market_companies%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'refresh-market-company-v1'
    and job_run_row.subject_type = 'market_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  if private.interrupt_market_company_refresh(job_run_record.id) > 0 then
    perform private.end_market_company_refresh_job(job_run_record.id, 'lookup_interrupted');
    return query select 'interrupted'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = job_run_record.subject_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date;
    return;
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    company_record.id, company_record.exa_company_id,
    pg_catalog.left(company_record.name || coalesce(' ' || company_record.domain, ''), 200),
    job_run_record.refresh_bucket;
end
$function$;

-- Begin: the one door between the shared Exa gate and the provider. It writes the dispatching row
-- with its reservation, so a company is never sent twice in a day. A company that already has a
-- snapshot that was not left unsent for its day is already dispatched: a job that finds the answer
-- recorded, which a late complete can leave behind, ends with that answer's result code, and one
-- whose lookup is still in flight is left to the claim that interrupts it. A job that is not begun on
-- the day it was queued for expires, so spend lands on the right day. A day the provider refused
-- the account on ends the job with no call. Then the reservation under the day's cap: a cap that is
-- reached ends the job with no row and no reservation and counts it as deferred. Every refusal that
-- ends the job clears its claim.
create function private.begin_market_company_refresh(
  p_job_run_id uuid,
  p_claim_token uuid
)
returns table (outcome text, snapshot_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  job_run_record app.job_runs%rowtype;
  run_record app.market_refresh_runs%rowtype;
  existing_record app.market_company_snapshots%rowtype;
  reservation record;
  created_snapshot_id uuid := pg_catalog.gen_random_uuid();
begin
  if p_job_run_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'refresh-market-company-v1'
    and job_run_row.subject_type = 'market_company'
  for update;
  if job_run_record.id is null
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select snapshot_row.* into existing_record
  from app.market_company_snapshots as snapshot_row
  where snapshot_row.market_company_id = job_run_record.subject_id
    and snapshot_row.snapshot_on = job_run_record.refresh_bucket
    and snapshot_row.status <> 'not_sent';
  if existing_record.id is not null then
    if existing_record.status <> 'dispatching' then
      perform private.end_market_company_refresh_job(
        job_run_record.id,
        private.market_company_snapshot_result_code(
          existing_record.status, existing_record.matched, existing_record.error_code));
    end if;
    return query select 'already_dispatched'::text, null::uuid;
    return;
  end if;

  if job_run_record.refresh_bucket <> today then
    update app.market_refresh_runs as run_row set
      snapshots_cap_deferred = run_row.snapshots_cap_deferred + 1,
      lock_version = run_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where run_row.run_date = job_run_record.refresh_bucket;
    perform private.end_market_company_refresh_job(job_run_record.id, 'expired');
    return query select 'expired'::text, null::uuid;
    return;
  end if;

  select run_row.* into run_record
  from app.market_refresh_runs as run_row
  where run_row.run_date = today
  for update;
  if run_record.id is not null and run_record.snapshot_stop_code is not null then
    perform private.end_market_company_refresh_job(
      job_run_record.id, 'provider_refused_today');
    return query select 'provider_refused_today'::text, null::uuid;
    return;
  end if;

  select result.* into reservation
  from private.reserve_market_refresh_spend(
    'market-company-snapshot:' || created_snapshot_id::text,
    'exa_company_lookup', job_run_record.subject_id) as result;
  if reservation.outcome = 'cap_reached' then
    update app.market_refresh_runs as run_row set
      snapshots_cap_deferred = run_row.snapshots_cap_deferred + 1,
      lock_version = run_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where run_row.run_date = today;
    perform private.end_market_company_refresh_job(job_run_record.id, 'cap_reached');
    return query select 'cap_reached'::text, null::uuid;
    return;
  end if;
  if reservation.outcome <> 'admitted' then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  insert into app.market_company_snapshots (
    id, market_company_id, snapshot_on, job_run_id, reservation_id, status
  ) values (
    created_snapshot_id, job_run_record.subject_id, job_run_record.refresh_bucket,
    job_run_record.id, reservation.reservation_id, 'dispatching'
  );
  return query select 'admitted'::text, created_snapshot_id;
end
$function$;

-- Complete: records what the paid call answered, then ends or releases this attempt. The record is
-- not fenced by the claim, because the provider was paid whatever the answer was; the job is. A
-- snapshot that is no longer dispatching (an interrupting claim settled it) is unchanged and
-- charges nothing again. The reservation is settled first: observed, uncertain and failed at the
-- cost given, which may exceed the reserve, and not_sent for nothing. An observed answer with the
-- company resets the company's misses and sets the figures it carries, and one without it counts
-- one miss, to at most 32767. A figure the answer does not carry keeps its earlier value, because
-- Exa not reporting one is no evidence that it changed. A matched answer with a headcount appends
-- one exa point to the headcount points. An uncertain, failed or unsent row counts no miss. A first
-- refusal of the account stops the rest of the day's lookups. The job ends with the result code the
-- row implies, or goes back to pending for a lookup that never reached Exa and may be retried.
create function private.complete_market_company_refresh(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_snapshot_id uuid,
  p_status text,
  p_matched boolean,
  p_headcount integer,
  p_funding_total_usd bigint,
  p_last_round_token text,
  p_last_round_on date,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_error_code text,
  p_release boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
  snapshot_record app.market_company_snapshots%rowtype;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_job_run_id is null or p_claim_token is null or p_snapshot_id is null
    or p_status is null
    or p_status not in ('observed', 'uncertain', 'failed', 'not_sent')
    or p_cost_micro_usd is null
    or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or p_release is null
    or (p_release and p_status <> 'not_sent')
    or (p_status = 'not_sent' and (p_cost_micro_usd <> 0 or p_cost_reported))
    or (p_status = 'observed' and (p_matched is null or p_error_code is not null))
    or (p_status <> 'observed' and (p_matched is not null or p_error_code is null))
    or (p_matched is distinct from true and (
      p_headcount is not null or p_funding_total_usd is not null
      or p_last_round_token is not null or p_last_round_on is not null))
    or (p_headcount is not null and p_headcount not between 1 and 10000000)
    or (p_funding_total_usd is not null and p_funding_total_usd < 0)
    or (p_last_round_token is not null
      and p_last_round_token !~ '^[a-z0-9][a-z0-9_]{0,79}$')
    or (p_error_code is not null and (
      p_error_code = 'lookup_interrupted'
      or p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed',
        'provider_response_oversized', 'provider_response_over_cardinality')))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'refresh-market-company-v1'
    and job_run_row.subject_type = 'market_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  select snapshot_row.* into snapshot_record
  from app.market_company_snapshots as snapshot_row
  where snapshot_row.id = p_snapshot_id
    and snapshot_row.job_run_id = p_job_run_id
  for update;
  if snapshot_record.id is null then
    return query select 'invalid_request'::text;
    return;
  end if;
  if snapshot_record.status <> 'dispatching' then
    return query select 'unchanged'::text;
    return;
  end if;

  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = snapshot_record.reservation_id;
  perform 1 from app.market_refresh_runs as run_row
  where run_row.id = reservation_record.run_id
  for update;
  perform private.settle_market_refresh_spend(
    reservation_record.id,
    case when p_status = 'not_sent' then 'not_sent' else 'settled' end,
    p_cost_micro_usd, p_cost_reported);
  if p_status = 'not_sent'
    and p_error_code in (
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled')
  then
    update app.market_refresh_runs as run_row set
      snapshot_stop_code = coalesce(run_row.snapshot_stop_code, p_error_code),
      lock_version = run_row.lock_version + 1,
      updated_at = settled_time
    where run_row.id = reservation_record.run_id;
  end if;

  update app.market_company_snapshots as snapshot_row set
    status = p_status,
    matched = p_matched,
    headcount = p_headcount,
    funding_total_usd = p_funding_total_usd,
    last_round_token = p_last_round_token,
    last_round_on = p_last_round_on,
    error_code = p_error_code,
    settled_at = settled_time
  where snapshot_row.id = snapshot_record.id;

  if p_status = 'observed' and p_matched then
    update app.market_companies as company_row set
      consecutive_misses = 0,
      latest_headcount = coalesce(p_headcount, company_row.latest_headcount),
      latest_stage = coalesce(p_last_round_token, company_row.latest_stage),
      latest_snapshot_on = greatest(
        coalesce(company_row.latest_snapshot_on, snapshot_record.snapshot_on),
        snapshot_record.snapshot_on),
      lock_version = company_row.lock_version + 1,
      updated_at = settled_time
    where company_row.id = snapshot_record.market_company_id;
    if p_headcount is not null then
      insert into app.market_company_headcount_points (
        market_company_id, snapshot_id, provider, observed_on, headcount, created_at
      ) values (
        snapshot_record.market_company_id, snapshot_record.id, 'exa',
        snapshot_record.snapshot_on, p_headcount, settled_time
      )
      on conflict (market_company_id, provider, observed_on) do nothing;
    end if;
  elsif p_status = 'observed' then
    update app.market_companies as company_row set
      consecutive_misses = least(company_row.consecutive_misses + 1, 32767),
      lock_version = company_row.lock_version + 1,
      updated_at = settled_time
    where company_row.id = snapshot_record.market_company_id;
  end if;

  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  if p_release then
    update app.job_runs as job_run_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = settled_time
    where job_run_row.id = job_run_record.id;
    return query select 'released'::text;
    return;
  end if;

  perform private.end_market_company_refresh_job(
    job_run_record.id,
    private.market_company_snapshot_result_code(p_status, p_matched, p_error_code));
  return query select 'recorded'::text;
end
$function$;

-- Fail: ends or releases a job that sent no lookup, fenced by the claim. The worker names why: the
-- refresh is not configured, the company's text mentions a protected attribute, the shared gate
-- is unavailable, or it stayed busy through the last round. A release hands the job back for another
-- round and carries no code. A job that has a dispatching snapshot cannot be ended here, because
-- its lookup may have been sent: only complete or the next claim settles it.
create function private.fail_market_company_refresh(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_result_code text,
  p_release boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null or p_claim_token is null or p_release is null
    or (p_release and p_result_code is not null)
    or (not p_release and (p_result_code is null or p_result_code not in (
      'configuration_unavailable', 'query_refused', 'gate_unavailable',
      'provider_rate_limited')))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'refresh-market-company-v1'
    and job_run_row.subject_type = 'market_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  if exists (
    select 1 from app.market_company_snapshots as snapshot_row
    where snapshot_row.job_run_id = job_run_record.id
      and snapshot_row.status = 'dispatching')
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  if p_release then
    update app.job_runs as job_run_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_run_row.id = job_run_record.id;
    return query select 'released'::text;
    return;
  end if;

  perform private.end_market_company_refresh_job(job_run_record.id, p_result_code);
  return query select 'ended'::text;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that finishes wins and an
-- abandoned final claim becomes visible as retries exhausted. A lookup the abandoned claim left
-- dispatching is settled first and is never sent again.
create function private.dead_letter_market_company_refresh(p_job_run_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'refresh-market-company-v1'
    and job_run_row.subject_type = 'market_company'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.interrupt_market_company_refresh(job_run_record.id);
  perform private.end_market_company_refresh_job(job_run_record.id, 'retries_exhausted');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.interrupt_market_company_refresh(uuid) is
  'PRO-654. Settles the snapshot a lapsed claimant left dispatching as uncertain with lookup_interrupted, charging the reservation''s own price with the cost not reported, so the company is not asked again that day. No miss is counted. The caller holds the job run. Returns 0 or 1. Helper, granted to no runtime.';
comment on function private.end_market_company_refresh_job(uuid, text) is
  'PRO-654. Ends a market company job run with a result code and clears its claim: observed and not_matched succeed, retries_exhausted dead-letters it, every other code fails it with the code as its error. The caller holds the job run. Helper, granted to no runtime.';
comment on function private.market_company_snapshot_result_code(text, boolean, text) is
  'PRO-654. The result code a snapshot implies for its job run: observed or not_matched for an answer, uncertain, provider_failed for an error after the call was sent, and for a call that never reached Exa the code that stopped it (rate limited, not configured or a refusal) or provider_unavailable. Null while dispatching. Helper, granted to no runtime.';
comment on function private.enqueue_market_data_refresh(integer, uuid) is
  'PRO-654. Worker only. The daily door: locks the UTC day''s run row, settles the dormancy pass once, and queues one bulk job and one ids-only event for each tracked company with no job today, oldest snapshot first and then by Exa id, up to the least of the batch (1 to 250), the companies left and what the rest of the cap pays for at the lookup reserve. has_more tells the caller to call again; the call that ends the queue stamps the run row and counts the companies it left out as deferred, and later calls answer already_enqueued. Closed outcomes: queued, already_enqueued, invalid_request.';
comment on function private.claim_market_company_refresh(uuid) is
  'PRO-654. Worker only. Claims a market company''s job for a 660 second lease and returns the company''s Exa id and the text sent to Exa (name and website, cut at 200 characters). A lapsed claim that left a lookup dispatching has it settled as interrupted and the job ends lookup_interrupted. Closed outcomes: claimed, busy, stale, not_found, interrupted.';
comment on function private.begin_market_company_refresh(uuid, uuid) is
  'PRO-654. Worker only. The one door between the shared Exa gate and the provider: reserves the lookup under the UTC day''s cap and writes the dispatching snapshot in one transaction, fenced by the claim. A company already dispatched that day, a job that is not begun on its own day, a day the provider refused the account on and a cap that is reached end or refuse the job with no row. Closed outcomes: admitted, already_dispatched, cap_reached, expired, provider_refused_today, stale, invalid_request.';
comment on function private.complete_market_company_refresh(
  uuid, uuid, uuid, text, boolean, integer, bigint, text, date, bigint, boolean, text, boolean) is
  'PRO-654. Worker only. Records what the paid lookup answered, whatever the claim, because the provider was paid either way: settles the reservation, writes the snapshot, updates the market company''s misses and latest figures, appends an exa headcount point for a matched answer with a headcount, and stops the day after a refusal of the account. Then, fenced by the claim, ends the job with the result code the answer implies or releases it for a lookup that never reached Exa. Closed outcomes: recorded, released, unchanged, stale, invalid_request, not_found.';
comment on function private.fail_market_company_refresh(uuid, uuid, text, boolean) is
  'PRO-654. Worker only. Ends (configuration_unavailable, query_refused, gate_unavailable, provider_rate_limited) or releases a job that sent no lookup, fenced by the claim. Refused while the job has a dispatching snapshot. Closed outcomes: ended, released, stale, invalid_request, not_found.';
comment on function private.dead_letter_market_company_refresh(uuid) is
  'PRO-654. Worker only. The retries-exhausted state: waits out a live lease, settles a lookup the last claim left dispatching as interrupted, and dead-letters the job with retries_exhausted. Closed outcomes: dead_lettered, replayed, busy (with the lease end), not_found.';

revoke all privileges on function
  private.interrupt_market_company_refresh(uuid),
  private.end_market_company_refresh_job(uuid, text),
  private.market_company_snapshot_result_code(text, boolean, text),
  private.enqueue_market_data_refresh(integer, uuid),
  private.claim_market_company_refresh(uuid),
  private.begin_market_company_refresh(uuid, uuid),
  private.complete_market_company_refresh(
    uuid, uuid, uuid, text, boolean, integer, bigint, text, date, bigint, boolean, text,
    boolean),
  private.fail_market_company_refresh(uuid, uuid, text, boolean),
  private.dead_letter_market_company_refresh(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.enqueue_market_data_refresh(integer, uuid),
  private.claim_market_company_refresh(uuid),
  private.begin_market_company_refresh(uuid, uuid),
  private.complete_market_company_refresh(
    uuid, uuid, uuid, text, boolean, integer, bigint, text, date, bigint, boolean, text,
    boolean),
  private.fail_market_company_refresh(uuid, uuid, text, boolean),
  private.dead_letter_market_company_refresh(uuid)
to provena_worker;

do $check$
declare
  door text;
  helper text;
begin
  if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
    where class_row.oid = pg_catalog.to_regclass('app.market_company_snapshots')) then
    raise exception 'The market company snapshots have no row level security.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_policies as policy_row
    where policy_row.schemaname = 'app' and policy_row.tablename = 'market_company_snapshots'
      and policy_row.policyname = 'backup_select'
      and policy_row.roles = array['provena_backup']::name[]
  ) or exists (
    select 1 from pg_catalog.pg_policies as policy_row
    where policy_row.schemaname = 'app' and policy_row.tablename = 'market_company_snapshots'
      and policy_row.policyname <> 'backup_select'
  ) then
    raise exception 'The market company snapshots do not have exactly the backup read policy.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_table_privilege(runtime_role.role_name,
      'app.market_company_snapshots', 'select,insert,update,delete')
  ) or not pg_catalog.has_table_privilege('provena_backup',
    'app.market_company_snapshots', 'select') then
    raise exception 'The market company snapshots have the wrong table privileges.';
  end if;

  if pg_catalog.to_regclass('app.market_company_snapshots_company_day_key') is null
    or pg_catalog.to_regclass('app.job_runs_market_company_refresh_day_key') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'job_runs_market_company_refresh_shape_check'
        and constraint_row.convalidated)
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'market_company_headcount_points_source_check'
        and constraint_row.convalidated)
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.market_company_headcount_points'::pg_catalog.regclass
        and trigger_row.tgname = 'market_company_headcount_points_immutable'
        and not trigger_row.tgisinternal)
  then
    raise exception 'The market company snapshot indexes, checks or trigger are missing.';
  end if;

  foreach door in array array[
    'private.enqueue_market_data_refresh(integer,uuid)',
    'private.claim_market_company_refresh(uuid)',
    'private.begin_market_company_refresh(uuid,uuid)',
    'private.complete_market_company_refresh(uuid,uuid,uuid,text,boolean,integer,bigint,text,date,bigint,boolean,text,boolean)',
    'private.fail_market_company_refresh(uuid,uuid,text,boolean)',
    'private.dead_letter_market_company_refresh(uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a market company refresh door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A market company refresh door is callable by a role other than the worker: %',
        door;
    end if;
  end loop;

  foreach helper in array array[
    'private.interrupt_market_company_refresh(uuid)',
    'private.end_market_company_refresh_job(uuid,text)',
    'private.market_company_snapshot_result_code(text,boolean,text)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A market company refresh helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'interrupt_market_company_refresh', 'end_market_company_refresh_job',
        'market_company_snapshot_result_code',
        'enqueue_market_data_refresh', 'claim_market_company_refresh',
        'begin_market_company_refresh', 'complete_market_company_refresh',
        'fail_market_company_refresh', 'dead_letter_market_company_refresh')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 9 then
    raise exception 'A market company refresh function is not security definer with an empty search path.';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and pg_catalog.strpos(proc_row.prosrc, 'market_company_snapshots') > 0
      and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
  ) then
    raise exception 'A private function names both the market snapshots and company_facts.';
  end if;
end
$check$;

-- Purely additive for a deployed build: one new table, four nullable or defaulted columns on the
-- run row that every deployed door that inserts a run row leaves out of its column list, one
-- nullable column and a widened provider check on the points table that the Crustdata doors still
-- satisfy (a crust point with its fetch and no snapshot), a job shape check and a unique index
-- that bind only a job type no deployed build creates, and nine functions nothing deployed calls.
-- The daily door and the worker doors have no caller until the refresh function is deployed, and
-- no worker claims the new event before then, so no deployed build is refused and the ledger floor
-- stays. The worker that calls the doors raises its own minimum when it ships.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123020601', '20261117030958', null);

reset search_path;
reset role;

commit;
