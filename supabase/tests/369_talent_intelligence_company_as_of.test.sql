-- PRO-758. What a tracked company looked like on a past day: one worker door that, for up to 1000
-- (company, day, team) pairs, returns the stored observations either side of each day (headcount points
-- of each provider, team months, every latest funding round, the listing day, the day funding was last
-- stored) and the three policy settings that read them. The rules are TypeScript's, so this suite proves
-- what the door returns and refuses, not what is made of it: the objects and grants, the policy columns and
-- limits, every refusal, the neighbours of a day for each provider, the latest funding round per key, the
-- funding coverage day, team months with their labels summed, untracked and dormant companies, the
-- settings after a Member's change, and that the door writes nothing. The suite makes no provider call.
--
-- The whole suite is one transaction, so every row it writes is undone with it.
begin;
select plan(73);

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129214918'
    and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select has_function('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'the door exists');
select is((select proc_row.provolatile::text || ':' || proc_row.prosecdef::text || ':'
    || (proc_row.proconfig = array['search_path=""'])::text
  from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.load_market_company_as_of(uuid[], date[], text[])'::pg_catalog.regprocedure),
  's:true:true', 'it is stable and security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.load_market_company_as_of(uuid[], date[], text[])', 'EXECUTE')
    is distinct from (runtime_role.role_name = 'provena_worker')),
  0, 'only the worker can run it');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can call the door');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'provena_web', array[]::text[], 'the web runtime cannot');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'provena_backup', array[]::text[], 'the backup role cannot');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'authenticated', array[]::text[], 'the browser role cannot');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'anon', array[]::text[], 'the anonymous role cannot');
select function_privs_are('private', 'load_market_company_as_of', array['uuid[]', 'date[]', 'text[]'],
  'service_role', array[]::text[], 'the service role cannot');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.load_market_company_as_of(uuid[], date[], text[])'::pg_catalog.regprocedure
    and (proc_row.prosrc like '%company\_facts%' or proc_row.prosrc like '%company\_headcount\_history%'
      or proc_row.prosrc like '%company\_funding\_rounds%')), 0,
  'its source names none of the sourcing checklist''s own company tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-758.%'), 1,
  'one function carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'talent_intelligence_policy_limits'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-758 added%'),
  1, 'the replaced limit body says what this ticket added');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.relnamespace = 'app'::pg_catalog.regnamespace and class_row.relkind = 'r'
    and class_row.relname like '%as\_of%'), 0, 'no table was added');

-- ---------------------------------------------------------------------------
-- The policy columns and limits
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and attribute_row.attname in ('company_as_of_headcount_tolerance_months',
      'company_early_joiner_headcount_under', 'company_early_joiner_before_stage_rank')),
  'company_as_of_headcount_tolerance_months:smallint:true:3,'
  || 'company_early_joiner_headcount_under:integer:true:50,'
  || 'company_early_joiner_before_stage_rank:smallint:true:5',
  'the three columns are typed, not null and default to 3 months, 50 people and rank 5');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000369' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.today(), pg_temp.q(text), pg_temp.x(text),
  pg_temp.n(text), pg_temp.callj(text, text), pg_temp.trap(text) to public;

select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_tolerance_0', 'company_as_of_headcount_tolerance_months', '0'),
    ('b_tolerance_13', 'company_as_of_headcount_tolerance_months', '13'),
    ('c_tolerance_1', 'company_as_of_headcount_tolerance_months', '1'),
    ('d_tolerance_12', 'company_as_of_headcount_tolerance_months', '12'),
    ('e_under_1', 'company_early_joiner_headcount_under', '1'),
    ('f_under_100001', 'company_early_joiner_headcount_under', '100001'),
    ('g_under_2', 'company_early_joiner_headcount_under', '2'),
    ('h_under_100000', 'company_early_joiner_headcount_under', '100000'),
    ('i_rank_0', 'company_early_joiner_before_stage_rank', '0'),
    ('j_rank_12', 'company_early_joiner_before_stage_rank', '12'),
    ('k_rank_1', 'company_early_joiner_before_stage_rank', '1'),
    ('l_rank_11', 'company_early_joiner_before_stage_rank', '11')) as attempt(label, column_name, value)),
  'a_tolerance_0=talent_intelligence_policy_versions_as_of_tolerance_check,'
  || 'b_tolerance_13=talent_intelligence_policy_versions_as_of_tolerance_check,'
  || 'c_tolerance_1=ok,d_tolerance_12=ok,'
  || 'e_under_1=talent_intelligence_policy_versions_early_headcount_check,'
  || 'f_under_100001=talent_intelligence_policy_versions_early_headcount_check,'
  || 'g_under_2=ok,h_under_100000=ok,'
  || 'i_rank_0=talent_intelligence_policy_versions_early_stage_check,'
  || 'j_rank_12=talent_intelligence_policy_versions_early_stage_check,'
  || 'k_rank_1=ok,l_rank_11=ok',
  'each column is checked at both of its edges, and each check is named under 63 characters');
-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036901');

create function pg_temp.wj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', p_sql)
$function$;
create function pg_temp.jj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', p_sql)
$function$;
-- The door with its three arguments as SQL text.
create function pg_temp.door(p_ids text, p_days text, p_functions text) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format('select * from private.load_market_company_as_of(%s, %s, %s)',
    p_ids, p_days, p_functions))
