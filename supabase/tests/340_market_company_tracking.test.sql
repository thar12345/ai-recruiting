-- PRO-652. The market company table and the daily refresh spend ledger. A company is tracked
-- once however many Roles name it, the moment Exa confirms it on a switched-on Role's list,
-- and a company no Role points at and no signal keeps alive goes dormant only after the
-- policy's number of quiet days. The ledger admits a paid call at its worst-case price, or
-- answers cap_reached and writes nothing, and settles the call's reported cost over the
-- reserve. Every acceptance criterion of the ticket is one of the stories below.
begin;
select plan(191);

-- Migration 20261123132103 retires version 1 of the persona and target company prompts and
-- activates version 2 (suite 347). The story below starts from the lifecycle before it, so
-- both capabilities go back to version 1 active and version 2 as seeded, inside this suite's
-- own rolled-back transaction, as suites 344 and 345 do for the news prompt.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id in ('a6000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000002');
update app.ai_prompt_versions set retired_at = null
where id in ('a6000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000001');
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

create temporary table mk_doors (signature text primary key, runtime_role text) on commit drop;
insert into mk_doors (signature, runtime_role) values
  ('private.reserve_market_refresh_spend(text, text, uuid)', 'provena_worker'),
  ('private.settle_market_refresh_spend(uuid, text, bigint, boolean)', 'provena_worker'),
  ('private.autonomous_sourcing_market_targets(uuid)', null),
  ('private.track_market_company(text, text, text, text)', null),
  ('private.track_autonomous_sourcing_market_targets(uuid, uuid[])', null),
  ('private.market_refresh_reserve_micro_usd(uuid, text)', null),
  ('private.ensure_market_refresh_run(date)', null),
  ('private.settle_market_company_tracking(date)', null);
grant select on mk_doors to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select has_table('app', 'market_companies', 'the market company table exists');
select has_table('app', 'market_refresh_runs', 'the daily run table exists');
select has_table('app', 'market_refresh_spend_reservations', 'the reservation table exists');
select is((select pg_catalog.count(*)::integer
  from mk_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  8, 'the two doors and six helpers exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.market_companies'::pg_catalog.regclass,
    'app.market_refresh_runs'::pg_catalog.regclass,
    'app.market_refresh_spend_reservations'::pg_catalog.regclass)
    and class_row.relrowsecurity), 3, 'all three tables have row level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_companies', 'market_refresh_runs',
      'market_refresh_spend_reservations')
    and policy_row.policyname = 'backup_select'
    and policy_row.roles = array['provena_backup']::name[]), 3,
  'each table has the backup read policy');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_companies', 'market_refresh_runs',
      'market_refresh_spend_reservations')
    and policy_row.policyname <> 'backup_select'), 0,
  'and no other policy');
select is((select pg_catalog.count(*)::integer
  from (values ('market_companies'), ('market_refresh_runs'),
    ('market_refresh_spend_reservations')) as table_name(name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_name.name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege');
select is((select pg_catalog.count(*)::integer
  from (values ('market_companies'), ('market_refresh_runs'),
    ('market_refresh_spend_reservations')) as table_name(name)
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name.name,
      'insert,update,delete')), 3, 'the backup role only reads them');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261122154202'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261122125555'
    and revision.revision <= '20261122154202'), 1,
  'and it is the only revision after the activity page up to its own');
select is((select pg_catalog.count(*)::integer
  from mk_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two doors run only as the worker runtime and the six helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join mk_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  8, 'all eight are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join mk_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_market_targets:s,ensure_market_refresh_run:v,market_refresh_reserve_micro_usd:s,reserve_market_refresh_spend:v,settle_market_company_tracking:v,settle_market_refresh_spend:v,track_autonomous_sourcing_market_targets:v,track_market_company:v',
  'the predicate and the price are stable, and everything that writes is volatile');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.market_companies'::pg_catalog.regclass,
        'app.market_refresh_runs'::pg_catalog.regclass,
        'app.market_refresh_spend_reservations'::pg_catalog.regclass)
        or (conname like 'autonomous_sourcing_policy_versions_market_%'
          and conname <> 'autonomous_sourcing_policy_versions_market_signal_rules_check'
          and conname not in (
            'autonomous_sourcing_policy_versions_market_news_industry_check',
            'autonomous_sourcing_policy_versions_market_news_lookback_check',
            'autonomous_sourcing_policy_versions_market_news_dedupe_check',
            'autonomous_sourcing_policy_versions_market_news_confirm_check'))
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app'
        and tablename in ('market_companies', 'market_refresh_runs',
          'market_refresh_spend_reservations')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from mk_doors as door)) as named),
  57, 'the longest identifier this change adds is 57 characters, under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 340xxxx. Auth users 01-02, Member 11, Companies 21-22, and a Role n has id
-- 340(n*100).
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000034001'),
  ('00000000-0000-4000-8000-000000034002');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000340' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000340' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok
-- when it would have succeeded, else the violated constraint or the SQLSTATE.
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

-- The prompt row as the migration seeds it or an activation leaves it: tests move it
-- inside this rolled-back transaction.
create function pg_temp.prompt(p_active boolean) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions
  set activated_at = case when p_active then pg_catalog.transaction_timestamp() end
  where id = 'a8000000-0000-4000-8000-000000000001';
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.prompt(boolean) to public;
select pg_temp.prompt(true);

-- A Role with an approved Role Brain, the given Role Brain target companies, and a
-- switched-on settings row written directly, so the switch's own doors have not run.
create function pg_temp.mk_role(p_n integer, p_targets text[], p_company integer default 21,
  p_enabled boolean default true)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Mk Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'mk-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11),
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
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
grant execute on function pg_temp.mk_role(integer, text[], integer, boolean) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'mk-active@example.test', 'Active Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Mk Alpha', 'mk-alpha', 'mkalpha.example.test', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Mk Beta', 'mk-beta', 'mkbeta.example.test', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(22), 50, 'provider');
-- The companies a build merges are smaller than the client, so the stage rule keeps them listed.
insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status,
  headcount, facts_observed_at) values
  ('exa-m-existing', 'found', 10, pg_catalog.now()), ('exa-m-new', 'found', 10, pg_catalog.now());
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'mk-fixture-1', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
insert into app.company_brain_items (company_brain_version_id, section, display_text, ordinal)
values (pg_temp.tid(51), 'what_they_do', 'Mk Alpha sells payment software to retailers.', 0),
  (pg_temp.tid(51), 'talent_source', 'Hires from payment firms.', 0);

-- Roles: 1 and 2 confirm one company, 3 was never switched on, 4 was switched off, 5 is not
-- active, 6 is in an archived Company, 7 an exclusion rule, 8 a removed company, 9 a
-- duplicate, 10 a mentioned company with no cycle, 11 every status and group, 12 a paused
-- engine, 13 the switch, 14 a cycle's lookup, 15 a build, 16 a record the tracking input of
-- which fails validation.
select pg_temp.mk_role(1, array[]::text[]);
select pg_temp.mk_role(2, array[]::text[]);
select pg_temp.mk_role(3, array[]::text[], 21, false);
select pg_temp.mk_role(4, array[]::text[]);
select pg_temp.mk_role(5, array[]::text[]);
select pg_temp.mk_role(6, array[]::text[], 22);
select pg_temp.mk_role(7, array[]::text[]);
select pg_temp.mk_role(8, array[]::text[]);
select pg_temp.mk_role(9, array[]::text[]);
select pg_temp.mk_role(10, array[]::text[]);
select pg_temp.mk_role(11, array[]::text[]);
select pg_temp.mk_role(12, array[]::text[]);
select pg_temp.mk_role(13, array[]::text[], 21, false);
select pg_temp.mk_role(14, array['Quartz Mkt']);
select pg_temp.mk_role(15, array[]::text[]);
select pg_temp.mk_role(16, array[]::text[]);
update app.autonomous_sourcing_settings set enabled = false
  where role_id = pg_temp.tid(400);
update app.roles set status = 'paused' where id = pg_temp.tid(500);
update app.companies set status = 'archived', archived_at = pg_catalog.now()
  where id = pg_temp.tid(22);
update app.autonomous_sourcing_settings set pause_reason = 'queue_full',
  paused_at = pg_catalog.now() where role_id = pg_temp.tid(1200);
insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
  name_key, provider, provider_company_id, created_by_member_id)
values (pg_temp.tid(700), 'member_added', 'member', 'Barred Mk', 'barred mk', 'exa',
  'exa-excluded', pg_temp.tid(11));
reset role;

-- ---------------------------------------------------------------------------
-- Calls
-- ---------------------------------------------------------------------------

-- A company of a Role waiting for its Exa lookup, as a Member or the Role Brain left it.
create function pg_temp.pending(p_role integer, p_name text) returns uuid language plpgsql
as $function$
declare caller text := current_user; new_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, name,
    source_group, added_by_member_id)
  values (new_id, pg_temp.tid(p_role * 100), 'exa', p_name, 'member', pg_temp.tid(11));
  execute pg_catalog.format('set local role %I', caller);
  return new_id;
end
$function$;
-- A company Exa already confirmed, written directly so no tracking door has seen it.
create function pg_temp.conf(p_role integer, p_exa text, p_name text,
  p_status text default 'queued', p_group text default 'recommended')
returns void language plpgsql as $function$
begin
  perform pg_temp.confirmed(p_role, p_exa, p_name, p_status, p_group);
end
$function$;
create function pg_temp.confirmed(p_role integer, p_exa text, p_name text,
  p_status text default 'queued', p_group text default 'recommended')
returns uuid language plpgsql
as $function$
declare caller text := current_user; new_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider,
    provider_company_id, name, source_group, status)
  values (new_id, pg_temp.tid(p_role * 100), 'exa', p_exa, p_name, p_group, p_status);
  execute pg_catalog.format('set local role %I', caller);
  return new_id;
end
$function$;
-- The record door, as the worker calls it, for one company waiting for its lookup.
create function pg_temp.rect(p_target uuid, p_exa text, p_name text, p_domain text default null,
  p_outcome text default 'resolved') returns text language plpgsql
