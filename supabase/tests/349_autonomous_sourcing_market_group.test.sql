-- PRO-657. The market group of a Role's target list. The claim that opens a cycle adds the market
-- companies that fit the Role, best fresh openness score first, five a cycle and never past 30 queued
-- market-only companies; the one order puts a company that gained a strong signal after the Role listed it
-- first, until the Role's next dispatched search of it; a dispatched search keeps the kinds of the
-- company's live signals; and the judge's input carries no signal. Every acceptance criterion of the
-- ticket is one of the stories below.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time. The
-- targets the order stories need to be older than a signal are written a day back, and the policy's four
-- market numbers are changed on version 1 inside this suite's own rolled-back transaction, with the
-- immutability trigger off, to reach their limits without writing a policy version.
begin;
select plan(105);

create temporary table mg_helpers (signature text primary key, volatility text, definer boolean)
  on commit drop;
insert into mg_helpers (signature, volatility, definer) values
  ('private.market_company_matched_industries(text[], text[])', 'i', false),
  ('private.market_company_fit(text[], text[], integer, date, integer, integer, date)', 'i', false),
  ('private.market_openness_is_fresh(date, date)', 'i', false),
  ('private.market_openness_fresh_score(integer, date, date)', 'i', false),
  ('private.autonomous_sourcing_role_market_industries(uuid)', 's', true),
  ('private.autonomous_sourcing_market_room(uuid, uuid)', 's', true),
  ('private.autonomous_sourcing_market_candidates(uuid, uuid)', 's', true),
  ('private.autonomous_sourcing_market_signal_kinds(uuid)', 's', true),
  ('private.select_market_target_companies(uuid)', 'v', true);
grant select on mg_helpers to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from mg_helpers as helper
  where pg_catalog.to_regprocedure(helper.signature) is not null),
  9, 'the nine helpers exist');
select is((select pg_catalog.count(*)::integer
  from mg_helpers as helper
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')),
  0, 'no role runs a helper');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join mg_helpers as helper on proc_row.oid = helper.signature::pg_catalog.regprocedure),
  'autonomous_sourcing_market_candidates:s:true:true,autonomous_sourcing_market_room:s:true:true,'
  || 'autonomous_sourcing_market_signal_kinds:s:true:true,'
  || 'autonomous_sourcing_role_market_industries:s:true:true,market_company_fit:i:false:true,'
  || 'market_company_matched_industries:i:false:true,market_openness_fresh_score:i:false:true,'
  || 'market_openness_is_fresh:i:false:true,select_market_target_companies:v:true:true',
  'the pure rules are immutable, the readers stable and the select volatile, every one with an empty search path');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select proc_row.proname::text as name from pg_catalog.pg_proc as proc_row
      join mg_helpers as helper on proc_row.oid = helper.signature::pg_catalog.regprocedure
    union all select conname::text from pg_catalog.pg_constraint
      where conname in ('autonomous_sourcing_policy_versions_market_targets_check',
        'autonomous_sourcing_policy_versions_market_fit_check',
        'autonomous_sourcing_searches_market_kinds_check',
        'market_companies_queue_first_signal_fkey', 'market_companies_queue_first_pair_check')) as named),
  56, 'the longest identifier this change adds is 56 characters, under the 63 character cut');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_market_targets_check',
    'autonomous_sourcing_policy_versions_market_fit_check',
    'autonomous_sourcing_searches_market_kinds_check',
    'market_companies_queue_first_signal_fkey', 'market_companies_queue_first_pair_check')
    and constraint_row.convalidated),
  5, 'the two policy checks, the kinds check, the stamp pair check and the signal key exist and are validated');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || type_row.typname
    || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_type as type_row on type_row.oid = attribute_row.atttypid
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname in ('market_targets_per_cycle', 'market_targets_max',
      'market_fit_min_headcount', 'market_fit_headcount_max_age_days')),
  'market_fit_headcount_max_age_days:int2:30,market_fit_min_headcount:int4:200,'
  || 'market_targets_max:int2:30,market_targets_per_cycle:int2:5',
  'the four policy numbers are not null columns with their defaults');
select is((select policy_row.market_targets_per_cycle || ':' || policy_row.market_targets_max || ':'
    || policy_row.market_fit_min_headcount || ':' || policy_row.market_fit_headcount_max_age_days
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1),
  '5:30:200:30', 'policy version 1 reads the defaults with no new row');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and the migration added no policy version');
select is((select pg_catalog.string_agg(attribute_row.attrelid::pg_catalog.regclass::text || '.'
    || attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod)
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  where (attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
      and attribute_row.attname in ('queue_first_signal_at', 'queue_first_signal_id'))
    or (attribute_row.attrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
      and attribute_row.attname = 'market_signal_kinds')),
  'app.autonomous_sourcing_searches.market_signal_kinds:text[]:false,'
  || 'app.market_companies.queue_first_signal_at:timestamp with time zone:false,'
  || 'app.market_companies.queue_first_signal_id:uuid:false',
  'the stamp and the search snapshot are nullable columns');
select is((select pg_catalog.count(*)::integer from (
    select attribute_row.attrelid, attribute_row.attnum
    from pg_catalog.pg_attribute as attribute_row
    where (attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in ('queue_first_signal_at', 'queue_first_signal_id'))
      or (attribute_row.attrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
        and attribute_row.attname = 'market_signal_kinds')
      or (attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('market_targets_per_cycle', 'market_targets_max',
          'market_fit_min_headcount', 'market_fit_headcount_max_age_days'))) as columns_row
  join pg_catalog.pg_description as description_row
    on description_row.objoid = columns_row.attrelid and description_row.objsubid = columns_row.attnum
    and description_row.description like 'PRO-657.%')
  + (select pg_catalog.count(*)::integer from mg_helpers as helper
    where pg_catalog.obj_description(helper.signature::pg_catalog.regprocedure, 'pg_proc') like 'PRO-657.%'),
  16, 'seven columns and nine helpers carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261123191615'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261123161238' and revision.revision <= '20261123191615'), 1,
  'and it is the only revision after the learning activation up to its own');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 349xxxx
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000034901');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000349' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

-- The policy's four market numbers, changed on version 1 and back by the story that needs them.
create function pg_temp.limits(p_per_cycle integer, p_max integer, p_headcount integer,
  p_age integer) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_policy_versions disable trigger autonomous_sourcing_policy_versions_immutable;
  update app.autonomous_sourcing_policy_versions set market_targets_per_cycle = p_per_cycle,
    market_targets_max = p_max, market_fit_min_headcount = p_headcount,
    market_fit_headcount_max_age_days = p_age where version_number = 1;
  alter table app.autonomous_sourcing_policy_versions enable trigger autonomous_sourcing_policy_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.limits(integer, integer, integer, integer) to public;

create function pg_temp.policy() returns uuid language sql as $function$
  select pg_temp.q($q$select id::text from private.current_autonomous_sourcing_policy()$q$)::uuid
$function$;
grant execute on function pg_temp.policy() to public;

-- Every market company this suite did not write is dormant and scored today, so no candidate comes from
-- a row another test left in the local database.
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 1,
    openness_score = 0,
    openness_scored_on = pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())),
    openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
    openness_rule_version = 'market-signal-rules-v1'
  where id::text not like '00000000-0000-4000-8000-00000349%'$q$);

-- A market company written directly: the tracking doors are another suite. The snapshot and the score
-- are given in days before today; a null score leaves the company unscored.
create function pg_temp.mk_market(p_n integer, p_exa text, p_name text, p_domain text,
  p_industries text[], p_headcount integer, p_snapshot_days integer, p_score integer,
  p_scored_days integer default 0, p_status text default 'tracked') returns void
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      domain, industries, latest_headcount, latest_snapshot_on, entry_reason, tracking_status,
      quiet_since, openness_score, openness_scored_on, openness_policy_version_id,
      openness_rule_version)
    values (%L, %L, %L, %L, %L, %L,
      case when %L::integer is not null then pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())) - %L::integer end,
      'role_target', %L,
      case when %L = 'dormant' then pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())) - 50 end,
      %L,
      case when %L::integer is not null then pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())) - %L::integer end,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end)$q$,
    pg_temp.tid(p_n), p_exa, p_name, p_domain, p_industries, p_headcount,
    p_snapshot_days, p_snapshot_days, p_status, p_status, p_score,
    p_score, p_scored_days, p_score, p_score));
end
$function$;
grant execute on function pg_temp.mk_market(integer, text, text, text, text[], integer, integer,
  integer, integer, text) to public;

-- A Role with an approved Role Brain, the given Role Brain target companies, and a switched-on settings
-- row written directly, so the switch's own doors have not run.
create function pg_temp.mk_role(p_n integer, p_targets text[] default array[]::text[],
  p_enabled boolean default true) returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Mg Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'mg-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  select new_version_id, 'target-' || listed.position::text, 'target_company', listed.name,
    (listed.position - 1)::integer, 'human_authored', pg_temp.tid(11)
  from pg_catalog.unnest(p_targets) with ordinality as listed(name, position);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  if p_enabled then
    insert into app.autonomous_sourcing_settings (role_id, enabled,
      enabled_changed_by_member_id, enabled_changed_at)
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now() - interval '1 day');
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], boolean) to public;

-- A target of a Role written directly, with one source row of its group, and the id it was given.
create function pg_temp.add_target(p_role integer, p_exa text, p_name text, p_group text,
  p_status text default 'queued', p_ordinal integer default 1, p_reason text default 'Fixture reason',
  p_domain text default null, p_removed boolean default false, p_age_days integer default 1)
