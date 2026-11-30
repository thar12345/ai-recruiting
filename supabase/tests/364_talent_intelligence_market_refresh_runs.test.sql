-- PRO-753. Refreshing the market tracker on demand, with a record of every run and what it changed.
-- A Member asks for a manual run after seeing what it would cost and what is left of the day's cap;
-- the request is refused with nothing written while a run is active, when the day's manual allowance
-- is used, when there is nothing to refresh, and when the cap is below the estimate. Every run,
-- scheduled or manual, gets one row, and what it changed is read from the rows it wrote. Every story
-- the database can see is below: the catalogue, the checks, the shared vectors, the estimate, the
-- request, the scheduled open and the claim, the queues, progress, settle and dead-letter, the lazy
-- expiry, the attribution of changes across two consecutive runs, the run list and the apply door's
-- openness log. The suite makes no provider call.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with
-- it. Fixtures that need a window are written with explicit times in the past.
begin;
select plan(370);

create temporary table mr_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into mr_objects (signature, runtime_role, volatility) values
  ('private.market_refresh_request_decision(boolean, boolean, integer, integer, integer, integer, bigint, bigint)',
    null, 'i'),
  ('private.market_refresh_scheduled_run_pending(timestamp with time zone)', null, 's'),
  ('private.market_refresh_estimate_micro_usd(integer, integer, bigint, bigint, integer)', null, 'i'),
  ('private.market_refresh_scope_companies(date, integer)', null, 's'),
  ('private.market_refresh_news_task_bound(date)', null, 's'),
  ('private.market_refresh_estimate()', null, 's'),
  ('private.market_refresh_request_counts(app.market_refresh_requests)', null, 's'),
  ('private.end_market_refresh_request(uuid, text)', null, 'v'),
  ('private.expire_market_refresh_requests()', null, 'v'),
  ('private.queue_market_refresh_request_job(uuid, uuid)', null, 'v'),
  ('private.market_refresh_request_json(app.market_refresh_requests)', null, 's'),
  ('private.estimate_market_refresh(uuid, uuid)', 'provena_web', 's'),
  ('private.request_market_refresh(uuid, uuid, uuid, uuid)', 'provena_web', 'v'),
  ('private.load_market_refresh_runs(uuid, uuid, uuid, integer)', 'provena_web', 's'),
  ('private.load_market_refresh_changes(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.open_scheduled_market_refresh(uuid)', 'provena_worker', 'v'),
  ('private.load_active_market_refresh()', 'provena_worker', 's'),
  ('private.claim_market_refresh_request(uuid)', 'provena_worker', 'v'),
  ('private.queue_market_refresh_snapshots(uuid, integer)', 'provena_worker', 'v'),
  ('private.queue_market_refresh_news(uuid, uuid, boolean)', 'provena_worker', 'v'),
  ('private.read_market_refresh_request_progress(uuid)', 'provena_worker', 's'),
  ('private.settle_market_refresh_request(uuid, text)', 'provena_worker', 'v'),
  ('private.dead_letter_market_refresh_request(uuid)', 'provena_worker', 'v');
grant select on mr_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129095038'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from mr_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  23, 'the eleven helpers, the four web doors and the eight worker doors exist');
select has_function('private', 'estimate_market_refresh', array['uuid', 'uuid'],
  'the estimate door exists');
select has_function('private', 'request_market_refresh', array['uuid', 'uuid', 'uuid', 'uuid'],
  'the request door exists');
select has_function('private', 'load_market_refresh_runs', array['uuid', 'uuid', 'uuid', 'integer'],
  'the run list door exists');
select has_function('private', 'load_market_refresh_changes', array['uuid', 'uuid', 'uuid'],
  'the changes door exists');
select has_function('private', 'open_scheduled_market_refresh', array['uuid'],
  'the scheduled open door exists');
select has_function('private', 'load_active_market_refresh', array[]::text[],
  'the active run door exists');
select has_function('private', 'claim_market_refresh_request', array['uuid'],
  'the claim door exists');
select has_function('private', 'queue_market_refresh_snapshots', array['uuid', 'integer'],
  'the snapshot queue door exists');
select has_function('private', 'queue_market_refresh_news', array['uuid', 'uuid', 'boolean'],
  'the news queue door exists');
select has_function('private', 'read_market_refresh_request_progress', array['uuid'],
  'the progress door exists');
select has_function('private', 'settle_market_refresh_request', array['uuid', 'text'],
  'the settle door exists');
select has_function('private', 'dead_letter_market_refresh_request', array['uuid'],
  'the dead-letter door exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join mr_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'claim_market_refresh_request:v:true:true,dead_letter_market_refresh_request:v:true:true,'
  || 'end_market_refresh_request:v:true:true,estimate_market_refresh:s:true:true,'
  || 'expire_market_refresh_requests:v:true:true,load_active_market_refresh:s:true:true,'
  || 'load_market_refresh_changes:s:true:true,load_market_refresh_runs:s:true:true,'
  || 'market_refresh_estimate:s:true:true,market_refresh_estimate_micro_usd:i:true:true,'
  || 'market_refresh_news_task_bound:s:true:true,market_refresh_request_counts:s:true:true,'
  || 'market_refresh_request_decision:i:true:true,market_refresh_request_json:s:true:true,'
  || 'market_refresh_scheduled_run_pending:s:true:true,market_refresh_scope_companies:s:true:true,open_scheduled_market_refresh:v:true:true,'
  || 'queue_market_refresh_news:v:true:true,queue_market_refresh_request_job:v:true:true,'
  || 'queue_market_refresh_snapshots:v:true:true,read_market_refresh_request_progress:s:true:true,'
  || 'request_market_refresh:v:true:true,settle_market_refresh_request:v:true:true',
  'the reads and the pure helpers are stable or immutable, the rest volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from mr_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the named runtime runs each door, and no role runs a helper');
select function_privs_are('private', 'request_market_refresh',
  array['uuid', 'uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can request a refresh');
select function_privs_are('private', 'request_market_refresh',
  array['uuid', 'uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot request one as a Member');
select function_privs_are('private', 'queue_market_refresh_snapshots', array['uuid', 'integer'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can queue the snapshots of a run');
select function_privs_are('private', 'queue_market_refresh_snapshots', array['uuid', 'integer'],
  'provena_web', array[]::text[], 'the web runtime cannot');
select function_privs_are('private', 'load_market_refresh_changes', array['uuid', 'uuid', 'uuid'],
  'authenticated', array[]::text[], 'the browser role cannot read what a run changed');
select function_privs_are('private', 'end_market_refresh_request', array['uuid', 'text'],
  'provena_worker', array[]::text[], 'the worker runtime cannot end a run except through the settle door');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-753.%'),
  23, 'twenty-three functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('talent_intelligence_policy_limits',
      'apply_market_company_signals')
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-753%'),
  2, 'the two replaced bodies say what this ticket changed');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'apply_market_company_signals'
    and proc_row.pronargs = 7 and proc_row.provolatile = 'v' and proc_row.prosecdef
    and pg_catalog.has_function_privilege('provena_worker', proc_row.oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_web', proc_row.oid, 'EXECUTE')),
  1, 'the apply door keeps its signature, volatility and grants');

-- ---------------------------------------------------------------------------
-- The three tables, the policy columns and the job run shape
-- ---------------------------------------------------------------------------

create temporary table mr_tables (name text primary key) on commit drop;
insert into mr_tables (name) values ('market_company_openness_changes'),
  ('market_refresh_request_jobs'), ('market_refresh_requests');
grant select on mr_tables to public;

select is((select pg_catalog.count(*)::integer from mr_tables as table_row
  join pg_catalog.pg_class as class_row on class_row.oid = pg_catalog.to_regclass('app.' || table_row.name)
  where class_row.relrowsecurity), 3, 'all three tables have row level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in (select name from mr_tables)
    and policy_row.policyname = 'backup_select'
    and policy_row.roles = array['provena_backup']::name[]), 3,
  'each table has the backup read policy');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in (select name from mr_tables)
    and policy_row.policyname <> 'backup_select'), 0, 'and no other policy');
select is((select pg_catalog.count(*)::integer from mr_tables as table_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege');
select is((select pg_catalog.count(*)::integer from mr_tables as table_row
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_row.name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_row.name,
      'insert,update,delete')), 3, 'the backup role only reads them');
select is((select pg_catalog.count(*)::integer from mr_tables as table_row
  where pg_catalog.obj_description(pg_catalog.to_regclass('app.' || table_row.name), 'pg_class')
    like 'PRO-753.%'), 3, 'each table carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  join mr_tables as table_row on attribute_row.attrelid = pg_catalog.to_regclass('app.' || table_row.name)
  where attribute_row.attnum > 0 and not attribute_row.attisdropped
    and pg_catalog.col_description(attribute_row.attrelid, attribute_row.attnum) is null
    and attribute_row.attname not in ('id', 'created_at', 'updated_at', 'lock_version',
      'market_company_id', 'kind', 'status', 'idempotency_key', 'correlation_id', 'job_run_id',
      'request_id', 'run_date', 'requested_at', 'ended_at', 'new_score')),
  0, 'every column that is not self-evident has a comment');
select is((select pg_catalog.string_agg(constraint_row.conrelid::pg_catalog.regclass::text || ':'
    || constraint_row.confdeltype::text, ',' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select pg_catalog.to_regclass('app.' || name) from mr_tables)
    and constraint_row.contype = 'f'),
  'app.market_company_openness_changes:c,app.market_refresh_request_jobs:r,'
  || 'app.market_refresh_request_jobs:c,app.market_refresh_requests:r,app.market_refresh_requests:r',
  'the openness log and the links cascade with their company and request, and the rest restrict');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer from (
    select conname::text as name from pg_catalog.pg_constraint
      where conrelid in (select pg_catalog.to_regclass('app.' || name) from mr_tables)
        or conname in ('job_runs_market_refresh_request_shape_check',
          'talent_intelligence_policy_versions_manual_limit_check',
          'talent_intelligence_policy_versions_manual_companies_check',
          'talent_intelligence_policy_versions_headcount_percent_check',
          'talent_intelligence_policy_versions_headcount_people_check',
          'talent_intelligence_policy_versions_openness_points_check')
    union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in (select name from mr_tables)
    union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      join mr_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select name from mr_tables) as named) < 63, true,
  'every identifier this change adds is under the 63 character cut');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.market_company_openness_changes'::pg_catalog.regclass
    and not trigger_row.tgisinternal), 0,
  'the openness log has no trigger, so a fixture that deletes market companies cascades');
select is((select pg_catalog.string_agg(index_row.indexname || '=' || index_row.indexdef, ';'
    order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app'
    and index_row.indexname in ('market_refresh_requests_one_active_key',
      'market_refresh_requests_scheduled_day_key')),
  'market_refresh_requests_one_active_key=CREATE UNIQUE INDEX market_refresh_requests_one_active_key '
  || 'ON app.market_refresh_requests USING btree ((true)) WHERE (status = ANY (ARRAY[''queued''::text, ''running''::text]));'
  || 'market_refresh_requests_scheduled_day_key=CREATE UNIQUE INDEX market_refresh_requests_scheduled_day_key '
  || 'ON app.market_refresh_requests USING btree (run_date) WHERE (trigger = ''scheduled''::text)',
  'one run is active at a time and the scheduled run is one a day, each backed by a partial unique index');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'job_runs_market_refresh_request_shape_check'
    and constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
    and constraint_row.convalidated), 1, 'the job run shape check exists and is validated');
select is((select pg_catalog.jsonb_build_object(
    'manual_refresh_daily_limit', policy_row.manual_refresh_daily_limit,
    'manual_refresh_max_companies', policy_row.manual_refresh_max_companies,
    'refresh_headcount_move_min_percent', policy_row.refresh_headcount_move_min_percent,
    'refresh_headcount_move_min_people', policy_row.refresh_headcount_move_min_people,
    'refresh_openness_move_min_points', policy_row.refresh_openness_move_min_points)
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1),
  '{"manual_refresh_daily_limit": 3, "manual_refresh_max_companies": 500,
    "refresh_headcount_move_min_percent": 10, "refresh_headcount_move_min_people": 5,
    "refresh_openness_move_min_points": 10}'::pg_catalog.jsonb,
  'the seeded policy version carries the five new settings at their defaults');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036401'),
  ('00000000-0000-4000-8000-000000036402'),
  ('00000000-0000-4000-8000-000000036403');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000364' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000364' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
create function pg_temp.today() returns date language sql stable as $function$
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
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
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
create function pg_temp.jj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', p_sql)
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would
-- have succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.tid(integer), pg_temp.au(integer), pg_temp.today(),
  pg_temp.q(text), pg_temp.x(text), pg_temp.n(text), pg_temp.callj(text, text), pg_temp.wj(text),
  pg_temp.jj(text), pg_temp.trap(text) to public;

-- The policy save door as the web runtime: outcome and version, as one line.
create function pg_temp.save(p_expected integer, p_changes text, p_reason text default 'fixture',
  p_actor uuid default pg_temp.tid(11), p_auth uuid default pg_temp.au(1),
  p_correlation uuid default pg_temp.tid(91)) returns text language sql as $function$
  select pg_temp.callj('provena_web', pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, %L, %L)$q$,
    p_actor, p_auth, p_expected, p_changes, p_reason, p_correlation)) ->> 'outcome'
$function$;
grant execute on function pg_temp.save(integer, text, text, uuid, uuid, uuid) to public;

-- A market company, written as a Role or a Member would have it tracked.
create function pg_temp.track(p_exa text, p_reason text default 'role_target') returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result.market_company_id::text
    from private.track_market_company(%L, %L, %L, %L) as result$q$,
    p_exa, 'Name of ' || p_exa, pg_catalog.right(p_exa, 2) || '.example.test', p_reason))::uuid
$function$;
create function pg_temp.mid(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;
-- A Role points at a company when it lists it as a confirmed target and its switch is on.
create function pg_temp.point(p_exa text) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies (id,
      role_id, provider, provider_company_id, name, source_group, status)
    values (pg_catalog.gen_random_uuid(), %L, 'exa', %L, %L, 'recommended', 'queued')$q$,
    pg_temp.tid(100), p_exa, 'Name of ' || p_exa))
$function$;
-- The run row of a day, written directly when it has none.
create function pg_temp.runrow(p_day date) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$with inserted as (
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (%L, 'a5000000-0000-4000-8000-000000000001', 50000000)
      on conflict (run_date) do nothing returning id)
    select id::text from inserted
    union all select id::text from app.market_refresh_runs where run_date = %L$q$,
    p_day, p_day))::uuid
$function$;
-- A refresh job run for a company and a UTC day, written directly with its outbox event.
create function pg_temp.job(p_exa text, p_day date default null, p_status text default 'succeeded')
returns uuid language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_company', %L, 'provena/market-company.refresh.requested.v1', '{}'::jsonb,
      1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket, completed_at)
    values (%L, 'refresh-market-company-v1', 'bulk', 'market_company', %L, %L, 1,
      'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L,
      case when %L in ('succeeded', 'failed') then pg_catalog.now() end)$q$,
    outbox_id, pg_temp.mid(p_exa), job_id, job_id, pg_temp.mid(p_exa), p_status, job_id, outbox_id,
    coalesce(p_day, pg_temp.today()), p_status));
  return job_id;
end
$function$;
-- A settled snapshot of a job's company with its reservation, written directly.
create function pg_temp.snap(p_job uuid, p_day date, p_status text default 'observed',
  p_headcount integer default null, p_funding bigint default null, p_token text default null,
  p_round_on date default null, p_cost bigint default 7000) returns uuid language plpgsql
as $function$
declare
  reservation_id uuid := pg_catalog.gen_random_uuid();
  snapshot_id uuid := pg_catalog.gen_random_uuid();
  run_id uuid := pg_temp.runrow(p_day);
  matched boolean := p_status = 'observed' and (p_headcount is not null or p_funding is not null
    or p_token is not null or p_round_on is not null);
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, %L, 'exa_company_lookup', %L, (select subject_id from app.job_runs where id = %L),
      7000, 'settled', %L, false, pg_catalog.now());
    insert into app.market_company_snapshots (id, market_company_id, snapshot_on, job_run_id,
      reservation_id, status, matched, headcount, funding_total_usd, last_round_token,
      last_round_on, error_code, settled_at)
    values (%L, (select subject_id from app.job_runs where id = %L), %L, %L, %L, %L, %L, %L, %L,
      %L, %L, case %L when 'uncertain' then 'provider_timeout' when 'not_sent'
        then 'provider_rate_limited' end, %L)$q$,
    reservation_id, run_id, 'fixture:' || reservation_id::text, p_job, p_cost,
    snapshot_id, p_job, p_day, p_job, reservation_id, p_status,
    case when p_status = 'observed' then matched end, p_headcount, p_funding, p_token, p_round_on,
    p_status, p_day::text || ' 12:00:00+00'));
  return snapshot_id;