as $function$
declare caller text := current_user; lookup_id uuid := pg_catalog.gen_random_uuid(); result record;
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_company_lookups (id, role_id, target_company_id,
    query_text)
  select lookup_id, target_row.role_id, target_row.id, 'mk probe'
  from app.autonomous_sourcing_target_companies as target_row where target_row.id = p_target;
  set local role provena_worker;
  select * into result from private.record_autonomous_sourcing_target_lookup(
    lookup_id, p_outcome, p_exa, p_name, p_domain, 7000, false, null);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.sw(p_role integer, p_enabled boolean default true,
  p_key uuid default null, p_lock bigint default 0)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.set_autonomous_sourcing(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100),
    p_enabled, p_lock, coalesce(p_key, pg_catalog.gen_random_uuid()),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || result.was_replayed::text;
end
$function$;
-- A market company as one string: status, quiet day, entry reason, lock version.
create function pg_temp.mrow(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select market_row.tracking_status || ':'
      || coalesce(market_row.quiet_since::text, '-') || ':' || market_row.entry_reason || ':'
      || market_row.lock_version::text
    from app.market_companies as market_row where market_row.exa_company_id = %L$q$, p_exa)),
    'none')
$function$;
create function pg_temp.mn() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies$q$)::integer
$function$;
create function pg_temp.mids() returns text language sql as $function$
  select coalesce(pg_temp.q($q$select pg_catalog.string_agg(exa_company_id, ','
    order by exa_company_id) from app.market_companies$q$), '')
$function$;
-- The companies a Role points at, or every Role's when null.
create function pg_temp.pointed(p_role integer default null) returns text language sql
as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(distinct
      market.exa_company_id, ',' order by market.exa_company_id)
    from private.autonomous_sourcing_market_targets(%L) as market$q$,
    case when p_role is null then null else pg_temp.tid(p_role * 100) end)), '')
$function$;
create function pg_temp.track(p_exa text, p_name text, p_domain text, p_reason text)
returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result.outcome || ':'
      || (result.market_company_id is not null)::text
    from private.track_market_company(%L, %L, %L, %L) as result$q$,
    p_exa, p_name, p_domain, p_reason))
$function$;

-- The build, as in the target list suite: requested, researched, confirmed by Exa
-- lookups and completed.
create temporary table mk_tokens (build_id uuid primary key, claim_token uuid not null)
  on commit drop;
create temporary table mk_runs (build_id uuid primary key, ai_run_id uuid not null)
  on commit drop;
create temporary table mk_lookups (proposal_id uuid primary key, lookup_id uuid not null)
  on commit drop;
grant all on mk_tokens, mk_runs, mk_lookups to public;
create function pg_temp.bld(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select build_row.id::text
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.role_id = %L order by build_row.created_at desc, build_row.id desc
    limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.req(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_target_list_build(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome || ':' || result.was_replayed::text;
end
$function$;
create function pg_temp.claim(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.claim_autonomous_sourcing_target_list_build(p_build);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'claimed' then
    insert into mk_tokens (build_id, claim_token) values (p_build, result.claim_token)
    on conflict (build_id) do update set claim_token = excluded.claim_token;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.tok(p_build uuid) returns uuid language sql as $function$
  select claim_token from mk_tokens where build_id = p_build
$function$;
create function pg_temp.beginr(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.begin_autonomous_sourcing_target_list_research(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into mk_runs (build_id, ai_run_id) values (p_build, result.ai_run_id)
    on conflict (build_id) do update set ai_run_id = excluded.ai_run_id;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.recp(p_build uuid, p_answer jsonb) returns text language plpgsql
as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.record_autonomous_sourcing_target_list_proposals(
    p_build, (select ai_run_id from mk_runs where build_id = p_build), 'succeeded', p_answer,
    null, 1200, 800, 20000, 'calculated');
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.pid(p_build uuid, p_ordinal integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select proposal_row.id::text
    from app.autonomous_sourcing_target_proposals as proposal_row
    where proposal_row.build_id = %L and proposal_row.kind = 'recommended'
      and proposal_row.ordinal = %s$q$, p_build, p_ordinal))::uuid
$function$;
create function pg_temp.bpl(p_build uuid, p_proposal uuid) returns text language plpgsql
as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.begin_autonomous_sourcing_proposal_lookup(
    p_build, pg_temp.tok(p_build), p_proposal, null);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into mk_lookups (proposal_id, lookup_id) values (p_proposal, result.lookup_id)
    on conflict (proposal_id) do update set lookup_id = excluded.lookup_id;
  end if;
  return result.outcome;
end
$function$;
create function pg_temp.lrec(p_proposal uuid, p_exa text, p_name text) returns text
language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.record_autonomous_sourcing_target_lookup(
    (select lookup_id from mk_lookups where proposal_id = p_proposal), 'resolved',
    p_exa, p_name, null, 7000, false, null);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.rel(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.release_autonomous_sourcing_target_list_build(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.cmp(p_build uuid) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.complete_autonomous_sourcing_target_list_build(
    p_build, pg_temp.tok(p_build));
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;

-- A cycle of a Role and its lookup of a Role Brain company.
create temporary table mk_cycles (role_n integer primary key, cycle_id uuid, claim_token uuid)
  on commit drop;
grant all on mk_cycles to public;
create function pg_temp.reqc(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'requested' then
    insert into mk_cycles (role_n, cycle_id) values (p_role, result.cycle_id)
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
    (select cycle_id from mk_cycles where role_n = p_role));
  execute pg_catalog.format('set local role %I', caller);
  update mk_cycles set claim_token = result.claim_token where role_n = p_role;
  return result.outcome || ':' || pg_catalog.jsonb_array_length(
    coalesce(result.pending_lookups_json, '[]'::jsonb))::text;
end
$function$;
create function pg_temp.mentioned_lookup(p_role integer, p_exa text, p_name text)
returns text language plpgsql as $function$
declare
  caller text := current_user; began record; recorded record; target uuid;
begin
  target := pg_temp.q(pg_catalog.format($q$select id::text
    from app.autonomous_sourcing_target_companies
    where role_id = %L and source_group = 'mentioned' and status = 'pending_lookup'$q$,
    pg_temp.tid(p_role * 100)))::uuid;
  set local role provena_worker;
  select * into began from private.begin_autonomous_sourcing_target_lookup(
    (select cycle_id from mk_cycles where role_n = p_role),
    (select claim_token from mk_cycles where role_n = p_role), target, null);
  select * into recorded from private.record_autonomous_sourcing_target_lookup(
    began.lookup_id, 'resolved', p_exa, p_name, null, 7000, false, null);
  execute pg_catalog.format('set local role %I', caller);
  return began.outcome || ':' || recorded.outcome;
end
$function$;

-- A Member adds a company, and the worker's check of it settles through the confirmation
-- door, which calls the record door.
create temporary table mk_added (n serial primary key, target_company_id uuid, job_run_id uuid)
  on commit drop;
create temporary table mk_job_tokens (job_run_id uuid primary key, claim_token uuid not null)
  on commit drop;
grant all on mk_added, mk_job_tokens to public;
grant usage on sequence mk_added_n_seq to public;
create function pg_temp.add(p_role integer, p_name text) returns text language plpgsql
as $function$
declare caller text := current_user; result record;
begin
  set local role provena_web;
  select * into result from private.add_autonomous_sourcing_target_company(
    pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(p_role * 100), p_name, null,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into mk_added (target_company_id, job_run_id)
  values (result.target_company_id, result.job_run_id);
  return result.outcome;
end
$function$;
create function pg_temp.member_confirm(p_exa text, p_name text) returns text
language plpgsql as $function$
declare
  caller text := current_user; job uuid; claimed record; begun record; settled record;
begin
  select job_run_id into job from mk_added order by n desc limit 1;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_target_confirmation(job);
  select * into begun from private.begin_autonomous_sourcing_target_confirmation(
    job, claimed.claim_token, null);
  select * into settled from private.settle_autonomous_sourcing_target_confirmation(
    job, claimed.claim_token, begun.lookup_id, 'resolved', p_exa, p_name, null, 7000, false,
    null, 'confirmed', false);
  execute pg_catalog.format('set local role %I', caller);
  return claimed.outcome || ':' || begun.outcome || ':' || settled.outcome;
end
$function$;
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- Policy: seven columns with defaults, so version 1 needs no new row
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid), ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'market_%' and attribute_row.attnotnull
    and attribute_row.attname <> 'market_signal_rules_json'
    and attribute_row.attname not in ('market_news_industry_limit', 'market_news_lookback_days',
      'market_news_dedupe_days', 'market_news_confirmations_per_task',
      'market_targets_per_cycle', 'market_targets_max', 'market_fit_min_headcount',
      'market_fit_headcount_max_age_days', 'market_searches_per_persona',
      'market_spend_share_max_percent')),
  'market_backfill_daily_limit_micro_usd:bigint:40000000,market_backfill_reserve_credits:smallint:2,market_credit_price_micro_usd:bigint:300000,market_daily_cap_micro_usd:bigint:50000000,market_dormant_after_days:smallint:90,market_lookup_reserve_micro_usd:bigint:7000,market_news_reserve_micro_usd:bigint:500000,market_top_companies:smallint:50',
  'the seven market numbers and the backfill''s daily limit are not null columns with their defaults');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'the migration added no policy version');
select is((select pg_catalog.jsonb_build_object(
    'cap', policy_row.market_daily_cap_micro_usd,
    'lookup', policy_row.market_lookup_reserve_micro_usd,
    'news', policy_row.market_news_reserve_micro_usd,
    'credit', policy_row.market_credit_price_micro_usd,
    'credits', policy_row.market_backfill_reserve_credits,
    'top', policy_row.market_top_companies,
    'dormant', policy_row.market_dormant_after_days)
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1),
  '{"cap": 50000000, "lookup": 7000, "news": 500000, "credit": 300000, "credits": 2,
    "top": 50, "dormant": 90}'::jsonb,
  'version 1 reads $50 a day, 7,000 a lookup, 500,000 a news call, 300,000 a credit, 2 credits a backfill, 50 companies and 90 days with no update');
select is(pg_temp.q($q$select pg_catalog.jsonb_build_object('id', policy.id,
    'cap', policy.market_daily_cap_micro_usd, 'dormant', policy.market_dormant_after_days)::text
  from private.current_autonomous_sourcing_policy() as policy$q$),
  '{"id": "a5000000-0000-4000-8000-000000000001", "cap": 50000000, "dormant": 90}',
  'the policy helper returns the new columns of version 1');

create function pg_temp.pol(p_column text, p_value text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    (version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
     profiles_per_company, companies_per_cycle, %I) values (90, 'migration', 1, 1, 1, 1, %s)$q$,
    p_column, p_value))
$function$;
grant execute on function pg_temp.pol(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.pol(cases.col, cases.val),
    ',' order by cases.label)
  from (values
    ('cap0', 'market_daily_cap_micro_usd', '0'),
    ('cap1', 'market_daily_cap_micro_usd', '1'),
    ('lookup0', 'market_lookup_reserve_micro_usd', '0'),
    ('lookup1', 'market_lookup_reserve_micro_usd', '1'),
    ('news0', 'market_news_reserve_micro_usd', '0'),
    ('news1', 'market_news_reserve_micro_usd', '1'),
    ('credit0', 'market_credit_price_micro_usd', '0'),
    ('credit1', 'market_credit_price_micro_usd', '1'),
    ('credits0', 'market_backfill_reserve_credits', '0'),
    ('credits1', 'market_backfill_reserve_credits', '1'),
    ('credits100', 'market_backfill_reserve_credits', '100'),
    ('credits101', 'market_backfill_reserve_credits', '101'),
    ('top0', 'market_top_companies', '0'),
    ('top1', 'market_top_companies', '1'),
    ('top500', 'market_top_companies', '500'),
    ('top501', 'market_top_companies', '501'),
    ('days0', 'market_dormant_after_days', '0'),
    ('days1', 'market_dormant_after_days', '1'),
    ('days3650', 'market_dormant_after_days', '3650'),
    ('days3651', 'market_dormant_after_days', '3651')) as cases(label, col, val)),
  'cap0=autonomous_sourcing_policy_versions_market_cap_check,cap1=ok,'
  || 'credit0=autonomous_sourcing_policy_versions_market_credit_check,credit1=ok,'
  || 'credits0=autonomous_sourcing_policy_versions_market_backfill_check,credits1=ok,'
  || 'credits100=ok,credits101=autonomous_sourcing_policy_versions_market_backfill_check,'
  || 'days0=autonomous_sourcing_policy_versions_market_dormant_check,days1=ok,days3650=ok,'
  || 'days3651=autonomous_sourcing_policy_versions_market_dormant_check,'
  || 'lookup0=autonomous_sourcing_policy_versions_market_lookup_check,lookup1=ok,'
  || 'news0=autonomous_sourcing_policy_versions_market_news_check,news1=ok,'
  || 'top0=autonomous_sourcing_policy_versions_market_top_check,top1=ok,top500=ok,'
  || 'top501=autonomous_sourcing_policy_versions_market_top_check',
  'each market number refuses a value outside its range and accepts the bounds');

