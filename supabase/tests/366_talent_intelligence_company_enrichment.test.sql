-- PRO-754. The monthly Crustdata enrichment of a tracked market company: a free identify for a company with
-- no Crustdata id, one paid call a UTC month fenced by a fetch row that holds its reservation under the
-- talent intelligence cap, and three append-only histories (funding rounds, headcount by function, open
-- jobs) read back as the newest observation of each key. Every story the database can see is below: the
-- objects and grants, the checks, the claim and its order, the interrupt of a call a crash left behind,
-- the begin door's refusals, the identity door, the record door's spend and storage, the read helpers and
-- the separation from the evaluator cache. The suite makes no provider call: the answer of a call is what
-- the test hands the record door.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with it.
-- Observation rows carry the clock's instant, so a later record is a newer observation.
begin;
select plan(351);

create temporary table ce_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into ce_objects (signature, runtime_role, volatility) values
  ('private.market_company_enrichment_period(timestamp with time zone)', null, 'i'),
  ('private.market_lead_investors_are_valid(text[])', null, 'i'),
  ('private.market_company_enrichment_crust_id(uuid)', null, 's'),
  ('private.market_company_enrichment_is_blocked(uuid, timestamp with time zone, integer)', null, 's'),
  ('private.latest_market_funding_rounds(uuid)', null, 's'),
  ('private.latest_market_company_function_headcount(uuid)', null, 's'),
  ('private.latest_market_company_open_jobs(uuid)', null, 's'),
  ('private.market_company_enrichment_keys_are(jsonb, text[])', null, 'i'),
  ('private.market_company_enrichment_count_is_valid(jsonb, numeric)', null, 'i'),
  ('private.market_company_enrichment_day_of(jsonb)', null, 'i'),
  ('private.market_company_enrichment_round_is_valid(jsonb, date)', null, 's'),
  ('private.market_company_enrichment_month_point_is_valid(jsonb, date)', null, 'i'),
  ('private.market_company_enrichment_function_point_is_valid(jsonb, date)', null, 's'),
  ('private.market_company_enrichment_open_jobs_point_is_valid(jsonb, date)', null, 'i'),
  ('private.market_company_enrichment_payload_is_valid(jsonb, timestamp with time zone)', null, 's'),
  ('private.claim_market_company_enrichments(integer, uuid[])', 'provena_worker', 'v'),
  ('private.begin_market_company_enrichment(uuid, text, text)', 'provena_worker', 'v'),
  ('private.record_market_company_enrichment_identity(uuid, text, text, numeric, text[], text)',
    'provena_worker', 'v'),
  ('private.record_market_company_enrichment(uuid, text, text, bigint, bigint, jsonb)',
    'provena_worker', 'v'),
  ('private.read_market_company_enrichment(uuid)', 'provena_worker', 's');
grant select on ce_objects to public;

create temporary table ce_tables (name text primary key) on commit drop;
insert into ce_tables (name) values ('market_company_enrichment_fetches'), ('market_funding_rounds'),
  ('market_company_function_headcount_points'), ('market_company_open_jobs_points');
grant select on ce_tables to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129142623'
    and revision.minimum_runtime_revision = '20261129125525'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from ce_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  20, 'the fifteen helpers and the five doors exist');
select has_function('private', 'claim_market_company_enrichments', array['integer', 'uuid[]'],
  'the claim door exists');
select has_function('private', 'begin_market_company_enrichment', array['uuid', 'text', 'text'],
  'the begin door exists');
select has_function('private', 'record_market_company_enrichment_identity',
  array['uuid', 'text', 'text', 'numeric', 'text[]', 'text'], 'the identity door exists');
select has_function('private', 'record_market_company_enrichment',
  array['uuid', 'text', 'text', 'bigint', 'bigint', 'jsonb'], 'the record door exists');
select has_function('private', 'read_market_company_enrichment', array['uuid'],
  'the read door exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname collate "C")
  from pg_catalog.pg_proc as proc_row
  join ce_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'begin_market_company_enrichment:v:true:true,claim_market_company_enrichments:v:true:true,'
  || 'latest_market_company_function_headcount:s:true:true,latest_market_company_open_jobs:s:true:true,'
  || 'latest_market_funding_rounds:s:true:true,market_company_enrichment_count_is_valid:i:true:true,'
  || 'market_company_enrichment_crust_id:s:true:true,market_company_enrichment_day_of:i:true:true,'
  || 'market_company_enrichment_function_point_is_valid:s:true:true,'
  || 'market_company_enrichment_is_blocked:s:true:true,market_company_enrichment_keys_are:i:true:true,'
  || 'market_company_enrichment_month_point_is_valid:i:true:true,'
  || 'market_company_enrichment_open_jobs_point_is_valid:i:true:true,'
  || 'market_company_enrichment_payload_is_valid:s:true:true,market_company_enrichment_period:i:true:true,'
  || 'market_company_enrichment_round_is_valid:s:true:true,market_lead_investors_are_valid:i:true:true,'
  || 'read_market_company_enrichment:s:true:true,record_market_company_enrichment:v:true:true,'
  || 'record_market_company_enrichment_identity:v:true:true',
  'the reads and pure helpers are stable or immutable, the doors that write volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from ce_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the worker runs each door, and no role runs a helper');
select function_privs_are('private', 'begin_market_company_enrichment',
  array['uuid', 'text', 'text'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can begin a call');
select function_privs_are('private', 'begin_market_company_enrichment',
  array['uuid', 'text', 'text'], 'provena_web', array[]::text[],
  'the web runtime cannot');
select function_privs_are('private', 'record_market_company_enrichment',
  array['uuid', 'text', 'text', 'bigint', 'bigint', 'jsonb'], 'authenticated', array[]::text[],
  'the browser role cannot record a call');
select function_privs_are('private', 'latest_market_funding_rounds', array['uuid'],
  'provena_worker', array[]::text[], 'the worker runtime cannot run a latest helper directly');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-754.%'),
  20, 'twenty functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'talent_intelligence_policy_limits'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-754 added%'),
  1, 'the replaced limit body says what this ticket added');

-- ---------------------------------------------------------------------------
-- The tables
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from ce_tables as table_row
  where pg_catalog.to_regclass('app.' || table_row.name) is not null), 4, 'the four tables exist');
select is((select pg_catalog.count(*)::integer from ce_tables as table_row
  join pg_catalog.pg_class as class_row on class_row.oid = ('app.' || table_row.name)::pg_catalog.regclass
  where class_row.relrowsecurity), 4, 'each has row-level security');
select is((select pg_catalog.count(*)::integer
  from ce_tables as table_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
    privilege.privilege_name)),
  0, 'no runtime role holds a privilege on any of them');
select is((select pg_catalog.string_agg(table_row.name || '=' || policy_row.polname, ',' order by table_row.name collate "C")
  from ce_tables as table_row
  join pg_catalog.pg_policy as policy_row
    on policy_row.polrelid = ('app.' || table_row.name)::pg_catalog.regclass),
  'market_company_enrichment_fetches=backup_select,market_company_function_headcount_points=backup_select,'
  || 'market_company_open_jobs_points=backup_select,market_funding_rounds=backup_select',
  'the backup role reads each through one policy');
select is((select pg_catalog.count(*)::integer from ce_tables as table_row
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_row.name, 'select')), 4,
  'and holds select on each');
select is((select pg_catalog.max(named.length) < 63
  from (select pg_catalog.char_length(conname::text) as length from pg_catalog.pg_constraint
      where conrelid in (select pg_catalog.to_regclass('app.' || name) from ce_tables)
    union all select pg_catalog.char_length(indexname::text) from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in (select name from ce_tables)
    union all select pg_catalog.char_length(proc_row.proname::text) from pg_catalog.pg_proc as proc_row
      join ce_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select pg_catalog.char_length(name) from ce_tables) as named), true,
  'every identifier this change adds is under the 63 character cut');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate "C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'market_company_enrichment_fetches'),
  'market_company_enrichment_fetches_company_idx,market_company_enrichment_fetches_company_key,'
  || 'market_company_enrichment_fetches_dispatching_idx,market_company_enrichment_fetches_one_month_key,'
  || 'market_company_enrichment_fetches_pkey,market_company_enrichment_fetches_reservation_key',
  'the ledger has its key indexes');
select matches((select pg_catalog.pg_get_indexdef('app.market_company_enrichment_fetches_one_month_key'::pg_catalog.regclass)),
  'UNIQUE.*\(market_company_id, period_month\).*status <> ALL \(ARRAY\[''refused''::text, ''not_sent''::text\]\)',
  'the one month key is a partial unique index that leaves refused and unsent calls out');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid in (select pg_catalog.to_regclass('app.' || name) from ce_tables)
    and not trigger_row.tgisinternal), 3, 'three of the tables have a trigger');
select is((select pg_catalog.string_agg(table_row.name || '=' || trigger_row.tgname, ',' order by table_row.name collate "C")
  from ce_tables as table_row
  join pg_catalog.pg_trigger as trigger_row
    on trigger_row.tgrelid = ('app.' || table_row.name)::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'market_company_function_headcount_points=market_company_function_headcount_points_immutable,'
  || 'market_company_open_jobs_points=market_company_open_jobs_points_immutable,'
  || 'market_funding_rounds=market_funding_rounds_immutable',
  'the three histories are immutable, and the ledger is not');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036601');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000366' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would have
-- succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.tid(integer), pg_temp.today(), pg_temp.q(text), pg_temp.x(text),
  pg_temp.n(text), pg_temp.callj(text, text), pg_temp.wj(text), pg_temp.jj(text),
  pg_temp.trap(text) to public;

-- The policy save door as the web runtime: its outcome.
create function pg_temp.pv() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.max(version_number)::text
    from app.talent_intelligence_policy_versions$q$)::integer
$function$;
create function pg_temp.save(p_changes text) returns text language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, 'fixture', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036601', pg_temp.pv(), p_changes,
    pg_temp.tid(91))) ->> 'outcome'
$function$;
grant execute on function pg_temp.pv(), pg_temp.save(text) to public;

-- The whole account's Crustdata pacing, opened.
create function pg_temp.gate() returns void language sql as $function$
  select pg_temp.x($q$insert into app.crust_token_rate_gate (singleton) values (true)
    on conflict (singleton) do nothing$q$);
  select pg_temp.x($q$update app.crust_token_rate_gate set next_allowed_at = '-infinity',
    cooldown_until = null where singleton$q$);
$function$;

-- A market company, tracked as a Role would track it, with a Crustdata id when one is given.
create function pg_temp.mkco(p_exa text, p_crust text default null) returns uuid language plpgsql
as $function$
declare company_id uuid;
begin
  company_id := pg_temp.q(pg_catalog.format($q$select result.market_company_id::text
    from private.track_market_company(%L, %L, %L, 'role_target') as result$q$,
    p_exa, 'Name of ' || p_exa, p_exa || '.example.test'))::uuid;
  if p_crust is not null then
    perform pg_temp.x(pg_catalog.format($q$update app.market_companies set crust_company_id = %L,
        crust_match_confidence = 0.9 where id = %L$q$, p_crust, company_id));
  end if;
  return company_id;
end
$function$;
create function pg_temp.mc(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;
grant execute on function pg_temp.gate(), pg_temp.mkco(text, text), pg_temp.mc(text) to public;

-- The doors, as the worker. admit opens the pacing first, so a call is not made to wait.
create function pg_temp.claim(p_limit integer, p_excluded uuid[] default '{}'::uuid[])
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_market_company_enrichments(%L, %L::uuid[])$q$,
    p_limit, p_excluded))
$function$;
create function pg_temp.admit(p_exa text, p_stage text, p_crust text default null,
  p_reset boolean default true) returns jsonb language plpgsql as $function$
begin
  if p_reset then
    perform pg_temp.gate();
  end if;
  return pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_company_enrichment(%L, %L, %L)$q$,
    pg_temp.mc(p_exa), p_stage, p_crust));
end
$function$;
create function pg_temp.ident(p_exa text, p_outcome text, p_crust text default null,
  p_confidence numeric default null, p_industries text[] default null,
  p_reason text default null) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.record_market_company_enrichment_identity(%L, %L, %L, %L, %L::text[], %L)$q$,
    pg_temp.mc(p_exa), p_outcome, p_crust, p_confidence, p_industries, p_reason)) ->> 'outcome'
$function$;
create function pg_temp.rec(p_fetch uuid, p_outcome text, p_code text default null,
  p_credits bigint default null, p_retry bigint default null, p_observations jsonb default null)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.record_market_company_enrichment(%L, %L, %L, %L, %L, %L::jsonb)$q$,
    p_fetch, p_outcome, p_code, p_credits, p_retry, p_observations))