$function$;
-- The door for companies by test number, days as text and teams (null for none), read by position.
create function pg_temp.dn(p_ns integer[], p_days text[], p_functions text[]) returns jsonb
language sql as $function$
  select pg_temp.door(
    pg_catalog.format('%L::uuid[]', (select pg_catalog.array_agg(pg_temp.tid(n) order by position)
      from pg_catalog.unnest(p_ns) with ordinality as company(n, position))),
    pg_catalog.format('%L::pg_catalog.date[]', p_days),
    pg_catalog.format('%L::text[]', p_functions))
$function$;
-- One company on one day.
create function pg_temp.d1(p_n integer, p_day text, p_function text default null) returns jsonb
language sql as $function$
  select pg_temp.dn(array[p_n], array[p_day], array[p_function])
$function$;
-- The object of one company in an answer.
create function pg_temp.co(p_answer jsonb, p_n integer) returns jsonb language sql as $function$
  select company_json from pg_catalog.jsonb_array_elements(p_answer -> 'companies_json') as company_json
  where company_json ->> 'marketCompanyId' = pg_temp.tid(p_n)::text
$function$;
create function pg_temp.pt(p_provider text, p_day text, p_headcount integer) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object('provider', p_provider, 'observedOn', p_day, 'headcount', p_headcount)
$function$;
create function pg_temp.tm(p_function text, p_month text, p_day text, p_headcount integer,
  p_labels integer) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('functionKey', p_function, 'periodMonth', p_month,
    'observedOn', p_day, 'headcount', p_headcount, 'labelCount', p_labels)
$function$;
grant execute on function pg_temp.wj(text), pg_temp.jj(text), pg_temp.door(text, text, text),
  pg_temp.dn(integer[], text[], text[]), pg_temp.d1(integer, text, text), pg_temp.co(jsonb, integer),
  pg_temp.pt(text, text, integer), pg_temp.tm(text, text, text, integer, integer) to public;

-- The limits and the settings document are helpers no runtime role can run, so they are read as the owner.
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 28 and 30$q$),
  '28:company_as_of_headcount_tolerance_months:1:12,29:company_early_joiner_headcount_under:2:100000,'
  || '30:company_early_joiner_before_stage_rank:1:11',
  'the three limits are rows 28 to 30, each equal to its column''s check');
select is(pg_temp.n('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 30'), 30,
  'thirty settings can be changed');
select is(pg_temp.q($q$select private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
    ->> 'company_as_of_headcount_tolerance_months'
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '3', 'the settings document of a version carries the new keys');


-- The policy save door as the web runtime: its outcome.
create function pg_temp.pv() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.max(version_number)::text
    from app.talent_intelligence_policy_versions$q$)::integer
$function$;
create function pg_temp.save(p_changes text) returns text language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, 'fixture', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036901', pg_temp.pv(), p_changes,
    pg_temp.tid(91))) ->> 'outcome'
$function$;
grant execute on function pg_temp.pv(), pg_temp.save(text) to public;

-- A market company: tracked, or dormant with a quiet day, with a listing day when one is given.
create function pg_temp.mkco(p_n integer, p_status text default 'tracked', p_listed date default null)
returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      entry_reason, crust_company_id, crust_match_confidence, tracking_status, quiet_since, listed_on,
      listed_on_origin, listed_on_set_by_member_id, listed_on_set_at)
    values (%L, %L, %L, 'role_target', %L, 0.9, %L,
      case %L when 'dormant' then pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())) - 100 end, %L,
      case when %L is not null then 'member' end, case when %L is not null then %L::uuid end,
      case when %L is not null then pg_catalog.now() end)$q$,
    pg_temp.tid(p_n), 'exa-369-' || p_n, 'As Of Co ' || p_n, '3690' || p_n, p_status, p_status,
    p_listed, p_listed, p_listed, pg_temp.tid(11), p_listed))
$function$;
-- The one active backfill request and its job, which every Crustdata fetch of this suite belongs to.
create temporary table as_of_backfill (request_id uuid not null, job_id uuid not null) on commit drop;
-- Crustdata points of a company, with the backfill fetch and reservation they need.
create function pg_temp.crust(p_n integer, p_days date[], p_counts integer[]) returns void
language plpgsql as $function$
declare
  request_id uuid;
  job_id uuid;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid := pg_catalog.gen_random_uuid();
  fetch_id uuid := pg_catalog.gen_random_uuid();
begin
  select backfill.request_id, backfill.job_id into request_id, job_id from as_of_backfill as backfill;
  if request_id is null then
    request_id := pg_catalog.gen_random_uuid();
    job_id := pg_catalog.gen_random_uuid();
    perform pg_temp.x(pg_catalog.format($q$
      insert into app.market_headcount_backfill_requests (id, kind, requested_by_member_id,
        expected_company_count, credit_ceiling, status)
      values (%1$L, 'bulk', %2$L, 2, 10, 'running');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (%3$L, 'market_headcount_backfill_request', %1$L,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'fixture-369:' || %3$L::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
      values (%4$L, 'backfill-market-headcount-v1', 'bulk', 'market_headcount_backfill_request',
        %1$L, 'pending', 1, %1$L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %3$L)$q$,
      request_id, pg_temp.tid(11), outbox_id, job_id));
    insert into as_of_backfill (request_id, job_id) values (request_id, job_id);
  end if;
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
    on conflict (run_date) do nothing;
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd)
    values (%1$L, (select id from app.market_refresh_runs where run_date = date '2020-01-01'),
      'crustdata_backfill', 'fixture-369:' || %1$L::text, %2$L, 600000);
    insert into app.market_headcount_backfill_fetches (id, request_id, job_run_id,
      market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status)
    values (%3$L, %4$L, %5$L, %2$L, %1$L, '3690' || %6$L::text, 2000, 'dispatching');
    insert into app.market_company_headcount_points (fetch_id, market_company_id, provider,
      observed_on, headcount)
    select %3$L, %2$L, 'crust', point.day, point.headcount
    from rows from (pg_catalog.unnest(%7$L::date[]), pg_catalog.unnest(%8$L::integer[]))
      as point(day, headcount)$q$,
    reservation_id, pg_temp.tid(p_n), fetch_id, request_id, job_id, p_n, p_days, p_counts));
