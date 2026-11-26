-- PRO-654. Once a UTC day the market refresh asks Exa about each tracked market company, once, and
-- keeps the answer. The daily door queues the day's jobs within the day's cap, the worker doors
-- claim a job, write the snapshot row and its reservation before the paid call and record the
-- answer, and a row a crash left behind is never sent again. Every acceptance criterion of the
-- ticket is one of the stories below.
begin;
select plan(165);

create temporary table sn_doors (signature text primary key, runtime_role text) on commit drop;
insert into sn_doors (signature, runtime_role) values
  ('private.enqueue_market_data_refresh(integer, uuid)', 'provena_worker'),
  ('private.claim_market_company_refresh(uuid)', 'provena_worker'),
  ('private.begin_market_company_refresh(uuid, uuid)', 'provena_worker'),
  ('private.complete_market_company_refresh(uuid, uuid, uuid, text, boolean, integer, bigint, text, date, bigint, boolean, text, boolean)', 'provena_worker'),
  ('private.fail_market_company_refresh(uuid, uuid, text, boolean)', 'provena_worker'),
  ('private.dead_letter_market_company_refresh(uuid)', 'provena_worker'),
  ('private.interrupt_market_company_refresh(uuid)', null),
  ('private.end_market_company_refresh_job(uuid, text)', null),
  ('private.market_company_snapshot_result_code(text, boolean, text)', null);
grant select on sn_doors to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select has_table('app', 'market_company_snapshots', 'the snapshot table exists');
select is((select pg_catalog.count(*)::integer
  from sn_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  9, 'the six worker doors and the three helpers exist');
select is((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.market_company_snapshots'::pg_catalog.regclass), true,
  'the snapshot table has row level security');
select is((select pg_catalog.string_agg(policy_row.policyname || ':'
    || policy_row.roles::text, ',' order by policy_row.policyname)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app' and policy_row.tablename = 'market_company_snapshots'),
  'backup_select:{provena_backup}', 'it has the backup read policy and no other');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.market_company_snapshots',
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege');
select is(pg_catalog.has_table_privilege('provena_backup', 'app.market_company_snapshots', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.market_company_snapshots',
    'insert,update,delete'), true, 'the backup role only reads it');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261123020601'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261122204847'
    and revision.revision <= '20261123020601'), 1,
  'and it is the only revision after the headcount backfill up to its own');
select is((select pg_catalog.count(*)::integer
  from sn_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the six doors run only as the worker and the three helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join sn_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  9, 'all nine are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join sn_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'begin_market_company_refresh:v,claim_market_company_refresh:v,complete_market_company_refresh:v,dead_letter_market_company_refresh:v,end_market_company_refresh_job:v,enqueue_market_data_refresh:v,fail_market_company_refresh:v,interrupt_market_company_refresh:v,market_company_snapshot_result_code:i',
  'the result code is immutable and everything else may write');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.market_company_snapshots'::pg_catalog.regclass)
        or conname like 'market_refresh_runs_snapshot%'
        or conname like 'market_company_headcount_points_s%'
        or conname = 'job_runs_market_company_refresh_shape_check'
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app' and (tablename = 'market_company_snapshots'
        or indexname = 'job_runs_market_company_refresh_day_key')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from sn_doors as door)) as named),
  45, 'the longest identifier this change adds is under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 342xxxx. Every row of this test shares one transaction timestamp, so a lease
-- lapses by being set into the past and "today" never moves.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000342' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it
-- would have succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
-- One statement under a runtime role, as the row it answers in json.
create function pg_temp.callj(p_role text, p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
create function pg_temp.wj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', p_sql)
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.today(), pg_temp.q(text), pg_temp.x(text),
  pg_temp.trap(text), pg_temp.callj(text, text), pg_temp.wj(text) to public;

-- The tokens of the claims and the snapshot the last begin wrote, by job.
create temporary table sn_tokens (job_id uuid primary key, claim_token uuid not null)
  on commit drop;
create temporary table sn_snaps (job_id uuid primary key, snapshot_id uuid not null)
  on commit drop;
grant all on sn_tokens, sn_snaps to public;

-- A market company, written directly: the tracking doors are another suite.
create function pg_temp.mc(p_exa text, p_status text default 'tracked',
  p_quiet date default null, p_openness integer default null, p_name text default null,
  p_domain text default null, p_misses integer default 0) returns void
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (exa_company_id, name,
      domain, entry_reason, tracking_status, quiet_since, openness_score, openness_scored_on,
      openness_policy_version_id, openness_rule_version, consecutive_misses)
    values (%L, %L, %L, 'role_target', %L, %L, %L, case when %L::integer is not null
      then date '2026-11-01' end,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end, %L)$q$,
    p_exa, coalesce(p_name, 'Name of ' || p_exa), p_domain, p_status,
    case when p_status = 'dormant' then coalesce(p_quiet, pg_temp.today() - 50) else p_quiet end,
    p_openness, p_openness, p_openness, p_openness, p_misses));
end
$function$;
create function pg_temp.mid(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;

-- The run row of a day, written directly when it has none.
create function pg_temp.runrow(p_day date, p_cap bigint default 50000000) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$with inserted as (
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (%L, 'a5000000-0000-4000-8000-000000000001', %L)
      on conflict (run_date) do nothing returning id)
    select id::text from inserted
    union all select id::text from app.market_refresh_runs where run_date = %L$q$,
    p_day, p_cap, p_day))::uuid
$function$;
-- A job run for a company and a UTC day, written directly with its outbox event.
create function pg_temp.job(p_exa text, p_day date default null, p_n integer default 0)
returns uuid language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  bucket date := coalesce(p_day, pg_temp.today());
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_company', %L, 'provena/market-company.refresh.requested.v1', '{}'::jsonb,
      1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket)
    values (%L, 'refresh-market-company-v1', 'bulk', 'market_company', %L, 'pending', 1,
      'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L)$q$,
    outbox_id, pg_temp.mid(p_exa), job_id, job_id, pg_temp.mid(p_exa), job_id, outbox_id,
    bucket));
  return job_id;
end
$function$;
-- An earlier snapshot of a company, written directly with the job, run row and reservation it
-- needs: observed (a miss) or the given status.
create function pg_temp.hist(p_exa text, p_day date, p_status text default 'observed')
returns void language plpgsql as $function$
declare
  job_id uuid := pg_temp.job(p_exa, p_day);
  run_id uuid := pg_temp.runrow(p_day, 1000000);
  reservation_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    update app.job_runs set status = 'succeeded', completed_at = pg_catalog.now() where id = %L;
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, %L, 'exa_company_lookup', %L, %L, 7000, %L, %L, false, pg_catalog.now());
    insert into app.market_company_snapshots (market_company_id, snapshot_on, job_run_id,
      reservation_id, status, matched, error_code, settled_at)
    values (%L, %L, %L, %L, %L, %L, %L, pg_catalog.now())$q$,
    job_id, reservation_id, run_id, 'hist:' || reservation_id::text, pg_temp.mid(p_exa),
    case when p_status = 'not_sent' then 'not_sent' else 'settled' end,
    case when p_status = 'not_sent' then 0 else 7000 end,
    pg_temp.mid(p_exa), p_day, job_id, reservation_id, p_status,
    case when p_status = 'observed' then false end,
    case p_status when 'not_sent' then 'provider_rate_limited'
      when 'uncertain' then 'provider_timeout' when 'failed' then 'provider_unavailable' end));
end
$function$;

-- The doors, as the worker calls them, each as a json row.
create function pg_temp.enq(p_batch integer, p_correlation integer default 999) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.enqueue_market_data_refresh(%L, %L)$q$,
    p_batch, pg_temp.tid(p_correlation)))
$function$;
create function pg_temp.clm(p_job uuid) returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_market_company_refresh(%L)$q$, p_job));
  if result ->> 'outcome' = 'claimed' then
    insert into sn_tokens (job_id, claim_token)
    values (p_job, (result ->> 'claim_token')::uuid)
    on conflict (job_id) do update set claim_token = excluded.claim_token;
  end if;
  return result;
end
$function$;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select claim_token from sn_tokens where job_id = p_job
$function$;
create function pg_temp.bgn(p_job uuid, p_token uuid default null) returns jsonb
language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_company_refresh(%L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job))));
  if result ->> 'outcome' = 'admitted' then
    insert into sn_snaps (job_id, snapshot_id)
    values (p_job, (result ->> 'snapshot_id')::uuid)
    on conflict (job_id) do update set snapshot_id = excluded.snapshot_id;
  end if;
  return result;
end
$function$;
create function pg_temp.sid(p_job uuid) returns uuid language sql as $function$
  select snapshot_id from sn_snaps where job_id = p_job
$function$;
-- Records an answer. The defaults are an observed miss that cost 7,000 as reported.
create function pg_temp.cmp(p_job uuid, p_status text default 'observed',
  p_matched boolean default false, p_headcount integer default null,
  p_funding bigint default null, p_round text default null, p_round_on date default null,
  p_cost bigint default 7000, p_reported boolean default true, p_error text default null,
  p_release boolean default false, p_token uuid default null, p_snapshot uuid default null)
returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.complete_market_company_refresh(%L, %L, %L, %L, %L::boolean, %L::integer,
      %L::bigint, %L::text, %L::date, %L::bigint, %L::boolean, %L::text, %L::boolean)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), coalesce(p_snapshot, pg_temp.sid(p_job)),
    p_status, p_matched, p_headcount, p_funding, p_round, p_round_on, p_cost, p_reported,
    p_error, p_release)) ->> 'outcome'
$function$;
create function pg_temp.fl(p_job uuid, p_code text, p_release boolean default false,
  p_token uuid default null) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.fail_market_company_refresh(%L, %L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_code, p_release)) ->> 'outcome'
$function$;
create function pg_temp.dl(p_job uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.dead_letter_market_company_refresh(%L)$q$, p_job))
$function$;
-- Lets a lease lapse, as a claimant that went away leaves it.
create function pg_temp.lapse(p_job uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
      pg_catalog.transaction_timestamp() - interval '1 second' where id = %L$q$, p_job))
$function$;

-- What the tables hold, each as one string.
-- A job: status, error, result code, whether a claim is held.
create function pg_temp.js(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':'
      || coalesce(job_row.error_code, '-') || ':'
      || coalesce(job_row.output_summary_json ->> 'resultCode', '-') || ':'
      || (job_row.claim_token is not null)::text
    from app.job_runs as job_row where job_row.id = %L$q$, p_job))
$function$;
-- The snapshots of a job: status, matched, headcount, funding, round, round day and error, one
-- per row, in the order their status sorts.
create function pg_temp.ss(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      snapshot_row.status || ':' || coalesce(snapshot_row.matched::text, '-') || ':'
      || coalesce(snapshot_row.headcount::text, '-') || ':'
      || coalesce(snapshot_row.funding_total_usd::text, '-') || ':'
      || coalesce(snapshot_row.last_round_token, '-') || ':'
      || coalesce(snapshot_row.last_round_on::text, '-') || ':'
      || coalesce(snapshot_row.error_code, '-') || ':'
      || (snapshot_row.settled_at is not null)::text,
      ',' order by snapshot_row.status)
    from app.market_company_snapshots as snapshot_row where snapshot_row.job_run_id = %L$q$,
    p_job)), 'none')
