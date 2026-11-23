-- PRO-653. A market company's headcount history is fetched from Crustdata once, ever. A release
-- operator inspects what a bulk request would do and confirms it, the worker identifies each
-- company for free and pays for it only when Crustdata matched it with confidence, and the fetch
-- row is written before the paid call so that nothing left behind is ever sent again. Every
-- acceptance criterion of the ticket is one of the stories below.
begin;
select plan(343);

create temporary table bf_doors (signature text primary key, runtime_role text) on commit drop;
insert into bf_doors (signature, runtime_role) values
  ('private.prepare_market_headcount_backfill(uuid, uuid, integer, integer, uuid, uuid, boolean)', 'provena_release_operator'),
  ('private.claim_market_headcount_backfill(uuid, uuid, uuid)', 'provena_worker'),
  ('private.admit_market_backfill_fetch(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.record_market_company_identity(uuid, uuid, uuid, text, text, text[], numeric, text)', 'provena_worker'),
  ('private.settle_market_headcount_fetch(uuid, uuid, uuid, text, text, bigint, jsonb, bigint)', 'provena_worker'),
  ('private.release_market_headcount_backfill(uuid, uuid)', 'provena_worker'),
  ('private.complete_market_headcount_backfill(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_market_headcount_backfill(uuid)', 'provena_worker'),
  ('private.queue_market_headcount_backfill_runs()', 'provena_worker'),
  ('private.market_headcount_backfill_scope(text, timestamptz)', null),
  ('private.interrupt_market_headcount_fetches(uuid)', null),
  ('private.market_headcount_claim_job(uuid, uuid)', null),
  ('private.finish_market_headcount_backfill(uuid, uuid, text, text, text)', null);
grant select on bf_doors to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select has_table('app', 'market_headcount_backfill_requests', 'the request table exists');
select has_table('app', 'market_headcount_backfill_fetches', 'the fetch table exists');
select has_table('app', 'market_company_headcount_points', 'the point table exists');
select is((select pg_catalog.count(*)::integer
  from bf_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  13, 'the operator door, the eight worker doors and the four helpers exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.market_headcount_backfill_requests'::pg_catalog.regclass,
    'app.market_headcount_backfill_fetches'::pg_catalog.regclass,
    'app.market_company_headcount_points'::pg_catalog.regclass)
    and class_row.relrowsecurity), 3, 'all three tables have row level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_headcount_backfill_requests',
      'market_headcount_backfill_fetches', 'market_company_headcount_points')
    and policy_row.policyname = 'backup_select'
    and policy_row.roles = array['provena_backup']::name[]), 3,
  'each table has the backup read policy');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_headcount_backfill_requests',
      'market_headcount_backfill_fetches', 'market_company_headcount_points')
    and policy_row.policyname <> 'backup_select'), 0, 'and no other policy');
select is((select pg_catalog.count(*)::integer
  from (values ('market_headcount_backfill_requests'), ('market_headcount_backfill_fetches'),
    ('market_company_headcount_points')) as table_name(name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_name.name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege');
select is((select pg_catalog.count(*)::integer
  from (values ('market_headcount_backfill_requests'), ('market_headcount_backfill_fetches'),
    ('market_company_headcount_points')) as table_name(name)
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name,
      'insert,update,delete')), 3, 'the backup role only reads them');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261122204847'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261122154202'
    and revision.revision <= '20261122204847'), 1,
  'and it is the only revision after market company tracking up to its own');
select is((select pg_catalog.count(*)::integer
  from bf_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the operator door runs only as the release operator, the eight worker doors only as the worker and the four helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join bf_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  13, 'all thirteen are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join bf_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'admit_market_backfill_fetch:v,claim_market_headcount_backfill:v,complete_market_headcount_backfill:v,dead_letter_market_headcount_backfill:v,finish_market_headcount_backfill:v,interrupt_market_headcount_fetches:v,market_headcount_backfill_scope:s,market_headcount_claim_job:v,prepare_market_headcount_backfill:v,queue_market_headcount_backfill_runs:v,record_market_company_identity:v,release_market_headcount_backfill:v,settle_market_headcount_fetch:v',
  'the scope is stable and everything else may write');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.market_headcount_backfill_requests'::pg_catalog.regclass,
        'app.market_headcount_backfill_fetches'::pg_catalog.regclass,
        'app.market_company_headcount_points'::pg_catalog.regclass)
        or conname like 'market_companies_backfill_%'
        or conname like 'market_companies_crust_%'
        or conname = 'job_runs_market_headcount_backfill_shape_check'
        or conname = 'autonomous_sourcing_policy_versions_market_limit_check'
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app'
        and tablename in ('market_headcount_backfill_requests',
          'market_headcount_backfill_fetches', 'market_company_headcount_points')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from bf_doors as door)) as named),
  54, 'the longest identifier this change adds is 54 characters, under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 341xxxx. Auth users 01-02, Members 11-12 and every idempotency key, correlation
-- and the other ids of the doors are 341 and a number.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
grant provena_web to postgres with inherit false, set true;
grant provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000034101'),
  ('00000000-0000-4000-8000-000000034102');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000341' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000341' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer) to public;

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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

-- One statement under a runtime role, as the row it answers in json. The role is restored
-- afterwards, so a refusal that raises is asserted with throws_ok instead.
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
grant execute on function pg_temp.callj(text, text) to public;

insert into auth.users (id) values ('00000000-0000-4000-8000-000000034103');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'bf-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'bf-revoked@example.test', 'Revoked Member', 'revoked',
   pg_catalog.now());
reset role;

-- The tokens of the claims, by job.
create temporary table bf_tokens (job_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on bf_tokens to public;
-- The fetch the last admission wrote, by company.
create temporary table bf_fetches (company_id uuid primary key, fetch_id uuid not null)
  on commit drop;
grant all on bf_fetches to public;

-- A market company, written directly: the tracking doors are another suite.
create function pg_temp.mc(p_exa text, p_created timestamptz default '2026-11-01 00:00:00+00',
  p_domain text default null, p_status text default 'tracked') returns void
language plpgsql as $function$
declare new_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id,
      name, domain, entry_reason, tracking_status, quiet_since, created_at, updated_at)
    values (%L, %L, %L, %L, 'role_target', %L, case when %L = 'dormant'
      then date '2026-10-01' end, %L, %L)$q$,
    new_id, p_exa, 'Name of ' || p_exa, p_domain, p_status, p_status, p_created, p_created));
end
$function$;
grant execute on function pg_temp.mc(text, timestamptz, text, text) to public;
-- The id of a market company by its Exa id.
create function pg_temp.mid(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;
grant execute on function pg_temp.mid(text) to public;

-- The request and job run of the newest request: every row of this test shares one
-- transaction timestamp, so the newest is remembered, not found by its time.
create temporary table bf_cur (rid uuid, job uuid) on commit drop;
insert into bf_cur values (null, null);
grant all on bf_cur to public;

-- The operator door, as the release operator calls it, as a json row.
create function pg_temp.op(p_count integer, p_ceiling integer, p_key integer,
  p_confirm boolean default true, p_member integer default 11, p_auth integer default 1)
returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.callj('provena_release_operator', pg_catalog.format(
    $q$select * from private.prepare_market_headcount_backfill(%L, %L, %L, %L, %L, %L, %L)$q$,
    pg_temp.tid(p_member), pg_temp.au(p_auth), p_count, p_ceiling,
    case when p_key is null then null else pg_temp.tid(700 + p_key) end,
    case when p_key is null then null else pg_temp.tid(800 + p_key) end, p_confirm));
  if result ->> 'outcome' = 'created' then
    update bf_cur set rid = (result ->> 'request_id')::uuid, job = (result ->> 'job_id')::uuid;
  end if;
  return result;
end
$function$;
create function pg_temp.insp() returns jsonb language sql as $function$
  select pg_temp.callj('provena_release_operator', pg_catalog.format(
    $q$select * from private.prepare_market_headcount_backfill(%L, %L)$q$,
    pg_temp.tid(11), pg_temp.au(1)))
$function$;
grant execute on function pg_temp.op(integer, integer, integer, boolean, integer, integer),
  pg_temp.insp() to public;

-- The newest request, its job run and the job's outbox event.
create function pg_temp.rid() returns uuid language sql as $function$
  select rid from bf_cur
$function$;
create function pg_temp.job() returns uuid language sql as $function$
  select job from bf_cur
$function$;
create function pg_temp.obx(p_job uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select workflow_outbox_event_id::text
    from app.job_runs where id = %L$q$, p_job))::uuid
$function$;
grant execute on function pg_temp.rid(), pg_temp.job(), pg_temp.obx(uuid) to public;

-- The worker doors, as the worker calls them, each as a json row.
create function pg_temp.wj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', p_sql)
$function$;
create function pg_temp.claim(p_job uuid, p_after uuid default null) returns jsonb
language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_market_headcount_backfill(%L, %L, %L)$q$,
    p_job, pg_temp.obx(p_job), p_after));
  if result ->> 'outcome' = 'claimed' then
    insert into bf_tokens (job_id, claim_token)
    values (p_job, (result ->> 'claim_token')::uuid)
    on conflict (job_id) do update set claim_token = excluded.claim_token;
  end if;
  return result;
end
$function$;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select claim_token from bf_tokens where job_id = p_job
$function$;
-- Lets the account's Crustdata pacing admit the next call at once.
create function pg_temp.ungate() returns void language sql as $function$
  select pg_temp.x($q$insert into app.crust_token_rate_gate (singleton, next_allowed_at)
    values (true, '-infinity')
    on conflict (singleton) do update set next_allowed_at = '-infinity', cooldown_until = null$q$)
$function$;
create function pg_temp.adm(p_job uuid, p_company uuid, p_endpoint text,
  p_token uuid default null) returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.admit_market_backfill_fetch(%L, %L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_company, p_endpoint));
  if result ->> 'outcome' = 'admitted' and p_endpoint = 'company_enrich' then
    insert into bf_fetches (company_id, fetch_id) values (p_company, (result ->> 'fetch_id')::uuid)
    on conflict (company_id) do update set fetch_id = excluded.fetch_id;
  end if;
  return result;
end
$function$;
create function pg_temp.ident(p_job uuid, p_company uuid, p_outcome text,
  p_crust text default null, p_industries text[] default null, p_confidence numeric default null,
  p_reason text default null, p_token uuid default null) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.record_market_company_identity(%L, %L, %L, %L, %L, %L::text[], %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_company, p_outcome, p_crust,
    p_industries, p_confidence, p_reason)) ->> 'outcome'
$function$;
create function pg_temp.fid(p_company uuid) returns uuid language sql as $function$
  select fetch_id from bf_fetches where company_id = p_company
$function$;
create function pg_temp.stl(p_job uuid, p_company uuid, p_outcome text,
  p_error text default null, p_credits bigint default null, p_points jsonb default null,
  p_retry bigint default null, p_token uuid default null) returns jsonb language sql
as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.settle_market_headcount_fetch(%L, %L, %L, %L, %L, %L, %L::jsonb, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), pg_temp.fid(p_company), p_outcome,
    p_error, p_credits, p_points, p_retry))
$function$;
create function pg_temp.rel(p_job uuid, p_token uuid default null) returns text language sql
as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.release_market_headcount_backfill(%L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)))) ->> 'outcome'
$function$;
create function pg_temp.comp(p_job uuid, p_reason text default null, p_token uuid default null)
returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.complete_market_headcount_backfill(%L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_reason)) ->> 'outcome'
$function$;
create function pg_temp.dl(p_job uuid) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.dead_letter_market_headcount_backfill(%L)$q$, p_job)) ->> 'outcome'
$function$;
create function pg_temp.queue() returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj($q$select * from private.queue_market_headcount_backfill_runs()$q$);
  if result ->> 'automatic_request_id' is not null then
    update bf_cur set rid = (result ->> 'automatic_request_id')::uuid,
      job = pg_temp.q(pg_catalog.format($q$select id::text from app.job_runs
        where subject_id = %L$q$, result ->> 'automatic_request_id'))::uuid;
  elsif (result ->> 'continued_count')::integer > 0 then
    update bf_cur set job = pg_temp.q(pg_catalog.format($q$select id::text from app.job_runs
      where subject_id = %L and status = 'pending'$q$, (select rid from bf_cur)))::uuid;
  end if;
  return result;
end
$function$;
grant execute on all functions in schema pg_temp to public;

-- Lets a lease lapse, as a claimant that went away leaves it.
create function pg_temp.lapse(p_job uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
      pg_catalog.transaction_timestamp() - interval '1 second' where id = %L$q$, p_job))
$function$;
-- A request as one string.
create function pg_temp.rq(p_request uuid default null) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.status || ':'
      || coalesce(request_row.stop_reason, '-') || ':' || request_row.committed_credits_milli::text
      || ':' || request_row.reported_credits_milli::text || ':' || request_row.fetched_count::text
      || ':' || request_row.unresolved_count::text || ':' || request_row.uncertain_count::text
      || ':' || request_row.refused_count::text || ':' || request_row.failed_count::text
      || ':' || (request_row.completed_at is not null)::text
    from app.market_headcount_backfill_requests as request_row
    where request_row.id = %L$q$, coalesce(p_request, pg_temp.rid())))
$function$;
-- A company as one string: status, reason, the Crustdata id and the confidence.
create function pg_temp.co(p_exa text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.backfill_status || ':'
      || coalesce(company_row.backfill_reason_code, '-') || ':'
      || coalesce(company_row.crust_company_id, '-') || ':'
      || coalesce(company_row.crust_match_confidence::text, '-') || ':'
      || (company_row.backfill_settled_at is not null)::text
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa))
$function$;
-- A fetch as one string: status, error, credits, reported, cost and points.
create function pg_temp.ft(p_company uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select fetch_row.status || ':'
      || coalesce(fetch_row.error_code, '-') || ':'
      || coalesce(fetch_row.credits_used_milli::text, '-') || ':'
      || coalesce(fetch_row.credits_reported::text, '-') || ':'
      || coalesce(fetch_row.cost_micro_usd::text, '-') || ':'
      || coalesce(fetch_row.point_count::text, '-')
    from app.market_headcount_backfill_fetches as fetch_row
    where fetch_row.id = %L$q$, pg_temp.fid(p_company))), 'none')
$function$;
-- A reservation as one string: status, held, cost, reported.
create function pg_temp.rs(p_company uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select reservation_row.status || ':'
      || reservation_row.reserved_micro_usd::text || ':'
      || coalesce(reservation_row.cost_micro_usd::text, '-') || ':'
      || coalesce(reservation_row.cost_reported::text, '-')
    from app.market_refresh_spend_reservations as reservation_row
    join app.market_headcount_backfill_fetches as fetch_row
      on fetch_row.reservation_id = reservation_row.id
    where fetch_row.id = %L$q$, pg_temp.fid(p_company))), 'none')
$function$;
-- How many rows each table the doors write holds, as one string.
create function pg_temp.rows() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.market_headcount_backfill_requests)::text
    || ':' || (select pg_catalog.count(*) from app.market_headcount_backfill_fetches)::text
    || ':' || (select pg_catalog.count(*) from app.market_company_headcount_points)::text
    || ':' || (select pg_catalog.count(*) from app.job_runs
      where job_type = 'backfill-market-headcount-v1')::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events
      where event_type = 'provena/market-headcount.backfill.requested.v1')::text
    || ':' || (select pg_catalog.count(*) from app.audit_events
      where action like 'market_headcount.%')::text
    || ':' || (select pg_catalog.count(*) from app.idempotency_records
      where scope = 'market_headcount.backfill.request')::text
    || ':' || (select pg_catalog.count(*) from app.market_refresh_runs)::text
    || ':' || (select pg_catalog.count(*) from app.market_refresh_spend_reservations)::text
    || ':' || (select pg_catalog.count(*) from app.market_companies)::text$q$)
$function$;
-- The day's run row as one string: held, spent, admitted, settled.
create function pg_temp.run() returns text language sql as $function$
  select coalesce(pg_temp.q($q$select run_row.reserved_micro_usd::text || ':'
      || run_row.cost_micro_usd::text || ':' || run_row.admitted_count::text || ':'
      || run_row.settled_count::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$), 'none')
$function$;
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- Policy: the backfill's share of the day's cap is a column with a default, so version 1 needs
-- no new row
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid), ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'market_backfill_%' and attribute_row.attnotnull),
  'market_backfill_daily_limit_micro_usd:bigint:40000000,market_backfill_reserve_credits:smallint:2',
  'the daily limit is a not null column that defaults to $40, beside the reserve credits');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'the migration added no policy version');