-- ---------------------------------------------------------------------------
-- The tables' own checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason)
  values ('exa-probe', 'Probe', 'role_target')$q$), 'ok', 'a company with the three required values is accepted');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.trap(pg_catalog.format(
    'insert into app.market_companies (exa_company_id, name, domain, entry_reason, %s) values (%s)',
    cases.col, cases.val)), ',' order by cases.label)
  from (values
    ('a_id_blank', 'tracking_status', $v$'  ', 'Probe', null, 'role_target', 'tracked'$v$),
    ('b_id_65', 'tracking_status', $v$repeat('x', 65), 'Probe', null, 'role_target', 'tracked'$v$),
    ('c_name_blank', 'tracking_status', $v$'exa-p', '  ', null, 'role_target', 'tracked'$v$),
    ('d_name_301', 'tracking_status', $v$'exa-p', repeat('n', 301), null, 'role_target', 'tracked'$v$),
    ('e_domain_blank', 'tracking_status', $v$'exa-p', 'Probe', '  ', 'role_target', 'tracked'$v$),
    ('f_domain_254', 'tracking_status', $v$'exa-p', 'Probe', repeat('d', 254), 'role_target', 'tracked'$v$),
    ('g_reason', 'tracking_status', $v$'exa-p', 'Probe', null, 'other', 'tracked'$v$),
    ('h_status', 'tracking_status', $v$'exa-p', 'Probe', null, 'role_target', 'gone'$v$),
    ('i_dormant_no_quiet', 'tracking_status', $v$'exa-p', 'Probe', null, 'role_target', 'dormant'$v$),
    ('j_backfill', 'backfill_status', $v$'exa-p', 'Probe', null, 'role_target', 'unknown'$v$),
    ('k_crust_blank', 'crust_company_id', $v$'exa-p', 'Probe', null, 'role_target', '  '$v$),
    ('l_headcount', 'latest_headcount', $v$'exa-p', 'Probe', null, 'role_target', -1$v$),
    ('m_stage_blank', 'latest_stage', $v$'exa-p', 'Probe', null, 'role_target', ' '$v$),
    ('n_score_alone', 'openness_score', $v$'exa-p', 'Probe', null, 'role_target', 3$v$),
    ('o_score_negative', 'openness_score, openness_scored_on',
      $v$'exa-p', 'Probe', null, 'role_target', -1, current_date$v$),
    ('p_misses', 'consecutive_misses', $v$'exa-p', 'Probe', null, 'role_target', -1$v$),
    ('q_lock', 'lock_version', $v$'exa-p', 'Probe', null, 'role_target', -1$v$),
    ('r_ok_dormant', 'tracking_status, quiet_since',
      $v$'exa-p', 'Probe', null, 'role_target', 'dormant', current_date$v$),
    ('s_ok_score', 'openness_score, openness_scored_on, openness_policy_version_id, openness_rule_version',
      $v$'exa-p', 'Probe', null, 'role_target', 0, current_date,
        'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$)) as cases(label, col, val)),
  'a_id_blank=market_companies_exa_company_check,b_id_65=market_companies_exa_company_check,'
  || 'c_name_blank=market_companies_name_check,d_name_301=market_companies_name_check,'
  || 'e_domain_blank=market_companies_domain_check,f_domain_254=market_companies_domain_check,'
  || 'g_reason=market_companies_entry_reason_check,h_status=market_companies_tracking_status_check,'
  || 'i_dormant_no_quiet=market_companies_quiet_check,j_backfill=market_companies_backfill_status_check,'
  || 'k_crust_blank=market_companies_crust_company_check,l_headcount=market_companies_headcount_check,'
  || 'm_stage_blank=market_companies_stage_check,n_score_alone=market_companies_openness_check,'
  || 'o_score_negative=market_companies_openness_check,p_misses=market_companies_misses_check,'
  || 'q_lock=market_companies_lock_version_check,r_ok_dormant=ok,s_ok_score=ok',
  'each check of a market company refuses what it names and accepts what it allows');
select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason,
    crust_company_id, crust_match_confidence) values ('exa-a', 'A', 'role_target', 'crust-1', 0.9),
    ('exa-b', 'B', 'role_target', 'crust-1', 0.9)$q$), 'market_companies_crust_company_key',
  'a Crustdata company id belongs to one market company');
select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason)
    values ('exa-a', 'A', 'role_target'), ('exa-a', 'B', 'peer')$q$),
  'market_companies_exa_company_key', 'an Exa company id belongs to one market company');
select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason,
    crust_company_id) values ('exa-a', 'A', 'role_target', null),
    ('exa-b', 'B', 'role_target', null)$q$), 'ok',
  'a null Crustdata company id is shared by any number of companies');

create function pg_temp.run_insert(p_values text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format(
    'insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd, %s',
    p_values))
$function$;
grant execute on function pg_temp.run_insert(text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.run_insert(cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok', $v$reserved_micro_usd) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, 0)$v$),
    ('b_cap', $v$reserved_micro_usd) values (current_date, 'a5000000-0000-4000-8000-000000000001', 0, 0)$v$),
    ('c_reserved', $v$reserved_micro_usd) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, -1)$v$),
    ('d_cost', $v$cost_micro_usd) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, -1)$v$),
    ('e_settled_over_admitted', $v$settled_count) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, 1)$v$),
    ('f_tracking_half', $v$tracked_count) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, 1)$v$),
    ('g_tracking_whole', $v$tracking_settled_at, tracked_count, dormant_count, revived_count, dormanted_count)
      values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, now(), 1, 0, 0, 0)$v$),
    ('h_tracking_negative', $v$tracking_settled_at, tracked_count, dormant_count, revived_count, dormanted_count)
      values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, now(), 1, -1, 0, 0)$v$),
    ('i_policy', $v$reserved_micro_usd) values (current_date, '00000000-0000-4000-8000-000000000999', 1, 0)$v$),
    ('j_duplicate_day', $v$reserved_micro_usd) values (current_date, 'a5000000-0000-4000-8000-000000000001', 1, 0),
      (current_date, 'a5000000-0000-4000-8000-000000000001', 1, 0)$v$)) as cases(label, val)),
  'a_ok=ok,b_cap=market_refresh_runs_cap_check,c_reserved=market_refresh_runs_amounts_check,'
  || 'd_cost=market_refresh_runs_amounts_check,e_settled_over_admitted=market_refresh_runs_counts_check,'
  || 'f_tracking_half=market_refresh_runs_tracking_check,g_tracking_whole=ok,'
  || 'h_tracking_negative=market_refresh_runs_tracking_check,i_policy=market_refresh_runs_policy_fkey,'
  || 'j_duplicate_day=market_refresh_runs_run_date_key',
  'each check of a run row refuses what it names and accepts what it allows');

create function pg_temp.rv_insert(p_columns text, p_values text) returns text language sql
as $function$
  select pg_temp.trap(pg_catalog.format($q$with run_row as (
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (current_date, 'a5000000-0000-4000-8000-000000000001', 1) returning id)
    insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
      reserved_micro_usd, %s)
    select run_row.id, 'exa_company_lookup', 'mk-key', 1, %s from run_row$q$, p_columns, p_values))