returns void language plpgsql as $function$
declare
  caller text := current_user;
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, domain, source_group, status, excluded, removed_at,
    added_by_member_id, created_at, updated_at)
  values (new_id, pg_temp.tid(p_role * 100), 'exa', p_exa, p_name, p_domain, p_group, p_status,
    p_removed, case when p_removed then pg_catalog.now() end,
    case when p_group = 'member' then pg_temp.tid(11) end,
    pg_catalog.now() - pg_catalog.make_interval(days => p_age_days),
    pg_catalog.now() - pg_catalog.make_interval(days => p_age_days));
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal, first_seen_at, last_seen_at)
  values (pg_temp.tid(p_role * 100), new_id, p_group, p_reason, p_ordinal,
    pg_catalog.now() - pg_catalog.make_interval(days => p_age_days),
    pg_catalog.now() - pg_catalog.make_interval(days => p_age_days));
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.add_target(integer, text, text, text, text, integer, text, text,
  boolean, integer) to public;

-- The Exa ids of a Role's targets in the order of the one order helper, one string.
create function pg_temp.ord(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      coalesce(target_row.provider_company_id, target_row.name), ',' order by ordered.list_position)
    from private.autonomous_sourcing_target_order(%L) as ordered
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = ordered.target_company_id$q$, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.ord(integer) to public;

create function pg_temp.cands(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      candidate.exa_company_id, ',' order by candidate.candidate_rank)
    from private.autonomous_sourcing_market_candidates(%L, %L) as candidate$q$,
    pg_temp.tid(p_role * 100), pg_temp.policy())), '')
$function$;
-- How many companies a cycle of the Role may still add under the current policy version.
create function pg_temp.room(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_market_room(%L, %L)::text$q$,
    pg_temp.tid(p_role * 100), pg_temp.policy()))
$function$;
grant execute on function pg_temp.room(integer) to public;
-- What a Role's market-only targets hold: Exa id, status and the reason of its one market source, in
-- the order the select added them.
create function pg_temp.market_rows(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      target_row.provider_company_id || '/' || target_row.status || '/' || source_row.ordinal::text
        || '/' || source_row.reason, ',' order by source_row.ordinal)
    from app.autonomous_sourcing_target_companies as target_row
    join app.autonomous_sourcing_target_company_sources as source_row
      on source_row.target_company_id = target_row.id and source_row.source_group = 'market'
    where target_row.role_id = %L and target_row.source_group = 'market'
      and target_row.created_at = pg_catalog.transaction_timestamp()$q$, pg_temp.tid(p_role * 100))), '')
$function$;
create function pg_temp.keys(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_role_market_industries(%L)::text$q$,
    pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.audits(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events
    where action = 'autonomous_sourcing.market_targets_added' and resource_id = %L$q$,
    pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.cands(integer), pg_temp.market_rows(integer),
  pg_temp.keys(integer), pg_temp.audits(integer) to public;

-- A cycle the way a Member asks for it, and the worker's first claim of it.
create temporary table mg_cycles (role_n integer primary key, cycle_id uuid, claim_token uuid)
  on commit drop;
grant all on mg_cycles to public;
create function pg_temp.reqc(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000034901', pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'requested' then
    insert into mg_cycles (role_n, cycle_id) values (p_role, result.cycle_id)
    on conflict (role_n) do update set cycle_id = excluded.cycle_id;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.claimc(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.claim_autonomous_sourcing_cycle(
    (select cycle_id from mg_cycles where role_n = p_role));
  execute pg_catalog.format('set local role %I', caller);
  update mg_cycles set claim_token = result.claim_token where role_n = p_role;
  return result.outcome;
end
$function$;
create function pg_temp.lapse(p_role integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
    pg_catalog.now() - interval '1 second' where id = (select job_run_id
    from app.autonomous_sourcing_cycles where id = %L)$q$,
    (select cycle_id from mg_cycles where role_n = p_role)))
$function$;
create function pg_temp.cstatus(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select status from app.autonomous_sourcing_cycles
    where id = %L$q$, (select cycle_id from mg_cycles where role_n = p_role)))
$function$;
grant execute on function pg_temp.reqc(integer), pg_temp.claimc(integer), pg_temp.lapse(integer),
  pg_temp.cstatus(integer) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000034901', 'mg-active@example.test',
   'Active Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Mg Alpha', 'mg-alpha', 'mgalpha.example.test', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'mg-fixture-1', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal)
values (pg_temp.tid(51), 'what_they_do', 'Mg Alpha sells payment software to retailers.', 0),
  (pg_temp.tid(51), 'talent_source', 'Hires from payment firms.', 0);
reset role;

-- ---------------------------------------------------------------------------
-- The shared SQL and TypeScript fit vectors
-- ---------------------------------------------------------------------------

create temporary table mg_vectors on commit drop as
select $vectors$
{
  "schemaVersion": 1,
  "fit": [
    {
      "name": "fits exactly at the floor and at the oldest snapshot",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 200,
      "latestSnapshotOn": "2026-11-01",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software"]
    },
    {
      "name": "one person under the floor",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 199,
      "latestSnapshotOn": "2026-11-01",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_below_floor",
      "expectedMatched": []
    },
    {
      "name": "a snapshot one day too old",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 200,
      "latestSnapshotOn": "2026-10-31",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_stale",
      "expectedMatched": []
    },
    {
      "name": "a snapshot dated after the day still counts",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 200,
      "latestSnapshotOn": "2026-12-02",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software"]
    },
    {
      "name": "a snapshot too old and a headcount under the floor is stale first",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 10,
      "latestSnapshotOn": "2026-01-01",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_stale",
      "expectedMatched": []
    },
    {
      "name": "no headcount",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": null,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_unknown",
      "expectedMatched": []
    },
    {
      "name": "a headcount with no snapshot day",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": null,
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_unknown",
      "expectedMatched": []
    },
    {
      "name": "a Role whose companies have no industries fits nothing",
      "industries": ["Software"],
      "roleIndustryKeys": [],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "no_role_industries",
      "expectedMatched": []
    },
    {
      "name": "a Role with no industries is refused before the company is read",
      "industries": [],
      "roleIndustryKeys": [],
      "latestHeadcount": null,
      "latestSnapshotOn": null,
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "no_role_industries",
      "expectedMatched": []
    },
    {
      "name": "a company with no industries",
      "industries": [],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "no_industries",
      "expectedMatched": []
    },
    {
      "name": "a company whose only industry is blank",
      "industries": ["   "],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "no_industries",
      "expectedMatched": []
    },
    {
      "name": "no shared industry",
      "industries": ["Banking"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "industry_mismatch",
      "expectedMatched": []
    },
    {
      "name": "no shared industry is refused before the headcount is read",
      "industries": ["Banking"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": null,
      "latestSnapshotOn": null,
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "industry_mismatch",
      "expectedMatched": []
    },
    {
      "name": "a tab is not trimmed from a label",
      "industries": ["\tsoftware"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "industry_mismatch",
      "expectedMatched": []
    },
    {
      "name": "case and spaces at the ends do not matter",
      "industries": [" SOFTWARE "],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": [" SOFTWARE "]
    },
    {
      "name": "spaces inside a label do matter",
      "industries": ["Fin  Tech"],
      "roleIndustryKeys": ["fin tech"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": "industry_mismatch",
      "expectedMatched": []
    },
    {
      "name": "two labels of one key match once, as the first was written",
      "industries": ["Software", "software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software"]
    },
    {
      "name": "matches keep the company's order",
      "industries": ["Fintech", "Software", "Payments"],
      "roleIndustryKeys": ["payments", "software"],
      "latestHeadcount": 500,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software", "Payments"]
    },
    {
      "name": "a floor of one person",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 1,
      "latestSnapshotOn": "2026-11-30",
      "minHeadcount": 1,
      "headcountMaxAgeDays": 30,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software"]
    },
    {
      "name": "a snapshot of the day itself with an age of one day",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 200,
      "latestSnapshotOn": "2026-12-01",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 1,
      "asOf": "2026-12-01",
      "expectedReason": null,
      "expectedMatched": ["Software"]
    },
    {
      "name": "a snapshot older than a one day age",
      "industries": ["Software"],
      "roleIndustryKeys": ["software"],
      "latestHeadcount": 200,
      "latestSnapshotOn": "2026-11-29",
      "minHeadcount": 200,
      "headcountMaxAgeDays": 1,
      "asOf": "2026-12-01",
      "expectedReason": "headcount_stale",
      "expectedMatched": []
    }
  ],
  "freshScore": [
    {
      "name": "scored today",
      "score": 40,
      "scoredOn": "2026-12-01",
      "asOf": "2026-12-01",
      "expected": 40
    },
    {
      "name": "scored one day ago",
      "score": 40,
      "scoredOn": "2026-11-30",
      "asOf": "2026-12-01",
      "expected": 40
    },
    {
      "name": "scored two days ago is the oldest that counts",
      "score": 40,
      "scoredOn": "2026-11-29",
      "asOf": "2026-12-01",
      "expected": 40
    },
    {
      "name": "scored three days ago counts as nothing",
      "score": 40,
      "scoredOn": "2026-11-28",
      "asOf": "2026-12-01",
      "expected": 0
    },
    {
      "name": "never scored",
      "score": null,
      "scoredOn": null,
      "asOf": "2026-12-01",
      "expected": 0
    },
    {
      "name": "a fresh score of zero",
      "score": 0,
      "scoredOn": "2026-12-01",
      "asOf": "2026-12-01",
      "expected": 0
    },
    {
      "name": "a day after the day still counts",
      "score": 40,
      "scoredOn": "2026-12-02",
      "asOf": "2026-12-01",
      "expected": 40
    },
    {
      "name": "across a month end",
      "score": 7,
      "scoredOn": "2026-11-30",
      "asOf": "2026-12-02",
      "expected": 7
    },
    {
      "name": "across a month end, one day too old",
      "score": 7,
      "scoredOn": "2026-11-30",
      "asOf": "2026-12-03",
      "expected": 0
    }
  ]
}
$vectors$::jsonb as doc;
grant select on mg_vectors to public;

select is((select pg_catalog.jsonb_array_length(doc -> 'fit') from mg_vectors), 21,
  'the vector file holds 21 fit cases');
select is(pg_temp.q($q$select coalesce(pg_catalog.string_agg(vector.name, ' | ' order by vector.name), '')
  from mg_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mg_vectors.doc -> 'fit') as vector(
    name text, industries text[], "roleIndustryKeys" text[], "latestHeadcount" integer,
    "latestSnapshotOn" date, "minHeadcount" integer, "headcountMaxAgeDays" integer,
    "asOf" date, "expectedReason" text, "expectedMatched" text[])
  where private.market_company_fit(vector.industries, vector."roleIndustryKeys",
      vector."latestHeadcount", vector."latestSnapshotOn", vector."minHeadcount",
      vector."headcountMaxAgeDays", vector."asOf") is distinct from vector."expectedReason"$q$),
  '', 'SQL reads every fit vector as TypeScript does');
select is(pg_temp.q($q$select coalesce(pg_catalog.string_agg(vector.name, ' | ' order by vector.name), '')
  from mg_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mg_vectors.doc -> 'fit') as vector(
    name text, industries text[], "roleIndustryKeys" text[], "expectedReason" text,
    "expectedMatched" text[])
  where vector."expectedReason" is null
    and private.market_company_matched_industries(vector.industries, vector."roleIndustryKeys")
      is distinct from vector."expectedMatched"$q$),
  '', 'and every company that fits keeps the labels TypeScript keeps');
select is((select pg_catalog.jsonb_array_length(doc -> 'freshScore') from mg_vectors), 9,
  'the vector file holds nine score freshness cases');
select is(pg_temp.q($q$select coalesce(pg_catalog.string_agg(vector.name, ' | ' order by vector.name), '')
  from mg_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mg_vectors.doc -> 'freshScore') as vector(
    name text, score integer, "scoredOn" date, "asOf" date, expected integer)
  where private.market_openness_fresh_score(vector.score, vector."scoredOn", vector."asOf")
    is distinct from vector.expected$q$),
  '', 'SQL counts every score as TypeScript does');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from mg_vectors
  cross join lateral pg_catalog.jsonb_to_recordset(mg_vectors.doc -> 'fit') as vector(
    "expectedReason" text)
  where vector."expectedReason" is not null$q$), '14',
  'fourteen of the fit cases are refusals and seven fit');

