begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-753. Refreshing the market tracker on demand, with a record of every run and what it changed.
-- Nothing deployed calls the new doors yet.
--
-- The tracker refreshed once a day on a schedule and kept one spend row a day (app.market_refresh_runs),
-- with no notion of a run. A run is now a row of app.market_refresh_requests, scheduled or manual. A
-- Member asks for a manual run after seeing what it would cost and what is left of the day's cap; the
-- request is refused, with nothing written or spent, while any run is active (already_running), after
-- 03:37 UTC until the day's scheduled run has been opened (scheduled_run_pending), when the
-- day's manual allowance is used (rate_limited), when there is nothing to refresh
-- (nothing_to_refresh) and when what is left of the cap is below the estimate (cap_too_low). An
-- admitted run reuses the tracker's own jobs and spend reservations under its $50 cap and never has a
-- budget of its own: it queues the company snapshots the day has not taken, pulls the day's news forward
-- when it has not run, and the function that runs it then runs the daily scoring pass.
--
-- One run is active at a time. The request and open doors take one advisory lock, and a partial unique
-- index backs it. A run past its deadline is closed as failed by the next request, open or settle, so a
-- dead function never blocks refreshes for longer than its deadline: a manual run is given 120 minutes
-- (and never past 00:15 UTC the next day), and the scheduled run 00:30 UTC the next day.
--
-- Attribution. Work (snapshots, news tasks and their spend) is counted by link for a manual run, through
-- app.market_refresh_request_jobs, and as the day's unlinked work for the scheduled run. What a run
-- changed (signals gained and lost, openness moves, companies added and gone dormant) is read from the
-- run's window, started_at <= created_at < ended_at. Windows never overlap, because only one run is
-- active at a time. Funding and headcount come from a run's snapshots paired with each company's
-- latest earlier observed snapshot. A company's score before and after is kept by an additive patch of
-- the apply door, in app.market_company_openness_changes.
--
-- Lock order. Request and open doors: the advisory lock, then expiry (the job run, then the request,
-- for each overdue active row), then inserts. Claim, settle and dead-letter: the job run, then the
-- request, and never the advisory lock, so expiry and settle cannot form a cycle. The two queue doors:
-- the job run, then the request, then the day's market run row (private.ensure_market_refresh_run),
-- which is the lock the daily doors take first, so a manual and a daily queue serialize and no company
-- is queued twice. No new door takes a market company row. The apply door's insert happens while it
-- already holds the company row.
--
-- Doors:
--   web (active Member): private.estimate_market_refresh, private.request_market_refresh,
--     private.load_market_refresh_runs, private.load_market_refresh_changes
--   worker: private.open_scheduled_market_refresh, private.load_active_market_refresh,
--     private.claim_market_refresh_request, private.queue_market_refresh_snapshots,
--     private.queue_market_refresh_news, private.read_market_refresh_request_progress,
--     private.settle_market_refresh_request, private.dead_letter_market_refresh_request
--   replaced bodies: private.talent_intelligence_policy_limits (widened), and
--     private.apply_market_company_signals (one additive insert; signature and outcomes unchanged)

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_refresh_runs') is null
    or pg_catalog.to_regclass('app.market_refresh_spend_reservations') is null
    or pg_catalog.to_regclass('app.market_company_snapshots') is null
    or pg_catalog.to_regclass('app.market_news_tasks') is null
    or pg_catalog.to_regclass('app.market_news_company_candidates') is null
    or pg_catalog.to_regclass('app.market_signals') is null
    or pg_catalog.to_regclass('app.market_signal_changes') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.ai_prompt_versions') is null
    or pg_catalog.to_regprocedure('private.ensure_market_refresh_run(date)') is null
    or pg_catalog.to_regprocedure('private.market_refresh_reserve_micro_usd(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.enqueue_market_news_research(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_market_targets(uuid)') is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)') is null
    or pg_catalog.to_regprocedure('private.talent_intelligence_policy_limits()') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname = 'tracked_by_member_id'
        and not attribute_row.attisdropped)
  then
    raise exception 'The market refresh run prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.market_refresh_requests') is not null
    or pg_catalog.to_regclass('app.market_refresh_request_jobs') is not null
    or pg_catalog.to_regclass('app.market_company_openness_changes') is not null
    or pg_catalog.to_regprocedure('private.request_market_refresh(uuid,uuid,uuid,uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'manual_refresh_daily_limit', 'manual_refresh_max_companies',
          'refresh_headcount_move_min_percent', 'refresh_headcount_move_min_people',
          'refresh_openness_move_min_points')
        and not attribute_row.attisdropped)
  then
    raise exception 'A market refresh run object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version
-- 1 and every later version read these values without an update.
alter table app.talent_intelligence_policy_versions
  add column manual_refresh_daily_limit smallint not null default 3,
  add column manual_refresh_max_companies smallint not null default 500,
  add column refresh_headcount_move_min_percent smallint not null default 10,
  add column refresh_headcount_move_min_people integer not null default 5,
  add column refresh_openness_move_min_points smallint not null default 10,
  add constraint talent_intelligence_policy_versions_manual_limit_check check (
    manual_refresh_daily_limit between 0 and 100),
  add constraint talent_intelligence_policy_versions_manual_companies_check check (
    manual_refresh_max_companies between 1 and 7500),
  add constraint talent_intelligence_policy_versions_headcount_percent_check check (
    refresh_headcount_move_min_percent between 1 and 1000),
  add constraint talent_intelligence_policy_versions_headcount_people_check check (
    refresh_headcount_move_min_people between 1 and 100000),
  add constraint talent_intelligence_policy_versions_openness_points_check check (
    refresh_openness_move_min_points between 1 and 10000);

comment on column app.talent_intelligence_policy_versions.manual_refresh_daily_limit is
  'PRO-753. How many manual market refresh runs may be requested in one UTC day, whatever became of them; 0 stops manual refresh. Read when a request is made.';
comment on column app.talent_intelligence_policy_versions.manual_refresh_max_companies is
  'PRO-753. The most companies one manual market refresh run snapshots. The estimate and the run both stop at it. Read when a request is made.';
comment on column app.talent_intelligence_policy_versions.refresh_headcount_move_min_percent is
  'PRO-753. The smallest headcount change, in percent of the earlier headcount, that a run''s changes list as a headcount move. It must also reach the people threshold. Read when a run''s changes are loaded.';
comment on column app.talent_intelligence_policy_versions.refresh_headcount_move_min_people is
  'PRO-753. The smallest headcount change, in people, that a run''s changes list as a headcount move. It must also reach the percent threshold. Read when a run''s changes are loaded.';
comment on column app.talent_intelligence_policy_versions.refresh_openness_move_min_points is
  'PRO-753. The smallest change in a company''s openness score, in points, that a run''s changes list as an openness move; a first score counts when it reaches it. Read when a run''s changes are loaded.';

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
    (9, 'refresh_openness_move_min_points', 'integer', 1, 100)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds.';

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.market_refresh_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  trigger text not null,
  run_date date not null,
  requested_by_member_id uuid,
  idempotency_key text not null,
  status text not null default 'queued',
  result_code text,
  job_run_id uuid not null,
  correlation_id uuid not null,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  started_at timestamptz,
  ended_at timestamptz,
  deadline_at timestamptz not null,
  estimated_company_count integer,
  estimated_news_task_count integer,
  estimated_micro_usd bigint,
  remaining_at_request_micro_usd bigint,
  snapshots_queued integer not null default 0,
  snapshots_cap_deferred integer not null default 0,
  snapshots_queued_at timestamptz,
  news_outcome text,
  news_queued_at timestamptz,
  companies_checked integer,
  news_tasks_run integer,
  signals_gained integer,
  signals_lost integer,
  companies_added integer,
  spend_micro_usd bigint,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_refresh_requests_pkey primary key (id),
  constraint market_refresh_requests_key_key unique (idempotency_key),
  constraint market_refresh_requests_job_key unique (job_run_id),
  constraint market_refresh_requests_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint market_refresh_requests_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_refresh_requests_trigger_check check (trigger in ('scheduled', 'manual')),
  constraint market_refresh_requests_requester_check check (
    (trigger = 'manual') = (requested_by_member_id is not null)),
  constraint market_refresh_requests_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint market_refresh_requests_status_check check (
    status in ('queued', 'running', 'completed', 'stopped_at_cap', 'failed')),
  constraint market_refresh_requests_scheduled_check check (
    trigger = 'manual' or status <> 'queued'),
  constraint market_refresh_requests_estimate_check check (
    (trigger = 'manual') = (estimated_company_count is not null)
    and (trigger = 'manual') = (estimated_news_task_count is not null)
    and (trigger = 'manual') = (estimated_micro_usd is not null)
    and (trigger = 'manual') = (remaining_at_request_micro_usd is not null)
    and (estimated_company_count is null or estimated_company_count >= 0)
    and (estimated_news_task_count is null or estimated_news_task_count >= 0)
    and (estimated_micro_usd is null or estimated_micro_usd between 0 and 1000000000)
    and (remaining_at_request_micro_usd is null
      or remaining_at_request_micro_usd between 0 and 1000000000)),
  constraint market_refresh_requests_state_check check (
    (status = 'queued' and started_at is null and ended_at is null)
    or (status = 'running' and started_at is not null and ended_at is null)
    or (status in ('completed', 'stopped_at_cap', 'failed')
      and started_at is not null and ended_at is not null and started_at <= ended_at)),
  constraint market_refresh_requests_result_check check (
    (status = 'failed') = (result_code is not null)
    and (result_code is null or result_code in (
      'configuration_unavailable', 'deadline_passed', 'retries_exhausted'))),
  constraint market_refresh_requests_counts_check check (
    (status in ('completed', 'stopped_at_cap', 'failed')) = (companies_checked is not null)
    and (companies_checked is null) = (news_tasks_run is null)
    and (companies_checked is null) = (signals_gained is null)
    and (companies_checked is null) = (signals_lost is null)
    and (companies_checked is null) = (companies_added is null)
    and (companies_checked is null) = (spend_micro_usd is null)
    and (companies_checked is null or (
      companies_checked >= 0 and news_tasks_run >= 0 and signals_gained >= 0
      and signals_lost >= 0 and companies_added >= 0
      and spend_micro_usd between 0 and 1000000000))),
  constraint market_refresh_requests_queue_check check (
    snapshots_queued >= 0 and snapshots_cap_deferred >= 0),
  constraint market_refresh_requests_news_check check (
    (news_outcome is null) = (news_queued_at is null)
    and (news_outcome is null or news_outcome in (
      'queued', 'already_enqueued', 'prompt_unavailable', 'nothing_to_research',
      'configuration_unavailable'))),
  constraint market_refresh_requests_deadline_check check (deadline_at > requested_at),
  constraint market_refresh_requests_lock_version_check check (lock_version >= 0)
);

comment on table app.market_refresh_requests is
  'PRO-753. One row per market refresh run, scheduled or manual: when it was requested, started and ended, its trigger, the Member who asked, its counts and spend, and how it ended. At most one row is queued or running at a time. A run past deadline_at is closed as failed with deadline_passed by the next request, open or settle. Work is attributed by link for a manual run (app.market_refresh_request_jobs) and as the day''s unlinked work for the scheduled run; changes are attributed by the run''s window. Written only by the market refresh doors. No personal data beyond the requesting Member''s id.';
comment on column app.market_refresh_requests.trigger is
  'scheduled for the 03:37 UTC run, manual for a Member''s request.';
comment on column app.market_refresh_requests.run_date is
  'The UTC day of the request or, for the scheduled run, of the open. A manual run''s rate limit counts the manual rows of this day.';