$function$;
grant execute on function pg_temp.rv_insert(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.rv_insert(cases.col, cases.val),
    ',' order by cases.label)
  from (values
    ('a_ok_reserved', 'status', $v$'reserved'$v$),
    ('b_ok_settled', 'status, cost_micro_usd, cost_reported, settled_at',
      $v$'settled', 5, true, now()$v$),
    ('c_ok_not_sent', 'status, cost_micro_usd, cost_reported, settled_at',
      $v$'not_sent', 0, false, now()$v$),
    ('e_status', 'status, cost_micro_usd, cost_reported, settled_at',
      $v$'gone', 5, true, now()$v$),
    ('f_cost_while_reserved', 'cost_micro_usd, cost_reported', $v$5, true$v$),
    ('g_settled_without_cost', 'status, settled_at', $v$'settled', now()$v$),
    ('h_cost_without_reported', 'status, cost_micro_usd, settled_at',
      $v$'settled', 5, now()$v$),
    ('i_cost_over', 'status, cost_micro_usd, cost_reported, settled_at',
      $v$'settled', 1000000001, true, now()$v$),
    ('j_cost_negative', 'status, cost_micro_usd, cost_reported, settled_at',
      $v$'settled', -1, true, now()$v$),
    ('k_settled_at_while_reserved', 'settled_at', $v$now()$v$),
    ('l_settled_without_time', 'status, cost_micro_usd, cost_reported',
      $v$'settled', 5, true$v$),
    ('m_company', 'market_company_id', $v$'00000000-0000-4000-8000-000000000999'::uuid$v$)
    ) as cases(label, col, val)),
  'a_ok_reserved=ok,b_ok_settled=ok,c_ok_not_sent=ok,'
  || 'e_status=market_refresh_spend_reservations_status_check,'
  || 'f_cost_while_reserved=market_refresh_spend_reservations_cost_check,'
  || 'g_settled_without_cost=market_refresh_spend_reservations_cost_check,'
  || 'h_cost_without_reported=market_refresh_spend_reservations_cost_check,'
  || 'i_cost_over=market_refresh_spend_reservations_cost_check,'
  || 'j_cost_negative=market_refresh_spend_reservations_cost_check,'
  || 'k_settled_at_while_reserved=market_refresh_spend_reservations_settled_check,'
  || 'l_settled_without_time=market_refresh_spend_reservations_settled_check,'
  || 'm_company=market_refresh_spend_reservations_company_fkey',
  'each check of a reservation refuses what it names and accepts what it allows');
select is(pg_temp.trap($q$with run_row as (
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (current_date, 'a5000000-0000-4000-8000-000000000001', 1) returning id)
  insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
    reserved_micro_usd)
  select run_row.id, 'exa_company_lookup', key.value, key.amount
  from run_row cross join (values ('k', 1), ('k', 1)) as key(value, amount)$q$),
  'market_refresh_spend_reservations_key_key', 'one key holds one reservation');
select is(pg_temp.trap($q$with run_row as (
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (current_date, 'a5000000-0000-4000-8000-000000000001', 1) returning id)
  insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
    reserved_micro_usd)
  select run_row.id, 'exa_company_lookup', pg_catalog.repeat('k', 201), 1 from run_row$q$),
  'market_refresh_spend_reservations_key_check', 'a key over 200 characters is refused');
select is(pg_temp.trap($q$with run_row as (
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (current_date, 'a5000000-0000-4000-8000-000000000001', 1) returning id)
  insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
    reserved_micro_usd)
  select run_row.id, 'other', 'mk-key', 1 from run_row$q$),
  'market_refresh_spend_reservations_purpose_check', 'a purpose outside the three is refused');
select is(pg_temp.trap($q$with run_row as (
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (current_date, 'a5000000-0000-4000-8000-000000000001', 1) returning id)
  insert into app.market_refresh_spend_reservations (run_id, purpose, reserve_key,
    reserved_micro_usd)
  select run_row.id, 'exa_company_lookup', 'mk-key', 0 from run_row$q$),
  'market_refresh_spend_reservations_amount_check', 'a reservation holds more than nothing');


-- ---------------------------------------------------------------------------
-- Criterion 1: a company is tracked the moment Exa confirms it on a switched-on Role's list
-- ---------------------------------------------------------------------------

select is(pg_temp.mn(), 0, 'no company is tracked yet');

-- The record door, for a Member company on a switched-on Role.
select is(pg_temp.rect(pg_temp.pending(1, 'Alpha Mkt'), 'exa-alpha', 'Alpha Mkt'), 'recorded',
  'the record door settles the lookup of a company on a switched-on Role');
select is(pg_temp.mrow('exa-alpha'), 'tracked:-:role_target:0',
  'and the company is tracked, with the Role as its reason and no quiet day');
select is(pg_temp.rect(pg_temp.pending(2, 'Alpha Market Two'), 'exa-alpha', 'Alpha Market Two'),
  'recorded', 'a second Role confirms the same company');
select is(pg_temp.mrow('exa-alpha') || ':' || pg_temp.mn()::text, 'tracked:-:role_target:0:1',
  'the row is untouched and still one: already tracked, so nothing was written');
select is(pg_temp.q($q$select market_row.name from app.market_companies as market_row
  where market_row.exa_company_id = 'exa-alpha'$q$), 'Alpha Mkt',
  'and its name is the first Role''s');

-- Where a company that Exa confirmed is not tracked.
select is(pg_temp.rect(pg_temp.pending(3, 'Never Switched'), 'exa-never', 'Never Switched'),
  'recorded', 'a company is confirmed on a Role that was never switched on');
select is(pg_temp.rect(pg_temp.pending(4, 'Switched Off'), 'exa-off', 'Switched Off'),
  'recorded', 'on a Role that was switched off');
select is(pg_temp.rect(pg_temp.pending(5, 'Idle Role'), 'exa-idle', 'Idle Role'), 'recorded',
  'on a Role that is not active');
select is(pg_temp.rect(pg_temp.pending(6, 'Archived Co'), 'exa-archived', 'Archived Co'),
  'recorded', 'on a Role of an archived Company');
select is(pg_temp.rect(pg_temp.pending(7, 'Barred Elsewhere'), 'exa-excluded',
  'Barred Elsewhere'), 'recorded', 'on a Role whose exclusion covers the Exa id');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now() where id = %L$q$,
  pg_temp.pending(8, 'Removed Co')));
select is(pg_temp.rect((select target_row.id
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = pg_temp.tid(800)), 'exa-removed', 'Removed Co'), 'recorded',
  'and for a company a Member removed while its lookup was in flight');
select pg_temp.conf(9, 'exa-dupe', 'Dup Holder');
select is(pg_temp.rect(pg_temp.pending(9, 'Dup Second'), 'exa-dupe', 'Dup Second'),
  'recorded', 'and for a company that duplicates one the Role already lists');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.name || ':' || target_row.status
    || ':' || coalesce(target_row.status_reason, '-'), ',' order by target_row.name)
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003400900'$q$),
  'Dup Holder:queued:-,Dup Second:dropped:duplicate_company',
  'which is dropped as a duplicate of the holder');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
  (role_id, provider, name, source_group, source_text, source_key,
   mentioned_in_role_brain_version_id)
  select %L, 'exa', 'Stale Mention', 'mentioned', 'Stale Mention', pg_catalog.repeat('a', 64),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = %L$q$,
  pg_temp.tid(1000), pg_temp.tid(1000)));
select is(pg_temp.rect((select target_row.id
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = pg_temp.tid(1000)), 'exa-mentioned', 'Stale Mention'), 'recorded',
  'and for a Role Brain company of a Role with no cycle, which the list does not show');
select is(pg_temp.q($q$select pg_catalog.string_agg(target_row.provider_company_id || ':'
    || target_row.status, ',' order by target_row.provider_company_id)
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.provider_company_id in ('exa-never', 'exa-off', 'exa-idle', 'exa-archived',
    'exa-excluded', 'exa-removed', 'exa-mentioned')$q$),
  'exa-archived:queued,exa-excluded:queued,exa-idle:queued,exa-mentioned:queued,exa-never:queued,exa-off:queued,exa-removed:queued',
  'every one of them is a queued company with the provider''s answer');
select is(pg_temp.mn() || ':' || pg_temp.mids(), '1:exa-alpha',
  'and none of them is tracked, because no Role points at it');

-- The Member's confirmation settles through the record door.
select is(pg_temp.add(1, 'Beta Mkt'), 'requested', 'a Member adds a company to a Role');
select is(pg_temp.member_confirm('exa-beta', 'Beta Mkt'), 'claimed:admitted:settled',
  'the worker confirms it with Exa');
select is(pg_temp.mrow('exa-beta'), 'tracked:-:role_target:0',
  'and the Member''s company is tracked');

-- A cycle's lookup of a Role Brain company.
select pg_temp.conf(14, 'exa-cyc-base', 'Cycle Base');
select is(pg_temp.reqc(14), 'requested', 'a Member starts a cycle');
select is(pg_temp.claimc(14), 'claimed:1', 'its claim lists the Role Brain company to look up');
select is(pg_temp.mentioned_lookup(14, 'exa-quartz', 'Quartz Mkt'), 'admitted:recorded',
  'the cycle''s lookup resolves it');
select is(pg_temp.mrow('exa-quartz'), 'tracked:-:role_target:0',
  'and a Role Brain company the cycle''s Role lists is tracked');
select is(pg_temp.mrow('exa-cyc-base'), 'none',
  'while a company written directly, with no door, is not');