$function$;
-- The reservations of a job's snapshots: status, held, cost, reported, whether the key is the
-- row's id and the purpose and company are right.
create function pg_temp.rs(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      reservation_row.status || ':' || reservation_row.reserved_micro_usd::text || ':'
      || coalesce(reservation_row.cost_micro_usd::text, '-') || ':'
      || coalesce(reservation_row.cost_reported::text, '-') || ':'
      || (reservation_row.reserve_key = 'market-company-snapshot:' || snapshot_row.id::text
        and reservation_row.purpose = 'exa_company_lookup'
        and reservation_row.market_company_id = snapshot_row.market_company_id)::text,
      ',' order by reservation_row.status)
    from app.market_company_snapshots as snapshot_row
    join app.market_refresh_spend_reservations as reservation_row
      on reservation_row.id = snapshot_row.reservation_id
    where snapshot_row.job_run_id = %L$q$, p_job)), 'none')
$function$;
-- Today's run row: reserved, cost, admitted, settled, queued, deferred, whether the queue is
-- finished and the stop code.
create function pg_temp.rn() returns text language sql as $function$
  select pg_temp.q($q$select run_row.reserved_micro_usd::text || ':' || run_row.cost_micro_usd::text
      || ':' || run_row.admitted_count::text || ':' || run_row.settled_count::text
      || ':' || run_row.snapshots_queued::text || ':' || run_row.snapshots_cap_deferred::text
      || ':' || (run_row.snapshot_enqueued_at is not null)::text
      || ':' || coalesce(run_row.snapshot_stop_code, '-')
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$)
$function$;
-- Whether today's run row equals the sum of its reservations.
create function pg_temp.ledger() returns boolean language sql as $function$
  select pg_temp.q($q$select (run_row.reserved_micro_usd = coalesce((select pg_catalog.sum(
        reservation_row.reserved_micro_usd) from app.market_refresh_spend_reservations
        as reservation_row where reservation_row.run_id = run_row.id
          and reservation_row.status = 'reserved'), 0)
      and run_row.cost_micro_usd = coalesce((select pg_catalog.sum(reservation_row.cost_micro_usd)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id), 0)
      and run_row.admitted_count = (select pg_catalog.count(*)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id)
      and run_row.settled_count = (select pg_catalog.count(*)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id and reservation_row.status = 'settled'))::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$)::boolean
$function$;
-- A market company: misses, headcount, stage, latest snapshot day, updated lock version.
create function pg_temp.co(p_exa text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.consecutive_misses::text || ':'
      || coalesce(company_row.latest_headcount::text, '-') || ':'
      || coalesce(company_row.latest_stage, '-') || ':'
      || coalesce(company_row.latest_snapshot_on::text, '-')
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa))
$function$;
-- The headcount points of a company, one string each: provider, day, headcount, which source.
create function pg_temp.pt(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      point_row.provider || ':' || point_row.observed_on::text || ':' || point_row.headcount::text
      || ':' || (point_row.snapshot_id is not null)::text || ':'
      || (point_row.fetch_id is not null)::text, ',' order by point_row.provider,
      point_row.observed_on)
    from app.market_company_headcount_points as point_row
    where point_row.market_company_id = %L$q$, pg_temp.mid(p_exa))), 'none')
$function$;
-- Jobs and events of the daily door, as one string: jobs, events, distinct subjects.
create function pg_temp.queued() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.job_runs
        where job_type = 'refresh-market-company-v1' and refresh_bucket = pg_catalog.date(
          pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))::text
      || ':' || (select pg_catalog.count(*) from app.outbox_events
        where event_type = 'provena/market-company.refresh.requested.v1'
          and idempotency_key like 'market-company.refresh.requested.v1:%')::text$q$)
$function$;
-- Which of the companies have a job today, in Exa id order.
create function pg_temp.jobs_for(p_exas text[]) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(company_row.exa_company_id,
      ',' order by company_row.exa_company_id)
    from app.market_companies as company_row
    where company_row.exa_company_id = any (%L::text[]) and exists (
      select 1 from app.job_runs as job_row
      where job_row.job_type = 'refresh-market-company-v1'
        and job_row.subject_id = company_row.id and job_row.refresh_bucket = %L)$q$,
    p_exas, pg_temp.today())), 'none')
$function$;
-- Undoes what the daily door queued, so another scenario starts the day again.
create function pg_temp.requeue() returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$
    delete from app.job_runs where job_type = 'refresh-market-company-v1'
      and refresh_bucket = %L;
    delete from app.outbox_events where idempotency_key like 'market-company.refresh.requested.v1:%%';
    update app.market_refresh_runs set snapshot_enqueued_at = null, snapshots_queued = 0,
      snapshots_cap_deferred = 0, daily_cap_micro_usd = 50000000
      where run_date = %L$q$, pg_temp.today(), pg_temp.today()))
$function$;
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- The table: what each check refuses and what it allows
-- ---------------------------------------------------------------------------

-- A snapshot of a fresh company, with the job, the reservation and the run row it needs, written
-- with the given columns and values, and optionally a second one for the same company and day on a
-- job of its own. Reports the violated constraint or ok, and always undoes it.
create function pg_temp.sni(p_cols text, p_vals text, p_cols2 text default null,
  p_vals2 text default null) returns text language plpgsql as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      job_id uuid := pg_catalog.gen_random_uuid();
      job_two uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      outbox_two uuid := pg_catalog.gen_random_uuid();
      reservation_id uuid := pg_catalog.gen_random_uuid();
      reservation_two uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason)
      values (company_id, 'sni-' || company_id::text, 'Sni', 'role_target');
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_company', company_id, 'provena/market-company.refresh.requested.v1',
        '{}'::jsonb, 1, 'sni-1:' || outbox_id::text, pg_catalog.gen_random_uuid()),
        (outbox_two, 'market_company', company_id, 'provena/market-company.refresh.requested.v1',
        '{}'::jsonb, 1, 'sni-2:' || outbox_two::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
        refresh_bucket)
      values (job_id, 'refresh-market-company-v1', 'bulk', 'market_company', company_id, 'pending',
        1, 'sni-1:' || job_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_id,
        date '2020-01-01'),
        (job_two, 'refresh-market-company-v1', 'bulk', 'market_company', company_id, 'pending',
        1, 'sni-2:' || job_two::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_two,
        date '2020-01-02');
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (reservation_id, run_id, 'exa_company_lookup', 'sni-1:' || reservation_id::text,
        company_id, 7000),
        (reservation_two, run_id, 'exa_company_lookup', 'sni-2:' || reservation_two::text,
        company_id, 7000);
      insert into app.market_company_snapshots (market_company_id, snapshot_on, job_run_id,
        reservation_id, %s)
      values (company_id, date '2020-01-01', job_id, reservation_id, %s);
      if %L::text is not null then
        insert into app.market_company_snapshots (market_company_id, snapshot_on, job_run_id,
          reservation_id, %s)
        values (company_id, date '2020-01-01', job_two, reservation_two, %s);
      end if;
    end
    $d$$q$, p_cols, p_vals, p_cols2, coalesce(p_cols2, 'status'), coalesce(p_vals2, '''dispatching'''))
  );
end
$function$;
grant execute on function pg_temp.sni(text, text, text, text) to public;

select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.sni(cases.cols, cases.vals,
      cases.cols2, cases.vals2), ',' order by cases.label)
  from (values
    ('a_hit', 'status, matched, headcount, funding_total_usd, last_round_token, last_round_on, settled_at',
      $v$'observed', true, 120, 5000000, 'series_a', date '2020-01-01', pg_catalog.now()$v$, null, null),
    ('b_miss', 'status, matched, settled_at', $v$'observed', false, pg_catalog.now()$v$, null, null),
    ('c_dispatching', 'status', $v$'dispatching'$v$, null, null),
    ('d_uncertain_interrupted', 'status, error_code, settled_at',
      $v$'uncertain', 'lookup_interrupted', pg_catalog.now()$v$, null, null),
    ('e_failed', 'status, error_code, settled_at',
      $v$'failed', 'provider_unavailable', pg_catalog.now()$v$, null, null),
    ('f_not_sent', 'status, error_code, settled_at',
      $v$'not_sent', 'provider_rate_limited', pg_catalog.now()$v$, null, null),
    ('g_provider', 'provider', $v$'other'$v$, null, null),
    ('h_status', 'status, settled_at', $v$'bogus', pg_catalog.now()$v$, null, null),
    ('i_observed_without_matched', 'status, settled_at', $v$'observed', pg_catalog.now()$v$, null, null),
    ('j_dispatching_with_matched', 'status, matched', $v$'dispatching', false$v$, null, null),
    ('k_headcount_zero', 'status, matched, headcount, settled_at',
      $v$'observed', true, 0, pg_catalog.now()$v$, null, null),
    ('l_headcount_over', 'status, matched, headcount, settled_at',
      $v$'observed', true, 10000001, pg_catalog.now()$v$, null, null),
    ('m_funding_negative', 'status, matched, funding_total_usd, settled_at',
      $v$'observed', true, -1, pg_catalog.now()$v$, null, null),
    ('n_round_token', 'status, matched, last_round_token, settled_at',
      $v$'observed', true, 'Series A', pg_catalog.now()$v$, null, null),
    ('o_miss_with_headcount', 'status, matched, headcount, settled_at',
      $v$'observed', false, 5, pg_catalog.now()$v$, null, null),
    ('p_dispatching_with_figures', 'status, headcount', $v$'dispatching', 5$v$, null, null),
    ('q_error_code', 'status, error_code, settled_at',
      $v$'failed', 'bogus', pg_catalog.now()$v$, null, null),
    ('r_observed_with_error', 'status, matched, error_code, settled_at',
      $v$'observed', true, 'provider_unavailable', pg_catalog.now()$v$, null, null),
    ('s_uncertain_without_error', 'status, settled_at', $v$'uncertain', pg_catalog.now()$v$, null, null),
    ('t_failed_interrupted', 'status, error_code, settled_at',
      $v$'failed', 'lookup_interrupted', pg_catalog.now()$v$, null, null),
    ('u_not_sent_interrupted', 'status, error_code, settled_at',
      $v$'not_sent', 'lookup_interrupted', pg_catalog.now()$v$, null, null),
    ('v_dispatching_settled', 'status, settled_at', $v$'dispatching', pg_catalog.now()$v$, null, null),
    ('w_observed_unsettled', 'status, matched', $v$'observed', false$v$, null, null),
    ('x_two_answers_one_day', 'status, matched, settled_at', $v$'observed', false, pg_catalog.now()$v$,
      'status, matched, settled_at', $v$'observed', true, pg_catalog.now()$v$),
    ('y_answer_and_dispatching', 'status, matched, settled_at', $v$'observed', false, pg_catalog.now()$v$,
      'status', $v$'dispatching'$v$),
    ('z0_unsent_then_answer', 'status, error_code, settled_at',
      $v$'not_sent', 'provider_rate_limited', pg_catalog.now()$v$,
      'status, matched, settled_at', $v$'observed', false, pg_catalog.now()$v$),
    ('z1_two_unsent', 'status, error_code, settled_at',
      $v$'not_sent', 'provider_rate_limited', pg_catalog.now()$v$,
      'status, error_code, settled_at', $v$'not_sent', 'provider_unavailable', pg_catalog.now()$v$)
    ) as cases(label, cols, vals, cols2, vals2)),
  'a_hit=ok,b_miss=ok,c_dispatching=ok,d_uncertain_interrupted=ok,e_failed=ok,f_not_sent=ok,'
  || 'g_provider=market_company_snapshots_provider_check,h_status=market_company_snapshots_status_check,'
  || 'i_observed_without_matched=market_company_snapshots_matched_check,'
  || 'j_dispatching_with_matched=market_company_snapshots_matched_check,'
  || 'k_headcount_zero=market_company_snapshots_headcount_check,'
  || 'l_headcount_over=market_company_snapshots_headcount_check,'
  || 'm_funding_negative=market_company_snapshots_funding_check,'
  || 'n_round_token=market_company_snapshots_round_token_check,'
  || 'o_miss_with_headcount=market_company_snapshots_facts_check,'
  || 'p_dispatching_with_figures=market_company_snapshots_facts_check,'
  || 'q_error_code=market_company_snapshots_error_code_check,'
  || 'r_observed_with_error=market_company_snapshots_error_status_check,'
  || 's_uncertain_without_error=market_company_snapshots_error_status_check,'
  || 't_failed_interrupted=market_company_snapshots_error_status_check,'
  || 'u_not_sent_interrupted=market_company_snapshots_error_status_check,'
  || 'v_dispatching_settled=market_company_snapshots_settled_check,'
  || 'w_observed_unsettled=market_company_snapshots_settled_check,'
  || 'x_two_answers_one_day=market_company_snapshots_company_day_key,'
  || 'y_answer_and_dispatching=market_company_snapshots_company_day_key,'
  || 'z0_unsent_then_answer=ok,z1_two_unsent=ok',
  'each check of a snapshot refuses what it names, a miss never carries a figure, and a company has one answer a day');