end
$function$;
grant execute on function pg_temp.track(text, text), pg_temp.mid(text), pg_temp.point(text),
  pg_temp.runrow(date), pg_temp.job(text, date, text),
  pg_temp.snap(uuid, date, text, integer, bigint, text, date, bigint) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: three Members, a Role that points at companies, and the market companies
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'mr-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'mr-revoked@example.test', 'Revoked Member', 'revoked',
    pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'mr-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Mr Alpha', 'mr-alpha', 'mralpha.example.test', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, activated_at,
  created_by_member_id)
values (pg_temp.tid(100), pg_temp.tid(21), 'Mr Role', 'active', 'America/Toronto',
  pg_catalog.now(), pg_temp.tid(11));
insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
  enabled_changed_at)
values (pg_temp.tid(100), true, pg_temp.tid(11), pg_catalog.now());
reset role;

-- p1, p2 and j1 are pointed at, and j1 already has a job today. d1 is pointed at but dormant, m1 is
-- tracked by a Member, and u1 is tracked with nobody pointing at it.
select pg_temp.track('exa-364-p1');
select pg_temp.track('exa-364-p2');
select pg_temp.track('exa-364-j1');
select pg_temp.track('exa-364-d1');
select pg_temp.track('exa-364-m1', 'member');
select pg_temp.track('exa-364-u1');
select pg_temp.point('exa-364-p1');
select pg_temp.point('exa-364-p2');
select pg_temp.point('exa-364-j1');
select pg_temp.point('exa-364-d1');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 100
  where exa_company_id = 'exa-364-d1'$q$);
select pg_temp.x($q$update app.market_companies set tracked_by_member_id = pg_temp.tid(11),
    tracked_by_member_at = pg_catalog.transaction_timestamp()
  where exa_company_id = 'exa-364-m1'$q$);
select pg_temp.x($q$update app.market_companies set industries = array['Fintech', 'Payments']
  where exa_company_id = 'exa-364-p1'$q$);
select pg_temp.x($q$update app.market_companies set industries = array['fintech ']
  where exa_company_id = 'exa-364-p2'$q$);
select pg_temp.x($q$update app.market_companies set industries = array['Biotech']
  where exa_company_id = 'exa-364-m1'$q$);
select pg_temp.x($q$update app.market_companies set industries = array['Gaming']
  where exa_company_id = 'exa-364-u1'$q$);
select pg_temp.job('exa-364-j1');
-- ---------------------------------------------------------------------------
-- Checks: each one refuses what it names
-- ---------------------------------------------------------------------------

-- A run row of a day long past that satisfies every check, as json to override. The row needs a job
-- run of its own, so the base writes one each time it is read.
create function pg_temp.rjob() returns uuid language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_refresh_request', %L, 'provena/market-refresh.requested.v1', '{}'::jsonb,
      1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
    values (%L, 'run-market-refresh-request-v1', 'interactive', 'market_refresh_request', %L,
      'pending', 1, 'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L)$q$,
    outbox_id, job_id, job_id, job_id, job_id, job_id, outbox_id));
  return job_id;
end
$function$;
create function pg_temp.rbase(p_overrides jsonb default '{}'::jsonb) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object(
    'trigger', 'manual', 'run_date', '2026-10-20',
    'requested_by_member_id', pg_temp.tid(11), 'idempotency_key', 'k' || pg_catalog.gen_random_uuid()::text,
    'status', 'queued', 'job_run_id', pg_temp.rjob(), 'correlation_id', pg_temp.tid(91),
    'requested_at', '2026-10-20T00:00:00+00', 'deadline_at', '2026-10-20T02:00:00+00',
    'estimated_company_count', 1, 'estimated_news_task_count', 0, 'estimated_micro_usd', 7000,
    'remaining_at_request_micro_usd', 50000000, 'id', pg_catalog.gen_random_uuid(),
    'created_at', '2026-10-20T00:00:00+00', 'updated_at', '2026-10-20T00:00:00+00',
    'lock_version', 0, 'snapshots_queued', 0, 'snapshots_cap_deferred', 0) || p_overrides
$function$;
create function pg_temp.done(p_overrides jsonb default '{}'::jsonb) returns jsonb
language sql as $function$
  select pg_temp.rbase(pg_catalog.jsonb_build_object('status', 'completed',
    'started_at', '2026-10-20T00:10:00+00', 'ended_at', '2026-10-20T00:20:00+00',
    'companies_checked', 1, 'news_tasks_run', 0, 'signals_gained', 0, 'signals_lost', 0,
    'companies_added', 0, 'spend_micro_usd', 7000) || p_overrides)
$function$;
create function pg_temp.scheduled(p_overrides jsonb default '{}'::jsonb) returns jsonb
language sql as $function$
  select pg_temp.rbase(pg_catalog.jsonb_build_object('trigger', 'scheduled',
    'requested_by_member_id', null, 'status', 'running',
    'started_at', '2026-10-20T00:10:00+00', 'estimated_company_count', null,
    'estimated_news_task_count', null, 'estimated_micro_usd', null,
    'remaining_at_request_micro_usd', null) || p_overrides)
$function$;
-- Inserts one row of a base document as the owner and always undoes it.
create function pg_temp.rins(p_document jsonb) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
    p_document))
$function$;
grant execute on function pg_temp.rjob(), pg_temp.rbase(jsonb), pg_temp.done(jsonb),
  pg_temp.scheduled(jsonb), pg_temp.rins(jsonb) to public;

select is(pg_temp.rins(pg_temp.rbase()), 'ok', 'a queued manual run with its estimate is accepted');
select is(pg_temp.rins(pg_temp.done()), 'ok', 'and so is a completed one with its counts');
select is(pg_temp.rins(pg_temp.scheduled()), 'ok', 'and a running scheduled run with neither a Member nor an estimate');
select is(pg_temp.rins(pg_temp.rbase('{"requested_by_member_id": null}')),
  'market_refresh_requests_requester_check', 'a manual run names the Member who asked');
select is(pg_temp.rins(pg_temp.scheduled(pg_catalog.jsonb_build_object(
    'requested_by_member_id', pg_temp.tid(11)))),
  'market_refresh_requests_requester_check', 'a scheduled run names no Member');
select is(pg_temp.rins(pg_temp.scheduled('{"status": "queued", "started_at": null}')),
  'market_refresh_requests_scheduled_check', 'a scheduled run is never queued');
select is(pg_temp.rins(pg_temp.rbase('{"estimated_micro_usd": null}')),
  'market_refresh_requests_estimate_check', 'a manual run carries its whole estimate');
select is(pg_temp.rins(pg_temp.scheduled('{"estimated_company_count": 1}')),
  'market_refresh_requests_estimate_check', 'and a scheduled run carries none of it');
select is(pg_temp.rins(pg_temp.rbase('{"estimated_micro_usd": 1000000001}')),
  'market_refresh_requests_estimate_check', 'an estimate is bounded');
select is(pg_temp.rins(pg_temp.rbase('{"status": "running"}')),
  'market_refresh_requests_state_check', 'a running run has started');
select is(pg_temp.rins(pg_temp.done('{"ended_at": "2026-10-20T00:05:00+00"}')),
  'market_refresh_requests_state_check', 'and a run that ended did not end before it started');
select is(pg_temp.rins(pg_temp.rbase('{"started_at": "2026-10-20T00:10:00+00"}')),
  'market_refresh_requests_state_check', 'a queued run has not started');
select is(pg_temp.rins(pg_temp.rbase('{"status": "completed", "started_at": "2026-10-20T00:10:00+00",
    "ended_at": "2026-10-20T00:20:00+00"}')),
  'market_refresh_requests_counts_check', 'a run that ended carries its counts');
select is(pg_temp.rins(pg_temp.rbase('{"companies_checked": 1}')),
  'market_refresh_requests_counts_check', 'and a run that has not ended carries none');
select is(pg_temp.rins(pg_temp.done('{"spend_micro_usd": 1000000001}')),
  'market_refresh_requests_counts_check', 'spend is bounded');
select is(pg_temp.rins(pg_temp.done('{"status": "failed"}')),
  'market_refresh_requests_result_check', 'a failed run names why');
select is(pg_temp.rins(pg_temp.done('{"result_code": "deadline_passed"}')),
  'market_refresh_requests_result_check', 'a run that did not fail names no reason');
select is(pg_temp.rins(pg_temp.done('{"status": "failed", "result_code": "made_up"}')),
  'market_refresh_requests_result_check', 'and the reason is one of three');
select is(pg_temp.rins(pg_temp.done('{"status": "failed", "result_code": "retries_exhausted"}')),
  'ok', 'retries exhausted is one of them');
select is(pg_temp.rins(pg_temp.done('{"status": "stopped_at_cap"}')), 'ok',
  'and with them it is accepted');
select is(pg_temp.rins(pg_temp.rbase('{"news_outcome": "queued"}')),
  'market_refresh_requests_news_check', 'a news answer comes with the time it was asked');
select is(pg_temp.rins(pg_temp.rbase('{"news_outcome": "made_up", "news_queued_at": "2026-10-20T00:30:00+00"}')),
  'market_refresh_requests_news_check', 'and is one of five');
select is(pg_temp.rins(pg_temp.rbase('{"deadline_at": "2026-10-20T00:00:00+00"}')),
  'market_refresh_requests_deadline_check', 'the deadline is after the request');
select is(pg_temp.rins(pg_temp.rbase('{"idempotency_key": ""}')),
  'market_refresh_requests_key_check', 'the key is not empty');
select is(pg_temp.rins(pg_temp.scheduled('{"trigger": "other"}')),
  'market_refresh_requests_trigger_check', 'the trigger is scheduled or manual');
select is(pg_temp.trap(pg_catalog.format($q$do $d$ begin
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
  end $d$$q$, pg_temp.rbase(), pg_temp.scheduled('{"run_date": "2026-10-21"}'))),
  'market_refresh_requests_one_active_key', 'a second queued or running run is refused');
select is(pg_temp.trap(pg_catalog.format($q$do $d$ begin
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
  end $d$$q$, pg_temp.scheduled('{"status": "completed", "ended_at": "2026-10-20T00:20:00+00", "companies_checked": 0, "news_tasks_run": 0, "signals_gained": 0, "signals_lost": 0, "companies_added": 0, "spend_micro_usd": 0}'),
    pg_temp.scheduled())),
  'market_refresh_requests_scheduled_day_key', 'a second scheduled run for a day is refused');
select is(pg_temp.trap(pg_catalog.format($q$do $d$ begin
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
    insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*;
  end $d$$q$, pg_temp.done('{"idempotency_key": "same"}'), pg_temp.done('{"idempotency_key": "same"}'))),
  'market_refresh_requests_key_key', 'and a key is used once for all time');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_refresh_request_jobs
    (request_id, job_run_id, kind) values (%L, %L, 'other')$q$, pg_temp.tid(999), pg_temp.tid(998))),
  'market_refresh_request_jobs_kind_check', 'a link is a snapshot or a news task');
select is(pg_temp.trap($q$insert into app.market_company_openness_changes
    (market_company_id, previous_score, new_score, changed_on)
  select id, 10, 10, pg_temp.today() from app.market_companies limit 1$q$),
  'market_company_openness_changes_moved_check', 'an openness change moves the score');
select is(pg_temp.trap($q$insert into app.market_company_openness_changes
    (market_company_id, previous_score, new_score, changed_on)
  select id, null, -1, pg_temp.today() from app.market_companies limit 1$q$),
  'market_company_openness_changes_score_check', 'and scores are not negative');
select is(pg_temp.trap($q$insert into app.market_company_openness_changes
    (market_company_id, previous_score, new_score, changed_on)
  select id, null, 0, pg_temp.today() from app.market_companies limit 1$q$),
  'ok', 'a first score of zero is a change');

create function pg_temp.pol(p_set text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.talent_intelligence_policy_versions
      (id, version_number, origin, %s) values (pg_catalog.gen_random_uuid(), 99, 'migration', %s)$q$,
    split_part(p_set, '=', 1), split_part(p_set, '=', 2)))
$function$;
grant execute on function pg_temp.pol(text) to public;
select is(pg_temp.pol('manual_refresh_daily_limit=101'),
  'talent_intelligence_policy_versions_manual_limit_check', 'the manual limit is at most 100');
select is(pg_temp.pol('manual_refresh_daily_limit=-1'),
  'talent_intelligence_policy_versions_manual_limit_check', 'and not negative');
select is(pg_temp.pol('manual_refresh_max_companies=0'),
  'talent_intelligence_policy_versions_manual_companies_check', 'a run refreshes at least one company');
select is(pg_temp.pol('manual_refresh_max_companies=7501'),
  'talent_intelligence_policy_versions_manual_companies_check', 'and at most 7500');
select is(pg_temp.pol('refresh_headcount_move_min_percent=0'),
  'talent_intelligence_policy_versions_headcount_percent_check', 'the headcount percent is at least 1');
select is(pg_temp.pol('refresh_headcount_move_min_percent=1001'),
  'talent_intelligence_policy_versions_headcount_percent_check', 'and at most 1000');
select is(pg_temp.pol('refresh_headcount_move_min_people=100001'),
  'talent_intelligence_policy_versions_headcount_people_check', 'the headcount people are at most 100000');
select is(pg_temp.pol('refresh_openness_move_min_points=10001'),
  'talent_intelligence_policy_versions_openness_points_check', 'the openness points are at most 10000');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (id, version_number,
    origin, manual_refresh_daily_limit, manual_refresh_max_companies,
    refresh_headcount_move_min_percent, refresh_headcount_move_min_people,
    refresh_openness_move_min_points)
  values (pg_catalog.gen_random_uuid(), 99, 'migration', 100, 7500, 1000, 100000, 10000)$q$),
  'ok', 'every column accepts its widest value');
select is(pg_temp.trap($q$insert into app.job_runs (job_type, workload_lane, subject_type, subject_id,
    status, attempt_number, idempotency_key, input_json, correlation_id)
  values ('run-market-refresh-request-v1', 'bulk', 'market_refresh_request',
    pg_catalog.gen_random_uuid(), 'pending', 1, 'shape', '{}'::jsonb, pg_catalog.gen_random_uuid())$q$),
  'job_runs_market_refresh_request_shape_check', 'a run''s job is interactive and tied to an event');
select is(pg_temp.trap($q$insert into app.job_runs (job_type, workload_lane, subject_type, subject_id,
    status, attempt_number, idempotency_key, input_json, correlation_id, claim_token,
    lease_expires_at, workflow_outbox_event_id)
  select 'run-market-refresh-request-v1', 'interactive', 'market_refresh_request',
    pg_catalog.gen_random_uuid(), 'pending', 1, 'shape', '{}'::jsonb, pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid(), pg_catalog.now(), event_row.id
  from app.outbox_events as event_row limit 1$q$),
  'job_runs_market_refresh_request_shape_check', 'and a claim token is set exactly while it is processing');

-- ---------------------------------------------------------------------------
-- The shared SQL and TypeScript vectors
-- ---------------------------------------------------------------------------