end
$function$;
-- One Exa point of a company, with the daily snapshot it comes from.
create function pg_temp.exa(p_n integer, p_day date, p_headcount integer) returns void
language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid := pg_catalog.gen_random_uuid();
  snapshot_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%1$L, 'market_company', %2$L, 'provena/market-company.refresh.requested.v1', '{}'::jsonb,
      1, 'fixture-369:' || %3$L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket)
    values (%3$L, 'refresh-market-company-v1', 'bulk', 'market_company', %2$L, 'pending', 1,
      'fixture-369:' || %3$L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %1$L, %4$L);
    update app.job_runs set status = 'succeeded', completed_at = pg_catalog.now() where id = %3$L;
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (%4$L, 'a5000000-0000-4000-8000-000000000001', 50000000)
    on conflict (run_date) do nothing;
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%5$L, (select id from app.market_refresh_runs where run_date = %4$L),
      'exa_company_lookup', 'fixture-369:' || %5$L::text, %2$L, 7000, 'settled', 7000, false,
      pg_catalog.now());
    insert into app.market_company_snapshots (id, market_company_id, snapshot_on, job_run_id,
      reservation_id, status, matched, headcount, settled_at)
    values (%6$L, %2$L, %4$L, %3$L, %5$L, 'observed', true, %7$L, pg_catalog.now());
    insert into app.market_company_headcount_points (market_company_id, snapshot_id, provider,
      observed_on, headcount)
    values (%2$L, %6$L, 'exa', %4$L, %7$L)$q$,
    outbox_id, pg_temp.tid(p_n), job_id, p_day, reservation_id, snapshot_id, p_headcount));
end
$function$;
-- A paid enrichment fetch of a company that settled at a time, with the reservation it holds.
create function pg_temp.fx(p_n integer, p_month date, p_status text, p_code text, p_funding text,
  p_settled timestamptz) returns uuid language plpgsql as $function$
declare
  fetch_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid;
begin
  reservation_id := pg_temp.q(pg_catalog.format($q$select reserved.reservation_id::text
    from private.reserve_talent_intelligence_spend(%L, 'company_enrichment', 600000) as reserved$q$,
    'fixture-369:' || fetch_id::text))::uuid;
  perform pg_temp.x(pg_catalog.format($q$select private.settle_talent_intelligence_spend(%L,
      'settled', 0, true)$q$, reservation_id));
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
      id, market_company_id, period_month, stage, crust_company_id, reservation_id,
      reserved_micro_usd, credit_price_micro_usd, status, result_code, credits_used_milli,
      credits_reported, cost_micro_usd, funding_status, function_headcount_status,
      open_jobs_status, rows_added, items_dropped, dispatched_at, settled_at)
    select %1$L, company_row.id, %2$L, 'enrich', company_row.crust_company_id, %3$L, 600000, 300000,
      %4$L, %5$L,
      case when %4$L in ('refused', 'not_sent') then null else 0 end,
      case when %4$L in ('refused', 'not_sent') then null else true end,
      0,
      case when %4$L = 'completed' then %6$L end, case when %4$L = 'completed' then 'stored' end,
      case when %4$L = 'completed' then 'stored' end, case when %4$L = 'completed' then 0 end,
      case when %4$L = 'completed' then 0 end, %7$L, %7$L
    from app.market_companies as company_row where company_row.id = %8$L$q$,
    fetch_id, p_month, reservation_id, p_status, p_code, p_funding, p_settled, pg_temp.tid(p_n)));
  return fetch_id;
end
$function$;
create function pg_temp.add_round(p_n integer, p_fetch uuid, p_on date, p_type text, p_amount bigint,
  p_observed timestamptz) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_funding_rounds (market_company_id,
      fetch_id, provider, round_key, announced_on, round_type, amount_usd, observed_at)
    values (%L, %L, 'crust', %L, %L, %L, %L, %L)$q$, pg_temp.tid(p_n), p_fetch,
    pg_catalog.to_char(p_on, 'YYYY-MM-DD') || ':' || p_type, p_on, p_type, p_amount, p_observed))
$function$;
create function pg_temp.team(p_n integer, p_fetch uuid, p_function text, p_label text, p_month date,
  p_on date, p_headcount integer, p_observed timestamptz) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_company_function_headcount_points (
      market_company_id, fetch_id, provider, function_key, provider_label, period_month, observed_on,
      headcount, observed_at)
    values (%L, %L, 'crust', %L, %L, %L, %L, %L, %L)$q$, pg_temp.tid(p_n), p_fetch, p_function,
    p_label, p_month, p_on, p_headcount, p_observed))