-- The run row's new columns and checks.
select is((select pg_catalog.string_agg(column_row.column_name || ':' || column_row.is_nullable
    || ':' || coalesce(column_row.column_default, '-'), ',' order by column_row.column_name)
  from information_schema.columns as column_row
  where column_row.table_schema = 'app' and column_row.table_name = 'market_refresh_runs'
    and column_row.column_name in ('snapshot_enqueued_at', 'snapshots_queued',
      'snapshots_cap_deferred', 'snapshot_stop_code')),
  'snapshot_enqueued_at:YES:-,snapshot_stop_code:YES:-,snapshots_cap_deferred:NO:0,snapshots_queued:NO:0',
  'the run row gains one nullable stamp, one nullable stop code and two counters that default to zero');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd,
        %s) values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 1, %s)$q$,
      cases.col, cases.val)), ',' order by cases.label)
  from (values
    ('a_queued_negative', 'snapshots_queued', '-1'),
    ('b_deferred_negative', 'snapshots_cap_deferred', '-1'),
    ('c_stop_unknown', 'snapshot_stop_code', $v$'provider_rate_limited'$v$),
    ('d_stop_credits', 'snapshot_stop_code', $v$'provider_credits_exhausted'$v$),
    ('e_stop_authentication', 'snapshot_stop_code', $v$'provider_authentication_failed'$v$),
    ('f_stop_entitlement', 'snapshot_stop_code', $v$'provider_not_entitled'$v$),
    ('g_queued', 'snapshots_queued', '3')) as cases(label, col, val)),
  'a_queued_negative=market_refresh_runs_snapshots_check,b_deferred_negative=market_refresh_runs_snapshots_check,'
  || 'c_stop_unknown=market_refresh_runs_snapshot_stop_check,d_stop_credits=ok,'
  || 'e_stop_authentication=ok,f_stop_entitlement=ok,g_queued=ok',
  'the run row refuses a negative counter and a stop code that is not a refusal of the account');

-- The job run of a company lookup: its shape and one job a company a day.
create function pg_temp.jri(p_lane text default 'bulk', p_subject text default 'market_company',
  p_trigger text default null, p_outbox boolean default true, p_attempt integer default 1,
  p_bucket text default 'date ''2020-01-01''', p_status text default 'pending',
  p_claim boolean default false, p_second text default null) returns text
language plpgsql as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      outbox_two uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason)
      values (company_id, 'jri-' || company_id::text, 'Jri', 'role_target');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_company', company_id, 'provena/market-company.refresh.requested.v1',
        '{}'::jsonb, 1, 'jri-1:' || outbox_id::text, pg_catalog.gen_random_uuid()),
        (outbox_two, 'market_company', company_id, 'provena/market-company.refresh.requested.v1',
        '{}'::jsonb, 1, 'jri-2:' || outbox_two::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
        refresh_bucket, trigger_kind, claim_token, lease_expires_at)
      values ('refresh-market-company-v1', %L, %L, company_id, %L::app.work_status, %L,
        'jri-key', '{}'::jsonb, pg_catalog.gen_random_uuid(),
        case when %L then outbox_id end, %s, %L,
        case when %L then pg_catalog.gen_random_uuid() end,
        case when %L then pg_catalog.now() + interval '10 minutes' end);
      if %L::text is not null then
        insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status,
          attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
          refresh_bucket)
        values (case %L when 'other_type' then 'other-job-v1' else 'refresh-market-company-v1' end,
          'bulk', 'market_company', company_id, 'pending', 1,
          case %L when 'same_key' then 'jri-key' else 'jri-key-two' end,
          '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_two,
          case %L when 'other_day' then date '2020-01-02' else date '2020-01-01' end);
      end if;
    end
    $d$$q$, p_lane, p_subject, p_status, p_attempt, p_outbox, p_bucket, p_trigger, p_claim, p_claim,
    p_second, p_second, p_second, p_second));
end
$function$;
grant execute on function pg_temp.jri(text, text, text, boolean, integer, text, text, boolean, text)
  to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.jri(cases.args[1],
      cases.args[2], cases.args[3], cases.args[4]::boolean, cases.args[5]::integer,
      cases.args[6], cases.args[7], cases.args[8]::boolean, cases.args[9]), ',' order by cases.label)
  from (values
    ('a_shape', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('b_lane', array['interactive', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('c_subject', array['bulk', 'company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('d_trigger', array['bulk', 'market_company', 'initial', 'true', '1', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('e_outbox', array['bulk', 'market_company', null, 'false', '1', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('f_attempt', array['bulk', 'market_company', null, 'true', '2', 'date ''2020-01-01''', 'pending', 'false', null]),
    ('g_bucket', array['bulk', 'market_company', null, 'true', '1', 'null::date', 'pending', 'false', null]),
    ('h_processing_unclaimed', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'processing', 'false', null]),
    ('i_pending_claimed', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'true', null]),
    ('j_processing_claimed', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'processing', 'true', null]),
    ('k_second_job_one_day', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', 'other_key']),
    ('l_second_job_next_day', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', 'other_day']),
    ('m_other_job_type', array['bulk', 'market_company', null, 'true', '1', 'date ''2020-01-01''', 'pending', 'false', 'other_type'])
    ) as cases(label, args)),
  'a_shape=ok,b_lane=job_runs_market_company_refresh_shape_check,c_subject=job_runs_market_company_refresh_shape_check,'
  || 'd_trigger=job_runs_market_company_refresh_shape_check,e_outbox=job_runs_market_company_refresh_shape_check,'
  || 'f_attempt=job_runs_market_company_refresh_shape_check,g_bucket=job_runs_market_company_refresh_shape_check,'
  || 'h_processing_unclaimed=job_runs_market_company_refresh_shape_check,'
  || 'i_pending_claimed=job_runs_market_company_refresh_shape_check,j_processing_claimed=ok,'
  || 'k_second_job_one_day=job_runs_market_company_refresh_day_key,l_second_job_next_day=ok,m_other_job_type=ok',
  'a lookup job has its shape, a company has one job a day, and another job type is not held to either');

-- ---------------------------------------------------------------------------
-- The daily door
-- ---------------------------------------------------------------------------

-- Seven companies. x-a and x-c were asked on earlier days, x-b never, x-e only had a lookup that
-- never reached Exa, x-d is dormant, x-q has been quiet for longer than the policy's 90 days and
-- x-r is dormant with a live signal.
select pg_temp.mc('x-a');
select pg_temp.mc('x-b');
select pg_temp.mc('x-c');
select pg_temp.mc('x-d', 'dormant');
select pg_temp.mc('x-e');
select pg_temp.mc('x-q', 'tracked', pg_temp.today() - 200);
select pg_temp.mc('x-r', 'dormant', pg_temp.today() - 50, 5);
select pg_temp.hist('x-a', pg_temp.today() - 13);
select pg_temp.hist('x-c', pg_temp.today() - 3, 'uncertain');
select pg_temp.hist('x-e', pg_temp.today() - 1, 'not_sent');

select is(pg_temp.enq(0), '{"outcome":"invalid_request","run_date":null,"queued_count":0,"cap_deferred_count":0,"has_more":false,"tracking_outcome":null,"revived_count":0,"dormanted_count":0}'::jsonb,
  'a batch of 0 is invalid');
select is(pg_temp.enq(251) ->> 'outcome', 'invalid_request', 'a batch over 250 is invalid');
select is(pg_temp.enq(null) ->> 'outcome', 'invalid_request', 'a missing batch is invalid');
select is(pg_temp.wj($q$select * from private.enqueue_market_data_refresh(1, null)$q$) ->> 'outcome',
  'invalid_request', 'a missing correlation id is invalid');
select is(pg_temp.queued() || ':' || coalesce(pg_temp.rn(), 'no run row'), '0:0:no run row',
  'and an invalid call writes no run row, job or event');

select is(pg_temp.enq(2, 901), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 2, 'cap_deferred_count', 0, 'has_more', true,
    'tracking_outcome', 'settled', 'revived_count', 1, 'dormanted_count', 1),
  'the first call settles the dormancy pass once, queues two and has more');
select is(pg_temp.jobs_for(array['x-a','x-b','x-c','x-d','x-e','x-q','x-r']), 'x-b,x-e',
  'the companies with no snapshot come first, and one with only an unsent lookup has none');
select is(pg_temp.enq(2, 902), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 2, 'cap_deferred_count', 0, 'has_more', true,
    'tracking_outcome', 'already_settled', 'revived_count', 0, 'dormanted_count', 0),
  'the second call queues two more and the pass is not run again');
select is(pg_temp.jobs_for(array['x-a','x-b','x-c','x-d','x-e','x-q','x-r']), 'x-a,x-b,x-e,x-r',
  'a revived company with no snapshot comes next, then the oldest snapshot');