create temporary table mr_vectors on commit drop as
select $vectors$
{
  "schemaVersion": 1,
  "estimate": [
    {
      "name": "nothing",
      "companyCount": 0,
      "newsTaskCount": 0,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 0
    },
    {
      "name": "one company",
      "companyCount": 1,
      "newsTaskCount": 0,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 7000
    },
    {
      "name": "one news task",
      "companyCount": 0,
      "newsTaskCount": 1,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 535000
    },
    {
      "name": "the default scope",
      "companyCount": 500,
      "newsTaskCount": 0,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 3500000
    },
    {
      "name": "the worst case before the news run",
      "companyCount": 500,
      "newsTaskCount": 60,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 35600000
    },
    {
      "name": "no confirmations",
      "companyCount": 10,
      "newsTaskCount": 4,
      "lookupReserveMicroUsd": 7000,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 0,
      "expected": 2070000
    },
    {
      "name": "free lookups",
      "companyCount": 100,
      "newsTaskCount": 2,
      "lookupReserveMicroUsd": 0,
      "newsReserveMicroUsd": 500000,
      "confirmationsPerTask": 5,
      "expected": 1000000
    },
    {
      "name": "a dearer lookup",
      "companyCount": 3,
      "newsTaskCount": 1,
      "lookupReserveMicroUsd": 100000,
      "newsReserveMicroUsd": 750000,
      "confirmationsPerTask": 2,
      "expected": 1250000
    }
  ],
  "decision": [
    {
      "name": "admissible",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 2,
      "estimatedMicroUsd": 1000000,
      "remainingMicroUsd": 50000000,
      "expected": "admissible"
    },
    {
      "name": "remaining equal to the estimate is admissible",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 2,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 70000,
      "expected": "admissible"
    },
    {
      "name": "one microdollar short",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 69999,
      "expected": "cap_too_low"
    },
    {
      "name": "an active run",
      "activeRun": true,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 50000000,
      "expected": "already_running"
    },
    {
      "name": "an active run beats every other refusal",
      "activeRun": true,
      "scheduledRunPending": false,
      "manualRunsToday": 9,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 0,
      "expected": "already_running"
    },
    {
      "name": "the scheduled run is due and not yet opened",
      "activeRun": false,
      "scheduledRunPending": true,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 50000000,
      "expected": "scheduled_run_pending"
    },
    {
      "name": "an active run beats a pending scheduled run",
      "activeRun": true,
      "scheduledRunPending": true,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 50000000,
      "expected": "already_running"
    },
    {
      "name": "a pending scheduled run beats every refusal below it",
      "activeRun": false,
      "scheduledRunPending": true,
      "manualRunsToday": 9,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 0,
      "expected": "scheduled_run_pending"
    },
    {
      "name": "the allowance is used",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 3,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 50000000,
      "expected": "rate_limited"
    },
    {
      "name": "the allowance is exceeded",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 4,
      "manualDailyLimit": 3,
      "companyCount": 10,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 70000,
      "remainingMicroUsd": 50000000,
      "expected": "rate_limited"
    },
    {
      "name": "a limit of zero refuses every request",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 0,
      "companyCount": 10,
      "newsTaskCount": 2,
      "estimatedMicroUsd": 1000000,
      "remainingMicroUsd": 50000000,
      "expected": "rate_limited"
    },
    {
      "name": "the allowance beats nothing to refresh",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 3,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 0,
      "remainingMicroUsd": 0,
      "expected": "rate_limited"
    },
    {
      "name": "no companies and no news",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 0,
      "remainingMicroUsd": 50000000,
      "expected": "nothing_to_refresh"
    },
    {
      "name": "nothing to refresh beats a low cap",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 0,
      "remainingMicroUsd": 0,
      "expected": "nothing_to_refresh"
    },
    {
      "name": "news alone is something to refresh",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 0,
      "newsTaskCount": 1,
      "estimatedMicroUsd": 535000,
      "remainingMicroUsd": 535000,
      "expected": "admissible"
    },
    {
      "name": "an exhausted cap",
      "activeRun": false,
      "scheduledRunPending": false,
      "manualRunsToday": 0,
      "manualDailyLimit": 3,
      "companyCount": 1,
      "newsTaskCount": 0,
      "estimatedMicroUsd": 7000,
      "remainingMicroUsd": 0,
      "expected": "cap_too_low"
    }
  ]
}
$vectors$::jsonb as doc;
grant select on mr_vectors to public;

select is((select pg_catalog.jsonb_array_length(doc -> 'estimate') from mr_vectors), 8,
  'the estimate vectors are the eight of the domain file');
select is((select pg_catalog.jsonb_array_length(doc -> 'decision') from mr_vectors), 16,
  'the decision vectors are the sixteen of the domain file');
-- The helpers are granted to no role, so the table owner runs them.
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer
  from mr_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mr_vectors.doc -> 'estimate') as vector(
    "companyCount" integer, "newsTaskCount" integer, "lookupReserveMicroUsd" bigint,
    "newsReserveMicroUsd" bigint, "confirmationsPerTask" integer, expected bigint)
  where private.market_refresh_estimate_micro_usd(vector."companyCount", vector."newsTaskCount",
    vector."lookupReserveMicroUsd", vector."newsReserveMicroUsd", vector."confirmationsPerTask")
    is distinct from vector.expected), 0,
  'the SQL estimate gives every vector the answer the domain function gives');
select is((select pg_catalog.count(*)::integer
  from mr_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mr_vectors.doc -> 'decision') as vector(
    "activeRun" boolean, "scheduledRunPending" boolean, "manualRunsToday" integer,
    "manualDailyLimit" integer,
    "companyCount" integer, "newsTaskCount" integer, "estimatedMicroUsd" bigint,
    "remainingMicroUsd" bigint, expected text)
  where private.market_refresh_request_decision(vector."activeRun", vector."scheduledRunPending",
    vector."manualRunsToday", vector."manualDailyLimit", vector."companyCount", vector."newsTaskCount",
    vector."estimatedMicroUsd", vector."remainingMicroUsd")
    is distinct from vector.expected), 0,
  'the SQL decision gives every vector the answer the domain function gives');
select is((select pg_catalog.string_agg(distinct vector ->> 'expected', ',' order by vector ->> 'expected')
  from mr_vectors cross join lateral pg_catalog.jsonb_array_elements(mr_vectors.doc -> 'decision') as vector),
  'admissible,already_running,cap_too_low,nothing_to_refresh,rate_limited,scheduled_run_pending',
  'and the vectors reach every decision');
select is(private.market_refresh_request_decision(null, false, 0, 3, 1, 1, 1, 1), null,
  'a null input answers null and never admissible');
reset role;

-- ---------------------------------------------------------------------------
-- The estimate door
-- ---------------------------------------------------------------------------

-- The news prompt, active or retired inside this rolled-back transaction.
create function pg_temp.prompt(p_active boolean) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions
  set activated_at = case when p_active then pg_catalog.transaction_timestamp() end
  where id = 'aa000000-0000-4000-8000-000000000002';
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- The current policy version, and a change to the settings of this ticket by the active Member.
create function pg_temp.pv() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.max(version_number)::text
    from app.talent_intelligence_policy_versions$q$)::integer
$function$;
create function pg_temp.set(p_changes text) returns text language sql as $function$
  select pg_temp.save(pg_temp.pv(), p_changes)
$function$;
-- The estimate door as the web runtime: the whole answer as json.
create function pg_temp.est(p_actor uuid default pg_temp.tid(11), p_auth uuid default pg_temp.au(1))
returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.estimate_market_refresh(%L, %L)$q$, p_actor, p_auth))
$function$;
create function pg_temp.estj() returns jsonb language sql as $function$
  select pg_temp.est() -> 'estimate_json'
$function$;
-- What the estimate would be for the scope of the day, with the cap untouched.
create function pg_temp.expect_est(p_companies integer, p_news integer, p_estimate bigint,
  p_spent bigint default 0, p_held bigint default 0, p_runs integer default 0,
  p_limit integer default 3, p_decision text default 'admissible', p_active jsonb default null)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('today', pg_temp.today()::text,
    'companyCount', p_companies, 'newsTaskCount', p_news, 'estimatedMicroUsd', p_estimate,
    'capMicroUsd', 50000000, 'spentMicroUsd', p_spent, 'heldMicroUsd', p_held,
    'remainingMicroUsd', 50000000 - p_spent - p_held, 'manualRunsToday', p_runs,
    'manualDailyLimit', p_limit, 'scheduledRunPending', false, 'activeRun', p_active,
    'decision', p_decision)
$function$;
grant execute on function pg_temp.prompt(boolean), pg_temp.pv(), pg_temp.set(text),
  pg_temp.est(uuid, uuid), pg_temp.estj(),
  pg_temp.expect_est(integer, integer, bigint, bigint, bigint, integer, integer, text, jsonb)
  to public;

-- The door answers scheduled_run_pending after 03:37 UTC until the day's scheduled run exists, and a
-- suite cannot move the clock. So the suite keeps a finished scheduled run of today in place, marked by
-- its correlation id and left out of the counts of `written`, except where a test needs the day without
-- one.
create function pg_temp.sched_on() returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
    pg_temp.done(pg_catalog.jsonb_build_object('trigger', 'scheduled', 'requested_by_member_id', null,
      'run_date', pg_temp.today()::text, 'idempotency_key', 'scheduled:' || pg_temp.today()::text,
      'correlation_id', pg_temp.tid(97),
      'requested_at', pg_catalog.transaction_timestamp() - interval '5 hours',
      'started_at', pg_catalog.transaction_timestamp() - interval '4 hours',
      'ended_at', pg_catalog.transaction_timestamp() - interval '3 hours',
      'deadline_at', pg_catalog.transaction_timestamp() - interval '2 hours',
      'estimated_company_count', null, 'estimated_news_task_count', null,
      'estimated_micro_usd', null, 'remaining_at_request_micro_usd', null))))
$function$;
create function pg_temp.sched_off() returns void language sql as $function$
  select pg_temp.x($q$delete from app.market_refresh_requests where correlation_id = pg_temp.tid(97)$q$)
$function$;
grant execute on function pg_temp.sched_on(), pg_temp.sched_off() to public;
create function pg_temp.pending_at(p_at text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    $q$select private.market_refresh_scheduled_run_pending(%L::timestamptz)::text$q$, p_at))
$function$;
create function pg_temp.pending_now() returns text language sql as $function$
  select pg_temp.q($q$select private.market_refresh_scheduled_run_pending(
    pg_catalog.transaction_timestamp())::text$q$)
$function$;
grant execute on function pg_temp.pending_at(text), pg_temp.pending_now() to public;

select pg_temp.sched_on();
select pg_temp.prompt(false);

select is(pg_temp.est(p_auth => pg_temp.au(2)),
  '{"outcome": "actor_forbidden", "estimate_json": null}'::jsonb,
  'a Member paired with another Member''s auth user is forbidden');
select is(pg_temp.est(pg_temp.tid(12), pg_temp.au(2)),
  '{"outcome": "actor_forbidden", "estimate_json": null}'::jsonb, 'a revoked Member is forbidden');
select is(pg_temp.est(pg_temp.tid(99), pg_temp.au(1)),
  '{"outcome": "actor_forbidden", "estimate_json": null}'::jsonb, 'an unknown Member is forbidden');

-- The scope is p1, p2 and m1: j1 already has a job today, d1 is dormant and u1 nobody points at.
select is(pg_temp.estj(), pg_temp.expect_est(3, 0, 21000),
  'the scope counts the pointed and Member-tracked companies that have no job today, with the cap whole');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_refresh_runs
    where run_date = pg_temp.today()$q$), 0, 'and reading it created no run row');
set local role provena_migrator;
select is((select pg_catalog.string_agg(scope_row.scope_position || ':' || company_row.exa_company_id,
    ',' order by scope_row.scope_position)
  from private.market_refresh_scope_companies(pg_temp.today(), null) as scope_row
  join app.market_companies as company_row on company_row.id = scope_row.market_company_id),
  '1:exa-364-m1,2:exa-364-p1,3:exa-364-p2', 'in the daily door''s order: oldest snapshot first, then Exa id');
select is((select pg_catalog.count(*)::integer
  from private.market_refresh_scope_companies(pg_temp.today(), 2)), 2, 'a limit cuts the scope');
select is((select pg_catalog.count(*)::integer
  from private.market_refresh_scope_companies(pg_temp.today() + 1, null)), 4,
  'and another day has no jobs, so j1 is in its scope');
reset role;

select is(pg_temp.set('{"manual_refresh_max_companies": 2}'), 'changed',
  'the Member sets the manual company maximum to two');
select is(pg_temp.estj(), pg_temp.expect_est(2, 0, 14000),
  'and the estimate and the scope stop at it');
select is(pg_temp.set('{"manual_refresh_max_companies": 500}'), 'changed', 'and sets it back');

select pg_temp.prompt(true);
select is(pg_temp.estj(), pg_temp.expect_est(3, 7, 3766000),
  'with a research prompt active the news bound is the industries and the tracked companies');
select is(pg_temp.n($q$select private.market_refresh_news_task_bound(pg_temp.today())::text$q$), 7,
  'two industries (fintech and payments, however they are written) and five tracked companies');
select pg_temp.x($q$update app.market_companies set industries = array['Fintech', 'Payments', 'Cloud']
  where exa_company_id = 'exa-364-p2'$q$);
select is(pg_temp.n($q$select private.market_refresh_news_task_bound(pg_temp.today())::text$q$), 8,
  'a third industry of a pointed company counts');
select pg_temp.x($q$update app.market_companies set industries = array['fintech ']
  where exa_company_id = 'exa-364-p2'$q$);
select pg_temp.x($q$update app.market_companies set industries = array['Cloud']
  where exa_company_id = 'exa-364-u1'$q$);
select is(pg_temp.n($q$select private.market_refresh_news_task_bound(pg_temp.today())::text$q$), 7,
  'and an industry only an unpointed company has does not');
select pg_temp.x($q$update app.market_companies set industries = array['Gaming']
  where exa_company_id = 'exa-364-u1'$q$);
select is(pg_temp.set('{"manual_refresh_daily_limit": 1}'), 'changed', 'the limit is moved');
select is(pg_temp.estj() ->> 'manualDailyLimit', '1', 'and the estimate reads the current limit');
select is(pg_temp.set('{"manual_refresh_daily_limit": 3}'), 'changed', 'and moved back');

select pg_temp.runrow(pg_temp.today());
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 10000000,
    reserved_micro_usd = 5000000 where run_date = pg_temp.today()$q$);
select is(pg_temp.estj(), pg_temp.expect_est(3, 7, 3766000, 10000000, 5000000),
  'what is left of the cap is the day row''s cap less what it spent and holds');
select pg_temp.x($q$update app.market_refresh_runs set news_enqueued_at = pg_catalog.now(),
    news_enqueue_outcome = 'prompt_unavailable' where run_date = pg_temp.today()$q$);
select is(pg_temp.estj(), pg_temp.expect_est(3, 0, 21000, 10000000, 5000000),
  'a day whose news has been queued has no news bound');
select pg_temp.x($q$update app.market_refresh_runs set news_enqueued_at = null,
    news_enqueue_outcome = null where run_date = pg_temp.today()$q$);
select pg_temp.prompt(false);
select is(pg_temp.estj() ->> 'newsTaskCount', '0', 'and so does a day with no research prompt active');
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 0,
    reserved_micro_usd = 0 where run_date = pg_temp.today()$q$);
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_temp.today() - 100 where exa_company_id like 'exa-364-%'$q$);
select is(pg_temp.estj(), pg_temp.expect_est(0, 0, 0, p_decision => 'nothing_to_refresh'),
  'with no scope and no news the decision is nothing to refresh');
select pg_temp.x($q$update app.market_companies set tracking_status = 'tracked', quiet_since = null
  where exa_company_id like 'exa-364-%' and exa_company_id <> 'exa-364-d1'$q$);
select is(pg_temp.estj(), pg_temp.expect_est(3, 0, 21000), 'and with the companies back it is admissible again');

select is((select pg_catalog.string_agg(bad.setting || '=' || pg_temp.set('{"' || bad.setting || '": ' || bad.value || '}'),
    ',' order by bad.setting)
  from (values ('manual_refresh_daily_limit', 11), ('manual_refresh_max_companies', 2001),
    ('manual_refresh_max_companies', 0), ('refresh_headcount_move_min_percent', 101),
    ('refresh_headcount_move_min_people', 10001), ('refresh_openness_move_min_points', 0)
  ) as bad(setting, value)),
  'manual_refresh_daily_limit=invalid_request,manual_refresh_max_companies=invalid_request,'
  || 'manual_refresh_max_companies=invalid_request,refresh_headcount_move_min_people=invalid_request,'
  || 'refresh_headcount_move_min_percent=invalid_request,refresh_openness_move_min_points=invalid_request',
  'a Member cannot move a setting of this ticket outside the limits the catalogue names');
select is(pg_temp.set('{"manual_refresh_daily_limit": 10, "manual_refresh_max_companies": 2000,
    "refresh_headcount_move_min_percent": 100, "refresh_headcount_move_min_people": 10000,
    "refresh_openness_move_min_points": 100}'), 'changed', 'but can move each to its widest limit');
select is(pg_temp.set('{"manual_refresh_daily_limit": 3, "manual_refresh_max_companies": 500,
    "refresh_headcount_move_min_percent": 10, "refresh_headcount_move_min_people": 5,
    "refresh_openness_move_min_points": 10}'), 'changed', 'and back to the defaults');

-- ---------------------------------------------------------------------------
-- The request door
-- ---------------------------------------------------------------------------

create function pg_temp.kid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000364' || pg_catalog.lpad((p_n + 5000)::text, 4, '0'))::uuid
$function$;
-- The request door as the web runtime: the whole answer as json, and a short line of it.
create function pg_temp.reqj(p_key uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1), p_corr uuid default pg_temp.tid(91)) returns jsonb
language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.request_market_refresh(%L, %L, %L, %L)$q$,
    p_actor, p_auth, p_key, p_corr))
$function$;
create function pg_temp.req(p_key integer, p_actor integer default 11, p_auth integer default 1)
returns text language sql as $function$
  select (answer.j ->> 'outcome') || '|' || (answer.j ->> 'was_replayed')
  from (select pg_temp.reqj(pg_temp.kid(p_key), pg_temp.tid(p_actor), pg_temp.au(p_auth)) as j) as answer
$function$;
-- The id of a Member's request by the key they sent.
create function pg_temp.rid(p_key integer, p_member integer default 11) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.id::text from app.market_refresh_requests
    as request_row where request_row.idempotency_key = %L$q$,
    'member:' || pg_temp.tid(p_member)::text || ':' || pg_temp.kid(p_key)::text))::uuid
$function$;
-- How many rows the refresh doors have written, as one line: requests, jobs, events, audit rows.
create function pg_temp.written() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.market_refresh_requests
      where correlation_id <> pg_temp.tid(97))
    || '/' || (select pg_catalog.count(*) from app.job_runs as job_row
      where job_row.id in (select job_run_id from app.market_refresh_requests
        where correlation_id <> pg_temp.tid(97)))
    || '/' || (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/market-refresh.requested.v1' and idempotency_key like 'market-refresh.%')
    || '/' || (select pg_catalog.count(*) from app.audit_events
      where action = 'market_signals.refresh_requested')$q$)