-- The policy's limits, as a check refuses them. Each statement is undone.
select is((select pg_catalog.string_agg(pg_temp.trap(pg_catalog.format($q$insert into
      app.autonomous_sourcing_policy_versions (version_number, origin, cycle_cap_micro_usd,
        monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
        market_targets_per_cycle, market_targets_max, market_fit_min_headcount,
        market_fit_headcount_max_age_days)
      values (99, 'migration', 1, 1, 1, 1, %s)$q$, probe.numbers)), ',' order by probe.position)
  from (values (1, '0, 0, 1, 1'), (2, '50, 500, 10000000, 365'), (3, '51, 30, 200, 30'),
    (4, '5, 501, 200, 30'), (5, '5, 30, 0, 30'), (6, '5, 30, 10000001, 30'),
    (7, '5, 30, 200, 0'), (8, '5, 30, 200, 366'), (9, '-1, 30, 200, 30'))
    as probe(position, numbers)),
  'ok,ok,autonomous_sourcing_policy_versions_market_targets_check,'
  || 'autonomous_sourcing_policy_versions_market_targets_check,'
  || 'autonomous_sourcing_policy_versions_market_fit_check,'
  || 'autonomous_sourcing_policy_versions_market_fit_check,'
  || 'autonomous_sourcing_policy_versions_market_fit_check,'
  || 'autonomous_sourcing_policy_versions_market_fit_check,'
  || 'autonomous_sourcing_policy_versions_market_targets_check',
  'each number is held to its range, both ends included');

-- ---------------------------------------------------------------------------
-- Fixtures of the stories
-- ---------------------------------------------------------------------------

-- A signal written directly, a news signal not live unless said so, and the helpers of the signals
-- apply door, as suite 343 calls it.
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text,
  p_occurred date, p_live boolean default true, p_ended date default null,
  p_key text default null) returns void
language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort');
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id,
      kind, origin, strength, occurred_on, ended_on, last_confirmed_on, is_live, source_url,
      rule_version, policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_company), p_kind,
    case when is_data then 'data_rule' else 'news_research' end, p_strength, p_occurred,
    p_ended, case when is_data then p_occurred end, p_live,
    case when is_data then null else 'https://news.example/' || p_n::text end,
    case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    coalesce(p_key, p_kind || ':' || p_occurred::text)));
end
$function$;
create function pg_temp.fp(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.market_signal_input_fingerprint(%L)$q$,
    pg_temp.tid(p_company)))
$function$;
create function pg_temp.rules() returns jsonb language sql as $function$
  select pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
    from private.current_autonomous_sourcing_policy() as policy_row$q$)::jsonb
$function$;
create function pg_temp.r(p_kind text, p_state text, p_strength text default null,
  p_occurred date default null, p_function text default null) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'kind', p_kind, 'functionKey', p_function, 'state', p_state,
    'strength', case when p_state = 'true' then p_strength end,
    'occurredOn', case when p_state = 'true' then p_occurred::text end,
    'dedupeKey', case when p_state = 'true'
      then p_kind || ':' || coalesce(p_function || ':', '') || p_occurred::text end,
    'evidence', case when p_state = 'true' then '{"figure": 7}'::jsonb end,
    'live', p_state = 'true')
$function$;
create function pg_temp.slots() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(pg_temp.r('recent_raise', 'unknown'),
      pg_temp.r('hiring_slowdown', 'unknown'))
    || (select pg_catalog.jsonb_agg(pg_temp.r('function_shrinking', 'unknown', null, null, team.name)
      order by team.name)
      from pg_catalog.unnest(array['sales', 'engineering', 'product', 'marketing', 'customer_success',
        'operations', 'finance', 'people', 'design', 'legal', 'research', 'consulting']) as team(name))
$function$;
create function pg_temp.der(p_score integer, p_live jsonb, p_s jsonb, p_h jsonb, p_v jsonb)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', p_score,
    'liveSignalIds', p_live,
    'rules', pg_catalog.jsonb_build_array(p_s, p_h, p_v) || pg_temp.slots())
$function$;
create function pg_temp.idle_s() returns jsonb language sql as $function$
  select pg_temp.r('stalled_funding', 'unknown')
$function$;
create function pg_temp.idle_h() returns jsonb language sql as $function$
  select pg_temp.r('headcount_shrinking', 'unknown')
$function$;
create function pg_temp.idle_v() returns jsonb language sql as $function$
  select pg_temp.r('vesting_cohort', 'unknown')
$function$;
create function pg_temp.ap(p_company integer, p_derivation jsonb) returns text
language plpgsql as $function$
begin
  return pg_temp.wj(pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, %L, %L::jsonb, 'market-signal-rules-v1', %L::jsonb)$q$,
    pg_temp.tid(p_company), pg_temp.fp(p_company), pg_temp.today(), pg_temp.policy(),
    pg_temp.rules(), p_derivation)) ->> 'outcome';
end
$function$;
-- The queue-first stamp of a market company: null, or whether it is this transaction's time and
-- the signal it names.
create function pg_temp.stamp(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select case when company_row.queue_first_signal_at is null
      then 'null' else (company_row.queue_first_signal_at = pg_catalog.transaction_timestamp())::text
      || ':' || company_row.queue_first_signal_id::text end
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(p_company)))
$function$;
create function pg_temp.sig(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select signal_row.kind || ':' || signal_row.strength
      || ':' || signal_row.is_live::text
    from app.market_signals as signal_row where signal_row.id = %L$q$, pg_temp.tid(p_n)))
$function$;
create function pg_temp.chg(p_n integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason, ',' order by change_row.ctid)
    from app.market_signal_changes as change_row where change_row.market_signal_id = %L$q$,
    pg_temp.tid(p_n))), 'none')
$function$;
-- How many outbox rows, job runs and cycles there are: what a signal must leave as it was.
create function pg_temp.work() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.outbox_events)::text || ':'
    || (select pg_catalog.count(*) from app.job_runs)::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$)
$function$;
grant execute on function pg_temp.sg(integer, integer, text, text, date, boolean, date, text),
  pg_temp.fp(integer), pg_temp.rules(), pg_temp.r(text, text, text, date, text), pg_temp.slots(),
  pg_temp.der(integer, jsonb, jsonb, jsonb, jsonb), pg_temp.idle_s(), pg_temp.idle_h(),
  pg_temp.idle_v(), pg_temp.ap(integer, jsonb), pg_temp.stamp(integer), pg_temp.sig(integer),
  pg_temp.chg(integer), pg_temp.work() to public;