$function$;
-- How many rows the tables the door reads hold, and the policy's change rows.
create function pg_temp.counts() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws(',',
    (select pg_catalog.count(*) from app.market_companies),
    (select pg_catalog.count(*) from app.market_company_headcount_points),
    (select pg_catalog.count(*) from app.market_company_enrichment_fetches),
    (select pg_catalog.count(*) from app.market_funding_rounds),
    (select pg_catalog.count(*) from app.market_company_function_headcount_points),
    (select pg_catalog.count(*) from app.talent_intelligence_policy_versions),
    (select pg_catalog.count(*) from app.talent_intelligence_policy_changes))$q$)
$function$;
grant execute on function pg_temp.mkco(integer, text, date), pg_temp.crust(integer, date[], integer[]),
  pg_temp.exa(integer, date, integer),
  pg_temp.fx(integer, date, text, text, text, timestamptz),
  pg_temp.add_round(integer, uuid, date, text, bigint, timestamptz),
  pg_temp.team(integer, uuid, text, text, date, date, integer, timestamptz), pg_temp.counts()
  to public;

-- ---------------------------------------------------------------------------
-- Fixtures: a Member, and the market companies
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036901', 'as-of-active@example.test',
    'Active Member', 'active');
reset role;

-- Company 1 is tracked and listed; 2 is dormant; 3 is tracked with nothing stored; 4 is tracked and its
-- funding was never stored: its fetches are all absent, refused or refused to store.
select pg_temp.mkco(1, 'tracked', date '2021-06-15');
select pg_temp.mkco(2, 'dormant');
select pg_temp.mkco(3);
select pg_temp.mkco(4);
select pg_temp.crust(1, array[date '2024-01-01', date '2024-01-08', date '2024-01-15', date '2024-02-12'],
  array[100, 110, 120, 150]);
select pg_temp.exa(1, date '2024-01-10', 200);
select pg_temp.exa(1, date '2024-01-11', 201);
select pg_temp.exa(1, date '2024-01-12', 202);
select pg_temp.exa(1, date '2024-03-01', 300);
select pg_temp.crust(2, array[date '2023-01-02'], array[7]);

-- Funding of company 1: stored on 2024-03-05 and again on 2024-03-20, then an absent answer, an answer refused
-- for storage and a refused call, which are later and never count.
select pg_temp.fx(1, date '2026-01-01', 'completed', null, 'stored', timestamptz '2024-03-05 10:00+00');
select pg_temp.fx(1, date '2026-02-01', 'completed', null, 'stored', timestamptz '2024-03-20 10:00+00');
select pg_temp.fx(1, date '2026-03-01', 'completed', null, 'absent', timestamptz '2024-04-05 10:00+00');
select pg_temp.fx(1, date '2026-04-01', 'completed', 'payload_refused', 'stored',
  timestamptz '2024-05-05 10:00+00');
select pg_temp.fx(1, date '2026-05-01', 'refused', 'provider_rate_limited', null,
  timestamptz '2024-06-05 10:00+00');
select pg_temp.fx(4, date '2026-02-01', 'completed', null, 'absent', timestamptz '2024-04-05 10:00+00');
select pg_temp.fx(4, date '2026-03-01', 'completed', 'payload_refused', 'stored',
  timestamptz '2024-05-05 10:00+00');
select pg_temp.fx(4, date '2026-04-01', 'refused', 'provider_rate_limited', null,
  timestamptz '2024-06-05 10:00+00');

create function pg_temp.fetch_of(p_n integer, p_month date) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_company_enrichment_fetches
    where market_company_id = %L and period_month = %L$q$, pg_temp.tid(p_n), p_month))::uuid
$function$;
grant execute on function pg_temp.fetch_of(integer, date) to public;

-- Rounds: the seed is observed twice with another amount the second time. Teams: two labels of sales in
-- January, one label of sales in February seen twice, an engineering label and one no team claims.
-- A round on an absent fetch is something the table can hold and the writer never writes: the door still
-- returns it, and funding was never stored.
select pg_temp.add_round(4, pg_temp.fetch_of(4, date '2026-02-01'), date '2023-04-01', 'seed', 10,
  timestamptz '2024-04-05 10:00+00');
select pg_temp.add_round(1, pg_temp.fetch_of(1, date '2026-01-01'), date '2023-05-01', 'seed', 100,
  timestamptz '2024-03-05 10:00+00');
select pg_temp.add_round(1, pg_temp.fetch_of(1, date '2026-02-01'), date '2023-05-01', 'seed', 200,
  timestamptz '2024-03-20 10:00+00');
select pg_temp.add_round(1, pg_temp.fetch_of(1, date '2026-01-01'), date '2023-09-01', 'grant', null,
  timestamptz '2024-03-05 10:00+00');
select pg_temp.add_round(1, pg_temp.fetch_of(1, date '2026-01-01'), date '2024-02-01', 'series_a', 5000,
  timestamptz '2024-03-05 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-01-01'), 'sales', 'Sales', date '2024-01-01',
  date '2024-01-20', 5, timestamptz '2024-03-05 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-01-01'), 'sales', 'Sales Ops', date '2024-01-01',
  date '2024-01-25', 3, timestamptz '2024-03-05 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-01-01'), 'sales', 'Sales', date '2024-02-01',
  date '2024-02-20', 7, timestamptz '2024-03-05 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-02-01'), 'sales', 'Sales', date '2024-02-01',
  date '2024-02-22', 9, timestamptz '2024-03-20 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-01-01'), 'engineering', 'Engineering',
  date '2024-01-01', date '2024-01-20', 70, timestamptz '2024-03-05 10:00+00');