$function$;
-- A terminal manual run written directly, requested today, with the job run of its own.
create function pg_temp.ended_manual(p_key text) returns uuid language plpgsql as $function$
declare document jsonb := pg_temp.done(pg_catalog.jsonb_build_object('run_date', pg_temp.today()::text,
  'idempotency_key', p_key, 'requested_at', pg_catalog.transaction_timestamp() - interval '5 hours',
  'started_at', pg_catalog.transaction_timestamp() - interval '4 hours',
  'ended_at', pg_catalog.transaction_timestamp() - interval '3 hours',
  'deadline_at', pg_catalog.transaction_timestamp() - interval '2 hours'));
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$, document));
  return (document ->> 'id')::uuid;
end
$function$;
grant execute on function pg_temp.kid(integer), pg_temp.reqj(uuid, uuid, uuid, uuid),
  pg_temp.req(integer, integer, integer), pg_temp.rid(integer, integer), pg_temp.written(),
  pg_temp.ended_manual(text) to public;

select is(pg_temp.reqj(pg_temp.kid(1), p_auth => pg_temp.au(2)),
  '{"outcome": "actor_forbidden", "request_id": null, "estimate_json": null, "was_replayed": false}'::jsonb,
  'a wrong auth user is forbidden');
select is(pg_temp.reqj(pg_temp.kid(1), pg_temp.tid(12), pg_temp.au(2)) ->> 'outcome', 'actor_forbidden',
  'a revoked Member is forbidden');
select is(pg_temp.reqj(null) ->> 'outcome', 'invalid_request', 'a request without a key is invalid');
select is(pg_temp.reqj(pg_temp.kid(1), p_corr => null) ->> 'outcome', 'invalid_request',
  'and so is one without a correlation id');
select is(pg_temp.written(), '0/0/0/0', 'and none of them wrote a row');

select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 49990000
  where run_date = pg_temp.today()$q$);
select is(pg_temp.reqj(pg_temp.kid(1)) ->> 'outcome', 'cap_too_low',
  'a cap with less left than the estimate refuses the request');
select is(pg_temp.reqj(pg_temp.kid(1)) -> 'estimate_json', pg_temp.expect_est(3, 0, 21000, 49990000,
  0, 0, 3, 'cap_too_low'), 'and answers with the estimate it was held to');
select is(pg_temp.written(), '0/0/0/0', 'and writes nothing');
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 49979000
  where run_date = pg_temp.today()$q$);
select is(pg_temp.estj() ->> 'decision', 'admissible',
  'with exactly the estimate left the request is admissible');
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 0
  where run_date = pg_temp.today()$q$);

select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_temp.today() - 100 where exa_company_id like 'exa-364-%'$q$);
select is(pg_temp.reqj(pg_temp.kid(1)) ->> 'outcome', 'nothing_to_refresh',
  'with no scope and no news there is nothing to refresh');
select is(pg_temp.written(), '0/0/0/0', 'and nothing is written');
select pg_temp.x($q$update app.market_companies set tracking_status = 'tracked', quiet_since = null
  where exa_company_id like 'exa-364-%' and exa_company_id <> 'exa-364-d1'$q$);

select is(pg_temp.set('{"manual_refresh_daily_limit": 0}'), 'changed', 'the Member stops manual refresh');
select is(pg_temp.reqj(pg_temp.kid(1)) ->> 'outcome', 'rate_limited', 'a limit of zero refuses every request');
select is(pg_temp.set('{"manual_refresh_daily_limit": 1}'), 'changed', 'and allows one a day');
select pg_temp.ended_manual('earlier-today');
select is(pg_temp.reqj(pg_temp.kid(1)) ->> 'outcome', 'rate_limited',
  'a manual run requested earlier today uses the allowance, whatever became of it');
select is(pg_temp.reqj(pg_temp.kid(1)) -> 'estimate_json' ->> 'manualRunsToday', '1',
  'and the answer counts it');
select is(pg_temp.written(), '1/1/0/0', 'and the refusals wrote nothing');
select pg_temp.x($q$update app.market_refresh_requests set run_date = run_date - 5
  where idempotency_key = 'earlier-today'$q$);
select is(pg_temp.set('{"manual_refresh_daily_limit": 3}'), 'changed',
  'a run of an earlier day does not count: with the limit back at three');
select is(pg_temp.estj() ->> 'manualRunsToday', '0', 'no run was requested today');

select is(pg_temp.req(1), 'queued|false', 'an admitted request is queued');
select is(pg_temp.req(1), 'queued|true', 'the same key replays it');
select is(pg_temp.written(), '2/2/1/1', 'and writes one run, one job, one event and one audit row');
select is(pg_temp.req(2, 13, 3), 'already_running|false', 'a second Member is refused while it is active');
select is(pg_temp.reqj(pg_temp.kid(2), pg_temp.tid(13), pg_temp.au(3)) -> 'estimate_json' ->> 'decision',
  'already_running', 'with the estimate that says why');
select is(pg_temp.reqj(pg_temp.kid(2), pg_temp.tid(13), pg_temp.au(3)) -> 'estimate_json' -> 'activeRun'
    ->> 'requestId', pg_temp.rid(1)::text, 'and the run that is active');
select is(pg_temp.written(), '2/2/1/1', 'and wrote nothing');

select is(pg_temp.q(pg_catalog.format($q$select request_row.trigger || '|' || request_row.status || '|'
    || (request_row.run_date = pg_temp.today())::text || '|'
    || (request_row.requested_by_member_id = pg_temp.tid(11))::text || '|'
    || request_row.estimated_company_count || '|' || request_row.estimated_news_task_count || '|'
    || request_row.estimated_micro_usd || '|' || request_row.remaining_at_request_micro_usd || '|'
    || (request_row.requested_at = pg_catalog.transaction_timestamp())::text || '|'
    || (request_row.deadline_at = least(pg_catalog.transaction_timestamp() + interval '120 minutes',
      pg_catalog.timezone('UTC', (pg_temp.today() + 1)::timestamp) + interval '15 minutes'))::text
    || '|' || (request_row.correlation_id = pg_temp.tid(91))::text || '|'
    || coalesce(request_row.started_at::text, '-') || '|' || coalesce(request_row.ended_at::text, '-')
    || '|' || coalesce(request_row.result_code, '-') || '|' || request_row.snapshots_queued
    || '|' || coalesce(request_row.companies_checked::text, '-')
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, pg_temp.rid(1))),
  'manual|queued|true|true|3|0|21000|50000000|true|true|true|-|-|-|0|-',
  'the run is queued with its estimate, its deadline and no counts');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || '|' || job_row.workload_lane || '|'
    || job_row.subject_type || '|' || (job_row.subject_id = %L)::text || '|' || job_row.status::text
    || '|' || job_row.attempt_number || '|'
    || (job_row.idempotency_key = 'market-refresh.run:' || %L::text)::text || '|'
    || (job_row.input_json = pg_catalog.jsonb_build_object('marketRefreshRequestId', %L::uuid))::text
    || '|' || coalesce(job_row.trigger_kind, '-') || '|' || coalesce(job_row.refresh_bucket::text, '-')
    || '|' || (job_row.workflow_outbox_event_id is not null)::text
    from app.market_refresh_requests as request_row
    join app.job_runs as job_row on job_row.id = request_row.job_run_id
    where request_row.id = %L$q$, pg_temp.rid(1), pg_temp.rid(1), pg_temp.rid(1), pg_temp.rid(1))),
  'run-market-refresh-request-v1|interactive|market_refresh_request|true|pending|1|true|true|-|-|true',
  'its job run is interactive, pending, keyed by the request and tied to its event');
select is(pg_temp.q(pg_catalog.format($q$select event_row.aggregate_type || '|' || event_row.event_type
    || '|' || event_row.payload_schema_version || '|' || event_row.status::text || '|'
    || (event_row.idempotency_key = 'market-refresh.requested.v1:' || job_row.id::text)::text
    || '|' || (event_row.aggregate_id = request_row.id)::text || '|'
    || (event_row.correlation_id = pg_temp.tid(91))::text || '|'
    || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
      from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row(key)) || '|'
    || (event_row.payload_json ->> 'recordId' = job_row.id::text)::text || '|'
    || (event_row.payload_json ->> 'outboxEventId' = event_row.id::text)::text || '|'
    || (event_row.payload_json ->> 'correlationId' = pg_temp.tid(91)::text)::text || '|'
    || (event_row.payload_json -> 'companyId' = 'null'::jsonb
      and event_row.payload_json -> 'roleId' = 'null'::jsonb
      and event_row.payload_json -> 'candidacyId' = 'null'::jsonb
      and event_row.payload_json -> 'causationId' = 'null'::jsonb)::text
    from app.market_refresh_requests as request_row
    join app.job_runs as job_row on job_row.id = request_row.job_run_id
    join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id
    where request_row.id = %L$q$, pg_temp.rid(1))),
  'market_refresh_request|provena/market-refresh.requested.v1|1|pending|true|true|true|'
  || 'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion'
  || '|true|true|true|true',
  'its event holds exactly the envelope: ids and nulls, with the job as the record');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || '|'
    || (audit_row.member_id = pg_temp.tid(11))::text || '|'
    || (audit_row.request_id = %L)::text || '|' || (audit_row.correlation_id = pg_temp.tid(91))::text
    || '|' || (audit_row.before_json is null)::text || '|'
    || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key))
    || '|' || (audit_row.after_json::text like '%%Name of%%')::text
    || '|' || (audit_row.after_json ->> 'estimatedMicroUsd')
    from app.audit_events as audit_row
    where audit_row.action = 'market_signals.refresh_requested' and audit_row.resource_id = %L$q$,
    pg_temp.kid(1), pg_temp.rid(1))),
  'member|true|true|true|true|companyCount,estimatedMicroUsd,newsTaskCount,trigger|false|21000',
  'one audit row holds the Member, the key and the estimate and no company text');

-- A run that outlived its deadline is closed by the next request, which then queues its own.
select pg_temp.x(pg_catalog.format($q$update app.market_refresh_requests set
    requested_at = pg_catalog.transaction_timestamp() - interval '3 hours',
    deadline_at = pg_catalog.transaction_timestamp() - interval '1 hour' where id = %L$q$, pg_temp.rid(1)));
select is(pg_temp.estj() -> 'activeRun', 'null'::jsonb,
  'an overdue run no longer reads as active, though no door has closed it yet');
select is(pg_temp.estj() ->> 'decision', 'admissible',
  'so the estimate does not answer already_running for it');
select is(pg_temp.q(pg_catalog.format($q$select status from app.market_refresh_requests where id = %L$q$,
  pg_temp.rid(1))), 'queued', 'and the estimate, which writes nothing, left it as it was');
select is(pg_temp.req(2, 13, 3), 'queued|false',
  'the next request after the deadline is admitted');
select is(pg_temp.q(pg_catalog.format($q$select request_row.status || '|' || request_row.result_code || '|'
    || (request_row.ended_at = request_row.deadline_at)::text || '|'
    || (request_row.started_at = request_row.ended_at)::text || '|'
    || request_row.companies_checked || '/' || request_row.news_tasks_run || '/'
    || request_row.signals_gained || '/' || request_row.signals_lost || '/'
    || request_row.companies_added || '/' || request_row.spend_micro_usd
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, pg_temp.rid(1))),
  'failed|deadline_passed|true|true|0/0/0/0/0/0',
  'the overdue run ended failed at its deadline with its counts, and was never started');
select is(pg_temp.q(pg_catalog.format($q$select job_row.status::text || '|' || job_row.error_code || '|'
    || (job_row.completed_at is not null)::text || '|' || (job_row.claim_token is null)::text
    from app.market_refresh_requests as request_row
    join app.job_runs as job_row on job_row.id = request_row.job_run_id
    where request_row.id = %L$q$, pg_temp.rid(1))),
  'failed|deadline_passed|true|true', 'its job run is failed with the same code');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_requests
    where status in ('queued', 'running')$q$)::integer, 1, 'and exactly one run is active');
select is(pg_temp.written(), '3/3/2/2', 'the second Member''s request wrote its own run, job, event and audit row');

-- ---------------------------------------------------------------------------
-- The scheduled open, the claim, the snapshot queue and progress of the second Member's run
-- ---------------------------------------------------------------------------

create function pg_temp.jobof(p_request uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.job_run_id::text
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, p_request))::uuid
$function$;
create function pg_temp.req_of(p_job uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.id::text
    from app.market_refresh_requests as request_row where request_row.job_run_id = %L$q$, p_job))::uuid
$function$;
create function pg_temp.opn(p_corr integer default 92) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.open_scheduled_market_refresh(%L)$q$,
    pg_temp.tid(p_corr)))
$function$;
create function pg_temp.clm(p_job uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.claim_market_refresh_request(%L)$q$, p_job))
$function$;
create function pg_temp.qs(p_job uuid, p_batch integer default 250) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.queue_market_refresh_snapshots(%L, %L)$q$,
    p_job, p_batch))
$function$;
create function pg_temp.qn(p_job uuid, p_available boolean default true, p_corr integer default 93)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.queue_market_refresh_news(%L, %L, %L)$q$,
    p_job, pg_temp.tid(p_corr), p_available))
$function$;
create function pg_temp.prg(p_job uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.read_market_refresh_request_progress(%L)$q$,
    p_job))
$function$;
create function pg_temp.stl(p_job uuid, p_code text default null) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.settle_market_refresh_request(%L, %L)$q$,
    p_job, p_code))
$function$;
create function pg_temp.dlq(p_job uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.dead_letter_market_refresh_request(%L)$q$,
    p_job))
$function$;
create function pg_temp.active() returns jsonb language sql as $function$
  select pg_temp.wj($q$select * from private.load_active_market_refresh()$q$)
$function$;
-- A request as one line: status, result code, whether it started and ended, then its counts.
create function pg_temp.line(p_request uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.status || '|' || coalesce(request_row.result_code, '-')
    || '|' || (request_row.started_at is not null)::text || '|' || (request_row.ended_at is not null)::text
    || '|' || coalesce(request_row.companies_checked::text, '-') || '/' || coalesce(request_row.news_tasks_run::text, '-')
    || '/' || coalesce(request_row.signals_gained::text, '-') || '/' || coalesce(request_row.signals_lost::text, '-')
    || '/' || coalesce(request_row.companies_added::text, '-') || '/' || coalesce(request_row.spend_micro_usd::text, '-')
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, p_request))
$function$;
-- A job run as one line: status, error code and whether the claim is held.
create function pg_temp.jline(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || '|' || coalesce(job_row.error_code, '-')
    || '|' || (job_row.claim_token is not null)::text || '|' || (job_row.lease_expires_at is not null)::text
    from app.job_runs as job_row where job_row.id = %L$q$, p_job))
$function$;
-- The jobs a request linked, by kind, as one line.
create function pg_temp.links(p_request uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(kind || '=' || total, ',' order by kind)
    from (select link_row.kind, pg_catalog.count(*) as total from app.market_refresh_request_jobs as link_row
      where link_row.request_id = %L group by link_row.kind) as grouped$q$, p_request)), '-')
$function$;
grant execute on function pg_temp.jobof(uuid), pg_temp.req_of(uuid), pg_temp.opn(integer),
  pg_temp.clm(uuid), pg_temp.qs(uuid, integer), pg_temp.qn(uuid, boolean, integer),
  pg_temp.prg(uuid), pg_temp.stl(uuid, text), pg_temp.dlq(uuid), pg_temp.active(),
  pg_temp.line(uuid), pg_temp.jline(uuid), pg_temp.links(uuid) to public;

-- The second Member's run is active and queued. The scheduled open looks at the day without the
-- suite's finished scheduled run.
select pg_temp.sched_off();
select is(pg_temp.opn(), pg_catalog.jsonb_build_object('outcome', 'manual_running',
    'request_id', pg_temp.rid(2, 13), 'wait_until', pg_temp.q(pg_catalog.format(
      $q$select to_json(deadline_at)#>>'{}' from app.market_refresh_requests where id = %L$q$,
      pg_temp.rid(2, 13)))::timestamptz),
  'the scheduled open waits for an active manual run until its deadline');
select is(pg_temp.wj($q$select * from private.open_scheduled_market_refresh(null)$q$),
  '{"outcome": "invalid_request", "request_id": null, "wait_until": null}'::jsonb,
  'and refuses a call without a correlation id');
select is(pg_temp.written(), '3/3/2/2', 'neither wrote anything');
select is(pg_temp.active() ->> 'outcome' || '|' || (pg_temp.active() ->> 'trigger') || '|'
    || (pg_temp.active() ->> 'request_id' = pg_temp.rid(2, 13)::text)::text, 'active|manual|true',
  'the news cron sees the manual run as active');
select pg_temp.sched_on();