comment on column app.market_refresh_requests.requested_by_member_id is
  'The Member who asked. Set exactly for a manual run.';
comment on column app.market_refresh_requests.idempotency_key is
  'scheduled:YYYY-MM-DD for the scheduled run, member:<Member id>:<key> for a manual one. Unique for all time, so a repeated request replays.';
comment on column app.market_refresh_requests.status is
  'queued until its function claims it, running until it settles, then completed, stopped_at_cap (the cap left companies or news unrefreshed) or failed.';
comment on column app.market_refresh_requests.result_code is
  'Why a failed run failed: configuration_unavailable (the refresh gate is off), deadline_passed or retries_exhausted. Null for every other status.';
comment on column app.market_refresh_requests.job_run_id is
  'The job run of the function that runs this row. The row and the job run are written together.';
comment on column app.market_refresh_requests.started_at is
  'When the function claimed a manual run, or when the scheduled run opened. A run that ended before it was claimed carries its end here.';
comment on column app.market_refresh_requests.deadline_at is
  'A manual run''s is the least of 120 minutes after the request and 00:15 UTC the next day, the scheduled run''s is 00:30 UTC the next day.';
comment on column app.market_refresh_requests.estimated_company_count is
  'The number of companies the estimate admitted for a manual run. The snapshot queue stops there. Null for the scheduled run.';
comment on column app.market_refresh_requests.estimated_news_task_count is
  'The most news tasks the estimate allowed for. Null for the scheduled run.';
comment on column app.market_refresh_requests.estimated_micro_usd is
  'The upper bound of what the run could spend, in millionths of a US dollar, as the request door priced it. Null for the scheduled run.';
comment on column app.market_refresh_requests.remaining_at_request_micro_usd is
  'What was left of the day''s cap when the request was admitted. Null for the scheduled run.';
comment on column app.market_refresh_requests.snapshots_queued is
  'How many company snapshot jobs the run has queued.';
comment on column app.market_refresh_requests.snapshots_cap_deferred is
  'How many admitted companies the day''s cap could not pay for when the snapshot queue finished.';
comment on column app.market_refresh_requests.snapshots_queued_at is
  'When the snapshot queue finished. Null until it has.';
comment on column app.market_refresh_requests.news_outcome is
  'What the day''s news door answered the run: queued, already_enqueued, prompt_unavailable, nothing_to_research, or configuration_unavailable when the news part could not run. Null until the run asked.';
comment on column app.market_refresh_requests.news_queued_at is
  'When the run asked for the day''s news, whatever the answer. Null until it has. Null exactly when news_outcome is null.';
comment on column app.market_refresh_requests.companies_checked is
  'The snapshots of the run''s work that were observed, uncertain or failed. Null until the run ends.';
comment on column app.market_refresh_requests.news_tasks_run is
  'The news tasks of the run''s work that made a research call. Null until the run ends.';
comment on column app.market_refresh_requests.signals_gained is
  'The signals that became live inside the run''s window. Null until the run ends.';
comment on column app.market_refresh_requests.signals_lost is
  'The signals that stopped being live inside the run''s window. Null until the run ends.';
comment on column app.market_refresh_requests.companies_added is
  'The market companies created inside the run''s window. Null until the run ends.';
comment on column app.market_refresh_requests.spend_micro_usd is
  'What the run''s snapshots, news tasks and their candidates cost the tracker''s cap, in millionths of a US dollar: the settled cost, or the held reserve while unsettled. Null until the run ends.';

create unique index market_refresh_requests_one_active_key
  on app.market_refresh_requests ((true))
  where status in ('queued', 'running');
create unique index market_refresh_requests_scheduled_day_key
  on app.market_refresh_requests (run_date)
  where trigger = 'scheduled';
create index market_refresh_requests_day_idx
  on app.market_refresh_requests (run_date, trigger);
create index market_refresh_requests_requested_idx
  on app.market_refresh_requests (requested_at desc, id desc);

create table app.market_refresh_request_jobs (
  request_id uuid not null,
  job_run_id uuid not null,
  kind text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_refresh_request_jobs_pkey primary key (job_run_id),
  constraint market_refresh_request_jobs_request_fkey
    foreign key (request_id) references app.market_refresh_requests (id) on delete cascade,
  constraint market_refresh_request_jobs_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_refresh_request_jobs_kind_check check (kind in ('snapshot', 'news'))
);

comment on table app.market_refresh_request_jobs is
  'PRO-753. The snapshot jobs and news task jobs a manual run queued, one row each. A scheduled run''s work is the day''s work that has no row here. Written only by the manual queue doors. No personal data.';
comment on column app.market_refresh_request_jobs.kind is
  'snapshot for a refresh-market-company job, news for the job of a news research task.';

create index market_refresh_request_jobs_request_idx
  on app.market_refresh_request_jobs (request_id, kind);

create table app.market_company_openness_changes (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  previous_score integer,
  new_score integer not null,
  changed_on date not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_company_openness_changes_pkey primary key (id),
  constraint market_company_openness_changes_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete cascade,
  constraint market_company_openness_changes_score_check check (
    new_score >= 0 and (previous_score is null or previous_score >= 0)),
  constraint market_company_openness_changes_moved_check check (
    previous_score is distinct from new_score)
);

comment on table app.market_company_openness_changes is
  'PRO-753. A company''s openness score before and after, one row for each time the apply door changed it, including its first score. Append-only by use: written only by private.apply_market_company_signals under the company''s market row. It carries no immutable trigger so that a fixture which deletes market companies cascades; no runtime holds a privilege on it. No personal data.';
comment on column app.market_company_openness_changes.previous_score is
  'The score the company held before, null for its first score.';
comment on column app.market_company_openness_changes.changed_on is
  'The UTC day of the evaluation that changed the score.';

create index market_company_openness_changes_created_idx
  on app.market_company_openness_changes (created_at);
create index market_company_openness_changes_company_idx
  on app.market_company_openness_changes (market_company_id, created_at);