select is(pg_temp.enq(2, 903), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 1, 'cap_deferred_count', 0, 'has_more', false,
    'tracking_outcome', 'already_settled', 'revived_count', 0, 'dormanted_count', 0),
  'the call that queues the last company ends the queue');
select is(pg_temp.jobs_for(array['x-a','x-b','x-c','x-d','x-e','x-q','x-r']), 'x-a,x-b,x-c,x-e,x-r',
  'a dormant company and one the pass made dormant have no job');
select is(pg_temp.rn(), '0:0:0:0:5:0:true:-', 'the run row counts five queued and is stamped');
select is(pg_temp.queued(), '5:5', 'five jobs and five events');
select is((select pg_catalog.string_agg(pg_temp.co(exa), ',' order by exa)
  from (values ('x-d'), ('x-q'), ('x-r')) as company(exa)), '0:-:-:-,0:-:-:-,0:-:-:-',
  'the pass left the companies untouched but for their status');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.exa_company_id || ':'
    || company_row.tracking_status, ',' order by company_row.exa_company_id)
  from app.market_companies as company_row
  where company_row.exa_company_id in ('x-d', 'x-q', 'x-r')$q$),
  'x-d:dormant,x-q:dormant,x-r:tracked',
  'x-q went dormant, x-r came back and x-d stayed dormant');
select is(pg_temp.enq(250) ->> 'outcome', 'already_enqueued',
  'a repeat the same day answers already_enqueued');
select is(pg_temp.enq(250), pg_catalog.jsonb_build_object('outcome', 'already_enqueued',
    'run_date', pg_temp.today(), 'queued_count', 0, 'cap_deferred_count', 0, 'has_more', false,
    'tracking_outcome', null, 'revived_count', 0, 'dormanted_count', 0),
  'and queues, defers and settles nothing');
select is(pg_temp.queued() || ':' || pg_temp.rn(), '5:5:0:0:0:0:5:0:true:-',
  'so a repeat adds no job, no event and no count');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || pg_catalog.min(job_row.workload_lane)
    || ':' || pg_catalog.min(job_row.subject_type) || ':' || pg_catalog.min(job_row.status::text)
    || ':' || pg_catalog.min(job_row.attempt_number::text) || ':'
    || (pg_catalog.count(*) filter (where job_row.refresh_bucket = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))))::text
    || ':' || (pg_catalog.count(*) filter (where job_row.input_json
      = pg_catalog.jsonb_build_object('marketCompanyId', job_row.subject_id)))::text
    || ':' || (pg_catalog.count(*) filter (where job_row.idempotency_key
      = 'market-company.refresh:' || job_row.subject_id::text || ':'
        || pg_catalog.to_char(job_row.refresh_bucket, 'YYYY-MM-DD')))::text
  from app.job_runs as job_row where job_row.job_type = 'refresh-market-company-v1'
    and job_row.refresh_bucket = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '5:bulk:market_company:pending:1:5:5:5',
  'each job is a pending bulk job of the company, for today, with the ids-only input and the day key');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':'
    || (pg_catalog.count(*) filter (where event_row.aggregate_type = 'market_company'
      and event_row.aggregate_id = job_row.subject_id
      and event_row.id = job_row.workflow_outbox_event_id
      and event_row.payload_schema_version = 1
      and event_row.correlation_id = job_row.correlation_id
      and event_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', event_row.correlation_id, 'causationId', null,
        'outboxEventId', event_row.id, 'companyId', null, 'roleId', null, 'candidacyId', null,
        'recordId', job_row.id)))::text
  from app.job_runs as job_row
  join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id
  where job_row.job_type = 'refresh-market-company-v1' and job_row.refresh_bucket
    = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$), '5:5',
  'each event is the job''s own, with exactly the eight envelope keys, a null company and the job as its record');
select is(pg_temp.q($q$select pg_catalog.string_agg(grouped.correlation || '=' || grouped.events::text,
    ',' order by grouped.correlation)
  from (select event_row.payload_json ->> 'correlationId' as correlation,
      pg_catalog.count(*) as events
    from app.outbox_events as event_row
    where event_row.idempotency_key like 'market-company.refresh.requested.v1:%'
    group by 1) as grouped$q$),
  pg_temp.tid(901)::text || '=2,' || pg_temp.tid(902)::text || '=2,' || pg_temp.tid(903)::text || '=1',
  'every call stamps its own correlation id on its events');

-- The cap bounds what is queued: 21,000 of room pays for three lookups at the 7,000 reserve.
select pg_temp.requeue();
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 21000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.enq(250, 904), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 3, 'cap_deferred_count', 2, 'has_more', false,
    'tracking_outcome', 'already_settled', 'revived_count', 0, 'dormanted_count', 0),
  'a cap that pays for three lookups queues three of the five and defers two');
select is(pg_temp.jobs_for(array['x-a','x-b','x-c','x-e','x-r']), 'x-b,x-e,x-r',
  'the three are the companies with no snapshot');
select is(pg_temp.rn(), '0:0:0:0:3:2:true:-', 'the run row counts three queued and two deferred');
select pg_temp.requeue();
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 21000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.enq(2, 905) ->> 'has_more', 'true', 'two of a batch of two that the cap could pay for more of have more');
select is(pg_temp.enq(2, 906), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 1, 'cap_deferred_count', 2, 'has_more', false,
    'tracking_outcome', 'already_settled', 'revived_count', 0, 'dormanted_count', 0),
  'the jobs already queued hold room, so the next call queues the one the cap still pays for and defers two');
select is(pg_temp.rn(), '0:0:0:0:3:2:true:-', 'and the counts are the same as in one call');
select pg_temp.requeue();
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 6999
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.enq(250, 907), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'queued_count', 0, 'cap_deferred_count', 5, 'has_more', false,
    'tracking_outcome', 'already_settled', 'revived_count', 0, 'dormanted_count', 0),
  'a cap below one lookup queues none and defers every company');
select pg_temp.requeue();

-- ---------------------------------------------------------------------------
-- Claiming a company's job
-- ---------------------------------------------------------------------------

select pg_temp.mc('c-1', 'tracked', null, null, 'Claim One', 'claim-one.example.test', 3);
select pg_temp.mc('c-long', 'tracked', null, null, pg_catalog.repeat('N', 300), 'long.example.test');
select pg_temp.mc('c-bare');
select pg_temp.mc('c-stale');
select pg_temp.mc('c-other');
select pg_temp.mc('c-unclaimed');
select pg_temp.mc('c-lapsed');
create temporary table sn_jobs (label text primary key, job_id uuid not null) on commit drop;
grant all on sn_jobs to public;
create function pg_temp.mj(p_label text, p_exa text default null, p_day date default null)
returns uuid language plpgsql as $function$
declare created uuid;
begin
  created := pg_temp.job(coalesce(p_exa, p_label), p_day);
  insert into sn_jobs (label, job_id) values (p_label, created);
  return created;
end
$function$;
create function pg_temp.j(p_label text) returns uuid language sql as $function$
  select job_id from sn_jobs where label = p_label
$function$;
grant execute on function pg_temp.mj(text, text, date), pg_temp.j(text) to public;

select is(pg_temp.wj($q$select * from private.claim_market_company_refresh(null)$q$) ->> 'outcome',
  'not_found', 'a missing job id is not found');
select is(pg_temp.clm(pg_temp.tid(5000)) ->> 'outcome', 'not_found', 'an unknown job is not found');
select pg_temp.x(pg_catalog.format($q$insert into app.job_runs (id, job_type, workload_lane,
    subject_type, subject_id, status, attempt_number, idempotency_key, input_json, correlation_id)
  values (%L, 'other-job-v1', 'bulk', 'market_company', %L, 'pending', 1, 'other-key', '{}'::jsonb,
    pg_catalog.gen_random_uuid())$q$, pg_temp.tid(5001), pg_temp.mid('c-other')));
select is(pg_temp.clm(pg_temp.tid(5001)) ->> 'outcome', 'not_found',
  'a job of another type is not found');
select pg_temp.mj('c-stale');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set status = 'succeeded',
    completed_at = pg_catalog.now() where id = %L$q$, pg_temp.j('c-stale')));
select is(pg_temp.clm(pg_temp.j('c-stale')) ->> 'outcome', 'stale',
  'a job that has ended is stale');

select pg_temp.mj('c-1');
select is(pg_temp.clm(pg_temp.j('c-1')) - 'claim_token' - 'lease_expires_at',
  pg_catalog.jsonb_build_object('outcome', 'claimed',
    'market_company_id', pg_temp.mid('c-1'), 'exa_company_id', 'c-1',
    'query_text', 'Claim One claim-one.example.test', 'refresh_bucket', pg_temp.today()),
  'a claim answers the company, its Exa id, the text sent to Exa and the day');
select is(pg_temp.js(pg_temp.j('c-1')) || ':' || pg_temp.q(pg_catalog.format(
    $q$select job_row.execution_attempt_count::text || ':' || (job_row.lease_expires_at
      = pg_catalog.transaction_timestamp() + interval '660 seconds')::text
      from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.j('c-1'))),
  'processing:-:-:true:1:true', 'the job is processing under a lease of 660 seconds');
select is(pg_temp.clm(pg_temp.j('c-1')), pg_catalog.jsonb_build_object('outcome', 'busy',
    'claim_token', null, 'market_company_id', null, 'exa_company_id', null, 'query_text', null,
    'refresh_bucket', null, 'lease_expires_at', pg_temp.q(pg_catalog.format(
      $q$select pg_catalog.to_jsonb(job_row.lease_expires_at)::text from app.job_runs as job_row
      where job_row.id = %L$q$, pg_temp.j('c-1')))::jsonb),
  'a second claim under a live lease is busy and answers when the lease ends');
select pg_temp.mj('c-long');
select is(pg_temp.clm(pg_temp.j('c-long')) ->> 'query_text',
  pg_catalog.repeat('N', 200), 'the text sent to Exa is cut at 200 characters');
select pg_temp.mj('c-bare');
select is(pg_temp.clm(pg_temp.j('c-bare')) ->> 'query_text', 'Name of c-bare',
  'a company with no website is looked up by its name alone');
select pg_temp.lapse(pg_temp.j('c-bare'));
select is(pg_temp.q(pg_catalog.format($q$select job_row.claim_token::text
    from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.j('c-bare')))
  = pg_temp.tok(pg_temp.j('c-bare'))::text, true, 'the lapsed claim still holds its token');
select is(pg_temp.clm(pg_temp.j('c-bare')) ->> 'outcome', 'claimed',
  'a claim whose lease lapsed is claimed again');
select is(pg_temp.q(pg_catalog.format($q$select job_row.execution_attempt_count::text || ':'
    || (job_row.claim_token = %L)::text from app.job_runs as job_row where job_row.id = %L$q$,
    pg_temp.tok(pg_temp.j('c-bare')), pg_temp.j('c-bare'))), '2:true',
  'under a new token, and it counts a second attempt');

-- ---------------------------------------------------------------------------
-- Begin: the one door between the shared Exa gate and the provider
-- ---------------------------------------------------------------------------