select is(pg_temp.clm(null), '{"outcome": "not_found", "request_id": null, "trigger": null, "deadline_at": null, "was_replayed": false}'::jsonb,
  'a claim without a job is not found');
select is(pg_temp.clm(pg_temp.tid(999)) ->> 'outcome', 'not_found', 'and so is a claim of an unknown job');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(1))) ->> 'outcome', 'stale',
  'a claim of a run that was closed is stale');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'outcome', 'stale',
  'the snapshot queue refuses a run that has not been claimed');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'outcome', 'stale',
  'and so does the news queue');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(2, 13))) - 'request_id' - 'deadline_at',
  '{"outcome": "claimed", "trigger": "manual", "was_replayed": false}'::jsonb,
  'the function claims its run');
select is(pg_temp.line(pg_temp.rid(2, 13)), 'running|-|true|false|-/-/-/-/-/-', 'which starts it');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(2, 13))), 'processing|-|true|true',
  'and holds its job run with a claim and a lease');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.lease_expires_at = request_row.deadline_at)::text
    from app.market_refresh_requests as request_row
    join app.job_runs as job_row on job_row.id = request_row.job_run_id
    where request_row.id = %L$q$, pg_temp.rid(2, 13))), 'true', 'the lease ends at the run''s deadline');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'was_replayed', 'true',
  'a second claim of a running run is a replay');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(2, 13))), 'processing|-|true|true',
  'and changes nothing');

-- m1 has an older snapshot, so its turn comes after the two that have never been looked up.
select pg_temp.snap(pg_temp.job('exa-364-m1', pg_temp.today() - 3), pg_temp.today() - 3);
set local role provena_migrator;
select is((select pg_catalog.string_agg(company_row.exa_company_id, ',' order by scope_row.scope_position)
  from private.market_refresh_scope_companies(pg_temp.today(), null) as scope_row
  join app.market_companies as company_row on company_row.id = scope_row.market_company_id),
  'exa-364-p1,exa-364-p2,exa-364-m1', 'so the scope runs p1, p2, m1');
reset role;

select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13)), 0) ->> 'outcome', 'invalid_request',
  'a batch of zero is invalid');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13)), 251) ->> 'outcome', 'invalid_request',
  'and so is a batch over 250');
select is(pg_temp.wj($q$select * from private.queue_market_refresh_snapshots(null, 1)$q$) ->> 'outcome',
  'invalid_request', 'and a missing job');
select is(pg_temp.qs(pg_temp.tid(999), 1) ->> 'outcome', 'stale', 'an unknown job is stale');

-- The cap has room for two lookups: the first batch queues one, the second queues one and defers the
-- third company.
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 50000000 - 14000
  where run_date = pg_temp.today()$q$);
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13)), 1),
  '{"outcome": "queued", "queued_count": 1, "has_more": true, "cap_deferred_count": 0}'::jsonb,
  'the first batch queues one company and says there is more');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13)), 1),
  '{"outcome": "queued", "queued_count": 1, "has_more": false, "cap_deferred_count": 1}'::jsonb,
  'the second queues one, and defers the one the cap cannot pay for');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13)), 1),
  '{"outcome": "already_queued", "queued_count": 0, "has_more": false, "cap_deferred_count": 0}'::jsonb,
  'and the queue is finished');
select is(pg_temp.q(pg_catalog.format($q$select request_row.snapshots_queued || '|' || request_row.snapshots_cap_deferred
    || '|' || (request_row.snapshots_queued_at is not null)::text
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, pg_temp.rid(2, 13))),
  '2|1|true', 'the request counts what it queued and deferred');
select is(pg_temp.links(pg_temp.rid(2, 13)), 'snapshot=2', 'and links its two jobs');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.exa_company_id, ',' order by company_row.exa_company_id)
  from app.job_runs as job_row
  join app.market_companies as company_row on company_row.id = job_row.subject_id
  where job_row.job_type = 'refresh-market-company-v1' and job_row.refresh_bucket = pg_temp.today()$q$),
  'exa-364-j1,exa-364-p1,exa-364-p2', 'the jobs are the first two of the scope, and m1 has none today');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_runs
    where run_date = pg_temp.today() and snapshot_enqueued_at is null and snapshots_queued = 0$q$)::integer, 1,
  'the queue did not stamp the day''s run row');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_runs
    where tracking_settled_at is not null$q$)::integer, 0, 'and did not run the dormancy pass');

-- The job a manual run queues is the job the daily door queues.
create function pg_temp.shape(p_company text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.job_type || '|' || job_row.workload_lane || '|'
      || job_row.subject_type || '|' || job_row.attempt_number || '|'
      || (job_row.idempotency_key = 'market-company.refresh:' || company_row.id::text || ':'
        || pg_catalog.to_char(pg_temp.today(), 'YYYY-MM-DD'))::text || '|'
      || (job_row.input_json = pg_catalog.jsonb_build_object('marketCompanyId', company_row.id))::text
      || '|' || (job_row.refresh_bucket = pg_temp.today())::text || '|' || coalesce(job_row.trigger_kind, '-')
      || '|' || event_row.aggregate_type || '|' || event_row.event_type || '|'
      || event_row.payload_schema_version || '|' || event_row.status::text || '|'
      || (event_row.idempotency_key = 'market-company.refresh.requested.v1:' || job_row.id::text)::text
      || '|' || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
        from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row(key))
      || '|' || (event_row.payload_json ->> 'recordId' = job_row.id::text)::text
      || '|' || (event_row.aggregate_id = company_row.id)::text
    from app.job_runs as job_row
    join app.market_companies as company_row on company_row.id = job_row.subject_id
    join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id
    where company_row.exa_company_id = %L and job_row.job_type = 'refresh-market-company-v1'
      and job_row.refresh_bucket = pg_temp.today()$q$, p_company))
$function$;
grant execute on function pg_temp.shape(text) to public;
select is(pg_temp.shape('exa-364-p1'),
  'refresh-market-company-v1|bulk|market_company|1|true|true|true|-|market_company|'
  || 'provena/market-company.refresh.requested.v1|1|pending|true|'
  || 'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion'
  || '|true|true', 'a queued snapshot job is a bulk job of its company with the refresh event');

select is(pg_temp.prg(pg_temp.jobof(pg_temp.rid(2, 13))),
  '{"outcome": "read", "status": "running", "trigger": "manual", "pending_snapshot_jobs": 2,
    "pending_news_tasks": 0, "snapshot_queue_done": true, "news_queue_done": false,
    "deadline_passed": false}'::jsonb, 'progress counts the two pending linked jobs');
select is(pg_temp.prg(pg_temp.tid(999)) ->> 'outcome', 'not_found', 'and an unknown job is not found');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(2, 13)), false),
  '{"outcome": "configuration_unavailable", "industry_tasks": 0, "company_tasks": 0}'::jsonb,
  'a run that cannot run news records configuration_unavailable');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(2, 13)), true) ->> 'outcome', 'configuration_unavailable',
  'and a repeat answers what was recorded');
select is(pg_temp.q(pg_catalog.format($q$select request_row.news_outcome || '|' || (request_row.news_queued_at is not null)::text
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, pg_temp.rid(2, 13))),
  'configuration_unavailable|true', 'on the request');
select is(pg_temp.prg(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'news_queue_done', 'true', 'which finishes the news queue');
select is(pg_temp.trap(pg_catalog.format($q$select * from private.queue_market_refresh_news(%L, %L, null)$q$,
    pg_temp.jobof(pg_temp.rid(2, 13)), pg_temp.tid(93))), '22023',
  'a call that does not say whether news is available is refused');

-- ---------------------------------------------------------------------------
-- Settle, and a run that spent the cap
-- ---------------------------------------------------------------------------

-- Every job a request linked ends, and each linked snapshot job gets the snapshot it answered.
create function pg_temp.finish_jobs(p_request uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set status = 'succeeded',
      completed_at = pg_catalog.now()
    where id in (select job_run_id from app.market_refresh_request_jobs where request_id = %L)$q$, p_request))
$function$;
create function pg_temp.link_job(p_request uuid, p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.id::text from app.market_refresh_request_jobs as link_row
    join app.job_runs as job_row on job_row.id = link_row.job_run_id
    join app.market_companies as company_row on company_row.id = job_row.subject_id
    where link_row.request_id = %L and company_row.exa_company_id = %L$q$, p_request, p_exa))::uuid
$function$;
grant execute on function pg_temp.finish_jobs(uuid), pg_temp.link_job(uuid, text) to public;

select pg_temp.finish_jobs(pg_temp.rid(2, 13));
select pg_temp.snap(pg_temp.link_job(pg_temp.rid(2, 13), 'exa-364-p1'), pg_temp.today(), 'observed', 100,
  1000000, 'seed', pg_temp.today() - 400);
select pg_temp.snap(pg_temp.link_job(pg_temp.rid(2, 13), 'exa-364-p2'), pg_temp.today(), 'uncertain');
select is(pg_temp.prg(pg_temp.jobof(pg_temp.rid(2, 13))),
  '{"outcome": "read", "status": "running", "trigger": "manual", "pending_snapshot_jobs": 0,
    "pending_news_tasks": 0, "snapshot_queue_done": true, "news_queue_done": true,
    "deadline_passed": false}'::jsonb, 'progress waits for nothing once the linked jobs end');

select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(2, 13)), 'made_up'),
  '{"outcome": "invalid_request", "status": null}'::jsonb, 'a failure code outside the two is invalid');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(2, 13)), 'retries_exhausted') ->> 'outcome', 'invalid_request',
  'including the one only the dead-letter door writes');
select is(pg_temp.stl(pg_temp.tid(999)) ->> 'outcome', 'not_found', 'an unknown job is not found');
select is(pg_temp.line(pg_temp.rid(2, 13)), 'running|-|true|false|-/-/-/-/-/-', 'and nothing was settled');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(2, 13))),
  '{"outcome": "settled", "status": "stopped_at_cap"}'::jsonb,
  'a run whose queue deferred a company for the cap settles as stopped at the cap');
select is(pg_temp.line(pg_temp.rid(2, 13)), 'stopped_at_cap|-|true|true|2/0/0/0/0/14000',
  'with the companies it checked and the spend of their reservations');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(2, 13))), 'succeeded|-|false|false',
  'and its job run succeeded with the claim cleared');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(2, 13))),
  '{"outcome": "unchanged", "status": "stopped_at_cap"}'::jsonb, 'a repeat changes nothing');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(2, 13)), 'deadline_passed') ->> 'outcome', 'unchanged',
  'whatever code it carries');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'outcome', 'stale', 'a claim after the end is stale');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(2, 13))) ->> 'outcome', 'stale', 'and so is a queue');
select is(pg_temp.active() ->> 'outcome', 'none', 'no run is active');

-- The third run: the news is asked once, the tasks are linked, and what they spent is counted.
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 0
  where run_date = pg_temp.today()$q$);
select is(pg_temp.set('{"manual_refresh_daily_limit": 10}'), 'changed', 'the limit is raised to ten');
select pg_temp.prompt(true);
select is(pg_temp.estj(), pg_temp.expect_est(1, 7, 3752000, p_runs => 2, p_limit => 10),
  'the estimate is one company and the news bound');
select is(pg_temp.req(3), 'queued|false', 'a third run is requested');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(3))) ->> 'outcome', 'claimed', 'and claimed');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(3))),
  '{"outcome": "queued", "queued_count": 1, "has_more": false, "cap_deferred_count": 0}'::jsonb,
  'it queues the one company in scope');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(3))),
  '{"outcome": "queued", "industry_tasks": 2, "company_tasks": 5}'::jsonb,
  'it asks for the day''s news, which queues two industry tasks and five company tasks');
select is(pg_temp.links(pg_temp.rid(3)), 'news=7,snapshot=1', 'the run links its snapshot job and its seven tasks');
select is(pg_temp.q($q$select (run_row.news_enqueued_at is not null)::text || '|' || run_row.news_enqueue_outcome
    || '|' || run_row.news_industry_tasks || '|' || run_row.news_company_tasks
  from app.market_refresh_runs as run_row where run_row.run_date = pg_temp.today()$q$), 'true|queued|2|5',
  'the day''s news door stamped the day''s run row');
select is(pg_temp.q(pg_catalog.format($q$select request_row.news_outcome || '|' || (request_row.news_queued_at is not null)::text
    from app.market_refresh_requests as request_row where request_row.id = %L$q$, pg_temp.rid(3))),
  'queued|true', 'and the request');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(3)), false) ->> 'outcome', 'queued',
  'a repeat answers what was recorded');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_tasks
    where research_on = pg_temp.today()$q$)::integer, 7, 'and queued nothing more');
select is(pg_temp.wj($q$select * from private.enqueue_market_news_research('00000000-0000-4000-8000-000003640099')$q$)
    ->> 'outcome', 'already_enqueued', 'the 05:13 door then answers already_enqueued');
select is(pg_temp.prg(pg_temp.jobof(pg_temp.rid(3))),
  '{"outcome": "read", "status": "running", "trigger": "manual", "pending_snapshot_jobs": 1,
    "pending_news_tasks": 7, "snapshot_queue_done": true, "news_queue_done": true,
    "deadline_passed": false}'::jsonb, 'progress waits for the snapshot job and the seven tasks');
-- The first task researched with a call that cost 480000 and queued a candidate whose lookup cost 7000;
-- the other six expired without a call. The snapshot of the one company was observed.
create function pg_temp.finish_news(p_request uuid) returns void language plpgsql as $function$
declare
  first_task uuid;
  ai_run uuid := pg_catalog.gen_random_uuid();
  task_reservation uuid := pg_catalog.gen_random_uuid();
  candidate_reservation uuid := pg_catalog.gen_random_uuid();
begin
  select task_row.id into first_task
  from app.market_refresh_request_jobs as link_row
  join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
  where link_row.request_id = p_request and link_row.kind = 'news'
  order by task_row.selection_rank limit 1;
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
      idempotency_key, input_manifest_json)
    values (%L, 'market_news_research', 'aa000000-0000-4000-8000-000000000001', 'openai',
      'gpt-6-sol', 'processing', 'fixture:' || %L::text, '{}'::jsonb);
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, (select id from app.market_refresh_runs where run_date = pg_temp.today()),
      'news_research', 'fixture:' || %L::text, 500000, 'settled', 480000, true, pg_catalog.now()),
      (%L, (select id from app.market_refresh_runs where run_date = pg_temp.today()),
      'exa_company_lookup', 'fixture:' || %L::text, 7000, 'settled', 7000, true, pg_catalog.now());
    update app.market_news_tasks set status = 'expired', result_code = 'expired'
      where id <> %L and id in (select task_row.id from app.market_refresh_request_jobs as link_row
        join app.market_news_tasks as task_row on task_row.job_run_id = link_row.job_run_id
        where link_row.request_id = %L);
    update app.market_news_tasks set ai_run_id = %L,
      prompt_version_id = 'aa000000-0000-4000-8000-000000000001', reservation_id = %L,
      status = 'recorded', result_code = 'recorded' where id = %L;
    insert into app.market_news_company_candidates (task_id, ordinal, kind, detail, strength,
      occurred_on, source_url, publisher, status, reservation_id, cost_micro_usd, cost_reported,
      dispatched_at, settled_at)
    values (%L, 1, 'layoffs', 'scale_major', 'high', pg_temp.today() - 5, 'https://news.example.test/a',
      'news.example.test', 'unconfirmed', %L, 7000, true, pg_catalog.now(), pg_catalog.now())$q$,
    ai_run, ai_run, task_reservation, task_reservation, candidate_reservation, candidate_reservation,
    first_task, p_request, ai_run, task_reservation, first_task, first_task, candidate_reservation));
end
$function$;
grant execute on function pg_temp.finish_news(uuid) to public;

select pg_temp.finish_jobs(pg_temp.rid(3));
select pg_temp.snap(pg_temp.link_job(pg_temp.rid(3), 'exa-364-m1'), pg_temp.today(), 'observed', 120);
select pg_temp.finish_news(pg_temp.rid(3));
select is(pg_temp.prg(pg_temp.jobof(pg_temp.rid(3))) ->> 'pending_news_tasks', '0',
  'progress sees every task end');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(3))),
  '{"outcome": "settled", "status": "completed"}'::jsonb, 'the run completes');
select is(pg_temp.line(pg_temp.rid(3)), 'completed|-|true|true|1/1/0/0/0/494000',
  'with one company checked, one research call made and the spend of the snapshot, the call and the lookup');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(3))), 'succeeded|-|false|false', 'and its job run succeeded');

-- A fourth run: the news has been asked today, so it records that and queues nothing.
create function pg_temp.newco(p_n integer) returns void language plpgsql as $function$
declare exa text := 'exa-364-n' || p_n::text;
begin
  perform pg_temp.track(exa);
  perform pg_temp.point(exa);