$function$;
-- The fetch id an admitted call answers with.
create function pg_temp.fid(p_admitted jsonb) returns uuid language sql as $function$
  select (p_admitted ->> 'fetch_id')::uuid
$function$;
grant execute on function pg_temp.claim(integer, uuid[]), pg_temp.admit(text, text, text, boolean),
  pg_temp.ident(text, text, text, numeric, text[], text),
  pg_temp.rec(uuid, text, text, bigint, bigint, jsonb), pg_temp.fid(jsonb) to public;

-- A fetch row on one line: status, result, credits, reported, cost, the three series, rows, dropped.
create function pg_temp.frow(p_fetch uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select fetch_row.status || '|'
      || coalesce(fetch_row.result_code, '-') || '|'
      || coalesce(fetch_row.credits_used_milli::text, '-') || '|'
      || coalesce(fetch_row.credits_reported::text, '-') || '|'
      || coalesce(fetch_row.cost_micro_usd::text, '-') || '|'
      || coalesce(fetch_row.funding_status, '-') || '|'
      || coalesce(fetch_row.function_headcount_status, '-') || '|'
      || coalesce(fetch_row.open_jobs_status, '-') || '|'
      || coalesce(fetch_row.rows_added::text, '-') || '|'
      || coalesce(fetch_row.items_dropped::text, '-')
    from app.market_company_enrichment_fetches as fetch_row where fetch_row.id = %L$q$, p_fetch))
$function$;
-- The reservation of a fetch: status, held, settled, whether the cost was reported, the purpose.
create function pg_temp.rsv(p_fetch uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select reservation_row.status || '|'
      || reservation_row.reserved_micro_usd || '|' || coalesce(reservation_row.settled_micro_usd::text, '-')
      || '|' || coalesce(reservation_row.cost_reported::text, '-') || '|' || reservation_row.purpose
      || '|' || (reservation_row.idempotency_key
        = 'market-company-enrichment:' || fetch_row.id::text)::text
    from app.market_company_enrichment_fetches as fetch_row
    join app.talent_intelligence_spend_reservations as reservation_row
      on reservation_row.id = fetch_row.reservation_id
    where fetch_row.id = %L$q$, p_fetch))
$function$;
-- Today's day row: held and spent.
create function pg_temp.day() returns text language sql as $function$
  select coalesce(pg_temp.q($q$select day_row.held_micro_usd || ':' || day_row.spent_micro_usd
    from app.talent_intelligence_spend_days as day_row
    where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp()))$q$), 'none')
$function$;
create function pg_temp.fcount(p_exa text) returns integer language sql as $function$
  select pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.market_company_enrichment_fetches where market_company_id = %L$q$, pg_temp.mc(p_exa)))
$function$;
-- How many rows the enrichment ledger holds for the call keys, whatever the company.
create function pg_temp.keys() returns integer language sql as $function$
  select pg_temp.n($q$select pg_catalog.count(*)::text
    from app.talent_intelligence_spend_reservations
    where idempotency_key like 'market-company-enrichment:%'$q$)
$function$;
-- The months and days of a payload: the first day of the month n months ago, and a day three days in.
create function pg_temp.mon(p_ago integer) returns text language sql as $function$
  select pg_catalog.to_char((pg_catalog.date_trunc('month', pg_temp.today()::timestamp)
    - pg_catalog.make_interval(months => p_ago))::date, 'YYYY-MM-DD')
$function$;
create function pg_temp.dayin(p_ago integer) returns text language sql as $function$
  select pg_catalog.to_char(pg_temp.mon(p_ago)::date + 3, 'YYYY-MM-DD')
$function$;
-- One round, one team point, one open jobs point, and a whole payload.
create function pg_temp.rnd(p_day text, p_type text, p_amount bigint,
  p_investors jsonb default 'null'::jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('roundKey', p_day || ':' || p_type, 'announcedOn', p_day,
    'roundType', p_type, 'amountUsd', p_amount, 'leadInvestors', p_investors)
$function$;
create function pg_temp.fnp(p_key text, p_label text, p_ago integer, p_headcount integer)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('functionKey', p_key, 'providerLabel', p_label,
    'periodMonth', pg_temp.mon(p_ago), 'observedOn', pg_temp.dayin(p_ago), 'headcount', p_headcount)
$function$;
create function pg_temp.job(p_ago integer, p_open integer) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('periodMonth', pg_temp.mon(p_ago),
    'observedOn', pg_temp.dayin(p_ago), 'openJobs', p_open)
$function$;
create function pg_temp.pay(p_rounds jsonb default '[]'::jsonb, p_functions jsonb default '[]'::jsonb,
  p_jobs jsonb default '[]'::jsonb, p_dropped integer default 0,
  p_funding text default 'stored', p_function_status text default 'stored',
  p_jobs_status text default 'stored') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('fundingStatus', p_funding, 'functionHeadcountStatus',
    p_function_status, 'openJobsStatus', p_jobs_status, 'droppedCount', p_dropped,
    'fundingRounds', p_rounds, 'functionHeadcount', p_functions, 'openJobs', p_jobs)
$function$;
grant execute on function pg_temp.frow(uuid), pg_temp.rsv(uuid), pg_temp.day(),
  pg_temp.fcount(text), pg_temp.keys(), pg_temp.mon(integer), pg_temp.dayin(integer),
  pg_temp.rnd(text, text, bigint, jsonb), pg_temp.fnp(text, text, integer, integer),
  pg_temp.job(integer, integer), pg_temp.pay(jsonb, jsonb, jsonb, integer, text, text, text)
  to public;

-- Moves every fetch of a company back by one month, so that its month is over.
create function pg_temp.shift(p_exa text, p_months integer default 1) returns void
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
    set period_month = (period_month - pg_catalog.make_interval(months => %s))::date
    where market_company_id = %L$q$, p_months, pg_temp.mc(p_exa)))
$function$;
-- A fetch of an earlier time, as a company's history holds one: its reservation is settled at nothing,
-- the day's figures are left alone.
create function pg_temp.old(p_exa text, p_status text, p_days integer, p_stage text default 'enrich')
returns uuid language plpgsql as $function$
declare
  company_id uuid := pg_temp.mc(p_exa);
  fetch_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid;
begin
  if p_stage = 'enrich' then
    reservation_id := pg_temp.q(pg_catalog.format($q$select reserved.reservation_id::text
      from private.reserve_talent_intelligence_spend(%L, 'company_enrichment', 600000) as reserved$q$,
      'fixture-366:' || fetch_id::text))::uuid;
    perform pg_temp.x(pg_catalog.format($q$select private.settle_talent_intelligence_spend(%L,
        'settled', 0, true)$q$, reservation_id));
    perform pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
        id, market_company_id, period_month, stage, crust_company_id, reservation_id,
        reserved_micro_usd, credit_price_micro_usd, status, result_code, credits_used_milli,
        credits_reported, cost_micro_usd, funding_status, function_headcount_status,
        open_jobs_status, rows_added, items_dropped, dispatched_at, settled_at)
      select %1$L, company_row.id,
        private.market_company_enrichment_period(pg_catalog.now() - pg_catalog.make_interval(days => %2$s)),
        'enrich', company_row.crust_company_id, %3$L, 600000, 300000, %4$L,
        case %4$L when 'failed' then 'provider_unavailable' when 'ambiguous' then 'provider_timeout'
          when 'refused' then 'provider_rate_limited' end,
        case when %4$L in ('refused', 'not_sent') then null else 0 end,
        case when %4$L in ('refused', 'not_sent') then null else true end,
        0,
        case when %4$L = 'completed' then 'stored' end, case when %4$L = 'completed' then 'stored' end,
        case when %4$L = 'completed' then 'stored' end, case when %4$L = 'completed' then 0 end,
        case when %4$L = 'completed' then 0 end,
        pg_catalog.now() - pg_catalog.make_interval(days => %2$s),
        pg_catalog.now() - pg_catalog.make_interval(days => %2$s)
      from app.market_companies as company_row where company_row.id = %5$L$q$,
      fetch_id, p_days, reservation_id, p_status, company_id));
  else
    perform pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
        id, market_company_id, period_month, stage, status, result_code, dispatched_at, settled_at)
      values (%L, %L,
        private.market_company_enrichment_period(pg_catalog.now() - pg_catalog.make_interval(days => %s)),
        'identify', %L, case %L when 'not_found' then 'no_confident_match' else 'ambiguous_match' end,
        pg_catalog.now() - pg_catalog.make_interval(days => %s),
        pg_catalog.now() - pg_catalog.make_interval(days => %s))$q$,
      fetch_id, company_id, p_days, p_status, p_status, p_days, p_days));
  end if;
  return fetch_id;
end
$function$;
grant execute on function pg_temp.shift(text, integer), pg_temp.old(text, text, integer, text)
  to public;

-- ---------------------------------------------------------------------------
-- Fixtures: a Member, a Role that points at a company, and the market companies
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036601', 'ce-active@example.test',
    'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Ce Alpha', 'ce-alpha', 'cealpha.example.test', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
values (pg_temp.tid(100), pg_temp.tid(21), 'Ce Role', 'active', 'America/Toronto',
  pg_catalog.now(), pg_temp.tid(11));
insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
  enabled_changed_at)
values (pg_temp.tid(100), true, pg_temp.tid(11), pg_catalog.now());
-- Whatever market companies the database already holds are put out of the way, so the claim sees only
-- the companies of this suite.
update app.market_companies set tracking_status = 'dormant',
  quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 100
where tracking_status = 'tracked';
reset role;

create function pg_temp.point(p_exa text) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies (id,
      role_id, provider, provider_company_id, name, source_group, status)
    values (pg_catalog.gen_random_uuid(), %L, 'exa', %L, %L, 'recommended', 'queued')$q$,
    pg_temp.tid(100), p_exa, 'Name of ' || p_exa))
$function$;
grant execute on function pg_temp.point(text) to public;

-- t1 is pointed at and known to Crustdata. n1, n2 and c1 have never been enriched, n1 and n2 with no id and c1
-- with two ids that disagree. r1 was refused yesterday. n3 failed 70 days ago and nf2 was not found 91
-- days ago, so both wait for their turn behind the companies never tried. o1 and o2 were enriched 100
-- and 40 days ago. b1 was enriched this month, nf1 was not found 89 days ago and d1 is dormant: none of
-- the three is worked.
select pg_temp.mkco('exa-366-t1', '366001');
select pg_temp.point('exa-366-t1');
select pg_temp.mkco('exa-366-n1');
select pg_temp.mkco('exa-366-n2');
select pg_temp.mkco('exa-366-c1', '366005');
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_identifiers (market_company_id,
    kind, value, source) values (%L, 'crust_id', '366006', 'repair')$q$, pg_temp.mc('exa-366-c1')));
select pg_temp.mkco('exa-366-r1', '366011');
select pg_temp.old('exa-366-r1', 'refused', 1);
select pg_temp.mkco('exa-366-n3', '366003');
select pg_temp.old('exa-366-n3', 'failed', 70);
select pg_temp.mkco('exa-366-nf2', '366010');
select pg_temp.old('exa-366-nf2', 'not_found', 91);
select pg_temp.mkco('exa-366-o1', '366004');
select pg_temp.old('exa-366-o1', 'completed', 100);
select pg_temp.mkco('exa-366-o2', '366007');
select pg_temp.old('exa-366-o2', 'completed', 40);
select pg_temp.mkco('exa-366-b1', '366008');
select pg_temp.old('exa-366-b1', 'completed', 0);
select pg_temp.mkco('exa-366-nf1', '366009');
select pg_temp.old('exa-366-nf1', 'not_found', 89);
select pg_temp.mkco('exa-366-d1', '366012');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 100
  where exa_company_id = 'exa-366-d1'$q$);

-- ---------------------------------------------------------------------------
-- The policy
-- ---------------------------------------------------------------------------

select is((select pg_catalog.jsonb_build_object(
      'company_enrichment_reserve_micro_usd', policy_row.company_enrichment_reserve_micro_usd,
      'crustdata_credit_price_micro_usd', policy_row.crustdata_credit_price_micro_usd,
      'company_enrichment_daily_limit_micro_usd', policy_row.company_enrichment_daily_limit_micro_usd,
      'company_enrichment_not_found_retry_days', policy_row.company_enrichment_not_found_retry_days)::text
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1),
  '{"crustdata_credit_price_micro_usd": 300000, "company_enrichment_reserve_micro_usd": 600000, '
  || '"company_enrichment_not_found_retry_days": 90, "company_enrichment_daily_limit_micro_usd": 40000000}',
  'version 1 reads the four defaults');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 12 and 15$q$),
  '12:company_enrichment_reserve_micro_usd:100000:5000000,13:crustdata_credit_price_micro_usd:10000:2000000,'
  || '14:company_enrichment_daily_limit_micro_usd:0:500000000,15:company_enrichment_not_found_retry_days:30:365',
  'the four limits are rows 12 to 15');