select is(pg_temp.wj($q$select * from private.begin_market_company_refresh(null, null)$q$) ->> 'outcome',
  'invalid_request', 'begin refuses a missing job and token');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_company_refresh(%L, null)$q$,
    pg_temp.j('c-1'))) ->> 'outcome', 'invalid_request', 'and a missing token');
select is(pg_temp.bgn(pg_temp.j('c-1'), pg_temp.tid(7001)) ->> 'outcome', 'stale',
  'a token that is not the claim''s is stale');
select pg_temp.mj('c-unclaimed');
select is(pg_temp.bgn(pg_temp.j('c-unclaimed'), pg_temp.tid(7002)) ->> 'outcome', 'stale',
  'a job nobody claimed is stale');
select pg_temp.mj('c-lapsed');
select pg_temp.clm(pg_temp.j('c-lapsed'));
select pg_temp.lapse(pg_temp.j('c-lapsed'));
select is(pg_temp.bgn(pg_temp.j('c-lapsed')) ->> 'outcome', 'stale',
  'and so is a claim whose lease lapsed');
select is(pg_temp.ss(pg_temp.j('c-1')) || ':' || pg_temp.rs(pg_temp.j('c-1')) || ':' || pg_temp.rn(),
  'none:none:0:0:0:0:0:0:false:-', 'none of them wrote a row or a reservation');

select is(pg_temp.bgn(pg_temp.j('c-1')) ->> 'outcome', 'admitted', 'begin admits the lookup');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.market_company_snapshots as snapshot_row
    where snapshot_row.id = %L and snapshot_row.job_run_id = %L$q$, pg_temp.sid(pg_temp.j('c-1')),
    pg_temp.j('c-1'))), '1', 'and answers the id of the snapshot it wrote');
select is(pg_temp.ss(pg_temp.j('c-1')), 'dispatching:-:-:-:-:-:-:false',
  'the snapshot is dispatching with no answer and no settle time');
select is(pg_temp.rs(pg_temp.j('c-1')), 'reserved:7000:-:-:true',
  'its reservation holds the 7,000 reserve under the row''s own key, for the lookup and the company');
select is(pg_temp.q(pg_catalog.format($q$select (snapshot_row.snapshot_on
    = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))::text
    || ':' || snapshot_row.provider || ':' || (snapshot_row.market_company_id = %L)::text
    from app.market_company_snapshots as snapshot_row where snapshot_row.id = %L$q$,
    pg_temp.mid('c-1'), pg_temp.sid(pg_temp.j('c-1')))), 'true:exa:true',
  'the snapshot is for today, from Exa, for the job''s company');
select is(pg_temp.rn() || ':' || pg_temp.ledger()::text, '7000:0:1:0:0:0:false:-:true',
  'the day''s run row holds the 7,000 and counts one admitted');
select is(pg_temp.bgn(pg_temp.j('c-1')) ->> 'outcome', 'already_dispatched',
  'a second begin of the same company and day is already dispatched');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from
    app.market_company_snapshots as snapshot_row where snapshot_row.job_run_id = %L$q$,
    pg_temp.j('c-1'))) || ':' || pg_temp.rn(), '1:7000:0:1:0:0:0:false:-',
  'and it wrote no row and held nothing more');
select is(pg_temp.js(pg_temp.j('c-1')), 'processing:-:-:true',
  'the job is still held while its lookup is in flight');

-- A cap that cannot pay for one more lookup: no row, no reservation, the job ends and the
-- company is counted as deferred. Hitting the cap exactly is admitted.
select pg_temp.mc('c-cap');
select pg_temp.mj('c-cap');
select pg_temp.clm(pg_temp.j('c-cap'));
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 13999
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.bgn(pg_temp.j('c-cap')), '{"outcome":"cap_reached","snapshot_id":null}'::jsonb,
  'a cap that leaves room for 6,999 refuses the lookup');
select is(pg_temp.js(pg_temp.j('c-cap')) || ':' || pg_temp.ss(pg_temp.j('c-cap')) || ':'
  || pg_temp.rs(pg_temp.j('c-cap')), 'failed:cap_reached:cap_reached:false:none:none',
  'the job ends cap_reached, releasing its claim, with no row and no reservation');
select is(pg_temp.rn() || ':' || pg_temp.ledger()::text, '7000:0:1:0:0:1:false:-:true',
  'and the day counts one deferred and holds the same 7,000');
select pg_temp.mc('c-edge');
select pg_temp.mj('c-edge');
select pg_temp.clm(pg_temp.j('c-edge'));
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 14000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.bgn(pg_temp.j('c-edge')) ->> 'outcome', 'admitted',
  'a cap with room for exactly one lookup admits it');
select is(pg_temp.rn() || ':' || pg_temp.ledger()::text, '14000:0:2:0:0:1:false:-:true',
  'and the day is full');
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 50000000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- A job that is not begun on its own day expires and counts against the day it was queued for.
select pg_temp.mc('c-exp');
select pg_temp.runrow(pg_temp.today() - 1);
select pg_temp.mj('c-exp', 'c-exp', pg_temp.today() - 1);
select pg_temp.clm(pg_temp.j('c-exp'));
select is(pg_temp.bgn(pg_temp.j('c-exp')), '{"outcome":"expired","snapshot_id":null}'::jsonb,
  'a job queued for yesterday expires');
select is(pg_temp.js(pg_temp.j('c-exp')) || ':' || pg_temp.ss(pg_temp.j('c-exp')) || ':'
  || pg_temp.q(pg_catalog.format($q$select run_row.snapshots_cap_deferred::text
    from app.market_refresh_runs as run_row where run_row.run_date = %L$q$,
    pg_temp.today() - 1)) || ':' || pg_temp.rn(),
  'failed:expired:expired:false:none:1:14000:0:2:0:0:1:false:-',
  'it ends expired with no row, and is deferred on yesterday''s run row, not today''s');

-- A day the provider refused the account on ends the job with no lookup.
select pg_temp.mc('c-refused');
select pg_temp.mj('c-refused');
select pg_temp.clm(pg_temp.j('c-refused'));
select pg_temp.x($q$update app.market_refresh_runs set snapshot_stop_code = 'provider_credits_exhausted'
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.bgn(pg_temp.j('c-refused')), '{"outcome":"provider_refused_today","snapshot_id":null}'::jsonb,
  'a day whose lookups the provider refused refuses the next');
select is(pg_temp.js(pg_temp.j('c-refused')) || ':' || pg_temp.ss(pg_temp.j('c-refused')) || ':'
  || pg_temp.rn(), 'failed:provider_refused_today:provider_refused_today:false:none:14000:0:2:0:0:1:false:provider_credits_exhausted',
  'the job ends with no row and nothing held');
select pg_temp.x($q$update app.market_refresh_runs set snapshot_stop_code = null
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- A lookup a crash left dispatching is settled by the next claim and never sent again.
select pg_temp.mc('c-crash', 'tracked', null, null, null, null, 4);
select pg_temp.mj('c-crash');
select pg_temp.clm(pg_temp.j('c-crash'));
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 50000000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.bgn(pg_temp.j('c-crash')) ->> 'outcome', 'admitted', 'a lookup is dispatching');
select pg_temp.lapse(pg_temp.j('c-crash'));
select is(pg_temp.clm(pg_temp.j('c-crash')), '{"outcome":"interrupted","claim_token":null,"lease_expires_at":null,"market_company_id":null,"exa_company_id":null,"query_text":null,"refresh_bucket":null}'::jsonb,
  'the claim after a lapsed lease answers interrupted and hands nothing out');
select is(pg_temp.js(pg_temp.j('c-crash')) || ':' || pg_temp.ss(pg_temp.j('c-crash')) || ':'
  || pg_temp.rs(pg_temp.j('c-crash')),
  'failed:lookup_interrupted:lookup_interrupted:false:uncertain:-:-:-:-:-:lookup_interrupted:true:settled:7000:7000:false:true',
  'the job ends lookup_interrupted, the row is uncertain and the reservation is charged the reserve unreported');
select is(pg_temp.co('c-crash') || ':' || pg_temp.ledger()::text, '4:-:-:-:true',
  'no miss is counted, and the ledger still adds up');
select is(pg_temp.clm(pg_temp.j('c-crash')) ->> 'outcome', 'stale', 'the job is not claimed again');

-- ---------------------------------------------------------------------------
-- Complete: recording what the paid lookup answered
-- ---------------------------------------------------------------------------

-- c-1 has its lookup dispatching, with three misses behind it. Every refusal leaves it so.
select pg_temp.mc('c-sibling');
select pg_temp.mc('c-three-misses', 'tracked', null, null, null, null, 3);
select is((select pg_catalog.string_agg(cases.label || '=' || cases.outcome, ',' order by cases.label)
  from (values
    ('a_observed_without_matched', pg_temp.cmp(pg_temp.j('c-1'), 'observed', p_matched => null)),
    ('b_observed_with_error', pg_temp.cmp(pg_temp.j('c-1'), 'observed', p_error => 'provider_unavailable')),
    ('c_uncertain_with_matched', pg_temp.cmp(pg_temp.j('c-1'), 'uncertain', p_matched => false, p_error => 'provider_timeout')),
    ('d_uncertain_without_error', pg_temp.cmp(pg_temp.j('c-1'), 'uncertain', p_matched => null)),
    ('e_failed_interrupted', pg_temp.cmp(pg_temp.j('c-1'), 'failed', p_matched => null, p_error => 'lookup_interrupted')),
    ('f_unknown_error', pg_temp.cmp(pg_temp.j('c-1'), 'failed', p_matched => null, p_error => 'bogus')),
    ('g_unknown_status', pg_temp.cmp(pg_temp.j('c-1'), 'bogus', p_matched => null, p_error => 'provider_timeout')),
    ('h_release_of_an_answer', pg_temp.cmp(pg_temp.j('c-1'), 'observed', p_release => true)),
    ('i_unsent_with_cost', pg_temp.cmp(pg_temp.j('c-1'), 'not_sent', p_matched => null, p_error => 'provider_rate_limited', p_cost => 7000, p_reported => false)),
    ('j_unsent_reported', pg_temp.cmp(pg_temp.j('c-1'), 'not_sent', p_matched => null, p_error => 'provider_rate_limited', p_cost => 0, p_reported => true)),
    ('k_negative_cost', pg_temp.cmp(pg_temp.j('c-1'), p_cost => -1)),
    ('l_huge_cost', pg_temp.cmp(pg_temp.j('c-1'), p_cost => 1000000001)),
    ('m_cost_unreported_unknown', pg_temp.cmp(pg_temp.j('c-1'), p_reported => null)),
    ('n_zero_headcount', pg_temp.cmp(pg_temp.j('c-1'), p_matched => true, p_headcount => 0)),
    ('o_negative_headcount', pg_temp.cmp(pg_temp.j('c-1'), p_matched => true, p_headcount => -1)),
    ('p_huge_headcount', pg_temp.cmp(pg_temp.j('c-1'), p_matched => true, p_headcount => 10000001)),
    ('q_negative_funding', pg_temp.cmp(pg_temp.j('c-1'), p_matched => true, p_funding => -1)),
    ('r_round_that_is_no_token', pg_temp.cmp(pg_temp.j('c-1'), p_matched => true, p_round => 'Series A')),
    ('s_miss_with_headcount', pg_temp.cmp(pg_temp.j('c-1'), p_matched => false, p_headcount => 5)),
    ('t_miss_with_round_day', pg_temp.cmp(pg_temp.j('c-1'), p_matched => false, p_round_on => date '2026-01-01')),
    ('u_snapshot_of_another_job', pg_temp.cmp(pg_temp.j('c-1'), p_snapshot => pg_temp.sid(pg_temp.j('c-edge')))),
    ('v_unknown_snapshot', pg_temp.cmp(pg_temp.j('c-1'), p_snapshot => pg_temp.tid(5002))),
    ('w_unknown_job', pg_temp.cmp(pg_temp.tid(5000), p_token => pg_temp.tid(5003), p_snapshot => pg_temp.tid(5004)))
    ) as cases(label, outcome)),
  'a_observed_without_matched=invalid_request,b_observed_with_error=invalid_request,c_uncertain_with_matched=invalid_request,'
  || 'd_uncertain_without_error=invalid_request,e_failed_interrupted=invalid_request,f_unknown_error=invalid_request,'
  || 'g_unknown_status=invalid_request,h_release_of_an_answer=invalid_request,i_unsent_with_cost=invalid_request,'
  || 'j_unsent_reported=invalid_request,k_negative_cost=invalid_request,l_huge_cost=invalid_request,'
  || 'm_cost_unreported_unknown=invalid_request,n_zero_headcount=invalid_request,o_negative_headcount=invalid_request,'
  || 'p_huge_headcount=invalid_request,q_negative_funding=invalid_request,r_round_that_is_no_token=invalid_request,'
  || 's_miss_with_headcount=invalid_request,t_miss_with_round_day=invalid_request,u_snapshot_of_another_job=invalid_request,'
  || 'v_unknown_snapshot=invalid_request,w_unknown_job=not_found',
  'every inconsistent answer is refused, and an unknown job is not found');