select is((select pg_catalog.jsonb_build_object(
    'cap', policy_row.market_daily_cap_micro_usd,
    'limit', policy_row.market_backfill_daily_limit_micro_usd,
    'credits', policy_row.market_backfill_reserve_credits,
    'price', policy_row.market_credit_price_micro_usd)
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1),
  '{"cap": 50000000, "limit": 40000000, "credits": 2, "price": 300000}'::jsonb,
  'version 1 reads a $50 cap, a $40 backfill limit, 2 credits and 300,000 a credit with no update');

create function pg_temp.pol(p_columns text, p_values text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    (version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
     profiles_per_company, companies_per_cycle, %s) values (90, 'migration', 1, 1, 1, 1, %s)$q$,
    p_columns, p_values))
$function$;
grant execute on function pg_temp.pol(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.pol(cases.col, cases.val),
    ',' order by cases.label)
  from (values
    ('a_limit0', 'market_backfill_daily_limit_micro_usd', '0'),
    ('b_limit1', 'market_backfill_daily_limit_micro_usd', '1'),
    ('c_limit_over_cap', 'market_backfill_daily_limit_micro_usd', '50000001'),
    ('d_small_cap_default_limit', 'market_daily_cap_micro_usd', '400000'),
    ('e_limit_negative', 'market_backfill_daily_limit_micro_usd', '-1')) as cases(label, col, val)),
  'a_limit0=autonomous_sourcing_policy_versions_market_limit_check,b_limit1=ok,c_limit_over_cap=ok,'
  || 'd_small_cap_default_limit=ok,e_limit_negative=autonomous_sourcing_policy_versions_market_limit_check',
  'the limit is positive and independent of the cap, so a version with a smaller cap need not repeat it');

-- ---------------------------------------------------------------------------
-- The tables' own checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

create function pg_temp.mci(p_vals text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_companies (exa_company_id,
      name, entry_reason, backfill_status, backfill_reason_code, crust_company_id,
      crust_match_confidence, backfill_settled_at) values ('exa-chk', 'Chk', 'role_target', %s)$q$,
    p_vals))
$function$;
grant execute on function pg_temp.mci(text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.mci(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok_pending', $v$'pending', null, null, null, null$v$),
    ('b_ok_pending_identified', $v$'pending', null, '77', 0.95, null$v$),
    ('c_ok_not_found', $v$'not_found', 'no_confident_match', null, null, now()$v$),
    ('d_ok_ambiguous', $v$'not_found', 'ambiguous_match', null, null, now()$v$),
    ('e_ok_refused_name', $v$'not_found', 'name_refused', null, null, now()$v$),
    ('f_ok_duplicate', $v$'not_found', 'crust_company_duplicate', null, null, now()$v$),
    ('g_ok_completed', $v$'completed', null, '77', 0.9, now()$v$),
    ('h_ok_uncertain', $v$'uncertain', 'fetch_ambiguous', '77', 0.9, now()$v$),
    ('i_ok_interrupted', $v$'uncertain', 'fetch_interrupted', '77', 0.9, now()$v$),
    ('j_ok_failed', $v$'failed', 'provider_timeout', '77', 0.9, now()$v$),
    ('k_status_unknown', $v$'gone', 'provider_timeout', '77', 0.9, now()$v$),
    ('l_reason_unknown', $v$'failed', 'weird', '77', 0.9, now()$v$),
    ('m_reason_on_pending', $v$'pending', 'no_confident_match', null, null, null$v$),
    ('n_reason_on_completed', $v$'completed', 'no_confident_match', '77', 0.9, now()$v$),
    ('o_not_found_without_reason', $v$'not_found', null, null, null, now()$v$),
    ('p_not_found_provider_reason', $v$'not_found', 'provider_timeout', null, null, now()$v$),
    ('q_uncertain_identity_reason', $v$'uncertain', 'no_confident_match', '77', 0.9, now()$v$),
    ('r_failed_fetch_reason', $v$'failed', 'fetch_ambiguous', '77', 0.9, now()$v$),
    ('s_failed_without_reason', $v$'failed', null, '77', 0.9, now()$v$),
    ('t_confidence_without_id', $v$'pending', null, null, 0.9, null$v$),
    ('u_id_without_confidence', $v$'pending', null, '77', null, null$v$),
    ('v_confidence_over_one', $v$'pending', null, '77', 1.001, null$v$),
    ('w_confidence_negative', $v$'pending', null, '77', -0.1, null$v$),
    ('x_settled_while_pending', $v$'pending', null, null, null, now()$v$),
    ('y_unsettled_after_pending', $v$'not_found', 'no_confident_match', null, null, null$v$),
    ('z_completed_without_id', $v$'completed', null, null, null, now()$v$)) as cases(label, val)),
  'a_ok_pending=ok,b_ok_pending_identified=ok,c_ok_not_found=ok,d_ok_ambiguous=ok,'
  || 'e_ok_refused_name=ok,f_ok_duplicate=ok,g_ok_completed=ok,h_ok_uncertain=ok,'
  || 'i_ok_interrupted=ok,j_ok_failed=ok,k_status_unknown=market_companies_backfill_status_check,'
  || 'l_reason_unknown=market_companies_backfill_reason_check,'
  || 'm_reason_on_pending=market_companies_backfill_reason_status_check,'
  || 'n_reason_on_completed=market_companies_backfill_reason_status_check,'
  || 'o_not_found_without_reason=market_companies_backfill_reason_status_check,'
  || 'p_not_found_provider_reason=market_companies_backfill_reason_status_check,'
  || 'q_uncertain_identity_reason=market_companies_backfill_reason_status_check,'
  || 'r_failed_fetch_reason=market_companies_backfill_reason_status_check,'
  || 's_failed_without_reason=market_companies_backfill_reason_status_check,'
  || 't_confidence_without_id=market_companies_crust_confidence_check,'
  || 'u_id_without_confidence=market_companies_crust_confidence_check,'
  || 'v_confidence_over_one=market_companies_crust_confidence_check,'
  || 'w_confidence_negative=market_companies_crust_confidence_check,'
  || 'x_settled_while_pending=market_companies_backfill_time_check,'
  || 'y_unsettled_after_pending=market_companies_backfill_time_check,'
  || 'z_completed_without_id=market_companies_backfill_crust_check',
  'each backfill check of a market company refuses what it names and accepts what it allows');

create function pg_temp.rqi(p_vals text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_headcount_backfill_requests
      (kind, requested_by_member_id, expected_company_count, credit_ceiling, status,
       stop_reason, completed_at, committed_credits_milli, reported_credits_milli,
       fetched_count, lock_version) values (%s)$q$, p_vals))