select is(pg_temp.n('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 27'),
  27, 'twenty-seven settings can be changed');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
    company_enrichment_reserve_micro_usd) values (900, 'migration', 0)$q$),
  'talent_intelligence_policy_versions_enrichment_reserve_check', 'the reserve check refuses 0');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
    crustdata_credit_price_micro_usd) values (900, 'migration', 10000001)$q$),
  'talent_intelligence_policy_versions_credit_price_check', 'the credit price check refuses a price over $10');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
    company_enrichment_daily_limit_micro_usd) values (900, 'migration', 1000000001)$q$),
  'talent_intelligence_policy_versions_enrichment_limit_check', 'the daily limit check refuses over $1000');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (version_number, origin,
    company_enrichment_not_found_retry_days) values (900, 'migration', 0)$q$),
  'talent_intelligence_policy_versions_not_found_days_check', 'the retry check refuses 0 days');
select is(pg_temp.save('{"company_enrichment_reserve_micro_usd": 99999}'), 'invalid_request',
  'the save door refuses a reserve below $0.10');
select is(pg_temp.save('{"company_enrichment_reserve_micro_usd": 5000001}'), 'invalid_request',
  'and one above $5');
select is(pg_temp.save('{"crustdata_credit_price_micro_usd": 9999}'), 'invalid_request',
  'and a credit price below $0.01');
select is(pg_temp.save('{"crustdata_credit_price_micro_usd": 2000001}'), 'invalid_request',
  'and one above $2');
select is(pg_temp.save('{"company_enrichment_daily_limit_micro_usd": 500000001}'), 'invalid_request',
  'and a daily limit above $500');
select is(pg_temp.save('{"company_enrichment_not_found_retry_days": 29}'), 'invalid_request',
  'and fewer than 30 retry days');
select is(pg_temp.save('{"company_enrichment_not_found_retry_days": 366}'), 'invalid_request',
  'and more than 365');
select is(pg_temp.save('{"company_enrichment_not_found_retry_days": 30,
  "company_enrichment_reserve_micro_usd": 100000, "crustdata_credit_price_micro_usd": 10000,
  "company_enrichment_daily_limit_micro_usd": 0}'), 'changed',
  'it accepts each at its lower bound together, the daily limit 0 pausing enrichment');
select is(pg_temp.save('{"company_enrichment_not_found_retry_days": 365,
  "company_enrichment_reserve_micro_usd": 5000000, "crustdata_credit_price_micro_usd": 2000000,
  "company_enrichment_daily_limit_micro_usd": 500000000}'), 'changed',
  'and at its upper bound together');
select is(pg_temp.save('{"company_enrichment_not_found_retry_days": 90,
  "company_enrichment_reserve_micro_usd": 600000, "crustdata_credit_price_micro_usd": 300000,
  "company_enrichment_daily_limit_micro_usd": 500000000}'), 'changed',
  'and back to the defaults with the daily limit at its top, so only the cap binds');

-- ---------------------------------------------------------------------------
-- The ledger's checks
-- ---------------------------------------------------------------------------

-- A dormant company the checks write rows for, so the claim never sees it: an identify row of one month and a
-- dispatching enrich row of another, each valid, and a check is tried by changing one of them.
select pg_temp.mkco('exa-366-ck', '366990');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 100
  where exa_company_id = 'exa-366-ck'$q$);
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (id,
    market_company_id, period_month, stage, status, result_code, dispatched_at, settled_at)
  values (%L, %L, %L, 'identify', 'unresolved', 'identity_conflict', pg_catalog.now(),
    pg_catalog.now())$q$, pg_temp.tid(501), pg_temp.mc('exa-366-ck'), pg_temp.mon(5)));
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (id,
    market_company_id, period_month, stage, crust_company_id, reservation_id, reserved_micro_usd,
    credit_price_micro_usd, status, dispatched_at)
  values (%L, %L, %L, 'enrich', '366990', (select reserved.reservation_id from
    private.reserve_talent_intelligence_spend('fixture-366:ck', 'company_enrichment', 600000) as reserved),
    600000, 300000, 'dispatching', pg_catalog.now())$q$, pg_temp.tid(502), pg_temp.mc('exa-366-ck'),
  pg_temp.mon(6)));

-- Tries one change of a ledger row as the owner and undoes it: the constraint that refused it.
create function pg_temp.chk(p_row uuid, p_set text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$update app.market_company_enrichment_fetches set %s
    where id = %L$q$, p_set, p_row))
$function$;
grant execute on function pg_temp.chk(uuid, text) to public;

select is(pg_temp.chk(pg_temp.tid(501), 'period_month = period_month'), 'ok', 'the identify row is valid');
select is(pg_temp.chk(pg_temp.tid(502), 'period_month = period_month'), 'ok', 'and so is the dispatching row');
select is(pg_temp.chk(pg_temp.tid(501), 'period_month = period_month + 1'),
  'market_company_enrichment_fetches_period_check', 'a month that is not the first day is refused');
select is(pg_temp.chk(pg_temp.tid(501), 'period_month = date ''2025-12-01'''),
  'market_company_enrichment_fetches_period_check', 'and a month before 2026');
select is(pg_temp.chk(pg_temp.tid(501), 'crust_company_id = ''123'''),
  'market_company_enrichment_fetches_stage_check', 'an identify row holds no Crustdata id');
select is(pg_temp.chk(pg_temp.tid(501), 'reserved_micro_usd = 600000'),
  'market_company_enrichment_fetches_stage_check', 'and no reserve');
select is(pg_temp.chk(pg_temp.tid(501), 'cost_micro_usd = 0'),
  'market_company_enrichment_fetches_cost_check', 'and no cost');
select is(pg_temp.chk(pg_temp.tid(501), 'status = ''dispatching'', settled_at = null, result_code = null'),
  'market_company_enrichment_fetches_stage_check', 'and is written once it ended');
select is(pg_temp.chk(pg_temp.tid(501), 'result_code = ''fetch_interrupted'''),
  'market_company_enrichment_fetches_result_status_check', 'an unresolved row takes only an identity reason');
select is(pg_temp.chk(pg_temp.tid(502), 'result_code = ''no_confident_match'''),
  'market_company_enrichment_fetches_result_status_check', 'a dispatching row has no result code');
select is(pg_temp.chk(pg_temp.tid(502), 'result_code = ''made up'''),
  'market_company_enrichment_fetches_result_check', 'a result code is from the closed list');
select is(pg_temp.chk(pg_temp.tid(502), 'cost_micro_usd = 5'),
  'market_company_enrichment_fetches_cost_check', 'a dispatching row has no cost');
select is(pg_temp.chk(pg_temp.tid(502), 'settled_at = pg_catalog.now()'),
  'market_company_enrichment_fetches_settled_check', 'and is not settled');
select is(pg_temp.chk(pg_temp.tid(502), 'credits_reported = true'),
  'market_company_enrichment_fetches_credits_pair_check', 'reported credits need the credits');
select is(pg_temp.chk(pg_temp.tid(502), 'funding_status = ''stored'''),
  'market_company_enrichment_fetches_series_check', 'a call that is not completed holds no series');
select is(pg_temp.chk(pg_temp.tid(502), 'status = ''completed'', cost_micro_usd = 0, credits_reported = false, '
  || 'funding_status = ''stored'', function_headcount_status = ''stored'', open_jobs_status = ''stored'', '
  || 'rows_added = 0, items_dropped = 0'),
  'market_company_enrichment_fetches_settled_check', 'a completed row is settled');
select is(pg_temp.chk(pg_temp.tid(502), 'status = ''completed'', cost_micro_usd = 0, credits_reported = false, '
  || 'settled_at = pg_catalog.now()'),
  'market_company_enrichment_fetches_series_check', 'and holds its three series and its counts');
select is(pg_temp.chk(pg_temp.tid(502), 'status = ''completed'', cost_micro_usd = 0, credits_reported = false, '
  || 'settled_at = pg_catalog.now(), funding_status = ''stored'', function_headcount_status = ''stored'', '
  || 'open_jobs_status = ''stored'', rows_added = 0, items_dropped = 0'),
  'ok', 'a completed row that holds them is valid');
select is(pg_temp.chk(pg_temp.tid(502), 'status = ''completed'', cost_micro_usd = 0, credits_reported = false, '
  || 'settled_at = pg_catalog.now(), funding_status = ''maybe'', function_headcount_status = ''stored'', '
  || 'open_jobs_status = ''stored'', rows_added = 0, items_dropped = 0'),
  'market_company_enrichment_fetches_funding_status_check', 'a series status is one of three');
select is(pg_temp.chk(pg_temp.tid(502), 'credits_used_milli = 1000001'),
  'market_company_enrichment_fetches_credits_check', 'credits are at most a thousand');
select is(pg_temp.chk(pg_temp.tid(502), 'crust_company_id = ''abc'''),
  'market_company_enrichment_fetches_crust_check', 'a Crustdata id is digits');
select is(pg_temp.chk(pg_temp.tid(502), 'credit_price_micro_usd = 10000001'),
  'market_company_enrichment_fetches_money_check', 'a credit price is at most $10');
select is(pg_temp.chk(pg_temp.tid(502), 'reservation_id = null'),
  'market_company_enrichment_fetches_stage_check', 'an enrich row holds its reservation');
select is(pg_temp.chk(pg_temp.tid(502), 'status = ''unresolved'', result_code = ''identity_conflict'', '
  || 'cost_micro_usd = 0, credits_reported = false, settled_at = pg_catalog.now()'),
  'market_company_enrichment_fetches_stage_check', 'and is never unresolved');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
    market_company_id, period_month, stage, status, result_code, dispatched_at, settled_at)
  values (%L, %L, 'identify', 'not_found', 'name_refused', pg_catalog.now(), pg_catalog.now())$q$,
  pg_temp.mc('exa-366-ck'), pg_temp.mon(5))),
  'market_company_enrichment_fetches_one_month_key',
  'a company has one fetch of a month that is not refused or unsent');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
    market_company_id, period_month, stage, crust_company_id, reservation_id, reserved_micro_usd,
    credit_price_micro_usd, status, result_code, dispatched_at, settled_at, cost_micro_usd)
  values (%L, %L, 'enrich', '366990', (select reserved.reservation_id from
    private.reserve_talent_intelligence_spend('fixture-366:ck-refused', 'company_enrichment', 600000)
      as reserved), 600000, 300000, 'refused', 'provider_rate_limited', pg_catalog.now(),
    pg_catalog.now(), 0)$q$, pg_temp.mc('exa-366-ck'), pg_temp.mon(5))),
  'ok', 'a refused row is accepted beside the blocking one of its month');

-- ---------------------------------------------------------------------------
-- The histories' checks and their immutability
-- ---------------------------------------------------------------------------

-- Inserts one observation of the checks' fetch, the identify row, and reports what refused it.
create function pg_temp.obs(p_table text, p_fields text, p_values text) returns text language sql
as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.%I (market_company_id, fetch_id, provider, %s)
    select fetch_row.market_company_id, fetch_row.id, 'crust', %s
    from app.market_company_enrichment_fetches as fetch_row where fetch_row.id = %L$q$,
    p_table, p_fields, p_values, pg_temp.tid(501)))
$function$;
grant execute on function pg_temp.obs(text, text, text) to public;

select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, amount_usd, lead_investors, observed_at',
  '''2024-03-05:series_a'', date ''2024-03-05'', ''series_a'', 5000000, array[''Firm''], pg_catalog.now()'),
  'ok', 'a round with a firm lead is accepted');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, amount_usd, observed_at',
  '''2024-03-06:series_a'', date ''2024-03-05'', ''series_a'', 5, pg_catalog.now()'),
  'market_funding_rounds_key_check', 'the round key is the day and the type');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, amount_usd, observed_at',
  '''2024-03-05:Series A'', date ''2024-03-05'', ''Series A'', 5, pg_catalog.now()'),
  'market_funding_rounds_key_check', 'the round type is lower case letters, digits and underscores');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, amount_usd, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', -1, pg_catalog.now()'),
  'market_funding_rounds_amount_check', 'an amount is not negative');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, amount_usd, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', 10000000000001, pg_catalog.now()'),
  'market_funding_rounds_amount_check', 'or over 10^13');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, observed_at',
  '''2999-01-01:seed'', date ''2999-01-01'', ''seed'', pg_catalog.now()'),
  'market_funding_rounds_announced_check', 'a round is not announced after tomorrow');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, observed_at',
  '''1899-12-31:seed'', date ''1899-12-31'', ''seed'', pg_catalog.now()'),
  'market_funding_rounds_announced_check', 'or before 1900');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, lead_investors, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', array[null, ''Firm'']::text[], pg_catalog.now()'),
  'market_funding_rounds_investors_check', 'a lead investor list has no null name');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, lead_investors, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', array['' Firm'']::text[], pg_catalog.now()'),
  'market_funding_rounds_investors_check', 'or an untrimmed one');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, lead_investors, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', (select pg_catalog.array_agg(''Firm '' || n)
    from pg_catalog.generate_series(1, 11) as n), pg_catalog.now()'),
  'market_funding_rounds_investors_check', 'or one of eleven');
select is(pg_temp.obs('market_funding_rounds',
  'round_key, announced_on, round_type, lead_investors, observed_at',
  '''2024-03-05:seed'', date ''2024-03-05'', ''seed'', ''{}''::text[], pg_catalog.now()'),
  'ok', 'an empty list is a list');