end
$function$;
grant execute on function pg_temp.newco(integer) to public;
select pg_temp.newco(1);
select is(pg_temp.estj() ->> 'newsTaskCount', '0', 'a day whose news was queued has no news bound');
select is(pg_temp.req(4), 'queued|false', 'a fourth run is requested for the new company');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(4))) ->> 'outcome', 'claimed', 'and claimed');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.rid(4))) ->> 'queued_count', '1', 'it queues the new company');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.rid(4)), true),
  '{"outcome": "already_enqueued", "industry_tasks": 0, "company_tasks": 0}'::jsonb,
  'and gets already_enqueued from the news door');
select is(pg_temp.links(pg_temp.rid(4)), 'snapshot=1', 'with no task linked to it');
select pg_temp.finish_jobs(pg_temp.rid(4));
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(4))) ->> 'status', 'completed', 'the run completes');
select is(pg_temp.line(pg_temp.rid(4)), 'completed|-|true|true|0/0/0/0/0/0',
  'with no snapshot written, nothing checked and nothing spent');

-- A run that cannot start says so, spends nothing and queues nothing.
select pg_temp.newco(2);
select is(pg_temp.req(5), 'queued|false', 'a fifth run is requested');
select is(pg_temp.clm(pg_temp.jobof(pg_temp.rid(5))) ->> 'outcome', 'claimed', 'and claimed');
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(5)), 'configuration_unavailable'),
  '{"outcome": "settled", "status": "failed"}'::jsonb, 'with the refresh gate off it settles failed');
select is(pg_temp.line(pg_temp.rid(5)), 'failed|configuration_unavailable|true|true|0/0/0/0/0/0',
  'with the reason, no spend');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(5))), 'failed|configuration_unavailable|false|false',
  'and its job run failed with it');
select is(pg_temp.links(pg_temp.rid(5)), '-', 'and no job was queued');

-- A run past its deadline that the function notices itself.
select pg_temp.newco(3);
select is(pg_temp.req(6), 'queued|false', 'a sixth run is requested');
select pg_temp.clm(pg_temp.jobof(pg_temp.rid(6)));
select is(pg_temp.stl(pg_temp.jobof(pg_temp.rid(6)), 'deadline_passed') ->> 'status', 'failed',
  'a run the function finds past its deadline settles failed');
select is(pg_temp.line(pg_temp.rid(6)), 'failed|deadline_passed|true|true|0/0/0/0/0/0', 'with that reason');

-- Dead letter: a run whose retries ran out keeps what it did.
select pg_temp.newco(4);
select is(pg_temp.req(7), 'queued|false', 'a seventh run is requested');
select pg_temp.clm(pg_temp.jobof(pg_temp.rid(7)));
select pg_temp.qs(pg_temp.jobof(pg_temp.rid(7)));
select is(pg_temp.dlq(pg_temp.jobof(pg_temp.rid(7))), '{"outcome": "dead_lettered"}'::jsonb,
  'a running run is dead-lettered');
select is(pg_temp.line(pg_temp.rid(7)), 'failed|retries_exhausted|true|true|0/0/0/0/0/0',
  'it failed with retries exhausted, with its counts');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.rid(7))), 'dead_lettered|retries_exhausted|false|false',
  'its job run is dead-lettered');
select is(pg_temp.links(pg_temp.rid(7)), 'snapshot=3', 'and the jobs it queued stay linked');
select is(pg_temp.dlq(pg_temp.jobof(pg_temp.rid(7))), '{"outcome": "replayed"}'::jsonb, 'a repeat is a replay');
select is(pg_temp.dlq(pg_temp.jobof(pg_temp.rid(2, 13))), '{"outcome": "replayed"}'::jsonb,
  'as is the dead-letter of a run that ended another way');
select is(pg_temp.dlq(pg_temp.tid(999)), '{"outcome": "not_found"}'::jsonb, 'an unknown job is not found');
select is(pg_temp.wj($q$select * from private.dead_letter_market_refresh_request(null)$q$),
  '{"outcome": "not_found"}'::jsonb, 'and so is no job');
select pg_temp.newco(5);
select is(pg_temp.req(8), 'queued|false', 'an eighth run is requested');
select is(pg_temp.dlq(pg_temp.jobof(pg_temp.rid(8))), '{"outcome": "dead_lettered"}'::jsonb,
  'a run no function ever claimed is dead-lettered too');
select is(pg_temp.line(pg_temp.rid(8)), 'failed|retries_exhausted|true|true|0/0/0/0/0/0',
  'and carries its end as its start');
select is(pg_temp.active() ->> 'outcome', 'none', 'no run is active');

-- ---------------------------------------------------------------------------
-- The scheduled run: opened by the 03:37 cron, watched by its function, settled with the day's work
-- ---------------------------------------------------------------------------

select pg_temp.sched_off();

-- Whatever the time the suite runs at, the estimate says what the helper says of this moment, and the
-- decision is scheduled_run_pending exactly when the helper says so.
select is(pg_temp.estj() ->> 'scheduledRunPending', pg_temp.pending_now(),
  'the estimate carries whether the scheduled run is pending');
select is((pg_temp.estj() ->> 'decision' = 'scheduled_run_pending') = (pg_temp.pending_now() = 'true'), true,
  'and the decision is scheduled_run_pending exactly then');

-- Yesterday's scheduled run never ended and its deadline has passed.
select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
  pg_temp.scheduled(pg_catalog.jsonb_build_object(
    'run_date', (pg_temp.today() - 1)::text,
    'idempotency_key', 'scheduled:' || (pg_temp.today() - 1)::text,
    'requested_at', pg_catalog.transaction_timestamp() - interval '30 hours',
    'started_at', pg_catalog.transaction_timestamp() - interval '30 hours',
    'deadline_at', pg_catalog.transaction_timestamp() - interval '1 hour'))));
select is(pg_temp.active() ->> 'outcome', 'none',
  'the news cron does not wait for a run past its deadline');
select is(pg_temp.estj() -> 'activeRun', 'null'::jsonb,
  'the estimate does not show it as an active run, whatever the door has yet to close');

select is(pg_temp.opn() ->> 'outcome', 'opened', 'the 03:37 cron opens the day''s run');
select is(pg_temp.q($q$select request_row.status || '|' || request_row.result_code || '|'
    || (request_row.ended_at = request_row.deadline_at)::text
  from app.market_refresh_requests as request_row
  where request_row.idempotency_key = 'scheduled:' || (pg_temp.today() - 1)::text$q$),
  'failed|deadline_passed|true', 'after closing yesterday''s run that had outlived its deadline');
select is(pg_temp.q($q$select request_row.trigger || '|' || request_row.status || '|'
    || (request_row.run_date = pg_temp.today())::text || '|'
    || (request_row.requested_by_member_id is null)::text || '|'
    || (request_row.started_at = pg_catalog.transaction_timestamp())::text || '|'
    || (request_row.deadline_at = pg_catalog.timezone('UTC', (pg_temp.today() + 1)::timestamp)
      + interval '30 minutes')::text || '|'
    || (request_row.estimated_micro_usd is null)::text || '|' || request_row.snapshots_queued
    from app.market_refresh_requests as request_row
    where request_row.idempotency_key = 'scheduled:' || pg_temp.today()::text$q$),
  'scheduled|running|true|true|true|true|true|0',
  'the day''s run is running from the moment it opened, with its deadline at 00:30 UTC the next day');
select is(pg_temp.jline(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)), 'pending|-|false|false',
  'with a job run waiting for its function');
select is(pg_temp.q($q$select event_row.event_type || '|' || event_row.aggregate_type || '|'
    || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
      from pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row(key))
  from app.market_refresh_requests as request_row
  join app.job_runs as job_row on job_row.id = request_row.job_run_id
  join app.outbox_events as event_row on event_row.id = job_row.workflow_outbox_event_id
  where request_row.idempotency_key = 'scheduled:' || pg_temp.today()::text$q$),
  'provena/market-refresh.requested.v1|market_refresh_request|'
  || 'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'and the same ids-only event a manual run writes');
select is(pg_temp.opn() ->> 'outcome', 'already_open', 'a second open finds the run');
select is(pg_temp.opn() ->> 'request_id', pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$), 'and names it');
select is(pg_temp.active() ->> 'trigger', 'scheduled', 'the run is the active one');
select is(pg_temp.req(9), 'already_running|false', 'a manual request while it runs is refused');
select is(pg_temp.reqj(pg_temp.kid(9)) -> 'estimate_json' -> 'activeRun' ->> 'trigger', 'scheduled',
  'naming the scheduled run');
select is(pg_temp.written(), '11/11/9/8', 'and writes nothing');

select is(pg_temp.clm(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)) ->> 'was_replayed', 'true',
  'the function claims a run that was born running');
select is(pg_temp.qs(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)) ->> 'outcome', 'stale',
  'and the scheduled run never queues snapshots through the manual door');
select is(pg_temp.qn(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)) ->> 'outcome', 'stale',
  'nor news');

-- The daily door runs after the manual queues: it queues only what has no job today.
select is(pg_temp.wj($q$select * from private.enqueue_market_data_refresh(250,
    '00000000-0000-4000-8000-000003640094')$q$) - 'tracking_outcome' - 'revived_count' - 'dormanted_count',
  '{"outcome": "queued", "run_date": null, "queued_count": 3, "has_more": false, "cap_deferred_count": 0}'::jsonb
    || pg_catalog.jsonb_build_object('run_date', pg_temp.today()::text),
  'the daily door queues the three companies no manual run had queued');
select is(pg_temp.q($q$select pg_catalog.max(total)::text from (select pg_catalog.count(*) as total
    from app.job_runs where job_type = 'refresh-market-company-v1' and refresh_bucket = pg_temp.today()
    group by subject_id) as grouped$q$)::integer, 1, 'and no company has two jobs today');
select is(pg_temp.shape('exa-364-u1'), pg_temp.shape('exa-364-p1'),
  'a job the daily door queues has the shape of one a manual run queues');
select is(pg_temp.links(pg_temp.rid(2, 13)) || '/' || pg_temp.links(pg_temp.rid(3)), 'snapshot=2/news=7,snapshot=1',
  'and the daily door linked nothing to a manual run');

select is(pg_temp.prg(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)),
  '{"outcome": "read", "status": "running", "trigger": "scheduled", "pending_snapshot_jobs": 3,
    "pending_news_tasks": 0, "snapshot_queue_done": true, "news_queue_done": true,
    "deadline_passed": false}'::jsonb,
  'the scheduled run waits for the day''s unlinked jobs, and the queues are stamped on the day''s run row');
select pg_temp.x($q$update app.job_runs set status = 'succeeded', completed_at = pg_catalog.now()
  where job_type = 'refresh-market-company-v1' and refresh_bucket = pg_temp.today() and status = 'pending'$q$);
select pg_temp.snap(pg_temp.q($q$select job_row.id::text from app.job_runs as job_row
    join app.market_companies as company_row on company_row.id = job_row.subject_id
    where company_row.exa_company_id = 'exa-364-u1' and job_row.refresh_bucket = pg_temp.today()$q$)::uuid,
  pg_temp.today(), 'observed', 50);
select is(pg_temp.prg(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)) ->> 'pending_snapshot_jobs', '0',
  'and is done when those jobs end');

select is(pg_temp.stl(pg_temp.jobof(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid)) ->> 'status', 'completed',
  'the scheduled run settles completed');
select is(pg_temp.line(pg_temp.q($q$select id::text from app.market_refresh_requests
    where idempotency_key = 'scheduled:' || pg_temp.today()::text$q$)::uuid),
  'completed|-|true|true|1/0/0/0/0/7000',
  'with the day''s own work: the one snapshot no manual run linked');
select is(pg_temp.req(9), 'nothing_to_refresh|false',
  'a company checked today is never queued again: with every company done there is nothing to refresh');
select is(pg_temp.opn() ->> 'outcome', 'already_open', 'a finished day is not opened again');
select is(pg_temp.active() ->> 'outcome', 'none', 'and no run is active');

-- ---------------------------------------------------------------------------
-- Whether a run hit the cap: the scheduled run owns the day's unlinked work, a manual run its links
-- ---------------------------------------------------------------------------

-- A finished run row of a day, scheduled or manual, with the day's run row beside it. Only one run may
-- be active, so these are final, and the counts are read from the rows they attribute to themselves.
create function pg_temp.capday(p_day date, p_trigger text, p_key integer) returns uuid language plpgsql
as $function$
declare document jsonb := pg_temp.done(pg_catalog.jsonb_build_object('trigger', p_trigger,
  'run_date', p_day::text, 'started_at', p_day::text || ' 00:10:00+00',
  'ended_at', p_day::text || ' 00:20:00+00',
  'requested_at', p_day::text || ' 00:00:00+00', 'deadline_at', p_day::text || ' 23:00:00+00',
  'idempotency_key', case p_trigger when 'scheduled' then 'scheduled:' || p_day::text
    else 'member:' || pg_temp.tid(11)::text || ':' || pg_temp.kid(p_key)::text end,
  'requested_by_member_id', case p_trigger when 'manual' then pg_temp.tid(11) end,
  'estimated_company_count', case p_trigger when 'manual' then 1 end,
  'estimated_news_task_count', case p_trigger when 'manual' then 0 end,
  'estimated_micro_usd', case p_trigger when 'manual' then 7000 end,
  'remaining_at_request_micro_usd', case p_trigger when 'manual' then 50000000 end));
begin
  perform pg_temp.runrow(p_day);
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
    document));
  return (document ->> 'id')::uuid;
end
$function$;
-- A snapshot job of a company that ended at the cap, linked to a run or left to the day.
create function pg_temp.capjob(p_exa text, p_day date, p_link uuid default null) returns uuid
language plpgsql as $function$
declare job_id uuid := pg_temp.job(p_exa, p_day, 'failed');
begin
  perform pg_temp.x(pg_catalog.format($q$update app.job_runs set error_code = 'cap_reached'
    where id = %L$q$, job_id));
  if p_link is not null then
    perform pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_request_jobs
      (request_id, job_run_id, kind) values (%L, %L, 'snapshot')$q$, p_link, job_id));
  end if;
  return job_id;
end
$function$;
-- Whether the run's counts say the cap stopped it, and what ending it now would record.
create function pg_temp.capstop(p_request uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select counted.cap_stopped::text
    from app.market_refresh_requests as request_row,
      lateral private.market_refresh_request_counts(request_row) as counted
    where request_row.id = %L$q$, p_request))
$function$;
create function pg_temp.endnow(p_request uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.end_market_refresh_request(%L, null)$q$,
    p_request))
$function$;
grant execute on function pg_temp.capday(date, text, integer), pg_temp.capjob(text, date, uuid),
  pg_temp.capstop(uuid), pg_temp.endnow(uuid) to public;

-- A scheduled run whose day has an unlinked snapshot job that ended at the cap stops at the cap, though
-- the day's door deferred nothing.
select pg_temp.capday(date '2026-10-25', 'scheduled', 0) as scheduled_cap \gset
select is(pg_temp.capstop(:'scheduled_cap'), 'false', 'a scheduled run with no job at the cap did not stop at it');
select pg_temp.capjob('exa-364-u1', date '2026-10-25');
select is(pg_temp.capstop(:'scheduled_cap'), 'true',
  'a scheduled run stops at the cap when an unlinked snapshot job of its day ended cap_reached');
select is(pg_temp.endnow(:'scheduled_cap'), 'stopped_at_cap', 'and is recorded stopped_at_cap, not completed');

-- A manual run's own cap_reached job is not the scheduled run's, and nothing is subtracted from the
-- day's deferred count for it: one company the daily door deferred still stops the scheduled run.
select pg_temp.capday(date '2026-10-26', 'scheduled', 0) as scheduled_cap2 \gset
select pg_temp.capday(date '2026-10-26', 'manual', 41) as manual_cap2 \gset
select pg_temp.capjob('exa-364-u1', date '2026-10-26', :'manual_cap2');
select is(pg_temp.capstop(:'scheduled_cap2'), 'false',
  'a manual run''s linked cap_reached job does not stop the scheduled run of its day');
select is(pg_temp.capstop(:'manual_cap2'), 'true', 'and does stop the manual run that linked it');
select pg_temp.x($q$update app.market_refresh_runs set snapshots_cap_deferred = 1
  where run_date = date '2026-10-26'$q$);
select is(pg_temp.capstop(:'scheduled_cap2'), 'true',
  'a company the daily door deferred stops the scheduled run, whatever manual jobs ended at the cap');

-- Both kinds on one day: each run counts only its own.
select pg_temp.capday(date '2026-10-27', 'scheduled', 0) as scheduled_cap3 \gset
select pg_temp.capday(date '2026-10-27', 'manual', 42) as manual_cap3 \gset
select pg_temp.capjob('exa-364-u1', date '2026-10-27', :'manual_cap3');
select pg_temp.capjob('exa-364-p1', date '2026-10-27');
select is(pg_temp.capstop(:'scheduled_cap3') || '/' || pg_temp.capstop(:'manual_cap3'), 'true/true',
  'with a linked and an unlinked job at the cap on one day both runs stopped at it');
select pg_temp.x($q$delete from app.market_refresh_request_jobs where request_id in (
  select id from app.market_refresh_requests where run_date = date '2026-10-27' and trigger = 'manual')$q$);