-- Roles: 1 the fit story, 2 a Role none of whose companies has an industry, 3 a Role switched off
-- after its cycle was asked for, 4 a Role whose company has no market row, 5 the limits, 6 the policy
-- numbers, 7 the order, 8 the stamp, 9 a cycle through the dispatch, 10 and 11 the gate, 12 the order
-- with no market data.
set local role provena_migrator;
select pg_temp.mk_role(1);
select pg_temp.mk_role(2);
select pg_temp.mk_role(3);
select pg_temp.mk_role(4);
select pg_temp.mk_role(5);
select pg_temp.mk_role(6);
select pg_temp.mk_role(7, array['Mention Co']);
select pg_temp.mk_role(8);
select pg_temp.mk_role(9, array['Disp One', 'Disp Two', 'Disp Three']);
select pg_temp.mk_role(10);
select pg_temp.mk_role(11);
select pg_temp.mk_role(12);
reset role;

-- The market: twenty-three companies of the story of Role 1, and the companies of its other Roles.
select pg_temp.mk_market(1, 'exa-m01', 'Mk Best', null, array['Software'], 500, 1, 90);
select pg_temp.mk_market(22, 'exa-m22', 'Mk Quartz', null, array['Quartz Mining', 'Software'], 400, 1, 85);
select pg_temp.mk_market(2, 'exa-m02', 'Mk Fintech', null, array['FINTECH'], 300, 30, 80);
select pg_temp.mk_market(3, 'exa-m03', 'Mk Floor', null, array['Software'], 200, 29, 70);
select pg_temp.mk_market(4, 'exa-m04', 'Mk Wrong Industry', null, array['Banking'], 5000, 1, 999);
select pg_temp.mk_market(5, 'exa-m05', 'Mk Below Floor', null, array['Software'], 199, 1, 500);
select pg_temp.mk_market(6, 'exa-m06', 'Mk Stale Headcount', null, array['Software'], 900, 31, 400);
select pg_temp.mk_market(7, 'exa-m07', 'Mk No Industries', null, array[]::text[], 900, 1, 300);
select pg_temp.mk_market(8, 'exa-m08', 'Mk Stale Score', null, array['Software'], 900, 1, 600, 3);
select pg_temp.mk_market(9, 'exa-m09', 'Mk Zero Score', null, array['Software'], 900, 1, 0);
select pg_temp.mk_market(10, 'exa-m10', 'Mk Dormant', null, array['Software'], 900, 1, 200, 0, 'dormant');
select pg_temp.mk_market(11, 'exa-m11', 'Mk Unscored', null, array['Software'], 900, 1, null);
select pg_temp.mk_market(12, 'exa-m12', 'Mk Two Industries', null, array['Software', 'Fintech'], 250, 0, 60);
select pg_temp.mk_market(13, 'exa-m13', 'Mk Thirteen', null, array['Software'], 260, 0, 50);
select pg_temp.mk_market(14, 'exa-m14', 'Mk Fourteen', null, array['Software'], 270, 0, 40);
select pg_temp.mk_market(15, 'exa-m15', 'Mk Fifteen', null, array['Software'], 280, 0, 40);
select pg_temp.mk_market(16, 'exa-m16', 'Mk Sixteen', null, array['Software'], 270, 0, 40);
select pg_temp.mk_market(17, 'exa-m17', 'Mk Seventeen', null, array['Software'], 700, 0, 95);
select pg_temp.mk_market(18, 'exa-m18', 'Barred Mk Labs', null, array['Software'], 700, 0, 94);
select pg_temp.mk_market(19, 'exa-m19', 'Mk Nineteen', null, array['Software'], 700, 0, 93);
select pg_temp.mk_market(20, 'exa-m20', 'Mk Twenty', null, array['Software'], 700, 0, 92);
select pg_temp.mk_market(21, 'exa-m21', 'Mk Twenty One', null, array['Software'], 700, 0, 91);
select pg_temp.mk_market(23, 'exa-m23', 'Mk Twenty Three', 'sub.barreddomain.example.test',
  array['Software'], 700, 0, 96);
-- The companies the Roles hold: the first with the industries the Role's list gives it, an unscored one,
-- one with none, and one a Member removed with an industry no other company has.
select pg_temp.mk_market(101, 'exa-r1', 'Mk R One', null, array['Software', 'Fintech'], 5000, 0, null);
select pg_temp.mk_market(102, 'exa-rz', 'Mk Zebra', null, array['Zebra'], 5000, 0, null);
select pg_temp.mk_market(103, 'exa-r2', 'Mk R Two', null, array[]::text[], 5000, 0, null);
select pg_temp.mk_market(104, 'exa-r3', 'Mk R Three', null, array['Software'], 5000, 0, null);
select pg_temp.mk_market(105, 'exa-r5', 'Mk R Five', null, array['Software'], 5000, 0, null);
select pg_temp.mk_market(106, 'exa-r6', 'Mk R Six', null, array['Software'], 5000, 0, null);
select pg_temp.mk_market(141, 'exa-g1', 'Mk G One', null, array['Software'], 5000, 0, null);
select pg_temp.mk_market(142, 'exa-g2', 'Mk G Two', null, array['Obscure Industry'], 5000, 0, null);

-- Role 1 lists a company, two the market also has, a company a Member added and two removed ones; an
-- exclusion covers a company by its id, one by its website and one by its name.
select pg_temp.add_target(1, 'exa-r1', 'Mk R One', 'recommended', 'queued', 1);
select pg_temp.add_target(1, 'exa-m20', 'Mk Twenty', 'recommended', 'queued', 2);
select pg_temp.add_target(1, 'exa-m21', 'Mk Twenty One', 'member', 'queued', 1);
select pg_temp.add_target(1, 'exa-m19', 'Mk Nineteen', 'recommended', 'queued', 3, 'Fixture reason',
  null, true);
select pg_temp.add_target(1, 'exa-rz', 'Mk Zebra', 'recommended', 'queued', 4, 'Fixture reason',
  null, true);
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions (role_id, kind,
    origin, display_name, name_key, domain, provider, provider_company_id, created_by_member_id)
  values (%1$L, 'member_added', 'member', 'Excluded Elsewhere', 'excluded elsewhere', null, 'exa',
      'exa-m17', %2$L),
    (%1$L, 'member_added', 'member', 'Barred Domain', 'barred domain', 'barreddomain.example.test',
      null, null, %2$L),
    (%1$L, 'member_added', 'member', 'Barred Mk', 'barred mk', null, null, null, %2$L)$q$,
  pg_temp.tid(100), pg_temp.tid(11)));

-- ---------------------------------------------------------------------------
-- Who fits, and who is added
-- ---------------------------------------------------------------------------

select is(pg_temp.keys(1), '{fintech,software}',
  'a Role''s industries are the keys of the companies it points at, never a removed company''s');
select is(pg_temp.q($q$select pg_catalog.string_agg(market_row.exa_company_id || ':'
    || coalesce(private.market_company_fit(market_row.industries,
      private.autonomous_sourcing_role_market_industries('00000000-0000-4000-8000-000003490100'),
      market_row.latest_headcount, market_row.latest_snapshot_on, 200, 30,
      pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))), 'fits'),
    ',' order by market_row.exa_company_id)
  from app.market_companies as market_row
  where market_row.exa_company_id in ('exa-m04', 'exa-m05', 'exa-m06', 'exa-m07', 'exa-m08',
    'exa-m09', 'exa-m10', 'exa-m11')$q$),
  'exa-m04:industry_mismatch,exa-m05:headcount_below_floor,exa-m06:headcount_stale,'
  || 'exa-m07:no_industries,exa-m08:fits,exa-m09:fits,exa-m10:fits,exa-m11:fits',
  'the top-scored company of another industry, one under the floor, one with a stale headcount and one with no industry do not fit');
select is(pg_temp.cands(1),
  'exa-m01,exa-m22,exa-m02,exa-m03,exa-m12,exa-m13,exa-m15,exa-m14,exa-m16',
  'the candidates are the fitting companies with a fresh score above zero that the Role does not hold, best score first, then headcount, then Exa id');
select is(pg_temp.reqc(1), 'requested', 'a Member asks for the first cycle of Role 1');
select is(pg_temp.claimc(1), 'claimed', 'the worker claims it');
select is(pg_temp.market_rows(1),
  'exa-m01/queued/1/Software,exa-m22/queued/2/Software,exa-m02/queued/3/FINTECH,'
  || 'exa-m03/queued/4/Software,exa-m12/queued/5/Software, Fintech',
  'the claim added the five best, each queued with a market source naming only the industries it shares with the Role');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name || '/' || coalesce(target_row.domain, '-')
    || '/' || target_row.source_group || '/' || target_row.status, ',' order by source_row.ordinal)
  from app.autonomous_sourcing_target_companies as target_row
  join app.autonomous_sourcing_target_company_sources as source_row
    on source_row.target_company_id = target_row.id and source_row.source_group = 'market'
  where target_row.role_id = '00000000-0000-4000-8000-000003490100'
    and target_row.created_at = pg_catalog.transaction_timestamp()$q$),
  'Mk Best/-/market/queued,Mk Quartz/-/market/queued,Mk Fintech/-/market/queued,'
  || 'Mk Floor/-/market/queued,Mk Two Industries/-/market/queued',
  'each is a queued target of the market group with the company''s name');
select is(pg_temp.cstatus(1), 'planning', 'the cycle moved to planning in the same claim');
select is(pg_temp.cands(1), 'exa-m13,exa-m15,exa-m14,exa-m16',
  'the four companies the cycle did not take are still candidates, and the five it took are not');
select is(pg_temp.keys(1), '{fintech,software}',
  'a market-only company never adds to the Role''s industries');