select is(pg_temp.ss(pg_temp.j('c-1')) || ':' || pg_temp.rs(pg_temp.j('c-1')) || ':'
  || pg_temp.js(pg_temp.j('c-1')) || ':' || pg_temp.rn() || ':' || pg_temp.co('c-1'),
  'dispatching:-:-:-:-:-:-:false:reserved:7000:-:-:true:processing:-:-:true:14000:7000:3:1:0:1:false:-:3:-:-:-',
  'and none of them touched the row, the reservation, the job, the day or the company');

-- An observed answer with the company: its figures, its cost, the company's latest figures, the
-- misses reset, one exa point and a successful job.
select is(pg_temp.cmp(pg_temp.j('c-1'), 'observed', p_matched => true, p_headcount => 120,
    p_funding => 5000000, p_round => 'series_b', p_round_on => date '2026-06-01', p_cost => 6500,
    p_reported => true), 'recorded', 'an answer with the company is recorded');
select is(pg_temp.ss(pg_temp.j('c-1')), 'observed:true:120:5000000:series_b:2026-06-01:-:true',
  'the snapshot holds the figures');
select is(pg_temp.rs(pg_temp.j('c-1')), 'settled:7000:6500:true:true',
  'its reservation is settled at the cost Exa reported, below the reserve');
select is(pg_temp.co('c-1'), '0:120:series_b:' || pg_temp.today()::text,
  'the company has its latest headcount, stage and day, and no misses');
select is(pg_temp.pt('c-1'), 'exa:' || pg_temp.today()::text || ':120:true:false',
  'one exa point names the snapshot, not a fetch');
select is(pg_temp.js(pg_temp.j('c-1')), 'succeeded:-:observed:false',
  'the job succeeded with the observed result and released its claim');
select is(pg_temp.rn() || ':' || pg_temp.ledger()::text, '7000:13500:3:2:0:1:false:-:true',
  'and the day replaced the hold with the cost: 6,500 and the interrupted 7,000, with c-edge''s hold left');
select is(pg_temp.cmp(pg_temp.j('c-1'), 'observed', p_matched => true, p_headcount => 120),
  'unchanged', 'a repeat of the record is unchanged');
select is(pg_temp.rn() || ':' || pg_temp.co('c-1') || ':' || pg_temp.pt('c-1'),
  '7000:13500:3:2:0:1:false:-:0:120:series_b:' || pg_temp.today()::text || ':exa:'
    || pg_temp.today()::text || ':120:true:false',
  'and it charged nothing, counted nothing and added no point');

-- A figure the answer does not carry keeps its earlier value, and no point is written without a
-- headcount.
select pg_temp.mc('c-keep', 'tracked', null, null, null, null, 2);
select pg_temp.x(pg_catalog.format($q$update app.market_companies set latest_headcount = 50,
    latest_stage = 'seed', latest_snapshot_on = %L where exa_company_id = 'c-keep'$q$,
    pg_temp.today() - 5));
select pg_temp.mj('c-keep');
select pg_temp.clm(pg_temp.j('c-keep'));
select pg_temp.bgn(pg_temp.j('c-keep'));
select is(pg_temp.cmp(pg_temp.j('c-keep'), 'observed', p_matched => true, p_funding => 1000),
  'recorded', 'an answer with the company and a funding total alone is recorded');
select is(pg_temp.co('c-keep') || ':' || pg_temp.pt('c-keep'),
  '0:50:seed:' || pg_temp.today()::text || ':none',
  'the company keeps its headcount and stage, gets today as its latest day, and gets no point');
select is(pg_temp.js(pg_temp.j('c-keep')), 'succeeded:-:observed:false', 'and the job succeeded');

-- A miss counts one against the company, to at most 32767, and changes nothing else.
select pg_temp.mc('c-miss', 'tracked', null, null, null, null, 2);
select pg_temp.mj('c-miss');
select pg_temp.clm(pg_temp.j('c-miss'));
select pg_temp.bgn(pg_temp.j('c-miss'));
select is(pg_temp.cmp(pg_temp.j('c-miss')), 'recorded', 'a miss is recorded');
select is(pg_temp.ss(pg_temp.j('c-miss')), 'observed:false:-:-:-:-:-:true',
  'the snapshot is a miss with no figure');
select is(pg_temp.co('c-miss') || ':' || pg_temp.pt('c-miss') || ':' || pg_temp.rs(pg_temp.j('c-miss')),
  '3:-:-:-:none:settled:7000:7000:true:true',
  'one more miss, no latest figure, no point, and the reported cost');
select is(pg_temp.js(pg_temp.j('c-miss')), 'succeeded:-:not_matched:false',
  'the job succeeded with the not matched result');
select pg_temp.mc('c-max', 'tracked', null, null, null, null, 32767);
select pg_temp.mj('c-max');
select pg_temp.clm(pg_temp.j('c-max'));
select pg_temp.bgn(pg_temp.j('c-max'));
select pg_temp.cmp(pg_temp.j('c-max'));
select is(pg_temp.co('c-max'), '32767:-:-:-', 'the count of misses stops at 32767');

-- An answer nobody can read is charged the reserve when no cost is reported, and counts no miss.
select pg_temp.mc('c-unknown', 'tracked', null, null, null, null, 1);
select pg_temp.mj('c-unknown');
select pg_temp.clm(pg_temp.j('c-unknown'));
select pg_temp.bgn(pg_temp.j('c-unknown'));
select is(pg_temp.cmp(pg_temp.j('c-unknown'), 'uncertain', p_matched => null, p_reported => false,
    p_error => 'provider_timeout'), 'recorded', 'an unknown answer is recorded');
select is(pg_temp.ss(pg_temp.j('c-unknown')) || ':' || pg_temp.rs(pg_temp.j('c-unknown')) || ':'
  || pg_temp.js(pg_temp.j('c-unknown')) || ':' || pg_temp.co('c-unknown'),
  'uncertain:-:-:-:-:-:provider_timeout:true:settled:7000:7000:false:true:failed:uncertain:uncertain:false:1:-:-:-',
  'the row is uncertain, the reserve is charged unreported, the job fails and no miss is counted');
-- An error after the call was sent with no cost reported is charged nothing.
select pg_temp.mc('c-failed');
select pg_temp.mj('c-failed');
select pg_temp.clm(pg_temp.j('c-failed'));
select pg_temp.bgn(pg_temp.j('c-failed'));
select is(pg_temp.cmp(pg_temp.j('c-failed'), 'failed', p_matched => null, p_cost => 0,
    p_reported => false, p_error => 'provider_response_malformed'), 'recorded',
  'an error after the call was sent is recorded');
select is(pg_temp.ss(pg_temp.j('c-failed')) || ':' || pg_temp.rs(pg_temp.j('c-failed')) || ':'
  || pg_temp.js(pg_temp.j('c-failed')) || ':' || pg_temp.co('c-failed'),
  'failed:-:-:-:-:-:provider_response_malformed:true:settled:7000:0:false:true:failed:provider_failed:provider_failed:false:0:-:-:-',
  'the row failed, the reserve was freed at no cost, the job failed and no miss is counted');
select is(pg_temp.ledger(), true, 'and the day still adds up');

-- A lookup that never reached Exa gives the hold back, and the job goes back to pending for
-- another round, with another snapshot for the same day.
select pg_temp.mc('c-retry');
select pg_temp.mj('c-retry');
select pg_temp.clm(pg_temp.j('c-retry'));
select pg_temp.bgn(pg_temp.j('c-retry'));
select is(pg_temp.rn(), '14000:41500:9:7:0:1:false:-',
  'the day holds c-edge and c-retry and has settled seven lookups for 41,500');
select is(pg_temp.cmp(pg_temp.j('c-retry'), 'not_sent', p_matched => null, p_cost => 0,
    p_reported => false, p_error => 'provider_rate_limited', p_release => true), 'released',
  'a rate limited lookup is released');
select is(pg_temp.ss(pg_temp.j('c-retry')) || ':' || pg_temp.rs(pg_temp.j('c-retry')) || ':'
  || pg_temp.js(pg_temp.j('c-retry')), 'not_sent:-:-:-:-:-:provider_rate_limited:true:not_sent:7000:0:false:true:pending:-:-:false',
  'the row is not sent, the reservation is given back, and the job is pending with no claim');
select is(pg_temp.ledger(), true, 'and the day adds up');
select is(pg_temp.clm(pg_temp.j('c-retry')) ->> 'outcome', 'claimed', 'the job is claimed again');
select is(pg_temp.bgn(pg_temp.j('c-retry')) ->> 'outcome', 'admitted',
  'and begins again, because the first row was never sent');
select is(pg_temp.cmp(pg_temp.j('c-retry')), 'recorded', 'the second lookup is recorded');
select is(pg_temp.ss(pg_temp.j('c-retry')),
  'not_sent:-:-:-:-:-:provider_rate_limited:true,observed:false:-:-:-:-:-:true',
  'the company has the unsent row and one answer for the day');
select is(pg_temp.ledger(), true, 'and the day still adds up');