$function$;
grant execute on function pg_temp.rqi(text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.rqi(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok_bulk', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('b_ok_automatic', $v$'automatic', null, 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('c_ok_count_bounds', $v$'bulk', pg_temp.tid(11), 10000, 20000, 'running', null, null, 5, 5, 1, 1$v$),
    ('d_ok_waiting', $v$'bulk', pg_temp.tid(11), 5, 10, 'waiting_for_cap', 'cap_reached', null, 0, 0, 0, 0$v$),
    ('e_ok_waiting_limit', $v$'bulk', pg_temp.tid(11), 5, 10, 'waiting_for_cap', 'daily_limit_reached', null, 0, 0, 0, 0$v$),
    ('f_ok_completed', $v$'bulk', pg_temp.tid(11), 5, 10, 'completed', null, now(), 0, 0, 0, 0$v$),
    ('g_ok_ceiling', $v$'bulk', pg_temp.tid(11), 5, 10, 'ceiling_reached', 'ceiling_reached', now(), 0, 0, 0, 0$v$),
    ('h_ok_failed', $v$'bulk', pg_temp.tid(11), 5, 10, 'failed', 'provider_credits_exhausted', now(), 0, 0, 0, 0$v$),
    ('i_kind', $v$'weekly', null, 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('j_bulk_without_member', $v$'bulk', null, 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('k_automatic_with_member', $v$'automatic', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('l_member_unknown', $v$'bulk', pg_temp.tid(99), 5, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('m_count_zero', $v$'bulk', pg_temp.tid(11), 0, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('n_count_over', $v$'bulk', pg_temp.tid(11), 10001, 10, 'queued', null, null, 0, 0, 0, 0$v$),
    ('o_ceiling_zero', $v$'bulk', pg_temp.tid(11), 5, 0, 'queued', null, null, 0, 0, 0, 0$v$),
    ('p_ceiling_over', $v$'bulk', pg_temp.tid(11), 5, 20001, 'queued', null, null, 0, 0, 0, 0$v$),
    ('q_committed_negative', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, -1, 0, 0, 0$v$),
    ('r_reported_over_committed', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 1000, 2000, 0, 0$v$),
    ('s_status', $v$'bulk', pg_temp.tid(11), 5, 10, 'gone', null, null, 0, 0, 0, 0$v$),
    ('t_stop_unknown', $v$'bulk', pg_temp.tid(11), 5, 10, 'failed', 'weird', now(), 0, 0, 0, 0$v$),
    ('u_waiting_without_stop', $v$'bulk', pg_temp.tid(11), 5, 10, 'waiting_for_cap', null, null, 0, 0, 0, 0$v$),
    ('v_waiting_with_failure', $v$'bulk', pg_temp.tid(11), 5, 10, 'waiting_for_cap', 'provider_not_entitled', null, 0, 0, 0, 0$v$),
    ('w_completed_with_stop', $v$'bulk', pg_temp.tid(11), 5, 10, 'completed', 'cap_reached', now(), 0, 0, 0, 0$v$),
    ('x_running_with_stop', $v$'bulk', pg_temp.tid(11), 5, 10, 'running', 'cap_reached', null, 0, 0, 0, 0$v$),
    ('y_ceiling_with_cap_reason', $v$'bulk', pg_temp.tid(11), 5, 10, 'ceiling_reached', 'cap_reached', now(), 0, 0, 0, 0$v$),
    ('z_failed_with_cap_reason', $v$'bulk', pg_temp.tid(11), 5, 10, 'failed', 'cap_reached', now(), 0, 0, 0, 0$v$),
    ('za_failed_without_stop', $v$'bulk', pg_temp.tid(11), 5, 10, 'failed', null, now(), 0, 0, 0, 0$v$),
    ('zb_completed_without_time', $v$'bulk', pg_temp.tid(11), 5, 10, 'completed', null, null, 0, 0, 0, 0$v$),
    ('zc_running_with_time', $v$'bulk', pg_temp.tid(11), 5, 10, 'running', null, now(), 0, 0, 0, 0$v$),
    ('zd_waiting_with_time', $v$'bulk', pg_temp.tid(11), 5, 10, 'waiting_for_cap', 'cap_reached', now(), 0, 0, 0, 0$v$),
    ('ze_counts_negative', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, -1, 0$v$),
    ('zf_lock_negative', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, 0, -1$v$),
    ('zg_two_active', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, 0, 0),
      ('automatic', null, 5, 10, 'running', null, null, 0, 0, 0, 0$v$),
    ('zh_active_beside_finished', $v$'bulk', pg_temp.tid(11), 5, 10, 'queued', null, null, 0, 0, 0, 0),
      ('automatic', null, 5, 10, 'completed', null, now(), 0, 0, 0, 0$v$)) as cases(label, val)),
  'a_ok_bulk=ok,b_ok_automatic=ok,c_ok_count_bounds=ok,d_ok_waiting=ok,e_ok_waiting_limit=ok,'
  || 'f_ok_completed=ok,g_ok_ceiling=ok,h_ok_failed=ok,'
  || 'i_kind=market_headcount_backfill_requests_kind_check,'
  || 'j_bulk_without_member=market_headcount_backfill_requests_member_check,'
  || 'k_automatic_with_member=market_headcount_backfill_requests_member_check,'
  || 'l_member_unknown=market_headcount_backfill_requests_member_fkey,'
  || 'm_count_zero=market_headcount_backfill_requests_count_check,'
  || 'n_count_over=market_headcount_backfill_requests_count_check,'
  || 'o_ceiling_zero=market_headcount_backfill_requests_ceiling_check,'
  || 'p_ceiling_over=market_headcount_backfill_requests_ceiling_check,'
  || 'q_committed_negative=market_headcount_backfill_requests_credits_check,'
  || 'r_reported_over_committed=market_headcount_backfill_requests_credits_check,'
  || 's_status=market_headcount_backfill_requests_status_check,'
  || 't_stop_unknown=market_headcount_backfill_requests_stop_reason_check,'
  || 'u_waiting_without_stop=market_headcount_backfill_requests_stop_status_check,'
  || 'v_waiting_with_failure=market_headcount_backfill_requests_stop_status_check,'
  || 'w_completed_with_stop=market_headcount_backfill_requests_stop_status_check,'
  || 'x_running_with_stop=market_headcount_backfill_requests_stop_status_check,'
  || 'y_ceiling_with_cap_reason=market_headcount_backfill_requests_stop_status_check,'
  || 'z_failed_with_cap_reason=market_headcount_backfill_requests_stop_status_check,'
  || 'za_failed_without_stop=market_headcount_backfill_requests_stop_status_check,'
  || 'zb_completed_without_time=market_headcount_backfill_requests_completed_check,'
  || 'zc_running_with_time=market_headcount_backfill_requests_completed_check,'
  || 'zd_waiting_with_time=market_headcount_backfill_requests_completed_check,'
  || 'ze_counts_negative=market_headcount_backfill_requests_counts_check,'
  || 'zf_lock_negative=market_headcount_backfill_requests_lock_version_check,'
  || 'zg_two_active=market_headcount_backfill_requests_one_active_key,'
  || 'zh_active_beside_finished=ok',
  'each check of a request refuses what it names, and only one request is active');

-- A fetch of a company with its request, job run, run row and reservation, all undone. The
-- two reservations let a second fetch of the same company follow the first.
create function pg_temp.fti(p_vals text, p_second text default null) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      request_id uuid := pg_catalog.gen_random_uuid();
      job_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      first_reservation uuid := pg_catalog.gen_random_uuid();
      second_reservation uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason,
        crust_company_id, crust_match_confidence)
      values (company_id, 'exa-fetch-chk', 'Fetch Chk', 'role_target', '77', 0.9);
      insert into app.market_headcount_backfill_requests (id, kind, requested_by_member_id,
        expected_company_count, credit_ceiling, status)
      values (request_id, 'bulk', %L, 1, 10, 'running');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_headcount_backfill_request', request_id,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'chk:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
      values (job_id, 'backfill-market-headcount-v1', 'bulk', 'market_headcount_backfill_request',
        request_id, 'pending', 1, request_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
        outbox_id);
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (first_reservation, run_id, 'crustdata_backfill', 'chk-1', company_id, 600000),
        (second_reservation, run_id, 'crustdata_backfill', 'chk-2', company_id, 600000);
      insert into app.market_headcount_backfill_fetches (request_id, job_run_id,
        market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status,
        error_code, credits_used_milli, credits_reported, cost_micro_usd, point_count,
        first_observed_on, last_observed_on, settled_at)
      values (request_id, job_id, company_id, first_reservation, %s);
      if %L is not null then
        insert into app.market_headcount_backfill_fetches (request_id, job_run_id,
          market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status,
          error_code, credits_used_milli, credits_reported, cost_micro_usd, point_count,
          first_observed_on, last_observed_on, settled_at)
        values (request_id, job_id, company_id, second_reservation, %s);
      end if;
    end
    $d$$q$, pg_temp.tid(11), p_vals, p_second, coalesce(p_second, 'null')))
$function$;
grant execute on function pg_temp.fti(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.fti(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok_dispatching', $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('b_ok_completed', $v$'77', 2000, 'completed', null, 2000, true, 600000, 2, date '2026-11-02', date '2026-11-09', now()$v$),
    ('c_ok_completed_unreported', $v$'77', 2000, 'completed', null, null, false, 600000, 0, null, null, now()$v$),
    ('d_ok_refused', $v$'77', 2000, 'refused', 'provider_rate_limited', null, null, 0, null, null, null, now()$v$),
    ('e_ok_failed', $v$'77', 2000, 'failed', 'provider_unavailable', 50, true, 15000, null, null, null, now()$v$),
    ('f_ok_ambiguous', $v$'77', 2000, 'ambiguous', 'provider_timeout', null, false, 600000, null, null, null, now()$v$),
    ('g_ok_interrupted', $v$'77', 2000, 'interrupted', 'fetch_interrupted', null, false, 600000, null, null, null, now()$v$),
    ('h_ok_not_sent', $v$'77', 2000, 'not_sent', null, null, null, 0, null, null, null, now()$v$),
    ('i_crust_leading_zero', $v$'0123', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('j_crust_letters', $v$'abc', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('k_crust_twenty_digits', $v$'12345678901234567890', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('l_reserve_below', $v$'77', 999, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('m_reserve_above', $v$'77', 100001, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('n_status', $v$'77', 2000, 'gone', 'provider_unavailable', null, false, 5, null, null, null, now()$v$),
    ('o_error_unknown', $v$'77', 2000, 'failed', 'weird', 50, true, 15000, null, null, null, now()$v$),
    ('p_error_on_dispatching', $v$'77', 2000, 'dispatching', 'provider_timeout', null, null, null, null, null, null, null$v$),
    ('q_failed_without_error', $v$'77', 2000, 'failed', null, 50, true, 15000, null, null, null, now()$v$),
    ('r_interrupted_other_error', $v$'77', 2000, 'interrupted', 'provider_timeout', null, false, 600000, null, null, null, now()$v$),
    ('s_credits_negative', $v$'77', 2000, 'completed', null, -1, true, 600000, 0, null, null, now()$v$),
    ('t_credits_over', $v$'77', 2000, 'completed', null, 1000001, true, 600000, 0, null, null, now()$v$),
    ('u_reported_without_credits', $v$'77', 2000, 'completed', null, null, true, 600000, 0, null, null, now()$v$),
    ('v_credits_without_reported', $v$'77', 2000, 'completed', null, 2000, false, 600000, 0, null, null, now()$v$),
    ('w_dispatching_with_reported', $v$'77', 2000, 'dispatching', null, null, false, null, null, null, null, null$v$),
    ('x_settled_without_reported', $v$'77', 2000, 'completed', null, null, null, 600000, 0, null, null, now()$v$),
    ('y_cost_on_dispatching', $v$'77', 2000, 'dispatching', null, null, null, 5, null, null, null, null$v$),
    ('z_cost_missing_when_settled', $v$'77', 2000, 'completed', null, 2000, true, null, 0, null, null, now()$v$),
    ('za_cost_over', $v$'77', 2000, 'completed', null, 2000, true, 1000000001, 0, null, null, now()$v$),
    ('zb_refused_with_cost', $v$'77', 2000, 'refused', 'provider_rate_limited', null, null, 5, null, null, null, now()$v$),
    ('zc_settled_without_time', $v$'77', 2000, 'completed', null, 2000, true, 600000, 0, null, null, null$v$),
    ('zd_time_on_dispatching', $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, now()$v$),
    ('ze_completed_without_points', $v$'77', 2000, 'completed', null, 2000, true, 600000, null, null, null, now()$v$),
    ('zf_points_on_refused', $v$'77', 2000, 'refused', 'provider_rate_limited', null, null, 0, 1, date '2026-11-02', date '2026-11-02', now()$v$),
    ('zg_points_over', $v$'77', 2000, 'completed', null, 2000, true, 600000, 5001, date '2026-11-02', date '2026-11-09', now()$v$),
    ('zh_day_without_points', $v$'77', 2000, 'completed', null, 2000, true, 600000, 0, date '2026-11-02', date '2026-11-02', now()$v$),
    ('zi_first_after_last', $v$'77', 2000, 'completed', null, 2000, true, 600000, 2, date '2026-11-09', date '2026-11-02', now()$v$),
    ('zj_first_without_last', $v$'77', 2000, 'completed', null, 2000, true, 600000, 2, date '2026-11-02', null, now()$v$)) as cases(label, val)),
  'a_ok_dispatching=ok,b_ok_completed=ok,c_ok_completed_unreported=ok,d_ok_refused=ok,'
  || 'e_ok_failed=ok,f_ok_ambiguous=ok,g_ok_interrupted=ok,h_ok_not_sent=ok,'
  || 'i_crust_leading_zero=market_headcount_backfill_fetches_crust_check,'
  || 'j_crust_letters=market_headcount_backfill_fetches_crust_check,'
  || 'k_crust_twenty_digits=market_headcount_backfill_fetches_crust_check,'
  || 'l_reserve_below=market_headcount_backfill_fetches_reserve_check,'
  || 'm_reserve_above=market_headcount_backfill_fetches_reserve_check,'
  || 'n_status=market_headcount_backfill_fetches_status_check,'
  || 'o_error_unknown=market_headcount_backfill_fetches_error_code_check,'
  || 'p_error_on_dispatching=market_headcount_backfill_fetches_error_status_check,'
  || 'q_failed_without_error=market_headcount_backfill_fetches_error_status_check,'
  || 'r_interrupted_other_error=market_headcount_backfill_fetches_error_status_check,'
  || 's_credits_negative=market_headcount_backfill_fetches_credits_check,'
  || 't_credits_over=market_headcount_backfill_fetches_credits_check,'
  || 'u_reported_without_credits=market_headcount_backfill_fetches_credits_pair_check,'
  || 'v_credits_without_reported=market_headcount_backfill_fetches_credits_pair_check,'
  || 'w_dispatching_with_reported=market_headcount_backfill_fetches_credits_pair_check,'
  || 'x_settled_without_reported=market_headcount_backfill_fetches_credits_pair_check,'
  || 'y_cost_on_dispatching=market_headcount_backfill_fetches_cost_check,'
  || 'z_cost_missing_when_settled=market_headcount_backfill_fetches_cost_check,'
  || 'za_cost_over=market_headcount_backfill_fetches_cost_check,'
  || 'zb_refused_with_cost=market_headcount_backfill_fetches_cost_check,'
  || 'zc_settled_without_time=market_headcount_backfill_fetches_settled_check,'
  || 'zd_time_on_dispatching=market_headcount_backfill_fetches_settled_check,'
  || 'ze_completed_without_points=market_headcount_backfill_fetches_points_check,'
  || 'zf_points_on_refused=market_headcount_backfill_fetches_points_check,'
  || 'zg_points_over=market_headcount_backfill_fetches_points_check,'
  || 'zh_day_without_points=market_headcount_backfill_fetches_points_check,'
  || 'zi_first_after_last=market_headcount_backfill_fetches_points_check,'
  || 'zj_first_without_last=market_headcount_backfill_fetches_points_check',
  'each check of a fetch refuses what it names and accepts what it allows');

-- Criterion 4, in the table: a company has at most one fetch that is not not_sent or refused.
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.fti(cases.first, cases.second),
    ',' order by cases.label)
  from (values
    ('a_two_dispatching', $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$,
      $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('b_interrupted_then_dispatching', $v$'77', 2000, 'interrupted', 'fetch_interrupted', null, false, 600000, null, null, null, now()$v$,
      $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('c_ambiguous_then_completed', $v$'77', 2000, 'ambiguous', 'provider_timeout', null, false, 600000, null, null, null, now()$v$,
      $v$'77', 2000, 'completed', null, 2000, true, 600000, 0, null, null, now()$v$),
    ('d_refused_then_dispatching', $v$'77', 2000, 'refused', 'provider_rate_limited', null, null, 0, null, null, null, now()$v$,
      $v$'77', 2000, 'dispatching', null, null, null, null, null, null, null, null$v$),
    ('e_not_sent_then_not_sent', $v$'77', 2000, 'not_sent', null, null, null, 0, null, null, null, now()$v$,
      $v$'77', 2000, 'not_sent', null, null, null, 0, null, null, null, now()$v$),
    ('f_refused_not_sent_then_completed', $v$'77', 2000, 'not_sent', null, null, null, 0, null, null, null, now()$v$,
      $v$'77', 2000, 'completed', null, 2000, true, 600000, 0, null, null, now()$v$),
    ('g_completed_then_refused', $v$'77', 2000, 'completed', null, 2000, true, 600000, 0, null, null, now()$v$,
      $v$'77', 2000, 'refused', 'provider_rate_limited', null, null, 0, null, null, null, now()$v$)
    ) as cases(label, first, second)),
  'a_two_dispatching=market_headcount_backfill_fetches_one_paid_key,'
  || 'b_interrupted_then_dispatching=market_headcount_backfill_fetches_one_paid_key,'
  || 'c_ambiguous_then_completed=market_headcount_backfill_fetches_one_paid_key,'
  || 'd_refused_then_dispatching=ok,e_not_sent_then_not_sent=ok,'
  || 'f_refused_not_sent_then_completed=ok,g_completed_then_refused=ok',
  'a second fetch of a company is refused by the index unless the first was refused or never sent');

-- A point of a fetch, undone.
create function pg_temp.pti(p_vals text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      other_company_id uuid := pg_catalog.gen_random_uuid();
      request_id uuid := pg_catalog.gen_random_uuid();
      job_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      fetch_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      reservation_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason,
        crust_company_id, crust_match_confidence)
      values (company_id, 'exa-point-chk', 'Point Chk', 'role_target', '77', 0.9),
        (other_company_id, 'exa-point-other', 'Point Other', 'role_target', '78', 0.9);
      insert into app.market_headcount_backfill_requests (id, kind, requested_by_member_id,
        expected_company_count, credit_ceiling, status)
      values (request_id, 'bulk', %L, 1, 10, 'running');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_headcount_backfill_request', request_id,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'chk:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
      values (job_id, 'backfill-market-headcount-v1', 'bulk', 'market_headcount_backfill_request',
        request_id, 'pending', 1, request_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
        outbox_id);
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (reservation_id, run_id, 'crustdata_backfill', 'chk-1', company_id, 600000);
      insert into app.market_headcount_backfill_fetches (id, request_id, job_run_id,
        market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status)
      values (fetch_id, request_id, job_id, company_id, reservation_id, '77', 2000,
        'dispatching');
      insert into app.market_company_headcount_points (fetch_id, market_company_id, provider,
        observed_on, headcount)
      values %s;
    end
    $d$$q$, pg_temp.tid(11), p_vals))
$function$;
grant execute on function pg_temp.pti(text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.pti(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok', $v$(fetch_id, company_id, 'crust', current_date, 120)$v$),
    ('b_ok_zero', $v$(fetch_id, company_id, 'crust', date '1990-01-01', 0)$v$),
    ('c_ok_tomorrow', $v$(fetch_id, company_id, 'crust',
      pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) + 1, 10000000)$v$),
    ('d_provider', $v$(fetch_id, company_id, 'other', current_date, 120)$v$),
    ('e_before_1990', $v$(fetch_id, company_id, 'crust', date '1989-12-31', 120)$v$),
    ('f_after_tomorrow', $v$(fetch_id, company_id, 'crust',
      pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) + 2, 120)$v$),
    ('g_headcount_negative', $v$(fetch_id, company_id, 'crust', current_date, -1)$v$),
    ('h_headcount_over', $v$(fetch_id, company_id, 'crust', current_date, 10000001)$v$),
    ('i_same_day_twice', $v$(fetch_id, company_id, 'crust', current_date, 1),
      (fetch_id, company_id, 'crust', current_date, 2)$v$),
    ('j_two_days', $v$(fetch_id, company_id, 'crust', current_date, 1),
      (fetch_id, company_id, 'crust', current_date - 7, 2)$v$),
    ('k_other_company', $v$(fetch_id, other_company_id, 'crust', current_date, 1)$v$),
    ('l_unknown_fetch', $v$(pg_catalog.gen_random_uuid(), company_id, 'crust', current_date, 1)$v$)
    ) as cases(label, val)),
  'a_ok=ok,b_ok_zero=ok,c_ok_tomorrow=ok,d_provider=market_company_headcount_points_provider_check,'
  || 'e_before_1990=market_company_headcount_points_observed_check,'
  || 'f_after_tomorrow=market_company_headcount_points_observed_check,'
  || 'g_headcount_negative=market_company_headcount_points_headcount_check,'
  || 'h_headcount_over=market_company_headcount_points_headcount_check,'
  || 'i_same_day_twice=market_company_headcount_points_key,j_two_days=ok,'
  || 'k_other_company=market_company_headcount_points_fetch_fkey,'
  || 'l_unknown_fetch=market_company_headcount_points_fetch_fkey',
  'each check of a point refuses what it names, and a point belongs to the company of its fetch');

-- The shape of a job run of a backfill.
create function pg_temp.jri(p_vals text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      request_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_headcount_backfill_request', request_id,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'chk:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, trigger_kind,
        workflow_outbox_event_id, claim_token, lease_expires_at)
      select 'backfill-market-headcount-v1', one.*
      from (select %s) as one(workload_lane, subject_type, subject_id, status, attempt_number,
        idempotency_key, input_json, correlation_id, trigger_kind, workflow_outbox_event_id,
        claim_token, lease_expires_at);
    end
    $d$$q$, p_vals))
$function$;
grant execute on function pg_temp.jri(text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.jri(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok_pending', $v$'bulk', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 1, 'k1', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, null::uuid, null::timestamptz$v$),
    ('b_ok_processing', $v$'bulk', 'market_headcount_backfill_request', request_id, 'processing'::app.work_status, 1, 'k2', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, pg_catalog.gen_random_uuid(), now()$v$),
    ('c_lane', $v$'interactive', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 1, 'k3', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, null::uuid, null::timestamptz$v$),
    ('d_subject', $v$'bulk', 'company_brain', request_id, 'pending'::app.work_status, 1, 'k4', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, null::uuid, null::timestamptz$v$),
    ('e_trigger_kind', $v$'bulk', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 1, 'k5', '{}'::jsonb, pg_catalog.gen_random_uuid(), 'initial', outbox_id, null::uuid, null::timestamptz$v$),
    ('f_no_event', $v$'bulk', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 1, 'k6', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, null::uuid, null::uuid, null::timestamptz$v$),
    ('g_attempt_two', $v$'bulk', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 2, 'k7', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, null::uuid, null::timestamptz$v$),
    ('h_processing_without_token', $v$'bulk', 'market_headcount_backfill_request', request_id, 'processing'::app.work_status, 1, 'k8', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, null::uuid, null::timestamptz$v$),
    ('i_token_while_pending', $v$'bulk', 'market_headcount_backfill_request', request_id, 'pending'::app.work_status, 1, 'k9', '{}'::jsonb, pg_catalog.gen_random_uuid(), null, outbox_id, pg_catalog.gen_random_uuid(), now()$v$)
    ) as cases(label, val)),
  'a_ok_pending=ok,b_ok_processing=ok,c_lane=job_runs_market_headcount_backfill_shape_check,'
  || 'd_subject=job_runs_market_headcount_backfill_shape_check,'
  || 'e_trigger_kind=job_runs_market_headcount_backfill_shape_check,'
  || 'f_no_event=job_runs_market_headcount_backfill_shape_check,'
  || 'g_attempt_two=job_runs_market_headcount_backfill_shape_check,'
  || 'h_processing_without_token=job_runs_market_headcount_backfill_shape_check,'
  || 'i_token_while_pending=job_runs_market_headcount_backfill_shape_check',
  'a backfill job run is a bulk job of a request with an event, one attempt and a token only while processing');

-- ---------------------------------------------------------------------------
-- Criterion 1 to 3: the operator door
-- ---------------------------------------------------------------------------

-- Every pending tracked company out of any request's scope, as a story ends.
create function pg_temp.park() returns void language sql as $function$
  select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = date '2026-10-01' where backfill_status = 'pending'
    and tracking_status = 'tracked'$q$)
$function$;
grant execute on function pg_temp.park() to public;

-- With nothing tracked, inspect answers zero and confirm has nothing to backfill, and the
-- refusal is recorded on its key.
select is(pg_temp.insp() - 'outcome', '{"job_id": null, "request_id": null, "replayed": false,
  "company_count": 0, "projected_days": null, "uncertain_count": 0, "companies_per_day": 66,
  "projected_credits": 0, "outbox_event_id": null, "projected_micro_usd": 0,
  "uncertain_company_ids": []}'::jsonb,
  'inspect of an empty market counts nothing, fits 66 companies a day and projects no days');
select is(pg_temp.insp() ->> 'outcome', 'inspected', 'and answers inspected');
select is(pg_temp.op(1, 10, 90) ->> 'outcome', 'nothing_to_backfill',
  'confirm with nothing pending answers nothing_to_backfill');