select pg_temp.team(1, pg_temp.fetch_of(1, date '2026-01-01'), 'other', 'Miscellaneous',
  date '2024-01-01', date '2024-01-20', 50, timestamptz '2024-03-05 10:00+00');

create function pg_temp.id_array(p_ns integer[]) returns text language sql as $function$
  select pg_catalog.format('%L::uuid[]', (select pg_catalog.array_agg(pg_temp.tid(n) order by position)
    from pg_catalog.unnest(p_ns) with ordinality as company(n, position)))
$function$;
grant execute on function pg_temp.id_array(integer[]) to public;

select is((select pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws(',',
    (select pg_catalog.count(*) from app.market_company_enrichment_fetches where market_company_id = %L),
    (select pg_catalog.count(*) from app.market_funding_rounds where market_company_id = %1$L),
    (select pg_catalog.count(*) from app.market_company_function_headcount_points
      where market_company_id = %1$L),
    (select pg_catalog.count(*) from app.market_company_headcount_points
      where market_company_id = %1$L),
    (select pg_catalog.count(*) from app.market_company_enrichment_fetches where market_company_id = %2$L))$q$,
    pg_temp.tid(1), pg_temp.tid(4)))), '5,4,6,8,3',
  'the fixtures are in place: five fetches, four round rows, six team rows and eight points for company 1, three fetches for company 4');

create temporary table as_of_counts (stage text primary key, value text not null) on commit drop;
insert into as_of_counts (stage, value) values ('before', pg_temp.counts());