-- A call that never reached Exa and cannot be retried ends the job with the code that stopped it.
select pg_temp.mc('c-unconfigured');
select pg_temp.mj('c-unconfigured');
select pg_temp.clm(pg_temp.j('c-unconfigured'));
select pg_temp.bgn(pg_temp.j('c-unconfigured'));
select is(pg_temp.cmp(pg_temp.j('c-unconfigured'), 'not_sent', p_matched => null, p_cost => 0,
    p_reported => false, p_error => 'provider_not_configured'), 'recorded',
  'a lookup that could not be sent is recorded');
select is(pg_temp.js(pg_temp.j('c-unconfigured')), 'failed:provider_not_configured:provider_not_configured:false',
  'the job ends with the code');
select pg_temp.mc('c-oddcode');
select pg_temp.mj('c-oddcode');
select pg_temp.clm(pg_temp.j('c-oddcode'));
select pg_temp.bgn(pg_temp.j('c-oddcode'));
select pg_temp.cmp(pg_temp.j('c-oddcode'), 'not_sent', p_matched => null, p_cost => 0,
  p_reported => false, p_error => 'provider_invalid_request');
select is(pg_temp.js(pg_temp.j('c-oddcode')), 'failed:provider_unavailable:provider_unavailable:false',
  'a code that names no refusal, rate limit or missing key reads as unavailable');

-- The first refusal of the account stops the rest of the day's lookups.
select pg_temp.mc('c-refusal-one');
select pg_temp.mc('c-refusal-two');
select pg_temp.mc('c-refusal-three');
select pg_temp.mj('c-refusal-one');
select pg_temp.mj('c-refusal-two');
select pg_temp.mj('c-refusal-three');
select pg_temp.clm(pg_temp.j('c-refusal-one'));
select pg_temp.bgn(pg_temp.j('c-refusal-one'));
select pg_temp.clm(pg_temp.j('c-refusal-two'));
select pg_temp.bgn(pg_temp.j('c-refusal-two'));
select is(pg_temp.cmp(pg_temp.j('c-refusal-one'), 'not_sent', p_matched => null, p_cost => 0,
    p_reported => false, p_error => 'provider_credits_exhausted'), 'recorded',
  'a lookup the provider refused is recorded');
select is(pg_temp.js(pg_temp.j('c-refusal-one')), 'failed:provider_credits_exhausted:provider_credits_exhausted:false',
  'the job ends with the refusal');
select is(substring(pg_temp.rn() from '[^:]*$'), 'provider_credits_exhausted',
  'and the day is stopped with it');
select is(pg_temp.cmp(pg_temp.j('c-refusal-two'), 'not_sent', p_matched => null, p_cost => 0,
    p_reported => false, p_error => 'provider_authentication_failed'), 'recorded',
  'a lookup already in flight when the first was refused is recorded too');
select is(substring(pg_temp.rn() from '[^:]*$'), 'provider_credits_exhausted',
  'and the first refusal stays the stop code');
select pg_temp.clm(pg_temp.j('c-refusal-three'));
select is(pg_temp.bgn(pg_temp.j('c-refusal-three')) ->> 'outcome', 'provider_refused_today',
  'a job that begins after it makes no lookup');
select is(pg_temp.ss(pg_temp.j('c-refusal-three')) || ':' || pg_temp.ledger()::text, 'none:true',
  'and writes no row');
select pg_temp.x($q$update app.market_refresh_runs set snapshot_stop_code = null
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- A late complete after the interrupting claim charges nothing a second time.
select is(pg_temp.cmp(pg_temp.j('c-crash'), p_snapshot => (select snapshot_id from sn_snaps
    where job_id = pg_temp.j('c-crash')), p_token => pg_temp.tid(5005)), 'unchanged',
  'an answer that arrives after the claim interrupted the lookup is unchanged');
select is(pg_temp.ss(pg_temp.j('c-crash')) || ':' || pg_temp.rs(pg_temp.j('c-crash')) || ':'
  || pg_temp.co('c-crash') || ':' || pg_temp.ledger()::text,
  'uncertain:-:-:-:-:-:lookup_interrupted:true:settled:7000:7000:false:true:4:-:-:-:true',
  'the row, the reservation, the misses and the day are as the interrupt left them');

-- An answer whose claim lapsed is recorded, and the job is finished by the next claim.
select pg_temp.mc('c-late');
select pg_temp.mj('c-late');
select pg_temp.clm(pg_temp.j('c-late'));
select pg_temp.bgn(pg_temp.j('c-late'));
select pg_temp.lapse(pg_temp.j('c-late'));
select is(pg_temp.cmp(pg_temp.j('c-late')), 'stale',
  'an answer under a lapsed claim is recorded and answers stale');
select is(pg_temp.ss(pg_temp.j('c-late')) || ':' || pg_temp.rs(pg_temp.j('c-late')) || ':'
  || pg_temp.js(pg_temp.j('c-late')) || ':' || pg_temp.co('c-late'),
  'observed:false:-:-:-:-:-:true:settled:7000:7000:true:true:processing:-:-:true:1:-:-:-',
  'the paid answer is kept, and the job waits for a claim to finish it');
select is(pg_temp.clm(pg_temp.j('c-late')) ->> 'outcome', 'claimed',
  'the next claim finds no lookup in flight and claims the job');
select is(pg_temp.bgn(pg_temp.j('c-late')) ->> 'outcome', 'already_dispatched',
  'begin finds the answer and sends nothing');
select is(pg_temp.js(pg_temp.j('c-late')) || ':' || pg_temp.rn() || ':' || pg_temp.ledger()::text,
  'succeeded:-:not_matched:false:7000:55500:15:9:0:1:false:-:true',
  'and ends the job with the answer''s result, charging nothing again');
-- A wrong token with a live claim records the answer and leaves the job to its claimant.
select pg_temp.mc('c-token');
select pg_temp.mj('c-token');
select pg_temp.clm(pg_temp.j('c-token'));
select pg_temp.bgn(pg_temp.j('c-token'));
select is(pg_temp.cmp(pg_temp.j('c-token'), p_token => pg_temp.tid(5006)), 'stale',
  'an answer under another token is recorded and answers stale');
select is(pg_temp.ss(pg_temp.j('c-token')) || ':' || pg_temp.js(pg_temp.j('c-token')),
  'observed:false:-:-:-:-:-:true:processing:-:-:true',
  'the answer is kept and the claimant keeps its job');

-- ---------------------------------------------------------------------------
-- Fail: ending or releasing a job that sent no lookup
-- ---------------------------------------------------------------------------

select pg_temp.mc('f-1');
select pg_temp.mc('f-2');
select pg_temp.mc('f-3');
select pg_temp.mc('f-4');
select pg_temp.mc('f-5');
select pg_temp.mc('f-6');
select pg_temp.mj('f-1');
select pg_temp.mj('f-2');
select pg_temp.mj('f-3');
select pg_temp.mj('f-4');
select pg_temp.mj('f-5');
select pg_temp.mj('f-6');
select pg_temp.clm(pg_temp.j('f-1'));
select pg_temp.clm(pg_temp.j('f-2'));
select pg_temp.clm(pg_temp.j('f-3'));
select pg_temp.clm(pg_temp.j('f-4'));
select pg_temp.clm(pg_temp.j('f-5'));
select pg_temp.clm(pg_temp.j('f-6'));
select is(pg_temp.rn() || ':' || pg_temp.ledger()::text, '7000:62500:16:10:0:1:false:-:true',
  'the day before the jobs that sent nothing');
select is((select pg_catalog.string_agg(cases.label || '=' || cases.outcome, ',' order by cases.label)
  from (values
    ('a_gate_code_not_allowed', pg_temp.fl(pg_temp.j('f-1'), 'cap_reached')),
    ('b_no_code_and_no_release', pg_temp.fl(pg_temp.j('f-1'), null)),
    ('c_code_with_release', pg_temp.fl(pg_temp.j('f-1'), 'gate_unavailable', true)),
    ('d_unknown_code', pg_temp.fl(pg_temp.j('f-1'), 'bogus')),
    ('e_answer_code', pg_temp.fl(pg_temp.j('f-1'), 'observed')),
    ('f_wrong_token', pg_temp.fl(pg_temp.j('f-1'), 'gate_unavailable', false, pg_temp.tid(5007))),
    ('g_unknown_job', pg_temp.fl(pg_temp.tid(5000), 'gate_unavailable', false, pg_temp.tid(5008)))
    ) as cases(label, outcome)),
  'a_gate_code_not_allowed=invalid_request,b_no_code_and_no_release=invalid_request,c_code_with_release=invalid_request,'
  || 'd_unknown_code=invalid_request,e_answer_code=invalid_request,f_wrong_token=stale,g_unknown_job=not_found',
  'a job is ended only with a code the worker owns, released with none, and only by its claimant');
select is(pg_temp.js(pg_temp.j('f-1')), 'processing:-:-:true', 'and a refusal leaves the job held');
select is((select pg_catalog.string_agg(cases.label || '=' || cases.outcome, ',' order by cases.label)
  from (values
    ('a_configuration', pg_temp.fl(pg_temp.j('f-1'), 'configuration_unavailable')),
    ('b_query', pg_temp.fl(pg_temp.j('f-2'), 'query_refused')),
    ('c_gate', pg_temp.fl(pg_temp.j('f-3'), 'gate_unavailable')),
    ('d_busy', pg_temp.fl(pg_temp.j('f-4'), 'provider_rate_limited'))
    ) as cases(label, outcome)),
  'a_configuration=ended,b_query=ended,c_gate=ended,d_busy=ended',
  'the four codes end a job');
select is((select pg_catalog.string_agg(pg_temp.js(pg_temp.j(label)), ',' order by label)
  from (values ('f-1'), ('f-2'), ('f-3'), ('f-4')) as jobs(label)),
  'failed:configuration_unavailable:configuration_unavailable:false,failed:query_refused:query_refused:false,'
  || 'failed:gate_unavailable:gate_unavailable:false,failed:provider_rate_limited:provider_rate_limited:false',
  'each fails with the code as its error and its result, and releases its claim');
select is(pg_temp.ss(pg_temp.j('f-1')) || ':' || pg_temp.rs(pg_temp.j('f-1')) || ':'
  || pg_temp.rn() || ':' || pg_temp.ledger()::text, 'none:none:7000:62500:16:10:0:1:false:-:true',
  'and they write no snapshot and hold nothing');
select is(pg_temp.fl(pg_temp.j('f-5'), null, true), 'released', 'a release hands the job back');
select is(pg_temp.js(pg_temp.j('f-5')), 'pending:-:-:false', 'pending, with no claim');
select is(pg_temp.clm(pg_temp.j('f-5')) ->> 'outcome', 'claimed', 'and it can be claimed again');
select pg_temp.clm(pg_temp.j('f-6'));
select pg_temp.bgn(pg_temp.j('f-6'));
select is(pg_temp.fl(pg_temp.j('f-6'), 'configuration_unavailable'), 'invalid_request',
  'a job whose lookup may be in flight is not ended without an answer');
select is(pg_temp.fl(pg_temp.j('f-6'), null, true), 'invalid_request', 'nor released');
select is(pg_temp.ss(pg_temp.j('f-6')) || ':' || pg_temp.js(pg_temp.j('f-6')),
  'dispatching:-:-:-:-:-:-:false:processing:-:-:true', 'it is as it was');

-- ---------------------------------------------------------------------------
-- Dead letter: the retries-exhausted state
-- ---------------------------------------------------------------------------

select is(pg_temp.wj($q$select * from private.dead_letter_market_company_refresh(null)$q$),
  '{"outcome":"not_found","retry_at":null}'::jsonb, 'a missing job id is not found');
select is(pg_temp.dl(pg_temp.tid(5000)), '{"outcome":"not_found","retry_at":null}'::jsonb,
  'and so is an unknown job');
select is(pg_temp.dl(pg_temp.j('f-5')), pg_catalog.jsonb_build_object('outcome', 'busy',
    'retry_at', pg_temp.q(pg_catalog.format($q$select pg_catalog.to_jsonb(job_row.lease_expires_at)::text
      from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.j('f-5')))::jsonb),
  'a job under a live lease is busy until the lease ends');
select pg_temp.mc('d-pending');
select pg_temp.mj('d-pending');
select is(pg_temp.dl(pg_temp.j('d-pending')), '{"outcome":"dead_lettered","retry_at":null}'::jsonb,
  'a job nobody claimed is dead-lettered');
select is(pg_temp.js(pg_temp.j('d-pending')), 'dead_lettered:retries_exhausted:retries_exhausted:false',
  'with the retries exhausted code');
select is(pg_temp.dl(pg_temp.j('d-pending')), '{"outcome":"replayed","retry_at":null}'::jsonb,
  'a repeat is replayed');
select is(pg_temp.dl(pg_temp.j('c-1')), '{"outcome":"replayed","retry_at":null}'::jsonb,
  'so is a job that already succeeded');
select pg_temp.mc('d-dispatching', 'tracked', null, null, null, null, 6);
select pg_temp.mj('d-dispatching');
select pg_temp.clm(pg_temp.j('d-dispatching'));
select pg_temp.bgn(pg_temp.j('d-dispatching'));
select pg_temp.lapse(pg_temp.j('d-dispatching'));
select is(pg_temp.dl(pg_temp.j('d-dispatching')), '{"outcome":"dead_lettered","retry_at":null}'::jsonb,
  'a job whose lease lapsed with a lookup in flight is dead-lettered');
select is(pg_temp.js(pg_temp.j('d-dispatching')) || ':' || pg_temp.ss(pg_temp.j('d-dispatching')) || ':'
  || pg_temp.rs(pg_temp.j('d-dispatching')) || ':' || pg_temp.co('d-dispatching'),
  'dead_lettered:retries_exhausted:retries_exhausted:false:uncertain:-:-:-:-:-:lookup_interrupted:true:settled:7000:7000:false:true:6:-:-:-',
  'the lookup is settled as interrupted at the reserve with no miss counted');
select is(pg_temp.ledger(), true, 'and the day still adds up');
select pg_temp.mc('d-lapsed');
select pg_temp.mj('d-lapsed');
select pg_temp.clm(pg_temp.j('d-lapsed'));
select pg_temp.lapse(pg_temp.j('d-lapsed'));
select is(pg_temp.dl(pg_temp.j('d-lapsed')) ->> 'outcome', 'dead_lettered',
  'a lapsed claim with nothing in flight is dead-lettered too');

-- ---------------------------------------------------------------------------
-- The headcount points table also holds what Exa observed
-- ---------------------------------------------------------------------------

-- A fresh company with a snapshot for Exa and a fetch for Crustdata, then the given points. The
-- rows are undone, and what stopped the insert is reported.
create function pg_temp.pti(p_cols text, p_rows text) returns text language plpgsql
as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      other_id uuid := pg_catalog.gen_random_uuid();
      request_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      job_id uuid := pg_catalog.gen_random_uuid();
      refresh_outbox uuid := pg_catalog.gen_random_uuid();
      refresh_job uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      fetch_reservation uuid := pg_catalog.gen_random_uuid();
      snapshot_reservation uuid := pg_catalog.gen_random_uuid();
      fetch_id uuid := pg_catalog.gen_random_uuid();
      snapshot_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason,
        crust_company_id, crust_match_confidence)
      values (company_id, 'pti-' || company_id::text, 'Pti', 'role_target', '77', 0.9),
        (other_id, 'pti-' || other_id::text, 'Pti other', 'role_target', '78', 0.9);
      insert into app.market_headcount_backfill_requests (id, kind, expected_company_count,
        credit_ceiling, status)
      values (request_id, 'automatic', 1, 10, 'running');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_headcount_backfill_request', request_id,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'pti:' || outbox_id::text, pg_catalog.gen_random_uuid()),
        (refresh_outbox, 'market_company', company_id,
        'provena/market-company.refresh.requested.v1', '{}'::jsonb, 1,
        'pti:' || refresh_outbox::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
        refresh_bucket)
      values (job_id, 'backfill-market-headcount-v1', 'bulk', 'market_headcount_backfill_request',
        request_id, 'pending', 1, request_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
        outbox_id, null),
        (refresh_job, 'refresh-market-company-v1', 'bulk', 'market_company', company_id,
        'pending', 1, 'pti:' || refresh_job::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
        refresh_outbox, date '2020-01-01');
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (fetch_reservation, run_id, 'crustdata_backfill', 'pti-f:' || fetch_reservation::text,
        company_id, 600000),
        (snapshot_reservation, run_id, 'exa_company_lookup', 'pti-s:' || snapshot_reservation::text,
        company_id, 7000);
      insert into app.market_headcount_backfill_fetches (id, request_id, job_run_id,
        market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status)
      values (fetch_id, request_id, job_id, company_id, fetch_reservation, '77', 2000,
        'dispatching');
      insert into app.market_company_snapshots (id, market_company_id, snapshot_on, job_run_id,
        reservation_id, status)
      values (snapshot_id, company_id, date '2020-01-01', refresh_job, snapshot_reservation,
        'dispatching');
      insert into app.market_company_headcount_points (%s) values %s;
    end
    $d$$q$, p_cols, p_rows));