-- The build's merge: a company the Role lists is merged, a new one is added.
select pg_temp.conf(15, 'exa-m-existing', 'Existing Co');
select is(pg_temp.req(15), 'requested:false', 'a Member asks for a build of a Role');
select is(pg_temp.claim(pg_temp.bld(15)), 'claimed', 'the worker claims it');
select is(pg_temp.beginr(pg_temp.bld(15)), 'admitted', 'the research is admitted');
select is(pg_temp.recp(pg_temp.bld(15), pg_catalog.jsonb_build_object(
  'recommended', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('name', 'Existing Co', 'domain', null, 'reason', 'On the list.'),
    pg_catalog.jsonb_build_object('name', 'New Mkt Co', 'domain', null, 'reason', 'A new one.')),
  'clientAffiliates', '[]'::jsonb, 'antiPatternExclusions', '[]'::jsonb,
  'droppedAntiPatterns', '[]'::jsonb)), 'recorded', 'the agent proposes two companies');
select is(pg_temp.rel(pg_temp.bld(15)), 'released', 'the claim is released for the lookups');
select is(pg_temp.claim(pg_temp.bld(15)), 'claimed', 'and claimed again');
select is(pg_temp.bpl(pg_temp.bld(15), pg_temp.pid(pg_temp.bld(15), 1)), 'admitted',
  'the first lookup is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(15), 1), 'exa-m-existing', 'Existing Co'),
  'recorded', 'and resolves to the company the Role lists');
select is(pg_temp.bpl(pg_temp.bld(15), pg_temp.pid(pg_temp.bld(15), 2)), 'admitted',
  'the second lookup is admitted');
select is(pg_temp.lrec(pg_temp.pid(pg_temp.bld(15), 2), 'exa-m-new', 'New Mkt Co'), 'recorded',
  'and resolves to a company that is new');
select is(pg_temp.mn(), 3, 'a proposal''s lookup tracks nothing: only the merge lists a company');
select is(pg_temp.rel(pg_temp.bld(15)), 'released', 'the claim is released again');
select is(pg_temp.claim(pg_temp.bld(15)), 'claimed', 'and claimed to end the build');
select is(pg_temp.cmp(pg_temp.bld(15)), 'completed', 'the build completes and merges');
select is(pg_temp.q($q$select pg_catalog.string_agg(proposal_row.merge_outcome, ','
    order by proposal_row.ordinal)
  from app.autonomous_sourcing_target_proposals as proposal_row
  where proposal_row.build_id = (select build_row.id
    from app.autonomous_sourcing_target_list_builds as build_row
    where build_row.role_id = '00000000-0000-4000-8000-000003401500')$q$), 'merged,added',
  'the first proposal merged into a listed company and the second was added');
select is(pg_temp.mrow('exa-m-existing') || '|' || pg_temp.mrow('exa-m-new'),
  'tracked:-:role_target:0|tracked:-:role_target:0',
  'both are tracked, the merged one and the added one');
select pg_temp.x(pg_catalog.format($q$select private.merge_autonomous_sourcing_target_list_build(%L)$q$,
  pg_temp.bld(15)));
select is(pg_temp.mrow('exa-m-existing') || '|' || pg_temp.mrow('exa-m-new') || '|' || pg_temp.mn()::text,
  'tracked:-:role_target:0|tracked:-:role_target:0|5',
  'merging again changes nothing');

-- Switching a Role on tracks the companies it already lists.
select pg_temp.conf(13, 'exa-sw-2', 'Switch Two');
select pg_temp.conf(13, 'exa-sw-1', 'Switch One');
select pg_temp.conf(13, 'exa-sw-gone', 'Switch Dropped', 'dropped');
select is(pg_temp.mn(), 5, 'the Role lists its companies and none is tracked');
select is(pg_temp.sw(13), 'enabled:false', 'a Member switches the Role on');
select is(pg_temp.mrow('exa-sw-1') || '|' || pg_temp.mrow('exa-sw-2') || '|' || pg_temp.mrow('exa-sw-gone'),
  'tracked:-:role_target:0|tracked:-:role_target:0|none',
  'the two companies it lists are tracked, and the dropped one is not');
select is(pg_temp.sw(13), 'unchanged:false', 'switching on again changes nothing');
select is(pg_temp.mn(), 7, 'and tracked nothing more');
select is(pg_temp.mrow('exa-sw-1') || '|' || pg_temp.mrow('exa-sw-2'),
  'tracked:-:role_target:0|tracked:-:role_target:0', 'the rows are untouched');

-- "A Role points at it": every status, group and state the predicate reads.
select pg_temp.conf(11, 'exa-s-queued', 'Queued Co');
select pg_temp.conf(11, 'exa-s-searching', 'Searching Co', 'searching');
select pg_temp.conf(11, 'exa-s-exhausted', 'Exhausted Co', 'exhausted');
select pg_temp.conf(11, 'exa-s-dropped', 'Dropped Co', 'dropped');
select pg_temp.x($q$update app.autonomous_sourcing_target_companies
  set status_reason = 'low_approval' where provider_company_id = 'exa-s-dropped'$q$);
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
  (role_id, provider, name, source_group, status) values
  (%1$L, 'exa', 'Pending Co', 'recommended', 'pending_lookup'),
  (%1$L, 'exa', 'Unknown Co', 'recommended', 'not_found')$q$, pg_temp.tid(1100)));
select pg_temp.conf(11, 'exa-s-market', 'Market Only Co', 'queued', 'market');
select pg_temp.conf(11, 'exa-s-market-two', 'Market And Recommended Co', 'queued', 'market');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_company_sources
  (role_id, target_company_id, source_group, reason, ordinal)
  select target_row.role_id, target_row.id, 'recommended', 'Also recommended.', 1
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.provider_company_id = 'exa-s-market-two'$q$));
select pg_temp.conf(11, 'exa-s-removed', 'Removed Co Two');
select pg_temp.x($q$update app.autonomous_sourcing_target_companies
  set excluded = true, removed_at = pg_catalog.now() where provider_company_id = 'exa-s-removed'$q$);
select pg_temp.conf(11, 'exa-excluded', 'Exclusion Elsewhere');
select pg_temp.conf(12, 'exa-p-paused', 'Paused Engine Co');
select is(pg_temp.pointed(11), 'exa-excluded,exa-s-exhausted,exa-s-market-two,exa-s-queued,exa-s-searching',
  'a Role points at a queued, searching or exhausted company, one the market also lists with another reason, and nothing else');
select is(pg_temp.pointed(12), 'exa-p-paused', 'a Role whose engine is paused still points');
select is(pg_temp.pointed(7), '',
  'a company an exclusion rule covers is never pointed at');
select is(pg_temp.pointed(3) || pg_temp.pointed(4) || pg_temp.pointed(5) || pg_temp.pointed(6)
  || pg_temp.pointed(8) || pg_temp.pointed(10), '',
  'a Role never switched on, switched off, inactive, in an archived Company, with only a removed company or with a company the list does not show points at nothing');
select is(pg_temp.pointed(),
  'exa-alpha,exa-beta,exa-cyc-base,exa-dupe,exa-excluded,exa-m-existing,exa-m-new,exa-p-paused,exa-quartz,exa-s-exhausted,exa-s-market-two,exa-s-queued,exa-s-searching,exa-sw-1,exa-sw-2',
  'every Role together points at each company once');

-- The one-time fill tracks every company a Role points at once, and tracks nothing twice.
select pg_temp.x($q$delete from app.market_companies$q$);
select is(pg_temp.q($q$select private.track_autonomous_sourcing_market_targets(null, null)::text$q$),
  '15', 'the fill tracks the fifteen companies Roles point at');
select is(pg_temp.mids(), pg_temp.pointed(), 'and they are the companies the predicate names');
select is(pg_temp.q($q$select private.track_autonomous_sourcing_market_targets(null, null)::text$q$),
  '0', 'a second fill tracks nothing more');
select is(pg_temp.q(pg_catalog.format($q$select private.track_autonomous_sourcing_market_targets(%L,
    array[%L]::uuid[])::text$q$, pg_temp.tid(1100),
  (select target_row.id from app.autonomous_sourcing_target_companies as target_row
    where target_row.provider_company_id = 'exa-s-queued'))), '0',
  'tracking one Role''s company again changes nothing');

-- Tracking one company: validation, the outcomes and the order of locks.
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.track(cases.exa, cases.name,
    cases.domain, cases.reason), ',' order by cases.label)
  from (values
    ('a_id_null', null, 'Probe', null, 'role_target'),
    ('b_id_blank', '  ', 'Probe', null, 'role_target'),
    ('c_id_65', pg_catalog.repeat('x', 65), 'Probe', null, 'role_target'),
    ('d_name_null', 'exa-p', null, null, 'role_target'),
    ('e_name_blank', 'exa-p', '  ', null, 'role_target'),
    ('f_name_301', 'exa-p', pg_catalog.repeat('n', 301), null, 'role_target'),
    ('g_domain_blank', 'exa-p', 'Probe', '  ', 'role_target'),
    ('h_domain_254', 'exa-p', 'Probe', pg_catalog.repeat('d', 254), 'role_target'),
    ('i_reason_null', 'exa-p', 'Probe', null, null),
    ('j_reason_other', 'exa-p', 'Probe', null, 'other')) as cases(label, exa, name, domain, reason)),
  'a_id_null=invalid_request:false,b_id_blank=invalid_request:false,c_id_65=invalid_request:false,'
  || 'd_name_null=invalid_request:false,e_name_blank=invalid_request:false,'
  || 'f_name_301=invalid_request:false,g_domain_blank=invalid_request:false,'
  || 'h_domain_254=invalid_request:false,i_reason_null=invalid_request:false,'
  || 'j_reason_other=invalid_request:false',
  'tracking an input that fails validation answers invalid_request and raises nothing');
select is(pg_temp.mn(), 15, 'and writes nothing');
select is(pg_temp.track('exa-alpha', 'Other Name', null, 'peer'), 'already_tracked:true',
  'tracking a tracked company answers already_tracked');
select is(pg_temp.track('exa-a-new', 'A New One', 'new.example.test', 'peer') || ':'
  || pg_temp.mrow('exa-a-new'), 'tracked:true:tracked:-:peer:0',
  'tracking a new company inserts it with the reason given');