set local role provena_migrator;
select is(private.market_lead_investors_are_valid(array[pg_catalog.repeat('x', 200)]), true,
  'a name of 200 characters is a name');
select is(private.market_lead_investors_are_valid(array[pg_catalog.repeat('x', 201)]), false,
  'one of 201 is not');
select is(private.market_lead_investors_are_valid(array['']), false, 'nor is an empty one');
select is(private.market_lead_investors_are_valid(null), false, 'and null is not a list');
reset role;

select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2025-03-01'', date ''2025-03-28'', 12, pg_catalog.now()'),
  'ok', 'a team point is accepted');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''astrology'', ''Sales'', date ''2025-03-01'', date ''2025-03-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_function_check', 'the function is from the closed list');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', '' Sales'', date ''2025-03-01'', date ''2025-03-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_label_check', 'a label is trimmed');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', pg_catalog.repeat(''x'', 101), date ''2025-03-01'', date ''2025-03-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_label_check', 'and at most 100 characters');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2025-03-02'', date ''2025-03-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_month_check', 'a month starts on its first day');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''1999-12-01'', date ''1999-12-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_month_check', 'and is not before 2000');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2999-01-01'', date ''2999-01-28'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_month_check', 'or after the month it was recorded');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2025-03-01'', date ''2025-04-01'', 12, pg_catalog.now()'),
  'market_company_function_headcount_points_observed_check', 'the day is in its month');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2025-03-01'', date ''2025-03-28'', -1, pg_catalog.now()'),
  'market_company_function_headcount_points_headcount_check', 'a headcount is not negative');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''sales'', ''Sales'', date ''2025-03-01'', date ''2025-03-28'', 10000001, pg_catalog.now()'),
  'market_company_function_headcount_points_headcount_check', 'or over ten million');