-- ---------------------------------------------------------------------------
-- Refusals: each is invalid_request, with no settings and no companies
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.door(attempt.ids, attempt.days,
      attempt.functions) ->> 'outcome'), ',' order by attempt.label)
  from (values
    ('a_null_ids', 'null::uuid[]', 'array[date ''2024-01-01'']', 'array[null]::text[]'),
    ('b_null_days', pg_temp.id_array(array[1]), 'null::date[]', 'array[null]::text[]'),
    ('c_null_functions', pg_temp.id_array(array[1]), 'array[date ''2024-01-01'']', 'null::text[]'),
    ('d_days_shorter', pg_temp.id_array(array[1, 1]), 'array[date ''2024-01-01'']',
      'array[null, null]::text[]'),
    ('e_functions_longer', pg_temp.id_array(array[1]), 'array[date ''2024-01-01'']',
      'array[null, null]::text[]'),
    ('f_no_pairs', 'array[]::uuid[]', 'array[]::date[]', 'array[]::text[]'),
    ('g_null_id', 'array[null]::uuid[]', 'array[date ''2024-01-01'']', 'array[null]::text[]'),
    ('h_null_day', pg_temp.id_array(array[1]), 'array[null]::date[]', 'array[null]::text[]'),
    ('i_tomorrow', pg_temp.id_array(array[1]),
      pg_catalog.format('array[%L]::date[]', pg_temp.today() + 1), 'array[null]::text[]'),
    ('j_before_1900', pg_temp.id_array(array[1]), 'array[date ''1899-12-31'']', 'array[null]::text[]'),
    ('k_infinity', pg_temp.id_array(array[1]), 'array[''infinity'']::date[]', 'array[null]::text[]'),
    ('l_other', pg_temp.id_array(array[1]), 'array[date ''2024-01-01'']', 'array[''other'']'),
    ('m_unknown_team', pg_temp.id_array(array[1]), 'array[date ''2024-01-01'']',
      'array[''unknown_team'']'),
    ('n_two_dimensions', 'array[[''' || pg_temp.tid(1)::text || '''::uuid], [''' || pg_temp.tid(1)::text
      || '''::uuid]]', 'array[[date ''2024-01-01''], [date ''2024-01-01'']]',
      'array[[null], [null]]::text[]')
  ) as attempt(label, ids, days, functions)),
  'a_null_ids=invalid_request,b_null_days=invalid_request,c_null_functions=invalid_request,'
  || 'd_days_shorter=invalid_request,e_functions_longer=invalid_request,f_no_pairs=invalid_request,'
  || 'g_null_id=invalid_request,h_null_day=invalid_request,i_tomorrow=invalid_request,'
  || 'j_before_1900=invalid_request,k_infinity=invalid_request,l_other=invalid_request,'
  || 'm_unknown_team=invalid_request,n_two_dimensions=invalid_request',
  'a null array, arrays of differing length, no pair, a null id or day, tomorrow, before 1900, other, an unknown team and a two dimensional array are refused');
select is(pg_temp.d1(1, '2024-01-01', 'other'), pg_catalog.jsonb_build_object('outcome', 'invalid_request',
  'settings_json', null, 'companies_json', null), 'a refusal carries no settings and no companies');
select is(pg_temp.door(
    '(select pg_catalog.array_agg(' || pg_catalog.quote_literal(pg_temp.tid(1)::text) || '::uuid) from pg_catalog.generate_series(1, 1001))',
    '(select pg_catalog.array_agg(date ''2024-01-01'') from pg_catalog.generate_series(1, 1001))',
    '(select pg_catalog.array_agg(null::text) from pg_catalog.generate_series(1, 1001))') ->> 'outcome',
  'invalid_request', '1001 pairs are refused');
select is(pg_temp.door(
    '(select pg_catalog.array_agg(' || pg_catalog.quote_literal(pg_temp.tid(1)::text) || '::uuid) from pg_catalog.generate_series(1, 1000))',
    '(select pg_catalog.array_agg(date ''2024-01-01'') from pg_catalog.generate_series(1, 1000))',
    '(select pg_catalog.array_agg(null::text) from pg_catalog.generate_series(1, 1000))') ->> 'outcome',
  'loaded', 'and 1000 pairs are answered');
select is(pg_temp.d1(1, pg_temp.today()::text) ->> 'outcome', 'loaded', 'today is a day that can be asked');
select is(pg_temp.d1(1, '1900-01-01') ->> 'outcome', 'loaded', 'and so is 1900-01-01');

select is(pg_temp.counts(), (select value from as_of_counts where stage = 'before'),
  'the refusals and the reads wrote nothing');

-- ---------------------------------------------------------------------------
-- The shape of an answer
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(key_name, ',' order by key_name collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.d1(1, '2024-01-11')) as key_name),
  'companies_json,outcome,settings_json', 'a loaded answer has an outcome, settings and companies');
select is((select pg_catalog.string_agg(key_name, ',' order by key_name collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1)) as key_name),
  'functionMonths,fundingStoredOn,headcountPoints,listedOn,marketCompanyId,rounds,trackingStatus',
  'a company carries exactly seven keys');
select is(pg_temp.d1(1, '2024-01-11') -> 'outcome', '"loaded"'::jsonb, 'the outcome is loaded');
select is((pg_temp.d1(1, '2024-01-11') -> 'settings_json'),
  pg_catalog.jsonb_build_object('policyVersion', 1, 'headcountToleranceMonths', 3,
    'earlyJoinerHeadcountUnder', 50, 'earlyJoinerBeforeStageRank', 5),
  'the settings are the policy version and its three as of settings at their defaults');

-- ---------------------------------------------------------------------------
-- Headcount points: the neighbours of each day, for each provider
-- ---------------------------------------------------------------------------

select is(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'headcountPoints',
  pg_catalog.jsonb_build_array(
    pg_temp.pt('crust', '2024-01-08', 110), pg_temp.pt('crust', '2024-01-15', 120),
    pg_temp.pt('exa', '2024-01-11', 201), pg_temp.pt('exa', '2024-01-12', 202)),
  'a day between two Crustdata points returns both, and a day with an Exa point returns it and the next');
select is(pg_temp.co(pg_temp.d1(1, '2024-01-15'), 1) -> 'headcountPoints',
  pg_catalog.jsonb_build_array(
    pg_temp.pt('crust', '2024-01-15', 120), pg_temp.pt('crust', '2024-02-12', 150),
    pg_temp.pt('exa', '2024-01-12', 202), pg_temp.pt('exa', '2024-03-01', 300)),
  'a day equal to a point returns that point as the one before and the next as the one after');
select is(pg_temp.co(pg_temp.d1(1, pg_temp.today()::text), 1) -> 'headcountPoints',
  pg_catalog.jsonb_build_array(pg_temp.pt('crust', '2024-02-12', 150), pg_temp.pt('exa', '2024-03-01', 300)),
  'a day far past every point still returns the last point of each provider, SQL holds no window');
select is(pg_temp.co(pg_temp.d1(1, '2000-01-01'), 1) -> 'headcountPoints',
  pg_catalog.jsonb_build_array(pg_temp.pt('crust', '2024-01-01', 100), pg_temp.pt('exa', '2024-01-10', 200)),
  'a day before every point returns the first of each provider');
select is(pg_temp.co(pg_temp.dn(array[1, 1], array['2024-01-11', '2024-01-12'], array[null, null]::text[]), 1)
    -> 'headcountPoints',
  pg_catalog.jsonb_build_array(
    pg_temp.pt('crust', '2024-01-08', 110), pg_temp.pt('crust', '2024-01-15', 120),
    pg_temp.pt('exa', '2024-01-11', 201), pg_temp.pt('exa', '2024-01-12', 202),
    pg_temp.pt('exa', '2024-03-01', 300)),
  'two days of one company return the union of their neighbours once');
select is(pg_temp.co(pg_temp.dn(array[1, 1], array['2024-01-11', '2024-01-11'], array[null, null]::text[]), 1)
    -> 'headcountPoints',
  pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'headcountPoints',
  'the same day twice is one day');
select is(pg_temp.co(pg_temp.d1(3, '2024-01-11'), 3) -> 'headcountPoints', '[]'::jsonb,
  'a company with no point returns an empty list');

-- ---------------------------------------------------------------------------
-- Funding: the latest observation of each round, and the day funding was last stored
-- ---------------------------------------------------------------------------

select is(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'rounds',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('announcedOn', '2023-05-01', 'roundType', 'seed', 'amountUsd', 200),
    pg_catalog.jsonb_build_object('announcedOn', '2023-09-01', 'roundType', 'grant', 'amountUsd', null),
    pg_catalog.jsonb_build_object('announcedOn', '2024-02-01', 'roundType', 'series_a', 'amountUsd', 5000)),
  'rounds are the newest observation of each key, by day, a missing amount kept as null');
select is(pg_temp.co(pg_temp.d1(1, '2000-01-01'), 1) -> 'rounds',
  pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'rounds', 'and they do not depend on the day asked');
select is(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'fundingStoredOn', '"2024-03-20"'::jsonb,
  'funding was stored on the day of the newest completed stored fetch, not the later absent, refused-for-storage or refused ones');
select is(pg_temp.co(pg_temp.d1(4, '2024-01-11'), 4) -> 'fundingStoredOn', 'null'::jsonb,
  'it is null when no fetch stored funding');
select is(pg_temp.co(pg_temp.d1(3, '2024-01-11'), 3) -> 'fundingStoredOn', 'null'::jsonb,
  'and when there is no fetch at all');
select is(pg_temp.co(pg_temp.d1(3, '2024-01-11'), 3) -> 'rounds', '[]'::jsonb,
  'a company that stored no round returns an empty list');
select is(pg_temp.co(pg_temp.d1(4, '2024-01-11'), 4) -> 'rounds',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('announcedOn', '2023-04-01', 'roundType', 'seed', 'amountUsd', 10)),
  'a round the table holds on an absent fetch is returned, with no funding day');
select is(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) -> 'listedOn', '"2021-06-15"'::jsonb,
  'the listing day is returned');
select is(pg_temp.co(pg_temp.d1(3, '2024-01-11'), 3) -> 'listedOn', 'null'::jsonb,
  'and null for a company never listed');

-- ---------------------------------------------------------------------------
-- Team months
-- ---------------------------------------------------------------------------

select is(pg_temp.co(pg_temp.d1(1, '2024-02-01', 'sales'), 1) -> 'functionMonths',
  pg_catalog.jsonb_build_array(
    pg_temp.tm('sales', '2024-01-01', '2024-01-25', 8, 2),
    pg_temp.tm('sales', '2024-02-01', '2024-02-22', 9, 1)),
  'two labels of a team are summed and counted, and a label''s newest observation wins');
select is(pg_temp.co(pg_temp.d1(1, '2024-03-01', 'sales'), 1) -> 'functionMonths',
  pg_catalog.jsonb_build_array(pg_temp.tm('sales', '2024-02-01', '2024-02-22', 9, 1)),
  'a day after every month returns the last month alone');
select is(pg_temp.co(pg_temp.d1(1, '2023-06-01', 'sales'), 1) -> 'functionMonths',
  pg_catalog.jsonb_build_array(pg_temp.tm('sales', '2024-01-01', '2024-01-25', 8, 2)),
  'and a day before every month returns the first month alone');
select is(pg_temp.co(pg_temp.dn(array[1, 1], array['2024-02-01', '2024-03-01'], array['sales', 'sales']), 1)
    -> 'functionMonths',
  pg_catalog.jsonb_build_array(
    pg_temp.tm('sales', '2024-01-01', '2024-01-25', 8, 2),
    pg_temp.tm('sales', '2024-02-01', '2024-02-22', 9, 1)),
  'two days of one team return the union of their months once');
select is(pg_temp.co(pg_temp.d1(1, '2024-02-01', 'engineering'), 1) -> 'functionMonths',
  pg_catalog.jsonb_build_array(pg_temp.tm('engineering', '2024-01-01', '2024-01-20', 70, 1)),
  'another team returns its own month and no sales month');
select is(pg_temp.co(pg_temp.d1(1, '2024-02-01'), 1) -> 'functionMonths', '[]'::jsonb,
  'no months are returned when no team is asked');
select is(pg_temp.co(pg_temp.d1(1, '2024-02-01', 'legal'), 1) -> 'functionMonths', '[]'::jsonb,
  'or when the team has none');
select is(pg_temp.co(pg_temp.dn(array[1, 1], array['2024-02-01', '2024-02-01'], array['sales', null]), 1)
    -> 'functionMonths',
  pg_temp.co(pg_temp.d1(1, '2024-02-01', 'sales'), 1) -> 'functionMonths',
  'a pair without a team adds no team months');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.co(pg_temp.d1(1, '2024-02-01', 'sales'), 1) -> 'functionMonths')
    as month_json where month_json ->> 'functionKey' = 'other'), 0,
  'the label no team claims is never returned');

-- ---------------------------------------------------------------------------
-- Volume: several companies and teams, each with two years of months, and the door returns only the
-- neighbours of the days asked for the teams asked about
-- ---------------------------------------------------------------------------

create function pg_temp.months(p_n integer, p_function text, p_label text) returns void
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_company_function_headcount_points (
      market_company_id, fetch_id, provider, function_key, provider_label, period_month, observed_on,
      headcount, observed_at)
    select %1$L, %2$L, 'crust', %3$L, %4$L,
      (date '2022-01-01' + pg_catalog.make_interval(months => month_index))::pg_catalog.date,
      (date '2022-01-01' + pg_catalog.make_interval(months => month_index))::pg_catalog.date + 10,
      month_index + 1, timestamptz '2024-03-05 10:00+00'
    from pg_catalog.generate_series(0, 23) as month_index$q$,
    pg_temp.tid(p_n), pg_temp.fetch_of(p_n, date '2026-01-01'), p_function, p_label))
$function$;
grant execute on function pg_temp.months(integer, text, text) to public;
select pg_temp.mkco(n) from pg_catalog.generate_series(5, 7) as n;
select pg_temp.fx(n, date '2026-01-01', 'completed', null, 'stored', timestamptz '2024-03-05 10:00+00')
from pg_catalog.generate_series(5, 7) as n;
select pg_temp.months(n, team.function_key, team.label)
from pg_catalog.generate_series(5, 7) as n
cross join (values ('sales', 'Sales'), ('engineering', 'Engineering'), ('legal', 'Legal'))
  as team(function_key, label);

select is(pg_temp.co(pg_temp.dn(array[5, 6, 7], array['2023-06-15', '2023-06-15', '2023-06-15'],
    array['sales', 'engineering', null]), 5) -> 'functionMonths',
  pg_catalog.jsonb_build_array(
    pg_temp.tm('sales', '2023-06-01', '2023-06-11', 18, 1),
    pg_temp.tm('sales', '2023-07-01', '2023-07-11', 19, 1)),
  'a company asked about one team on one day gets that team''s two neighbouring months of its twenty-four');
select is(pg_temp.co(pg_temp.dn(array[5, 6, 7], array['2023-06-15', '2023-06-15', '2023-06-15'],
    array['sales', 'engineering', null]), 6) -> 'functionMonths',
  pg_catalog.jsonb_build_array(
    pg_temp.tm('engineering', '2023-06-01', '2023-06-11', 18, 1),
    pg_temp.tm('engineering', '2023-07-01', '2023-07-11', 19, 1)),
  'another company in the batch gets its own team''s months and not the first company''s');
select is(pg_temp.co(pg_temp.dn(array[5, 6, 7], array['2023-06-15', '2023-06-15', '2023-06-15'],
    array['sales', 'engineering', null]), 7) -> 'functionMonths', '[]'::jsonb,
  'a company in the batch that asked for no team gets no month although it holds three teams');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.co(pg_temp.dn(array[5, 5, 5, 5, 5],
      array['2022-06-15', '2023-06-15', '2023-11-15', '2022-06-15', '2023-06-15'],
      array['sales', 'sales', 'sales', 'engineering', 'engineering']), 5) -> 'functionMonths')
    as month_json), 10,
  'three days of one team and two of another return at most two months each, ten in all');
select is((select pg_catalog.string_agg(distinct month_json ->> 'functionKey', ',')
  from pg_catalog.jsonb_array_elements(pg_temp.co(pg_temp.dn(array[5, 5, 5, 5, 5],
      array['2022-06-15', '2023-06-15', '2023-11-15', '2022-06-15', '2023-06-15'],
      array['sales', 'sales', 'sales', 'engineering', 'engineering']), 5) -> 'functionMonths')
    as month_json), 'engineering,sales',
  'and none of the third team the company holds');

-- ---------------------------------------------------------------------------
-- Companies: untracked, dormant, and the order of a batch
-- ---------------------------------------------------------------------------

select is(pg_temp.co(pg_temp.d1(1, '2024-01-11'), 1) ->> 'trackingStatus', 'tracked',
  'a tracked company says so');
select is(pg_temp.co(pg_temp.d1(2, '2023-01-02'), 2) ->> 'trackingStatus', 'dormant',
  'a dormant company says so');
select is(pg_temp.co(pg_temp.d1(2, '2023-01-02'), 2) -> 'headcountPoints',
  pg_catalog.jsonb_build_array(pg_temp.pt('crust', '2023-01-02', 7)),
  'and returns its history');
select is(pg_temp.co(pg_temp.d1(99, '2024-01-11'), 99), pg_catalog.jsonb_build_object(
    'marketCompanyId', pg_temp.tid(99), 'trackingStatus', 'untracked', 'listedOn', null,
    'fundingStoredOn', null, 'rounds', '[]'::jsonb, 'headcountPoints', '[]'::jsonb,
    'functionMonths', '[]'::jsonb),
  'a company that does not exist is untracked, with nothing');
select is((select pg_catalog.string_agg(company_json ->> 'marketCompanyId', ',' order by position)
  from pg_catalog.jsonb_array_elements(pg_temp.dn(array[3, 1, 99, 1, 2], array['2024-01-11', '2024-01-11',
    '2024-01-11', '2024-01-12', '2024-01-11'], array[null, null, null, null, null]::text[]) -> 'companies_json')
    with ordinality as company(company_json, position)),
  (select pg_catalog.string_agg(id::text, ',' order by id)
   from (values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3)), (pg_temp.tid(99))) as ids(id)),
  'a batch returns each distinct company once, ordered by id');

-- ---------------------------------------------------------------------------
-- The settings follow the policy in force
-- ---------------------------------------------------------------------------

select is(pg_temp.save('{"company_as_of_headcount_tolerance_months": 6}'), 'changed',
  'a Member saves a new tolerance');
select is(pg_temp.d1(1, '2024-01-11') -> 'settings_json',
  pg_catalog.jsonb_build_object('policyVersion', 2, 'headcountToleranceMonths', 6,
    'earlyJoinerHeadcountUnder', 50, 'earlyJoinerBeforeStageRank', 5),
  'the next read carries the new version and the tolerance');
select is(pg_temp.save('{"company_as_of_headcount_tolerance_months": 13}'), 'invalid_request',
  'the save door refuses a tolerance above 12');
select is(pg_temp.save('{"company_early_joiner_headcount_under": 1}'), 'invalid_request',
  'and an early joiner headcount of one');
select is(pg_temp.save('{"company_early_joiner_before_stage_rank": 12}'), 'invalid_request',
  'and a stage rank above 11');
select is(pg_temp.save('{"company_early_joiner_headcount_under": 200,
  "company_early_joiner_before_stage_rank": 3}'), 'changed', 'it accepts both early joiner settings');
select is(pg_temp.d1(1, '2024-01-11') -> 'settings_json',
  pg_catalog.jsonb_build_object('policyVersion', 3, 'headcountToleranceMonths', 6,
    'earlyJoinerHeadcountUnder', 200, 'earlyJoinerBeforeStageRank', 3),
  'and the next read carries them');

select * from finish();
rollback;