select is(pg_temp.rows(), '0:0:0:0:0:0:1:0:0:0',
  'and writes only the idempotency record of the refusal: no request, job, event or audit row');
select is(pg_temp.op(1, 10, 90) ->> 'outcome', 'nothing_to_backfill',
  'a repeat of the same request answers the same refusal');

-- Eight companies: three pending and tracked, one dormant, one with no match, two uncertain
-- and one completed.
select pg_temp.mc('a1');
select pg_temp.mc('a2');
select pg_temp.mc('a3');
select pg_temp.mc('d1', '2026-11-01 00:00:00+00', null, 'dormant');
select pg_temp.mc('n1');
select pg_temp.mc('u1');
select pg_temp.mc('u2');
select pg_temp.mc('c1');
select pg_temp.x($q$update app.market_companies set backfill_status = 'not_found',
  backfill_reason_code = 'no_confident_match', backfill_settled_at = now()
  where exa_company_id = 'n1'$q$);
select pg_temp.x($q$update app.market_companies set backfill_status = 'uncertain',
  backfill_reason_code = 'fetch_ambiguous', crust_company_id = '501', crust_match_confidence = 0.9,
  backfill_settled_at = now() where exa_company_id = 'u1'$q$);
select pg_temp.x($q$update app.market_companies set backfill_status = 'uncertain',
  backfill_reason_code = 'fetch_interrupted', crust_company_id = '502', crust_match_confidence = 0.9,
  backfill_settled_at = now() where exa_company_id = 'u2'$q$);
select pg_temp.x($q$update app.market_companies set backfill_status = 'completed',
  crust_company_id = '503', crust_match_confidence = 0.9, backfill_settled_at = now()
  where exa_company_id = 'c1'$q$);

-- Criterion 1: inspect spends nothing and writes nothing.
select is(pg_temp.rows(), '0:0:0:0:0:0:1:0:0:8', 'eight companies and one idempotency record so far');
select is(pg_temp.insp() - 'uncertain_company_ids', '{"outcome": "inspected", "job_id": null,
  "request_id": null, "replayed": false, "company_count": 3, "projected_days": 1,
  "uncertain_count": 2, "companies_per_day": 66, "projected_credits": 6,
  "outbox_event_id": null, "projected_micro_usd": 1800000}'::jsonb,
  'inspect counts the three pending tracked companies, 6 credits, $1.80, 66 a day and one day');
select is(pg_temp.insp() -> 'uncertain_company_ids',
  pg_catalog.jsonb_build_array(pg_temp.mid('u1'), pg_temp.mid('u2')),
  'and names the uncertain companies in Exa id order');
select is(pg_temp.rows(), '0:0:0:0:0:0:1:0:0:8',
  'inspect changed no row: no request, job, event, audit, run or reservation');
select is(pg_temp.op(null, null, null, false) ->> 'outcome', 'inspected',
  'inspect needs no count, ceiling or key');
select is(pg_temp.insp() ->> 'outcome', 'inspected', 'and repeats the same');
select is(pg_temp.op(null, null, null, false, 12, 2) ->> 'outcome', 'actor_forbidden',
  'a revoked Member cannot inspect');
select is(pg_temp.op(null, null, null, false, 11, 2) ->> 'outcome', 'actor_forbidden',
  'nor can a Member with another login');
select is(pg_temp.rows(), '0:0:0:0:0:0:1:0:0:8', 'and still nothing changed');

-- Criterion 2: confirm needs the count, the ceiling and a key.
select is(pg_temp.op(4, 10, 1) - 'outcome' - 'uncertain_company_ids', '{"job_id": null,
  "request_id": null, "replayed": false, "company_count": 3, "projected_days": 1,
  "uncertain_count": null, "companies_per_day": 66, "projected_credits": 6,
  "outbox_event_id": null, "projected_micro_usd": 1800000}'::jsonb,
  'a count that differs from the inspected one shows the real count');
select is(pg_temp.op(4, 10, 2) ->> 'outcome', 'count_mismatch',
  'confirm with a different count answers count_mismatch');
select is(pg_temp.op(2, 10, 3) ->> 'outcome', 'count_mismatch', 'and so does a smaller one');
select is(pg_temp.rows(), '0:0:0:0:0:0:4:0:0:8',
  'a count mismatch writes no request, job, event or audit row, only the key''s record');
select is((select pg_catalog.string_agg(cases.label || '=' || (pg_temp.op(cases.n, cases.ceiling,
      cases.key) ->> 'outcome'), ',' order by cases.label)
  from (values
    ('a_no_count', null::integer, 10, 10),
    ('b_count_zero', 0, 10, 11),
    ('c_count_over', 10001, 10, 12),
    ('d_no_ceiling', 3, null, 13),
    ('e_ceiling_zero', 3, 0, 14),
    ('f_ceiling_over', 3, 20001, 15),
    ('g_ceiling_negative', 3, -5, 16),
    ('h_no_key', 3, 10, null)) as cases(label, n, ceiling, key)),
  'a_no_count=invalid_request,b_count_zero=invalid_request,c_count_over=invalid_request,'
  || 'd_no_ceiling=invalid_request,e_ceiling_zero=invalid_request,'
  || 'f_ceiling_over=invalid_request,g_ceiling_negative=invalid_request,h_no_key=invalid_request',
  'a missing or out-of-range count, ceiling or key answers invalid_request');
select is(pg_temp.rows(), '0:0:0:0:0:0:4:0:0:8',
  'and writes nothing, not even an idempotency record');
select is(pg_temp.op(3, 10, 20, true, 12, 2) ->> 'outcome', 'actor_forbidden',
  'a revoked Member cannot confirm');
select is(pg_temp.rows(), '0:0:0:0:0:0:4:0:0:8', 'and writes nothing');

-- Criterion 3: a confirmed key replays, another key is refused while a request is active, and
-- the same key with another count or ceiling is a conflict.
select is(pg_temp.op(3, 10, 5) - 'request_id' - 'job_id' - 'outbox_event_id'
    - 'uncertain_company_ids', '{"outcome": "created", "replayed": false, "company_count": 3,
  "projected_days": 1, "uncertain_count": null, "companies_per_day": 66,
  "projected_credits": 6, "projected_micro_usd": 1800000}'::jsonb,
  'confirm with the inspected count, a ceiling and a key creates a request');
select is(pg_temp.rows(), '1:0:0:1:1:1:5:0:0:8',
  'and writes one request, one job run, one event, one audit row and the key''s record');
select is(pg_temp.rq(), 'queued:-:0:0:0:0:0:0:0:false', 'the request is queued with nothing committed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'kind', request_row.kind, 'member', request_row.requested_by_member_id,
    'expected', request_row.expected_company_count, 'ceiling', request_row.credit_ceiling,
    'lock', request_row.lock_version)::text
  from app.market_headcount_backfill_requests as request_row where request_row.id = %L$q$,
  pg_temp.rid())),
  pg_catalog.jsonb_build_object('kind', 'bulk', 'member', pg_temp.tid(11), 'expected', 3,
    'ceiling', 10, 'lock', 0)::text,
  'it is a bulk request of Member 11 for 3 companies with a ceiling of 10 credits');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'type', job_row.job_type, 'lane', job_row.workload_lane, 'subject', job_row.subject_type,
    'subjectId', job_row.subject_id, 'status', job_row.status, 'attempt', job_row.attempt_number,
    'key', job_row.idempotency_key, 'input', job_row.input_json,
    'outbox', job_row.workflow_outbox_event_id, 'trigger', job_row.trigger_kind,
    'token', job_row.claim_token is not null)::text
  from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())),
  pg_catalog.jsonb_build_object('type', 'backfill-market-headcount-v1', 'lane', 'bulk',
    'subject', 'market_headcount_backfill_request', 'subjectId', pg_temp.rid(),
    'status', 'pending', 'attempt', 1, 'key', pg_temp.rid()::text,
    'input', pg_catalog.jsonb_build_object('kind', 'bulk', 'requestId', pg_temp.rid()),
    'outbox', pg_temp.obx(pg_temp.job()), 'trigger', null, 'token', false)::text,
  'its job run is a pending bulk job of the request with the event and no claim');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'type', outbox_row.event_type, 'aggregateType', outbox_row.aggregate_type,
    'aggregate', outbox_row.aggregate_id, 'version', outbox_row.payload_schema_version,
    'key', outbox_row.idempotency_key, 'correlation', outbox_row.correlation_id,
    'causation', outbox_row.causation_id, 'status', outbox_row.status,
    'payload', outbox_row.payload_json)::text
  from app.outbox_events as outbox_row where outbox_row.id = %L$q$,
  pg_temp.obx(pg_temp.job()))),
  pg_catalog.jsonb_build_object('type', 'provena/market-headcount.backfill.requested.v1',
    'aggregateType', 'market_headcount_backfill_request', 'aggregate', pg_temp.rid(),
    'version', 1, 'key', 'market-headcount.backfill.requested.v1:' || pg_temp.job()::text,
    'correlation', pg_temp.tid(805), 'causation', null, 'status', 'pending',
    'payload', pg_catalog.jsonb_build_object('schemaVersion', 1,
      'correlationId', pg_temp.tid(805), 'causationId', null,
      'outboxEventId', pg_temp.obx(pg_temp.job()), 'companyId', null, 'roleId', null,
      'candidacyId', null, 'recordId', pg_temp.job()))::text,
  'its event is pending with identifiers only, the job run as its record and no cause');
select is(pg_temp.q($q$select pg_catalog.jsonb_build_object('action', audit_row.action,
    'resourceType', audit_row.resource_type, 'actor', audit_row.actor_kind,
    'member', audit_row.member_id, 'after', audit_row.after_json)::text
  from app.audit_events as audit_row where audit_row.action like 'market_headcount.%'$q$),
  pg_catalog.jsonb_build_object('action', 'market_headcount.backfill_requested',
    'resourceType', 'market_headcount_backfill_request', 'actor', 'member',
    'member', pg_temp.tid(11), 'after', pg_catalog.jsonb_build_object(
      'requestId', pg_temp.rid(), 'jobRunId', pg_temp.job(),
      'outboxEventId', pg_temp.obx(pg_temp.job()), 'kind', 'bulk',
      'expectedCompanyCount', 3, 'creditCeiling', 10))::text,
  'its audit row names the Member, the request and its job, event, count and ceiling');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'status', record_row.status, 'resourceType', record_row.resource_type,
    'resource', record_row.resource_id, 'response', record_row.response_json)::text
  from app.idempotency_records as record_row
  where record_row.scope = 'market_headcount.backfill.request'
    and record_row.idempotency_key = %L$q$, pg_temp.tid(705)::text)),
  pg_catalog.jsonb_build_object('status', 'completed',
    'resourceType', 'market_headcount_backfill_request', 'resource', pg_temp.rid(),
    'response', pg_catalog.jsonb_build_object('outcome', 'created', 'requestId', pg_temp.rid(),
      'jobId', pg_temp.job(), 'outboxEventId', pg_temp.obx(pg_temp.job())))::text,
  'and its idempotency record is completed with the ids');
select is(pg_temp.op(3, 10, 5) - 'uncertain_company_ids' - 'projected_credits'
    - 'projected_micro_usd' - 'companies_per_day' - 'projected_days' - 'uncertain_count',
  pg_catalog.jsonb_build_object('outcome', 'replayed', 'replayed', true, 'company_count', 3,
    'request_id', pg_temp.rid(), 'job_id', pg_temp.job(),
    'outbox_event_id', pg_temp.obx(pg_temp.job())),
  'the same key repeated answers replayed with the same request, job and event');
select is(pg_temp.rows(), '1:0:0:1:1:1:5:0:0:8', 'and no second job, event, audit row or record');
select is(pg_temp.op(2, 10, 5) ->> 'outcome', 'idempotency_conflict',
  'the same key with another count is an idempotency conflict');
select is(pg_temp.op(3, 11, 5) ->> 'outcome', 'idempotency_conflict', 'and so is another ceiling');
select is(pg_temp.op(3, 10, 6) ->> 'outcome', 'active_request_exists',
  'another key while a request is active answers active_request_exists');
select is(pg_temp.op(3, 10, 6) ->> 'outcome', 'active_request_exists',
  'and records it on the key, so a repeat answers the same');
select is(pg_temp.rows(), '1:0:0:1:1:1:6:0:0:8',
  'a refused key writes only its record: still one request, job, event and audit row');
select is(pg_temp.op(2, 10, 7) ->> 'outcome', 'count_mismatch',
  'a wrong count is refused before the active request is looked for');

-- ---------------------------------------------------------------------------
-- The claim: a lease on the job of the request, and the companies to handle next
-- ---------------------------------------------------------------------------

create temporary table bf_old (job_id uuid primary key, claim_token uuid not null) on commit drop;
grant all on bf_old to public;
create function pg_temp.old(p_job uuid) returns uuid language sql as $function$
  select claim_token from bf_old where job_id = p_job
$function$;
grant execute on function pg_temp.old(uuid) to public;
-- The job run of the request as one string: status, whether a claim is held, attempts.
create function pg_temp.jb(p_job uuid default null) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':'
      || (job_row.claim_token is not null)::text || ':'
      || (job_row.lease_expires_at is not null)::text || ':'
      || job_row.execution_attempt_count::text || ':' || coalesce(job_row.error_code, '-')
    from app.job_runs as job_row where job_row.id = %L$q$, coalesce(p_job, pg_temp.job())))
$function$;
grant execute on function pg_temp.jb(uuid) to public;

select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_market_headcount_backfill(%L, %L, null)$q$,
    null::uuid, pg_temp.obx(pg_temp.job()))) ->> 'outcome', 'not_found',
  'a claim without a job answers not_found');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_market_headcount_backfill(%L, %L, null)$q$,
    pg_temp.job(), pg_temp.tid(999))) ->> 'outcome', 'not_found',
  'and so does a claim with the wrong event');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_market_headcount_backfill(%L, %L, null)$q$,
    pg_temp.tid(999), pg_temp.obx(pg_temp.job()))) ->> 'outcome', 'not_found',
  'and a claim of a job that is not one');
select is(pg_temp.jb(), 'pending:false:false:0:-', 'nothing was claimed yet');

create temporary table bf_claim (answer jsonb) on commit drop;
grant all on bf_claim to public;
insert into bf_claim select pg_temp.claim(pg_temp.job());
select is((select answer ->> 'outcome' from bf_claim), 'claimed', 'the first claim of the request is claimed');
select is((select answer ->> 'request_status' from bf_claim), 'running', 'and starts the queued request');
select is((select answer -> 'batch_company_ids' from bf_claim),
  pg_catalog.jsonb_build_array(pg_temp.mid('a1'), pg_temp.mid('a2'), pg_temp.mid('a3')),
  'with the three pending companies of its scope in Exa id order');
select is(pg_temp.jb(), 'processing:true:true:1:-', 'the job run is processing under a claim, on its first attempt');
select is(pg_temp.q(pg_catalog.format($q$select (job_row.lease_expires_at
      = pg_catalog.transaction_timestamp() + interval '660 seconds')::text
    from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())), 'true',
  'whose lease is 660 seconds');
select is(pg_temp.rq(), 'running:-:0:0:0:0:0:0:0:false', 'the request is running with nothing committed');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'busy', 'a claim under a live lease is busy');
select is(pg_temp.jb(), 'processing:true:true:1:-', 'and changes nothing');
select is(pg_temp.rel(pg_temp.job()), 'released', 'the claimant can hand the job back');
select is(pg_temp.jb(), 'pending:false:false:1:-', 'and the job is pending again with no claim');
insert into bf_old select job_id, claim_token from bf_tokens;
select is((pg_temp.claim(pg_temp.job(), pg_temp.mid('a1')) -> 'batch_company_ids'),
  pg_catalog.jsonb_build_array(pg_temp.mid('a2'), pg_temp.mid('a3')),
  'the next claim names the companies after the one the caller last handled');
select is(pg_temp.jb(), 'processing:true:true:2:-', 'on the second attempt');
select is(pg_temp.tok(pg_temp.job()) = pg_temp.old(pg_temp.job()), false, 'under a new token');