select is(pg_temp.obs('market_company_function_headcount_points',
  'function_key, provider_label, period_month, observed_on, headcount, observed_at',
  '''other'', ''Pottery'', date ''2025-03-01'', date ''2025-03-31'', 3, pg_catalog.now()'),
  'ok', 'a label no function matches is kept under other');
select is(pg_temp.obs('market_company_open_jobs_points',
  'period_month, observed_on, open_jobs, observed_at',
  'date ''2025-03-01'', date ''2025-03-28'', 11, pg_catalog.now()'),
  'ok', 'an open jobs point is accepted');
select is(pg_temp.obs('market_company_open_jobs_points',
  'period_month, observed_on, open_jobs, observed_at',
  'date ''2025-03-01'', date ''2025-03-28'', -1, pg_catalog.now()'),
  'market_company_open_jobs_points_jobs_check', 'a count of jobs is not negative');
select is(pg_temp.obs('market_company_open_jobs_points',
  'period_month, observed_on, open_jobs, observed_at',
  'date ''2025-03-15'', date ''2025-03-28'', 1, pg_catalog.now()'),
  'market_company_open_jobs_points_month_check', 'its month starts on the first');
select is(pg_temp.obs('market_company_open_jobs_points',
  'period_month, observed_on, open_jobs, observed_at',
  'date ''2025-03-01'', date ''2025-02-28'', 1, pg_catalog.now()'),
  'market_company_open_jobs_points_observed_check', 'and its day is in the month');

select pg_temp.x(pg_catalog.format($q$insert into app.market_funding_rounds (market_company_id, fetch_id,
    provider, round_key, announced_on, round_type, amount_usd, observed_at)
  select fetch_row.market_company_id, fetch_row.id, 'crust', '2024-03-05:immut', date '2024-03-05',
    'immut', 1, pg_catalog.now()
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.id = %L$q$, pg_temp.tid(501)));
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_function_headcount_points (
    market_company_id, fetch_id, provider, function_key, provider_label, period_month, observed_on,
    headcount, observed_at)
  select fetch_row.market_company_id, fetch_row.id, 'crust', 'sales', 'Immut', date '2025-03-01',
    date '2025-03-02', 1, pg_catalog.now()
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.id = %L$q$, pg_temp.tid(501)));
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_open_jobs_points (market_company_id,
    fetch_id, provider, period_month, observed_on, open_jobs, observed_at)
  select fetch_row.market_company_id, fetch_row.id, 'crust', date '2025-03-01', date '2025-03-02', 7,
    pg_catalog.now()
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.id = %L$q$, pg_temp.tid(501)));
select is(pg_temp.trap($q$update app.market_funding_rounds set amount_usd = 2
  where round_key = '2024-03-05:immut'$q$), '55000', 'a round cannot be updated');
select is(pg_temp.trap($q$delete from app.market_funding_rounds where round_key = '2024-03-05:immut'$q$),
  '55000', 'or deleted');
select is(pg_temp.trap($q$update app.market_company_function_headcount_points set headcount = 2
  where provider_label = 'Immut'$q$), '55000', 'a team point cannot be updated');
select is(pg_temp.trap($q$delete from app.market_company_function_headcount_points
  where provider_label = 'Immut'$q$), '55000', 'or deleted');
select is(pg_temp.trap($q$update app.market_company_open_jobs_points set open_jobs = 2
  where open_jobs = 7$q$), '55000', 'an open jobs point cannot be updated');
select is(pg_temp.trap($q$delete from app.market_company_open_jobs_points where open_jobs = 7$q$),
  '55000', 'or deleted');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.market_company_enrichment_fetches
  where id = %L$q$, pg_temp.tid(501))) like 'market\_%\_fetch\_fkey', true,
  'a fetch that an observation names cannot be deleted');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.market_companies where id = %L$q$,
  pg_temp.mc('exa-366-ck'))), 'market_company_enrichment_fetches_company_fkey',
  'and a company that has fetches cannot be deleted');

-- ---------------------------------------------------------------------------
-- Helpers that read: the Crustdata id, the block and the month
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select is((select state || ':' || coalesce(crust_company_id, '-')
  from private.market_company_enrichment_crust_id(pg_temp.mc('exa-366-t1'))), 'known:366001',
  'a company with one id is known');
select is((select state || ':' || coalesce(crust_company_id, '-')
  from private.market_company_enrichment_crust_id(pg_temp.mc('exa-366-n2'))), 'identify:-',
  'a company with none is to be identified');
select is((select state || ':' || coalesce(crust_company_id, '-')
  from private.market_company_enrichment_crust_id(pg_temp.mc('exa-366-c1'))), 'conflict:-',
  'a company whose column and identifier disagree is in conflict');
select is((select state from private.market_company_enrichment_crust_id(pg_temp.tid(999))), 'identify',
  'no company is none');
select is(private.market_company_enrichment_period(timestamptz '2026-11-30 23:59:59+00'), date '2026-11-01',
  'the period is the UTC month');
select is(private.market_company_enrichment_period(timestamptz '2026-12-01 00:30:00+01'), date '2026-11-01',
  'in UTC, whatever offset the instant carries');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-b1'), pg_catalog.now(), 90), true,
  'a company enriched this month is blocked');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-r1'), pg_catalog.now(), 90), false,
  'a company refused this month is not');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-d1'), pg_catalog.now(), 90), true,
  'a dormant company is');
select is(private.market_company_enrichment_is_blocked(pg_temp.tid(999), pg_catalog.now(), 90), true,
  'and so is none');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-nf1'), pg_catalog.now(), 90), true,
  'a company not found 89 days ago is, with 90 days to wait');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-nf1'), pg_catalog.now(), 30), false,
  'and is not with 30');
select is(private.market_company_enrichment_is_blocked(pg_temp.mc('exa-366-nf2'), pg_catalog.now(), 90), false,
  'one not found 91 days ago is not');
reset role;

-- ---------------------------------------------------------------------------
-- The claim: its order, its bounds and the identity of each company
-- ---------------------------------------------------------------------------

select is(pg_temp.claim(20) ->> 'outcome', 'claimed', 'the claim names companies');
select is(pg_temp.claim(20) ->> 'interrupted_count', '0', 'and interrupted none');
select is((select pg_catalog.string_agg(element ->> 'band', ',' order by position)
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20) -> 'companies')
    with ordinality as item(element, position)),
  'role_target,never_enriched,never_enriched,never_enriched,never_enriched,never_enriched,never_enriched,'
  || 'oldest,oldest',
  'a Role''s target comes first, then the companies never enriched, then the rest');
select is((select pg_catalog.string_agg(exa.exa_company_id, ',' order by item.position)
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20) -> 'companies')
    with ordinality as item(element, position)
  join app.market_companies as exa on exa.id = (item.element ->> 'marketCompanyId')::uuid
  where item.position in (1, 6, 7, 8, 9)),
  'exa-366-t1,exa-366-nf2,exa-366-n3,exa-366-o1,exa-366-o2',
  'those with an earlier attempt come after those with none, the oldest attempt first');
select is((select pg_catalog.array_agg((item.element ->> 'marketCompanyId')::uuid order by item.position)
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20) -> 'companies')
    with ordinality as item(element, position) where item.position between 2 and 5),
  (select pg_catalog.array_agg(company_row.id order by company_row.id)
    from app.market_companies as company_row
    where company_row.exa_company_id in ('exa-366-n1', 'exa-366-n2', 'exa-366-c1', 'exa-366-r1')),
  'companies with no attempt follow in order of id, and a refused call is no attempt');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20) -> 'companies') as item(element)
  join app.market_companies as company_row on company_row.id = (item.element ->> 'marketCompanyId')::uuid
  where company_row.exa_company_id in ('exa-366-d1', 'exa-366-b1', 'exa-366-nf1')), 0,
  'a dormant company, one enriched this month and one not found 89 days ago are not named');
select is((select pg_catalog.string_agg(company_row.exa_company_id || '=' || (item.element ->> 'identity')
    || ':' || coalesce(item.element ->> 'crustCompanyId', '-'), ',' order by company_row.exa_company_id)
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20) -> 'companies') as item(element)
  join app.market_companies as company_row on company_row.id = (item.element ->> 'marketCompanyId')::uuid
  where company_row.exa_company_id in ('exa-366-t1', 'exa-366-n1', 'exa-366-c1')),
  'exa-366-c1=conflict:-,exa-366-n1=identify:-,exa-366-t1=known:366001',
  'each company comes with the state of its Crustdata id, and the id when it is known');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.claim(1) -> 'companies' -> 0) as key_row(key)),
  'band,crustCompanyId,identity,marketCompanyId',
  'a company is named by ids and states only, never by name or domain');
select is(pg_temp.claim(1) -> 'companies' -> 0 ->> 'band', 'role_target', 'a limit of one names the first');
select is(pg_catalog.jsonb_array_length(pg_temp.claim(3) -> 'companies'), 3, 'a limit of three names three');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.claim(20,
    array[pg_temp.mc('exa-366-t1'), pg_temp.mc('exa-366-n1')]) -> 'companies') as item(element)
  where (item.element ->> 'marketCompanyId')::uuid in (pg_temp.mc('exa-366-t1'), pg_temp.mc('exa-366-n1'))),
  0, 'a company in the excluded list is not named');
select is(pg_catalog.jsonb_array_length(pg_temp.claim(20,
    array[pg_temp.mc('exa-366-t1'), pg_temp.mc('exa-366-n1')]) -> 'companies'), 7,
  'and the others still are');
select is(pg_temp.claim(0) ->> 'outcome', 'invalid_request', 'a limit of zero is invalid');
select is(pg_temp.claim(21) ->> 'outcome', 'invalid_request', 'a limit of 21 is invalid');
select is(pg_temp.claim(null) ->> 'outcome', 'invalid_request', 'no limit is invalid');
select is(pg_temp.claim(1, array[pg_temp.mc('exa-366-t1'), null]::uuid[]) ->> 'outcome', 'invalid_request',
  'a null id in the excluded list is invalid');
select is(pg_temp.claim(1, (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 1001))) ->> 'outcome', 'invalid_request',
  'more than a thousand excluded ids are invalid');
select is(pg_temp.claim(1, (select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 1000))) ->> 'outcome', 'claimed', 'a thousand are not');
select is(pg_temp.claim(20, (select pg_catalog.array_agg(company_row.id)
    from app.market_companies as company_row where company_row.exa_company_id like 'exa-366-%'))
  ->> 'outcome', 'empty', 'with every company excluded the claim is empty');
select is(pg_temp.claim(20, (select pg_catalog.array_agg(company_row.id)
    from app.market_companies as company_row where company_row.exa_company_id like 'exa-366-%'))
  -> 'companies', '[]'::jsonb, 'and names none');
select is((select pg_catalog.string_agg(pg_catalog.jsonb_typeof(pg_temp.claim(1) -> key_name), ',' order by key_name)
  from (values ('companies'), ('interrupted_count'), ('outcome')) as keys(key_name)),
  'array,number,string', 'a claim answers its outcome, its count and its companies');

-- ---------------------------------------------------------------------------
-- The begin door
-- ---------------------------------------------------------------------------

select pg_temp.mkco('exa-366-e1', '366201');
select is(pg_temp.save('{"company_enrichment_daily_limit_micro_usd": 500000000}'), 'unchanged',
  'the daily limit is at its top for the stories that follow');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'admitted',
  'a paid call is admitted for a company with a Crustdata id');
select is(pg_temp.fcount('exa-366-e1'), 1, 'it wrote one fetch row');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1'))), 'dispatching|-|-|-|-|-|-|-|-|-',
  'dispatching, with nothing else known');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.stage || '|' || fetch_row.crust_company_id
    || '|' || fetch_row.reserved_micro_usd || '|' || fetch_row.credit_price_micro_usd || '|'
    || (fetch_row.period_month = private.market_company_enrichment_period(pg_catalog.now()))::text
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.market_company_id = %L$q$,
  pg_temp.mc('exa-366-e1'))), 'enrich|366201|600000|300000|true',
  'for this month, with the reserve and the credit price fixed');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1'))),
  'reserved|600000|-|-|company_enrichment|true',
  'and one company_enrichment reservation of $0.60 held under the key of the fetch');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'not_eligible',
  'a second begin of the month is not eligible');
select is(pg_temp.fcount('exa-366-e1'), 1, 'and writes no second fetch');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
    where idempotency_key like 'market-company-enrichment:%'), 1, 'and holds no second reservation');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1')), 'refused', 'provider_rate_limited') ->> 'outcome',
  'recorded', 'a refusal is recorded');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'admitted',
  'a company whose call was refused is admitted again the same month');
select is(pg_temp.fcount('exa-366-e1'), 2, 'with a new fetch row');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1') and status = 'dispatching'),
  'not_sent', 'provider_not_configured') ->> 'outcome', 'recorded', 'a call that never left is recorded');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'admitted',
  'and the company is admitted again');
select is(pg_temp.rec(pg_temp.fid(pg_temp.admit('exa-366-e1', 'enrich', '366201')), 'completed') ->> 'outcome',
  'invalid_request', 'a completed call needs its payload');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1') and status = 'dispatching'),
  'completed', null, 2000, null, pg_temp.pay()) ->> 'outcome', 'recorded', 'a completed call is recorded');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'not_eligible',
  'a company enriched this month is not admitted again');
select is((select pg_catalog.count(*)::integer from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-e1')), 3,
  'its three attempts are on the ledger, two of them unpaid');
select pg_temp.shift('exa-366-e1');
select is(pg_temp.admit('exa-366-e1', 'enrich', '366201') ->> 'outcome', 'admitted',
  'the next month the company is admitted again');

-- failed, ambiguous and interrupted block the month, and the month after they do not
select pg_temp.mkco('exa-366-e2', '366202');
select pg_temp.mkco('exa-366-e3', '366203');
select pg_temp.mkco('exa-366-e4', '366204');
select is(pg_temp.rec(pg_temp.fid(pg_temp.admit('exa-366-e2', 'enrich', '366202')), 'failed',
  'provider_unavailable', 100) ->> 'outcome', 'recorded', 'a failed call is recorded');
select is(pg_temp.admit('exa-366-e2', 'enrich', '366202') ->> 'outcome', 'not_eligible',
  'and blocks the month');
select is(pg_temp.rec(pg_temp.fid(pg_temp.admit('exa-366-e3', 'enrich', '366203')), 'ambiguous',
  'provider_timeout') ->> 'outcome', 'recorded', 'an ambiguous call is recorded');
select is(pg_temp.admit('exa-366-e3', 'enrich', '366203') ->> 'outcome', 'not_eligible',
  'and blocks the month');
select pg_temp.shift('exa-366-e2');
select pg_temp.shift('exa-366-e3');
select is(pg_temp.admit('exa-366-e2', 'enrich', '366202') ->> 'outcome', 'admitted',
  'a failed call is retried next month');
select is(pg_temp.admit('exa-366-e3', 'enrich', '366203') ->> 'outcome', 'admitted',
  'and so is an ambiguous one');

-- a company that was not found waits the retry days
select pg_temp.mkco('exa-366-e5', '366205');
select is(pg_temp.rec(pg_temp.fid(pg_temp.admit('exa-366-e5', 'enrich', '366205')), 'not_found', null, 0)
  ->> 'outcome', 'recorded', 'a company Crustdata does not know is recorded not found');
select is(pg_temp.admit('exa-366-e5', 'enrich', '366205') ->> 'outcome', 'not_eligible',
  'and is not admitted again that month');
select pg_temp.shift('exa-366-e5', 3);
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set settled_at = pg_catalog.now() - interval '89 days' where market_company_id = %L$q$,
  pg_temp.mc('exa-366-e5')));
select is(pg_temp.admit('exa-366-e5', 'enrich', '366205') ->> 'outcome', 'not_eligible',
  'it is still not admitted 89 days after, even in another month');
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set settled_at = pg_catalog.now() - interval '91 days' where market_company_id = %L$q$,
  pg_temp.mc('exa-366-e5')));
select is(pg_temp.admit('exa-366-e5', 'enrich', '366205') ->> 'outcome', 'admitted',
  'and is admitted 91 days after');

-- the cap
select pg_temp.mkco('exa-366-e6', '366206');
select pg_temp.x($q$select private.ensure_talent_intelligence_spend_day(
  pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))$q$);
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row
  set spent_micro_usd = day_row.daily_cap_micro_usd - day_row.held_micro_usd - 599999
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
    pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.admit('exa-366-e6', 'enrich', '366206') ->> 'outcome', 'cap_reached',
  'a call that does not fit under the day''s cap answers cap_reached');
select is(pg_temp.fcount('exa-366-e6'), 0, 'and writes no fetch row');
select is(pg_temp.q($q$select next_allowed_at::text from app.crust_token_rate_gate where singleton$q$),
  '-infinity', 'and takes no pacing slot, which the open pacing still shows');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
    where idempotency_key like 'market-company-enrichment:%'
      and idempotency_key not in (select 'market-company-enrichment:' || id::text
        from app.market_company_enrichment_fetches)), 0, 'and holds no reservation for it');
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row
  set spent_micro_usd = day_row.daily_cap_micro_usd - day_row.held_micro_usd - 600000
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
    pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.admit('exa-366-e6', 'enrich', '366206') ->> 'outcome', 'admitted',
  'a call that fits to the last cent is admitted');
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row
  set spent_micro_usd = 0 where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
    pg_catalog.transaction_timestamp()))$q$);

-- the daily share, counted from what is held and what is settled
select pg_temp.mkco('exa-366-s1', '366301');
select pg_temp.mkco('exa-366-s2', '366302');
select pg_temp.mkco('exa-366-s3', '366303');
select is(pg_temp.save('{"company_enrichment_daily_limit_micro_usd": 0}'), 'changed',
  'enrichment is paused by a daily limit of zero');
select is(pg_temp.admit('exa-366-s1', 'enrich', '366301') ->> 'outcome', 'daily_limit_reached',
  'and a call answers daily_limit_reached');
select is(pg_temp.fcount('exa-366-s1'), 0, 'writing nothing');
select is(pg_temp.q($q$select next_allowed_at::text from app.crust_token_rate_gate where singleton$q$),
  '-infinity', 'and takes no pacing slot');
select is(pg_temp.save('{"company_enrichment_daily_limit_micro_usd": 99999999999}'), 'invalid_request',
  'a limit is held to its bound');
create function pg_temp.share() returns bigint language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.settled_micro_usd else 0 end), 0)::text
    from app.talent_intelligence_spend_reservations as reservation_row
    join app.talent_intelligence_spend_days as day_row on day_row.id = reservation_row.spend_day_id
    where reservation_row.purpose = 'company_enrichment'
      and day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()))$q$)::bigint
$function$;
grant execute on function pg_temp.share() to public;
select is(pg_temp.save(pg_catalog.format('{"company_enrichment_daily_limit_micro_usd": %s}',
    pg_temp.share() + 1500000)), 'changed',
  'the limit is set to what enrichment holds and has spent today plus $1.50');
select is(pg_temp.admit('exa-366-s1', 'enrich', '366301') ->> 'outcome', 'admitted',
  'the first $0.60 call is admitted');
select is(pg_temp.admit('exa-366-s2', 'enrich', '366302') ->> 'outcome', 'admitted',
  'and the second, to $1.20');
select is(pg_temp.admit('exa-366-s3', 'enrich', '366303') ->> 'outcome', 'daily_limit_reached',
  'the third would take the day to $1.80, over the share');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-s1')), 'completed', null, 1000, null, pg_temp.pay())
  ->> 'outcome', 'recorded', 'a call settled at $0.30, below its reserve, frees what it did not spend');
select is(pg_temp.admit('exa-366-s3', 'enrich', '366303') ->> 'outcome', 'admitted',
  'so the third fits at $0.30 and $0.60 held and $0.60 more: the share counts what was settled, not what was held');
select is(pg_temp.save('{"company_enrichment_daily_limit_micro_usd": 500000000}'), 'changed',
  'the limit is set back to its top');

-- the pacing
select pg_temp.mkco('exa-366-p1', '366401');
select pg_temp.x($q$insert into app.crust_token_rate_gate (singleton) values (true)
  on conflict (singleton) do nothing$q$);
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = pg_catalog.now() + interval '1 hour'
  where singleton$q$);
select is(pg_temp.admit('exa-366-p1', 'enrich', '366401', false) ->> 'outcome', 'waiting',
  'a call is not admitted while the account''s pacing is in a cooldown');
select is(pg_temp.admit('exa-366-p1', 'enrich', '366401', false) ->> 'next_eligible_at' is not null, true,
  'and the answer says when');
select is(pg_temp.fcount('exa-366-p1'), 0, 'it wrote no fetch row');
select is(pg_temp.admit('exa-366-p1', 'enrich', '366401') ->> 'outcome', 'admitted',
  'with the pacing open the call is admitted');
select is(pg_temp.admit('exa-366-p1', 'enrich', '366401', false) ->> 'outcome', 'not_eligible',
  'eligibility is answered before the pacing is');
select pg_temp.mkco('exa-366-p2', '366402');
select is(pg_temp.admit('exa-366-p2', 'enrich', '366402', false) ->> 'outcome', 'waiting',
  'a second call right after one is paced, 15 a minute');

-- identity and the other refusals
select pg_temp.mkco('exa-366-i2', '366407');
select is(pg_temp.admit('exa-366-i2', 'identify') ->> 'outcome', 'identity_changed',
  'an identify for a company that has an id is refused');
select pg_temp.mkco('exa-366-i0');
select is(pg_temp.admit('exa-366-i0', 'enrich', '366999') ->> 'outcome', 'identity_changed',
  'a paid call for a company with no id is refused');
select is(pg_temp.admit('exa-366-t1', 'enrich', '366998') ->> 'outcome', 'identity_changed',
  'and one whose id is not the company''s');
select is(pg_temp.admit('exa-366-c1', 'enrich', '366005') ->> 'outcome', 'identity_changed',
  'and one for a company whose ids disagree');
select is(pg_temp.admit('exa-366-d1', 'enrich', '366012') ->> 'outcome', 'not_eligible',
  'a dormant company is not eligible');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_company_enrichment(%L, 'enrich',
  '366001')$q$, pg_temp.tid(999))) ->> 'outcome', 'not_found', 'a company that does not exist is not found');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_company_enrichment(%L, 'other',
  null)$q$, pg_temp.mc('exa-366-t1'))) ->> 'outcome', 'invalid_request', 'an unknown stage is invalid');
select is(pg_temp.admit('exa-366-t1', 'enrich', null) ->> 'outcome', 'invalid_request',
  'a paid call needs its id');
select is(pg_temp.admit('exa-366-t1', 'enrich', '0123') ->> 'outcome', 'invalid_request',
  'which is digits without a leading zero');
select is(pg_temp.admit('exa-366-n1', 'identify', '366001') ->> 'outcome', 'invalid_request',
  'an identify takes no id');
select is(pg_temp.wj($q$select * from private.begin_market_company_enrichment(null, 'identify', null)$q$)
  ->> 'outcome', 'invalid_request', 'and a company');
select pg_temp.mkco('exa-366-i1');
select is(pg_temp.admit('exa-366-i1', 'identify') ->> 'outcome', 'admitted',
  'an identify is admitted for a company with no id');
select is(pg_temp.admit('exa-366-i1', 'identify') ->> 'company_name', 'Name of exa-366-i1',
  'with the company''s name');
select is(pg_temp.admit('exa-366-i1', 'identify') ->> 'company_domain', 'exa-366-i1.example.test',
  'and its domain');
select is(pg_temp.fcount('exa-366-i1'), 0, 'and writes nothing');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.admit('exa-366-i1', 'identify')) as key_row(key)),
  'company_domain,company_name,crust_company_id,fetch_id,next_eligible_at,outcome',
  'the answer has the six fields');

-- ---------------------------------------------------------------------------
-- The identity door
-- ---------------------------------------------------------------------------

select pg_temp.mkco('exa-366-n4');
select is(pg_temp.ident('exa-366-n4', 'resolved', '366501', 0.91, array['Fintech', 'Payments']), 'identified',
  'a confident match is identified');
select is(pg_temp.q(pg_catalog.format($q$select company_row.crust_company_id || '|'
    || company_row.crust_match_confidence || '|' || company_row.industries::text || '|'
    || company_row.lock_version
  from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.mc('exa-366-n4'))),
  '366501|0.910|{Fintech,Payments}|1', 'it stores the id, the confidence and the industries');
select is(pg_temp.q(pg_catalog.format($q$select identifier_row.source from app.market_company_identifiers
  as identifier_row where identifier_row.market_company_id = %L and identifier_row.kind = 'crust_id'
    and identifier_row.value = '366501'$q$, pg_temp.mc('exa-366-n4'))), 'market_row',
  'and the tracking trigger attaches the identifier');
select is(pg_temp.fcount('exa-366-n4'), 0, 'a resolved company has no identify row');
select is(pg_temp.ident('exa-366-n4', 'resolved', '366501', 0.5, array['Other']), 'identified',
  'the same id again changes nothing');
select is(pg_temp.q(pg_catalog.format($q$select company_row.crust_match_confidence || '|'
    || company_row.industries::text || '|' || company_row.lock_version from app.market_companies
    as company_row where company_row.id = %L$q$, pg_temp.mc('exa-366-n4'))), '0.910|{Fintech,Payments}|1',
  'neither the confidence, the industries nor the version');
select is(pg_temp.admit('exa-366-n4', 'enrich', '366501') ->> 'outcome', 'admitted',
  'a company identified now has an id the paid call can use');

select pg_temp.mkco('exa-366-n5');
select pg_temp.x(pg_catalog.format($q$update app.market_companies set industries = array['Gaming']
  where id = %L$q$, pg_temp.mc('exa-366-n5')));
select is(pg_temp.ident('exa-366-n5', 'resolved', '366502', 0.85, array['Fintech']), 'identified',
  'a company with industries is identified');
select is(pg_temp.q(pg_catalog.format($q$select company_row.industries::text from app.market_companies
  as company_row where company_row.id = %L$q$, pg_temp.mc('exa-366-n5'))), '{Gaming}',
  'and keeps the industries it has');

select is(pg_temp.ident('exa-366-t1', 'resolved', '366999', 0.9, '{}'::text[]), 'conflict',
  'a company that holds another id is in conflict');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.stage || '|' || fetch_row.status || '|'
    || fetch_row.result_code from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.market_company_id = %L$q$, pg_temp.mc('exa-366-t1'))),
  'identify|unresolved|identity_conflict', 'and the conflict is on the ledger');
select is(pg_temp.q(pg_catalog.format($q$select company_row.crust_company_id from app.market_companies
  as company_row where company_row.id = %L$q$, pg_temp.mc('exa-366-t1'))), '366001',
  'the company keeps its id');
select is(pg_temp.ident('exa-366-t1', 'resolved', '366001', 0.9, '{}'::text[]), 'not_eligible',
  'a company in conflict this month is not eligible again');
select is(pg_temp.admit('exa-366-t1', 'enrich', '366001') ->> 'outcome', 'not_eligible',
  'and is not paid for');
select is(pg_temp.ident('exa-366-c1', 'resolved', '366007', 0.9, '{}'::text[]), 'conflict',
  'a company whose identifiers disagree is in conflict');

select pg_temp.mkco('exa-366-n6');
select is(pg_temp.ident('exa-366-n6', 'resolved', '366501', 0.9, '{}'::text[]), 'duplicate',
  'an id another company holds is a duplicate');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.status || '|' || fetch_row.result_code
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.market_company_id = %L$q$,
  pg_temp.mc('exa-366-n6'))), 'unresolved|crust_company_duplicate', 'and is on the ledger as one');
select is(pg_temp.q(pg_catalog.format($q$select coalesce(company_row.crust_company_id, '-')
  from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.mc('exa-366-n6'))), '-',
  'the company is given no id');
select pg_temp.mkco('exa-366-n7');
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_identifiers (market_company_id, kind,
    value, source) values (%L, 'crust_id', '366503', 'repair')$q$, pg_temp.mc('exa-366-n5')));
select is(pg_temp.ident('exa-366-n7', 'resolved', '366503', 0.9, '{}'::text[]), 'duplicate',
  'an id another company holds as an identifier is a duplicate too');

select pg_temp.mkco('exa-366-n8');
select is(pg_temp.ident('exa-366-n8', 'not_found', null, null, null, 'no_confident_match'), 'recorded',
  'no confident match is recorded');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.stage || '|' || fetch_row.status || '|'
    || fetch_row.result_code || '|' || (fetch_row.settled_at is not null)::text
  from app.market_company_enrichment_fetches as fetch_row where fetch_row.market_company_id = %L$q$,
  pg_temp.mc('exa-366-n8'))), 'identify|not_found|no_confident_match|true', 'as not found, once ended');
select is(pg_temp.admit('exa-366-n8', 'identify') ->> 'outcome', 'not_eligible',
  'the company is not asked about again');
select pg_temp.shift('exa-366-n8', 2);
select is(pg_temp.admit('exa-366-n8', 'identify') ->> 'outcome', 'not_eligible',
  'not even two months on, since it waits the retry days');
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set settled_at = pg_catalog.now() - interval '91 days' where market_company_id = %L$q$,
  pg_temp.mc('exa-366-n8')));
select is(pg_temp.admit('exa-366-n8', 'identify') ->> 'outcome', 'admitted',
  'and is after 91 days');
select pg_temp.mkco('exa-366-n9');
select is(pg_temp.ident('exa-366-n9', 'not_found', null, null, null, 'name_refused'), 'recorded',
  'a name that cannot be sent is recorded the same way');
select pg_temp.mkco('exa-366-n10');
select is(pg_temp.ident('exa-366-n10', 'unresolved', null, null, null, 'ambiguous_match'), 'recorded',
  'an ambiguous match is recorded');
select is(pg_temp.admit('exa-366-n10', 'identify') ->> 'outcome', 'not_eligible', 'it blocks the month');
select pg_temp.shift('exa-366-n10');
select is(pg_temp.admit('exa-366-n10', 'identify') ->> 'outcome', 'admitted', 'and not the next');

select is(pg_temp.ident('exa-366-n1', 'resolved', '366601', 1.5, '{}'::text[]), 'invalid_request',
  'a confidence above 1 is invalid');
select is(pg_temp.ident('exa-366-n1', 'resolved', 'abc', 0.9, '{}'::text[]), 'invalid_request',
  'an id that is not digits is invalid');
select is(pg_temp.ident('exa-366-n1', 'resolved', '366601', 0.9, array[' Fintech']), 'invalid_request',
  'an industry that is not trimmed is invalid');
select is(pg_temp.ident('exa-366-n1', 'resolved', '366601', 0.9, (select pg_catalog.array_agg('I' || n)
  from pg_catalog.generate_series(1, 11) as n)), 'invalid_request', 'eleven industries are invalid');
select is(pg_temp.ident('exa-366-n1', 'resolved', '366601', 0.9, null, null), 'invalid_request',
  'a resolved answer needs its industries');
select is(pg_temp.ident('exa-366-n1', 'resolved', '366601', 0.9, '{}'::text[], 'no_confident_match'),
  'invalid_request', 'and no reason');
select is(pg_temp.ident('exa-366-n1', 'not_found', null, null, null, 'ambiguous_match'), 'invalid_request',
  'not found takes a reason of its own');
select is(pg_temp.ident('exa-366-n1', 'not_found', '366601', null, null, 'no_confident_match'),
  'invalid_request', 'and no id');
select is(pg_temp.ident('exa-366-n1', 'unresolved', null, null, null, 'no_confident_match'), 'invalid_request',
  'unresolved takes ambiguous_match or identity_conflict only');
select pg_temp.mkco('exa-366-n11', '366511');
select pg_temp.x(pg_catalog.format($q$insert into app.market_company_identifiers (market_company_id, kind,
    value, source) values (%L, 'crust_id', '366512', 'repair')$q$, pg_temp.mc('exa-366-n11')));
select is(pg_temp.ident('exa-366-n11', 'unresolved', null, null, null, 'identity_conflict'), 'recorded',
  'a company the claim reported in conflict is recorded as such');
select is(pg_temp.q(pg_catalog.format($q$select fetch_row.stage || '|' || fetch_row.status || '|'
    || fetch_row.result_code from app.market_company_enrichment_fetches as fetch_row
  where fetch_row.market_company_id = %L$q$, pg_temp.mc('exa-366-n11'))),
  'identify|unresolved|identity_conflict', 'and the conflict blocks its month');
select is(pg_temp.ident('exa-366-n11', 'unresolved', null, null, null, 'identity_conflict'), 'not_eligible',
  'so it is not recorded twice');
select is(pg_temp.ident('exa-366-n1', 'failed', null, null, null, null), 'invalid_request',
  'an outcome that is not one of the three is invalid');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.record_market_company_enrichment_identity(
  %L, 'not_found', null, null, null, 'no_confident_match')$q$, pg_temp.tid(999))) ->> 'outcome',
  'not_found', 'a company that does not exist is not found');
select is(pg_temp.ident('exa-366-d1', 'not_found', null, null, null, 'no_confident_match'), 'not_eligible',
  'a dormant company is not eligible');
select is(pg_temp.fcount('exa-366-n1'), 0, 'a refused identity wrote no row');

-- ---------------------------------------------------------------------------
-- The interrupt of a call a crash left behind
-- ---------------------------------------------------------------------------

select pg_temp.mkco('exa-366-k1', '366701');
select pg_temp.mkco('exa-366-k2', '366702');
select pg_temp.mkco('exa-366-k3', '366703');
select pg_temp.save('{"crustdata_credit_price_micro_usd": 300000}');
select pg_temp.admit('exa-366-k1', 'enrich', '366701');
select pg_temp.admit('exa-366-k2', 'enrich', '366702');
select pg_temp.admit('exa-366-k3', 'enrich', '366703');
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set dispatched_at = pg_catalog.now() - interval '16 minutes' where market_company_id = %L$q$,
  pg_temp.mc('exa-366-k1')));
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set dispatched_at = pg_catalog.now() - interval '14 minutes' where market_company_id = %L$q$,
  pg_temp.mc('exa-366-k2')));
create temporary table ce_before (spent bigint, held bigint) on commit drop;
grant all on ce_before to public;
select pg_temp.x($q$insert into ce_before select day_row.spent_micro_usd, day_row.held_micro_usd
  from app.talent_intelligence_spend_days as day_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.claim(1) ->> 'interrupted_count', '1',
  'a claim interrupts the one call that has been dispatching for 16 minutes');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k1'))), 'interrupted|fetch_interrupted|-|false|600000|-|-|-|-|-',
  'it ends interrupted and is charged its reserve as an estimate');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k1'))), 'settled|600000|600000|false|company_enrichment|true',
  'its reservation is settled at the reserve, not as reported');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k2'))), 'dispatching|-|-|-|-|-|-|-|-|-',
  'a call dispatching for 14 minutes is left alone');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k2'))), 'reserved|600000|-|-|company_enrichment|true',
  'and so is its reservation');
select is((select (day_row.spent_micro_usd - before_row.spent)::text || ':'
    || (day_row.held_micro_usd - before_row.held)::text
  from app.talent_intelligence_spend_days as day_row, ce_before as before_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))),
  '600000:-600000', 'the day moved the reserve from held to spent');
select is(pg_temp.claim(1) ->> 'interrupted_count', '0', 'a second claim has nothing to interrupt');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k1')), 'completed', null, 2000, null, pg_temp.pay())
  ->> 'outcome', 'unchanged', 'a late record of an interrupted call changes nothing');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k1'))), 'settled|600000|600000|false|company_enrichment|true',
  'and settles nothing again');
select is((select (day_row.spent_micro_usd - before_row.spent)::text
  from app.talent_intelligence_spend_days as day_row, ce_before as before_row
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))),
  '600000', 'so the day was charged once');
select is(pg_temp.admit('exa-366-k1', 'enrich', '366701') ->> 'outcome', 'not_eligible',
  'an interrupted call blocks the month');
select pg_temp.shift('exa-366-k1');
select is(pg_temp.admit('exa-366-k1', 'enrich', '366701') ->> 'outcome', 'admitted',
  'and not the next');
-- a reservation that timed out is settled late
select pg_temp.x(pg_catalog.format($q$update app.market_company_enrichment_fetches
  set dispatched_at = pg_catalog.now() - interval '20 minutes' where market_company_id = %L
    and status = 'dispatching'$q$, pg_temp.mc('exa-366-k3')));
select pg_temp.x(pg_catalog.format($q$update app.talent_intelligence_spend_reservations
  set release_after = pg_catalog.now() - interval '1 minute', reserved_at = pg_catalog.now() - interval '40 minutes'
  where id = (select reservation_id from app.market_company_enrichment_fetches
    where market_company_id = %L)$q$, pg_temp.mc('exa-366-k3')));
select is(pg_temp.claim(1) ->> 'interrupted_count', '1', 'a claim interrupts a call whose hold had timed out');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-k3'))), 'interrupted|fetch_interrupted|-|false|600000|-|-|-|-|-',
  'it is charged the reserve');

-- ---------------------------------------------------------------------------
-- The record door: spend
-- ---------------------------------------------------------------------------

select pg_temp.mkco('exa-366-r2', '366801');
select pg_temp.mkco('exa-366-r3', '366802');
select pg_temp.mkco('exa-366-r4', '366803');
select pg_temp.mkco('exa-366-r5', '366804');
select pg_temp.mkco('exa-366-r6', '366805');
select pg_temp.mkco('exa-366-r7', '366806');
select pg_temp.mkco('exa-366-r8', '366807');

select pg_temp.admit('exa-366-r2', 'enrich', '366801');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r2')), 'completed', null, 2000, null, pg_temp.pay(
      '[]', '[]', '[]', 3)) ->> 'rows_added', '0', 'a completed call with nothing in it adds no row');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r2'))), 'completed|-|2000|true|600000|stored|stored|stored|0|3',
  'it prices two credits at $0.30 and keeps the statuses and what was dropped');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r2'))), 'settled|600000|600000|true|company_enrichment|true',
  'and settles the reservation as reported');

select pg_temp.admit('exa-366-r3', 'enrich', '366802');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r3')), 'completed', null, null, null, pg_temp.pay());
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r3'))), 'completed|-|-|false|600000|stored|stored|stored|0|0',
  'a completed call that reported no credits is charged the reserve, as an estimate');

select pg_temp.admit('exa-366-r4', 'enrich', '366803');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r4')), 'refused', 'provider_rate_limited');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r4'))), 'refused|provider_rate_limited|-|-|0|-|-|-|-|-',
  'a refusal costs nothing');
select is(pg_temp.rsv((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r4'))), 'not_sent|600000|0|false|company_enrichment|true',
  'and gives the reservation back');

select pg_temp.admit('exa-366-r5', 'enrich', '366804');
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = null where singleton$q$);
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r5')), 'refused', 'provider_rate_limited', null, 120000)
  ->> 'outcome', 'recorded', 'a refusal with a retry-after is recorded');
select is(pg_temp.q($q$select (cooldown_until > pg_catalog.clock_timestamp() + interval '100 seconds'
    and cooldown_until < pg_catalog.clock_timestamp() + interval '130 seconds')::text
  from app.crust_token_rate_gate where singleton$q$), 'true',
  'and sets the cooldown of the account''s pacing');
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = null where singleton$q$);

select pg_temp.admit('exa-366-r6', 'enrich', '366805');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r6')), 'failed', 'provider_unavailable') ->> 'outcome',
  'invalid_request', 'a failure that reports no charge is invalid');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r6')), 'failed', 'provider_unavailable', 1500) ->> 'outcome',
  'recorded', 'a failure with its credits is recorded');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r6'))),
  'failed|provider_unavailable|1500|true|450000|-|-|-|-|-', 'at the credits it reported');

select pg_temp.admit('exa-366-r7', 'enrich', '366806');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r7')), 'ambiguous', 'provider_response_malformed');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r7'))),
  'ambiguous|provider_response_malformed|-|false|600000|-|-|-|-|-',
  'an answer nobody could read is charged the reserve as an estimate');

select pg_temp.admit('exa-366-r8', 'enrich', '366807');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r8')), 'not_found', null, 0);
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r8'))), 'not_found|-|0|true|0|-|-|-|-|-',
  'a company Crustdata does not know is recorded with its reported cost');

-- the credit price is fixed when the call is admitted, and a cost is rounded up
select pg_temp.mkco('exa-366-r9', '366808');
select pg_temp.mkco('exa-366-r10', '366809');
select pg_temp.admit('exa-366-r9', 'enrich', '366808');
select is(pg_temp.save('{"crustdata_credit_price_micro_usd": 333333}'), 'changed', 'the credit price changes');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r9')), 'completed', null, 1500, null, pg_temp.pay());
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r9'))), 'completed|-|1500|true|450000|stored|stored|stored|0|0',
  'a call in flight is priced at the price it was admitted at');
select pg_temp.admit('exa-366-r10', 'enrich', '366809');
select pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r10')), 'completed', null, 1500, null, pg_temp.pay());
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-r10'))), 'completed|-|1500|true|500000|stored|stored|stored|0|0',
  'a call admitted after is priced at the new one, rounded up to the next millionth of a dollar');
select is(pg_temp.save('{"crustdata_credit_price_micro_usd": 300000}'), 'changed', 'the price is put back');

-- the record door's refusals
select is(pg_temp.rec(null, 'completed', null, 1, null, pg_temp.pay()) ->> 'outcome', 'invalid_request',
  'a record needs a fetch');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', null, 1, null, pg_temp.pay()) ->> 'outcome', 'not_found',
  'a fetch that does not exist is not found');
select is(pg_temp.rec(pg_temp.tid(999), 'weird', null, 1, null, null) ->> 'outcome', 'invalid_request',
  'an outcome of the six');
select is(pg_temp.rec(pg_temp.tid(999), 'refused', 'made up') ->> 'outcome', 'invalid_request',
  'a code of the closed list');
select is(pg_temp.rec(pg_temp.tid(999), 'refused', null) ->> 'outcome', 'invalid_request',
  'a refusal has its code');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', 'provider_timeout', 1, null, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'a completed call has no code');
select is(pg_temp.rec(pg_temp.tid(999), 'not_found', null, 1, null, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'and a missing company has no payload');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', null, 1000001, null, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'credits are at most a thousand');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', null, -1, null, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'and not negative');
select is(pg_temp.rec(pg_temp.tid(999), 'refused', 'provider_timeout', 5) ->> 'outcome', 'invalid_request',
  'a refusal reports no credits');
select is(pg_temp.rec(pg_temp.tid(999), 'not_sent', null, 5) ->> 'outcome', 'invalid_request',
  'and nor does a call never sent');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', null, 1, 5, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'only a refusal has a retry-after');
select is(pg_temp.rec(pg_temp.tid(999), 'refused', 'provider_timeout', null, 86400251) ->> 'outcome',
  'invalid_request', 'which is at most a day');
select is(pg_temp.rec(pg_temp.tid(999), 'completed', null, 1, null, '[]'::jsonb) ->> 'outcome',
  'invalid_request', 'a payload is an object');
select is(pg_temp.rec(pg_temp.tid(999), 'refused', 'provider_timeout', null, null, pg_temp.pay()) ->> 'outcome',
  'invalid_request', 'and only a completed call has one');

-- an identify row is not a call
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-n8') and stage = 'identify' limit 1),
  'refused', 'provider_timeout') ->> 'outcome', 'not_found', 'a record names a paid call, not an identify row');

-- ---------------------------------------------------------------------------
-- The record door: what a completed call stores
-- ---------------------------------------------------------------------------

select pg_temp.mkco('exa-366-h1', '366901');
select pg_temp.admit('exa-366-h1', 'enrich', '366901');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-h1')), 'completed', null, 2000, null, pg_temp.pay(
      pg_catalog.jsonb_build_array(
        pg_temp.rnd('2023-01-10', 'series_a', 5000000),
        pg_temp.rnd('2025-06-01', 'series_b', 30000000, pg_catalog.jsonb_build_array('Firm One', 'Firm Two'))),
      pg_catalog.jsonb_build_array(
        pg_temp.fnp('sales', 'Sales', 3, 10), pg_temp.fnp('sales', 'Sales', 2, 12),
        pg_temp.fnp('other', 'Pottery', 2, 3)),
      pg_catalog.jsonb_build_array(pg_temp.job(3, 11), pg_temp.job(2, 14)), 2))
  ->> 'rows_added', '7', 'a full answer adds two rounds, three team points and two months of open jobs');
select is(pg_temp.frow((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-h1'))), 'completed|-|2000|true|600000|stored|stored|stored|7|2',
  'and the ledger says so');
select is((select pg_catalog.string_agg(round_row.round_key || '=' || coalesce(round_row.amount_usd::text, '-')
    || '=' || coalesce(round_row.lead_investors::text, '-'), ',' order by round_row.round_key)
  from app.market_funding_rounds as round_row where round_row.market_company_id = pg_temp.mc('exa-366-h1')),
  '2023-01-10:series_a=5000000=-,2025-06-01:series_b=30000000={"Firm One","Firm Two"}',
  'a round with no proven lead is stored with an unknown lead, and one with firms keeps them');
select is((select pg_catalog.string_agg(point_row.function_key || '=' || point_row.provider_label || '='
    || point_row.period_month || '=' || point_row.headcount, ',' order by point_row.provider_label,
    point_row.period_month)
  from app.market_company_function_headcount_points as point_row
  where point_row.market_company_id = pg_temp.mc('exa-366-h1')),
  'other=Pottery=' || pg_temp.mon(2) || '=3,sales=Sales=' || pg_temp.mon(3) || '=10,sales=Sales='
  || pg_temp.mon(2) || '=12',
  'a team that no function matches is kept under other with its own name');
select is((select pg_catalog.string_agg(point_row.period_month || '=' || point_row.open_jobs, ',' order by point_row.period_month)
  from app.market_company_open_jobs_points as point_row
  where point_row.market_company_id = pg_temp.mc('exa-366-h1')),
  pg_temp.mon(3) || '=11,' || pg_temp.mon(2) || '=14', 'and open jobs are totals by month');
select is((select pg_catalog.count(*)::integer from app.market_funding_rounds as round_row
  where round_row.market_company_id = pg_temp.mc('exa-366-h1')
    and round_row.observed_at = (select fetch_row.settled_at from app.market_company_enrichment_fetches
      as fetch_row where fetch_row.id = round_row.fetch_id)), 2,
  'every row carries the instant it was recorded');

-- the next month, the same answer adds nothing
select pg_temp.shift('exa-366-h1');
select pg_temp.admit('exa-366-h1', 'enrich', '366901');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-h1') and status = 'dispatching'), 'completed', null, 2000,
  null, pg_temp.pay(
      pg_catalog.jsonb_build_array(
        pg_temp.rnd('2023-01-10', 'series_a', 5000000),
        pg_temp.rnd('2025-06-01', 'series_b', 30000000, pg_catalog.jsonb_build_array('Firm One', 'Firm Two'))),
      pg_catalog.jsonb_build_array(
        pg_temp.fnp('sales', 'Sales', 3, 10), pg_temp.fnp('sales', 'Sales', 2, 12),
        pg_temp.fnp('other', 'Pottery', 2, 3)),
      pg_catalog.jsonb_build_array(pg_temp.job(3, 11), pg_temp.job(2, 14)), 0))
  ->> 'rows_added', '0', 'the same answer a month later adds no row');
select is((select pg_catalog.count(*)::integer from app.market_funding_rounds
    where market_company_id = pg_temp.mc('exa-366-h1')), 2, 'so the rounds are still two rows');

-- a changed amount adds exactly one newer observation, and it is the one read
select pg_temp.shift('exa-366-h1');
select pg_temp.admit('exa-366-h1', 'enrich', '366901');
select is(pg_temp.rec((select id from app.market_company_enrichment_fetches
    where market_company_id = pg_temp.mc('exa-366-h1') and status = 'dispatching'), 'completed', null, 2000,
  null, pg_temp.pay(
      pg_catalog.jsonb_build_array(
        pg_temp.rnd('2023-01-10', 'series_a', 5500000),
        pg_temp.rnd('2025-06-01', 'series_b', 30000000, pg_catalog.jsonb_build_array('Firm One', 'Firm Two'))),
      pg_catalog.jsonb_build_array(
        pg_temp.fnp('sales', 'Sales', 3, 10), pg_temp.fnp('sales', 'Sales', 2, 13),
        pg_temp.fnp('other', 'Pottery', 2, 3)),
      pg_catalog.jsonb_build_array(pg_temp.job(3, 11), pg_temp.job(2, 14)), 0))
  ->> 'rows_added', '2', 'a changed amount and a changed headcount add one row each');
select is((select pg_catalog.count(*)::integer from app.market_funding_rounds
    where market_company_id = pg_temp.mc('exa-366-h1') and round_key = '2023-01-10:series_a'), 2,
  'the old observation is kept beside the new');
set local role provena_migrator;
select is((select round_row.amount_usd::text from private.latest_market_funding_rounds(pg_temp.mc('exa-366-h1'))
    as round_row where round_row.round_key = '2023-01-10:series_a'), '5500000',
  'the latest round is the newer one');
select is((select pg_catalog.count(*)::integer
  from private.latest_market_funding_rounds(pg_temp.mc('exa-366-h1'))), 2, 'one row per round');
select is((select point_row.headcount::text
  from private.latest_market_company_function_headcount(pg_temp.mc('exa-366-h1')) as point_row
  where point_row.provider_label = 'Sales' and point_row.period_month = pg_temp.mon(2)::date), '13',
  'the latest team point is the newer one');
select is((select pg_catalog.count(*)::integer
  from private.latest_market_company_function_headcount(pg_temp.mc('exa-366-h1'))), 3,
  'one row per team and month');
select is((select pg_catalog.count(*)::integer
  from private.latest_market_company_open_jobs(pg_temp.mc('exa-366-h1'))), 2,
  'and one per month of open jobs');
select is((select pg_catalog.jsonb_build_object('rounds', pg_catalog.jsonb_array_length(read.enrichment_json -> 'fundingRounds'),
    'teams', pg_catalog.jsonb_array_length(read.enrichment_json -> 'functionHeadcount'),
    'jobs', pg_catalog.jsonb_array_length(read.enrichment_json -> 'openJobs'),
    'amount', read.enrichment_json -> 'fundingRounds' -> 0 -> 'amountUsd')::text
  from private.read_market_company_enrichment(pg_temp.mc('exa-366-h1')) as read),
  '{"jobs": 2, "teams": 3, "amount": 5500000, "rounds": 2}',
  'the read door returns the latest of each key, the oldest day first');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_company_enrichment(%L)$q$,
    pg_temp.mc('exa-366-h1'))) ->> 'outcome', 'loaded', 'the worker can read it');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.wj(pg_catalog.format(
    $q$select * from private.read_market_company_enrichment(%L)$q$, pg_temp.mc('exa-366-h1')))
    -> 'enrichment_json') as key_row(key)),
  'functionHeadcount,fundingRounds,lastCompletedAt,lastFetch,openJobs',
  'the document has its five keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.wj(pg_catalog.format(
    $q$select * from private.read_market_company_enrichment(%L)$q$, pg_temp.mc('exa-366-h1')))
    -> 'enrichment_json' -> 'lastFetch') as key_row(key)),
  'periodMonth,resultCode,settledAt,stage,status', 'and the last fetch its five');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_company_enrichment(%L)$q$,
    pg_temp.mc('exa-366-h1'))) -> 'enrichment_json' -> 'lastFetch' ->> 'status', 'completed',
  'which is the newest fetch');
select is((select (read.enrichment_json ->> 'lastCompletedAt') is not null
  from private.read_market_company_enrichment(pg_temp.mc('exa-366-h1')) as read), true,
  'and says when the last answer was stored');
select is((select (read.enrichment_json ->> 'lastCompletedAt') is null
  from private.read_market_company_enrichment(pg_temp.mc('exa-366-n2')) as read), true,
  'a company never enriched has no answer stored');
select is((select read.enrichment_json -> 'lastFetch' from private.read_market_company_enrichment(pg_temp.mc('exa-366-n2')) as read),
  'null'::jsonb, 'and no last fetch');
select is((select read.enrichment_json -> 'fundingRounds' from private.read_market_company_enrichment(pg_temp.mc('exa-366-n2')) as read),
  '[]'::jsonb, 'and empty arrays');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_company_enrichment(%L)$q$,
    pg_temp.tid(999))) ->> 'outcome', 'not_found', 'a company that does not exist is not found');
reset role;

-- separation: the separate histories of two companies
select is((select pg_catalog.count(*)::integer from app.market_funding_rounds
    where market_company_id = pg_temp.mc('exa-366-t1')), 0,
  'a company that was never enriched has no round');

-- a payload the database refuses settles the spend and stores nothing
create function pg_temp.refuse(p_exa text, p_crust text, p_payload jsonb) returns text language plpgsql
as $function$
declare fetch_id uuid;
begin
  perform pg_temp.mkco(p_exa, p_crust);
  fetch_id := pg_temp.fid(pg_temp.admit(p_exa, 'enrich', p_crust));
  perform pg_temp.rec(fetch_id, 'completed', null, 2000, null, p_payload);
  return pg_temp.frow(fetch_id) || '#' || pg_temp.rsv(fetch_id);
end
$function$;
grant execute on function pg_temp.refuse(text, text, jsonb) to public;
select is(pg_temp.refuse('exa-366-x1', '367001', pg_temp.pay('[]', pg_catalog.jsonb_build_array(
    pg_temp.fnp('astrology', 'Sales', 2, 10)))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'an unknown function is refused, with the spend settled, nothing stored and the statuses kept');
select is(pg_temp.refuse('exa-366-x2', '367002', pg_catalog.jsonb_set(pg_temp.pay(), '{extra}', '1')),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'an extra key is refused');
select is(pg_temp.refuse('exa-366-x3', '367003', pg_temp.pay((select pg_catalog.jsonb_agg(
      pg_temp.rnd(pg_catalog.to_char(date '2000-01-01' + n, 'YYYY-MM-DD'), 'seed', 1))
    from pg_catalog.generate_series(1, 101) as n))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'an array over its size is refused');
select is(pg_temp.refuse('exa-366-x4', '367004', pg_temp.pay(pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('roundKey', '2024-02-30:seed', 'announcedOn', '2024-02-30',
      'roundType', 'seed', 'amountUsd', 1, 'leadInvestors', null)))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a day that is not on the calendar is refused');
select is(pg_temp.refuse('exa-366-x5', '367005', pg_temp.pay(pg_catalog.jsonb_build_array(
    pg_temp.rnd('2024-02-01', 'seed', 1), pg_temp.rnd('2024-02-01', 'seed', 2)))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a round key twice is refused');
select is(pg_temp.refuse('exa-366-x6', '367006', pg_temp.pay('[]', '[]', pg_catalog.jsonb_build_array(
    pg_temp.job(2, 5), pg_temp.job(2, 6)))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a month of open jobs twice is refused');
select is(pg_temp.refuse('exa-366-x7', '367007', pg_temp.pay('[]', '[]', pg_catalog.jsonb_build_array(
    pg_temp.job(2, 5)), 0, 'stored', 'stored', 'absent')),
  'completed|payload_refused|2000|true|600000|stored|stored|absent|0|0#settled|600000|600000|true|company_enrichment|true',
  'rows of a series that is not stored are refused, and the status given is kept');
select is(pg_temp.refuse('exa-366-x8', '367008', pg_temp.pay('[]', '[]', '[]', 0, 'stored', 'maybe',
    'stored')),
  'completed|payload_refused|2000|true|600000|stored|unrecognized|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a status that is not one of the three is read as unrecognized');
select is(pg_temp.refuse('exa-366-x9', '367009', pg_temp.pay('[]', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('functionKey', 'sales', 'providerLabel', 'Sales',
      'periodMonth', pg_temp.mon(0), 'observedOn', pg_temp.mon(1), 'headcount', 5)))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a day outside its month is refused');
select is(pg_temp.refuse('exa-366-x10', '367010', pg_temp.pay(pg_catalog.jsonb_build_array(
    pg_temp.rnd('2024-02-01', 'seed', 1, pg_catalog.jsonb_build_array(1))))),
  'completed|payload_refused|2000|true|600000|stored|stored|stored|0|0#settled|600000|600000|true|company_enrichment|true',
  'a lead investor that is not text is refused');
select is((select pg_catalog.count(*)::integer from app.market_funding_rounds
    where market_company_id in (select id from app.market_companies where exa_company_id like 'exa-366-x%')), 0,
  'none of the refused answers stored a round');
select is(pg_temp.admit('exa-366-x1', 'enrich', '367001') ->> 'outcome', 'not_eligible',
  'a company whose payload was refused is retried next month, not now');
select is(pg_temp.q($q$select (private.market_company_enrichment_payload_is_valid(
    pg_catalog.jsonb_build_object('fundingStatus', 'stored'), pg_catalog.now()))::text$q$), 'false',
  'a payload with missing keys is not valid');
select is(pg_temp.q($q$select (private.market_company_enrichment_payload_is_valid(null, pg_catalog.now()))::text$q$),
  'false', 'and null is not');
select is(pg_temp.q($q$select (private.market_company_enrichment_payload_is_valid('"x"'::jsonb,
  pg_catalog.now()))::text$q$), 'false', 'nor is a scalar');
select is(pg_temp.q(pg_catalog.format($q$select (private.market_company_enrichment_payload_is_valid(%L::jsonb,
  pg_catalog.now()))::text$q$, pg_temp.pay())), 'true', 'a payload with nothing in it is');
select is(pg_temp.q(pg_catalog.format($q$select (private.market_company_enrichment_payload_is_valid(%L::jsonb,
  pg_catalog.now()))::text$q$, pg_temp.pay(p_funding => 'absent'))), 'true',
  'and so is one with a series absent');

-- one transaction cannot be half-recorded: a refused payload leaves the company's histories alone
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.market_company_enrichment_fetches
  where market_company_id = %L and status = 'completed' and result_code = 'payload_refused'$q$,
  pg_temp.mc('exa-366-x1'))), '1', 'a refused payload is one completed fetch with its code');

-- ---------------------------------------------------------------------------
-- Separation from the evaluator cache and the backfill
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join ce_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'company_headcount_history') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'company_funding_rounds') > 0), 0,
  'no function of this change names the evaluator cache or the checklist''s rounds');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join ce_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where pg_catalog.strpos(proc_row.prosrc, 'market_headcount_backfill') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'market_company_headcount_points') > 0), 0,
  'and none names the backfill or its points');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.confrelid in (select pg_catalog.to_regclass('app.' || name) from ce_tables)
    and constraint_row.conrelid::pg_catalog.regclass::text in (
      'app.company_funding_rounds', 'app.company_headcount_history', 'app.company_facts',
      'app.market_headcount_backfill_fetches', 'app.market_company_headcount_points')), 0,
  'no table of the evaluator cache or the backfill refers to these tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select pg_catalog.to_regclass('app.' || name) from ce_tables)
    and constraint_row.contype = 'f'
    and constraint_row.confrelid::pg_catalog.regclass::text not in (
      'app.market_companies', 'app.talent_intelligence_spend_reservations',
      'app.market_company_enrichment_fetches')), 0,
  'and these tables refer to nothing else');
select is((select pg_catalog.string_agg(distinct constraint_row.confdeltype::text, ',')
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select pg_catalog.to_regclass('app.' || name) from ce_tables)
    and constraint_row.contype = 'f'), 'r', 'every one of those references restricts a delete');
select is((select pg_catalog.count(*)::integer from app.market_company_headcount_points
    where market_company_id = pg_temp.mc('exa-366-h1')), 0,
  'enriching a company writes nothing to the backfill''s headcount points');
select is((select pg_catalog.count(*)::integer from app.market_headcount_backfill_fetches
    where market_company_id = pg_temp.mc('exa-366-h1')), 0, 'and nothing to its ledger');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes
    where indexname = 'market_headcount_backfill_fetches_one_paid_key'), 1,
  'the backfill''s own fence is untouched');

select * from finish();
rollback;