-- A tracking input that fails validation leaves the record door's answer unchanged. The
-- target table allows a website of any length, the market table at most 253 characters,
-- so a trigger that widens the website after the door's own check makes the one input the
-- door cannot refuse and tracking does.
create function pg_temp.widen_domain() returns trigger language plpgsql as $function$
begin
  new.domain := pg_catalog.repeat('d', 300);
  return new;
end
$function$;
grant execute on function pg_temp.widen_domain() to public;
select pg_temp.x($q$create trigger mk_widen_domain
  before update on app.autonomous_sourcing_target_companies
  for each row when (new.status = 'queued' and old.status = 'pending_lookup')
  execute function pg_temp.widen_domain()$q$);
select is(pg_temp.rect(pg_temp.pending(16, 'Wide Domain'), 'exa-wide', 'Wide Domain',
  'wide.example.test'), 'recorded',
  'the record door settles a lookup whose company tracking will refuse');
select pg_temp.x($q$drop trigger mk_widen_domain on app.autonomous_sourcing_target_companies$q$);
select is(pg_temp.q($q$select target_row.status || ':' || target_row.provider_company_id || ':'
    || pg_catalog.char_length(target_row.domain)::text
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = '00000000-0000-4000-8000-000003401600'$q$),
  'queued:exa-wide:300', 'its company is confirmed and queued all the same');
select is(pg_temp.q($q$select lookup_row.status || ':' || lookup_row.cost_micro_usd::text
  from app.autonomous_sourcing_company_lookups as lookup_row
  where lookup_row.role_id = '00000000-0000-4000-8000-000003401600'$q$), 'resolved:7000',
  'the paid answer is recorded with its cost');
select is(pg_temp.mrow('exa-wide') || ':' || pg_temp.mn()::text, 'none:16',
  'and no market row was written for it');

-- The three patched bodies each call the tracking once, and no function reads both worlds.
select is((select pg_catalog.string_agg(patched.label || ':'
    || ((pg_catalog.length(pg_catalog.pg_get_functiondef(patched.signature::pg_catalog.regprocedure))
      - pg_catalog.length(pg_catalog.replace(
        pg_catalog.pg_get_functiondef(patched.signature::pg_catalog.regprocedure),
        'track_autonomous_sourcing_market_targets', '')))
      / pg_catalog.length('track_autonomous_sourcing_market_targets'))::text,
    ',' order by patched.label)
  from (values
    ('merge', 'private.merge_autonomous_sourcing_target_list_build(uuid)'),
    ('record', 'private.record_autonomous_sourcing_target_lookup(uuid,text,text,text,text,bigint,boolean,text)'),
    ('switch', 'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)')
  ) as patched(label, signature)), 'merge:1,record:1,switch:1',
  'the switch, the merge and the record door each call the tracking once');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.strpos(proc_row.prosrc, 'market_compan') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0), 0,
  'no private function names both the market tables and company_facts');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'company_headcount_history') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'company_funding_rounds') > 0)
    and pg_catalog.strpos(proc_row.prosrc, 'market_refresh') > 0), 0,
  'nor the evaluator cache and the ledger');

-- ---------------------------------------------------------------------------
-- Criterion 3: a company goes dormant only after the policy's quiet days, and any
-- tracking brings it back
-- ---------------------------------------------------------------------------

-- Every switch goes off and the market is emptied, so the rows below are the whole market.
select pg_temp.x($q$update app.autonomous_sourcing_settings
  set enabled = false, pause_reason = null, paused_at = null$q$);
select pg_temp.x($q$delete from app.market_companies$q$);
select is(pg_temp.mn()::text || ':' || pg_temp.pointed(), '0:', 'no company is tracked and no Role points at one');

set local role provena_migrator;
select pg_temp.mk_role(20, array[]::text[]);
select pg_temp.mk_role(21, array[]::text[]);
select pg_temp.mk_role(22, array[]::text[]);
reset role;
select pg_temp.conf(20, 'exa-d-role', 'Role Pointed Co');
select pg_temp.conf(21, 'exa-d-dormant-role', 'Dormant Role Co');
select pg_temp.conf(22, 'exa-d-missing', 'Missing Row Co');

create function pg_temp.mkt(p_exa text, p_status text default 'tracked', p_quiet date default null,
  p_score integer default null) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.market_companies (exa_company_id, name, entry_reason, tracking_status,
    quiet_since, openness_score, openness_scored_on, openness_policy_version_id,
    openness_rule_version)
  values (p_exa, p_exa, 'role_target', p_status, p_quiet, p_score,
    case when p_score is null then null else date '2030-03-01' end,
    case when p_score is null then null else 'a5000000-0000-4000-8000-000000000001'::uuid end,
    case when p_score is null then null else 'market-signal-rules-v1' end);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.pass(p_date date) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result.outcome || ':' || result.revived::text || ':'
      || result.quieted::text || ':' || result.dormanted::text
    from private.settle_market_company_tracking(%L) as result$q$, p_date))
$function$;
-- A day's run row: whether the pass settled it, then the four counts.
create function pg_temp.passrow(p_date date) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select (run_row.tracking_settled_at is not null)::text
      || ':' || run_row.tracked_count::text || ':' || run_row.dormant_count::text || ':'
      || run_row.revived_count::text || ':' || run_row.dormanted_count::text
    from app.market_refresh_runs as run_row where run_row.run_date = %L$q$, p_date)), 'none')
$function$;
grant execute on all functions in schema pg_temp to public;

select pg_temp.mkt('exa-d-quiet');
select pg_temp.mkt('exa-d-live', 'tracked', null, 3);
select pg_temp.mkt('exa-d-role');
select pg_temp.mkt('exa-d-dormant-role', 'dormant', date '2029-06-01');
select pg_temp.mkt('exa-d-dormant-live', 'dormant', date '2029-06-01', 2);
select pg_temp.mkt('exa-d-dormant-quiet', 'dormant', date '2029-06-01');
select pg_temp.x($q$update app.autonomous_sourcing_settings set enabled = true
  where role_id in ('00000000-0000-4000-8000-000003402000', '00000000-0000-4000-8000-000003402100',
    '00000000-0000-4000-8000-000003402200')$q$);
select is(pg_temp.pointed(), 'exa-d-dormant-role,exa-d-missing,exa-d-role',
  'three Roles point at three companies, and one of them has no market row');

select is(pg_temp.pass(date '2030-03-01'), 'settled:2:1:0',
  'the first pass revives the dormant company a Role points at and the one with a live signal, and starts the quiet clock of the one company with neither');
select is(pg_temp.mrow('exa-d-quiet'), 'tracked:2030-03-01:role_target:1',
  'a tracked company with no Role and no signal is quiet since that day');
select is(pg_temp.mrow('exa-d-live') || '|' || pg_temp.mrow('exa-d-role'),
  'tracked:-:role_target:0|tracked:-:role_target:0',
  'a company with a live score, and one a Role points at, are not quiet and are untouched');
select is(pg_temp.mrow('exa-d-dormant-role') || '|' || pg_temp.mrow('exa-d-dormant-live'),
  'tracked:-:role_target:1|tracked:-:role_target:1',
  'both revived companies are tracked again with no quiet day');
select is(pg_temp.mrow('exa-d-dormant-quiet'), 'dormant:2029-06-01:role_target:0',
  'a dormant company with neither stays dormant, untouched');
select is(pg_temp.mrow('exa-d-missing'), 'tracked:-:role_target:0',
  'a company a Role points at that has no row is inserted by the pass');
select is(pg_temp.passrow(date '2030-03-01'), 'true:6:1:2:0',
  'the run row of the day holds the counts: six tracked, one dormant, two revived, none dormanted');
select is(pg_temp.pass(date '2030-03-01'), 'already_settled:0:0:0',
  'a second pass for the same day answers already_settled');
select is(pg_temp.mrow('exa-d-quiet') || '|' || pg_temp.passrow(date '2030-03-01'),
  'tracked:2030-03-01:role_target:1|true:6:1:2:0', 'and changes nothing');

select is(pg_temp.pass(date '2030-03-01' + 89), 'settled:0:0:0',
  '89 days later the quiet company is still tracked');
select is(pg_temp.mrow('exa-d-quiet'), 'tracked:2030-03-01:role_target:1', 'with its quiet day kept');
select is(pg_temp.pass(date '2030-03-01' + 90), 'settled:0:0:1',
  'and on the ninetieth day it goes dormant');
select is(pg_temp.mrow('exa-d-quiet'), 'dormant:2030-03-01:role_target:2',
  'a dormant company keeps the day its quiet began');
select is(pg_temp.passrow(date '2030-03-01' + 90), 'true:5:2:0:1',
  'and the run row of that day counts five tracked, two dormant and one dormanted');

select is(pg_temp.track('exa-d-quiet', 'Another Name', null, 'peer'), 'revived:true',
  'tracking a dormant company, for any reason, brings it back');
select is(pg_temp.mrow('exa-d-quiet'), 'tracked:-:role_target:3',
  'tracked again with no quiet day and the reason it first entered with');
select is(pg_temp.pass(date '2030-03-01' + 91), 'settled:0:1:0',
  'the next pass starts its clock again');
select is(pg_temp.mrow('exa-d-quiet'), 'tracked:' || (date '2030-03-01' + 91)::text || ':role_target:4',
  'from that day, not from the old quiet day');

select pg_temp.x($q$update app.market_companies
  set quiet_since = date '2030-03-01' - 5
  where exa_company_id in ('exa-d-live', 'exa-d-role')$q$);
select is(pg_temp.pass(date '2030-03-01' + 100), 'settled:0:0:0',
  'a live score, and a Role pointing at a company, each end its quiet clock');
select is(pg_temp.mrow('exa-d-live') || '|' || pg_temp.mrow('exa-d-role'),
  'tracked:-:role_target:1|tracked:-:role_target:1', 'so both are not quiet again');
select pg_temp.x($q$update app.market_companies set openness_score = 0
  where exa_company_id = 'exa-d-live'$q$);
select is(pg_temp.pass(date '2030-03-01' + 110), 'settled:0:1:0',
  'a score of zero is not a live signal: the clock starts');
select is(pg_temp.mrow('exa-d-live'), 'tracked:' || (date '2030-03-01' + 110)::text || ':role_target:2',
  'on the day the pass saw it');