end
$function$;
grant execute on function pg_temp.pti(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.pti(
      'market_company_id, fetch_id, snapshot_id, provider, observed_on, headcount', cases.rows),
    ',' order by cases.label)
  from (values
    ('a_crust_with_its_fetch', $v$(company_id, fetch_id, null, 'crust', current_date, 5)$v$),
    ('b_exa_with_its_snapshot', $v$(company_id, null, snapshot_id, 'exa', current_date, 5)$v$),
    ('c_crust_with_a_snapshot', $v$(company_id, null, snapshot_id, 'crust', current_date, 5)$v$),
    ('d_exa_with_a_fetch', $v$(company_id, fetch_id, null, 'exa', current_date, 5)$v$),
    ('e_exa_with_neither', $v$(company_id, null, null, 'exa', current_date, 5)$v$),
    ('f_crust_with_neither', $v$(company_id, null, null, 'crust', current_date, 5)$v$),
    ('g_crust_with_both', $v$(company_id, fetch_id, snapshot_id, 'crust', current_date, 5)$v$),
    ('h_exa_with_both', $v$(company_id, fetch_id, snapshot_id, 'exa', current_date, 5)$v$),
    ('i_another_provider', $v$(company_id, null, snapshot_id, 'other', current_date, 5)$v$),
    ('j_snapshot_of_another_company', $v$(other_id, null, snapshot_id, 'exa', current_date, 5)$v$),
    ('k_unknown_snapshot', $v$(company_id, null, pg_catalog.gen_random_uuid(), 'exa', current_date, 5)$v$),
    ('l_fetch_of_another_company', $v$(other_id, fetch_id, null, 'crust', current_date, 5)$v$),
    ('m_two_exa_points_one_day', $v$(company_id, null, snapshot_id, 'exa', current_date, 5),
      (company_id, null, snapshot_id, 'exa', current_date, 6)$v$),
    ('n_exa_and_crust_one_day', $v$(company_id, null, snapshot_id, 'exa', current_date, 5),
      (company_id, fetch_id, null, 'crust', current_date, 6)$v$),
    ('o_exa_on_two_days', $v$(company_id, null, snapshot_id, 'exa', current_date, 5),
      (company_id, null, snapshot_id, 'exa', current_date - 1, 6)$v$),
    ('p_exa_headcount_over', $v$(company_id, null, snapshot_id, 'exa', current_date, 10000001)$v$)
    ) as cases(label, rows)),
  'a_crust_with_its_fetch=ok,b_exa_with_its_snapshot=ok,c_crust_with_a_snapshot=market_company_headcount_points_source_check,'
  || 'd_exa_with_a_fetch=market_company_headcount_points_source_check,e_exa_with_neither=market_company_headcount_points_source_check,'
  || 'f_crust_with_neither=market_company_headcount_points_source_check,g_crust_with_both=market_company_headcount_points_source_check,'
  || 'h_exa_with_both=market_company_headcount_points_source_check,i_another_provider=market_company_headcount_points_provider_check,'
  || 'j_snapshot_of_another_company=market_company_headcount_points_snapshot_fkey,'
  || 'k_unknown_snapshot=market_company_headcount_points_snapshot_fkey,'
  || 'l_fetch_of_another_company=market_company_headcount_points_fetch_fkey,'
  || 'm_two_exa_points_one_day=market_company_headcount_points_key,n_exa_and_crust_one_day=ok,'
  || 'o_exa_on_two_days=ok,p_exa_headcount_over=market_company_headcount_points_headcount_check',
  'a point names the one source of its provider, belongs to its company, and a company has one point a provider and day');
select is(pg_temp.trap($q$update app.market_company_headcount_points set headcount = headcount + 1
  where provider = 'exa'$q$), '55000', 'an exa point is immutable');
select is(pg_temp.trap($q$delete from app.market_company_headcount_points where provider = 'exa'$q$),
  '55000', 'and cannot be deleted');
select is(pg_temp.q($q$select (select pg_catalog.count(*) from app.market_company_headcount_points
        where provider = 'exa')::text || ':'
      || (select pg_catalog.count(*) from app.market_company_snapshots
        where status = 'observed' and matched and headcount is not null)::text || ':'
      || (select pg_catalog.count(*) from app.market_company_headcount_points as point_row
        join app.market_company_snapshots as snapshot_row on snapshot_row.id = point_row.snapshot_id
        where point_row.provider = 'exa' and point_row.observed_on = snapshot_row.snapshot_on
          and point_row.headcount = snapshot_row.headcount
          and point_row.market_company_id = snapshot_row.market_company_id)::text$q$),
  '1:1:1', 'exactly one exa point belongs to each matched snapshot with a headcount, on its day');

-- ---------------------------------------------------------------------------
-- Nothing here reads the 30-day company facts cache
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.strpos(proc_row.prosrc, 'market_company_snapshots') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0), 0,
  'no private function names both the snapshots and company_facts');



select * from finish();
rollback;