select is(pg_temp.capstop(:'scheduled_cap3') || '/' || pg_temp.capstop(:'manual_cap3'), 'true/false',
  'and the manual run that linked none no longer does, while the unlinked job still stops the scheduled run');

-- ---------------------------------------------------------------------------
-- An event delivered after the deadline queues nothing
-- ---------------------------------------------------------------------------

-- A manual run of a past day whose deadline passed an hour ago, with the job run the request door would
-- have written for it, as queued or running.
create function pg_temp.late(p_status text) returns uuid language plpgsql as $function$
declare
  request_id uuid := pg_catalog.gen_random_uuid();
  job_id uuid := pg_temp.q(pg_catalog.format(
    $q$select private.queue_market_refresh_request_job(%L, %L)::text$q$, request_id, pg_temp.tid(95)))::uuid;
  document jsonb := pg_temp.rbase(pg_catalog.jsonb_build_object('id', request_id, 'job_run_id', job_id,
    'status', p_status, 'run_date', '2026-10-28', 'requested_at',
    pg_catalog.transaction_timestamp() - interval '3 hours',
    'started_at', case p_status when 'running' then pg_catalog.transaction_timestamp() - interval '2 hours' end,
    'deadline_at', pg_catalog.transaction_timestamp() - interval '1 hour'));
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$, document));
  return request_id;
end
$function$;
grant execute on function pg_temp.late(text) to public;

select pg_temp.late('queued') as late_claim \gset
select is(pg_temp.clm(pg_temp.jobof(:'late_claim')) ->> 'outcome', 'stale',
  'a claim after the deadline is stale');
select is(pg_temp.line(:'late_claim'), 'failed|deadline_passed|true|true|0/0/0/0/0/0',
  'and closes the run as failed with deadline_passed, never started');
select is(pg_temp.jline(pg_temp.jobof(:'late_claim')), 'failed|deadline_passed|false|false',
  'with its job run failed and no claim held');
select is(pg_temp.active() ->> 'outcome', 'none', 'so no run is active');

select pg_temp.late('running') as late_queue \gset
select is(pg_temp.qs(pg_temp.jobof(:'late_queue')) ->> 'outcome', 'stale',
  'a snapshot queue after the deadline is stale');
select is(pg_temp.line(:'late_queue'), 'failed|deadline_passed|true|true|0/0/0/0/0/0',
  'and closes the run as failed with deadline_passed');
select is(pg_temp.links(:'late_queue'), '-', 'and queues no job for it');

select pg_temp.late('running') as late_news \gset
select is(pg_temp.qn(pg_temp.jobof(:'late_news')) ->> 'outcome', 'stale',
  'a news queue after the deadline is stale');
select is(pg_temp.line(:'late_news'), 'failed|deadline_passed|true|true|0/0/0/0/0/0',
  'and closes the run as failed with deadline_passed');
select is(pg_temp.q($q$select news_queued_at is null from app.market_refresh_requests
  where id = $q$ || quote_literal(:'late_news')), 'true', 'without asking for the day''s news');

-- The suite's own rows for these days are not part of the run list.
select pg_temp.x($q$delete from app.market_refresh_request_jobs where request_id in (
    select id from app.market_refresh_requests where run_date between date '2026-10-25' and date '2026-10-28');
  delete from app.market_refresh_requests where run_date between date '2026-10-25' and date '2026-10-28';
  delete from app.job_runs where job_type = 'refresh-market-company-v1'
    and refresh_bucket between date '2026-10-25' and date '2026-10-28';
  delete from app.market_refresh_runs where run_date between date '2026-10-25' and date '2026-10-28'$q$);

-- ---------------------------------------------------------------------------
-- A manual request waits for the scheduled run that is due and not yet opened
-- ---------------------------------------------------------------------------


select is(pg_temp.pending_at('2020-05-05 03:36:59+00'), 'false',
  'the scheduled run is not due before 03:37 UTC');
select is(pg_temp.pending_at('2020-05-05 03:37:00+00'), 'true', 'it is due at 03:37 UTC');
select is(pg_temp.pending_at('2020-05-05 23:59:59+00'), 'true', 'and stays due until the day ends');
select is(pg_temp.pending_at('2020-05-05 23:36:59-04'), 'false', 'the minute is read in UTC, so 23:36:59 at -04 is 03:36:59');
select is(pg_temp.pending_at('2020-05-05 23:37:00-04'), 'true', 'and 23:37:00 at -04 is 03:37:00 of the next UTC day');
select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
  pg_temp.done(pg_catalog.jsonb_build_object('trigger', 'scheduled', 'requested_by_member_id', null,
    'run_date', '2020-05-05', 'idempotency_key', 'scheduled:2020-05-05',
    'estimated_company_count', null, 'estimated_news_task_count', null, 'estimated_micro_usd', null,
    'remaining_at_request_micro_usd', null))));
select is(pg_temp.pending_at('2020-05-05 12:00:00+00'), 'false', 'a day whose scheduled run was opened is never pending');
select is(pg_temp.pending_at('2020-05-06 12:00:00+00'), 'true', 'and the next day, without one, is');
select pg_temp.x($q$delete from app.market_refresh_requests where run_date = date '2020-05-05'$q$);
select is(pg_temp.pending_at('2020-05-05 12:00:00+00'), 'true', 'and a day without one is pending again');


-- ---------------------------------------------------------------------------
-- What a run changed, across two consecutive runs
-- ---------------------------------------------------------------------------

-- Run A is manual and ran from 01:00 to 02:00 on the first of October, run B is the scheduled run of
-- the second, from 03:00 to 04:00. Rows are written inside each window, and one at noon between them.
select pg_temp.track('exa-364-g1'); select pg_temp.track('exa-364-g2'); select pg_temp.track('exa-364-g3');
select pg_temp.track('exa-364-c1'); select pg_temp.track('exa-364-c2'); select pg_temp.track('exa-364-c3');
select pg_temp.track('exa-364-c4');
select pg_temp.track('exa-364-f1'); select pg_temp.track('exa-364-f2'); select pg_temp.track('exa-364-f3');
select pg_temp.track('exa-364-f4'); select pg_temp.track('exa-364-f5');
select pg_temp.track('exa-364-h1'); select pg_temp.track('exa-364-h2');
select pg_temp.track('exa-364-da'); select pg_temp.track('exa-364-db'); select pg_temp.track('exa-364-dg');
select pg_temp.track('exa-364-na', 'peer'); select pg_temp.track('exa-364-nb', 'news_event');
select pg_temp.track('exa-364-ng');

select pg_temp.x($q$
  update app.market_companies set created_at = timestamptz '2026-10-01 01:30:00+00'
    where exa_company_id = 'exa-364-na';
  update app.market_companies set created_at = timestamptz '2026-10-02 03:30:00+00'
    where exa_company_id = 'exa-364-nb';
  update app.market_companies set created_at = timestamptz '2026-10-01 12:00:00+00'
    where exa_company_id = 'exa-364-ng';
  update app.market_companies set tracking_status = 'dormant', quiet_since = date '2026-08-01',
    tracking_changed_at = timestamptz '2026-10-01 01:50:00+00' where exa_company_id = 'exa-364-da';
  update app.market_companies set tracking_status = 'dormant', quiet_since = date '2026-08-01',
    tracking_changed_at = timestamptz '2026-10-02 03:50:00+00' where exa_company_id = 'exa-364-db';
  update app.market_companies set tracking_status = 'dormant', quiet_since = date '2026-08-01',
    tracking_changed_at = timestamptz '2026-10-01 12:00:00+00' where exa_company_id = 'exa-364-dg';$q$);

select pg_temp.x($q$
  insert into app.market_signals (id, market_company_id, kind, origin, strength, occurred_on,
    source_url, dedupe_key) values
    ('00000000-0000-4000-8000-000003640701', pg_temp.mid('exa-364-g1'), 'layoffs', 'news_research',
      'medium', pg_temp.today() - 60, 'https://news.example/1', 'k1'),
    ('00000000-0000-4000-8000-000003640702', pg_temp.mid('exa-364-g2'), 'hiring_freeze', 'news_research',
      'low', pg_temp.today() - 60, 'https://news.example/2', 'k2'),
    ('00000000-0000-4000-8000-000003640703', pg_temp.mid('exa-364-g3'), 'down_round', 'news_research',
      'low', pg_temp.today() - 60, 'https://news.example/3', 'k3');
  insert into app.market_signal_changes (market_signal_id, market_company_id, change, reason,
    changed_on, policy_version_id, rule_version, created_at) values
    ('00000000-0000-4000-8000-000003640701', pg_temp.mid('exa-364-g1'), 'gained', 'recorded',
      date '2026-10-01', 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
      timestamptz '2026-10-01 01:10:00+00'),
    ('00000000-0000-4000-8000-000003640702', pg_temp.mid('exa-364-g2'), 'lost', 'faded',
      date '2026-10-01', 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
      timestamptz '2026-10-01 01:20:00+00'),
    ('00000000-0000-4000-8000-000003640701', pg_temp.mid('exa-364-g1'), 'lost', 'faded',
      date '2026-10-01', 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
      timestamptz '2026-10-01 12:00:00+00'),
    ('00000000-0000-4000-8000-000003640703', pg_temp.mid('exa-364-g3'), 'gained', 'recorded',
      date '2026-10-02', 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
      timestamptz '2026-10-02 03:10:00+00');
  insert into app.market_company_openness_changes (market_company_id, previous_score, new_score,
    changed_on, created_at) values
    (pg_temp.mid('exa-364-c1'), null, 60, date '2026-10-01', timestamptz '2026-10-01 01:15:00+00'),
    (pg_temp.mid('exa-364-c2'), 40, 45, date '2026-10-01', timestamptz '2026-10-01 01:25:00+00'),
    (pg_temp.mid('exa-364-c3'), 50, 20, date '2026-10-01', timestamptz '2026-10-01 01:40:00+00'),
    (pg_temp.mid('exa-364-c1'), 60, 70, date '2026-10-01', timestamptz '2026-10-01 12:00:00+00'),
    (pg_temp.mid('exa-364-c4'), 10, 30, date '2026-10-02', timestamptz '2026-10-02 03:15:00+00')$q$);

-- Snapshots: an earlier one on the twentieth of September for each company that has a pair.
select pg_temp.snap(pg_temp.job('exa-364-f1', date '2026-09-20'), date '2026-09-20', 'observed', 100, 1000000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-f2', date '2026-09-20'), date '2026-09-20', 'observed', 100, 1000000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-f3', date '2026-09-20'), date '2026-09-20', 'observed', 100, 1000000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-f5', date '2026-09-20'), date '2026-09-20', 'observed', 40, 500000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-h1', date '2026-09-20'), date '2026-09-20', 'observed', 50, 700000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-h2', date '2026-09-20'), date '2026-09-20', 'observed', 90, 5000000,
  'series_a', date '2026-03-01');
-- Run A's own snapshots, with a job each, and the links that say they are A's.
create temporary table mr_a_jobs (exa text primary key, job_id uuid not null) on commit drop;
grant all on mr_a_jobs to public;
insert into mr_a_jobs (exa, job_id)
select exa, pg_temp.job(exa, case exa when 'exa-364-f5' then date '2026-10-02' else date '2026-10-01' end)
from (values ('exa-364-f1'), ('exa-364-f2'), ('exa-364-f3'), ('exa-364-f4'), ('exa-364-f5')) as company(exa);
select pg_temp.snap((select job_id from mr_a_jobs where exa = 'exa-364-f1'), date '2026-10-01', 'observed',
  130, 2000000, 'series_a', date '2026-09-25');
select pg_temp.snap((select job_id from mr_a_jobs where exa = 'exa-364-f2'), date '2026-10-01', 'observed',
  101, 1000000, 'seed', date '2026-03-01');
select pg_temp.snap((select job_id from mr_a_jobs where exa = 'exa-364-f3'), date '2026-10-01', 'observed',
  100, 1000000, 'seed', date '2026-03-01');
select pg_temp.snap((select job_id from mr_a_jobs where exa = 'exa-364-f4'), date '2026-10-01', 'uncertain');
select pg_temp.snap((select job_id from mr_a_jobs where exa = 'exa-364-f5'), date '2026-10-02', 'observed',
  80, 500000, 'seed', date '2026-03-01');
-- Run B's: the scheduled day's own jobs, which no run linked.
select pg_temp.snap(pg_temp.job('exa-364-h1', date '2026-10-02'), date '2026-10-02', 'observed', 60, 700000,
  'seed', date '2026-03-01');
select pg_temp.snap(pg_temp.job('exa-364-h2', date '2026-10-02'), date '2026-10-02', 'observed', 90, 5000000,
  'series_b', date '2026-03-01');

select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
  pg_temp.done(pg_catalog.jsonb_build_object('id', pg_temp.tid(801), 'run_date', '2026-10-01',
    'idempotency_key', 'member:a', 'requested_at', '2026-10-01T00:50:00+00',
    'started_at', '2026-10-01T01:00:00+00', 'ended_at', '2026-10-01T02:00:00+00',
    'deadline_at', '2026-10-01T02:50:00+00', 'snapshots_queued', 5,
    'companies_checked', 5, 'news_tasks_run', 0, 'signals_gained', 1, 'signals_lost', 1,
    'companies_added', 1, 'spend_micro_usd', 35000))));
select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
  pg_temp.scheduled(pg_catalog.jsonb_build_object('id', pg_temp.tid(802), 'run_date', '2026-10-02',
    'idempotency_key', 'scheduled:2026-10-02', 'status', 'completed',
    'requested_at', '2026-10-02T03:00:00+00', 'started_at', '2026-10-02T03:00:00+00',
    'ended_at', '2026-10-02T04:00:00+00', 'deadline_at', '2026-10-03T00:30:00+00',
    'companies_checked', 2, 'news_tasks_run', 0, 'signals_gained', 1, 'signals_lost', 0,
    'companies_added', 1, 'spend_micro_usd', 14000))));
select pg_temp.x($q$insert into app.market_refresh_request_jobs (request_id, job_run_id, kind)
  select pg_temp.tid(801), job_id, 'snapshot' from mr_a_jobs$q$);

create function pg_temp.counts(p_request uuid) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.to_jsonb(counted)::text
    from app.market_refresh_requests as request_row,
      lateral private.market_refresh_request_counts(request_row) as counted
    where request_row.id = %L$q$, p_request))::jsonb
$function$;
create function pg_temp.chg(p_request uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1)) returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format($q$select * from private.load_market_refresh_changes(%L, %L, %L)$q$,
    p_actor, p_auth, p_request))
$function$;
-- One list of a run's changes, as the company ids in order, with a short code of each entry.
create function pg_temp.names(p_changes jsonb, p_list text) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(pg_catalog.right(entry ->> 'companyName', 2) || ':' || case
      when entry ? 'change' then entry ->> 'change'
      when entry ? 'entryReason' then entry ->> 'entryReason'
      when pg_catalog.jsonb_typeof(entry -> 'after') = 'number'
        then coalesce(entry ->> 'before', '') || '>' || (entry ->> 'after')
      else '-' end,
    ',' order by ordinality), '-')
  from pg_catalog.jsonb_array_elements(p_changes -> 'changes_json' -> p_list) with ordinality as listed(entry, ordinality)
$function$;
grant execute on function pg_temp.counts(uuid), pg_temp.chg(uuid, uuid, uuid), pg_temp.names(jsonb, text)
  to public;

select is(pg_temp.counts(pg_temp.tid(801)),
  '{"cap_stopped": false, "spend_micro_usd": 35000, "signals_lost": 1, "news_tasks_run": 0,
    "signals_gained": 1, "companies_added": 1, "companies_checked": 5}'::jsonb,
  'the first run''s counts are its five linked snapshots and what its window holds');
select is(pg_temp.counts(pg_temp.tid(802)),
  '{"cap_stopped": false, "spend_micro_usd": 14000, "signals_lost": 0, "news_tasks_run": 0,
    "signals_gained": 1, "companies_added": 1, "companies_checked": 2}'::jsonb,
  'the second run''s are the day''s two snapshots that no run linked and what its window holds');
select is(pg_temp.line(pg_temp.tid(801)), 'completed|-|true|true|5/0/1/1/1/35000',
  'and the first row stores the same counts');
select is(pg_temp.line(pg_temp.tid(802)), 'completed|-|true|true|2/0/1/0/1/14000',
  'and the second');

select is(pg_temp.chg(pg_temp.tid(801), p_auth => pg_temp.au(2)),
  '{"outcome": "actor_forbidden", "changes_json": null}'::jsonb, 'the changes need an active Member');