select is(pg_temp.audits(1), '1', 'one audit row records the addition');
select is(pg_temp.q($q$select pg_catalog.string_agg(key, ',' order by key)
  from app.audit_events as audit_row
  cross join lateral pg_catalog.jsonb_object_keys(audit_row.after_json) as key
  where audit_row.action = 'autonomous_sourcing.market_targets_added'
    and audit_row.resource_id = '00000000-0000-4000-8000-000003490100'$q$),
  'addedCount,cycleId,policyVersionId,roleId,targetCompanyIds',
  'the audit row holds identifiers and a count');
select is(pg_temp.q($q$select (audit_row.after_json ->> 'addedCount') || ':' || (audit_row.actor_kind::text)
    || ':' || (audit_row.after_json::text ~* 'mk |software|fintech|mkbest')::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.market_targets_added'
    and audit_row.resource_id = '00000000-0000-4000-8000-000003490100'$q$),
  '5:system:false', 'it counts five, names the system as the actor and carries no company name or industry');
select is(pg_temp.q($q$select ((select pg_catalog.string_agg(entry.value #>> '{}', ',' order by entry.value #>> '{}')
      from pg_catalog.jsonb_array_elements(audit_row.after_json -> 'targetCompanyIds') as entry)
    = (select pg_catalog.string_agg(target_row.id::text, ',' order by target_row.id::text)
      from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = audit_row.resource_id and target_row.source_group = 'market'
        and target_row.created_at = pg_catalog.transaction_timestamp()))::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.market_targets_added'
    and audit_row.resource_id = '00000000-0000-4000-8000-000003490100'$q$),
  'true', 'and the ids of the five targets');
select is(pg_temp.ord(1),
  'exa-m21,exa-r1,exa-m20,exa-m01,exa-m22,exa-m02,exa-m03,exa-m12,exa-m19,exa-rz',
  'the list reads the Member''s company, the recommended ones, the market group by score, and the removed ones last');

-- A replayed claim finds the cycle planning and adds nothing.
select pg_temp.lapse(1);
select is(pg_temp.claimc(1), 'claimed', 'a claim after the lease lapsed is claimed again');
select is(pg_temp.market_rows(1),
  'exa-m01/queued/1/Software,exa-m22/queued/2/Software,exa-m02/queued/3/FINTECH,'
  || 'exa-m03/queued/4/Software,exa-m12/queued/5/Software, Fintech',
  'the replay added no company');
select is(pg_temp.audits(1), '1', 'and wrote no second audit row');

-- A Role none of whose companies has an industry, and one whose company has no market row.
select pg_temp.add_target(2, 'exa-r2', 'Mk R Two', 'recommended', 'queued', 1);
select pg_temp.add_target(4, 'exa-r4', 'Mk R Four', 'recommended', 'queued', 1);
select is(pg_temp.keys(2) || '|' || pg_temp.keys(4) || '|' || pg_temp.cands(2) || '|' || pg_temp.cands(4),
  '{}|{}||', 'a Role with no industry, or no market row, has nothing to be given');
select is(pg_temp.reqc(2) || ':' || pg_temp.claimc(2) || ':' || pg_temp.reqc(4) || ':' || pg_temp.claimc(4),
  'requested:claimed:requested:claimed', 'their cycles open as before');
select is(pg_temp.market_rows(2) || '|' || pg_temp.market_rows(4) || '|' || pg_temp.audits(2)
    || '|' || pg_temp.audits(4),
  '||0|0', 'and add no company and write no audit row');

-- A Role switched off after its cycle was asked for adds nothing.
select pg_temp.add_target(3, 'exa-r3', 'Mk R Three', 'recommended', 'queued', 1);
select is(pg_temp.cands(3),
  'exa-m23,exa-m17,exa-m18,exa-m19,exa-m20,exa-m21,exa-m01,exa-m22,exa-m03,exa-m12,exa-m13,'
  || 'exa-m15,exa-m14,exa-m16',
  'with its switch on, Role 3 could be given every fitting company, however it ranks');
select is(pg_temp.reqc(3), 'requested', 'its cycle is asked for');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = false
  where role_id = %L$q$, pg_temp.tid(300)));
select is(pg_temp.cands(3) || '|' || pg_temp.keys(3), '|{}', 'with it off the Role points at nothing and has no candidate');
select is(pg_temp.claimc(3), 'claimed', 'the claim still opens the cycle');
select is(pg_temp.market_rows(3) || '|' || pg_temp.audits(3) || '|' || pg_temp.cstatus(3), '|0|planning',
  'and adds no company and writes no audit row');

-- The limits: five a cycle and never past the maximum of queued market-only companies.
select pg_temp.add_target(5, 'exa-r5', 'Mk R Five', 'recommended', 'queued', 1);
select pg_temp.add_target(5, 'exa-x1', 'Mk X One', 'market', 'queued', 1);
select pg_temp.add_target(5, 'exa-x2', 'Mk X Two', 'market', 'queued', 2, 'Fixture reason', null, true);
select pg_temp.add_target(5, 'exa-x3', 'Mk X Three', 'market', 'queued', 3);
select pg_temp.add_target(5, 'exa-x4', 'Mk X Four', 'market', 'queued', 4);
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
    (role_id, target_company_id, source_group, reason, ordinal)
  select target_row.role_id, target_row.id, 'recommended', 'Also recommended', 9
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %1$L and target_row.provider_company_id = 'exa-x3';
  insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key,
    provider, provider_company_id, created_by_member_id)
  values (%1$L, 'member_added', 'member', 'Barred Four', 'barred four', 'exa', 'exa-x4', %2$L)$q$,
  pg_temp.tid(500), pg_temp.tid(11)));
select pg_temp.limits(5, 3, 200, 30);
select is(pg_temp.reqc(5) || ':' || pg_temp.claimc(5), 'requested:claimed', 'Role 5 opens a cycle with a maximum of three');
select is(pg_temp.market_rows(5), 'exa-m23/queued/5/Software,exa-m17/queued/6/Software',
  'three queued market-only companies are allowed and one is held (a removed company, one a recommendation also lists and one an exclusion covers do not count), so two are added');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003490500' and target_row.source_group = 'market'
    and target_row.status = 'queued' and not target_row.excluded
    and not exists (select 1 from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id and source_row.source_group <> 'market')
    and not private.autonomous_sourcing_target_is_excluded(target_row.role_id, target_row.id)$q$),
  '3', 'the list holds exactly the maximum');
select is(pg_temp.q(pg_catalog.format($q$select private.select_market_target_companies(%L)::text$q$,
    (select cycle_id from mg_cycles where role_n = 5))),
  '0', 'a second select, with no room, adds none');
select pg_temp.limits(5, 100, 200, 30);
select is(pg_temp.q(pg_catalog.format($q$select private.select_market_target_companies(%L)::text$q$,
    (select cycle_id from mg_cycles where role_n = 5))),
  '5', 'with room, a select adds five, the most a cycle may');
select is(pg_temp.market_rows(5),
  'exa-m23/queued/5/Software,exa-m17/queued/6/Software,exa-m18/queued/7/Software,'
  || 'exa-m19/queued/8/Software,exa-m20/queued/9/Software,exa-m21/queued/10/Software,'
  || 'exa-m01/queued/11/Software',
  'and they are the next five by score, their positions continuing the group''s');
select pg_temp.limits(0, 30, 200, 30);
select is(pg_temp.cands(5) || '|' || pg_temp.q(pg_catalog.format($q$select private.select_market_target_companies(%L)::text$q$,
    (select cycle_id from mg_cycles where role_n = 5))),
  '|0', 'a policy that adds none turns the group off');
select pg_temp.limits(5, 0, 200, 30);
select is(pg_temp.room(5) || '|' || pg_temp.cands(5) || '|' || pg_temp.q(pg_catalog.format(
    $q$select private.select_market_target_companies(%L)::text$q$,
    (select cycle_id from mg_cycles where role_n = 5))),
  '0||0', 'a maximum of 0 leaves no room: no candidate, and the select adds none, as with a policy that adds none');

-- The policy's headcount floor and age are the policy row's, not literals.
select pg_temp.add_target(6, 'exa-r6', 'Mk R Six', 'recommended', 'queued', 1);
select pg_temp.limits(5, 30, 200, 1);
select is(pg_temp.cands(6),
  'exa-m23,exa-m17,exa-m18,exa-m19,exa-m20,exa-m21,exa-m01,exa-m22,exa-m12,exa-m13,exa-m15,exa-m14,exa-m16',
  'a one day age drops the two companies with older snapshots');
select pg_temp.limits(5, 30, 500, 30);
select is(pg_temp.cands(6),
  'exa-m23,exa-m17,exa-m18,exa-m19,exa-m20,exa-m21,exa-m01',
  'a floor of 500 people drops every company under it');
select pg_temp.limits(5, 30, 200, 30);

-- ---------------------------------------------------------------------------
-- The order
-- ---------------------------------------------------------------------------

-- Role 7: a pinned market company, a mentioned company, a market company that gains a strong signal,
-- a recommended company, and four market companies with a score, a stale score and none.
select pg_temp.add_target(7, 'exa-o-pin', 'O Pinned', 'market', 'queued', 1);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set pinned = true,
    pinned_at = pg_catalog.now() where role_id = %L and provider_company_id = 'exa-o-pin'$q$,
  pg_temp.tid(700)));