select pg_temp.x($q$update app.autonomous_sourcing_settings set enabled = false
  where role_id = '00000000-0000-4000-8000-000003402000'$q$);
select is(pg_temp.pass(date '2030-03-01' + 120), 'settled:0:1:0',
  'a company whose Role is switched off is quiet');
select pg_temp.x($q$update app.autonomous_sourcing_settings set enabled = true
  where role_id = '00000000-0000-4000-8000-000003402000'$q$);
select is(pg_temp.pass(date '2030-03-01' + 130), 'settled:0:0:0',
  'and a Role that points at it again clears the clock');
select is(pg_temp.mrow('exa-d-role'), 'tracked:-:role_target:3', 'with no quiet day');
select is(pg_temp.mrow('exa-d-dormant-quiet'), 'dormant:2029-06-01:role_target:0',
  'while the dormant company nothing points at was never touched');
select is(pg_temp.trap($q$select private.settle_market_company_tracking(null)$q$), '22023',
  'a pass without a day is refused');

-- A pass reads the days from the policy its day's run row was created under.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
  (id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
   profiles_per_company, companies_per_cycle, market_dormant_after_days)
  values (%L, 2, 'migration', 75000000, 500000000, 50, 15, 5)$q$, pg_temp.tid(92)));
select pg_temp.mkt('exa-d-short', 'tracked', date '2030-12-20');
select is(pg_temp.pass(date '2031-01-01'), 'settled:0:0:3',
  'a pass under a policy of five quiet days makes dormant the three companies quiet that long');
select is(pg_temp.q($q$select (run_row.policy_version_id = '00000000-0000-4000-8000-000003400092')::text
  from app.market_refresh_runs as run_row where run_row.run_date = date '2031-01-01'$q$), 'true',
  'its run row is pinned to that policy version');
select is(pg_temp.mrow('exa-d-short') || '|' || pg_temp.mrow('exa-d-quiet'),
  'dormant:2030-12-20:role_target:1|dormant:' || (date '2030-03-01' + 91)::text || ':role_target:5',
  'the company that was quiet five days and the one quiet more than that are dormant');
select is(pg_temp.mrow('exa-d-role') || '|' || pg_temp.mrow('exa-d-dormant-role'),
  'tracked:-:role_target:3|tracked:-:role_target:1', 'while the companies a Role points at stay tracked');

-- ---------------------------------------------------------------------------
-- Criterion 2: the daily cap
-- ---------------------------------------------------------------------------

create temporary table mk_res (key text primary key, id uuid not null) on commit drop;
grant all on mk_res to public;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
-- The reserve door, as the worker calls it: outcome, reserved, remaining, replayed.
create function pg_temp.rsv(p_key text, p_purpose text, p_company uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.reserve_market_refresh_spend(p_key, p_purpose, p_company);
  execute pg_catalog.format('set local role %I', caller);
  if result.outcome = 'admitted' then
    insert into mk_res (key, id) values (p_key, result.reservation_id)
    on conflict (key) do nothing;
  end if;
  return result.outcome || ':' || coalesce(result.reserved_micro_usd::text, '-') || ':'
    || coalesce(result.remaining_micro_usd::text, '-') || ':' || result.was_replayed::text
    || ':' || (result.reservation_id is not null)::text;
end
$function$;
create function pg_temp.stl(p_id uuid, p_outcome text, p_cost bigint, p_reported boolean)
returns text language plpgsql as $function$
declare caller text := current_user; result record;
begin
  set local role provena_worker;
  select * into result from private.settle_market_refresh_spend(
    p_id, p_outcome, p_cost, p_reported);
  execute pg_catalog.format('set local role %I', caller);
  return result.outcome;
end
$function$;
create function pg_temp.res(p_key text) returns uuid language sql as $function$
  select id from mk_res where key = p_key
$function$;
-- A day's run row: cap, reserved, cost, admitted, settled, then the lock version.
create function pg_temp.runrow(p_date date) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select run_row.daily_cap_micro_usd::text || ':'
      || run_row.reserved_micro_usd::text || ':' || run_row.cost_micro_usd::text || ':'
      || run_row.admitted_count::text || ':' || run_row.settled_count::text || ':'
      || run_row.lock_version::text
    from app.market_refresh_runs as run_row where run_row.run_date = %L$q$, p_date)), 'none')
$function$;
create function pg_temp.resn() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text
    from app.market_refresh_spend_reservations$q$)::integer
$function$;
-- A reservation: status, held, cost, whether the provider reported it.
create function pg_temp.resrow(p_key text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select reservation_row.status || ':'
      || reservation_row.reserved_micro_usd::text || ':'
      || coalesce(reservation_row.cost_micro_usd::text, '-') || ':'
      || coalesce(reservation_row.cost_reported::text, '-')
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.reserve_key = %L$q$, p_key))
$function$;
grant execute on all functions in schema pg_temp to public;

-- What a call holds, from each policy version.
select is(pg_temp.q($q$select pg_catalog.string_agg(
    coalesce(private.market_refresh_reserve_micro_usd(
      'a5000000-0000-4000-8000-000000000001', purpose.name)::text, 'none'), ',' order by purpose.name)
  from (values ('exa_company_lookup'), ('crustdata_backfill'), ('news_research'),
    ('anything_else')) as purpose(name)$q$),
  'none,600000,7000,500000',
  'version 1 holds 600,000 for a backfill (two credits at 300,000), 7,000 for a lookup and 500,000 for news, and nothing for a purpose it does not know');

-- Policy 3: a $0.40 day, so the cap is easy to reach. The first run row is created from it.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
  (id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
   profiles_per_company, companies_per_cycle, market_daily_cap_micro_usd,
   market_lookup_reserve_micro_usd, market_news_reserve_micro_usd,
   market_credit_price_micro_usd, market_backfill_reserve_credits)
  values (%L, 3, 'migration', 75000000, 500000000, 50, 15, 400000, 100000, 500000, 150000, 2)$q$,
  pg_temp.tid(93)));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    private.market_refresh_reserve_micro_usd(%L, purpose.name)::text, ',' order by purpose.name)
  from (values ('exa_company_lookup'), ('crustdata_backfill'), ('news_research'))
    as purpose(name)$q$, pg_temp.tid(93))), '300000,100000,500000',
  'version 3 holds 300,000 for a backfill, 100,000 for a lookup and 500,000 for news');

select is(pg_temp.runrow(pg_temp.today()), 'none', 'today has no run row yet');
select is(pg_temp.rsv('k1', 'news_research'), 'cap_reached:-:400000:false:false',
  'a first request that costs more than the whole day is refused with the cap as the room left');
select is(pg_temp.runrow(pg_temp.today()) || ':' || pg_temp.resn()::text, 'none:0',
  'and wrote no run row and no reservation');

select is(pg_temp.rsv('k2', 'crustdata_backfill', (select id from app.market_companies
  where exa_company_id = 'exa-d-role')), 'admitted:300000:100000:false:true',
  'a backfill is admitted at 300,000 under a cap of 400,000');
select is(pg_temp.runrow(pg_temp.today()), '400000:300000:0:1:0:1',
  'the day''s run row was created with the cap copied from the policy, holding the price');
select is(pg_temp.q($q$select (run_row.policy_version_id = '00000000-0000-4000-8000-000003400093')::text
  from app.market_refresh_runs as run_row
  where run_row.run_date = pg_catalog.date(pg_catalog.timezone('UTC',
    pg_catalog.transaction_timestamp()))$q$), 'true', 'and pinned to that policy version');
select is(pg_temp.resrow('k2'), 'reserved:300000:-:-', 'the reservation is held with no cost yet');
select is(pg_temp.q(pg_catalog.format($q$select reservation_row.purpose || ':'
    || (reservation_row.market_company_id = %L)::text
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.reserve_key = 'k2'$q$, (select id from app.market_companies
    where exa_company_id = 'exa-d-role'))), 'crustdata_backfill:true',
  'it names its purpose and its company');

select is(pg_temp.rsv('k3', 'exa_company_lookup'), 'admitted:100000:0:false:true',
  'a lookup that brings the day exactly to the cap is admitted');
select is(pg_temp.runrow(pg_temp.today()), '400000:400000:0:2:0:2', 'the room is spent');
select is(pg_temp.rsv('k4', 'exa_company_lookup'), 'cap_reached:-:0:false:false',
  'the next request is over the cap');
select is(pg_temp.runrow(pg_temp.today()) || ':' || pg_temp.resn()::text, '400000:400000:0:2:0:2:2',
  'and wrote nothing: the run row, with its lock version, and the two reservations are as they were');

select is(pg_temp.rsv('k2', 'crustdata_backfill', (select id from app.market_companies
  where exa_company_id = 'exa-d-role')), 'admitted:300000:0:true:true',
  'a repeat of a reservation''s key answers admitted again, as a replay');
select is(pg_temp.q(pg_catalog.format($q$select (reservation_row.id = %L)::text
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.reserve_key = 'k2'$q$, pg_temp.res('k2'))), 'true',
  'the replay answers the same reservation');
select is(pg_temp.runrow(pg_temp.today()) || ':' || pg_temp.resn()::text, '400000:400000:0:2:0:2:2',
  'and holds the price once');
select is(pg_temp.rsv('k2', 'news_research', (select id from app.market_companies
  where exa_company_id = 'exa-d-role')), 'invalid_request:-:-:false:false',
  'a key reused for another purpose is invalid');
select is(pg_temp.rsv('k2', 'crustdata_backfill'), 'invalid_request:-:-:false:false',
  'and so is one reused for another company');

select is(pg_temp.stl(pg_temp.res('k3'), 'settled', 90000, true), 'settled',
  'a settled call swaps its reserve for the cost the provider reported');
select is(pg_temp.runrow(pg_temp.today()), '400000:300000:90000:2:1:3',
  'the run row holds 300,000 and has spent 90,000');
select is(pg_temp.resrow('k3'), 'settled:100000:90000:true', 'the reservation says what it cost');
select is(pg_temp.rsv('k3', 'exa_company_lookup'), 'admitted:100000:10000:true:true',
  'a replay reports the room left: 400,000 less 90,000 spent and 300,000 held');