-- Criterion 11: a stale claim token answers stale on every worker door.
select is((select pg_catalog.string_agg(cases.door || '=' || cases.answer, ',' order by cases.door)
  from (values
    ('1_admit_identify', pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify',
      pg_temp.old(pg_temp.job())) ->> 'outcome'),
    ('2_admit_enrich', pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'company_enrich',
      pg_temp.old(pg_temp.job())) ->> 'outcome'),
    ('3_identity', pg_temp.ident(pg_temp.job(), pg_temp.mid('a1'), 'unresolved', null, null,
      null, 'no_confident_match', pg_temp.old(pg_temp.job()))),
    ('4_settle', pg_temp.wj(pg_catalog.format(
      $q$select * from private.settle_market_headcount_fetch(%L, %L, %L, 'not_sent', null, null, null, null)$q$,
      pg_temp.job(), pg_temp.old(pg_temp.job()), pg_temp.tid(998))) ->> 'outcome'),
    ('5_release', pg_temp.rel(pg_temp.job(), pg_temp.old(pg_temp.job()))),
    ('6_complete', pg_temp.comp(pg_temp.job(), null, pg_temp.old(pg_temp.job())))
  ) as cases(door, answer)),
  '1_admit_identify=stale,2_admit_enrich=stale,3_identity=stale,4_settle=stale,5_release=stale,6_complete=stale',
  'a token that was replaced is stale on every worker door');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.admit_market_backfill_fetch(%L, %L, %L, 'identify')$q$,
    pg_temp.job(), pg_temp.tid(997), pg_temp.mid('a1'))) ->> 'outcome', 'stale',
  'and so is a token that was never issued');
select is(pg_temp.jb(), 'processing:true:true:2:-', 'a stale call wrote nothing');
select is(pg_temp.rq(), 'running:-:0:0:0:0:0:0:0:false', 'not even on the request');

-- ---------------------------------------------------------------------------
-- Criterion 6: the free identify, and nothing is paid for a company that is not found
-- ---------------------------------------------------------------------------

select pg_temp.mc('b1');
select pg_temp.mc('b2');
select pg_temp.mc('b3');
select pg_temp.mc('b4');

select is(pg_temp.adm(pg_temp.job(), pg_temp.tid(996), 'identify') ->> 'outcome', 'not_found',
  'an unknown company answers not_found');
select is((select pg_catalog.string_agg(cases.label || '=' || (pg_temp.adm(pg_temp.job(),
      pg_temp.mid(cases.exa), 'identify') ->> 'outcome'), ',' order by cases.label)
  from (values
    ('a_dormant', 'd1'), ('b_no_match', 'n1'), ('c_uncertain', 'u1'),
    ('d_completed', 'c1')) as cases(label, exa)),
  'a_dormant=not_eligible,b_no_match=not_eligible,c_uncertain=not_eligible,d_completed=not_eligible',
  'a dormant company and one that is not pending is not eligible');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'company_enrich') ->> 'outcome',
  'not_eligible', 'a company that was not identified cannot be paid for');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'weird') ->> 'outcome', 'invalid_request',
  'an endpoint that is not one answers invalid_request');
select is(pg_temp.adm(pg_temp.job(), null, 'identify') ->> 'outcome', 'invalid_request',
  'and so does a call without a company');
select is(pg_temp.rows(), '1:0:0:1:1:1:7:0:0:12', 'those refusals wrote nothing: no fetch, run or reservation');

select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify') - 'next_eligible_at',
  '{"outcome": "admitted", "fetch_id": null, "company_name": "Name of a1",
    "company_domain": null, "crust_company_id": null}'::jsonb,
  'the identify admission answers the name to send');
select is(pg_temp.q($q$select (gate_row.next_allowed_at - gate_row.last_admitted_at)::text
    || ':' || gate_row.last_endpoint from app.crust_token_rate_gate as gate_row$q$),
  '00:00:02:identify', 'and takes a slot of the account''s Crustdata pacing, 30 a minute');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify') ->> 'outcome', 'waiting',
  'the next call waits for the pacing');
select is((pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify') ->> 'next_eligible_at') is null,
  false, 'and says when');
select is(pg_temp.rows(), '1:0:0:1:1:1:7:0:0:12', 'the identify admission wrote no fetch, run or reservation');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('a1'), 'resolved', '1001',
    array['Software', 'Payments'], 0.95), 'resolved', 'a confident match is resolved');
select is(pg_temp.co('a1'), 'pending:-:1001:0.950:false',
  'the company keeps its Crustdata id and confidence and stays pending');
select is(pg_temp.q($q$select industries::text from app.market_companies where exa_company_id = 'a1'$q$),
  '{Software,Payments}', 'with its industries');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('a1'), 'resolved', '1002', array['Other'], 0.9),
  'unchanged', 'a company already identified is left as it is');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify') ->> 'outcome',
  'already_identified', 'and asking to identify it again answers already_identified');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('a2'), 'unresolved', null, null, null,
    'no_confident_match'), 'unresolved', 'a company with no confident candidate is unresolved');
select is(pg_temp.co('a2'), 'not_found:no_confident_match:-:-:true',
  'and ends not_found with the reason and no Crustdata id');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('b1'), 'unresolved', null, null, null,
    'ambiguous_match'), 'unresolved', 'two candidates the domain cannot separate are unresolved');
select is(pg_temp.co('b1'), 'not_found:ambiguous_match:-:-:true', 'with their own reason');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('b2'), 'unresolved', null, null, null,
    'name_refused'), 'unresolved', 'a name the identify refuses is unresolved');
select is(pg_temp.co('b2'), 'not_found:name_refused:-:-:true', 'with its own reason');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('a3'), 'resolved', '1001', array['Software'],
    0.9), 'duplicate', 'an id another market company holds is a duplicate');
select is(pg_temp.co('a3'), 'not_found:crust_company_duplicate:-:-:true',
  'and ends not_found with crust_company_duplicate and no id');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('b3'), 'failed'), 'left_pending',
  'a failed identify leaves the company pending');
select is(pg_temp.co('b3'), 'pending:-:-:-:false', 'untouched');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('d1'), 'unresolved', null, null, null,
    'no_confident_match'), 'unchanged', 'a dormant company is left as it is');
select is(pg_temp.ident(pg_temp.job(), pg_temp.tid(995), 'unresolved', null, null, null,
    'no_confident_match'), 'not_found', 'and an unknown company is not found');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.ident(pg_temp.job(),
      pg_temp.mid('b4'), cases.outcome, cases.crust, cases.industries, cases.confidence,
      cases.reason), ',' order by cases.label)
  from (values
    ('a_unknown_outcome', 'gone', null, null::text[], null::numeric, null),
    ('b_resolved_without_id', 'resolved', null, array['Software'], 0.9, null),
    ('c_id_leading_zero', 'resolved', '0123', array['Software'], 0.9, null),
    ('d_id_letters', 'resolved', '12ab', array['Software'], 0.9, null),
    ('e_no_industries', 'resolved', '2001', null, 0.9, null),
    ('f_eleven_industries', 'resolved', '2001', array['1','2','3','4','5','6','7','8','9','10','11'], 0.9, null),
    ('g_blank_industry', 'resolved', '2001', array['Software', ' '], 0.9, null),
    ('h_untrimmed_industry', 'resolved', '2001', array[' Software'], 0.9, null),
    ('i_long_industry', 'resolved', '2001', array[pg_catalog.repeat('x', 101)], 0.9, null),
    ('j_no_confidence', 'resolved', '2001', array['Software'], null, null),
    ('k_confidence_over', 'resolved', '2001', array['Software'], 1.5, null),
    ('l_resolved_with_reason', 'resolved', '2001', array['Software'], 0.9, 'no_confident_match'),
    ('m_unresolved_without_reason', 'unresolved', null, null, null, null),
    ('n_unresolved_duplicate_reason', 'unresolved', null, null, null, 'crust_company_duplicate'),
    ('o_unresolved_with_id', 'unresolved', '2001', null, null, 'no_confident_match'),
    ('p_failed_with_reason', 'failed', null, null, null, 'no_confident_match'),
    ('q_failed_with_id', 'failed', '2001', null, null, null)
    ) as cases(label, outcome, crust, industries, confidence, reason)),
  'a_unknown_outcome=invalid_request,b_resolved_without_id=invalid_request,c_id_leading_zero=invalid_request,'
  || 'd_id_letters=invalid_request,e_no_industries=invalid_request,f_eleven_industries=invalid_request,'
  || 'g_blank_industry=invalid_request,h_untrimmed_industry=invalid_request,i_long_industry=invalid_request,'
  || 'j_no_confidence=invalid_request,k_confidence_over=invalid_request,l_resolved_with_reason=invalid_request,'
  || 'm_unresolved_without_reason=invalid_request,n_unresolved_duplicate_reason=invalid_request,'
  || 'o_unresolved_with_id=invalid_request,p_failed_with_reason=invalid_request,q_failed_with_id=invalid_request',
  'an identification that is not well formed answers invalid_request');
select is(pg_temp.co('b4'), 'pending:-:-:-:false', 'and leaves the company untouched');
select is(pg_temp.rq(), 'running:-:0:0:0:4:0:0:0:false',
  'the request counts the four companies it ended as not found');
select is(pg_temp.rows(), '1:0:0:1:1:1:7:0:0:12',
  'no fetch, reservation or run row exists for a company that was not found');

-- ---------------------------------------------------------------------------
-- The paid fetch: admitted with its reservation, and settled with its cost
-- ---------------------------------------------------------------------------

-- A pending tracked company the free identify already resolved.
create function pg_temp.ready(p_exa text, p_crust text) returns void language plpgsql
as $function$
begin
  perform pg_temp.mc(p_exa);
  if pg_temp.ident(pg_temp.job(), pg_temp.mid(p_exa), 'resolved', p_crust, array['Software'],
      0.9) <> 'resolved' then
    raise exception 'The fixture company was not identified.';
  end if;
end
$function$;
grant execute on function pg_temp.ready(text, text) to public;
-- The reservations the run row of today holds and has spent, summed from the reservations.
create function pg_temp.ledger() returns text language sql as $function$
  select pg_temp.q($q$select (run_row.reserved_micro_usd = coalesce((select pg_catalog.sum(reservation_row.reserved_micro_usd)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id and reservation_row.status = 'reserved'), 0))::text
      || ':' || (run_row.cost_micro_usd = coalesce((select pg_catalog.sum(reservation_row.cost_micro_usd)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id and reservation_row.status = 'settled'), 0))::text
      || ':' || (run_row.admitted_count = (select pg_catalog.count(*)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id))::text
      || ':' || (run_row.settled_count = (select pg_catalog.count(*)
        from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.run_id = run_row.id and reservation_row.status = 'settled'))::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$)
$function$;
-- What a request committed and reported, against what its fetches say it should be.
create function pg_temp.credits_ok() returns text language sql as $function$
  select pg_temp.q($q$select (request_row.committed_credits_milli = coalesce((
        select pg_catalog.sum(case when fetch_row.status in ('refused', 'not_sent') then 0
          when fetch_row.credits_reported then fetch_row.credits_used_milli
          else fetch_row.reserved_credits_milli end)
        from app.market_headcount_backfill_fetches as fetch_row
        where fetch_row.request_id = request_row.id), 0))::text
      || ':' || (request_row.reported_credits_milli = coalesce((
        select pg_catalog.sum(fetch_row.credits_used_milli)
        from app.market_headcount_backfill_fetches as fetch_row
        where fetch_row.request_id = request_row.id and fetch_row.credits_reported), 0))::text
    from app.market_headcount_backfill_requests as request_row
    where request_row.id = (select request_id from app.market_headcount_backfill_fetches
      order by dispatched_at desc, id desc limit 1)$q$)
$function$;
grant execute on function pg_temp.ledger(), pg_temp.credits_ok() to public;

-- Criterion 4, 7: one paid fetch of a company, its reservation, and the credits it reports.
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'company_enrich') - 'fetch_id',
  '{"outcome": "admitted", "company_name": null, "company_domain": null,
    "crust_company_id": "1001", "next_eligible_at": null}'::jsonb,
  'the paid admission answers the Crustdata id to send');
select is(pg_temp.ft(pg_temp.mid('a1')), 'dispatching:-:-:-:-:-', 'the fetch is written as dispatching');
select is(pg_temp.rs(pg_temp.mid('a1')), 'reserved:600000:-:-',
  'with a reservation of 2 credits at $0.30 held against the day''s cap');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'key', reservation_row.reserve_key, 'purpose', reservation_row.purpose,
    'company', reservation_row.market_company_id, 'credits', fetch_row.reserved_credits_milli,
    'crust', fetch_row.crust_company_id, 'request', fetch_row.request_id,
    'job', fetch_row.job_run_id)::text
  from app.market_refresh_spend_reservations as reservation_row
  join app.market_headcount_backfill_fetches as fetch_row
    on fetch_row.reservation_id = reservation_row.id
  where fetch_row.id = %L$q$, pg_temp.fid(pg_temp.mid('a1')))),
  pg_catalog.jsonb_build_object('key', 'crustdata_backfill:' || pg_temp.fid(pg_temp.mid('a1'))::text,
    'purpose', 'crustdata_backfill', 'company', pg_temp.mid('a1'), 'credits', 2000,
    'crust', '1001', 'request', pg_temp.rid(), 'job', pg_temp.job())::text,
  'the key is the fetch''s own, the purpose the backfill''s, and the fetch names its request, job and Crustdata id');
select is(pg_temp.run(), '600000:0:1:0', 'the day''s run row holds the 600,000');
select is(pg_temp.rq(), 'running:-:2000:0:0:4:0:0:0:false', 'and the request has committed 2 credits');
select is(pg_temp.q($q$select (gate_row.next_allowed_at - gate_row.last_admitted_at)::text
    || ':' || gate_row.last_endpoint from app.crust_token_rate_gate as gate_row$q$),
  '00:00:04:company_enrich', 'the paid call takes a slot of the pacing, 15 a minute');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'company_enrich') ->> 'outcome',
  'already_dispatched', 'a company with a fetch that was sent is already dispatched');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('a1'), 'identify') ->> 'outcome',
  'already_dispatched', 'for the identify too');
select is(pg_temp.run(), '600000:0:1:0', 'and no second reservation is made');
select is(pg_temp.rows(), '1:1:0:1:1:1:7:1:1:12', 'one fetch, one run row and one reservation exist');

select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('a1'), 'completed', null, 2000,
    '[{"observedOn": "2026-11-09", "headcount": 125}, {"observedOn": "2026-11-02", "headcount": 120},
      {"observedOn": "2026-11-02", "headcount": 999}]'::jsonb),
  '{"outcome": "completed", "point_count": 2}'::jsonb,
  'a completed fetch stores its points, one for a day');
select is(pg_temp.ft(pg_temp.mid('a1')), 'completed:-:2000:true:600000:2',
  'the fetch records the 2000 milli-credits the provider reported and a cost of 600,000');
select is(pg_temp.rs(pg_temp.mid('a1')), 'settled:600000:600000:true',
  'the reservation is settled at 2000 x 300,000 / 1000 = 600,000, reported');
select is(pg_temp.run(), '0:600000:1:1', 'the run row holds nothing and has spent 600,000');
select is(pg_temp.rq(), 'running:-:2000:2000:1:4:0:0:0:false',
  'the request''s committed credits rise to the reported 2 credits');
select is(pg_temp.co('a1'), 'completed:-:1001:0.950:true', 'the company is completed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(point.observed_on::text || '='
      || point.headcount::text || ':' || point.provider || ':' || (point.fetch_id = %L)::text
      || ':' || (point.market_company_id = %L)::text, ',' order by point.observed_on)
    from app.market_company_headcount_points as point$q$, pg_temp.fid(pg_temp.mid('a1')),
    pg_temp.mid('a1'))),
  '2026-11-02=120:crust:true:true,2026-11-09=125:crust:true:true',
  'its points carry the provider and the fetch, and the first answer for a day wins');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.first_observed_on::text || ':'
      || fetch_row.last_observed_on::text from app.market_headcount_backfill_fetches as fetch_row
    where fetch_row.id = %L$q$, pg_temp.fid(pg_temp.mid('a1')))), '2026-11-02:2026-11-09',
  'and the fetch records the first and last day');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('a1'), 'completed', null, 2000,
    '[]'::jsonb) ->> 'outcome', 'unchanged', 'settling a fetch twice changes nothing');
select is(pg_temp.rq(), 'running:-:2000:2000:1:4:0:0:0:false', 'not even the request');

-- No credits header: the reserve is charged and the credits are not reported.
select pg_temp.ready('e1', '3001');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e1'), 'company_enrich') ->> 'outcome', 'admitted',
  'another identified company is admitted');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e1'), 'completed', null, null, '[]'::jsonb),
  '{"outcome": "completed", "point_count": 0}'::jsonb,
  'a fetch whose answer had no points and no credits header completes');