select pg_temp.x(pg_catalog.format($q$with mentioned as (
    insert into app.autonomous_sourcing_target_companies (role_id, provider, provider_company_id,
      name, source_group, source_text, source_key, mentioned_in_role_brain_version_id, rank, status,
      created_at, updated_at)
    select %1$L, 'exa', 'exa-o-men', 'Mention Co', 'mentioned', 'Mention Co',
      pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('mention co', 'UTF8')), 'hex'),
      brain_row.latest_approved_version_id, 1, 'queued',
      pg_catalog.now() - interval '1 day', pg_catalog.now() - interval '1 day'
    from app.role_brains as brain_row where brain_row.role_id = %1$L
    returning id, role_id, mentioned_in_role_brain_version_id)
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id,
    source_group, reason, ordinal, role_brain_item_id)
  select mentioned.role_id, mentioned.id, 'mentioned', 'Mention Co', 1, item_row.id
  from mentioned
  join app.role_brain_items as item_row
    on item_row.role_brain_version_id = mentioned.mentioned_in_role_brain_version_id$q$,
  pg_temp.tid(700)));
select pg_temp.add_target(7, 'exa-o-qf', 'O Queue First', 'market', 'queued', 2);
select pg_temp.add_target(7, 'exa-o-rec', 'O Recommended', 'recommended', 'queued', 1);
select pg_temp.add_target(7, 'exa-o-m1', 'O Market One', 'market', 'queued', 3);
select pg_temp.add_target(7, 'exa-o-m2', 'O Market Two', 'market', 'queued', 4);
select pg_temp.add_target(7, 'exa-o-m3', 'O Market Three', 'market', 'queued', 5);
select pg_temp.add_target(7, 'exa-o-m4', 'O Market Four', 'market', 'queued', 6);
select pg_temp.mk_market(111, 'exa-o-qf', 'O Queue First', null, array[]::text[], 300, 0, 20);
select pg_temp.mk_market(112, 'exa-o-m1', 'O Market One', null, array[]::text[], 300, 0, 50);
select pg_temp.mk_market(113, 'exa-o-m2', 'O Market Two', null, array[]::text[], 300, 0, 70);
select pg_temp.mk_market(114, 'exa-o-m3', 'O Market Three', null, array[]::text[], 300, 0, 99, 3);
select is(pg_temp.ord(7),
  'exa-o-pin,exa-o-men,exa-o-rec,exa-o-m2,exa-o-m1,exa-o-qf,exa-o-m3,exa-o-m4',
  'before any signal: pinned, mentioned, the groups, and inside the market group the fresh score, a stale score and none counting as zero and keeping the group''s order');
select pg_temp.sg(5111, 111, 'layoffs', 'high', pg_temp.today() - 2);
select pg_temp.x(pg_catalog.format($q$update app.market_companies set queue_first_signal_at = pg_catalog.now(),
  queue_first_signal_id = %L where id = %L$q$, pg_temp.tid(5111), pg_temp.tid(111)));
select is(pg_temp.ord(7),
  'exa-o-pin,exa-o-men,exa-o-qf,exa-o-rec,exa-o-m2,exa-o-m1,exa-o-m3,exa-o-m4',
  'a company armed with a strong signal sorts after a pin and the mentioned group and before every other group');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set pinned = true,
    pinned_at = pg_catalog.now() - interval '1 hour' where role_id = %L and provider_company_id = 'exa-o-qf'$q$,
  pg_temp.tid(700)));
select is(pg_temp.ord(7),
  'exa-o-qf,exa-o-pin,exa-o-men,exa-o-rec,exa-o-m2,exa-o-m1,exa-o-m3,exa-o-m4',
  'a pin made earlier than another keeps its place first, whatever the signal');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set pinned = false,
    pinned_at = null where role_id = %L and provider_company_id = 'exa-o-qf'$q$, pg_temp.tid(700)));

-- The Companies door reads the same order as the planner.
create function pg_temp.door_order(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record; ordered text;
begin
  set local role provena_web;
  select * into result from private.load_autonomous_sourcing_target_list(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000034901', pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  select pg_catalog.string_agg(target_row.provider_company_id, ',' order by listed.position)
  into ordered
  from pg_catalog.jsonb_array_elements(result.companies_json) with ordinality as listed(company, position)
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = (listed.company ->> 'targetCompanyId')::uuid;
  return result.outcome || ':' || ordered;
end
$function$;
create function pg_temp.door_sources(p_role integer, p_name text) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.load_autonomous_sourcing_target_list(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000034901', pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return (select (select pg_catalog.jsonb_agg(source_entry - 'lastSeenAt')
      from pg_catalog.jsonb_array_elements(listed.company -> 'sources') as source_entry)::text
    from pg_catalog.jsonb_array_elements(result.companies_json) as listed(company)
    where listed.company ->> 'name' = p_name);
end
$function$;
grant execute on function pg_temp.door_order(integer), pg_temp.door_sources(integer, text) to public;
select is(pg_temp.door_order(7),
  'loaded:exa-o-pin,exa-o-qf,exa-o-rec,exa-o-m2,exa-o-m1,exa-o-m3,exa-o-m4',
  'the Companies door lists the planner''s order, less the mentioned company a Role with no cycle does not list');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.provider_company_id, ',' order by listed.list_position)
  from private.autonomous_sourcing_target_order('00000000-0000-4000-8000-000003490700') as listed
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = listed.target_company_id
  where listed.target_company_id in (select target_company_id
    from private.autonomous_sourcing_listed_target_ids('00000000-0000-4000-8000-000003490700'))$q$),
  'exa-o-pin,exa-o-qf,exa-o-rec,exa-o-m2,exa-o-m1,exa-o-m3,exa-o-m4',
  'which is the order helper the planner filters, restricted to the listed companies');
select is(pg_temp.door_sources(1, 'Mk Best'),
  '[{"group": "market", "reason": "Software"}]',
  'a market company is listed with its one market source and the industries as the reason');

-- With no market data the order is the approval order of before: Role 12 holds companies of every group
-- with no market row, a pin, a removed company and a company an exclusion covers.
select pg_temp.add_target(12, 'exa-p-pin', 'P Pinned', 'recommended', 'queued', 5);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set pinned = true,
    pinned_at = pg_catalog.now() where role_id = %L and provider_company_id = 'exa-p-pin'$q$,
  pg_temp.tid(1200)));
select pg_temp.add_target(12, 'exa-p-mem', 'P Member', 'member', 'queued', 1);
select pg_temp.add_target(12, 'exa-p-rec2', 'P Recommended Two', 'recommended', 'queued', 2);
select pg_temp.add_target(12, 'exa-p-rec1', 'P Recommended One', 'recommended', 'queued', 1);
select pg_temp.add_target(12, 'exa-p-mk2', 'P Market Two', 'market', 'queued', 2);
select pg_temp.add_target(12, 'exa-p-mk1', 'P Market One', 'market', 'queued', 1);
select pg_temp.add_target(12, 'exa-p-rem', 'P Removed', 'recommended', 'queued', 3, 'Fixture reason',
  null, true);
select pg_temp.add_target(12, 'exa-p-exc', 'P Excluded', 'recommended', 'queued', 4);
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions (role_id, kind,
    origin, display_name, name_key, provider, provider_company_id, created_by_member_id)
  values (%L, 'member_added', 'member', 'Barred Elsewhere', 'barred elsewhere', 'exa', 'exa-p-exc',
    %L)$q$, pg_temp.tid(1200), pg_temp.tid(11)));
select is(pg_temp.ord(12),
  'exa-p-pin,exa-p-mem,exa-p-rec1,exa-p-rec2,exa-p-mk1,exa-p-mk2,exa-p-rem,exa-p-exc',
  'pinned, then the groups in their order and each by position, then the removed and the excluded last');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.provider_company_id, ',' order by
    (target_row.excluded or exists (select 1 from private.autonomous_sourcing_target_exclusions(
      target_row.role_id) as ruled where ruled.target_company_id = target_row.id)),
    target_row.pinned_at nulls last, best.group_rank nulls last, best.ordinal nulls last,
    target_row.id)
  from app.autonomous_sourcing_target_companies as target_row
  left join lateral (
    select pg_catalog.array_position(
        array['mentioned', 'member', 'recommended', 'market'], source_row.source_group) as group_rank,
      source_row.ordinal as ordinal
    from app.autonomous_sourcing_target_company_sources as source_row
    where source_row.target_company_id = target_row.id
    order by 1, 2
    limit 1) as best on true
  where target_row.role_id = '00000000-0000-4000-8000-000003491200'$q$),
  pg_temp.ord(12),
  'and it is the order before this change: pin, group, approval (a tie with no decision), position, id');

-- ---------------------------------------------------------------------------
-- The queue-first stamp
-- ---------------------------------------------------------------------------

select pg_temp.add_target(8, 'exa-k1', 'K One', 'recommended', 'queued', 6);
select pg_temp.add_target(8, 'exa-k2', 'K Two', 'recommended', 'queued', 5);
select pg_temp.add_target(8, 'exa-k3', 'K Three', 'recommended', 'queued', 4);
select pg_temp.add_target(8, 'exa-k4', 'K Four', 'recommended', 'queued', 3);
select pg_temp.add_target(8, 'exa-k5', 'K Five', 'recommended', 'queued', 2);
select pg_temp.add_target(8, 'exa-k6', 'K Six', 'recommended', 'queued', 1);
select pg_temp.mk_market(121, 'exa-k1', 'K One', null, array[]::text[], 300, 0, null);
select pg_temp.mk_market(122, 'exa-k2', 'K Two', null, array[]::text[], 300, 0, null);
select pg_temp.mk_market(123, 'exa-k3', 'K Three', null, array[]::text[], 300, 0, null);
select pg_temp.mk_market(124, 'exa-k4', 'K Four', null, array[]::text[], 300, 0, null);
select pg_temp.mk_market(125, 'exa-k5', 'K Five', null, array[]::text[], 300, 0, null);
select pg_temp.mk_market(126, 'exa-k6', 'K Six', null, array[]::text[], 300, 0, null);
select is(pg_temp.ord(8), 'exa-k6,exa-k5,exa-k4,exa-k3,exa-k2,exa-k1',
  'no company has a signal: the Role lists its companies by position');