select is(pg_temp.rsv('k5', 'exa_company_lookup'), 'cap_reached:-:10000:false:false',
  'a lookup no longer fits');
select is(pg_temp.stl(pg_temp.res('k2'), 'not_sent', 0, false), 'not_sent',
  'a call that was never sent gives its reserve back');
select is(pg_temp.runrow(pg_temp.today()), '400000:0:90000:2:1:4',
  'the run row holds nothing and its cost is unchanged');
select is(pg_temp.resrow('k2'), 'not_sent:300000:0:false', 'the reservation costs nothing');
select is(pg_temp.rsv('k5', 'exa_company_lookup'), 'admitted:100000:210000:false:true',
  'and the lookup that did not fit now does');

select is(pg_temp.stl(pg_temp.res('k3'), 'settled', 5, true), 'unchanged',
  'a settled reservation answers unchanged');
select is(pg_temp.stl(pg_temp.res('k2'), 'settled', 5, true), 'unchanged',
  'so does one that was never sent');
select is(pg_temp.runrow(pg_temp.today()) || ':' || pg_temp.resrow('k3'),
  '400000:100000:90000:3:1:5:settled:100000:90000:true',
  'and neither wrote anything');
select is(pg_temp.stl(pg_temp.res('k5'), 'settled', 150000, true), 'settled',
  'a call that cost more than its reserve settles at the cost');
select is(pg_temp.runrow(pg_temp.today()), '400000:0:240000:3:2:6',
  'the run row records the real cost, which is above the reserve');
select is(pg_temp.resrow('k5'), 'settled:100000:150000:true', 'and so does the reservation');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_runs as run_row
  where run_row.reserved_micro_usd is distinct from coalesce((select pg_catalog.sum(
      reservation_row.reserved_micro_usd) from app.market_refresh_spend_reservations
      as reservation_row where reservation_row.run_id = run_row.id
        and reservation_row.status = 'reserved'), 0)
    or run_row.cost_micro_usd is distinct from coalesce((select pg_catalog.sum(
      reservation_row.cost_micro_usd) from app.market_refresh_spend_reservations
      as reservation_row where reservation_row.run_id = run_row.id
        and reservation_row.status <> 'reserved'), 0)
    or run_row.admitted_count is distinct from (select pg_catalog.count(*)
      from app.market_refresh_spend_reservations as reservation_row
      where reservation_row.run_id = run_row.id)
    or run_row.settled_count is distinct from (select pg_catalog.count(*)
      from app.market_refresh_spend_reservations as reservation_row
      where reservation_row.run_id = run_row.id and reservation_row.status = 'settled')$q$),
  '0', 'every run row holds exactly the sum of its reserved reservations and of its costs');

-- A later policy version changes neither the cap nor the prices of a day that has begun.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
  (id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
   profiles_per_company, companies_per_cycle, market_daily_cap_micro_usd)
  values (%L, 4, 'migration', 75000000, 500000000, 50, 15, 99000000)$q$, pg_temp.tid(94)));
select is(pg_temp.rsv('k6', 'exa_company_lookup'), 'admitted:100000:60000:false:true',
  'a lookup is held at the price of the day''s own policy version, not the newest');
select is(pg_temp.rsv('k7', 'exa_company_lookup'), 'cap_reached:-:60000:false:false',
  'and the day''s cap is still 400,000 although the newest policy would admit it');
select is(pg_temp.runrow(pg_temp.today()), '400000:100000:240000:4:2:7',
  'the run row is as that day began');

-- A call settled after midnight belongs to the day it was admitted.
select pg_temp.x($q$update app.market_refresh_runs set run_date = run_date - 1
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.runrow(pg_temp.today()), 'none', 'it is a new day with no run row');
select is(pg_temp.stl(pg_temp.res('k6'), 'settled', 100000, true), 'settled',
  'a call from yesterday settles');
select is(pg_temp.runrow(pg_temp.today() - 1) || ':' || pg_temp.runrow(pg_temp.today()),
  '400000:0:340000:4:3:8:none',
  'against yesterday''s run row, and no run row exists for today');
select is(pg_temp.rsv('k8', 'exa_company_lookup'), 'admitted:7000:98993000:false:true',
  'the first request of the new day creates its run row from the newest policy');
select is(pg_temp.runrow(pg_temp.today()), '99000000:7000:0:1:0:1',
  'with that policy''s cap, and holding the price');
select is(pg_temp.q($q$select (run_row.policy_version_id = '00000000-0000-4000-8000-000003400094')::text
  from app.market_refresh_runs as run_row
  where run_row.run_date = pg_catalog.date(pg_catalog.timezone('UTC',
    pg_catalog.transaction_timestamp()))$q$), 'true', 'pinned to the newest version');

-- The day's run row is one row however it is asked for.
select is(pg_temp.q($q$select ((select ensured.id from private.ensure_market_refresh_run(
      pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))) as ensured)
    = (select run_row.id from app.market_refresh_runs as run_row
      where run_row.run_date = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()))))::text$q$), 'true',
  'ensuring a day that has a run row returns it');

-- Every input that fails validation.
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.rsv(cases.key, cases.purpose,
    cases.company), ',' order by cases.label)
  from (values
    ('a_key_null', null, 'exa_company_lookup', null::uuid),
    ('b_key_empty', '', 'exa_company_lookup', null),
    ('c_key_201', pg_catalog.repeat('k', 201), 'exa_company_lookup', null),
    ('d_purpose_null', 'bad-1', null, null),
    ('e_purpose_other', 'bad-2', 'something_else', null),
    ('f_company_unknown', 'bad-3', 'exa_company_lookup', '00000000-0000-4000-8000-000000000999')
    ) as cases(label, key, purpose, company)),
  'a_key_null=invalid_request:-:-:false:false,b_key_empty=invalid_request:-:-:false:false,'
  || 'c_key_201=invalid_request:-:-:false:false,d_purpose_null=invalid_request:-:-:false:false,'
  || 'e_purpose_other=invalid_request:-:-:false:false,f_company_unknown=invalid_request:-:-:false:false',
  'a reserve with no key, an empty or too long key, no or an unknown purpose, or a company that does not exist is invalid');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.stl(cases.id, cases.outcome,
    cases.cost, cases.reported), ',' order by cases.label)
  from (values
    ('a_id_null', null::uuid, 'settled', 1::bigint, true),
    ('b_outcome_null', pg_temp.res('k8'), null, 1, true),
    ('c_outcome_other', pg_temp.res('k8'), 'unchanged', 1, true),
    ('d_cost_null', pg_temp.res('k8'), 'settled', null, true),
    ('e_cost_negative', pg_temp.res('k8'), 'settled', -1, true),
    ('f_cost_over', pg_temp.res('k8'), 'settled', 1000000001, true),
    ('g_reported_null', pg_temp.res('k8'), 'settled', 1, null),
    ('h_unsent_with_cost', pg_temp.res('k8'), 'not_sent', 1, false)
    ) as cases(label, id, outcome, cost, reported)),
  'a_id_null=invalid_request,b_outcome_null=invalid_request,c_outcome_other=invalid_request,'
  || 'd_cost_null=invalid_request,e_cost_negative=invalid_request,f_cost_over=invalid_request,'
  || 'g_reported_null=invalid_request,h_unsent_with_cost=invalid_request',
  'a settle with no reservation, no or an unknown outcome, a cost that is missing, negative or over a thousand dollars, no reported flag, or a cost on a call never sent is invalid');
select is(pg_temp.stl('00000000-0000-4000-8000-000000000998', 'settled', 1, true), 'not_found',
  'a settle of a reservation that does not exist is not found');
select is(pg_temp.runrow(pg_temp.today()) || ':' || pg_temp.resn()::text, '99000000:7000:0:1:0:1:5',
  'and none of those wrote anything');
select is(pg_temp.stl(pg_temp.res('k8'), 'settled', 6000, false), 'settled',
  'a crash''s late settle charges the estimate, flagged as not reported');
select is(pg_temp.resrow('k8') || ':' || pg_temp.runrow(pg_temp.today()),
  'settled:7000:6000:false:99000000:0:6000:1:1:2', 'on the day''s run row');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_refresh_runs as run_row
  where run_row.reserved_micro_usd is distinct from coalesce((select pg_catalog.sum(
      reservation_row.reserved_micro_usd) from app.market_refresh_spend_reservations
      as reservation_row where reservation_row.run_id = run_row.id
        and reservation_row.status = 'reserved'), 0)
    or run_row.cost_micro_usd is distinct from coalesce((select pg_catalog.sum(
      reservation_row.cost_micro_usd) from app.market_refresh_spend_reservations
      as reservation_row where reservation_row.run_id = run_row.id
        and reservation_row.status <> 'reserved'), 0)$q$),
  '0', 'and the ledger still adds up');

-- Who may call what.
set local role provena_web;
select throws_ok($q$select * from private.reserve_market_refresh_spend('web', 'exa_company_lookup', null)$q$,
  '42501', null, 'the web runtime cannot reserve');
select throws_ok($q$select * from private.settle_market_refresh_spend(
  '00000000-0000-4000-8000-000000000998', 'settled', 1, true)$q$,
  '42501', null, 'or settle');
select throws_ok($q$select * from private.settle_market_company_tracking(date '2030-01-01')$q$,
  '42501', null, 'or run the dormancy pass');
select throws_ok($q$select * from private.track_market_company('exa-web', 'Web', null, 'peer')$q$,
  '42501', null, 'or track a company');
reset role;
set local role provena_worker;
select throws_ok($q$select * from private.settle_market_company_tracking(date '2030-01-01')$q$,
  '42501', null, 'the worker runtime cannot run the dormancy pass either');
select throws_ok($q$select * from private.track_market_company('exa-worker', 'Worker', null, 'peer')$q$,
  '42501', null, 'or track a company directly');
select throws_ok($q$select * from app.market_refresh_runs$q$, '42501', null,
  'or read a market table');
reset role;

select * from finish();
rollback;