select is(pg_temp.ft(pg_temp.mid('e1')), 'completed:-:-:false:600000:0',
  'its credits are null and not reported, and its cost is the reserve');
select is(pg_temp.rs(pg_temp.mid('e1')), 'settled:600000:600000:false', 'the reservation is charged the reserve');
select is(pg_temp.rq(), 'running:-:4000:2000:2:4:0:0:0:false',
  'the request commits the reserve and reports nothing');
select is(pg_temp.co('e1'), 'completed:-:3001:0.900:true', 'and the company is completed with no points');

-- Refused before any charge: the reservation is released and the company stays pending.
select pg_temp.ready('e2', '3002');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e2'), 'company_enrich') ->> 'outcome', 'admitted',
  'a third company is admitted');
select is(pg_temp.rq(), 'running:-:6000:2000:2:4:0:0:0:false', 'and committed');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e2'), 'refused', 'provider_rate_limited', null,
    null, 60000) ->> 'outcome', 'refused', 'a 429 settles the fetch refused');
select is(pg_temp.ft(pg_temp.mid('e2')), 'refused:provider_rate_limited:-:-:0:-', 'with its code and no cost');
select is(pg_temp.rs(pg_temp.mid('e2')), 'not_sent:600000:0:false', 'the reservation is released');
select is(pg_temp.co('e2'), 'pending:-:3002:0.900:false', 'the company stays pending');
select is(pg_temp.rq(), 'running:-:4000:2000:2:4:0:1:0:false', 'the request gives the credits back and counts the refusal');
select is(pg_temp.q($q$select ((gate_row.cooldown_until > pg_catalog.clock_timestamp())
      and (gate_row.cooldown_until <= pg_catalog.clock_timestamp() + interval '60 seconds'))::text
    from app.crust_token_rate_gate as gate_row$q$), 'true',
  'and the retry-after is recorded as a cooldown on the account''s gate');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e2'), 'company_enrich') ->> 'outcome', 'waiting',
  'the next admission waits for the cooldown');
select is(pg_temp.ledger(), 'true:true:true:true', 'the day''s run row still equals its reservations');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e2'), 'company_enrich') ->> 'outcome', 'admitted',
  'a refused company can be fetched again');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_headcount_backfill_fetches
    where market_company_id = (select id from app.market_companies where exa_company_id = 'e2')$q$),
  '2', 'beside its refused fetch');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e2'), 'failed', 'provider_unavailable', 50) ->> 'outcome',
  'failed', 'an error that reported a charge settles the fetch failed');
select is(pg_temp.ft(pg_temp.mid('e2')), 'failed:provider_unavailable:50:true:15000:-',
  'at the reported 0.05 credits, $0.015');
select is(pg_temp.rs(pg_temp.mid('e2')), 'settled:600000:15000:true', 'the reservation is settled at that cost');
select is(pg_temp.co('e2'), 'failed:provider_unavailable:3002:0.900:true', 'and the company ends failed');
select is(pg_temp.rq(), 'running:-:4050:2050:2:4:0:1:1:false',
  'the request commits the reported credits, counts the refusal once and the failure');
select is(pg_temp.q($q$select failed_count::text from app.market_headcount_backfill_requests
    where id = (select request_id from app.market_headcount_backfill_fetches
      order by dispatched_at desc, id desc limit 1)$q$), '1', 'and the failure');

-- An answer nobody could read: the company is uncertain and is never paid for again.
select pg_temp.ready('e3', '3003');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e3'), 'company_enrich') ->> 'outcome', 'admitted',
  'a company is admitted');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e3'), 'ambiguous', 'provider_timeout') ->> 'outcome',
  'ambiguous', 'a timeout settles the fetch ambiguous');
select is(pg_temp.ft(pg_temp.mid('e3')), 'ambiguous:provider_timeout:-:false:600000:-',
  'charged the reserve with the credits not reported');
select is(pg_temp.rs(pg_temp.mid('e3')), 'settled:600000:600000:false', 'its reservation is settled at the reserve');
select is(pg_temp.co('e3'), 'uncertain:fetch_ambiguous:3003:0.900:true', 'the company is uncertain');
select is(pg_temp.rq(), 'running:-:6050:2050:2:4:1:1:1:false', 'and the request counts it');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e3'), 'company_enrich') ->> 'outcome',
  'already_dispatched', 'an uncertain company is never admitted again');

-- A fetch that never reached the provider releases its reservation and can be sent later.
select pg_temp.ready('e4', '3004');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e4'), 'company_enrich') ->> 'outcome', 'admitted',
  'a company is admitted');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e4'), 'not_sent') ->> 'outcome', 'not_sent',
  'a call that was never made settles the fetch not_sent');
select is(pg_temp.ft(pg_temp.mid('e4')), 'not_sent:-:-:-:0:-', 'with no cost');
select is(pg_temp.rs(pg_temp.mid('e4')), 'not_sent:600000:0:false', 'and a released reservation');
select is(pg_temp.co('e4'), 'pending:-:3004:0.900:false', 'the company stays pending');
select is(pg_temp.rq(), 'running:-:6050:2050:2:4:1:1:1:false', 'and the request has its credits back');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e4'), 'company_enrich') ->> 'outcome', 'admitted',
  'a company that was never sent is admitted again');
select is(pg_temp.rq(), 'running:-:8050:2050:2:4:1:1:1:false', 'and committed again');
select is(pg_temp.ledger(), 'true:true:true:true', 'the run row still equals its reservations');
select is(pg_temp.credits_ok(), 'true:true',
  'and the request''s credits equal what its fetches say');

-- A settle that is not well formed is refused before anything is written.
select is((select pg_catalog.string_agg(cases.label || '=' || (pg_temp.stl(pg_temp.job(),
      pg_temp.mid('e4'), cases.outcome, cases.err, cases.credits, cases.points,
      cases.retry) ->> 'outcome'), ',' order by cases.label)
  from (values
    ('a_unknown_outcome', 'gone', null, null::bigint, null::jsonb, null::bigint),
    ('b_completed_without_points', 'completed', null, 2000, null, null),
    ('c_points_not_array', 'completed', null, 2000, '{}'::jsonb, null),
    ('d_points_over', 'completed', null, 2000, (select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('observedOn', '2026-11-01', 'headcount', 1))
      from pg_catalog.generate_series(1, 5001)), null),
    ('e_point_extra_key', 'completed', null, 2000, '[{"observedOn": "2026-11-02", "headcount": 1, "note": "x"}]'::jsonb, null),
    ('f_point_missing_headcount', 'completed', null, 2000, '[{"observedOn": "2026-11-02"}]'::jsonb, null),
    ('g_point_not_object', 'completed', null, 2000, '[5]'::jsonb, null),
    ('h_bad_date', 'completed', null, 2000, '[{"observedOn": "not a date", "headcount": 1}]'::jsonb, null),
    ('i_impossible_date', 'completed', null, 2000, '[{"observedOn": "2026-02-31", "headcount": 1}]'::jsonb, null),
    ('j_before_1990', 'completed', null, 2000, '[{"observedOn": "1989-12-31", "headcount": 1}]'::jsonb, null),
    ('k_far_future', 'completed', null, 2000, '[{"observedOn": "2999-01-01", "headcount": 1}]'::jsonb, null),
    ('l_headcount_negative', 'completed', null, 2000, '[{"observedOn": "2026-11-02", "headcount": -1}]'::jsonb, null),
    ('m_headcount_over', 'completed', null, 2000, '[{"observedOn": "2026-11-02", "headcount": 10000001}]'::jsonb, null),
    ('n_headcount_fraction', 'completed', null, 2000, '[{"observedOn": "2026-11-02", "headcount": 1.5}]'::jsonb, null),
    ('o_headcount_string', 'completed', null, 2000, '[{"observedOn": "2026-11-02", "headcount": "12"}]'::jsonb, null),
    ('p_date_number', 'completed', null, 2000, '[{"observedOn": 20261102, "headcount": 1}]'::jsonb, null),
    ('q_completed_with_error', 'completed', 'provider_timeout', 2000, '[]'::jsonb, null),
    ('r_credits_negative', 'completed', null, -1, '[]'::jsonb, null),
    ('s_credits_over', 'completed', null, 1000001, '[]'::jsonb, null),
    ('t_failed_without_error', 'failed', null, 50, null, null),
    ('u_error_unknown', 'failed', 'weird', 50, null, null),
    ('v_interrupted_code', 'ambiguous', 'fetch_interrupted', null, null, null),
    ('w_refused_with_credits', 'refused', 'provider_rate_limited', 50, null, null),
    ('x_refused_with_points', 'refused', 'provider_rate_limited', null, '[]'::jsonb, null),
    ('y_not_sent_with_credits', 'not_sent', null, 50, null, null),
    ('z_not_sent_with_error', 'not_sent', 'weird', null, null, null),
    ('za_failed_with_points', 'failed', 'provider_unavailable', 50, '[]'::jsonb, null),
    ('zb_retry_on_failed', 'failed', 'provider_unavailable', 50, null, 1000),
    ('zc_retry_negative', 'refused', 'provider_rate_limited', null, null, -1),
    ('zd_retry_over', 'refused', 'provider_rate_limited', null, null, 86400251)
    ) as cases(label, outcome, err, credits, points, retry)),
  'a_unknown_outcome=invalid_request,b_completed_without_points=invalid_request,'
  || 'c_points_not_array=invalid_request,d_points_over=invalid_request,'
  || 'e_point_extra_key=invalid_request,f_point_missing_headcount=invalid_request,'
  || 'g_point_not_object=invalid_request,h_bad_date=invalid_request,i_impossible_date=invalid_request,'
  || 'j_before_1990=invalid_request,k_far_future=invalid_request,l_headcount_negative=invalid_request,'
  || 'm_headcount_over=invalid_request,n_headcount_fraction=invalid_request,'
  || 'o_headcount_string=invalid_request,p_date_number=invalid_request,'
  || 'q_completed_with_error=invalid_request,r_credits_negative=invalid_request,'
  || 's_credits_over=invalid_request,t_failed_without_error=invalid_request,'
  || 'u_error_unknown=invalid_request,v_interrupted_code=invalid_request,'
  || 'w_refused_with_credits=invalid_request,x_refused_with_points=invalid_request,'
  || 'y_not_sent_with_credits=invalid_request,z_not_sent_with_error=invalid_request,'
  || 'za_failed_with_points=invalid_request,zb_retry_on_failed=invalid_request,'
  || 'zc_retry_negative=invalid_request,zd_retry_over=invalid_request',
  'a settle that is not well formed answers invalid_request');
select is(pg_temp.ft(pg_temp.mid('e4')), 'dispatching:-:-:-:-:-', 'and leaves the fetch dispatching');
select is(pg_temp.wj(pg_catalog.format(
    $q$select * from private.settle_market_headcount_fetch(%L, %L, %L, 'not_sent', null, null, null, null)$q$,
    pg_temp.job(), pg_temp.tok(pg_temp.job()), pg_temp.tid(994))) ->> 'outcome', 'not_found',
  'a fetch that is not the request''s is not found');

-- ---------------------------------------------------------------------------
-- Criterion 8: the ceiling, the day's cap and the backfill's daily limit all bind
-- ---------------------------------------------------------------------------

-- A reservation of a purpose the day already holds, settled, as another market job leaves it.
create function pg_temp.seed(p_purpose text, p_key text, p_cost bigint) returns void
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$with run_row as (
      select id from app.market_refresh_runs where run_date = pg_catalog.date(
        pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))),
    inserted as (
      insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
        reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
      select run_row.id, %L, %L, %L, 'settled', %L, true, now() from run_row
      returning run_id)
    update app.market_refresh_runs as run_update set
      cost_micro_usd = run_update.cost_micro_usd + %L,
      admitted_count = run_update.admitted_count + 1,
      settled_count = run_update.settled_count + 1
    from inserted where run_update.id = inserted.run_id$q$,
    p_purpose, p_key, greatest(p_cost, 1), p_cost, p_cost))
$function$;
create function pg_temp.unseed(p_key text) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$with removed as (
      delete from app.market_refresh_spend_reservations where reserve_key = %L
      returning run_id, cost_micro_usd)
    update app.market_refresh_runs as run_update set
      cost_micro_usd = run_update.cost_micro_usd - removed.cost_micro_usd,
      admitted_count = run_update.admitted_count - 1,
      settled_count = run_update.settled_count - 1
    from removed where run_update.id = removed.run_id$q$, p_key))
$function$;
-- What this day's backfill reservations hold or have spent.
create function pg_temp.used() returns bigint language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.cost_micro_usd else 0 end), 0)::text
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.purpose = 'crustdata_backfill'$q$)::bigint
$function$;
grant execute on function pg_temp.seed(text, text, bigint), pg_temp.unseed(text),
  pg_temp.used() to public;

select is(pg_temp.used(), 2415000::bigint,
  'the backfill holds 600,000 for the fetch in flight and has spent 1,815,000 today');
select pg_temp.ready('e5', '3005');
select pg_temp.ungate();
select is(pg_temp.rows(), '1:7:2:1:1:1:7:1:7:17', 'before the refusals: seven fetches, two points and seven reservations');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e5'), 'company_enrich') ->> 'outcome',
  'ceiling_reached', 'committing a fifth company would pass the 10 credit ceiling');
select is(pg_temp.rows(), '1:7:2:1:1:1:7:1:7:17', 'and writes no fetch, reservation or credit');
select is(pg_temp.rq(), 'running:-:8050:2050:2:4:1:1:1:false', 'the request is as it was');
select is(pg_temp.q($q$select (gate_row.next_allowed_at = '-infinity')::text
    from app.crust_token_rate_gate as gate_row$q$), 'true',
  'and spent no slot of the account''s pacing');
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 50000000$q$);
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e5'), 'company_enrich') ->> 'outcome',
  'ceiling_reached', 'the ceiling is met before the cap: a full day does not change the answer');
select pg_temp.x($q$update app.market_headcount_backfill_requests set credit_ceiling = 30$q$);
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e5'), 'company_enrich') ->> 'outcome',
  'cap_reached', 'a full day answers cap_reached once the ceiling has room');
select is(pg_temp.rows(), '1:7:2:1:1:1:7:1:7:17', 'and cap_reached writes no fetch or reservation');
select is(pg_temp.rq(), 'running:-:8050:2050:2:4:1:1:1:false', 'nor a credit');
select is(pg_temp.run(), '600000:50000000:7:4', 'and leaves the run row as it was');
select pg_temp.x($q$update app.market_refresh_runs set cost_micro_usd = 1815000$q$);
select is(pg_temp.ledger(), 'true:true:true:true', 'the run row again equals its reservations');

-- The backfill's daily limit, $40: reserved or spent by the backfill alone, and the limit
-- itself is admitted. Another purpose's spend counts against the cap only.
select pg_temp.seed('exa_company_lookup', 'seed-exa', 5000000);
select pg_temp.seed('crustdata_backfill', 'seed-backfill', 40000000 - 600000 - pg_temp.used());
select is(pg_temp.used(), 39400000::bigint, 'the backfill now holds and has spent 39,400,000');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e5'), 'company_enrich') ->> 'outcome', 'admitted',
  'a fetch that brings the backfill exactly to its $40 limit is admitted, beside $5 of another purpose');
select is(pg_temp.used(), 40000000::bigint, 'and the backfill is at its limit');
select is(pg_temp.run(), '1200000:43800000:10:6', 'the day holds 1,200,000 and has spent 43,800,000 of the $50 cap');
select pg_temp.ready('e6', '3006');
select pg_temp.ungate();
select is(pg_temp.rows(), '1:8:2:1:1:1:7:1:10:18', 'before the limit: eight fetches and ten reservations');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e6'), 'company_enrich') ->> 'outcome',
  'daily_limit_reached', 'one more passes the backfill''s limit while the cap has room');
select is(pg_temp.rows(), '1:8:2:1:1:1:7:1:10:18', 'and writes no fetch or reservation');
select is(pg_temp.rq(), 'running:-:10050:2050:2:4:1:1:1:false', 'nor a credit');
select is(pg_temp.run(), '1200000:43800000:10:6', 'and leaves the run row as it was');
select pg_temp.unseed('seed-backfill');
select pg_temp.unseed('seed-exa');
select is(pg_temp.ledger(), 'true:true:true:true', 'the seeded reservations are removed again');
select is(pg_temp.credits_ok(), 'true:true', 'and the credits still equal the fetches');