select is(pg_temp.stamp(121) || '|' || pg_temp.stamp(122) || '|' || pg_temp.stamp(123) || '|'
    || pg_temp.stamp(124) || '|' || pg_temp.stamp(125) || '|' || pg_temp.stamp(126),
  'null|null|null|null|null|null', 'and no market company has a stamp');

create temporary table mg_work (label text primary key, value text) on commit drop;
grant all on mg_work to public;
insert into mg_work values ('before', pg_temp.work());

create function pg_temp.sigid(p_company integer, p_kind text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select signal_row.id::text from app.market_signals as signal_row
    where signal_row.market_company_id = %L and signal_row.kind = %L$q$, pg_temp.tid(p_company), p_kind))
$function$;
grant execute on function pg_temp.sigid(integer, text) to public;

-- A strong data rule found true inserts a live signal, gains it by the rule and stamps the company.
select is(pg_temp.ap(121, pg_temp.der(30, '[]'::jsonb,
    pg_temp.r('stalled_funding', 'true', 'high', pg_temp.today() - 30), pg_temp.idle_h(),
    pg_temp.idle_v())),
  'applied', 'the apply door counts a strong stalled funding rule for K1');
select is(pg_temp.stamp(121), 'true:' || pg_temp.sigid(121, 'stalled_funding'),
  'and stamps the company with this transaction''s time and the signal that armed it');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason, ',')
    from app.market_signal_changes as change_row where change_row.market_signal_id = %L$q$,
    pg_temp.sigid(121, 'stalled_funding'))),
  'gained/rule_true', 'the signal''s change is a gain by the rule');
select is(pg_temp.ord(8), 'exa-k1,exa-k6,exa-k5,exa-k4,exa-k3,exa-k2',
  'K1, which the Role listed before the signal, now sorts first of the recommended companies');

-- News counted for the first time is a recorded gain, and arms the stamp the same way.
select pg_temp.sg(5122, 122, 'layoffs', 'high', pg_temp.today() - 3, false);
select is(pg_temp.ap(122, pg_temp.der(30, pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_array(%L::uuid)::text$q$,
      pg_temp.tid(5122)))::jsonb, pg_temp.idle_s(), pg_temp.idle_h(), pg_temp.idle_v())),
  'applied', 'the apply door counts a strong news signal for K2 for the first time');
select is(pg_temp.stamp(122) || '|' || pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason, ',')
    from app.market_signal_changes as change_row where change_row.market_signal_id = %L$q$,
    pg_temp.tid(5122))),
  'true:' || pg_temp.tid(5122)::text || '|gained/recorded',
  'a recorded gain stamps the company as well');
select is(pg_temp.ord(8), 'exa-k2,exa-k1,exa-k6,exa-k5,exa-k4,exa-k3',
  'two companies armed keep their own order after the pin and the mentioned group');

-- A medium signal, a longer fade and a strength change on a live signal do not stamp.
select is(pg_temp.ap(123, pg_temp.der(20, '[]'::jsonb,
    pg_temp.r('stalled_funding', 'true', 'medium', pg_temp.today() - 30), pg_temp.idle_h(),
    pg_temp.idle_v())),
  'applied', 'the apply door counts a medium stalled funding rule for K3');
select pg_temp.sg(5124, 124, 'hiring_freeze', 'high', pg_temp.today() - 100, false);
select pg_temp.x(pg_catalog.format($q$insert into app.market_signal_changes (market_signal_id,
    market_company_id, change, reason, changed_on, policy_version_id, rule_version)
  values (%1$L, %2$L, 'gained', 'recorded', pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())) - 90, %3$L, 'market-signal-rules-v1'),
    (%1$L, %2$L, 'lost', 'faded', pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())) - 10, %3$L, 'market-signal-rules-v1')$q$,
  pg_temp.tid(5124), pg_temp.tid(124), pg_temp.policy()));
select is(pg_temp.ap(124, pg_temp.der(30, pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_array(%L::uuid)::text$q$,
      pg_temp.tid(5124)))::jsonb, pg_temp.idle_s(), pg_temp.idle_h(), pg_temp.idle_v())),
  'applied', 'the apply door brings a faded strong news signal of K4 back');
select is(pg_temp.chg(5124), 'gained/recorded,lost/faded,gained/fade_extended',
  'as a longer fade, which is not a gain by a rule or a first recording');
select pg_temp.sg(5125, 125, 'stalled_funding', 'medium', pg_temp.today() - 30);
select is(pg_temp.ap(125, pg_temp.der(30, pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_array(%L::uuid)::text$q$,
      pg_temp.tid(5125)))::jsonb,
    pg_temp.r('stalled_funding', 'true', 'high', pg_temp.today() - 30), pg_temp.idle_h(),
    pg_temp.idle_v())),
  'applied', 'the apply door restates K5''s live signal as strong');
select is(pg_temp.sig(5125) || '|' || pg_temp.chg(5125), 'stalled_funding:high:true|none',
  'a strength change on a live signal writes no change row');
select is(pg_temp.stamp(123) || '|' || pg_temp.stamp(124) || '|' || pg_temp.stamp(125) || '|'
    || pg_temp.stamp(126),
  'null|null|null|null', 'and none of the four is stamped');
select is(pg_temp.work(), (select value from mg_work where label = 'before'),
  'no applying wrote an outbox row, a job run or a cycle');

-- A stamp counts only while the signal is live, the score fresh, the target older than the stamp and
-- the switch older than it; and a stale company counts no more.
select pg_temp.x(pg_catalog.format($q$update app.market_signals set is_live = false,
  ended_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
  where id = %L$q$, pg_temp.sigid(121, 'stalled_funding')::uuid));
select is(pg_temp.ord(8), 'exa-k2,exa-k6,exa-k5,exa-k4,exa-k3,exa-k1',
  'a signal that is no longer live stops arming K1');
select pg_temp.x(pg_catalog.format($q$update app.market_signals set is_live = true, ended_on = null
  where id = %L$q$, pg_temp.sigid(121, 'stalled_funding')::uuid));
select pg_temp.x(pg_catalog.format($q$update app.market_companies set openness_scored_on =
  pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 3
  where id = %L$q$, pg_temp.tid(121)));
select is(pg_temp.ord(8), 'exa-k2,exa-k6,exa-k5,exa-k4,exa-k3,exa-k1', 'a stale score stops arming K1');
select pg_temp.x(pg_catalog.format($q$update app.market_companies set openness_scored_on =
  pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
  where id = %L$q$, pg_temp.tid(121)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set created_at =
  pg_catalog.now() + interval '1 second' where role_id = %L and provider_company_id = 'exa-k1'$q$,
  pg_temp.tid(800)));
select is(pg_temp.ord(8), 'exa-k2,exa-k6,exa-k5,exa-k4,exa-k3,exa-k1',
  'a company the Role listed after the signal is not boosted');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set created_at =
  pg_catalog.now() - interval '1 day' where role_id = %L and provider_company_id = 'exa-k1'$q$,
  pg_temp.tid(800)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled_changed_at =
  pg_catalog.now() + interval '1 second' where role_id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.ord(8), 'exa-k6,exa-k5,exa-k4,exa-k3,exa-k2,exa-k1',
  'a signal gained before the engine was last switched on boosts nothing');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled_changed_at =
  pg_catalog.now() - interval '1 day' where role_id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.ord(8), 'exa-k2,exa-k1,exa-k6,exa-k5,exa-k4,exa-k3',
  'and with the conditions restored both companies are armed again');

-- ---------------------------------------------------------------------------
-- The dispatched search: the signal snapshot and the end of queue-first
-- ---------------------------------------------------------------------------

-- A cycle the way production gets one up to its search stage: the Member asks for it, the worker
-- claims it and lists the Role Brain companies, every identified company is queued with a ready persona,
-- and the search stage plans one search each.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on cycle_tokens to public;
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select entry.claim_token from pg_temp.cycle_tokens as entry where entry.cycle_id = p_cycle
$function$;
create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer', 'Engineering Manager'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.pj(uuid) to public;
create function pg_temp.ready_cycle(p_role integer) returns uuid language plpgsql
as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_row record;
  new_version_id uuid;
  position_value integer := 0;
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000034901', pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now()
  where id = requested.cycle_id;
  for target_row in
    select target_select.id, target_select.rank
    from app.autonomous_sourcing_target_companies as target_select
    where target_select.role_id = pg_temp.tid(p_role * 100)
      and target_select.status = 'queued'
    order by target_select.rank
  loop
    position_value := position_value + 1;
    new_version_id := pg_catalog.gen_random_uuid();
    insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
      version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
      role_brain_version_id)
    select new_version_id, target_row2.role_id, target_row2.id,
      coalesce((select pg_catalog.max(existing.version_number)
        from app.autonomous_sourcing_persona_versions as existing
        where existing.target_company_id = target_row2.id), 0) + 1,
      'human_edit', 1, pg_temp.pj(target_row.id),
      'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row2
    join app.role_brains as brain_row on brain_row.role_id = target_row2.role_id
    where target_row2.id = target_row.id;
    insert into app.autonomous_sourcing_cycle_personas (role_id, cycle_id, target_company_id,
      rank, status, persona_version_id, settled_at)
    values (pg_temp.tid(p_role * 100), requested.cycle_id, target_row.id, position_value,
      'ready', new_version_id, pg_catalog.now());
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
create function pg_temp.sclaim(p_cycle uuid) returns text language plpgsql as $function$
declare claimed record;
begin
  select * into claimed from private.claim_autonomous_sourcing_search_stage(p_cycle);
  if claimed.claim_token is not null then
    insert into pg_temp.cycle_tokens (cycle_id, claim_token)
    values (p_cycle, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  return claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-');
end
$function$;
create function pg_temp.dispatch(p_cycle uuid, p_exa text) returns text language plpgsql
as $function$
declare caller text := current_user; marked record; search_id uuid;
begin
  select search_row.id into search_id
  from app.autonomous_sourcing_searches as search_row
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = search_row.target_company_id
  where search_row.cycle_id = p_cycle and target_row.provider_company_id = p_exa;
  set local role provena_worker;
  select * into marked from private.mark_autonomous_sourcing_search_dispatched(
    p_cycle, pg_temp.tok(p_cycle), search_id, 'Staff Engineer at ' || p_exa, 50);
  execute pg_catalog.format('set local role %I', caller);
  return marked.outcome;
end
$function$;
create function pg_temp.kinds(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(target_row.provider_company_id || ':'
      || coalesce(search_row.market_signal_kinds::text, 'null'), ',' order by target_row.provider_company_id)
    from app.autonomous_sourcing_searches as search_row
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = search_row.target_company_id
    where search_row.cycle_id = %L$q$, p_cycle))