-- The shape of a run's job run: the claim token is set exactly while it is processing, so a leased job
-- is never observed half-claimed.
alter table app.job_runs
  add constraint job_runs_market_refresh_request_shape_check check (
    job_type <> 'run-market-refresh-request-v1' or (
      workload_lane = 'interactive'
      and subject_type = 'market_refresh_request'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and refresh_bucket is null
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_market_refresh_request_shape_check;

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'market_company_openness_changes', 'market_refresh_request_jobs', 'market_refresh_requests'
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

-- What a request for a manual run is answered, in the order the rules are checked: the first match is
-- the answer. The domain's decideMarketRefreshRequest is the same rule, and market-refresh.vectors.json
-- holds the cases both run. A null input answers null, which no caller treats as admissible.
create function private.market_refresh_request_decision(
  p_active_run boolean,
  p_scheduled_run_pending boolean,
  p_manual_runs_today integer,
  p_manual_daily_limit integer,
  p_company_count integer,
  p_news_task_count integer,
  p_estimated_micro_usd bigint,
  p_remaining_micro_usd bigint
)
returns text
language sql
immutable
strict
security definer
set search_path = ''
as $function$
  select case
    when p_active_run then 'already_running'
    when p_scheduled_run_pending then 'scheduled_run_pending'
    when p_manual_runs_today >= p_manual_daily_limit then 'rate_limited'
    when p_company_count = 0 and p_news_task_count = 0 then 'nothing_to_refresh'
    when p_remaining_micro_usd < p_estimated_micro_usd then 'cap_too_low'
    else 'admissible'
  end;
$function$;

-- The most a run can spend: one lookup reserve per company, and per news task its own reserve plus the
-- lookups it may confirm. The domain's estimateMarketRefreshCostMicroUsd is the same arithmetic.
create function private.market_refresh_estimate_micro_usd(
  p_company_count integer,
  p_news_task_count integer,
  p_lookup_reserve_micro_usd bigint,
  p_news_reserve_micro_usd bigint,
  p_confirmations_per_task integer
)
returns bigint
language sql
immutable
strict
security definer
set search_path = ''
as $function$
  select p_company_count::bigint * p_lookup_reserve_micro_usd
    + p_news_task_count::bigint
      * (p_news_reserve_micro_usd + p_confirmations_per_task::bigint * p_lookup_reserve_micro_usd);
$function$;

-- The companies a manual run would snapshot on a UTC day, in the order the daily door queues them:
-- tracked, with no refresh job for the day, and either pointed at by a switched-on Role or tracked by
-- a Member. The oldest observed snapshot comes first, then the Exa id. A null limit lists them all.
create function private.market_refresh_scope_companies(p_today date, p_limit integer)
returns table (market_company_id uuid, scope_position integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select ranked.company_id, ranked.scope_position
  from (
    select company_row.id as company_id,
      (pg_catalog.row_number() over (
        order by (
            select pg_catalog.max(snapshot_row.snapshot_on)
            from app.market_company_snapshots as snapshot_row
            where snapshot_row.market_company_id = company_row.id
              and snapshot_row.status <> 'not_sent') nulls first,
          company_row.exa_company_id))::integer as scope_position
    from app.market_companies as company_row
    where company_row.tracking_status = 'tracked'
      and not exists (
        select 1 from app.job_runs as job_row
        where job_row.job_type = 'refresh-market-company-v1'
          and job_row.subject_id = company_row.id
          and job_row.refresh_bucket = p_today)
      and (company_row.tracked_by_member_id is not null
        or company_row.exa_company_id in (
          select target.exa_company_id
          from private.autonomous_sourcing_market_targets(null) as target))
  ) as ranked
  where ranked.scope_position <= coalesce(p_limit, 2147483647)
  order by ranked.scope_position;
$function$;

-- The most news tasks the day's news door could still queue: none once the door has run for the day or
-- while no research prompt is active, otherwise the industry tasks (the policy's limit, or the distinct
-- industries of the pointed tracked companies when fewer, filtered as the door filters them) plus the
-- company tasks (the policy's top companies, or the tracked companies when fewer). The policy is the
-- day row's version, or the current one while the day has no row.
create function private.market_refresh_news_task_bound(p_today date)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  industry_total integer;
  tracked_total integer;
begin
  select run_row.* into run_record
  from app.market_refresh_runs as run_row
  where run_row.run_date = p_today;
  if run_record.news_enqueued_at is not null then
    return 0;
  end if;
  if not exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'market_news_research'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null)
  then
    return 0;
  end if;

  if run_record.id is not null then
    select policy_row.* into strict policy_record
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = run_record.policy_version_id;
  else
    policy_record := private.current_autonomous_sourcing_policy();
  end if;

  select pg_catalog.count(distinct pg_catalog.lower(pg_catalog.btrim(label.value)))::integer
  into industry_total
  from app.market_companies as company_row
  cross join lateral pg_catalog.unnest(company_row.industries) as label(value)
  where company_row.tracking_status = 'tracked'
    and company_row.exa_company_id in (
      select target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target)
    and pg_catalog.char_length(pg_catalog.btrim(label.value)) between 1 and 200
    and pg_catalog.char_length(pg_catalog.lower(pg_catalog.btrim(label.value))) between 1 and 200
    and label.value !~ '[[:cntrl:]]';
  select pg_catalog.count(*)::integer into tracked_total
  from app.market_companies as company_row
  where company_row.tracking_status = 'tracked';

  return least(policy_record.market_news_industry_limit::integer, industry_total)
    + least(policy_record.market_top_companies::integer, tracked_total);
end
$function$;

-- Whether the scheduled run of the UTC day that holds p_at is due and has not been opened: p_at is at or
-- after 03:37 UTC, the minute the cron opens the day's run, and no scheduled row exists for the day. A
-- manual run requested in that gap would start under the cron, which waits for a manual run, so the
-- request is refused until the cron has opened its own. The domain's
-- marketRefreshScheduledOpenUtcMinutes is the same minute.
create function private.market_refresh_scheduled_run_pending(p_at timestamptz)
returns boolean
language sql
stable
strict
security definer
set search_path = ''
as $function$
  select pg_catalog.timezone('UTC', p_at)
      >= pg_catalog.date_trunc('day', pg_catalog.timezone('UTC', p_at))
        + pg_catalog.make_interval(mins => 217)
    and not exists (
      select 1 from app.market_refresh_requests as request_row
      where request_row.trigger = 'scheduled'
        and request_row.run_date = pg_catalog.date(pg_catalog.timezone('UTC', p_at)));
$function$;

-- What a request for a manual run would be answered now: the day's scope and news bound, the cost
-- upper bound at the day's policy prices, what is left of the day's cap (the day row's cap less its
-- settled cost and held reservations, or the current policy's cap while the day has no row), the manual
-- runs requested today and the limit, the active run that is not past its deadline, whether the day's
-- scheduled run is due (03:37 UTC) and not yet opened, and the decision. Reads without a lock, so the
-- request door calls it under its advisory lock.
create function private.market_refresh_estimate()
returns table (
  today date,
  company_count integer,
  news_task_count integer,
  estimated_micro_usd bigint,
  cap_micro_usd bigint,
  spent_micro_usd bigint,
  held_micro_usd bigint,
  remaining_micro_usd bigint,
  manual_runs_today integer,
  manual_daily_limit integer,
  active_request_id uuid,
  active_trigger text,
  active_deadline_at timestamptz,
  scheduled_run_pending boolean,
  decision text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  day_value date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  run_record app.market_refresh_runs%rowtype;
  market_policy app.autonomous_sourcing_policy_versions%rowtype;
  talent_policy app.talent_intelligence_policy_versions%rowtype;
  active_record app.market_refresh_requests%rowtype;
  pending_value boolean;
  cap_value bigint;
  spent_value bigint := 0;
  held_value bigint := 0;
  scope_total integer;
  news_total integer;
  manual_total integer;
  estimate_value bigint;
  remaining_value bigint;
begin
  select run_row.* into run_record
  from app.market_refresh_runs as run_row
  where run_row.run_date = day_value;
  if run_record.id is not null then
    select policy_row.* into strict market_policy
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = run_record.policy_version_id;
    cap_value := run_record.daily_cap_micro_usd;
    spent_value := run_record.cost_micro_usd;
    held_value := run_record.reserved_micro_usd;
  else
    market_policy := private.current_autonomous_sourcing_policy();
    cap_value := market_policy.market_daily_cap_micro_usd;
  end if;
  talent_policy := private.current_talent_intelligence_policy();

  select pg_catalog.count(*)::integer into scope_total
  from private.market_refresh_scope_companies(day_value, null);
  scope_total := least(scope_total, talent_policy.manual_refresh_max_companies::integer);
  news_total := private.market_refresh_news_task_bound(day_value);
  select pg_catalog.count(*)::integer into manual_total
  from app.market_refresh_requests as request_row
  where request_row.trigger = 'manual' and request_row.run_date = day_value;
  select request_row.* into active_record
  from app.market_refresh_requests as request_row
  where request_row.status in ('queued', 'running')
    and request_row.deadline_at > pg_catalog.transaction_timestamp()
  order by request_row.requested_at, request_row.id
  limit 1;
  pending_value := private.market_refresh_scheduled_run_pending(pg_catalog.transaction_timestamp());

  estimate_value := private.market_refresh_estimate_micro_usd(
    scope_total, news_total, market_policy.market_lookup_reserve_micro_usd,
    market_policy.market_news_reserve_micro_usd,
    market_policy.market_news_confirmations_per_task::integer);
  remaining_value := greatest(cap_value - spent_value - held_value, 0::bigint);

  return query select
    day_value, scope_total, news_total, estimate_value, cap_value, spent_value, held_value,
    remaining_value, manual_total, talent_policy.manual_refresh_daily_limit::integer,
    active_record.id, active_record.trigger, active_record.deadline_at, pending_value,
    private.market_refresh_request_decision(
      active_record.id is not null, pending_value, manual_total,
      talent_policy.manual_refresh_daily_limit::integer, scope_total, news_total,
      estimate_value, remaining_value);
end
$function$;

-- A run's counts, read from the rows it attributes to itself. A manual run's work is its linked jobs
-- and tasks; the scheduled run's is the run date's work that no manual run linked. Snapshots count
-- when observed, uncertain or failed, a news task when it made a research call, and the spend is the
-- settled cost of the reservations of those snapshots, tasks and their candidates, or the held reserve
-- while one is unsettled. Signals and added companies are the rows created inside the window, from
-- started_at up to but not including ended_at (no upper end while the run is active), and none before
-- the run has started. cap_stopped is true when the cap left admitted work undone: for a manual run when
-- its queue deferred companies, a linked job ended cap_reached or a linked task did; for the scheduled
-- run when the day's deferred count is above zero, or an unlinked snapshot job or news task of the day
-- ended cap_reached. A manual run's linked jobs never count toward the scheduled run.
create function private.market_refresh_request_counts(p_request app.market_refresh_requests)
returns table (
  companies_checked integer,
  news_tasks_run integer,
  signals_gained integer,
  signals_lost integer,
  companies_added integer,
  spend_micro_usd bigint,
  cap_stopped boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  window_end timestamptz := coalesce(p_request.ended_at, 'infinity'::timestamptz);
  checked_total integer;
  task_total integer;
  gained_total integer := 0;
  lost_total integer := 0;
  added_total integer := 0;
  spend_total bigint;
  stopped boolean;
  deferred_total integer;
begin
  if p_request.trigger = 'manual' then
    select pg_catalog.count(*)::integer into checked_total
    from app.market_refresh_request_jobs as link_row
    join app.market_company_snapshots as snapshot_row on snapshot_row.job_run_id = link_row.job_run_id
    where link_row.request_id = p_request.id and link_row.kind = 'snapshot'
      and snapshot_row.status in ('observed', 'uncertain', 'failed');
    select pg_catalog.count(*)::integer into task_total
    from app.market_refresh_request_jobs as link_row
    join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
    where link_row.request_id = p_request.id and link_row.kind = 'news'
      and task_row.ai_run_id is not null;
    select coalesce(pg_catalog.sum(
      coalesce(reservation_row.cost_micro_usd, reservation_row.reserved_micro_usd)), 0)::bigint
    into spend_total
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.id in (
      select snapshot_row.reservation_id
      from app.market_refresh_request_jobs as link_row
      join app.market_company_snapshots as snapshot_row
        on snapshot_row.job_run_id = link_row.job_run_id
      where link_row.request_id = p_request.id and link_row.kind = 'snapshot'
      union all
      select task_row.reservation_id
      from app.market_refresh_request_jobs as link_row
      join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
      where link_row.request_id = p_request.id and link_row.kind = 'news'
        and task_row.reservation_id is not null
      union all
      select candidate_row.reservation_id
      from app.market_refresh_request_jobs as link_row
      join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
      join app.market_news_company_candidates as candidate_row on candidate_row.task_id = task_row.id
      where link_row.request_id = p_request.id and link_row.kind = 'news'
        and candidate_row.reservation_id is not null);
    stopped := p_request.snapshots_cap_deferred > 0
      or exists (
        select 1 from app.market_refresh_request_jobs as link_row
        join app.job_runs as job_row on job_row.id = link_row.job_run_id
        where link_row.request_id = p_request.id and link_row.kind = 'snapshot'
          and job_row.error_code = 'cap_reached')
      or exists (
        select 1 from app.market_refresh_request_jobs as link_row
        join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
        where link_row.request_id = p_request.id and link_row.kind = 'news'
          and task_row.status = 'cap_reached');
  else
    select pg_catalog.count(*)::integer into checked_total
    from app.market_company_snapshots as snapshot_row
    where snapshot_row.snapshot_on = p_request.run_date
      and snapshot_row.status in ('observed', 'uncertain', 'failed')
      and not exists (
        select 1 from app.market_refresh_request_jobs as link_row
        where link_row.job_run_id = snapshot_row.job_run_id);
    select pg_catalog.count(*)::integer into task_total
    from app.market_news_tasks as task_row
    where task_row.research_on = p_request.run_date
      and task_row.ai_run_id is not null
      and not exists (
        select 1 from app.market_refresh_request_jobs as link_row
        where link_row.job_run_id = task_row.job_run_id);
    select coalesce(pg_catalog.sum(
      coalesce(reservation_row.cost_micro_usd, reservation_row.reserved_micro_usd)), 0)::bigint
    into spend_total
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.id in (
      select snapshot_row.reservation_id
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.snapshot_on = p_request.run_date
        and not exists (
          select 1 from app.market_refresh_request_jobs as link_row
          where link_row.job_run_id = snapshot_row.job_run_id)
      union all
      select task_row.reservation_id
      from app.market_news_tasks as task_row
      where task_row.research_on = p_request.run_date
        and task_row.reservation_id is not null
        and not exists (
          select 1 from app.market_refresh_request_jobs as link_row
          where link_row.job_run_id = task_row.job_run_id)
      union all
      select candidate_row.reservation_id
      from app.market_news_tasks as task_row
      join app.market_news_company_candidates as candidate_row on candidate_row.task_id = task_row.id
      where task_row.research_on = p_request.run_date
        and candidate_row.reservation_id is not null
        and not exists (
          select 1 from app.market_refresh_request_jobs as link_row
          where link_row.job_run_id = task_row.job_run_id));
    select coalesce(pg_catalog.max(run_row.snapshots_cap_deferred), 0) into deferred_total
    from app.market_refresh_runs as run_row
    where run_row.run_date = p_request.run_date;
    stopped := deferred_total > 0
      or exists (
        select 1 from app.job_runs as job_row
        where job_row.job_type = 'refresh-market-company-v1'
          and job_row.refresh_bucket = p_request.run_date
          and job_row.error_code = 'cap_reached'
          and not exists (
            select 1 from app.market_refresh_request_jobs as link_row
            where link_row.job_run_id = job_row.id))
      or exists (
        select 1 from app.market_news_tasks as task_row
        where task_row.research_on = p_request.run_date
          and task_row.status = 'cap_reached'
          and not exists (
            select 1 from app.market_refresh_request_jobs as link_row
            where link_row.job_run_id = task_row.job_run_id));
  end if;

  if p_request.started_at is not null then
    select
      coalesce(pg_catalog.count(*) filter (where change_row.change = 'gained'), 0)::integer,
      coalesce(pg_catalog.count(*) filter (where change_row.change = 'lost'), 0)::integer
    into gained_total, lost_total
    from app.market_signal_changes as change_row
    where change_row.created_at >= p_request.started_at and change_row.created_at < window_end;
    select pg_catalog.count(*)::integer into added_total
    from app.market_companies as company_row
    where company_row.created_at >= p_request.started_at and company_row.created_at < window_end;
  end if;

  return query select checked_total, task_total, gained_total, lost_total, added_total,
    spend_total, stopped;
end
$function$;

-- Ends a run: computes its counts over the window that closes now (or, for a missed deadline, at the
-- deadline), writes its status, result code, end and counts, and ends its job run, clearing the claim.
-- A run that ended before it was claimed carries its end as its start. completed and stopped_at_cap
-- succeed the job run, retries_exhausted dead-letters it, every other failure fails it with the code.
-- The caller holds the job run and then the request. Returns the status.
create function private.end_market_refresh_request(p_request_id uuid, p_failure_code text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.market_refresh_requests%rowtype;
  ended_time timestamptz;
  counts record;
  ended_status text;
begin
  select request_row.* into strict request_record
  from app.market_refresh_requests as request_row
  where request_row.id = p_request_id;
  ended_time := greatest(
    coalesce(request_record.started_at, '-infinity'::timestamptz),
    case when p_failure_code = 'deadline_passed'
      then least(pg_catalog.transaction_timestamp(), request_record.deadline_at)
      else pg_catalog.transaction_timestamp() end);
  request_record.started_at := coalesce(request_record.started_at, ended_time);
  request_record.ended_at := ended_time;
  select result.* into counts from private.market_refresh_request_counts(request_record) as result;
  ended_status := case
    when p_failure_code is not null then 'failed'
    when counts.cap_stopped then 'stopped_at_cap'
    else 'completed' end;

  update app.market_refresh_requests as request_row set
    status = ended_status,
    result_code = p_failure_code,
    started_at = request_record.started_at,
    ended_at = ended_time,
    companies_checked = counts.companies_checked,
    news_tasks_run = counts.news_tasks_run,
    signals_gained = counts.signals_gained,
    signals_lost = counts.signals_lost,
    companies_added = counts.companies_added,
    spend_micro_usd = counts.spend_micro_usd,
    updated_at = pg_catalog.transaction_timestamp(),
    lock_version = request_row.lock_version + 1
  where request_row.id = p_request_id;
  update app.job_runs as job_row set
    status = (case
      when p_failure_code is null then 'succeeded'
      when p_failure_code = 'retries_exhausted' then 'dead_lettered'
      else 'failed'
    end)::app.work_status,
    error_code = p_failure_code,
    output_summary_json = pg_catalog.jsonb_build_object('status', ended_status),
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    claim_token = null,
    lease_expires_at = null
  where job_row.id = request_record.job_run_id;
  return ended_status;
end
$function$;

-- Closes every queued or running run past its deadline as failed with deadline_passed. The caller holds
-- the advisory lock. For each one it locks the job run and then the request and checks again, because
-- a settle may have ended it first. Returns how many it closed.
create function private.expire_market_refresh_requests()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  overdue record;
  request_record app.market_refresh_requests%rowtype;
  closed_total integer := 0;
begin
  for overdue in
    select request_row.id, request_row.job_run_id
    from app.market_refresh_requests as request_row
    where request_row.status in ('queued', 'running')
      and request_row.deadline_at <= pg_catalog.transaction_timestamp()
    order by request_row.requested_at, request_row.id
  loop
    perform 1 from app.job_runs as job_row where job_row.id = overdue.job_run_id for update;
    select request_row.* into request_record
    from app.market_refresh_requests as request_row
    where request_row.id = overdue.id
    for update;
    if request_record.status in ('queued', 'running')
      and request_record.deadline_at <= pg_catalog.transaction_timestamp()
    then
      perform private.end_market_refresh_request(request_record.id, 'deadline_passed');
      closed_total := closed_total + 1;
    end if;
  end loop;
  return closed_total;
end
$function$;

-- Queues the job of a run: the job run and its ids-only outbox event, written together, before the
-- request row, which names the job. Returns the job run id. The event payload carries the job id as
-- recordId and no company text.
create function private.queue_market_refresh_request_job(
  p_request_id uuid,
  p_correlation_id uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id, 'market_refresh_request', p_request_id,
    'provena/market-refresh.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', null,
      'roleId', null,
      'candidacyId', null,
      'recordId', created_job_id),
    1, 'market-refresh.requested.v1:' || created_job_id::text,
    p_correlation_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
    idempotency_key, input_json, correlation_id, workflow_outbox_event_id
  ) values (
    created_job_id, 'run-market-refresh-request-v1', 'interactive', 'market_refresh_request',
    p_request_id, 'pending'::app.work_status, 1,
    'market-refresh.run:' || p_request_id::text,
    pg_catalog.jsonb_build_object('marketRefreshRequestId', p_request_id),
    p_correlation_id, created_outbox_id
  );
  return created_job_id;
end
$function$;

-- What the web doors may show of a run: ids, codes, days, the estimate of a manual run and the counts,
-- stored once the run has ended and read live while it is active. Never the correlation id or the job.
create function private.market_refresh_request_json(p_request app.market_refresh_requests)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  counts record;
  counts_json jsonb;
begin
  if p_request.status in ('queued', 'running') then
    select result.* into counts from private.market_refresh_request_counts(p_request) as result;
    counts_json := pg_catalog.jsonb_build_object(
      'companiesChecked', counts.companies_checked,
      'newsTasksRun', counts.news_tasks_run,
      'signalsGained', counts.signals_gained,
      'signalsLost', counts.signals_lost,
      'companiesAdded', counts.companies_added,
      'spendMicroUsd', counts.spend_micro_usd);
  else
    counts_json := pg_catalog.jsonb_build_object(
      'companiesChecked', p_request.companies_checked,
      'newsTasksRun', p_request.news_tasks_run,
      'signalsGained', p_request.signals_gained,
      'signalsLost', p_request.signals_lost,
      'companiesAdded', p_request.companies_added,
      'spendMicroUsd', p_request.spend_micro_usd);
  end if;
  return pg_catalog.jsonb_build_object(
    'requestId', p_request.id,
    'trigger', p_request.trigger,
    'status', p_request.status,
    'resultCode', p_request.result_code,
    'requestedByMemberId', p_request.requested_by_member_id,
    'requestedAt', p_request.requested_at,
    'startedAt', p_request.started_at,
    'endedAt', p_request.ended_at,
    'deadlineAt', p_request.deadline_at,
    'estimate', case when p_request.trigger = 'manual' then pg_catalog.jsonb_build_object(
      'companyCount', p_request.estimated_company_count,
      'newsTaskCount', p_request.estimated_news_task_count,
      'estimatedMicroUsd', p_request.estimated_micro_usd,
      'remainingMicroUsd', p_request.remaining_at_request_micro_usd) end,
    'newsOutcome', p_request.news_outcome,
    'counts', counts_json);
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. Web doors
-- ---------------------------------------------------------------------------

-- What a request for a manual run would cost and be answered now, for the Member to read before
-- confirming. Reads without a lock, and cannot close an overdue run, so one that is past its deadline
-- still shows as active until the next request closes it.
-- Closed outcomes: loaded, actor_forbidden.
create function private.estimate_market_refresh(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, estimate_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  estimate record;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select result.* into estimate from private.market_refresh_estimate() as result;
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'today', estimate.today,
    'companyCount', estimate.company_count,
    'newsTaskCount', estimate.news_task_count,
    'estimatedMicroUsd', estimate.estimated_micro_usd,
    'capMicroUsd', estimate.cap_micro_usd,
    'spentMicroUsd', estimate.spent_micro_usd,
    'heldMicroUsd', estimate.held_micro_usd,
    'remainingMicroUsd', estimate.remaining_micro_usd,
    'manualRunsToday', estimate.manual_runs_today,
    'manualDailyLimit', estimate.manual_daily_limit,
    'scheduledRunPending', estimate.scheduled_run_pending,
    'activeRun', case when estimate.active_request_id is not null then
      pg_catalog.jsonb_build_object(
        'requestId', estimate.active_request_id,
        'trigger', estimate.active_trigger,
        'deadlineAt', estimate.active_deadline_at) end,
    'decision', estimate.decision);
end
$function$;

-- A Member asks for a manual run. The order is the Member door template's: the active pair (the Member
-- row for share), the input, the advisory lock that serializes every request and open, a stored request
-- with the same key (a replay), the lazy expiry of overdue runs, then the estimate under the lock. Any
-- decision but admissible answers it and writes nothing. Otherwise one request row, its job run and
-- its ids-only event are written in this transaction, with one audit row that holds ids, the trigger
-- and the estimate, and no company text. The estimate is recomputed here and never compared with the
-- one the Member saw. A replay answers queued with the stored request and no estimate.
-- Closed outcomes: queued, already_running, scheduled_run_pending, rate_limited, nothing_to_refresh, cap_too_low,
-- invalid_request, actor_forbidden.
create function private.request_market_refresh(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  request_id uuid,
  estimate_json jsonb,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  request_time timestamptz := pg_catalog.transaction_timestamp();
  stored_key text;
  existing_record app.market_refresh_requests%rowtype;
  estimate record;
  estimate_document jsonb;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid;
begin
  perform 1 from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::jsonb, false;
    return;
  end if;

  if p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::jsonb, false;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('market-refresh-request', 0));
  stored_key := 'member:' || p_actor_member_id::text || ':' || p_idempotency_key::text;

  select request_row.* into existing_record
  from app.market_refresh_requests as request_row
  where request_row.idempotency_key = stored_key;
  if existing_record.id is not null then
    return query select 'queued'::text, existing_record.id, null::jsonb, true;
    return;
  end if;

  perform private.expire_market_refresh_requests();

  select result.* into estimate from private.market_refresh_estimate() as result;
  estimate_document := pg_catalog.jsonb_build_object(
    'today', estimate.today,
    'companyCount', estimate.company_count,
    'newsTaskCount', estimate.news_task_count,
    'estimatedMicroUsd', estimate.estimated_micro_usd,
    'capMicroUsd', estimate.cap_micro_usd,
    'spentMicroUsd', estimate.spent_micro_usd,
    'heldMicroUsd', estimate.held_micro_usd,
    'remainingMicroUsd', estimate.remaining_micro_usd,
    'manualRunsToday', estimate.manual_runs_today,
    'manualDailyLimit', estimate.manual_daily_limit,
    'scheduledRunPending', estimate.scheduled_run_pending,
    'activeRun', case when estimate.active_request_id is not null then
      pg_catalog.jsonb_build_object(
        'requestId', estimate.active_request_id,
        'trigger', estimate.active_trigger,
        'deadlineAt', estimate.active_deadline_at) end,
    'decision', estimate.decision);
  if estimate.decision is distinct from 'admissible' then
    return query select estimate.decision, null::uuid, estimate_document, false;
    return;
  end if;

  new_job_id := private.queue_market_refresh_request_job(new_request_id, p_correlation_id);
  insert into app.market_refresh_requests (
    id, trigger, run_date, requested_by_member_id, idempotency_key, status, job_run_id,
    correlation_id, requested_at, deadline_at, estimated_company_count,
    estimated_news_task_count, estimated_micro_usd, remaining_at_request_micro_usd,
    created_at, updated_at
  ) values (
    new_request_id, 'manual', estimate.today, p_actor_member_id, stored_key, 'queued',
    new_job_id, p_correlation_id, request_time,
    least(
      request_time + pg_catalog.make_interval(mins => 120),
      pg_catalog.timezone('UTC', pg_catalog.date_trunc('day', pg_catalog.timezone('UTC', request_time))
        + pg_catalog.make_interval(days => 1)) + pg_catalog.make_interval(mins => 15)),
    estimate.company_count, estimate.news_task_count, estimate.estimated_micro_usd,
    estimate.remaining_micro_usd, request_time, request_time
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'market_signals.refresh_requested', 'market_refresh_request', new_request_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'trigger', 'manual',
      'estimatedMicroUsd', estimate.estimated_micro_usd,
      'companyCount', estimate.company_count,
      'newsTaskCount', estimate.news_task_count),
    request_time
  );
  return query select 'queued'::text, new_request_id, estimate_document, false;
end
$function$;

-- A page of runs, newest first, each as the request JSON (counts live for an active run). The cursor is
-- the last run of the previous page and the page holds the runs strictly before it. Reads without a
-- lock.
-- Closed outcomes: loaded, invalid_request, actor_forbidden.
create function private.load_market_refresh_runs(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_before_request_id uuid,
  p_limit integer
)
returns table (outcome text, runs_json jsonb, has_more boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cursor_record app.market_refresh_requests%rowtype;
  run_row app.market_refresh_requests%rowtype;
  items jsonb := '[]'::jsonb;
  seen integer := 0;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, false;
    return;
  end if;
  if p_limit is null or p_limit not between 1 and 50 then
    return query select 'invalid_request'::text, null::jsonb, false;
    return;
  end if;
  if p_before_request_id is not null then
    select request_row.* into cursor_record
    from app.market_refresh_requests as request_row
    where request_row.id = p_before_request_id;
    if cursor_record.id is null then
      return query select 'invalid_request'::text, null::jsonb, false;
      return;
    end if;
  end if;

  for run_row in
    select request_row.*
    from app.market_refresh_requests as request_row
    where p_before_request_id is null
      or (request_row.requested_at, request_row.id)
        < (cursor_record.requested_at, cursor_record.id)
    order by request_row.requested_at desc, request_row.id desc
    limit p_limit + 1
  loop
    seen := seen + 1;
    if seen <= p_limit then
      items := items || pg_catalog.jsonb_build_array(private.market_refresh_request_json(run_row));
    end if;
  end loop;
  return query select 'loaded'::text, items, seen > p_limit;
end
$function$;

-- What a run changed. The run (its JSON), its window, the three thresholds of the current policy, and
-- seven lists, each at most 500 long with its total and whether it was cut: signals gained and lost,
-- companies added, companies gone dormant, the funding pairs and headcount pairs (a run's observed,
-- matched snapshots, each with the company's latest earlier observed, matched one, where a figure
-- differs) and the openness moves, largest first. The thresholds are applied by the caller. A run that
-- has not started has empty lists and no window. Reads without a lock.
-- Closed outcomes: loaded, not_found, actor_forbidden.
create function private.load_market_refresh_changes(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_request_id uuid
)
returns table (outcome text, changes_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  request_record app.market_refresh_requests%rowtype;
  talent_policy app.talent_intelligence_policy_versions%rowtype;
  window_start timestamptz;
  window_end timestamptz;
  list_limit constant integer := 500;
  signal_list jsonb := '[]'::jsonb;
  signal_total integer := 0;
  added_list jsonb := '[]'::jsonb;
  added_total integer := 0;
  dormant_list jsonb := '[]'::jsonb;
  dormant_total integer := 0;
  funding_list jsonb := '[]'::jsonb;
  funding_total integer := 0;
  headcount_list jsonb := '[]'::jsonb;
  headcount_total integer := 0;
  openness_list jsonb := '[]'::jsonb;
  openness_total integer := 0;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = p_request_id;
  if request_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  talent_policy := private.current_talent_intelligence_policy();
  window_start := request_record.started_at;
  window_end := request_record.ended_at;

  if window_start is not null then
    select pg_catalog.count(*)::integer into signal_total
    from app.market_signal_changes as change_row
    where change_row.created_at >= window_start
      and (window_end is null or change_row.created_at < window_end);
    select coalesce(pg_catalog.jsonb_agg(page.item order by page.created_at, page.id), '[]'::jsonb)
    into signal_list
    from (
      select pg_catalog.jsonb_build_object(
          'marketCompanyId', change_row.market_company_id,
          'companyName', company_row.name,
          'signalKind', signal_row.kind,
          'change', change_row.change,
          'reason', change_row.reason,
          'occurredAt', change_row.created_at) as item,
        change_row.created_at, change_row.id
      from app.market_signal_changes as change_row
      join app.market_signals as signal_row on signal_row.id = change_row.market_signal_id
      join app.market_companies as company_row on company_row.id = change_row.market_company_id
      where change_row.created_at >= window_start
        and (window_end is null or change_row.created_at < window_end)
      order by change_row.created_at, change_row.id
      limit list_limit
    ) as page;

    select pg_catalog.count(*)::integer into added_total
    from app.market_companies as company_row
    where company_row.created_at >= window_start
      and (window_end is null or company_row.created_at < window_end);
    select coalesce(pg_catalog.jsonb_agg(page.item order by page.created_at, page.id), '[]'::jsonb)
    into added_list
    from (
      select pg_catalog.jsonb_build_object(
          'marketCompanyId', company_row.id,
          'companyName', company_row.name,
          'entryReason', company_row.entry_reason,
          'occurredAt', company_row.created_at) as item,
        company_row.created_at, company_row.id
      from app.market_companies as company_row
      where company_row.created_at >= window_start
        and (window_end is null or company_row.created_at < window_end)
      order by company_row.created_at, company_row.id
      limit list_limit
    ) as page;

    select pg_catalog.count(*)::integer into dormant_total
    from app.market_companies as company_row
    where company_row.tracking_status = 'dormant'
      and company_row.tracking_changed_at >= window_start
      and (window_end is null or company_row.tracking_changed_at < window_end);
    select coalesce(pg_catalog.jsonb_agg(page.item order by page.changed_at, page.id), '[]'::jsonb)
    into dormant_list
    from (
      select pg_catalog.jsonb_build_object(
          'marketCompanyId', company_row.id,
          'companyName', company_row.name,
          'occurredAt', company_row.tracking_changed_at) as item,
        company_row.tracking_changed_at as changed_at, company_row.id
      from app.market_companies as company_row
      where company_row.tracking_status = 'dormant'
        and company_row.tracking_changed_at >= window_start
        and (window_end is null or company_row.tracking_changed_at < window_end)
      order by company_row.tracking_changed_at, company_row.id
      limit list_limit
    ) as page;

    select pg_catalog.count(*)::integer into openness_total
    from app.market_company_openness_changes as openness_row
    where openness_row.created_at >= window_start
      and (window_end is null or openness_row.created_at < window_end);
    select coalesce(pg_catalog.jsonb_agg(page.item order by page.size desc, page.created_at, page.id),
      '[]'::jsonb)
    into openness_list
    from (
      select pg_catalog.jsonb_build_object(
          'marketCompanyId', openness_row.market_company_id,
          'companyName', company_row.name,
          'before', openness_row.previous_score,
          'after', openness_row.new_score,
          'occurredAt', openness_row.created_at) as item,
        pg_catalog.abs(openness_row.new_score - coalesce(openness_row.previous_score, 0)) as size,
        openness_row.created_at, openness_row.id
      from app.market_company_openness_changes as openness_row
      join app.market_companies as company_row on company_row.id = openness_row.market_company_id
      where openness_row.created_at >= window_start
        and (window_end is null or openness_row.created_at < window_end)
      order by pg_catalog.abs(
          openness_row.new_score - coalesce(openness_row.previous_score, 0)) desc,
        openness_row.created_at, openness_row.id
      limit list_limit
    ) as page;

    with run_snapshots as (
      select snapshot_row.*
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.status = 'observed'
        and snapshot_row.matched is true
        and case request_record.trigger
          when 'manual' then snapshot_row.job_run_id in (
            select link_row.job_run_id
            from app.market_refresh_request_jobs as link_row
            where link_row.request_id = request_record.id and link_row.kind = 'snapshot')
          else snapshot_row.snapshot_on = request_record.run_date
            and not exists (
              select 1 from app.market_refresh_request_jobs as link_row
              where link_row.job_run_id = snapshot_row.job_run_id)
        end
    ),
    pairs as (
      select later.market_company_id as company_id,
        later.settled_at as occurred_at,
        later.headcount as after_headcount,
        earlier.headcount as before_headcount,
        later.funding_total_usd as after_funding,
        earlier.funding_total_usd as before_funding,
        later.last_round_token as after_token,
        earlier.last_round_token as before_token,
        later.last_round_on as after_round_on,
        earlier.last_round_on as before_round_on,
        pg_catalog.jsonb_build_object(
          'marketCompanyId', later.market_company_id,
          'companyName', company_row.name,
          'occurredAt', later.settled_at,
          'before', pg_catalog.jsonb_build_object(
            'snapshotOn', earlier.snapshot_on,
            'headcount', earlier.headcount,
            'fundingTotalUsd', earlier.funding_total_usd,
            'lastRoundToken', earlier.last_round_token,
            'lastRoundOn', earlier.last_round_on),
          'after', pg_catalog.jsonb_build_object(
            'snapshotOn', later.snapshot_on,
            'headcount', later.headcount,
            'fundingTotalUsd', later.funding_total_usd,
            'lastRoundToken', later.last_round_token,
            'lastRoundOn', later.last_round_on)) as pair_json
      from run_snapshots as later
      join app.market_companies as company_row on company_row.id = later.market_company_id
      cross join lateral (
        select prior_row.*
        from app.market_company_snapshots as prior_row
        where prior_row.market_company_id = later.market_company_id
          and prior_row.snapshot_on < later.snapshot_on
          and prior_row.status = 'observed'
          and prior_row.matched is true
        order by prior_row.snapshot_on desc
        limit 1
      ) as earlier
    ),
    funding as (
      select pair.* from pairs as pair
      where pair.after_round_on is distinct from pair.before_round_on
        or pair.after_token is distinct from pair.before_token
        or pair.after_funding is distinct from pair.before_funding
    ),
    headcount as (
      select pair.* from pairs as pair
      where pair.before_headcount is not null and pair.after_headcount is not null
        and pair.before_headcount <> pair.after_headcount
    )
    select
      (select pg_catalog.count(*)::integer from funding),
      coalesce((
        select pg_catalog.jsonb_agg(page.pair_json order by page.occurred_at, page.company_id)
        from (
          select funding_row.pair_json, funding_row.occurred_at, funding_row.company_id
          from funding as funding_row
          order by funding_row.occurred_at, funding_row.company_id
          limit list_limit) as page), '[]'::jsonb),
      (select pg_catalog.count(*)::integer from headcount),
      coalesce((
        select pg_catalog.jsonb_agg(page.pair_json order by page.size desc, page.company_id)
        from (
          select headcount_row.pair_json, headcount_row.company_id,
            pg_catalog.abs(headcount_row.after_headcount - headcount_row.before_headcount)::numeric
              / headcount_row.before_headcount as size
          from headcount as headcount_row
          order by pg_catalog.abs(
              headcount_row.after_headcount - headcount_row.before_headcount)::numeric
            / headcount_row.before_headcount desc, headcount_row.company_id
          limit list_limit) as page), '[]'::jsonb)
    into funding_total, funding_list, headcount_total, headcount_list;
  end if;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'run', private.market_refresh_request_json(request_record),
    'window', pg_catalog.jsonb_build_object(
      'from', request_record.started_at, 'to', request_record.ended_at),
    'thresholds', pg_catalog.jsonb_build_object(
      'headcountMinPercent', talent_policy.refresh_headcount_move_min_percent,
      'headcountMinPeople', talent_policy.refresh_headcount_move_min_people,
      'opennessMinPoints', talent_policy.refresh_openness_move_min_points),
    'signals', signal_list,
    'companiesAdded', added_list,
    'companiesDormant', dormant_list,
    'fundingPairs', funding_list,
    'headcountPairs', headcount_list,
    'openness', openness_list,
    'totals', pg_catalog.jsonb_build_object(
      'signals', signal_total,
      'companiesAdded', added_total,
      'companiesDormant', dormant_total,
      'fundingPairs', funding_total,
      'headcountPairs', headcount_total,
      'openness', openness_total),
    'truncated', pg_catalog.jsonb_build_object(
      'signals', signal_total > list_limit,
      'companiesAdded', added_total > list_limit,
      'companiesDormant', dormant_total > list_limit,
      'fundingPairs', funding_total > list_limit,
      'headcountPairs', headcount_total > list_limit,
      'openness', openness_total > list_limit));
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Worker doors
-- ---------------------------------------------------------------------------

-- The 03:37 cron opens the day's scheduled run before it queues anything. It takes the advisory lock
-- the request door takes, closes overdue runs, and then answers: the day already has a scheduled row,
-- whatever became of it (already_open); a manual run is active, so the cron waits until its deadline
-- (manual_running); otherwise the row is inserted running with its job run and ids-only event, the
-- deadline at 00:30 UTC the next day, and the answer is opened.
-- Closed outcomes: opened, already_open, manual_running, invalid_request.
create function private.open_scheduled_market_refresh(p_correlation_id uuid)
returns table (outcome text, request_id uuid, wait_until timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  open_time timestamptz := pg_catalog.transaction_timestamp();
  open_day date := pg_catalog.date(pg_catalog.timezone('UTC', open_time));
  scheduled_record app.market_refresh_requests%rowtype;
  active_record app.market_refresh_requests%rowtype;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid;
begin
  if p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('market-refresh-request', 0));
  perform private.expire_market_refresh_requests();

  select request_row.* into scheduled_record
  from app.market_refresh_requests as request_row
  where request_row.trigger = 'scheduled' and request_row.run_date = open_day;
  if scheduled_record.id is not null then
    return query select 'already_open'::text, scheduled_record.id, null::timestamptz;
    return;
  end if;

  select request_row.* into active_record
  from app.market_refresh_requests as request_row
  where request_row.status in ('queued', 'running')
  order by request_row.requested_at, request_row.id
  limit 1;
  if active_record.id is not null then
    return query select 'manual_running'::text, active_record.id, active_record.deadline_at;
    return;
  end if;

  new_job_id := private.queue_market_refresh_request_job(new_request_id, p_correlation_id);
  insert into app.market_refresh_requests (
    id, trigger, run_date, idempotency_key, status, job_run_id, correlation_id, requested_at,
    started_at, deadline_at, created_at, updated_at
  ) values (
    new_request_id, 'scheduled', open_day,
    'scheduled:' || pg_catalog.to_char(open_day, 'YYYY-MM-DD'), 'running', new_job_id,
    p_correlation_id, open_time, open_time,
    pg_catalog.timezone('UTC', pg_catalog.date_trunc('day', pg_catalog.timezone('UTC', open_time))
      + pg_catalog.make_interval(days => 1)) + pg_catalog.make_interval(mins => 30),
    open_time, open_time
  );
  return query select 'opened'::text, new_request_id, null::timestamptz;
end
$function$;

-- The run that is active and not past its deadline, if any. The 05:13 news cron waits while it is
-- manual. A run past its deadline reads as none, so a wait is bounded even when the function that ran
-- it died; the next request or open closes it. Reads without a lock.
-- Closed outcomes: active, none.
create function private.load_active_market_refresh()
returns table (outcome text, request_id uuid, trigger text, deadline_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  active_record app.market_refresh_requests%rowtype;
begin
  select request_row.* into active_record
  from app.market_refresh_requests as request_row
  where request_row.status in ('queued', 'running')
    and request_row.deadline_at > pg_catalog.transaction_timestamp()
  order by request_row.requested_at, request_row.id
  limit 1;
  if active_record.id is null then
    return query select 'none'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;
  return query select 'active'::text, active_record.id, active_record.trigger,
    active_record.deadline_at;
end
$function$;

-- The function's claim of its run. It locks the job run and then the request. A request or job that is
-- final answers stale, an unknown job not_found. A request past its deadline is closed as failed with
-- deadline_passed and answers stale, so a late event queues nothing. A queued request becomes running with its start, and
-- the job run becomes processing with a claim token and a lease that ends at the run's deadline. A
-- request that is already running (the scheduled run is born running, and a step retry claims again)
-- answers claimed with was_replayed true.
-- Closed outcomes: claimed, stale, not_found.
create function private.claim_market_refresh_request(p_job_run_id uuid)
returns table (
  outcome text,
  request_id uuid,
  trigger text,
  deadline_at timestamptz,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  claim_time timestamptz := pg_catalog.transaction_timestamp();
  job_run_record app.job_runs%rowtype;
  request_record app.market_refresh_requests%rowtype;
  started_now boolean;
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'run-market-refresh-request-v1'
    and job_run_row.subject_type = 'market_refresh_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;
  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;
  if request_record.status not in ('queued', 'running') then
    return query select 'stale'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;
  if request_record.deadline_at <= claim_time then
    perform private.end_market_refresh_request(request_record.id, 'deadline_passed');
    return query select 'stale'::text, null::uuid, null::text, null::timestamptz, false;
    return;
  end if;

  started_now := request_record.status = 'queued';
  if started_now then
    update app.market_refresh_requests as request_row set
      status = 'running',
      started_at = claim_time,
      updated_at = claim_time,
      lock_version = request_row.lock_version + 1
    where request_row.id = request_record.id;
  end if;
  if job_run_record.claim_token is null then
    update app.job_runs as job_run_row set
      status = 'processing'::app.work_status,
      claim_token = pg_catalog.gen_random_uuid(),
      lease_expires_at = request_record.deadline_at,
      execution_attempt_count = job_run_row.execution_attempt_count + 1,
      started_at = coalesce(job_run_row.started_at, claim_time),
      heartbeat_at = claim_time
    where job_run_row.id = job_run_record.id;
  else
    update app.job_runs as job_run_row set
      execution_attempt_count = job_run_row.execution_attempt_count + 1,
      heartbeat_at = claim_time
    where job_run_row.id = job_run_record.id;
  end if;
  return query select 'claimed'::text, request_record.id, request_record.trigger,
    request_record.deadline_at, not started_now;
end
$function$;

-- Queues a manual run's company snapshots, one batch at a time. It locks the job run, then the request,
-- then the day's market run row, the lock the daily door takes first, so the two queues serialize and
-- a company never has two jobs a day. The batch is the least of the caller's batch (1 to 250), the
-- companies the request admitted and has not yet queued, the companies in scope, and what the rest of
-- the day's cap pays for at the lookup reserve less the day's open jobs that hold no reservation: the
-- daily door's own affordability. Each company gets exactly the job and event the daily door writes,
-- plus a link row. A request past its deadline is closed as failed with deadline_passed and answers stale
-- before anything is queued. The queue is finished when the scope or the admitted number is used up, or when the
-- cap is; then the request is stamped and the companies the cap left out are counted as deferred. It
-- never stamps the day's run row and never runs the dormancy pass.
-- Closed outcomes: queued, already_queued, stale, invalid_request.
create function private.queue_market_refresh_snapshots(
  p_job_run_id uuid,
  p_batch_size integer
)
returns table (
  outcome text,
  queued_count integer,
  cap_deferred_count integer,
  has_more boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  queue_day date := pg_catalog.date(pg_catalog.timezone('UTC', queued_time));
  job_run_record app.job_runs%rowtype;
  request_record app.market_refresh_requests%rowtype;
  run_record app.market_refresh_runs%rowtype;
  price bigint;
  open_without_reservation bigint;
  affordable bigint;
  admitted_left integer;
  scope_total integer;
  planned integer;
  to_queue integer;
  candidate record;
  created_job_id uuid;
  created_outbox_id uuid;
  queued integer := 0;
  deferred integer := 0;
  finished boolean;
begin
  if p_job_run_id is null or p_batch_size is null or p_batch_size not between 1 and 250 then
    return query select 'invalid_request'::text, 0, 0, false;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'run-market-refresh-request-v1'
    and job_run_row.subject_type = 'market_refresh_request'
  for update;
  if job_run_record.id is null then
    return query select 'stale'::text, 0, 0, false;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null or request_record.trigger <> 'manual'
    or request_record.status <> 'running'
  then
    return query select 'stale'::text, 0, 0, false;
    return;
  end if;
  if request_record.deadline_at <= queued_time then
    perform private.end_market_refresh_request(request_record.id, 'deadline_passed');
    return query select 'stale'::text, 0, 0, false;
    return;
  end if;

  run_record := private.ensure_market_refresh_run(queue_day);
  if request_record.snapshots_queued_at is not null then
    return query select 'already_queued'::text, 0, 0, false;
    return;
  end if;

  price := private.market_refresh_reserve_micro_usd(
    run_record.policy_version_id, 'exa_company_lookup');
  select pg_catalog.count(*) into open_without_reservation
  from app.job_runs as job_row
  where job_row.job_type = 'refresh-market-company-v1'
    and job_row.refresh_bucket = queue_day
    and job_row.status in ('pending', 'processing')
    and not exists (
      select 1 from app.market_company_snapshots as snapshot_row
      where snapshot_row.job_run_id = job_row.id
        and snapshot_row.status = 'dispatching');
  affordable := greatest(
    greatest(run_record.daily_cap_micro_usd - run_record.cost_micro_usd
      - run_record.reserved_micro_usd, 0::bigint) / price - open_without_reservation,
    0::bigint);
  admitted_left := greatest(
    request_record.estimated_company_count - request_record.snapshots_queued, 0);
  select pg_catalog.count(*)::integer into scope_total
  from private.market_refresh_scope_companies(queue_day, null);
  planned := least(scope_total, admitted_left);
  to_queue := least(p_batch_size::bigint, affordable, planned::bigint)::integer;

  for candidate in
    select scope_row.market_company_id
    from private.market_refresh_scope_companies(queue_day, to_queue) as scope_row
    order by scope_row.scope_position
  loop
    created_job_id := pg_catalog.gen_random_uuid();
    created_outbox_id := pg_catalog.gen_random_uuid();
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      created_outbox_id, 'market_company', candidate.market_company_id,
      'provena/market-company.refresh.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', request_record.correlation_id,
        'causationId', null,
        'outboxEventId', created_outbox_id,
        'companyId', null,
        'roleId', null,
        'candidacyId', null,
        'recordId', created_job_id),
      1, 'market-company.refresh.requested.v1:' || created_job_id::text,
      request_record.correlation_id
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
      idempotency_key, input_json, correlation_id, workflow_outbox_event_id, refresh_bucket
    ) values (
      created_job_id, 'refresh-market-company-v1', 'bulk', 'market_company',
      candidate.market_company_id, 'pending'::app.work_status, 1,
      'market-company.refresh:' || candidate.market_company_id::text || ':'
        || pg_catalog.to_char(queue_day, 'YYYY-MM-DD'),
      pg_catalog.jsonb_build_object('marketCompanyId', candidate.market_company_id),
      request_record.correlation_id, created_outbox_id, queue_day
    );
    insert into app.market_refresh_request_jobs (request_id, job_run_id, kind)
    values (request_record.id, created_job_id, 'snapshot');
    queued := queued + 1;
  end loop;

  if planned - queued <= 0 then
    finished := true;
  elsif affordable - queued <= 0 then
    finished := true;
    deferred := planned - queued;
  else
    finished := false;
  end if;

  update app.market_refresh_requests as request_row set
    snapshots_queued = request_row.snapshots_queued + queued,
    snapshots_cap_deferred = request_row.snapshots_cap_deferred + deferred,
    snapshots_queued_at = case when finished then queued_time end,
    updated_at = queued_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;

  return query select 'queued'::text, queued, deferred, not finished;
end
$function$;

-- Queues the day's news for a manual run, once. A request past its deadline is closed as failed with
-- deadline_passed and answers stale. A repeat answers what the first call recorded. A caller
-- that cannot run news (p_available false) records configuration_unavailable and calls nothing.
-- Otherwise the day's own news door is called, so the 05:13 cron then answers already_enqueued, and
-- when it queued tasks every task of the day that no run has linked is linked to this one. The door
-- takes the day's market run row after the job run and the request, in the lock order above.
-- Closed outcomes: queued, already_enqueued, prompt_unavailable, nothing_to_research,
-- configuration_unavailable, stale.
create function private.queue_market_refresh_news(
  p_job_run_id uuid,
  p_correlation_id uuid,
  p_available boolean
)
returns table (outcome text, industry_tasks integer, company_tasks integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  queue_day date := pg_catalog.date(pg_catalog.timezone('UTC', queued_time));
  job_run_record app.job_runs%rowtype;
  request_record app.market_refresh_requests%rowtype;
  news record;
begin
  if p_job_run_id is null or p_correlation_id is null or p_available is null then
    raise exception using errcode = '22023',
      message = 'The news queue needs a job run, a correlation id and whether news is available.';
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'run-market-refresh-request-v1'
    and job_run_row.subject_type = 'market_refresh_request'
  for update;
  if job_run_record.id is null then
    return query select 'stale'::text, 0, 0;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null or request_record.trigger <> 'manual'
    or request_record.status <> 'running'
  then
    return query select 'stale'::text, 0, 0;
    return;
  end if;
  if request_record.deadline_at <= queued_time then
    perform private.end_market_refresh_request(request_record.id, 'deadline_passed');
    return query select 'stale'::text, 0, 0;
    return;
  end if;
  if request_record.news_queued_at is not null then
    return query select request_record.news_outcome, 0, 0;
    return;
  end if;

  if not p_available then
    update app.market_refresh_requests as request_row set
      news_outcome = 'configuration_unavailable',
      news_queued_at = queued_time,
      updated_at = queued_time,
      lock_version = request_row.lock_version + 1
    where request_row.id = request_record.id;
    return query select 'configuration_unavailable'::text, 0, 0;
    return;
  end if;

  select result.* into news from private.enqueue_market_news_research(p_correlation_id) as result;
  if news.outcome = 'queued' then
    insert into app.market_refresh_request_jobs (request_id, job_run_id, kind)
    select request_record.id, task_row.job_run_id, 'news'
    from app.market_news_tasks as task_row
    where task_row.research_on = queue_day
      and not exists (
        select 1 from app.market_refresh_request_jobs as link_row
        where link_row.job_run_id = task_row.job_run_id);
  end if;
  update app.market_refresh_requests as request_row set
    news_outcome = news.outcome,
    news_queued_at = queued_time,
    updated_at = queued_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;
  return query select news.outcome, news.industry_tasks, news.company_tasks;
end
$function$;

-- What a run still waits for. A manual run waits for its linked snapshot jobs (pending or processing)
-- and linked news tasks (queued, researching or confirming), and for its two queues to finish. The
-- scheduled run waits for the run date's work that no manual run linked, and for the day's snapshot and
-- news queues to be stamped on the day's run row. Reads without a lock.
-- Closed outcomes: read, not_found.
create function private.read_market_refresh_request_progress(p_job_run_id uuid)
returns table (
  outcome text,
  trigger text,
  status text,
  pending_snapshot_jobs integer,
  pending_news_tasks integer,
  snapshot_queue_done boolean,
  news_queue_done boolean,
  deadline_passed boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  request_record app.market_refresh_requests%rowtype;
  run_record app.market_refresh_runs%rowtype;
  pending_jobs integer;
  pending_tasks integer;
  snapshots_done boolean;
  news_done boolean;
begin
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.job_run_id = p_job_run_id;
  if request_record.id is null then
    return query select 'not_found'::text, null::text, null::text, 0, 0, false, false, false;
    return;
  end if;

  if request_record.trigger = 'manual' then
    select pg_catalog.count(*)::integer into pending_jobs
    from app.market_refresh_request_jobs as link_row
    join app.job_runs as job_row on job_row.id = link_row.job_run_id
    where link_row.request_id = request_record.id and link_row.kind = 'snapshot'
      and job_row.status in ('pending', 'processing');
    select pg_catalog.count(*)::integer into pending_tasks
    from app.market_refresh_request_jobs as link_row
    join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
    where link_row.request_id = request_record.id and link_row.kind = 'news'
      and task_row.status in ('queued', 'researching', 'confirming');
    snapshots_done := request_record.snapshots_queued_at is not null;
    news_done := request_record.news_queued_at is not null;
  else
    select pg_catalog.count(*)::integer into pending_jobs
    from app.job_runs as job_row
    where job_row.job_type = 'refresh-market-company-v1'
      and job_row.refresh_bucket = request_record.run_date
      and job_row.status in ('pending', 'processing')
      and not exists (
        select 1 from app.market_refresh_request_jobs as link_row
        where link_row.job_run_id = job_row.id);
    select pg_catalog.count(*)::integer into pending_tasks
    from app.market_news_tasks as task_row
    where task_row.research_on = request_record.run_date
      and task_row.status in ('queued', 'researching', 'confirming')
      and not exists (
        select 1 from app.market_refresh_request_jobs as link_row
        where link_row.job_run_id = task_row.job_run_id);
    select run_row.* into run_record
    from app.market_refresh_runs as run_row
    where run_row.run_date = request_record.run_date;
    snapshots_done := run_record.snapshot_enqueued_at is not null;
    news_done := run_record.news_enqueued_at is not null;
  end if;

  return query select 'read'::text, request_record.trigger, request_record.status, pending_jobs,
    pending_tasks, coalesce(snapshots_done, false), coalesce(news_done, false),
    request_record.deadline_at <= pg_catalog.transaction_timestamp();
end
$function$;

-- Ends a running run: with no failure code the run completes or stops at the cap by what it did, and a
-- failure code of configuration_unavailable or deadline_passed fails it. It locks the job run and then
-- the request. A run that is not running is unchanged, so a repeat or a run another door closed first
-- changes nothing.
-- Closed outcomes: settled, unchanged, not_found, invalid_request.
create function private.settle_market_refresh_request(
  p_job_run_id uuid,
  p_failure_code text
)
returns table (outcome text, status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  job_run_record app.job_runs%rowtype;
  request_record app.market_refresh_requests%rowtype;
begin
  if p_job_run_id is null
    or (p_failure_code is not null
      and p_failure_code not in ('configuration_unavailable', 'deadline_passed'))
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'run-market-refresh-request-v1'
    and job_run_row.subject_type = 'market_refresh_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  if request_record.status <> 'running' then
    return query select 'unchanged'::text, request_record.status;
    return;
  end if;
  return query select 'settled'::text,
    private.end_market_refresh_request(request_record.id, p_failure_code);
end
$function$;

-- The retries-exhausted state: a run that is queued or running ends failed with retries_exhausted, its
-- counts computed and everything it changed kept, and its job run is dead-lettered. A run that is
-- already final answers replayed. It locks the job run and then the request.
-- Closed outcomes: dead_lettered, replayed, not_found.
create function private.dead_letter_market_refresh_request(p_job_run_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  job_run_record app.job_runs%rowtype;
  request_record app.market_refresh_requests%rowtype;
begin
  if p_job_run_id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'run-market-refresh-request-v1'
    and job_run_row.subject_type = 'market_refresh_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select request_row.* into request_record
  from app.market_refresh_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if request_record.status not in ('queued', 'running') then
    return query select 'replayed'::text;
    return;
  end if;
  perform private.end_market_refresh_request(request_record.id, 'retries_exhausted');
  return query select 'dead_lettered'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. The apply door records a company's score before and after
-- ---------------------------------------------------------------------------

-- The one edit to an existing door: when the derived score differs from the one the company held
-- (including its first score, and a dormant company going to zero) one row is appended to
-- app.market_company_openness_changes under the company row the door already holds. The marker is the
-- body's own last statement and must appear exactly once; a body that differs refuses the migration
-- instead of silently skipping the log. The signature, the result shape, the outcomes and the grants
-- stay as they were.
do $patch$
declare
  signature constant text :=
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)';
  marker constant text :=
    $old$  return query select 'applied'::text, gained, lost, derived_score;
$old$;
  replacement constant text :=
    $new$  if company_record.openness_score is distinct from derived_score then
    insert into app.market_company_openness_changes (
      market_company_id, previous_score, new_score, changed_on, created_at
    ) values (
      p_market_company_id, company_record.openness_score, derived_score, today, applied_time
    );
  end if;
  return query select 'applied'::text, gained, lost, derived_score;
$new$;
  definition text;
begin
  select pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure)
  into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected % definition', signature;
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

comment on function private.apply_market_company_signals(
  uuid, text, date, uuid, jsonb, text, jsonb) is
  'PRO-655, PRO-657, PRO-753. Worker only. Writes one company''s evaluation made in TypeScript: the data rule signals, a change log row for every flip in liveness, is_live and the score with its day, policy version and rule version, in one transaction. A changed score also appends one row to app.market_company_openness_changes with the score it replaced, null for a first score. A high strength signal counted as gained for a rule or recorded for the first time also stamps the market row''s queue-first columns. Locks the company''s market row and then its signals and nothing else. Refuses without writing: expired (not the UTC day), stale (inputs changed since the read), policy_changed (other rules), invalid_request (an inconsistent derivation, or a dormant company with a score), not_found. Closed outcomes: applied, stale, policy_changed, expired, not_found, invalid_request.';

-- ---------------------------------------------------------------------------
-- 8. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_refresh_request_decision(
  boolean, boolean, integer, integer, integer, integer, bigint, bigint) is
  'PRO-753. What a request for a manual market refresh is answered, in order: already_running when a run is active, scheduled_run_pending after 03:37 UTC until the day''s scheduled run has been opened, rate_limited when the day''s manual runs have reached the limit, nothing_to_refresh when there are no companies and no news tasks, cap_too_low when what is left of the cap is below the estimate, otherwise admissible. The domain''s decideMarketRefreshRequest is the same rule. A null input answers null. Helper, granted to no runtime.';
comment on function private.market_refresh_estimate_micro_usd(integer, integer, bigint, bigint, integer) is
  'PRO-753. The most a manual run can spend: companies times the lookup reserve plus news tasks times the news reserve and the confirmation lookups a task may make. The domain''s estimateMarketRefreshCostMicroUsd is the same arithmetic. Helper, granted to no runtime.';
comment on function private.market_refresh_scope_companies(date, integer) is
  'PRO-753. The companies a manual run would snapshot on a UTC day, in the daily door''s order (oldest observed snapshot first, then Exa id): tracked, with no refresh job for the day, and pointed at by a switched-on Role or tracked by a Member. A null limit lists all of them. Reads without a lock. Helper, granted to no runtime.';
comment on function private.market_refresh_news_task_bound(date) is
  'PRO-753. The most news tasks the day''s news door could still queue: none once it has run for the day or while no research prompt is active, otherwise the industry tasks (the policy''s limit or the distinct industries of the pointed tracked companies when fewer) and the company tasks (the policy''s top companies or the tracked companies when fewer). Reads without a lock. Helper, granted to no runtime.';
comment on function private.market_refresh_scheduled_run_pending(timestamptz) is
  'PRO-753. Whether the scheduled run of the UTC day that holds the time is due (at or after 03:37 UTC) and has not been opened: no scheduled row exists for the day. Helper, granted to no runtime.';
comment on function private.market_refresh_estimate() is
  'PRO-753. What a request for a manual run would cost and be answered now: the scope and news bound, the cost upper bound at the day''s policy prices, the cap, spent, held and remaining of the day, the manual runs requested today and the limit, the active run and the decision. Reads without a lock. Helper, granted to no runtime.';
comment on function private.market_refresh_request_counts(app.market_refresh_requests) is
  'PRO-753. A run''s counts from the rows it attributes to itself: a manual run''s linked jobs and tasks, the scheduled run''s unlinked work of the run date, and the signals and companies created inside the run''s window. Also whether the cap left admitted work undone. Reads without a lock. Helper, granted to no runtime.';
comment on function private.end_market_refresh_request(uuid, text) is
  'PRO-753. Ends a run: computes its counts over the window that closes now (at the deadline for a missed one), writes its status, result code, end and counts, and ends its job run and clears the claim. The caller holds the job run and then the request. Helper, granted to no runtime.';
comment on function private.expire_market_refresh_requests() is
  'PRO-753. Closes every queued or running run past its deadline as failed with deadline_passed, locking each job run and then its request. The caller holds the advisory lock of the request and open doors. Returns how many it closed. Helper, granted to no runtime.';
comment on function private.queue_market_refresh_request_job(uuid, uuid) is
  'PRO-753. Writes the job run and the ids-only outbox event of a run, and returns the job run id. The event payload carries the job id as recordId and no company text. Helper, granted to no runtime.';
comment on function private.market_refresh_request_json(app.market_refresh_requests) is
  'PRO-753. What a web door may show of a run: ids, codes, days, the estimate of a manual run and its counts, stored once it ends and live while it is active. Never the correlation id or the job run. Helper, granted to no runtime.';

comment on function private.estimate_market_refresh(uuid, uuid) is
  'PRO-753. Web only. Active-Member read of what a manual market refresh would cost and be answered now. Stable, takes no lock and writes nothing, and cannot close an overdue run. Closed outcomes: loaded, actor_forbidden.';
comment on function private.request_market_refresh(uuid, uuid, uuid, uuid) is
  'PRO-753. Web only. Active-Member command that asks for a manual market refresh. Takes the Member row for share and the advisory lock every request and open takes, replays a stored key, closes overdue runs, and recomputes the estimate under the lock: a refusal writes nothing, and an admitted request writes the run row, its job run and ids-only event and one market_signals.refresh_requested audit row with ids and the estimate. Closed outcomes: queued, already_running, scheduled_run_pending, rate_limited, nothing_to_refresh, cap_too_low, invalid_request, actor_forbidden.';
comment on function private.load_market_refresh_runs(uuid, uuid, uuid, integer) is
  'PRO-753. Web only. Active-Member read of a page of runs, newest first, strictly before the cursor run, at most 50, with live counts for an active run. Stable, takes no lock and writes nothing. Closed outcomes: loaded, invalid_request, actor_forbidden.';
comment on function private.load_market_refresh_changes(uuid, uuid, uuid) is
  'PRO-753. Web only. Active-Member read of what a run changed: the run, its window, the policy thresholds, and lists of signals gained and lost, companies added, companies gone dormant, funding and headcount pairs and openness moves, each at most 500 with a total. The thresholds are applied by the caller. Stable, takes no lock and writes nothing. Closed outcomes: loaded, not_found, actor_forbidden.';

comment on function private.open_scheduled_market_refresh(uuid) is
  'PRO-753. Worker only. Opens the day''s scheduled run before the 03:37 cron queues anything: takes the advisory lock, closes overdue runs, then answers already_open when the day has a scheduled row, manual_running with the manual run''s deadline when one is active, or inserts the row running with its job run and event and answers opened. Closed outcomes: opened, already_open, manual_running, invalid_request.';
comment on function private.load_active_market_refresh() is
  'PRO-753. Worker only. The run that is active and not past its deadline, if any. Stable, takes no lock and writes nothing. Closed outcomes: active, none.';
comment on function private.claim_market_refresh_request(uuid) is
  'PRO-753. Worker only. Claims a run''s job: a queued request becomes running with its start and the job run processing with a claim token and a lease to the run''s deadline. A request already running answers claimed with was_replayed. Locks the job run and then the request. Closed outcomes: claimed, stale, not_found.';
comment on function private.queue_market_refresh_snapshots(uuid, integer) is
  'PRO-753. Worker only. Queues a manual run''s company snapshots, one batch of 1 to 250 at a time, with exactly the job and event the daily door writes plus a link row, up to the companies the request admitted, the scope and what the day''s cap pays for. Locks the job run, the request and then the day''s market run row. The call that ends the queue stamps the request and counts the companies the cap left out as deferred. Closed outcomes: queued, already_queued, stale, invalid_request.';
comment on function private.queue_market_refresh_news(uuid, uuid, boolean) is
  'PRO-753. Worker only. Queues the day''s news for a manual run once by calling the day''s own news door, and links the tasks it queued; a repeat answers the stored outcome, and an unavailable caller records configuration_unavailable and calls nothing. Locks the job run, the request and then the day''s market run row. Closed outcomes: queued, already_enqueued, prompt_unavailable, nothing_to_research, configuration_unavailable, stale.';
comment on function private.read_market_refresh_request_progress(uuid) is
  'PRO-753. Worker only. What a run still waits for: pending snapshot jobs and news tasks (linked for a manual run, the date''s unlinked work for the scheduled run) and whether the snapshot and news queues are finished. Stable, takes no lock and writes nothing. Closed outcomes: read, not_found.';
comment on function private.settle_market_refresh_request(uuid, text) is
  'PRO-753. Worker only. Ends a running run: completed or stopped_at_cap by what it did, or failed with configuration_unavailable or deadline_passed. A run that is not running is unchanged. Locks the job run and then the request. Closed outcomes: settled, unchanged, not_found, invalid_request.';
comment on function private.dead_letter_market_refresh_request(uuid) is
  'PRO-753. Worker only. The retries-exhausted state: a queued or running run ends failed with retries_exhausted, its counts computed and its changes kept, and its job run is dead-lettered; a final run answers replayed. Closed outcomes: dead_lettered, replayed, not_found.';

revoke all privileges on function
  private.market_refresh_request_decision(boolean, boolean, integer, integer, integer, integer, bigint, bigint),
  private.market_refresh_scheduled_run_pending(timestamptz),
  private.market_refresh_estimate_micro_usd(integer, integer, bigint, bigint, integer),
  private.market_refresh_scope_companies(date, integer),
  private.market_refresh_news_task_bound(date),
  private.market_refresh_estimate(),
  private.market_refresh_request_counts(app.market_refresh_requests),
  private.end_market_refresh_request(uuid, text),
  private.expire_market_refresh_requests(),
  private.queue_market_refresh_request_job(uuid, uuid),
  private.market_refresh_request_json(app.market_refresh_requests),
  private.estimate_market_refresh(uuid, uuid),
  private.request_market_refresh(uuid, uuid, uuid, uuid),
  private.load_market_refresh_runs(uuid, uuid, uuid, integer),
  private.load_market_refresh_changes(uuid, uuid, uuid),
  private.open_scheduled_market_refresh(uuid),
  private.load_active_market_refresh(),
  private.claim_market_refresh_request(uuid),
  private.queue_market_refresh_snapshots(uuid, integer),
  private.queue_market_refresh_news(uuid, uuid, boolean),
  private.read_market_refresh_request_progress(uuid),
  private.settle_market_refresh_request(uuid, text),
  private.dead_letter_market_refresh_request(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.estimate_market_refresh(uuid, uuid),
  private.request_market_refresh(uuid, uuid, uuid, uuid),
  private.load_market_refresh_runs(uuid, uuid, uuid, integer),
  private.load_market_refresh_changes(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.open_scheduled_market_refresh(uuid),
  private.load_active_market_refresh(),
  private.claim_market_refresh_request(uuid),
  private.queue_market_refresh_snapshots(uuid, integer),
  private.queue_market_refresh_news(uuid, uuid, boolean),
  private.read_market_refresh_request_progress(uuid),
  private.settle_market_refresh_request(uuid, text),
  private.dead_letter_market_refresh_request(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door record;
  role_name text;
  table_name text;
  apply_definition text;
begin
  foreach table_name in array array[
    'market_company_openness_changes', 'market_refresh_request_jobs', 'market_refresh_requests'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A market refresh table lacks row-level security: %', table_name;
    end if;
  end loop;

  for door in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as door_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_refresh_request_decision', 'market_refresh_scheduled_run_pending',
        'market_refresh_estimate_micro_usd',
        'market_refresh_scope_companies', 'market_refresh_news_task_bound',
        'market_refresh_estimate', 'market_refresh_request_counts',
        'end_market_refresh_request', 'expire_market_refresh_requests',
        'queue_market_refresh_request_job', 'market_refresh_request_json',
        'estimate_market_refresh', 'request_market_refresh', 'load_market_refresh_runs',
        'load_market_refresh_changes', 'open_scheduled_market_refresh',
        'load_active_market_refresh', 'claim_market_refresh_request',
        'queue_market_refresh_snapshots', 'queue_market_refresh_news',
        'read_market_refresh_request_progress', 'settle_market_refresh_request',
        'dead_letter_market_refresh_request')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, door.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and door.door_name in (
          'estimate_market_refresh', 'request_market_refresh', 'load_market_refresh_runs',
          'load_market_refresh_changes'))
        or (role_name = 'provena_worker' and door.door_name in (
          'open_scheduled_market_refresh', 'load_active_market_refresh',
          'claim_market_refresh_request', 'queue_market_refresh_snapshots',
          'queue_market_refresh_news', 'read_market_refresh_request_progress',
          'settle_market_refresh_request', 'dead_letter_market_refresh_request')))
      then
        raise exception 'A market refresh function grant is wrong: % for %',
          door.signature, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_refresh_request_decision', 'market_refresh_scheduled_run_pending',
        'market_refresh_estimate_micro_usd',
          'market_refresh_scope_companies', 'market_refresh_news_task_bound',
          'market_refresh_estimate', 'market_refresh_request_counts',
          'end_market_refresh_request', 'expire_market_refresh_requests',
          'queue_market_refresh_request_job', 'market_refresh_request_json',
          'estimate_market_refresh', 'request_market_refresh', 'load_market_refresh_runs',
          'load_market_refresh_changes', 'open_scheduled_market_refresh',
          'load_active_market_refresh', 'claim_market_refresh_request',
          'queue_market_refresh_snapshots', 'queue_market_refresh_news',
          'read_market_refresh_request_progress', 'settle_market_refresh_request',
          'dead_letter_market_refresh_request')) <> 23
  then
    raise exception 'The market refresh functions are incomplete.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.prosrc like '%company\_facts%'
      and (proc_row.proname like '%market\_refresh%'
        or proc_row.proname like '%\_market\_refresh%')
  ) then
    raise exception 'A market refresh function reads company_facts.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)'
      ::pg_catalog.regprocedure)
  into strict apply_definition;
  if apply_definition not like '%queue_first_signal_at%'
    or apply_definition not like '%openness_evaluated_at = pg_catalog.clock_timestamp()%'
    or apply_definition not like '%insert into app.market_company_openness_changes%'
  then
    raise exception 'The apply door lost a body the openness log depends on.';
  end if;

  if (select pg_catalog.count(*) from pg_catalog.pg_indexes as index_row
      where index_row.schemaname = 'app'
        and index_row.indexname in (
          'market_refresh_requests_one_active_key',
          'market_refresh_requests_scheduled_day_key')) <> 2
  then
    raise exception 'A market refresh request index is missing.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three tables, five defaulted columns and a shape check no
-- deployed job matches, eight worker doors and four web doors nothing deployed calls, a widened limits
-- list and an apply door whose only change is one more insert. The 03:37 and 05:13 crons of this build
-- call worker doors that exist only here, so the worker's minimum revision moves in the same release;
-- no web build calls the new doors yet, so the ledger's floor and the web minimum stay where the
-- ledger's previous head left them.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133855', '20261130074140', null);

reset search_path;
reset role;

commit;