-- ---------------------------------------------------------------------------
-- Criterion 5: a fetch left behind is never sent again
-- ---------------------------------------------------------------------------

select is(pg_temp.ft(pg_temp.mid('e4')), 'dispatching:-:-:-:-:-', 'two fetches are dispatching');
select is(pg_temp.ft(pg_temp.mid('e5')), 'dispatching:-:-:-:-:-', 'when the claimant goes away');
select pg_temp.lapse(pg_temp.job());
insert into bf_old select job_id, claim_token from bf_tokens
  on conflict (job_id) do update set claim_token = excluded.claim_token;
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'a claim after the lease lapsed is claimed');
select is(pg_temp.ft(pg_temp.mid('e4')), 'interrupted:fetch_interrupted:-:false:600000:-',
  'and the fetch the last claimant left is interrupted, charged the reserve and not reported');
select is(pg_temp.ft(pg_temp.mid('e5')), 'interrupted:fetch_interrupted:-:false:600000:-',
  'so is the other');
select is(pg_temp.rs(pg_temp.mid('e4')), 'settled:600000:600000:false',
  'its reservation is settled at the reserve price with the cost not reported');
select is(pg_temp.rs(pg_temp.mid('e5')), 'settled:600000:600000:false', 'and the other''s');
select is(pg_temp.co('e4'), 'uncertain:fetch_interrupted:3004:0.900:true',
  'the company is uncertain with fetch_interrupted');
select is(pg_temp.co('e5'), 'uncertain:fetch_interrupted:3005:0.900:true', 'and so is the other');
select is(pg_temp.rq(), 'running:-:10050:2050:2:4:3:1:1:false',
  'the request counts both and commits no more than it held');
select is(pg_temp.ledger(), 'true:true:true:true', 'the run row equals its reservations');
select is(pg_temp.credits_ok(), 'true:true', 'and the credits equal the fetches');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e4'), 'company_enrich') ->> 'outcome',
  'already_dispatched', 'an interrupted company is never admitted again');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e5'), 'company_enrich') ->> 'outcome',
  'already_dispatched', 'neither is the other');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('e4'), 'completed', null, 2000, '[]'::jsonb, null,
    pg_temp.old(pg_temp.job())) ->> 'outcome', 'stale',
  'and the claimant that went away cannot settle it afterwards');
select is(pg_temp.ft(pg_temp.mid('e4')), 'interrupted:fetch_interrupted:-:false:600000:-',
  'which stays interrupted');

-- A request that ends while a fetch is in flight settles it the same way.
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('e6'), 'company_enrich') ->> 'outcome', 'admitted',
  'a company is admitted');
select is(pg_temp.comp(pg_temp.job(), 'cap_reached'), 'waiting_for_cap',
  'a run that met the day''s cap leaves the request waiting for the cap');
select is(pg_temp.ft(pg_temp.mid('e6')), 'interrupted:fetch_interrupted:-:false:600000:-',
  'the fetch that was in flight is interrupted');
select is(pg_temp.co('e6'), 'uncertain:fetch_interrupted:3006:0.900:true', 'its company is uncertain');
select is(pg_temp.rq(), 'waiting_for_cap:cap_reached:12050:2050:2:4:4:1:1:false',
  'the request waits with its stop reason, active, with no completion time');
select is(pg_temp.jb(), 'succeeded:false:false:3:-', 'its job run succeeded and holds no claim');
select is(pg_temp.q(pg_catalog.format($q$select job_row.output_summary_json::text
    from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())),
  pg_catalog.jsonb_build_object('status', 'waiting_for_cap', 'stopReason', 'cap_reached',
    'fetched', 2, 'unresolved', 4, 'uncertain', 4, 'refused', 1, 'failed', 1,
    'committedCreditsMilli', 12050, 'reportedCreditsMilli', 2050)::text,
  'with the counts of the run and no company');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
    where action = 'market_headcount.backfill_finished'$q$), '0',
  'and no audit row, because the request is not finished');
select is(pg_temp.op(2, 10, 50) ->> 'outcome', 'active_request_exists',
  'a request waiting for the cap is still the active one');
select is(pg_temp.queue(), '{"outcome": "nothing_to_queue", "continued_count": 0,
  "automatic_request_id": null, "automatic_company_count": null}'::jsonb,
  'the daily door queues nothing on the day the request began waiting');
select pg_temp.x($q$update app.market_headcount_backfill_requests
  set updated_at = updated_at - interval '2 days'$q$);
create temporary table bf_first (job_id uuid primary key, outbox_id uuid not null) on commit drop;
grant all on bf_first to public;
insert into bf_first select pg_temp.job(), pg_temp.obx(pg_temp.job());

-- Criterion 8: the next UTC day's cron queues a continuation job.
select is(pg_temp.queue(), pg_catalog.jsonb_build_object('outcome', 'queued', 'continued_count', 1,
  'automatic_request_id', null, 'automatic_company_count', null),
  'a request that has waited since an earlier day gets a continuation');
select is(pg_temp.job() = (select job_id from bf_first), false, 'which is a new job run');
select is(pg_temp.jb(), 'pending:false:false:0:-', 'that is pending and unclaimed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'subject', job_row.subject_id, 'key', job_row.idempotency_key, 'attempt', job_row.attempt_number,
    'lane', job_row.workload_lane, 'input', job_row.input_json)::text
  from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())),
  pg_catalog.jsonb_build_object('subject', pg_temp.rid(),
    'key', pg_temp.rid()::text || ':' || pg_catalog.to_char(pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())), 'YYYY-MM-DD'),
    'attempt', 1, 'lane', 'bulk',
    'input', pg_catalog.jsonb_build_object('kind', 'bulk', 'requestId', pg_temp.rid()))::text,
  'it belongs to the same request under a key of the request and the day');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'causation', outbox_row.causation_id, 'type', outbox_row.event_type,
    'payload', outbox_row.payload_json)::text
  from app.outbox_events as outbox_row where outbox_row.id = %L$q$, pg_temp.obx(pg_temp.job()))),
  pg_catalog.jsonb_build_object('causation', (select outbox_id from bf_first),
    'type', 'provena/market-headcount.backfill.requested.v1',
    'payload', pg_catalog.jsonb_build_object('schemaVersion', 1,
      'correlationId', pg_temp.tid(805), 'causationId', (select outbox_id from bf_first),
      'outboxEventId', pg_temp.obx(pg_temp.job()), 'companyId', null, 'roleId', null,
      'candidacyId', null, 'recordId', pg_temp.job()))::text,
  'and its event names the previous job''s event as its cause');
select is(pg_temp.queue() ->> 'outcome', 'nothing_to_queue', 'a second run of the cron adds no second continuation');
select is(pg_temp.rows(), '1:9:2:2:2:1:8:1:9:18', 'two jobs and two events for the one request');
select is(pg_temp.claim((select job_id from bf_first)) ->> 'outcome', 'stale',
  'the finished job cannot be claimed again');
select is(pg_temp.claim(pg_temp.job()) - 'claim_token' - 'lease_expires_at',
  pg_catalog.jsonb_build_object('outcome', 'claimed', 'request_status', 'running',
    'batch_company_ids', pg_catalog.jsonb_build_array(pg_temp.mid('b3'), pg_temp.mid('b4'))),
  'the continuation is claimed, starts the request again and names the companies still pending');
select is(pg_temp.rq(), 'running:-:12050:2050:2:4:4:1:1:false', 'the request is running with no stop reason');

-- Ending a request: completed, with an audit row, and a repeat answers replayed.
select is(pg_temp.comp(pg_temp.job(), 'weird'), 'invalid_request', 'a reason that is not one is refused');
select is(pg_temp.comp(pg_temp.job(), 'workflow_retries_exhausted'), 'invalid_request',
  'and so is the dead letter''s own reason');
select is(pg_temp.comp(pg_temp.job()), 'completed', 'a run that handled every company completes the request');
select is(pg_temp.rq(), 'completed:-:12050:2050:2:4:4:1:1:true', 'with a completion time');
select is(pg_temp.jb(), 'succeeded:false:false:1:-', 'and a succeeded job run');
select is(pg_temp.q(pg_catalog.format($q$select job_row.output_summary_json::text
    from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())),
  pg_catalog.jsonb_build_object('status', 'completed', 'stopReason', null, 'fetched', 2,
    'unresolved', 4, 'uncertain', 4, 'refused', 1, 'failed', 1,
    'committedCreditsMilli', 12050, 'reportedCreditsMilli', 2050)::text,
  'whose summary holds counts only');
select is(pg_temp.q($q$select pg_catalog.jsonb_build_object('actor', audit_row.actor_kind,
    'member', audit_row.member_id, 'resource', audit_row.resource_id,
    'after', audit_row.after_json)::text
  from app.audit_events as audit_row
  where audit_row.action = 'market_headcount.backfill_finished'$q$),
  pg_catalog.jsonb_build_object('actor', 'system', 'member', null, 'resource', pg_temp.rid(),
    'after', pg_catalog.jsonb_build_object('requestId', pg_temp.rid(), 'jobRunId', pg_temp.job(),
      'status', 'completed', 'stopReason', null, 'fetched', 2, 'unresolved', 4, 'uncertain', 4,
      'refused', 1, 'failed', 1, 'committedCreditsMilli', 12050,
      'reportedCreditsMilli', 2050))::text,
  'the audit row is the system''s, with the counts and no company');
select is(pg_temp.comp(pg_temp.job()), 'replayed', 'ending a finished request again answers replayed');
select is(pg_temp.comp(pg_temp.job(), null, pg_temp.old(pg_temp.job())), 'replayed',
  'whatever the token');
select is(pg_temp.rel(pg_temp.job()), 'stale', 'a finished job cannot be released');
select is(pg_temp.rq(), 'completed:-:12050:2050:2:4:4:1:1:true', 'and the request did not change');

-- ---------------------------------------------------------------------------
-- Criterion 11: what ends a request early
-- ---------------------------------------------------------------------------

select pg_temp.park();
select pg_temp.mc('f1');
select is(pg_temp.op(1, 10, 51) ->> 'outcome', 'created', 'a request for the one pending company is created');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'and claimed');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('f1'), 'resolved', '4001', array['Software'], 0.9),
  'resolved', 'the company is identified');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('f1'), 'company_enrich') ->> 'outcome', 'admitted',
  'and admitted');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('f1'), 'refused', 'provider_authentication_failed')
  ->> 'outcome', 'refused', 'a 401 settles the fetch refused with no retry-after');
select is(pg_temp.co('f1'), 'pending:-:4001:0.900:false', 'the company stays pending');
select is(pg_temp.rs(pg_temp.mid('f1')), 'not_sent:600000:0:false', 'and its reservation is released');
select is(pg_temp.q($q$select (gate_row.cooldown_until is null)::text
    from app.crust_token_rate_gate as gate_row$q$), 'true', 'no cooldown is recorded without a retry-after');
select is(pg_temp.comp(pg_temp.job(), 'provider_authentication_failed'), 'failed',
  'an account-level refusal ends the request failed');
select is(pg_temp.rq(), 'failed:provider_authentication_failed:0:0:0:0:0:1:0:true',
  'with its reason, nothing committed and the refusal counted');
select is(pg_temp.jb(), 'failed:false:false:1:provider_authentication_failed', 'and the job run failed with the reason');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'status') || ':'
    || (audit_row.after_json ->> 'stopReason') from app.audit_events as audit_row
  where audit_row.action = 'market_headcount.backfill_finished'
    and audit_row.resource_id = %L$q$, pg_temp.rid())),
  'failed:provider_authentication_failed', 'and the audit row says so');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'stale', 'a failed request is not claimed again');
select is(pg_temp.ledger(), 'true:true:true:true', 'and the run row equals its reservations');

-- No Crustdata key: the run ends failed and nothing was reserved.
select is(pg_temp.op(1, 10, 52) ->> 'outcome', 'created',
  'the company that stayed pending is covered by the next request');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'which is claimed');
create temporary table bf_before (fetches text, reservations text) on commit drop;
grant all on bf_before to public;
insert into bf_before select
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_headcount_backfill_fetches$q$),
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_spend_reservations$q$);
select is(pg_temp.comp(pg_temp.job(), 'provider_not_configured'), 'failed',
  'a worker with no Crustdata key ends the request failed');
select is(pg_temp.rq(), 'failed:provider_not_configured:0:0:0:0:0:0:0:true', 'with that reason');
select is((select fetches || ':' || reservations from bf_before),
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_headcount_backfill_fetches$q$)
  || ':' || pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_spend_reservations$q$),
  'and no fetch or reservation was written');

-- The ceiling: the request commits what fits, and the company that does not fit stays pending.
select pg_temp.mc('f2');
select is(pg_temp.op(2, 2, 53) ->> 'outcome', 'created', 'a request with a ceiling of 2 credits for 2 companies is created');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'and claimed');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('f2'), 'resolved', '4002', array['Software'], 0.9),
  'resolved', 'a second company is identified');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('f1'), 'company_enrich') ->> 'outcome', 'admitted',
  'the first is admitted: its reserve brings the request exactly to its ceiling');
select is(pg_temp.rq(), 'running:-:2000:0:0:0:0:0:0:false', 'and the request has committed 2 credits');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('f2'), 'company_enrich') ->> 'outcome', 'ceiling_reached',
  'the second would pass the ceiling');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('f1'), 'completed', null, 2000, '[]'::jsonb) ->> 'outcome',
  'completed', 'the first completes');
select is(pg_temp.comp(pg_temp.job(), 'ceiling_reached'), 'ceiling_reached', 'and the run ends the request at its ceiling');
select is(pg_temp.rq(), 'ceiling_reached:ceiling_reached:2000:2000:1:0:0:0:0:true',
  'with its reason, 2 credits committed and reported, and a completion time');
select is(pg_temp.jb(), 'succeeded:false:false:1:-', 'its job run succeeded');
select is(pg_temp.co('f2'), 'pending:-:4002:0.900:false', 'the company that did not fit stays pending');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'stale', 'a request at its ceiling is not continued');

-- The retries are exhausted: a live lease is waited out, and what the last claimant left in
-- flight is settled.
select pg_temp.mc('f3');
select is(pg_temp.op(2, 10, 54) ->> 'outcome', 'created', 'a request for the pending companies is created');
select is(pg_temp.dl(pg_temp.job()), 'dead_lettered', 'a dead letter before any claim ends it');
select is(pg_temp.rq(), 'failed:workflow_retries_exhausted:0:0:0:0:0:0:0:true', 'with the retries-exhausted reason');
select is(pg_temp.jb(), 'dead_lettered:false:false:0:workflow_retries_exhausted', 'and a dead-lettered job run');
select is(pg_temp.dl(pg_temp.job()), 'replayed', 'a second dead letter answers replayed');
select is(pg_temp.dl(pg_temp.tid(993)), 'not_found', 'and an unknown job is not found');
select is(pg_temp.op(2, 10, 55) ->> 'outcome', 'created', 'a request for the pending companies can be asked for again');
select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'and claimed');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('f2'), 'company_enrich') ->> 'outcome', 'admitted',
  'a company is admitted');
select is(pg_temp.dl(pg_temp.job()), 'busy', 'a dead letter under a live lease is busy');
select is(pg_temp.rq(), 'running:-:2000:0:0:0:0:0:0:false', 'and changes nothing');
select pg_temp.lapse(pg_temp.job());
select is(pg_temp.dl(pg_temp.job()), 'dead_lettered', 'once the lease lapsed the dead letter ends the request');
select is(pg_temp.rq(), 'failed:workflow_retries_exhausted:2000:0:0:0:1:0:0:true',
  'failed, with the fetch in flight counted as uncertain');
select is(pg_temp.ft(pg_temp.mid('f2')), 'interrupted:fetch_interrupted:-:false:600000:-',
  'the fetch in flight is interrupted');
select is(pg_temp.rs(pg_temp.mid('f2')), 'settled:600000:600000:false', 'charged the reserve, not reported');
select is(pg_temp.co('f2'), 'uncertain:fetch_interrupted:4002:0.900:true', 'its company is uncertain');
select is(pg_temp.jb(), 'dead_lettered:false:false:1:workflow_retries_exhausted', 'and the job run is dead lettered');
select is(pg_temp.ledger(), 'true:true:true:true', 'the run row equals its reservations');