$function$;
grant execute on function pg_temp.ready_cycle(integer), pg_temp.sclaim(uuid),
  pg_temp.dispatch(uuid, text), pg_temp.kinds(uuid) to public;

-- Role 9 lists three Role Brain companies and three recommended ones. Their market companies hold, in
-- turn: two live kinds, a score with nothing live, a dormant company, a stale score with a signal still
-- live, a live strong signal that armed the stamp, and no market row at all.
select pg_temp.add_target(9, 'exa-9-r1', 'D R One', 'recommended', 'queued', 1);
select pg_temp.add_target(9, 'exa-9-r2', 'D R Two', 'recommended', 'queued', 2);
select pg_temp.add_target(9, 'exa-9-r3', 'D R Three', 'recommended', 'queued', 3);
select pg_temp.mk_market(131, 'exa-9-1', 'D One', null, array[]::text[], 300, 0, 40);
select pg_temp.sg(5131, 131, 'layoffs', 'high', pg_temp.today() - 5);
select pg_temp.sg(5132, 131, 'stalled_funding', 'medium', pg_temp.today() - 40);
select pg_temp.mk_market(132, 'exa-9-2', 'D Two', null, array[]::text[], 300, 0, 10);
select pg_temp.mk_market(133, 'exa-9-3', 'D Three', null, array[]::text[], 300, 0, 10, 0, 'dormant');
select pg_temp.mk_market(134, 'exa-9-r1', 'D R One', null, array[]::text[], 300, 0, 30, 3);
select pg_temp.sg(5134, 134, 'down_round', 'low', pg_temp.today() - 10);
select pg_temp.mk_market(135, 'exa-9-r2', 'D R Two', null, array[]::text[], 300, 0, 30);
select pg_temp.sg(5135, 135, 'stalled_funding', 'high', pg_temp.today() - 10);
select pg_temp.x(pg_catalog.format($q$update app.market_companies set queue_first_signal_at = pg_catalog.now(),
  queue_first_signal_id = %L where id = %L$q$, pg_temp.tid(5135), pg_temp.tid(135)));

create temporary table mg_dispatch (cycle_id uuid) on commit drop;
grant all on mg_dispatch to public;
insert into mg_dispatch select pg_temp.ready_cycle(9);
select is(pg_temp.market_rows(9), '', 'the cycle of Role 9 adds no market company: none of its companies has an industry');
set local role provena_worker;
select is(pg_temp.sclaim((select cycle_id from mg_dispatch)), 'claimed:6',
  'the search stage plans a search for each of the six companies');
reset role;
select is(pg_temp.kinds((select cycle_id from mg_dispatch)),
  'exa-9-1:null,exa-9-2:null,exa-9-3:null,exa-9-r1:null,exa-9-r2:null,exa-9-r3:null',
  'a planned search has no snapshot yet');
select is(pg_temp.ord(9), 'exa-9-1,exa-9-2,exa-9-3,exa-9-r2,exa-9-r1,exa-9-r3',
  'the armed company sorts first of the recommended ones before its search is dispatched');

select is(pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-r2'), 'dispatched',
  'the armed company''s search is dispatched');
select is(pg_temp.ord(9), 'exa-9-1,exa-9-2,exa-9-3,exa-9-r1,exa-9-r2,exa-9-r3',
  'and from then on it no longer sorts first');
select pg_temp.x(pg_catalog.format($q$update app.market_companies set
  queue_first_signal_at = pg_catalog.now() + interval '1 minute' where id = %L$q$, pg_temp.tid(135)));
select is(pg_temp.ord(9), 'exa-9-1,exa-9-2,exa-9-3,exa-9-r2,exa-9-r1,exa-9-r3',
  'a later strong signal arms it again');
select pg_temp.x(pg_catalog.format($q$update app.market_companies set
  queue_first_signal_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(135)));

select is(pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-1') || ','
    || pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-2') || ','
    || pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-3') || ','
    || pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-r1') || ','
    || pg_temp.dispatch((select cycle_id from mg_dispatch), 'exa-9-r3'),
  'dispatched,dispatched,dispatched,dispatched,dispatched', 'the other five searches are dispatched');
select is(pg_temp.kinds((select cycle_id from mg_dispatch)),
  'exa-9-1:{layoffs,stalled_funding},exa-9-2:{},exa-9-3:null,exa-9-r1:null,exa-9-r2:{stalled_funding},exa-9-r3:null',
  'each search kept the sorted live kinds, an empty list for a score with nothing live, and null for a dormant company, a stale score and a company with no market row');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_searches as search_row
  where search_row.cycle_id = %L and search_row.status = 'dispatched'
    and search_row.query_text is not null and search_row.num_results = 50
    and search_row.dispatched_at = pg_catalog.transaction_timestamp()$q$,
  (select cycle_id from mg_dispatch))), '6',
  'and the dispatch wrote what it always writes');

-- ---------------------------------------------------------------------------
-- The gate: a Role whose only remaining options are market companies
-- ---------------------------------------------------------------------------

select pg_temp.add_target(10, 'exa-g1', 'G One', 'recommended', 'exhausted', 1);
select pg_temp.add_target(11, 'exa-g2', 'G Two', 'recommended', 'exhausted', 1);
create function pg_temp.gate(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(private.autonomous_sourcing_cycle_blocker(%1$L), 'null')
    || ':' || private.autonomous_sourcing_targets_exhausted(%1$L)::text$q$, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.gate(integer) to public;
select is(pg_temp.gate(10), 'null:false',
  'a Role with no queued target and no Role Brain company is not refused while a market company could be added, and is not exhausted');
select is(pg_temp.gate(11), 'no_target_companies:true',
  'with no market company to add it is refused and exhausted, as before');
select pg_temp.limits(0, 30, 200, 30);
select is(pg_temp.gate(10), 'no_target_companies:true',
  'and a policy that adds none refuses it again');
select pg_temp.limits(5, 30, 200, 30);
select is(pg_temp.room(10), '5', 'with the defaults a Role with no market target has room for the five a cycle may add');
select pg_temp.limits(5, 0, 200, 30);
select is(pg_temp.room(10) || '|' || pg_temp.cands(10) || '|' || pg_temp.gate(10),
  '0||no_target_companies:true',
  'a maximum of 0 with a number a cycle above 0 leaves no room, so the claim would add none and the Role is refused and exhausted, not left waiting for a company that cannot come');
select pg_temp.add_target(10, 'exa-g3', 'G Three', 'market', 'queued', 1);
select pg_temp.limits(5, 1, 200, 30);
select is(pg_temp.room(10) || '|' || pg_temp.cands(10) || '|' || pg_temp.gate(10), '0||null:false',
  'a list that already holds the maximum of queued market-only companies has no room and no candidate, and its queued company is something to plan, so the Role is neither refused nor exhausted');
select pg_temp.limits(5, 2, 200, 30);
select is(pg_temp.room(10), '1', 'one place below the maximum leaves room for one company');
select is((pg_temp.cands(10) <> '')::text, 'true', 'and the candidates come back');
select pg_temp.limits(5, 30, 200, 30);

-- ---------------------------------------------------------------------------
-- The judge reads no market data
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer
  from (values ('private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)'),
    ('private.begin_autonomous_sourcing_judgement_batch_v2(uuid,uuid,uuid)')) as door(signature)
  where pg_catalog.pg_get_functiondef(door.signature::pg_catalog.regprocedure)
    ~* 'market_|openness|signal|queue_first|target_compan'),
  0, 'neither judge begin door names a market, openness, signal or target table or column');
select is(pg_catalog.pg_get_functiondef(
    'private.begin_autonomous_sourcing_judgement_batch(uuid,uuid,uuid)'::pg_catalog.regprocedure)
  ~ $re$jsonb_agg\(pg_catalog\.jsonb_build_object\(\s*'resultId', member\.result_id,\s*'profileSnapshotId', member\.snapshot_id,\s*'profileJson', member\.profile_json\)\s*order by$re$,
  true, 'the rows the judge reads are built with exactly three keys: the result, its snapshot and the profile');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proname like '%advance%' or proc_row.proname like '%sweep%')
    and proc_row.prosrc ~* 'queue_first|market_companies|market_signal|openness'),
  0, 'the advance door and the sweep read no market data, so a strong signal can start no cycle');


select * from finish();
rollback;