select is(pg_temp.chg(pg_temp.tid(999)), '{"outcome": "not_found", "changes_json": null}'::jsonb,
  'an unknown run is not found');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'run' ->> 'requestId', pg_temp.tid(801)::text,
  'the first run''s changes name the run');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'window',
  '{"from": "2026-10-01T01:00:00+00:00", "to": "2026-10-01T02:00:00+00:00"}'::jsonb, 'and its window');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'thresholds',
  '{"headcountMinPercent": 10, "headcountMinPeople": 5, "opennessMinPoints": 10}'::jsonb,
  'and the policy thresholds');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'signals'), 'g1:gained,g2:lost',
  'the first run gained one signal and lost another, and the noon loss is not its own');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'companiesAdded'), 'na:peer',
  'it added the one company created inside its window');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'companiesDormant'), 'da:-', 'and the one that went dormant');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'openness'), 'c1:>60,c3:50>20,c2:40>45',
  'its openness moves are largest first, with the first score as no before value');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'fundingPairs'), 'f1:-', 'one company''s funding changed');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(801)), 'headcountPairs'), 'f5:-,f1:-,f2:-',
  'and three companies'' headcounts, the biggest relative change first');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'fundingPairs' -> 0,
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid('exa-364-f1'),
    'companyName', 'Name of exa-364-f1', 'occurredAt', '2026-10-01T12:00:00+00:00',
    'before', pg_catalog.jsonb_build_object('snapshotOn', '2026-09-20', 'headcount', 100,
      'fundingTotalUsd', 1000000, 'lastRoundToken', 'seed', 'lastRoundOn', '2026-03-01'),
    'after', pg_catalog.jsonb_build_object('snapshotOn', '2026-10-01', 'headcount', 130,
      'fundingTotalUsd', 2000000, 'lastRoundToken', 'series_a', 'lastRoundOn', '2026-09-25')),
  'a pair carries the company and the figures before and after');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'totals',
  '{"signals": 2, "openness": 3, "companiesAdded": 1, "fundingPairs": 1, "headcountPairs": 3,
    "companiesDormant": 1}'::jsonb, 'the totals are the lists');
select is(pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'truncated',
  '{"signals": false, "openness": false, "companiesAdded": false, "fundingPairs": false,
    "headcountPairs": false, "companiesDormant": false}'::jsonb, 'and nothing was cut');

select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'signals'), 'g3:gained', 'the second run gained its own signal');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'companiesAdded'), 'nb:news_event',
  'added its own company');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'companiesDormant'), 'db:-', 'and its own dormant one');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'openness'), 'c4:10>30', 'and its own openness move');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'fundingPairs'), 'h2:-',
  'a funding change among the day''s unlinked snapshots');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(802)), 'headcountPairs'), 'h1:-',
  'a headcount change among them, and the snapshot linked to the first run is not here');
select is(pg_temp.chg(pg_temp.tid(802)) -> 'changes_json' -> 'fundingPairs' -> 0 -> 'before' ->> 'snapshotOn',
  '2026-09-20', 'whose earlier snapshot is the latest earlier observed one');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    pg_temp.chg(pg_temp.tid(801)) -> 'changes_json' -> 'companiesAdded') as entry
  where entry ->> 'companyName' like '%ng') + (select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.chg(pg_temp.tid(802)) -> 'changes_json' -> 'companiesAdded')
    as entry where entry ->> 'companyName' like '%ng'), 0,
  'what happened between the two runs belongs to neither');

-- A run that is still queued has nothing to report and no window.
select pg_temp.x(pg_catalog.format($q$insert into app.market_refresh_requests
    select (pg_catalog.jsonb_populate_record(null::app.market_refresh_requests, %L::jsonb)).*$q$,
  pg_temp.rbase(pg_catalog.jsonb_build_object('id', pg_temp.tid(803), 'run_date', pg_temp.today()::text,
    'idempotency_key', 'member:queued', 'requested_at', pg_catalog.transaction_timestamp(),
    'deadline_at', pg_catalog.transaction_timestamp() + interval '2 hours'))));
select is(pg_temp.chg(pg_temp.tid(803)) -> 'changes_json' -> 'window',
  '{"from": null, "to": null}'::jsonb, 'a queued run has no window');
select is(pg_temp.chg(pg_temp.tid(803)) -> 'changes_json' -> 'totals',
  '{"signals": 0, "openness": 0, "companiesAdded": 0, "fundingPairs": 0, "headcountPairs": 0,
    "companiesDormant": 0}'::jsonb, 'and empty lists');

-- ---------------------------------------------------------------------------
-- The run list
-- ---------------------------------------------------------------------------

create function pg_temp.runs(p_before uuid, p_limit integer, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1)) returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format($q$select * from private.load_market_refresh_runs(%L, %L, %L, %L)$q$,
    p_actor, p_auth, p_before, p_limit))
$function$;
-- Pages through every run with a limit and a cursor: how many pages, whether any page was too long,
-- and the request ids in the order they came.
create function pg_temp.walk(p_limit integer) returns text language plpgsql as $function$
declare
  page jsonb;
  cursor_id uuid := null;
  pages integer := 0;
  longest integer := 0;
  ids text := '';
begin
  loop
    page := pg_temp.runs(cursor_id, p_limit);
    pages := pages + 1;
    longest := greatest(longest, pg_catalog.jsonb_array_length(page -> 'runs_json'));
    ids := ids || coalesce((select pg_catalog.string_agg(entry ->> 'requestId', ',')
      from pg_catalog.jsonb_array_elements(page -> 'runs_json') as listed(entry)), '') || ',';
    exit when not (page ->> 'has_more')::boolean;
    cursor_id := (page -> 'runs_json' -> (pg_catalog.jsonb_array_length(page -> 'runs_json') - 1)
      ->> 'requestId')::uuid;
  end loop;
  return pages::text || '|' || (longest <= p_limit)::text || '|' || ids;
end
$function$;
grant execute on function pg_temp.runs(uuid, integer, uuid, uuid), pg_temp.walk(integer) to public;

select is(pg_temp.runs(null, 5, p_auth => pg_temp.au(2)),
  '{"outcome": "actor_forbidden", "runs_json": null, "has_more": false}'::jsonb, 'the run list needs an active Member');
select is(pg_temp.runs(null, 0) ->> 'outcome', 'invalid_request', 'a page of zero is invalid');
select is(pg_temp.runs(null, 51) ->> 'outcome', 'invalid_request', 'and a page of 51');
select is(pg_temp.runs(null, null) ->> 'outcome', 'invalid_request', 'and no page size');
select is(pg_temp.runs(pg_temp.tid(999), 5) ->> 'outcome', 'invalid_request', 'and a cursor that is no run');
select is(pg_temp.runs(null, 50) ->> 'outcome', 'loaded', 'a page of fifty is loaded');
select is(pg_temp.runs(null, 2) -> 'runs_json' -> 0 ->> 'requestId', (select request_row.id::text
  from app.market_refresh_requests as request_row
  order by request_row.requested_at desc, request_row.id desc limit 1),
  'the first page starts at the newest run');
select is(pg_temp.walk(3), (select '5|true|' || pg_catalog.string_agg(request_row.id::text, ',' order by
    request_row.requested_at desc, request_row.id desc) || ','
  from app.market_refresh_requests as request_row),
  'pages of three walk every run once, newest first, with the cursor as the last run of the page');
select is(pg_temp.walk(50), (select '1|true|' || pg_catalog.string_agg(request_row.id::text, ',' order by
    request_row.requested_at desc, request_row.id desc) || ','
  from app.market_refresh_requests as request_row), 'and one page of fifty holds them all');
select is(pg_temp.runs(null, 1) ->> 'has_more', 'true', 'a page of one has more');
select is((select pg_catalog.count(*)::integer from app.market_refresh_requests), 14,
  'the suite has written fourteen runs');

select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.runs(pg_temp.tid(802), 1) -> 'runs_json' -> 0) as key_row(key)),
  'counts,deadlineAt,endedAt,estimate,newsOutcome,requestId,requestedAt,requestedByMemberId,resultCode,startedAt,status,trigger',
  'a run shows ids, codes, days, the estimate and the counts, and no correlation id or job');
select is((select entry -> 'estimate' from pg_catalog.jsonb_array_elements(pg_temp.runs(null, 50) -> 'runs_json')
    as listed(entry) where entry ->> 'requestId' = pg_temp.tid(802)::text), 'null'::jsonb,
  'the scheduled run has no estimate');
select is(pg_temp.runs(pg_temp.tid(802), 1) -> 'runs_json' -> 0 ->> 'requestId', pg_temp.tid(801)::text,
  'and the run before it is the first');
select is(pg_temp.runs(pg_temp.tid(802), 1) -> 'runs_json' -> 0 -> 'estimate',
  '{"companyCount": 1, "newsTaskCount": 0, "estimatedMicroUsd": 7000, "remainingMicroUsd": 50000000}'::jsonb,
  'the first run carries the estimate it was admitted under');
select is(pg_temp.runs(pg_temp.tid(802), 1) -> 'runs_json' -> 0 -> 'counts',
  '{"spendMicroUsd": 35000, "signalsLost": 1, "newsTasksRun": 0, "signalsGained": 1, "companiesAdded": 1,
    "companiesChecked": 5}'::jsonb, 'and its stored counts');
select is(pg_temp.runs(pg_temp.tid(802), 1) -> 'runs_json' -> 0 ->> 'requestedByMemberId', pg_temp.tid(11)::text,
  'and the Member who asked');

-- An active run shows its counts as they stand: the queued run has done nothing, and once it is running
-- they are what its window, open at the end, already holds.
select is((select entry -> 'counts' from pg_catalog.jsonb_array_elements(pg_temp.runs(null, 50) -> 'runs_json')
    as listed(entry) where entry ->> 'requestId' = pg_temp.tid(803)::text),
  '{"spendMicroUsd": 0, "signalsLost": 0, "newsTasksRun": 0, "signalsGained": 0, "companiesAdded": 0,
    "companiesChecked": 0}'::jsonb, 'a queued run has done nothing');
select pg_temp.x($q$update app.market_refresh_requests set status = 'running',
    started_at = timestamptz '2026-10-01 05:00:00+00' where id = pg_temp.tid(803)$q$);
select is((select entry -> 'counts' ->> 'signalsGained' || '/' || (entry -> 'counts' ->> 'signalsLost')
    || '/' || (entry -> 'counts' ->> 'companiesAdded')
  from pg_catalog.jsonb_array_elements(pg_temp.runs(null, 50) -> 'runs_json') as listed(entry)
  where entry ->> 'requestId' = pg_temp.tid(803)::text),
  '1/1/' || pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies
    where created_at >= timestamptz '2026-10-01 05:00:00+00'$q$),
  'a running run counts every row since it started, with no end to the window');
select is(pg_temp.chg(pg_temp.tid(803)) -> 'changes_json' -> 'window' ->> 'to', null,
  'and its window is open');
select is(pg_temp.names(pg_temp.chg(pg_temp.tid(803)), 'signals'), 'g1:lost,g3:gained',
  'its changes are the rows since then, oldest first');

-- ---------------------------------------------------------------------------
-- The apply door's openness log
-- ---------------------------------------------------------------------------

create function pg_temp.fp(p_company uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.market_signal_input_fingerprint(%L)$q$, p_company))
$function$;
create function pg_temp.der(p_score integer, p_live jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', p_score, 'liveSignalIds', p_live,
    'rules', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', slot.kind, 'functionKey', slot.function_key, 'state', 'unknown', 'strength', null,
        'occurredOn', null, 'dedupeKey', null, 'evidence', null, 'live', false)
      order by slot.ordinal)
      from (values
        (1, 'stalled_funding', null), (2, 'headcount_shrinking', null),
        (3, 'vesting_cohort', null), (4, 'recent_raise', null), (5, 'hiring_slowdown', null),
        (6, 'function_shrinking', 'sales'), (7, 'function_shrinking', 'engineering'),
        (8, 'function_shrinking', 'product'), (9, 'function_shrinking', 'marketing'),
        (10, 'function_shrinking', 'customer_success'), (11, 'function_shrinking', 'operations'),
        (12, 'function_shrinking', 'finance'), (13, 'function_shrinking', 'people'),
        (14, 'function_shrinking', 'design'), (15, 'function_shrinking', 'legal'),
        (16, 'function_shrinking', 'research'), (17, 'function_shrinking', 'consulting')
      ) as slot (ordinal, kind, function_key)))
$function$;
-- The apply door as the worker calls it, with the fingerprint a fresh read would give.
create function pg_temp.apply(p_company uuid, p_derivation jsonb, p_fingerprint text default null)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, %L, %L::jsonb, 'market-signal-rules-v1', %L::jsonb)$q$,
    p_company, coalesce(p_fingerprint, pg_temp.fp(p_company)), pg_temp.today(),
    pg_temp.q($q$select id::text from private.current_autonomous_sourcing_policy()$q$)::uuid,
    pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
      from private.current_autonomous_sourcing_policy() as policy_row$q$),
    p_derivation))
$function$;
-- What a company's openness log holds, oldest first: previous>new.
create function pg_temp.olog(p_company uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      coalesce(log_row.previous_score::text, 'null') || '>' || log_row.new_score, ','
      order by log_row.created_at, log_row.ctid)
    from app.market_company_openness_changes as log_row where log_row.market_company_id = %L$q$, p_company)),
    '-')
$function$;
grant execute on function pg_temp.fp(uuid), pg_temp.der(integer, jsonb),
  pg_temp.apply(uuid, jsonb, text), pg_temp.olog(uuid) to public;

-- A company that was never scored: its first score is a change, even a score of zero.
select pg_temp.track('exa-364-ap1');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap1'), pg_temp.der(0, '[]'::jsonb)),
  '{"outcome": "applied", "gained_count": 0, "lost_count": 0, "openness_score": 0}'::jsonb,
  'the apply door answers as it did');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap1')), 'null>0', 'and logged the first score with no previous one');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap1'), pg_temp.der(0, '[]'::jsonb)) ->> 'outcome', 'applied',
  'applying the same score again is applied');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap1')), 'null>0', 'and logs nothing');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap1'), pg_temp.der(0, '[]'::jsonb), pg_catalog.repeat('a', 32)) ->> 'outcome', 'stale',
  'an apply the door refuses logs nothing either');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap1')), 'null>0', 'as the log shows');

-- A company whose score changes: the log keeps the score it replaced.
select pg_temp.track('exa-364-ap2');
select pg_temp.x($q$insert into app.market_signals (id, market_company_id, kind, origin, strength,
    occurred_on, source_url, dedupe_key)
  values ('00000000-0000-4000-8000-000003640721', pg_temp.mid('exa-364-ap2'), 'layoffs', 'news_research',
    'medium', pg_temp.today() - 3, 'https://news.example/ap2', 'ap2')$q$);
select is(pg_temp.apply(pg_temp.mid('exa-364-ap2'), pg_temp.der(20, pg_catalog.jsonb_build_array(
    '00000000-0000-4000-8000-000003640721'::uuid))),
  '{"outcome": "applied", "gained_count": 1, "lost_count": 0, "openness_score": 20}'::jsonb,
  'a first score of twenty that gains a signal is applied with the gain');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap2')), 'null>20', 'and logged');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap2'), pg_temp.der(20, pg_catalog.jsonb_build_array(
    '00000000-0000-4000-8000-000003640721'::uuid))) ->> 'outcome', 'applied', 'the same score again is applied');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap2')), 'null>20', 'and not logged');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap2'), pg_temp.der(0, '[]'::jsonb)),
  '{"outcome": "applied", "gained_count": 0, "lost_count": 1, "openness_score": 0}'::jsonb,
  'a signal that fades loses its score');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap2')), 'null>20,20>0', 'and the log keeps the score it replaced');
select is((select pg_catalog.count(*)::integer from app.market_company_openness_changes as log_row
  where log_row.market_company_id = pg_temp.mid('exa-364-ap2') and log_row.changed_on = pg_temp.today()
    and log_row.created_at = pg_catalog.transaction_timestamp()), 2, 'each row has the day and the time of the apply');

-- A dormant company that held a score and goes to zero is a change.
select pg_temp.track('exa-364-ap3');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_temp.today() - 100, openness_score = 30, openness_scored_on = pg_temp.today() - 1,
    openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
    openness_rule_version = 'market-signal-rules-v1' where exa_company_id = 'exa-364-ap3'$q$);
select is(pg_temp.apply(pg_temp.mid('exa-364-ap3'),
    '{"schemaVersion":2,"score":0,"rules":[],"liveSignalIds":[]}'::jsonb) ->> 'outcome', 'applied',
  'a dormant company with a score is zeroed');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap3')), '30>0', 'and the log keeps the score it held');
select is(pg_temp.apply(pg_temp.mid('exa-364-ap3'),
    '{"schemaVersion":2,"score":5,"rules":[],"liveSignalIds":[]}'::jsonb) ->> 'outcome', 'invalid_request',
  'and a dormant company cannot hold a score');
select is(pg_temp.olog(pg_temp.mid('exa-364-ap3')), '30>0', 'which logged nothing');

select is((select pg_catalog.count(*)::integer from app.market_signal_changes as change_row
  where change_row.market_company_id = pg_temp.mid('exa-364-ap2')), 2,
  'the door still writes the signal change log as it did');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join mr_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'company_funding_rounds') > 0), 0,
  'and none of this change''s functions reads the evaluator cache');

select finish();
rollback;