-- ---------------------------------------------------------------------------
-- Criterion 10: the automatic request covers the companies tracked after the first bulk request
-- ---------------------------------------------------------------------------

select pg_temp.park();
-- Every earlier request was created in this transaction. The first bulk request is moved ten
-- days back, so a company can be tracked after it and before now.
select pg_temp.x(pg_catalog.format($q$update app.market_headcount_backfill_requests
  set created_at = created_at - interval '10 days'
  where id = (select subject_id from app.job_runs where id = %L)$q$,
  (select job_id from bf_first)));
select pg_temp.mc('old1', pg_catalog.transaction_timestamp() - interval '20 days');
select is(pg_temp.queue(), '{"outcome": "nothing_to_queue", "continued_count": 0,
  "automatic_request_id": null, "automatic_company_count": null}'::jsonb,
  'a pending company tracked before the first bulk request is not picked up');
select pg_temp.mc('new1', pg_catalog.transaction_timestamp() - interval '5 days');
select pg_temp.mc('new2', pg_catalog.transaction_timestamp() - interval '5 days');
select is(pg_temp.q($q$select pg_catalog.string_agg(exa_company_id, ',' order by exa_company_id)
    from private.market_headcount_backfill_scope('automatic', pg_catalog.transaction_timestamp())$q$),
  'new1,new2', 'the automatic scope is the two companies tracked after the first bulk request');
select is(pg_temp.q($q$select pg_catalog.string_agg(exa_company_id, ',' order by exa_company_id)
    from private.market_headcount_backfill_scope('bulk', pg_catalog.transaction_timestamp())$q$),
  'new1,new2,old1', 'and a bulk request would cover all three');
select is(pg_temp.q($q$select pg_catalog.string_agg(exa_company_id, ',' order by exa_company_id)
    from private.market_headcount_backfill_scope('bulk', pg_catalog.transaction_timestamp()
      - interval '6 days')$q$), 'old1', 'as of an earlier instant, only the companies tracked by then');

select is(pg_temp.queue() - 'automatic_request_id', '{"outcome": "queued", "continued_count": 0,
  "automatic_company_count": 2}'::jsonb,
  'the cron queues an automatic request for the two companies tracked later');
select is(pg_temp.rq(), 'queued:-:0:0:0:0:0:0:0:false', 'it is queued');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'kind', request_row.kind, 'member', request_row.requested_by_member_id,
    'expected', request_row.expected_company_count, 'ceiling', request_row.credit_ceiling)::text
  from app.market_headcount_backfill_requests as request_row where request_row.id = %L$q$,
  pg_temp.rid())),
  pg_catalog.jsonb_build_object('kind', 'automatic', 'member', null, 'expected', 2,
    'ceiling', 4)::text,
  'it is automatic, has no Member and a ceiling of 4 credits, 2 for each company');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'key', job_row.idempotency_key, 'input', job_row.input_json, 'status', job_row.status,
    'subject', job_row.subject_id)::text
  from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job())),
  pg_catalog.jsonb_build_object('key', pg_temp.rid()::text,
    'input', pg_catalog.jsonb_build_object('kind', 'automatic', 'requestId', pg_temp.rid()),
    'status', 'pending', 'subject', pg_temp.rid())::text,
  'with a pending job run');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
    'causation', outbox_row.causation_id, 'payload', outbox_row.payload_json - 'correlationId')::text
  from app.outbox_events as outbox_row where outbox_row.id = %L$q$, pg_temp.obx(pg_temp.job()))),
  pg_catalog.jsonb_build_object('causation', null,
    'payload', pg_catalog.jsonb_build_object('schemaVersion', 1, 'causationId', null,
      'outboxEventId', pg_temp.obx(pg_temp.job()), 'companyId', null, 'roleId', null,
      'candidacyId', null, 'recordId', pg_temp.job()))::text,
  'and an event with no cause');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object('actor', audit_row.actor_kind,
    'member', audit_row.member_id, 'action', audit_row.action, 'after', audit_row.after_json)::text
  from app.audit_events as audit_row where audit_row.resource_id = %L
    and audit_row.action = 'market_headcount.backfill_requested'$q$, pg_temp.rid())),
  pg_catalog.jsonb_build_object('actor', 'system', 'member', null,
    'action', 'market_headcount.backfill_requested',
    'after', pg_catalog.jsonb_build_object('requestId', pg_temp.rid(), 'jobRunId', pg_temp.job(),
      'outboxEventId', pg_temp.obx(pg_temp.job()), 'kind', 'automatic',
      'expectedCompanyCount', 2, 'creditCeiling', 4))::text,
  'and a system audit row');
select is(pg_temp.queue() ->> 'outcome', 'nothing_to_queue', 'while it is active the cron queues no other');
select is(pg_temp.claim(pg_temp.job()) -> 'batch_company_ids',
  pg_catalog.jsonb_build_array(pg_temp.mid('new1'), pg_temp.mid('new2')),
  'its claim names the two companies and not the one tracked before the first bulk request');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('new1'), 'resolved', '5001', array['Software'], 0.9),
  'resolved', 'the first is identified');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('new2'), 'resolved', '5002', array['Software'], 0.9),
  'resolved', 'and the second');
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('old1'), 'resolved', '5003', array['Software'], 0.9),
  'unchanged', 'a company outside the request''s scope cannot be identified by it');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('old1'), 'identify') ->> 'outcome', 'not_eligible',
  'nor admitted');
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('new1'), 'company_enrich') ->> 'outcome', 'admitted',
  'the first is admitted');
select pg_temp.ungate();
select is(pg_temp.adm(pg_temp.job(), pg_temp.mid('new2'), 'company_enrich') ->> 'outcome', 'admitted',
  'and the second, which brings the request exactly to its ceiling of 4 credits');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('new1'), 'completed', null, 2000,
    '[{"observedOn": "2026-11-02", "headcount": 40}]'::jsonb) ->> 'outcome', 'completed', 'both complete');
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('new2'), 'completed', null, 2000, '[]'::jsonb) ->> 'outcome',
  'completed', 'and so on');
select is(pg_temp.comp(pg_temp.job()), 'completed', 'the request completes');
select is(pg_temp.rq(), 'completed:-:4000:4000:2:0:0:0:0:true', 'with 4 credits committed and reported');
select is(pg_temp.queue() ->> 'outcome', 'nothing_to_queue', 'and the cron has nothing left to queue');
select pg_temp.mc('new3', pg_catalog.transaction_timestamp() - interval '3 days');
select is(pg_temp.queue() - 'automatic_request_id', '{"outcome": "queued", "continued_count": 0,
  "automatic_company_count": 1}'::jsonb, 'a company tracked later is covered by the next automatic request');
select is(pg_temp.rq(), 'queued:-:0:0:0:0:0:0:0:false', 'which is queued');
select is(pg_temp.q(pg_catalog.format($q$select request_row.credit_ceiling::text from
    app.market_headcount_backfill_requests as request_row where request_row.id = %L$q$, pg_temp.rid())),
  '2', 'with a ceiling of 2 credits');
select is(pg_temp.rel(pg_temp.job()), 'stale', 'a job nobody claimed cannot be released');

-- ---------------------------------------------------------------------------
-- Criterion 9: points are append-only and attributed
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$update app.market_company_headcount_points set headcount = headcount + 1$q$),
  '55000', 'a point cannot be updated');
select is(pg_temp.trap($q$delete from app.market_company_headcount_points$q$), '55000',
  'or deleted');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_company_headcount_points
    where provider = 'crust' and fetch_id is not null$q$),
  pg_temp.q($q$select pg_catalog.count(*)::text from app.market_company_headcount_points$q$),
  'and every point has the provider and the fetch it came from');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_company_headcount_points$q$),
  '3', 'three points exist: two of the bulk request and one of the automatic one');

-- ---------------------------------------------------------------------------
-- Invariants over every request, and who may call what
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_headcount_backfill_requests as request_row
    where request_row.committed_credits_milli is distinct from coalesce((
        select pg_catalog.sum(case when fetch_row.status in ('refused', 'not_sent') then 0
          when fetch_row.credits_reported then fetch_row.credits_used_milli
          else fetch_row.reserved_credits_milli end)
        from app.market_headcount_backfill_fetches as fetch_row
        where fetch_row.request_id = request_row.id), 0)
      or request_row.reported_credits_milli is distinct from coalesce((
        select pg_catalog.sum(fetch_row.credits_used_milli)
        from app.market_headcount_backfill_fetches as fetch_row
        where fetch_row.request_id = request_row.id and fetch_row.credits_reported), 0)$q$),
  '0', 'every request''s committed and reported credits equal what its fetches say');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies as company_row
    where (select pg_catalog.count(*) from app.market_headcount_backfill_fetches as fetch_row
      where fetch_row.market_company_id = company_row.id
        and fetch_row.status not in ('not_sent', 'refused')) > 1$q$),
  '0', 'no company has two fetches that were sent');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_headcount_backfill_fetches as fetch_row
    join app.market_companies as company_row on company_row.id = fetch_row.market_company_id
    where fetch_row.status in ('completed', 'failed', 'ambiguous', 'interrupted')
      and company_row.backfill_status = 'pending'$q$),
  '0', 'and no company with a fetch that was sent is still pending');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies as company_row
    where company_row.backfill_status = 'not_found' and (
      exists (select 1 from app.market_headcount_backfill_fetches as fetch_row
        where fetch_row.market_company_id = company_row.id)
      or exists (select 1 from app.market_refresh_spend_reservations as reservation_row
        where reservation_row.market_company_id = company_row.id))$q$),
  '0', 'a company that was not found has no fetch and no reservation');

-- What a statement answers under a role: ok, or the SQLSTATE that stopped it.
create function pg_temp.asrole(p_role text, p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text := 'ok';
begin
  execute pg_catalog.format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when others then
    outcome := sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.asrole(text, text) to public;

select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.asrole(cases.role_name, cases.statement),
    ',' order by cases.label)
  from (values
    ('a_web_prepare', 'provena_web', 'select * from private.prepare_market_headcount_backfill(null, null)'),
    ('b_web_claim', 'provena_web', 'select * from private.claim_market_headcount_backfill(null, null, null)'),
    ('c_web_queue', 'provena_web', 'select * from private.queue_market_headcount_backfill_runs()'),
    ('d_web_table', 'provena_web', 'select * from app.market_headcount_backfill_requests'),
    ('e_worker_prepare', 'provena_worker', 'select * from private.prepare_market_headcount_backfill(null, null)'),
    ('f_worker_scope', 'provena_worker', 'select * from private.market_headcount_backfill_scope(''bulk'', now())'),
    ('g_worker_finish', 'provena_worker', 'select private.finish_market_headcount_backfill(null, null, null, null, null)'),
    ('h_worker_interrupt', 'provena_worker', 'select private.interrupt_market_headcount_fetches(null)'),
    ('i_worker_claim_job', 'provena_worker', 'select private.market_headcount_claim_job(null, null)'),
    ('j_worker_points', 'provena_worker', 'select * from app.market_company_headcount_points'),
    ('k_operator_admit', 'provena_release_operator', 'select * from private.admit_market_backfill_fetch(null, null, null, null)'),
    ('l_operator_queue', 'provena_release_operator', 'select * from private.queue_market_headcount_backfill_runs()'),
    ('m_operator_table', 'provena_release_operator', 'select * from app.market_headcount_backfill_fetches'),
    ('n_backup_claim', 'provena_backup', 'select * from private.claim_market_headcount_backfill(null, null, null)'),
    ('o_backup_prepare', 'provena_backup', 'select * from private.prepare_market_headcount_backfill(null, null)'),
    ('p_backup_reads_requests', 'provena_backup', 'select pg_catalog.count(*) from app.market_headcount_backfill_requests'),
    ('q_backup_reads_fetches', 'provena_backup', 'select pg_catalog.count(*) from app.market_headcount_backfill_fetches'),
    ('r_backup_reads_points', 'provena_backup', 'select pg_catalog.count(*) from app.market_company_headcount_points'),
    ('s_backup_writes_points', 'provena_backup', 'delete from app.market_company_headcount_points')
    ) as cases(label, role_name, statement)),
  'a_web_prepare=42501,b_web_claim=42501,c_web_queue=42501,d_web_table=42501,e_worker_prepare=42501,'
  || 'f_worker_scope=42501,g_worker_finish=42501,h_worker_interrupt=42501,i_worker_claim_job=42501,'
  || 'j_worker_points=42501,k_operator_admit=42501,l_operator_queue=42501,m_operator_table=42501,'
  || 'n_backup_claim=42501,o_backup_prepare=42501,p_backup_reads_requests=ok,q_backup_reads_fetches=ok,'
  || 'r_backup_reads_points=ok,s_backup_writes_points=42501',
  'a role that does not own a door or a table is refused it with insufficient privilege, and the backup role reads');

-- ---------------------------------------------------------------------------
-- The cost is the reported credits at the price of the day's own policy, rounded up
-- ---------------------------------------------------------------------------

select is(pg_temp.claim(pg_temp.job()) ->> 'outcome', 'claimed', 'the queued request is claimed');
select pg_temp.x($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    market_credit_price_micro_usd) values (2, 'migration', 1, 1, 1, 1, 300001)$q$);
select is(pg_temp.ident(pg_temp.job(), pg_temp.mid('new3'), 'resolved', '5301', array['Software'], 0.9),
  'resolved', 'its company is identified');
-- A day under the later policy, whose credit is a thousandth of a micro-dollar dearer.
select pg_temp.x(pg_catalog.format($q$with run_row as (
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd,
      reserved_micro_usd, admitted_count)
    select date '2020-01-02', policy_row.id, 50000000, 600002, 1
    from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 2
    returning id),
  reservation_row as (
    insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd)
    select run_row.id, 'crustdata_backfill', 'rounding-key',
      (select id from app.market_companies where exa_company_id = 'new3'), 600002
    from run_row returning id)
  insert into app.market_headcount_backfill_fetches (request_id, job_run_id, market_company_id,
    reservation_id, crust_company_id, reserved_credits_milli, status)
  select %L, %L, (select id from app.market_companies where exa_company_id = 'new3'),
    reservation_row.id, '5301', 2000, 'dispatching' from reservation_row$q$,
  pg_temp.rid(), pg_temp.job()));
select pg_temp.x(pg_catalog.format($q$update app.market_headcount_backfill_requests
  set committed_credits_milli = committed_credits_milli + 2000 where id = %L$q$, pg_temp.rid()));
insert into bf_fetches (company_id, fetch_id)
select pg_temp.mid('new3'), (pg_temp.q($q$select id::text from app.market_headcount_backfill_fetches
  where reservation_id = (select id from app.market_refresh_spend_reservations
    where reserve_key = 'rounding-key')$q$))::uuid
on conflict (company_id) do update set fetch_id = excluded.fetch_id;
select is(pg_temp.stl(pg_temp.job(), pg_temp.mid('new3'), 'completed', null, 1, '[]'::jsonb),
  '{"outcome": "completed", "point_count": 0}'::jsonb, 'a fetch that reported one thousandth of a credit completes');
select is(pg_temp.ft(pg_temp.mid('new3')), 'completed:-:1:true:301:0',
  'and costs 1 x 300,001 / 1000 = 300.001, rounded up to 301');
select is(pg_temp.rs(pg_temp.mid('new3')), 'settled:600002:301:true', 'the reservation is settled at 301');
select is(pg_temp.q($q$select run_row.reserved_micro_usd::text || ':' || run_row.cost_micro_usd::text
    || ':' || run_row.settled_count::text from app.market_refresh_runs as run_row
    where run_row.run_date = date '2020-01-02'$q$), '0:301:1',
  'against the run row of the day it was admitted, under that day''s price');

-- A day's room is the lesser of the backfill's limit and the cap, so a smaller cap shows in
-- how many companies fit.
select pg_temp.x($q$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    market_daily_cap_micro_usd) values (3, 'migration', 1, 1, 1, 1, 6000000)$q$);
select is(pg_temp.insp() - 'uncertain_company_ids', '{"outcome": "inspected", "job_id": null,
  "request_id": null, "replayed": false, "company_count": 1, "projected_days": 1,
  "uncertain_count": 7, "companies_per_day": 10, "projected_credits": 2,
  "outbox_event_id": null, "projected_micro_usd": 600000}'::jsonb,
  'under a $6 cap and the default $40 limit, 10 companies fit in a day');

select * from finish();
rollback;
