-- PRO-656. Once a UTC day the market refresh asks a research model what happened to the
-- industries switched-on Roles recruit from and to the highest-scoring companies, and keeps each
-- event code could ground as a sourced, dated signal. The daily door queues at most the policy's
-- industry limit plus its top-company count of tasks, the worker doors reserve the call under the
-- day's cap before it is made, and the record door stores the kept events under each company's
-- lock, queues a strong event for an untracked company as a candidate and never keeps a name, a
-- title or a person. A call a crash left behind is charged its reserve and never sent again.
-- Every acceptance criterion of the ticket is one of the stories below.
begin;
select plan(263);

create temporary table nr_doors (signature text primary key, runtime_role text) on commit drop;
insert into nr_doors (signature, runtime_role) values
  ('private.enqueue_market_news_research(uuid)', 'provena_worker'),
  ('private.claim_market_news_research(uuid)', 'provena_worker'),
  ('private.begin_market_news_research(uuid, uuid)', 'provena_worker'),
  ('private.record_market_news_research(uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, integer, text, integer, integer, text, integer, text, bigint, text)', 'provena_worker'),
  ('private.begin_market_news_company_lookup(uuid, uuid, uuid, text)', 'provena_worker'),
  ('private.settle_market_news_company_lookup(uuid, text, text, text, text, bigint, boolean, text)', 'provena_worker'),
  ('private.release_market_news_research(uuid, uuid)', 'provena_worker'),
  ('private.complete_market_news_research(uuid, uuid, text)', 'provena_worker'),
  ('private.fail_market_news_research(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_market_news_research(uuid)', 'provena_worker'),
  ('private.market_news_detail_strength(text, text)', null),
  ('private.market_news_leader_role(text)', null),
  ('private.market_news_dedupe_key(text, text, date)', null),
  ('private.market_news_detail_takes_function(text)', null),
  ('private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)', null),
  ('private.market_news_drop_counts_are_valid(jsonb)', null),
  ('private.market_news_drop_counts_total(jsonb)', null),
  ('private.market_news_bump_drop_counts(jsonb, text, integer)', null),
  ('private.market_news_payload_item_is_valid(jsonb, text, date, date)', null),
  ('private.insert_market_news_signal(uuid, text, text, text, date, text, jsonb, uuid, integer)', null),
  ('private.end_market_news_job(uuid, text)', null),
  ('private.end_market_news_task(uuid, text, text)', null),
  ('private.interrupt_market_news_research(uuid)', null);
grant select on nr_doors to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.market_news_tasks'::pg_catalog.regclass,
    'app.market_news_company_candidates'::pg_catalog.regclass)
    and class_row.relrowsecurity), 2, 'both tables exist with row level security');
select is((select pg_catalog.string_agg(policy_row.tablename || ':' || policy_row.policyname
    || ':' || policy_row.roles::text, ',' order by policy_row.tablename)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_news_tasks', 'market_news_company_candidates')),
  'market_news_company_candidates:backup_select:{provena_backup},market_news_tasks:backup_select:{provena_backup}',
  'each has the backup read policy and no other');
select is((select pg_catalog.count(*)::integer
  from (values ('market_news_tasks'), ('market_news_company_candidates')) as named(table_name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || named.table_name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege on either');
select is((select pg_catalog.count(*)::integer
  from (values ('market_news_tasks'), ('market_news_company_candidates')) as named(table_name)
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || named.table_name, 'select')
    and not pg_catalog.has_table_privilege('provena_backup', 'app.' || named.table_name,
      'insert,update,delete')), 2, 'the backup role only reads them');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261123082723'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261123072852'
    and revision.revision <= '20261123082723'), 1,
  'and it is the only revision after the prompt seed up to its own');
select is((select pg_catalog.count(*)::integer
  from nr_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null), 23,
  'the ten worker doors and the thirteen helpers exist');
select is((select pg_catalog.count(*)::integer
  from nr_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the ten doors run only as the worker and the thirteen helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join nr_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  23, 'all twenty-three are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join nr_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.provolatile <> 'v'),
  'market_news_bump_drop_counts:i,market_news_dedupe_key:i,market_news_detail_strength:i,market_news_detail_takes_function:i,market_news_drop_counts_are_valid:i,market_news_drop_counts_total:i,market_news_leader_role:i,market_news_payload_item_is_valid:s,market_signal_rules_in_force:s',
  'the pure helpers are immutable, the payload check and the rules in force are stable and everything else may write');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.market_news_tasks'::pg_catalog.regclass,
          'app.market_news_company_candidates'::pg_catalog.regclass)
        or conname like 'autonomous_sourcing_policy_versions_market_news%'
        or conname like 'market_refresh_runs_news%'
        or conname like 'market_companies_listed_on%'
        or conname = 'job_runs_market_news_research_shape_check'
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in ('market_news_tasks',
        'market_news_company_candidates')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from nr_doors as door)) as named),
  62, 'the longest identifier this change adds is under the 63 character cut');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.market_news_tasks'::pg_catalog.regclass,
      'app.market_news_company_candidates'::pg_catalog.regclass)
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and attribute_row.attname ~ '(title|person|summary|headline|author|quote|body|content|description|text)'),
  0, 'neither table has a column that could hold a title, a person or free text');
select is((select pg_catalog.string_agg(attribute_row.attname, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.market_news_company_candidates'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and attribute_row.attname in ('name', 'domain')),
  'name,domain', 'a candidate holds the model''s company text in exactly two columns');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 345xxxx. A Role n has id 345(n*100). Every row of this test shares one
-- transaction timestamp, so a lease lapses by being set into the past and "today" never moves.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000034501');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000345' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

-- The prompt row as the migration seeds it or an activation leaves it: tests move it inside
-- this rolled-back transaction.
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
-- One number of the policy row, changed inside this rolled-back transaction.
create function pg_temp.policy(p_column text, p_value integer) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_policy_versions
    disable trigger autonomous_sourcing_policy_versions_immutable;
  execute pg_catalog.format('update app.autonomous_sourcing_policy_versions set %I = %s
    where version_number = 1', p_column, p_value);
  alter table app.autonomous_sourcing_policy_versions
    enable trigger autonomous_sourcing_policy_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.prompt(boolean), pg_temp.policy(text, integer) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000034501', 'nr-active@example.test',
    'Active Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Nr Alpha', 'nr-alpha', 'nralpha.example.test', pg_temp.tid(11));
reset role;

-- A Role with an approved Role Brain and a switched-on settings row written directly.
create function pg_temp.mk_role(p_n integer) returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Nr Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id)
  values (new_version_id, new_brain_id, 1, 'human_edit', 1,
    'nr-fixture-' || p_n::text, '{}'::jsonb, pg_temp.tid(11));
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer) to public;
set local role provena_migrator;
select pg_temp.mk_role(1);
select pg_temp.mk_role(2);
select pg_temp.mk_role(3);
reset role;

-- A market company, written directly: the tracking doors are another suite.
create function pg_temp.mc(p_exa text, p_status text default 'tracked',
  p_industries text[] default '{}', p_score integer default null,
  p_scored_on date default null, p_name text default null, p_domain text default null)
returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (exa_company_id, name,
      domain, entry_reason, tracking_status, quiet_since, industries, openness_score,
      openness_scored_on, openness_policy_version_id, openness_rule_version)
    values (%L, %L, %L, 'role_target', %L, %L, %L::text[], %L::integer,
      case when %L::integer is not null then coalesce(%L::date, current_date) end,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end)$q$,
    p_exa, coalesce(p_name, 'Name of ' || p_exa), p_domain, p_status,
    case when p_status = 'dormant' then pg_temp.today() - 50 end, p_industries,
    p_score, p_score, p_scored_on, p_score, p_score));
end
$function$;
create function pg_temp.mid(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;
-- A company a Role lists and Exa confirmed, so the Role points at it.
create function pg_temp.point(p_role integer, p_exa text) returns void language plpgsql
as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies
      (role_id, provider, provider_company_id, name, source_group, status)
    values (%L, 'exa', %L, %L, 'recommended', 'queued')$q$,
    pg_temp.tid(p_role * 100), p_exa, 'Name of ' || p_exa));
end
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
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- The policy row, the run row and the market company
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname || ':'
    || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'market_news_%' and attribute_row.attnotnull
    and attribute_row.attname <> 'market_news_reserve_micro_usd'),
  'market_news_confirmations_per_task:smallint:5,market_news_dedupe_days:smallint:14,market_news_industry_limit:smallint:10,market_news_lookback_days:smallint:90',
  'the four news numbers are not null columns with their defaults');
select is((select pg_catalog.jsonb_build_object(
    'industries', policy_row.market_news_industry_limit,
    'lookback', policy_row.market_news_lookback_days,
    'dedupe', policy_row.market_news_dedupe_days,
    'confirmations', policy_row.market_news_confirmations_per_task,
    'versions', (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions))
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.version_number = 1),
  '{"dedupe": 14, "lookback": 90, "versions": 1, "industries": 10, "confirmations": 5}'::jsonb,
  'version 1 reads 10 industries, 90 days, 14 days and 5 confirmations with no update and no new version');

create function pg_temp.pol(p_column text, p_value text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    (version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
     profiles_per_company, companies_per_cycle, %I) values (90, 'migration', 1, 1, 1, 1, %s)$q$,
    p_column, p_value))
$function$;
grant execute on function pg_temp.pol(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.pol(cases.col, cases.val),
    ',' order by cases.label collate "C")
  from (values
    ('industries_m1', 'market_news_industry_limit', '-1'),
    ('industries0', 'market_news_industry_limit', '0'),
    ('industries100', 'market_news_industry_limit', '100'),
    ('industries101', 'market_news_industry_limit', '101'),
    ('lookback0', 'market_news_lookback_days', '0'),
    ('lookback1', 'market_news_lookback_days', '1'),
    ('lookback730', 'market_news_lookback_days', '730'),
    ('lookback731', 'market_news_lookback_days', '731'),
    ('dedupe_m1', 'market_news_dedupe_days', '-1'),
    ('dedupe0', 'market_news_dedupe_days', '0'),
    ('dedupe90', 'market_news_dedupe_days', '90'),
    ('dedupe91', 'market_news_dedupe_days', '91'),
    ('confirm_m1', 'market_news_confirmations_per_task', '-1'),
    ('confirm0', 'market_news_confirmations_per_task', '0'),
    ('confirm20', 'market_news_confirmations_per_task', '20'),
    ('confirm21', 'market_news_confirmations_per_task', '21')) as cases(label, col, val)),
  'confirm0=ok,confirm20=ok,'
  || 'confirm21=autonomous_sourcing_policy_versions_market_news_confirm_check,'
  || 'confirm_m1=autonomous_sourcing_policy_versions_market_news_confirm_check,'
  || 'dedupe0=ok,dedupe90=ok,'
  || 'dedupe91=autonomous_sourcing_policy_versions_market_news_dedupe_check,'
  || 'dedupe_m1=autonomous_sourcing_policy_versions_market_news_dedupe_check,'
  || 'industries0=ok,industries100=ok,'
  || 'industries101=autonomous_sourcing_policy_versions_market_news_industry_check,'
  || 'industries_m1=autonomous_sourcing_policy_versions_market_news_industry_check,'
  || 'lookback0=autonomous_sourcing_policy_versions_market_news_lookback_check,lookback1=ok,'
  || 'lookback730=ok,'
  || 'lookback731=autonomous_sourcing_policy_versions_market_news_lookback_check',
  'each news number refuses a value outside its range and accepts the bounds');

create function pg_temp.run_insert(p_columns text, p_values text) returns text language sql
as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_refresh_runs (run_date,
      policy_version_id, daily_cap_micro_usd, %s) values (current_date,
      'a5000000-0000-4000-8000-000000000001', 1, %s)$q$, p_columns, p_values))
$function$;
grant execute on function pg_temp.run_insert(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.run_insert(cases.col,
      cases.val), ',' order by cases.label collate "C")
  from (values
    ('a_queued', 'news_enqueued_at, news_enqueue_outcome, news_industry_tasks, news_company_tasks',
      $v$now(), 'queued', 3, 4$v$),
    ('b_prompt', 'news_enqueued_at, news_enqueue_outcome',
      $v$now(), 'prompt_unavailable'$v$),
    ('c_nothing', 'news_enqueued_at, news_enqueue_outcome',
      $v$now(), 'nothing_to_research'$v$),
    ('d_outcome', 'news_enqueued_at, news_enqueue_outcome', $v$now(), 'other'$v$),
    ('e_stamp_alone', 'news_enqueued_at', $v$now()$v$),
    ('f_outcome_alone', 'news_enqueue_outcome', $v$'queued'$v$),
    ('g_counts_without_queue', 'news_enqueued_at, news_enqueue_outcome, news_industry_tasks',
      $v$now(), 'prompt_unavailable', 1$v$),
    ('h_counts_unstamped', 'news_company_tasks', $v$1$v$),
    ('i_negative', 'news_enqueued_at, news_enqueue_outcome, news_industry_tasks',
      $v$now(), 'queued', -1$v$)) as cases(label, col, val)),
  'a_queued=ok,b_prompt=ok,c_nothing=ok,d_outcome=market_refresh_runs_news_outcome_check,'
  || 'e_stamp_alone=market_refresh_runs_news_enqueued_check,'
  || 'f_outcome_alone=market_refresh_runs_news_enqueued_check,'
  || 'g_counts_without_queue=market_refresh_runs_news_enqueued_check,'
  || 'h_counts_unstamped=market_refresh_runs_news_enqueued_check,'
  || 'i_negative=market_refresh_runs_news_enqueued_check',
  'each news column of a run row refuses what it names and accepts what it allows');

create function pg_temp.listed(p_cols text, p_vals text) returns text language sql
as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_companies (exa_company_id,
      name, entry_reason, %s) values ('exa-listed', 'Listed', 'role_target', %s)$q$,
    p_cols, p_vals))
$function$;
grant execute on function pg_temp.listed(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.listed(cases.col, cases.val),
    ',' order by cases.label collate "C")
  from (values
    ('a_url_no_run', 'listed_on_origin, listed_on, listed_on_source_url, listed_on_ai_run_id',
      $v$'news', date '2026-01-01', 'https://news.example.test/listed', null$v$),
    ('b_day_no_origin', 'listed_on', $v$date '2026-01-01'$v$),
    ('c_url_alone', 'listed_on_origin, listed_on, listed_on_source_url',
      $v$'news', date '2026-01-01', 'https://news.example.test/listed'$v$),
    ('d_without_day', 'listed_on_origin, listed_on_source_url, listed_on_ai_run_id',
      $v$'news', 'https://news.example.test/listed', '00000000-0000-4000-8000-000000000999'$v$),
    ('e_http', 'listed_on_origin, listed_on, listed_on_source_url, listed_on_ai_run_id',
      $v$'news', date '2026-01-01', 'http://news.example.test/listed', '00000000-0000-4000-8000-000000000999'$v$),
    ('f_long', 'listed_on_origin, listed_on, listed_on_source_url, listed_on_ai_run_id',
      $v$'news', date '2026-01-01', 'https://' || repeat('a', 2041), '00000000-0000-4000-8000-000000000999'$v$),
    ('g_unknown_run', 'listed_on_origin, listed_on, listed_on_source_url, listed_on_ai_run_id',
      $v$'news', date '2026-01-01', 'https://news.example.test/listed', '00000000-0000-4000-8000-000000000999'$v$),
    ('h_member_day_only', 'listed_on_origin, listed_on, listed_on_set_by_member_id, listed_on_set_at',
      $v$'member', date '2026-01-01', '00000000-0000-4000-8000-000003450011', now()$v$))
    as cases(label, col, val)),
  'a_url_no_run=market_companies_listed_on_origin_check,'
  || 'b_day_no_origin=market_companies_listed_on_origin_check,'
  || 'c_url_alone=market_companies_listed_on_origin_check,'
  || 'd_without_day=market_companies_listed_on_origin_check,'
  || 'e_http=market_companies_listed_on_origin_check,'
  || 'f_long=market_companies_listed_on_origin_check,'
  || 'g_unknown_run=market_companies_listed_on_ai_run_fkey,'
  || 'h_member_day_only=ok',
  'a news day has its https page of at most 2,048 characters and a run that exists, and no day or page stands without its origin; a Member''s day needs no page and no run');


-- ---------------------------------------------------------------------------
-- The tables' own checks. Each undone change violates exactly one.
-- ---------------------------------------------------------------------------

-- A task for a company, with the run row, job, AI run and reservation it points at, written
-- with the given columns and values, which may name the variables company_id, run_id, job_id,
-- ai_run_id, reservation_id and task_id. A second task of the day is written when asked, on
-- another job, to see what two share. Reports the violated constraint or ok and undoes it.
create function pg_temp.tki(p_cols text, p_vals text, p_second_cols text default null,
  p_second_vals text default null) returns text language plpgsql as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      job_id uuid := pg_catalog.gen_random_uuid();
      job_two uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      outbox_two uuid := pg_catalog.gen_random_uuid();
      ai_run_id uuid := pg_catalog.gen_random_uuid();
      ai_run_two uuid := pg_catalog.gen_random_uuid();
      reservation_id uuid := pg_catalog.gen_random_uuid();
      reservation_two uuid := pg_catalog.gen_random_uuid();
      task_id uuid := pg_catalog.gen_random_uuid();
      task_two uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason)
      values (company_id, 'tki-' || company_id::text, 'Tki', 'role_target');
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_news_task', task_id, 'provena/market-news.research.requested.v1',
        '{}'::jsonb, 1, 'tki-1:' || outbox_id::text, pg_catalog.gen_random_uuid()),
        (outbox_two, 'market_news_task', task_two, 'provena/market-news.research.requested.v1',
        '{}'::jsonb, 1, 'tki-2:' || outbox_two::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
        refresh_bucket)
      values (job_id, 'research-market-news-v1', 'bulk', 'market_news_task', task_id, 'pending',
        1, 'tki-1:' || job_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_id,
        date '2020-01-01'),
        (job_two, 'research-market-news-v1', 'bulk', 'market_news_task', task_two, 'pending',
        1, 'tki-2:' || job_two::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_two,
        date '2020-01-01');
      insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
        idempotency_key, input_manifest_json)
      values (ai_run_id, 'market_news_research', 'aa000000-0000-4000-8000-000000000002',
        'openai', 'gpt-6-sol', 'processing', 'tki-1:' || ai_run_id::text, '{}'::jsonb),
        (ai_run_two, 'market_news_research', 'aa000000-0000-4000-8000-000000000002',
        'openai', 'gpt-6-sol', 'processing', 'tki-2:' || ai_run_two::text, '{}'::jsonb);
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (reservation_id, run_id, 'news_research', 'tki-1:' || reservation_id::text,
        company_id, 500000),
        (reservation_two, run_id, 'news_research', 'tki-2:' || reservation_two::text,
        company_id, 500000);
      insert into app.market_news_tasks (%s) values (%s);
      if %L::text is not null then
        insert into app.market_news_tasks (%s) values (%s);
      end if;
    end
    $d$$q$, p_cols, p_vals, p_second_cols,
    coalesce(p_second_cols, 'id'), coalesce(p_second_vals, 'task_id')));
end
$function$;
grant execute on function pg_temp.tki(text, text, text, text) to public;

-- The columns every task here shares, and a company task's own values.
create function pg_temp.tkc() returns text language sql as $function$
  select 'id, run_id, research_on, job_run_id, scope, subject_key, market_company_id, selection_rank'
$function$;
create function pg_temp.tkv(p_n integer default 1) returns text language sql as $function$
  select pg_catalog.format($v$%s, run_id, date '2020-01-01', %s, 'company',
    'company:' || company_id::text, company_id, %s$v$,
    case when p_n = 2 then 'task_two' else 'task_id' end,
    case when p_n = 2 then 'job_two' else 'job_id' end, p_n)
$function$;
grant execute on function pg_temp.tkc(), pg_temp.tkv(integer) to public;

select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.tki(cases.cols, cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_company', pg_temp.tkc(), pg_temp.tkv()),
    ('b_industry', 'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'industry', 'industry:saas', 'SaaS', 1$v$),
    ('c_scope', 'id, run_id, research_on, job_run_id, scope, subject_key, market_company_id, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'other', 'company:' || company_id::text, company_id, 1$v$),
    ('d_industry_with_company', 'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, market_company_id, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'industry', 'industry:saas', 'SaaS', company_id, 1$v$),
    ('e_industry_without_label', 'id, run_id, research_on, job_run_id, scope, subject_key, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'industry', 'industry:saas', 1$v$),
    ('f_industry_key', 'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'industry', 'company:saas', 'SaaS', 1$v$),
    ('g_company_key', pg_temp.tkc(),
      $v$task_id, run_id, date '2020-01-01', job_id, 'company', 'company:other', company_id, 1$v$),
    ('h_company_with_label', pg_temp.tkc() || ', industry_label',
      pg_temp.tkv() || $v$, 'SaaS'$v$),
    ('i_company_without_company', 'id, run_id, research_on, job_run_id, scope, subject_key, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'company', 'company:x', 1$v$),
    ('j_key_221', 'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank',
      $v$task_id, run_id, date '2020-01-01', job_id, 'industry', 'industry:' || repeat('k', 212), 'SaaS', 1$v$),
    ('k_rank0', pg_temp.tkc(), pg_temp.tkv(0)),
    ('l_rank601', pg_temp.tkc(), pg_temp.tkv(601)),
    ('m_rank600', pg_temp.tkc(), pg_temp.tkv(600))) as cases(label, cols, vals)),
  'a_company=ok,b_industry=ok,'
  || 'c_scope=market_news_tasks_scope_check,'
  || 'd_industry_with_company=market_news_tasks_subject_check,'
  || 'e_industry_without_label=market_news_tasks_subject_check,'
  || 'f_industry_key=market_news_tasks_subject_check,'
  || 'g_company_key=market_news_tasks_subject_check,'
  || 'h_company_with_label=market_news_tasks_subject_check,'
  || 'i_company_without_company=market_news_tasks_subject_check,'
  || 'j_key_221=market_news_tasks_subject_check,'
  || 'k_rank0=market_news_tasks_rank_check,l_rank601=market_news_tasks_rank_check,m_rank600=ok',
  'a task is an industry or a company with a subject key that says which, and ranks from 1 to 600');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.tki(
      pg_temp.tkc() || ', ' || cases.cols, pg_temp.tkv() || ', ' || cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_researching', 'status, prompt_version_id, ai_run_id, reservation_id',
      $v$'researching', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('b_confirming', 'status, prompt_version_id, ai_run_id, reservation_id',
      $v$'confirming', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('c_recorded', 'status, result_code, prompt_version_id, ai_run_id, reservation_id',
      $v$'recorded', 'recorded', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('d_failed_without_call', 'status, result_code', $v$'failed', 'prompt_unavailable'$v$),
    ('e_failed_with_call', 'status, result_code, prompt_version_id, ai_run_id, reservation_id',
      $v$'failed', 'provider_refused', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('f_cap', 'status, result_code', $v$'cap_reached', 'cap_reached'$v$),
    ('g_expired', 'status, result_code', $v$'expired', 'expired'$v$),
    ('h_interrupted', 'status, result_code, prompt_version_id, ai_run_id, reservation_id',
      $v$'interrupted', 'research_interrupted', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('i_dead_lettered', 'status, result_code', $v$'dead_lettered', 'retries_exhausted'$v$),
    ('j_unknown_status', 'status, result_code', $v$'gone', null$v$),
    ('k_queued_with_code', 'result_code', $v$'recorded'$v$),
    ('l_researching_without_run', 'status', $v$'researching'$v$),
    ('m_recorded_without_code', 'status, prompt_version_id, ai_run_id, reservation_id',
      $v$'recorded', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('n_failed_code', 'status, result_code', $v$'failed', 'cap_reached'$v$),
    ('o_cap_with_run', 'status, result_code, prompt_version_id, ai_run_id, reservation_id',
      $v$'cap_reached', 'cap_reached', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$),
    ('p_dead_wrong_code', 'status, result_code', $v$'dead_lettered', 'expired'$v$),
    ('q_run_without_prompt', 'ai_run_id, reservation_id', $v$ai_run_id, reservation_id$v$),
    ('r_prompt_alone', 'prompt_version_id', $v$'aa000000-0000-4000-8000-000000000002'$v$)) as cases(label, cols, vals)),
  'a_researching=ok,b_confirming=ok,c_recorded=ok,d_failed_without_call=ok,e_failed_with_call=ok,'
  || 'f_cap=ok,g_expired=ok,h_interrupted=ok,i_dead_lettered=ok,'
  || 'j_unknown_status=market_news_tasks_result_check,'
  || 'k_queued_with_code=market_news_tasks_result_check,'
  || 'l_researching_without_run=market_news_tasks_result_check,'
  || 'm_recorded_without_code=market_news_tasks_result_check,'
  || 'n_failed_code=market_news_tasks_result_check,'
  || 'o_cap_with_run=market_news_tasks_result_check,'
  || 'p_dead_wrong_code=market_news_tasks_result_check,'
  || 'q_run_without_prompt=market_news_tasks_links_check,'
  || 'r_prompt_alone=market_news_tasks_links_check',
  'a task''s status, result code and links agree: a call is on every state after the begin and on none before it');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.tki(
      pg_temp.tkc() || ', ' || cases.cols, pg_temp.tkv() || ', ' || cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_events20', 'events_returned', '20'),
    ('b_events21', 'events_returned', '21'),
    ('c_signals21', 'events_returned, signals_inserted', '20, 21'),
    ('d_duplicates_negative', 'duplicates', '-1'),
    ('e_candidates21', 'candidates_queued', '21'),
    ('f_listed21', 'listed_recorded', '21'),
    ('g_lock', 'lock_version', '-1'),
    ('h_drops_within', 'events_returned, drop_counts_json',
      $v$3, '{"company_not_tracked":0,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":1,"duplicate":0,"kind_unknown":2,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb$v$),
    ('i_drops_over', 'events_returned, drop_counts_json',
      $v$2, '{"company_not_tracked":0,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":1,"duplicate":0,"kind_unknown":2,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb$v$),
    ('j_drops_missing_key', 'drop_counts_json',
      $v$'{"company_not_tracked":0}'::jsonb$v$),
    ('k_drops_extra_key', 'drop_counts_json',
      $v$'{"company_not_tracked":0,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":0,"duplicate":0,"kind_unknown":0,"personal_data":0,"source_invalid":0,"source_not_returned":0,"other":0}'::jsonb$v$),
    ('l_drops_text', 'drop_counts_json',
      $v$'{"company_not_tracked":"0","company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":0,"duplicate":0,"kind_unknown":0,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb$v$),
    ('m_drops_fraction', 'drop_counts_json',
      $v$'{"company_not_tracked":0.5,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":0,"duplicate":0,"kind_unknown":0,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb$v$),
    ('n_drops_21', 'events_returned, drop_counts_json',
      $v$20, '{"company_not_tracked":21,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":0,"duplicate":0,"kind_unknown":0,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb$v$),
    ('o_drops_not_object', 'drop_counts_json', $v$'[]'::jsonb$v$)) as cases(label, cols, vals)),
  'a_events20=ok,b_events21=market_news_tasks_counts_check,c_signals21=market_news_tasks_counts_check,'
  || 'd_duplicates_negative=market_news_tasks_counts_check,'
  || 'e_candidates21=market_news_tasks_counts_check,f_listed21=market_news_tasks_counts_check,'
  || 'g_lock=market_news_tasks_lock_version_check,h_drops_within=ok,'
  || 'i_drops_over=market_news_tasks_drop_counts_check,'
  || 'j_drops_missing_key=market_news_tasks_drop_counts_check,'
  || 'k_drops_extra_key=market_news_tasks_drop_counts_check,'
  || 'l_drops_text=market_news_tasks_drop_counts_check,'
  || 'm_drops_fraction=market_news_tasks_drop_counts_check,'
  || 'n_drops_21=market_news_tasks_drop_counts_check,'
  || 'o_drops_not_object=market_news_tasks_drop_counts_check',
  'a task''s counts are whole numbers to 20 and its drop counts hold exactly the fourteen reasons, never more than the events returned');
select is(pg_temp.tki(pg_temp.tkc(), pg_temp.tkv(1), pg_temp.tkc(), pg_temp.tkv(2)),
  'market_news_tasks_subject_day_key',
  'a company is researched once a day: the subject and the day are unique');
select is(pg_temp.tki(pg_temp.tkc(), pg_temp.tkv(1),
    'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank',
    $v$task_two, run_id, date '2020-01-01', job_id, 'industry', 'industry:saas', 'SaaS', 2$v$),
  'market_news_tasks_job_run_key', 'a job run belongs to one task');
select is(pg_temp.tki(pg_temp.tkc() || ', status, prompt_version_id, ai_run_id, reservation_id',
    pg_temp.tkv(1) || $v$, 'researching', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$,
    'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank, status, prompt_version_id, ai_run_id, reservation_id',
    $v$task_two, run_id, date '2020-01-01', job_two, 'industry', 'industry:saas', 'SaaS', 2, 'researching', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_two$v$),
  'market_news_tasks_ai_run_key', 'an AI run belongs to one task');
select is(pg_temp.tki(pg_temp.tkc() || ', status, prompt_version_id, ai_run_id, reservation_id',
    pg_temp.tkv(1) || $v$, 'researching', 'aa000000-0000-4000-8000-000000000002', ai_run_id, reservation_id$v$,
    'id, run_id, research_on, job_run_id, scope, subject_key, industry_label, selection_rank, status, prompt_version_id, ai_run_id, reservation_id',
    $v$task_two, run_id, date '2020-01-01', job_two, 'industry', 'industry:saas', 'SaaS', 2, 'researching', 'aa000000-0000-4000-8000-000000000002', ai_run_two, reservation_id$v$),
  'market_news_tasks_reservation_key', 'a reservation belongs to one task');

-- A candidate of a task that is confirming, with what it points at: the task's company
-- (company_id) with a news signal (signal_id) and a second company with its own signal
-- (other_company_id, other_signal_id), the reservations (cand_reservation, other_reservation) and
-- the task. A second candidate of the same task is written when asked. Reports the violated
-- constraint or ok and undoes it.
create function pg_temp.cdi(p_cols text, p_vals text, p_second_cols text default null,
  p_second_vals text default null) returns text language plpgsql as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare
      company_id uuid := pg_catalog.gen_random_uuid();
      other_company_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      job_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      ai_run_id uuid := pg_catalog.gen_random_uuid();
      reservation_id uuid := pg_catalog.gen_random_uuid();
      cand_reservation uuid := pg_catalog.gen_random_uuid();
      other_reservation uuid := pg_catalog.gen_random_uuid();
      task_id uuid := pg_catalog.gen_random_uuid();
      signal_id uuid := pg_catalog.gen_random_uuid();
      other_signal_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_companies (id, exa_company_id, name, entry_reason)
      values (company_id, 'cdi-' || company_id::text, 'Cdi', 'role_target'),
        (other_company_id, 'cdi-' || other_company_id::text, 'Cdi two', 'role_target');
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      returning id into run_id;
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_news_task', task_id, 'provena/market-news.research.requested.v1',
        '{}'::jsonb, 1, 'cdi:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
        refresh_bucket)
      values (job_id, 'research-market-news-v1', 'bulk', 'market_news_task', task_id, 'pending',
        1, 'cdi:' || job_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), outbox_id,
        date '2020-01-01');
      insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
        idempotency_key, input_manifest_json)
      values (ai_run_id, 'market_news_research', 'aa000000-0000-4000-8000-000000000002',
        'openai', 'gpt-6-sol', 'processing', 'cdi:' || ai_run_id::text, '{}'::jsonb);
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (reservation_id, run_id, 'news_research', 'cdi-1:' || reservation_id::text,
        company_id, 500000),
        (cand_reservation, run_id, 'exa_company_lookup', 'cdi-2:' || cand_reservation::text,
        null, 7000),
        (other_reservation, run_id, 'exa_company_lookup', 'cdi-3:' || other_reservation::text,
        null, 7000);
      insert into app.market_news_tasks (id, run_id, research_on, job_run_id, scope, subject_key,
        market_company_id, selection_rank, status, prompt_version_id, ai_run_id, reservation_id)
      values (task_id, run_id, date '2020-01-01', job_id, 'company', 'company:' || company_id::text,
        company_id, 1, 'confirming', 'aa000000-0000-4000-8000-000000000002', ai_run_id,
        reservation_id);
      insert into app.market_signals (id, market_company_id, kind, origin, strength, occurred_on,
        source_url, ai_run_id, dedupe_key)
      values (signal_id, company_id, 'layoffs', 'news_research', 'high', current_date - 5,
        'https://news.example.test/a', ai_run_id, 'news:layoffs:cdi'),
        (other_signal_id, other_company_id, 'layoffs', 'news_research', 'high', current_date - 5,
        'https://news.example.test/a', ai_run_id, 'news:layoffs:cdi');
      insert into app.market_news_company_candidates (task_id, %s)
      values (task_id, %s);
      if %L::text is not null then
        insert into app.market_news_company_candidates (task_id, %s)
        values (task_id, %s);
      end if;
    end
    $d$$q$, p_cols, p_vals, p_second_cols, coalesce(p_second_cols, 'kind'),
    coalesce(p_second_vals, '''layoffs''')));
end
$function$;
grant execute on function pg_temp.cdi(text, text, text, text) to public;

-- The columns every candidate here shares: a layoff of the highest strength reported five days ago.
create function pg_temp.cdx(p_cols text, p_vals text, p_second_cols text default null,
  p_second_vals text default null) returns text language sql as $function$
  select pg_temp.cdi(
    case when pg_catalog.strpos(p_cols, 'ordinal') > 0 then '' else 'ordinal, ' end
      || 'kind, detail, strength, occurred_on, source_url, publisher, ' || p_cols,
    case when pg_catalog.strpos(p_cols, 'ordinal') > 0 then '' else '1, ' end
      || $v$'layoffs', 'scale_major', 'high', current_date - 5, 'https://news.example.test/a',
      'news.example.test', $v$ || p_vals,
    case when p_second_cols is null then null
      else case when pg_catalog.strpos(p_second_cols, 'ordinal') > 0 then '' else 'ordinal, ' end
        || 'kind, detail, strength, occurred_on, source_url, publisher, ' || p_second_cols end,
    case when p_second_cols is null then null
      else case when pg_catalog.strpos(p_second_cols, 'ordinal') > 0 then '' else '2, ' end
        || $v$'layoffs', 'scale_major', 'high', current_date - 5,
        'https://news.example.test/a', 'news.example.test', $v$ || p_second_vals end)
$function$;
grant execute on function pg_temp.cdx(text, text, text, text) to public;

select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.cdx(cases.cols, cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_pending', 'name, domain', $v$'Acme Corp', 'acme.example.test'$v$),
    ('b_pending_without_domain', 'name', $v$'Acme Corp'$v$),
    ('c_dispatching', 'status, name, reservation_id, dispatched_at',
      $v$'dispatching', 'Acme Corp', cand_reservation, now()$v$),
    ('d_pending_without_name', 'status', $v$'pending'$v$),
    ('e_settled_with_name', 'status, name, settled_at', $v$'not_sent', 'Acme Corp', now()$v$),
    ('f_name_blank', 'name', $v$'   '$v$),
    ('g_name_201', 'name', $v$repeat('n', 201)$v$),
    ('h_name_200', 'name', $v$repeat('n', 200)$v$),
    ('i_name_control', 'name', $v$'Acme' || chr(10) || 'Corp'$v$),
    ('j_domain_when_settled', 'status, domain, settled_at', $v$'not_sent', 'acme.example.test', now()$v$),
    ('k_domain_254', 'name, domain', $v$'Acme', repeat('d', 254)$v$),
    ('l_domain_blank', 'name, domain', $v$'Acme', '  '$v$)) as cases(label, cols, vals)),
  'a_pending=ok,b_pending_without_domain=ok,c_dispatching=ok,'
  || 'd_pending_without_name=market_news_company_candidates_text_check,'
  || 'e_settled_with_name=market_news_company_candidates_text_check,'
  || 'f_name_blank=market_news_company_candidates_text_check,'
  || 'g_name_201=market_news_company_candidates_text_check,h_name_200=ok,'
  || 'i_name_control=market_news_company_candidates_text_check,'
  || 'j_domain_when_settled=market_news_company_candidates_text_check,'
  || 'k_domain_254=market_news_company_candidates_text_check,'
  || 'l_domain_blank=market_news_company_candidates_text_check',
  'a candidate holds the model''s name exactly while it is pending or dispatching, and its domain only then');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.cdi(
      'ordinal, name, kind, detail, strength, occurred_on, source_url, publisher',
      '1, ' || cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_acquired', $v$'Acme', 'acquired', 'deal_completed', 'high', current_date - 5, 'https://news.example.test/a', 'news.example.test'$v$),
    ('b_detail_of_another_kind', $v$'Acme', 'acquired', 'scale_major', 'high', current_date - 5, 'https://news.example.test/a', 'news.example.test'$v$),
    ('c_strength_other', $v$'Acme', 'acquired', 'deal_completed', 'low', current_date - 5, 'https://news.example.test/a', 'news.example.test'$v$),
    ('d_data_rule_kind', $v$'Acme', 'stalled_funding', 'scale_major', 'high', current_date - 5, 'https://news.example.test/a', 'news.example.test'$v$),
    ('e_listing', $v$'Acme', 'company_listed', 'listing', 'high', current_date - 5, 'https://news.example.test/a', 'news.example.test'$v$),
    ('f_future', $v$'Acme', 'layoffs', 'scale_major', 'high', current_date + 1, 'https://news.example.test/a', 'news.example.test'$v$),
    ('g_ancient', $v$'Acme', 'layoffs', 'scale_major', 'high', date '1989-12-31', 'https://news.example.test/a', 'news.example.test'$v$),
    ('h_http', $v$'Acme', 'layoffs', 'scale_major', 'high', current_date - 5, 'http://news.example.test/a', 'news.example.test'$v$),
    ('i_long_url', $v$'Acme', 'layoffs', 'scale_major', 'high', current_date - 5, 'https://' || repeat('a', 2041), 'news.example.test'$v$),
    ('j_no_publisher', $v$'Acme', 'layoffs', 'scale_major', 'high', current_date - 5, 'https://news.example.test/a', ''$v$),
    ('k_publisher_254', $v$'Acme', 'layoffs', 'scale_major', 'high', current_date - 5, 'https://news.example.test/a', repeat('p', 254)$v$)) as cases(label, vals)),
  'a_acquired=ok,'
  || 'b_detail_of_another_kind=market_news_company_candidates_event_check,'
  || 'c_strength_other=market_news_company_candidates_event_check,'
  || 'd_data_rule_kind=market_news_company_candidates_event_check,'
  || 'e_listing=market_news_company_candidates_event_check,'
  || 'f_future=market_news_company_candidates_event_check,'
  || 'g_ancient=market_news_company_candidates_event_check,'
  || 'h_http=market_news_company_candidates_event_check,'
  || 'i_long_url=market_news_company_candidates_event_check,'
  || 'j_no_publisher=market_news_company_candidates_event_check,'
  || 'k_publisher_254=market_news_company_candidates_event_check',
  'a candidate''s event is one of the seven kinds with a detail of its kind and the strength code maps it to, a day not in the future and an https page');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.cdx(cases.cols, cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_confirmed', 'status, exa_company_id, market_company_id, market_signal_id, reservation_id, dispatched_at, settled_at, cost_micro_usd, cost_reported',
      $v$'confirmed', 'exa-1', company_id, signal_id, cand_reservation, now(), now(), 7000, true$v$),
    ('b_confirmed_without_signal', 'status, exa_company_id, market_company_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', 'exa-1', company_id, cand_reservation, now(), now()$v$),
    ('c_confirmed_without_exa', 'status, market_company_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', company_id, cand_reservation, now(), now()$v$),
    ('d_confirmed_without_company', 'status, exa_company_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', 'exa-1', cand_reservation, now(), now()$v$),
    ('e_exa_blank', 'status, exa_company_id, market_company_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', '  ', company_id, cand_reservation, now(), now()$v$),
    ('f_exa_65', 'status, exa_company_id, market_company_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', repeat('x', 65), company_id, cand_reservation, now(), now()$v$),
    ('g_unconfirmed_with_company', 'status, market_company_id, reservation_id, dispatched_at, settled_at',
      $v$'unconfirmed', company_id, cand_reservation, now(), now()$v$),
    ('h_unconfirmed', 'status, reservation_id, dispatched_at, settled_at, error_code',
      $v$'unconfirmed', cand_reservation, now(), now(), 'provider_unavailable'$v$),
    ('i_uncertain', 'status, reservation_id, dispatched_at, settled_at, error_code',
      $v$'uncertain', cand_reservation, now(), now(), 'lookup_interrupted'$v$),
    ('j_uncertain_without_error', 'status, reservation_id, dispatched_at, settled_at',
      $v$'uncertain', cand_reservation, now(), now()$v$),
    ('k_error_unknown', 'status, reservation_id, dispatched_at, settled_at, error_code',
      $v$'unconfirmed', cand_reservation, now(), now(), 'provider_exploded'$v$),
    ('l_error_on_pending', 'name, error_code', $v$'Acme', 'provider_unavailable'$v$),
    ('m_error_on_confirmed', 'status, exa_company_id, market_company_id, reservation_id, dispatched_at, settled_at, error_code',
      $v$'confirmed', 'exa-1', company_id, cand_reservation, now(), now(), 'provider_unavailable'$v$),
    ('n_signal_of_another_company', 'status, exa_company_id, market_company_id, market_signal_id, reservation_id, dispatched_at, settled_at',
      $v$'confirmed', 'exa-1', company_id, other_signal_id, cand_reservation, now(), now()$v$),
    ('o_signal_without_company', 'status, market_signal_id, settled_at',
      $v$'not_sent', signal_id, now()$v$),
    ('p_not_sent', 'status, settled_at', $v$'not_sent', now()$v$),
    ('q_refused', 'status, settled_at', $v$'refused', now()$v$),
    ('r_cap_reached', 'status, settled_at', $v$'cap_reached', now()$v$),
    ('s_expired', 'status, settled_at', $v$'expired', now()$v$),
    ('t_unknown_status', 'status, settled_at', $v$'gone', now()$v$)) as cases(label, cols, vals)),
  'a_confirmed=ok,b_confirmed_without_signal=ok,'
  || 'c_confirmed_without_exa=market_news_company_candidates_result_check,'
  || 'd_confirmed_without_company=market_news_company_candidates_result_check,'
  || 'e_exa_blank=market_news_company_candidates_result_check,'
  || 'f_exa_65=market_news_company_candidates_result_check,'
  || 'g_unconfirmed_with_company=market_news_company_candidates_result_check,'
  || 'h_unconfirmed=ok,i_uncertain=ok,'
  || 'j_uncertain_without_error=market_news_company_candidates_error_check,'
  || 'k_error_unknown=market_news_company_candidates_error_check,'
  || 'l_error_on_pending=market_news_company_candidates_error_check,'
  || 'm_error_on_confirmed=market_news_company_candidates_error_check,'
  || 'n_signal_of_another_company=market_news_company_candidates_signal_fkey,'
  || 'o_signal_without_company=market_news_company_candidates_result_check,'
  || 'p_not_sent=ok,q_refused=ok,r_cap_reached=ok,s_expired=ok,'
  || 't_unknown_status=market_news_company_candidates_status_check',
  'a candidate is confirmed only with its Exa company and market company, carries an error code only when it did not confirm, and each status is one of nine');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.cdx(cases.cols, cases.vals),
    ',' order by cases.label collate "C")
  from (values
    ('a_cost', 'status, reservation_id, dispatched_at, settled_at, cost_micro_usd, cost_reported',
      $v$'unconfirmed', cand_reservation, now(), now(), 7000, false$v$),
    ('b_cost_cap', 'status, reservation_id, dispatched_at, settled_at, cost_micro_usd, cost_reported',
      $v$'unconfirmed', cand_reservation, now(), now(), 1000000000, false$v$),
    ('c_cost_over', 'status, reservation_id, dispatched_at, settled_at, cost_micro_usd, cost_reported',
      $v$'unconfirmed', cand_reservation, now(), now(), 1000000001, false$v$),
    ('d_cost_negative', 'status, reservation_id, dispatched_at, settled_at, cost_micro_usd, cost_reported',
      $v$'unconfirmed', cand_reservation, now(), now(), -1, false$v$),
    ('e_cost_alone', 'status, reservation_id, dispatched_at, settled_at, cost_micro_usd',
      $v$'unconfirmed', cand_reservation, now(), now(), 7000$v$),
    ('f_cost_on_pending', 'name, cost_micro_usd, cost_reported', $v$'Acme', 7000, false$v$),
    ('g_cost_on_refused', 'status, settled_at, cost_micro_usd, cost_reported',
      $v$'refused', now(), 0, false$v$),
    ('h_dispatching_without_time', 'status, name, reservation_id',
      $v$'dispatching', 'Acme', cand_reservation$v$),
    ('i_dispatching_without_reservation', 'status, name, dispatched_at',
      $v$'dispatching', 'Acme', now()$v$),
    ('j_pending_dispatched', 'name, reservation_id, dispatched_at',
      $v$'Acme', cand_reservation, now()$v$),
    ('k_unconfirmed_without_dispatch', 'status, settled_at', $v$'unconfirmed', now()$v$),
    ('l_refused_dispatched', 'status, reservation_id, dispatched_at, settled_at',
      $v$'refused', cand_reservation, now(), now()$v$),
    ('m_pending_settled', 'name, settled_at', $v$'Acme', now()$v$),
    ('n_settled_open', 'status', $v$'not_sent'$v$),
    ('o_dispatching_settled', 'status, name, reservation_id, dispatched_at, settled_at',
      $v$'dispatching', 'Acme', cand_reservation, now(), now()$v$)) as cases(label, cols, vals)),
  'a_cost=ok,b_cost_cap=ok,c_cost_over=market_news_company_candidates_cost_check,'
  || 'd_cost_negative=market_news_company_candidates_cost_check,'
  || 'e_cost_alone=market_news_company_candidates_cost_check,'
  || 'f_cost_on_pending=market_news_company_candidates_cost_check,'
  || 'g_cost_on_refused=market_news_company_candidates_cost_check,'
  || 'h_dispatching_without_time=market_news_company_candidates_dispatch_check,'
  || 'i_dispatching_without_reservation=market_news_company_candidates_dispatch_check,'
  || 'j_pending_dispatched=market_news_company_candidates_dispatch_check,'
  || 'k_unconfirmed_without_dispatch=market_news_company_candidates_dispatch_check,'
  || 'l_refused_dispatched=market_news_company_candidates_dispatch_check,'
  || 'm_pending_settled=market_news_company_candidates_settled_check,'
  || 'n_settled_open=market_news_company_candidates_settled_check,'
  || 'o_dispatching_settled=market_news_company_candidates_settled_check',
  'a candidate''s cost, dispatch and settlement agree with its status');
select is(pg_temp.cdx('name', $v$'Acme'$v$, 'name', $v$'Other'$v$), 'ok', 'a task holds two candidates');
select is(pg_temp.cdx('name, ordinal', $v$'Acme', 1$v$, 'name, ordinal', $v$'Other', 1$v$),
  'market_news_company_candidates_ordinal_key', 'a task''s candidates have distinct ordinals');
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.cdx('name, ordinal',
      '''Acme'', ' || cases.val), ',' order by cases.label collate "C")
  from (values ('a_0', 0), ('b_1', 1), ('c_20', 20), ('d_21', 21)) as cases(label, val)),
  'a_0=market_news_company_candidates_ordinal_check'
  || ',b_1=ok,c_20=ok,d_21=market_news_company_candidates_ordinal_check',
  'a candidate''s ordinal is from 1 to 20');
select is(pg_temp.cdx('name, reservation_id', $v$'Acme', cand_reservation$v$, 'name, reservation_id', $v$'Other', cand_reservation$v$),
  'market_news_company_candidates_dispatch_check', 'a reservation is written with its dispatch time');


-- ---------------------------------------------------------------------------
-- The doors, as the worker calls them
-- ---------------------------------------------------------------------------

create temporary table nr_tokens (job_id uuid primary key, claim_token uuid not null)
  on commit drop;
create temporary table nr_runs (job_id uuid primary key, ai_run_id uuid not null)
  on commit drop;
create temporary table nr_begun (job_id uuid primary key, result jsonb not null) on commit drop;
grant all on nr_tokens, nr_runs, nr_begun to public;

create function pg_temp.u(p_value anyelement) returns void language plpgsql as $function$
begin
  return;
end
$function$;
create function pg_temp.day(p_ago integer) returns date language sql as $function$
  select pg_temp.today() - p_ago
$function$;
create function pg_temp.dayt(p_ago integer) returns text language sql as $function$
  select pg_catalog.to_char(pg_temp.today() - p_ago, 'YYYY-MM-DD')
$function$;

create function pg_temp.enq(p_correlation integer default 999) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.enqueue_market_news_research(%L)$q$, pg_temp.tid(p_correlation)))
$function$;
create function pg_temp.clm(p_job uuid) returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_market_news_research(%L)$q$, p_job));
  if result ->> 'outcome' = 'claimed' then
    insert into nr_tokens (job_id, claim_token)
    values (p_job, (result ->> 'claim_token')::uuid)
    on conflict (job_id) do update set claim_token = excluded.claim_token;
  end if;
  return result;
end
$function$;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select claim_token from nr_tokens where job_id = p_job
$function$;
create function pg_temp.bgn(p_job uuid, p_token uuid default null) returns jsonb
language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_news_research(%L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job))));
  if result ->> 'outcome' = 'admitted' then
    insert into nr_runs (job_id, ai_run_id)
    values (p_job, (result ->> 'ai_run_id')::uuid)
    on conflict (job_id) do update set ai_run_id = excluded.ai_run_id;
    insert into nr_begun (job_id, result) values (p_job, result)
    on conflict (job_id) do update set result = excluded.result;
  end if;
  return result;
end
$function$;
create function pg_temp.arid(p_job uuid) returns uuid language sql as $function$
  select ai_run_id from nr_runs where job_id = p_job
$function$;
-- The task a job belongs to.
create function pg_temp.tkid(p_job uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select subject_id::text from app.job_runs
    where id = %L$q$, p_job))::uuid
$function$;
-- The record door with every operand named. The tokens are reported and the call cost 120,000.
create function pg_temp.recx(p_job uuid, p_outcome text, p_events jsonb, p_candidates jsonb,
  p_listings jsonb, p_drops jsonb, p_returned integer, p_error text default null,
  p_input integer default 1000, p_output integer default 200,
  p_usage text default 'reported', p_tools integer default 2,
  p_response text default 'resp_synthetic_1', p_cost bigint default 120000,
  p_cost_status text default 'calculated', p_run uuid default null) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.record_market_news_research(%L, %L, %L, %L::jsonb, %L::jsonb,
      %L::jsonb, %L::jsonb, %L::integer, %L::text, %L::integer, %L::integer, %L::text,
      %L::integer, %L::text, %L::bigint, %L::text)$q$,
    pg_temp.tkid(p_job), coalesce(p_run, pg_temp.arid(p_job)), p_outcome, p_events,
    p_candidates, p_listings, p_drops, p_returned, p_error, p_input, p_output, p_usage,
    p_tools, p_response, p_cost, p_cost_status))
$function$;
-- The drop counts of an answer that dropped nothing, and with some reasons raised.
create function pg_temp.dz(p_raise jsonb default '{}'::jsonb) returns jsonb
language sql as $function$
  select (select pg_catalog.jsonb_object_agg(reason.value, 0)
    from pg_catalog.unnest(array['company_not_tracked', 'company_unconfirmed',
      'company_unidentified', 'confirmation_limit', 'date_future', 'date_invalid',
      'date_missing', 'date_too_old', 'detail_mismatch', 'duplicate', 'kind_unknown',
      'personal_data', 'source_invalid', 'source_not_returned']) as reason(value))
    || p_raise
$function$;
-- A successful answer: the events, candidates and listings, and the drop counts, with the
-- number of events the answer held worked out from them.
create function pg_temp.recs(p_job uuid, p_events jsonb default '[]'::jsonb,
  p_candidates jsonb default '[]'::jsonb, p_listings jsonb default '[]'::jsonb,
  p_drops jsonb default null) returns jsonb language sql as $function$
  select pg_temp.recx(p_job, 'succeeded', p_events, p_candidates, p_listings,
    coalesce(p_drops, pg_temp.dz()),
    pg_catalog.jsonb_array_length(p_events) + pg_catalog.jsonb_array_length(p_candidates)
      + pg_catalog.jsonb_array_length(p_listings)
      + (select pg_catalog.sum(entry.value::integer)::integer
        from pg_catalog.jsonb_each_text(coalesce(p_drops, pg_temp.dz())) as entry(key, value)))
$function$;
-- A failed call: nothing was kept.
create function pg_temp.recf(p_job uuid, p_error text, p_cost bigint default null,
  p_cost_status text default 'unknown', p_usage text default 'unknown',
  p_input integer default 0, p_output integer default 0) returns jsonb language sql
as $function$
  select pg_temp.recx(p_job, 'failed', null, null, null, null, 0, p_error, p_input, p_output,
    p_usage, 0, null, p_cost, p_cost_status)
$function$;
-- One kept event of a tracked company, a candidate and a listing, as the grounding gives them.
create function pg_temp.ev(p_exa text, p_kind text, p_detail text, p_strength text,
  p_ago integer, p_leader text default null, p_path text default 'story-1',
  p_host text default 'news.example.test') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid(p_exa), 'kind', p_kind,
    'detail', p_detail, 'strength', p_strength, 'leaderRole', p_leader,
    'occurredOn', pg_temp.dayt(p_ago), 'publisher', p_host,
    'sourceUrl', 'https://' || p_host || '/' || p_path)
$function$;
create function pg_temp.cand(p_name text, p_domain text, p_kind text, p_detail text,
  p_ago integer, p_leader text default null, p_path text default 'story-9',
  p_host text default 'news.example.test', p_strength text default 'high')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('name', p_name, 'domain', p_domain, 'kind', p_kind,
    'detail', p_detail, 'strength', p_strength, 'leaderRole', p_leader,
    'occurredOn', pg_temp.dayt(p_ago), 'publisher', p_host,
    'sourceUrl', 'https://' || p_host || '/' || p_path)
$function$;
create function pg_temp.lst(p_exa text, p_ago integer, p_path text default 'listing-1',
  p_host text default 'news.example.test') returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid(p_exa),
    'occurredOn', pg_temp.dayt(p_ago), 'publisher', p_host,
    'sourceUrl', 'https://' || p_host || '/' || p_path)
$function$;
create function pg_temp.rel(p_job uuid, p_token uuid default null) returns text
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.release_market_news_research(%L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)))) ->> 'outcome'
$function$;
create function pg_temp.cmp(p_job uuid, p_code text default 'recorded', p_token uuid default null)
returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.complete_market_news_research(%L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_code)) ->> 'outcome'
$function$;
create function pg_temp.fl(p_job uuid, p_code text, p_token uuid default null) returns text
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.fail_market_news_research(%L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_code)) ->> 'outcome'
$function$;
create function pg_temp.dl(p_job uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.dead_letter_market_news_research(%L)$q$, p_job))
$function$;
-- Begins a candidate's lookup. The candidate is the nth of the task, from 1.
create function pg_temp.cid(p_job uuid, p_n integer default 1) returns uuid language sql
as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_news_company_candidates
    where task_id = %L and ordinal = %s$q$, pg_temp.tkid(p_job), p_n))::uuid
$function$;
create function pg_temp.bl(p_job uuid, p_n integer default 1, p_skip text default null,
  p_token uuid default null) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_news_company_lookup(%L, %L, %L, %L)$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), pg_temp.cid(p_job, p_n), p_skip))
$function$;
-- Settles a candidate's lookup. The defaults are a lookup that found no company and cost
-- 7,000 as reported.
create function pg_temp.sl(p_job uuid, p_n integer default 1, p_outcome text default 'unresolved',
  p_exa text default null, p_name text default null, p_domain text default null,
  p_cost bigint default 7000, p_reported boolean default true, p_error text default null)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.settle_market_news_company_lookup(%L, %L, %L::text, %L::text,
      %L::text, %L::bigint, %L::boolean, %L::text)$q$,
    pg_temp.cid(p_job, p_n), p_outcome, p_exa, p_name, p_domain, p_cost, p_reported, p_error))
$function$;
-- Lets a lease lapse, as a claimant that went away leaves it.
create function pg_temp.lapse(p_job uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at =
      pg_catalog.transaction_timestamp() - interval '1 second' where id = %L$q$, p_job))
$function$;
-- A task for a company (or an industry when the company is null) and a day, written directly with
-- its job and event, as the daily door leaves it. Returns the job.
create function pg_temp.newtask(p_exa text, p_industry text default null,
  p_ago integer default 0) returns uuid language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  task_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  day date := pg_temp.today() - p_ago;
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_news_task', %L, 'provena/market-news.research.requested.v1',
      '{}'::jsonb, 1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket)
    values (%L, 'research-market-news-v1', 'bulk', 'market_news_task', %L, 'pending', 1,
      'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L);
    insert into app.market_news_tasks (id, run_id, research_on, scope, subject_key,
      industry_label, market_company_id, selection_rank, job_run_id)
    values (%L, %L, %L, %L, %L, %L, %L, 1, %L)$q$,
    outbox_id, task_id, job_id, job_id, task_id, job_id, outbox_id, day,
    task_id, pg_temp.runrow(day), day,
    case when p_exa is null then 'industry' else 'company' end,
    case when p_exa is null then 'industry:' || pg_catalog.lower(p_industry)
      else 'company:' || pg_temp.mid(p_exa)::text end,
    p_industry, case when p_exa is null then null else pg_temp.mid(p_exa) end, job_id));
  return job_id;
end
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
-- A task: status, result, events returned, signals, duplicates, candidates, listings.
create function pg_temp.ts(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select task_row.status || ':'
      || coalesce(task_row.result_code, '-') || ':' || task_row.events_returned::text || ':'
      || task_row.signals_inserted::text || ':' || task_row.duplicates::text || ':'
      || task_row.candidates_queued::text || ':' || task_row.listed_recorded::text
    from app.market_news_tasks as task_row where task_row.job_run_id = %L$q$, p_job))
$function$;
-- A task's drop counts that are not zero, in the order of their names.
create function pg_temp.ds(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      entry.key || '=' || entry.value, ',' order by entry.key)
    from app.market_news_tasks as task_row,
      pg_catalog.jsonb_each_text(task_row.drop_counts_json) as entry(key, value)
    where task_row.job_run_id = %L and entry.value::integer > 0$q$, p_job)), 'none')
$function$;
-- A task's links: whether it has an AI run, a prompt version and a reservation.
create function pg_temp.tl(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (task_row.ai_run_id is not null)::text || ':'
      || (task_row.prompt_version_id is not null)::text || ':'
      || (task_row.reservation_id is not null)::text
    from app.market_news_tasks as task_row where task_row.job_run_id = %L$q$, p_job))
$function$;
-- The AI run of a task: status, error, tokens, tool calls, response, cost status, cost, schema.
create function pg_temp.ai(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':'
      || coalesce(run_row.error_code, '-') || ':' || run_row.input_token_count::text || ':'
      || run_row.output_token_count::text || ':' || run_row.tool_call_count::text || ':'
      || coalesce(run_row.provider_response_id, '-') || ':'
      || coalesce(run_row.usage_measurement_status, '-') || ':'
      || coalesce(run_row.cost_calculation_status, '-') || ':'
      || coalesce(run_row.cost_micro_usd::text, '-') || ':'
      || coalesce(run_row.output_schema_version::text, '-')
    from app.ai_runs as run_row
    join app.market_news_tasks as task_row on task_row.ai_run_id = run_row.id
    where task_row.job_run_id = %L$q$, p_job)), 'none')
$function$;
-- The reservations of a task: the research call's, then each candidate's, as status, held,
-- cost and whether the cost was reported.
create function pg_temp.rs(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(held.line, ','
      order by held.position)
    from (
      select 0 as position, reservation_row.purpose || ':' || reservation_row.status || ':'
        || reservation_row.reserved_micro_usd::text || ':'
        || coalesce(reservation_row.cost_micro_usd::text, '-') || ':'
        || coalesce(reservation_row.cost_reported::text, '-') as line
      from app.market_refresh_spend_reservations as reservation_row
      where reservation_row.reserve_key = 'market-news:' || %L
      union all
      select candidate_row.ordinal, reservation_row.purpose || ':' || reservation_row.status || ':'
        || reservation_row.reserved_micro_usd::text || ':'
        || coalesce(reservation_row.cost_micro_usd::text, '-') || ':'
        || coalesce(reservation_row.cost_reported::text, '-')
      from app.market_news_company_candidates as candidate_row
      join app.market_refresh_spend_reservations as reservation_row
        on reservation_row.id = candidate_row.reservation_id
      where candidate_row.task_id = %L) as held$q$, pg_temp.tkid(p_job), pg_temp.tkid(p_job))),
    'none')
$function$;
-- The candidates of a task, in order: status, whether the model's text is still held, error,
-- cost, and the Exa company and signal when confirmed.
create function pg_temp.cs(p_job uuid) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      candidate_row.ordinal::text || ':' || candidate_row.status || ':'
      || (candidate_row.name is not null)::text || ':' || (candidate_row.domain is not null)::text
      || ':' || coalesce(candidate_row.error_code, '-') || ':'
      || coalesce(candidate_row.cost_micro_usd::text, '-') || ':'
      || coalesce(candidate_row.exa_company_id, '-') || ':'
      || (candidate_row.market_signal_id is not null)::text,
      ',' order by candidate_row.ordinal)
    from app.market_news_company_candidates as candidate_row
    where candidate_row.task_id = %L$q$, pg_temp.tkid(p_job))), 'none')
$function$;
-- The news signals of a company: kind, strength, day offset, live, whether the page and the run
-- are the ones recorded, and the dedupe key, in the order of their days.
create function pg_temp.sg(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      signal_row.kind || ':' || signal_row.strength || ':'
      || (signal_row.occurred_on - pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())))::text || ':' || signal_row.is_live::text || ':'
      || signal_row.origin || ':' || (signal_row.source_url like 'https://news.example.test/%%')::text
      || ':' || (signal_row.ai_run_id is not null)::text || ':' || signal_row.dedupe_key,
      ',' order by signal_row.occurred_on, signal_row.kind)
    from app.market_signals as signal_row
    where signal_row.market_company_id = %L$q$, pg_temp.mid(p_exa))), 'none')
$function$;
-- Today's run row: reserved, cost, admitted, settled.
create function pg_temp.rn() returns text language sql as $function$
  select pg_temp.q($q$select run_row.reserved_micro_usd::text || ':' || run_row.cost_micro_usd::text
      || ':' || run_row.admitted_count::text || ':' || run_row.settled_count::text
    from app.market_refresh_runs as run_row
    where run_row.run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$)
$function$;
-- Whether today's run row equals the sum of its reservations.
create function pg_temp.ledger() returns boolean language sql as $function$
  select pg_temp.q($q$select pg_catalog.bool_and(
      run_row.reserved_micro_usd = coalesce((select pg_catalog.sum(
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
-- A market company: tracking status, entry reason, listing day offset, source and run.
create function pg_temp.co(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select company_row.tracking_status || ':'
      || company_row.entry_reason || ':' || coalesce((company_row.listed_on
        - pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))::text,
        '-') || ':' || coalesce(company_row.listed_on_source_url, '-') || ':'
      || (company_row.listed_on_ai_run_id is not null)::text
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa)),
    'none')
$function$;
create function pg_temp.cname(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select company_row.name || '|'
      || coalesce(company_row.domain, '-')
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa)),
    'none')
$function$;
-- Today's tasks, jobs and events of the daily door, as one string.
create function pg_temp.queued() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.market_news_tasks
        where research_on = pg_catalog.date(pg_catalog.timezone('UTC',
          pg_catalog.transaction_timestamp())))::text
      || ':' || (select pg_catalog.count(*) from app.job_runs
        where job_type = 'research-market-news-v1')::text
      || ':' || (select pg_catalog.count(*) from app.outbox_events
        where event_type = 'provena/market-news.research.requested.v1')::text
      || ':' || (select pg_catalog.count(distinct subject_key) from app.market_news_tasks)::text$q$)
$function$;
-- Undoes what the daily door queued, so another scenario starts the day again.
create function pg_temp.reset_day() returns void language sql as $function$
  select pg_temp.x($q$
    create temporary table nr_reset_jobs on commit drop as
      select task_row.job_run_id, task_row.id as task_id, job_row.workflow_outbox_event_id as outbox_id
      from app.market_news_tasks as task_row
      join app.job_runs as job_row on job_row.id = task_row.job_run_id
      where task_row.research_on = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()));
    delete from app.market_news_company_candidates
      where task_id in (select task_id from nr_reset_jobs);
    delete from app.market_news_tasks where id in (select task_id from nr_reset_jobs);
    delete from app.job_runs where id in (select job_run_id from nr_reset_jobs);
    delete from app.outbox_events where id in (select outbox_id from nr_reset_jobs);
    drop table nr_reset_jobs;
    update app.market_refresh_runs set news_enqueued_at = null, news_enqueue_outcome = null,
      news_industry_tasks = 0, news_company_tasks = 0
      where run_date = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()))$q$)
$function$;
create function pg_temp.setscore(p_exa text, p_score integer, p_ago integer) returns void
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.market_companies set openness_score = %L,
      openness_scored_on = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())) - %L::integer,
      openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
      openness_rule_version = 'market-signal-rules-v1'
    where exa_company_id = %L$q$, p_score, p_ago, p_exa))
$function$;
-- A task a company was researched by on an earlier day, with its call, so the rotation sees it.
create function pg_temp.histtask(p_exa text, p_ago integer) returns void
language plpgsql as $function$
declare
  day date := pg_temp.today() - p_ago;
  run_id uuid := pg_temp.runrow(day);
  job_id uuid := pg_catalog.gen_random_uuid();
  task_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  ai_run_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_news_task', %L, 'provena/market-news.research.requested.v1',
      '{}'::jsonb, 1, 'hist:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket, completed_at)
    values (%L, 'research-market-news-v1', 'bulk', 'market_news_task', %L, 'succeeded', 1,
      'hist:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L, pg_catalog.now());
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
      idempotency_key, input_manifest_json, completed_at)
    values (%L, 'market_news_research', 'aa000000-0000-4000-8000-000000000002', 'openai',
      'gpt-6-sol', 'succeeded', 'hist:' || %L::text, '{}'::jsonb, pg_catalog.now());
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, %L, 'news_research', 'hist:' || %L::text, %L, 500000, 'settled', 1, true,
      pg_catalog.now());
    insert into app.market_news_tasks (id, run_id, research_on, scope, subject_key,
      market_company_id, selection_rank, job_run_id, prompt_version_id, ai_run_id,
      reservation_id, status, result_code)
    values (%L, %L, %L, 'company', 'company:' || %L::text, %L, 1, %L,
      'aa000000-0000-4000-8000-000000000002', %L, %L, 'recorded', 'recorded')$q$,
    outbox_id, task_id, job_id, job_id, task_id, job_id, outbox_id, day,
    ai_run_id, ai_run_id, reservation_id, run_id, reservation_id, pg_temp.mid(p_exa),
    task_id, run_id, day, pg_temp.mid(p_exa), pg_temp.mid(p_exa), job_id, ai_run_id,
    reservation_id));
end
$function$;
grant execute on all functions in schema pg_temp to public;

-- ---------------------------------------------------------------------------
-- The daily door: which subjects, and how many
-- ---------------------------------------------------------------------------

-- Eighty tracked companies in fifteen industries. Role 1 points at the first sixty, Role 2 at
-- those of the first five industries and Role 3 at those of the first two, so the industries
-- are pointed at by 3, 3, 2, 2, 2 and then one Role, four companies each.
select pg_temp.x($q$insert into app.market_companies (exa_company_id, name, entry_reason,
    industries)
  select 'mn-' || pg_catalog.lpad(i::text, 3, '0'), 'Market ' || i::text, 'role_target',
    array['Industry ' || pg_catalog.lpad(((i - 1) % 15 + 1)::text, 2, '0')]
  from pg_catalog.generate_series(1, 80) as i$q$);
select pg_temp.x($q$insert into app.autonomous_sourcing_target_companies (role_id, provider,
    provider_company_id, name, source_group, status)
  select role_row.role_id, 'exa', 'mn-' || pg_catalog.lpad(i::text, 3, '0'),
    'Market ' || i::text, 'recommended', 'queued'
  from pg_catalog.generate_series(1, 60) as i
  cross join (values (pg_temp.tid(100), 15), (pg_temp.tid(200), 5), (pg_temp.tid(300), 2))
    as role_row(role_id, industries)
  where (i - 1) % 15 < role_row.industries$q$);
select pg_temp.setscore('mn-080', 40, 0);
select pg_temp.setscore('mn-079', 30, 0);
select pg_temp.setscore('mn-078', 99, 5);
select pg_temp.setscore('mn-077', 20, 2);
select pg_temp.histtask('mn-001', 1);

select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || pg_catalog.count(*) filter (
    where tracking_status = 'tracked')::text from app.market_companies$q$), '80:80',
  'the day starts with eighty tracked companies');
select is(pg_temp.q($q$select pg_catalog.count(distinct target.exa_company_id)::text
  from private.autonomous_sourcing_market_targets(null) as target$q$), '60',
  'and the switched-on Roles point at sixty of them');

-- The database as migrated has the prompt active (suite 346); this story starts with none.
select pg_temp.prompt(false);
-- No prompt version is active, so nothing is queued and nothing is spent.
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'prompt_unavailable',
    'run_date', pg_temp.today(), 'industry_tasks', 0, 'company_tasks', 0),
  'with no active prompt the door answers prompt_unavailable and queues nothing');
select is(pg_temp.q($q$select news_enqueue_outcome || ':' || (news_enqueued_at is not null)::text
    || ':' || news_industry_tasks::text || ':' || news_company_tasks::text
    from app.market_refresh_runs where run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  'prompt_unavailable:true:0:0', 'the day is stamped');
select is(pg_temp.queued(), '0:1:1:1', 'no task, job or event of the day exists beyond the earlier one');
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'already_enqueued',
    'run_date', pg_temp.today(), 'industry_tasks', 0, 'company_tasks', 0),
  'a second call the same day answers already_enqueued even after the prompt is activated');
select is(pg_temp.rn(), '0:0:0:0', 'the day spent and held nothing');

select pg_temp.prompt(true);
select pg_temp.reset_day();
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'industry_tasks', 10, 'company_tasks', 50),
  'given fifteen industries, eighty companies and limits of 10 and 50, the door queues 10 and 50');
select is(pg_temp.queued(), '60:61:61:60',
  'sixty tasks, each with one job and one event, and the earlier task, were written');
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'already_enqueued',
    'run_date', pg_temp.today(), 'industry_tasks', 0, 'company_tasks', 0),
  'a second run answers already_enqueued and queues nothing');
select is(pg_temp.queued(), '60:61:61:60', 'so nothing was written twice');
select is(pg_temp.q($q$select news_enqueue_outcome || ':' || news_industry_tasks::text || ':'
      || news_company_tasks::text
    from app.market_refresh_runs where run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$), 'queued:10:50',
  'the run row counts the day''s tasks');
select is(pg_temp.q($q$select pg_catalog.string_agg(replace(task_row.subject_key,
      'industry:industry ', 'i'), ',' order by task_row.selection_rank)
    from app.market_news_tasks as task_row
    where task_row.scope = 'industry'$q$),
  'i01,i02,i03,i04,i05,i06,i07,i08,i09,i10',
  'the industries are those most Roles point at, then by key');
select is(pg_temp.q($q$select pg_catalog.string_agg(task_row.industry_label, ',' order by
      task_row.selection_rank) from app.market_news_tasks as task_row
    where task_row.scope = 'industry' and task_row.selection_rank <= 3$q$),
  'Industry 01,Industry 02,Industry 03', 'an industry task keeps the label as Crustdata named it');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.exa_company_id, ','
      order by task_row.selection_rank)
    from app.market_news_tasks as task_row
    join app.market_companies as company_row on company_row.id = task_row.market_company_id
    where task_row.scope = 'company' and task_row.selection_rank between 11 and 40$q$),
  'mn-080,mn-079,mn-077,mn-002,mn-016,mn-017,mn-031,mn-032,mn-046,mn-047,mn-001,'
  || 'mn-003,mn-004,mn-005,mn-018,mn-019,mn-020,mn-033,mn-034,mn-035,mn-048,mn-049,mn-050,'
  || 'mn-006,mn-007,mn-008,mn-009,mn-010,mn-011,mn-012',
  'the companies are the fresh scores first (a score older than two days counts as nothing), then three Roles, two and one, and the one researched yesterday after its peers');
select is(pg_temp.q($q$select pg_catalog.string_agg(company_row.exa_company_id, ',' order by
      task_row.selection_rank desc) from app.market_news_tasks as task_row
    join app.market_companies as company_row on company_row.id = task_row.market_company_id
    where task_row.scope = 'company' and task_row.selection_rank > 58$q$),
  'mn-042,mn-041',
  'the fiftieth company is the last one the fifty reach, by Exa id');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_tasks as task_row
    join app.market_companies as company_row on company_row.id = task_row.market_company_id
    where company_row.exa_company_id in ('mn-078', 'mn-061', 'mn-043')$q$), '0',
  'a company with a stale score and one nobody points at are left out');
select is(pg_temp.q($q$select pg_catalog.min(selection_rank)::text || ':' || pg_catalog.max(selection_rank)::text
    from app.market_news_tasks as task_row where task_row.research_on = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$), '1:60',
  'the day''s tasks are ranked from 1 to 60');
select is(pg_temp.q($q$select pg_catalog.string_agg(distinct job_row.job_type || ':' || job_row.workload_lane
      || ':' || job_row.subject_type || ':' || job_row.status::text || ':' || job_row.attempt_number::text,
      ',') from app.job_runs as job_row join app.market_news_tasks as task_row
      on task_row.job_run_id = job_row.id where task_row.research_on = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) and task_row.market_company_id
      is distinct from (select id from app.market_companies where exa_company_id = 'zz')$q$),
  'research-market-news-v1:bulk:market_news_task:pending:1', 'every job is a pending bulk job of its task');
select is(pg_temp.q($q$select pg_catalog.count(distinct job_row.idempotency_key)::text
    from app.job_runs as job_row where job_row.job_type = 'research-market-news-v1'
      and job_row.idempotency_key like 'market-news.research:%'$q$), '60',
  'each job is keyed market-news.research and its task');
select is(pg_temp.q($q$select pg_catalog.string_agg(distinct (event.payload_json - 'correlationId' - 'outboxEventId' - 'recordId')::text,
      ',') from app.outbox_events as event
    where event.event_type = 'provena/market-news.research.requested.v1'
      and event.idempotency_key like 'market-news.research.requested.v1:%'$q$)::jsonb,
  '{"roleId": null, "companyId": null, "causationId": null, "candidacyId": null, "schemaVersion": 1}'::jsonb,
  'every event carries identifiers alone and nothing a company or industry is named by');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.outbox_events as event
    join app.job_runs as job_row on job_row.workflow_outbox_event_id = event.id
    where event.payload_json ->> 'recordId' = job_row.id::text
      and event.aggregate_id = job_row.subject_id and event.payload_schema_version = 1
      and event.idempotency_key = 'market-news.research.requested.v1:' || job_row.id::text
      and job_row.job_type = 'research-market-news-v1'$q$), '60',
  'and names the job it starts');


-- Three tracked companies: the rest are dormant, so at most three company tasks are queued, and
-- the industries are the three of those companies.
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 50
  where exa_company_id not in ('mn-001', 'mn-002', 'mn-003')$q$);
select pg_temp.reset_day();
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'industry_tasks', 3, 'company_tasks', 3),
  'given three tracked companies the door queues at most three company tasks');
select is(pg_temp.q($q$select pg_catalog.string_agg(replace(task_row.subject_key,
      'industry:industry ', 'i'), ',' order by task_row.selection_rank)
    from app.market_news_tasks as task_row where task_row.scope = 'industry'
      and task_row.research_on = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()))$q$), 'i01,i02,i03',
  'and the industries only of tracked companies');

-- The policy's own limits: no industries, and two companies.
select pg_temp.policy('market_news_industry_limit', 0);
select pg_temp.policy('market_top_companies', 2);
select pg_temp.reset_day();
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'queued',
    'run_date', pg_temp.today(), 'industry_tasks', 0, 'company_tasks', 2),
  'an industry limit of 0 queues no industry task and the top-company count limits the companies');
select pg_temp.policy('market_news_industry_limit', 10);
select pg_temp.policy('market_top_companies', 50);

-- Nothing is tracked: nothing is queued and the day says so.
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 50
  where tracking_status = 'tracked'$q$);
select pg_temp.reset_day();
select is(pg_temp.enq(), pg_catalog.jsonb_build_object('outcome', 'nothing_to_research',
    'run_date', pg_temp.today(), 'industry_tasks', 0, 'company_tasks', 0),
  'with no tracked company there is nothing to research');
select is(pg_temp.q($q$select news_enqueue_outcome || ':' || (news_enqueued_at is not null)::text
    from app.market_refresh_runs where run_date = pg_catalog.date(
      pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  'nothing_to_research:true', 'and the day is stamped');
select is(pg_temp.wj($q$select * from private.enqueue_market_news_research(null)$q$),
  pg_catalog.jsonb_build_object('outcome', 'invalid_request', 'run_date', null,
    'industry_tasks', 0, 'company_tasks', 0),
  'a call without a correlation id is refused');
select pg_temp.x($q$update app.market_companies set tracking_status = 'tracked', quiet_since = null$q$);
select pg_temp.reset_day();
select pg_temp.x($q$update app.market_refresh_runs set news_enqueued_at = now(),
    news_enqueue_outcome = 'queued', news_industry_tasks = 0, news_company_tasks = 0
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- ---------------------------------------------------------------------------
-- The research of one company: claim, begin, the call, record, complete
-- ---------------------------------------------------------------------------

create temporary table nr_jobs (label text primary key, job_id uuid not null) on commit drop;
grant all on nr_jobs to public;
create function pg_temp.job(p_label text, p_exa text default null, p_industry text default null,
  p_ago integer default 0) returns uuid language plpgsql as $function$
declare created uuid := pg_temp.newtask(p_exa, p_industry, p_ago);
begin
  insert into nr_jobs (label, job_id) values (p_label, created);
  return created;
end
$function$;
create function pg_temp.j(p_label text) returns uuid language sql as $function$
  select job_id from nr_jobs where label = p_label
$function$;
grant execute on function pg_temp.job(text, text, text, integer), pg_temp.j(text) to public;

select pg_temp.u(pg_temp.job('a', 'mn-001'));
select pg_temp.u(pg_temp.job('b', 'mn-002'));
select is(pg_temp.rn(), '0:0:0:0', 'the day''s ledger starts empty');
select is(pg_temp.js(pg_temp.j('a')) || '|' || pg_temp.ts(pg_temp.j('a')) || '|' || pg_temp.tl(pg_temp.j('a')),
  'pending:-:-:false|queued:-:0:0:0:0:0|false:false:false', 'a queued task has no call yet');

select is((select (clm.value - 'claim_token' - 'lease_expires_at' - 'task_id')
    from (select pg_temp.clm(pg_temp.j('a')) as value) as clm),
  '{"outcome": "claimed", "task_status": "queued", "research_on": null, "research_state": "not_begun",
    "pending_candidates": [], "recompute_company_ids": []}'::jsonb
  || pg_catalog.jsonb_build_object('research_on', pg_temp.today()),
  'the claim says the research call is still to be made');
select is(pg_temp.js(pg_temp.j('a')), 'processing:-:-:true', 'and holds the job');
select is(pg_temp.clm(pg_temp.j('a')) ->> 'outcome', 'busy', 'a second claim while the lease is live is busy');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_news_research(%L, %L)$q$,
    pg_temp.j('a'), pg_temp.tid(9999))) ->> 'outcome', 'stale',
  'a begin with another claim''s token is stale');
select is(pg_temp.rn() || '|' || pg_temp.tl(pg_temp.j('a')), '0:0:0:0|false:false:false',
  'and reserved and wrote nothing');

select pg_temp.u(pg_temp.bgn(pg_temp.j('a')));
select is((select pg_catalog.jsonb_build_object('outcome', begun.result ->> 'outcome',
      'model', begun.result ->> 'model', 'effort', begun.result ->> 'reasoning_effort',
      'schema', begun.result -> 'output_schema_json' = (select output_schema_json
        from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000002'),
      'template', begun.result ->> 'prompt_template' = (select prompt_template
        from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000002'),
      'prompt', begun.result ->> 'prompt_version_id',
      'run', (begun.result ->> 'ai_run_id')::uuid = pg_temp.arid(pg_temp.j('a')))
    from nr_begun as begun where begun.job_id = pg_temp.j('a')),
  pg_catalog.jsonb_build_object('outcome', 'admitted', 'model', 'gpt-6-sol', 'effort', 'medium',
    'schema', true, 'template', true, 'prompt', 'aa000000-0000-4000-8000-000000000002', 'run', true),
  'the begin returns the stored prompt, model, schema and effort, and the AI run it wrote');
select is((select (begun.result -> 'context_json') - 'rules'
    from nr_begun as begun where begun.job_id = pg_temp.j('a')),
  pg_catalog.jsonb_build_object('scope', 'company', 'industryLabel', null,
    'company', pg_catalog.jsonb_build_object('id', pg_temp.mid('mn-001'),
      'name', 'Market 1', 'domain', null),
    'researchFrom', pg_temp.dayt(90), 'researchTo', pg_temp.dayt(0), 'lookbackDays', 90,
    'dedupeDays', 14, 'confirmationsPerTask', 5, 'knownCompanies', '[]'::jsonb),
  'a company task is given its own company, the ninety day window, the limits and no company list');
select is(pg_temp.q(pg_catalog.format($q$select (begun.result -> 'context_json' -> 'rules'
      = private.market_signal_rules_in_force(policy_row))::text
    from nr_begun as begun, app.autonomous_sourcing_policy_versions as policy_row
    where begun.job_id = %L and policy_row.version_number = 1$q$, pg_temp.j('a'))), 'true',
  'and the rules in force: the run row''s policy rules with the talent intelligence fades');
select is(pg_temp.ts(pg_temp.j('a')) || '|' || pg_temp.tl(pg_temp.j('a')) || '|' || pg_temp.js(pg_temp.j('a')),
  'researching:-:0:0:0:0:0|true:true:true|processing:-:-:true',
  'the task is researching with its AI run, prompt version and reservation, before any call');
select is(pg_temp.ai(pg_temp.j('a')), 'processing:-:0:0:0:-:-:-:-:-', 'the AI run is open and empty');
select is(pg_temp.rs(pg_temp.j('a')), 'news_research:reserved:500000:-:-',
  'the call holds its price from the policy under the day''s cap');
select is(pg_temp.rn(), '500000:0:1:0', 'and the day holds exactly that');
select is(pg_temp.bgn(pg_temp.j('a')) ->> 'outcome', 'already_begun',
  'a second begin of the same task is refused, so nothing is sent twice');
select is(pg_temp.rn(), '500000:0:1:0', 'and holds nothing more');

-- The answer holds one valid event and one event for each reason the grounding drops one for.
select is((select pg_catalog.jsonb_build_object('outcome', recorded.value ->> 'outcome',
      'inserted', recorded.value -> 'signals_inserted', 'duplicates', recorded.value -> 'duplicates',
      'candidates', recorded.value -> 'candidates_queued', 'listed', recorded.value -> 'listed_recorded')
    from (select pg_temp.recs(pg_temp.j('a'),
      pg_catalog.jsonb_build_array(pg_temp.ev('mn-001', 'layoffs', 'scale_major', 'high', 10)),
      '[]'::jsonb, '[]'::jsonb,
      pg_temp.dz(pg_catalog.jsonb_build_object('company_not_tracked', 1, 'company_unidentified', 1,
        'confirmation_limit', 1, 'date_future', 1, 'date_invalid', 1, 'date_missing', 1,
        'date_too_old', 1, 'detail_mismatch', 1, 'duplicate', 1, 'kind_unknown', 1,
        'personal_data', 1, 'source_invalid', 1, 'source_not_returned', 1))) as value) as recorded),
  '{"outcome": "recorded", "inserted": 1, "listed": 0, "candidates": 0, "duplicates": 0}'::jsonb,
  'the valid event is stored and the thirteen dropped ones are not');
select is(pg_temp.ts(pg_temp.j('a')), 'recorded:recorded:14:1:0:0:0', 'the task counts fourteen events and one signal');
select is(pg_temp.ds(pg_temp.j('a')),
  'company_not_tracked=1,company_unidentified=1,confirmation_limit=1,date_future=1,date_invalid=1,date_missing=1,date_too_old=1,detail_mismatch=1,duplicate=1,kind_unknown=1,personal_data=1,source_invalid=1,source_not_returned=1',
  'and every dropped reason once');
select is(pg_temp.sg('mn-001'),
  'layoffs:high:-10:false:news_research:true:true:news:layoffs:' || pg_temp.dayt(10),
  'the signal is not live, from the news research, with the page, the run and the key of its kind and day');
select is((select pg_catalog.jsonb_build_object('evidence', signal_row.evidence_json,
      'ended', signal_row.ended_on, 'confirmed', signal_row.last_confirmed_on,
      'rule', signal_row.rule_version, 'policy', signal_row.policy_version_id,
      'url', signal_row.source_url,
      'run', signal_row.ai_run_id = pg_temp.arid(pg_temp.j('a')))
    from app.market_signals as signal_row where signal_row.market_company_id = pg_temp.mid('mn-001')),
  pg_catalog.jsonb_build_object('evidence', pg_catalog.jsonb_build_object('schemaVersion', 1,
      'taskId', pg_temp.tkid(pg_temp.j('a')), 'scope', 'company', 'detail', 'scale_major',
      'leaderRole', null, 'publisher', 'news.example.test'),
    'ended', null, 'confirmed', null, 'rule', null, 'policy', null,
    'url', 'https://news.example.test/story-1', 'run', true),
  'its evidence has exactly the closed keys: the task, the scope, the detail and the host, and no name or title');
select is(pg_temp.ai(pg_temp.j('a')), 'succeeded:-:1000:200:2:resp_synthetic_1:reported:calculated:120000:1',
  'the AI run is settled with the usage, the tool calls, the response id and the priced cost');
select is(pg_temp.rs(pg_temp.j('a')), 'news_research:settled:500000:120000:true',
  'the reservation is settled at the reported cost, under the reserve');
select is(pg_temp.rn() || '|' || pg_temp.ledger()::text, '0:120000:1:1|true',
  'the day holds nothing and has spent that cost, and the ledger adds up');
select is(pg_temp.js(pg_temp.j('a')), 'processing:-:-:true', 'the job is still the claim''s');
select is(pg_temp.rel(pg_temp.j('a')), 'released', 'the claim is released for the next step');
select is(pg_temp.js(pg_temp.j('a')), 'pending:-:-:false', 'and the job is pending');
select is((select (clm.value - 'claim_token' - 'lease_expires_at' - 'task_id')
    from (select pg_temp.clm(pg_temp.j('a')) as value) as clm),
  pg_catalog.jsonb_build_object('outcome', 'claimed', 'task_status', 'recorded',
    'research_on', pg_temp.today(), 'research_state', 'settled', 'pending_candidates', '[]'::jsonb,
    'recompute_company_ids', pg_catalog.jsonb_build_array(pg_temp.mid('mn-001'))),
  'the next claim says the call is stored, no candidate is pending and the company to evaluate');
select is(pg_temp.cmp(pg_temp.j('a')), 'completed', 'the task is completed');
select is(pg_temp.js(pg_temp.j('a')) || '|' || pg_temp.ts(pg_temp.j('a')),
  'succeeded:-:recorded:false|recorded:recorded:14:1:0:0:0', 'the job succeeded and the task is recorded');
select is(pg_temp.cmp(pg_temp.j('a')), 'replayed', 'completing again is a replay');
select is(pg_temp.rel(pg_temp.j('a')), 'stale', 'a claim that ended is stale');


-- ---------------------------------------------------------------------------
-- A leadership exit is a role, never a person
-- ---------------------------------------------------------------------------

select pg_temp.u(pg_temp.clm(pg_temp.j('b')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('b')));
select is(pg_temp.recs(pg_temp.j('b'), pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-002', 'leadership_exits', 'exit_ceo', 'high', 20, 'ceo'),
      pg_temp.ev('mn-002', 'rto_mandate', 'mandate_full_office', 'medium', 2, null, 'story-2')))
    ->> 'signals_inserted', '2', 'a task stores a leadership exit and another event');
select is(pg_temp.sg('mn-002'),
  'leadership_exits:high:-20:false:news_research:true:true:news:leadership_exits:' || pg_temp.dayt(20)
  || ',rto_mandate:medium:-2:false:news_research:true:true:news:rto_mandate:' || pg_temp.dayt(2),
  'each is stored with its own kind, strength and day');
select is((select signal_row.evidence_json from app.market_signals as signal_row
    where signal_row.market_company_id = pg_temp.mid('mn-002') and signal_row.kind = 'leadership_exits'),
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'taskId', pg_temp.tkid(pg_temp.j('b')),
    'scope', 'company', 'detail', 'exit_ceo', 'leaderRole', 'ceo', 'publisher', 'news.example.test'),
  'a leadership exit stores only the role');
select is((select pg_catalog.string_agg(keys.key_name, ',' order by keys.key_name collate "C")
    from (select distinct pg_catalog.jsonb_object_keys(signal_row.evidence_json) as key_name
      from app.market_signals as signal_row where signal_row.origin = 'news_research') as keys),
  'detail,leaderRole,publisher,schemaVersion,scope,taskId',
  'every news signal of the test holds only the six closed evidence keys');

select pg_temp.u(pg_temp.job('p', 'mn-003'));
select pg_temp.u(pg_temp.clm(pg_temp.j('p')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('p')));
-- A person's name planted in an event, and every other thing the grounding could not produce.
create function pg_temp.bad(p_label text, p_events jsonb, p_candidates jsonb default '[]'::jsonb,
  p_listings jsonb default '[]'::jsonb, p_drops jsonb default null, p_returned integer default null)
returns text language sql as $function$
  select p_label || '=' || coalesce(pg_temp.recx(pg_temp.j('p'), 'succeeded', p_events,
    p_candidates, p_listings, coalesce(p_drops, pg_temp.dz()),
    coalesce(p_returned, pg_catalog.jsonb_array_length(p_events)
      + pg_catalog.jsonb_array_length(p_candidates) + pg_catalog.jsonb_array_length(p_listings)
      + (select pg_catalog.sum(entry.value::integer)::integer
        from pg_catalog.jsonb_each_text(coalesce(p_drops, pg_temp.dz())) as entry(key, value))))
    ->> 'outcome', 'null')
$function$;
grant execute on function pg_temp.bad(text, jsonb, jsonb, jsonb, jsonb, integer) to public;
select is((select pg_catalog.string_agg(attempt.value, ',' order by attempt.value collate "C")
  from (values
    (pg_temp.bad('a_person_key', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'leadership_exits', 'exit_ceo', 'high', 5, 'ceo')
        || '{"personName": "Jane Example"}'::jsonb))),
    (pg_temp.bad('b_missing_publisher', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5) - 'publisher'))),
    (pg_temp.bad('c_strength', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'medium', 5)))),
    (pg_temp.bad('d_leader_on_other', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5, 'ceo')))),
    (pg_temp.bad('e_exit_without_role', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'leadership_exits', 'exit_ceo', 'high', 5, null)))),
    (pg_temp.bad('f_wrong_role', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'leadership_exits', 'exit_ceo', 'high', 5, 'founder')))),
    (pg_temp.bad('g_tomorrow', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', -1)))),
    (pg_temp.bad('h_before_window', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 91)))),
    (pg_temp.bad('i_not_a_day', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5) || '{"occurredOn": "2026-02-30"}'::jsonb))),
    (pg_temp.bad('j_date_null', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5) || '{"occurredOn": null}'::jsonb))),
    (pg_temp.bad('k_http', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5)
        || '{"sourceUrl": "http://news.example.test/story-1"}'::jsonb))),
    (pg_temp.bad('l_other_publisher', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5) || '{"publisher": "other.example.test"}'::jsonb))),
    (pg_temp.bad('m_company_not_an_id', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5) || '{"marketCompanyId": "Example Company"}'::jsonb))),
    (pg_temp.bad('n_other_kind', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'other', 'none', 'high', 5)))),
    (pg_temp.bad('o_data_rule_kind', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'stalled_funding', 'scale_major', 'high', 5)))),
    (pg_temp.bad('p_url_with_space', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5, null, 'a b')))),
    (pg_temp.bad('q_events_count_off', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-003', 'layoffs', 'scale_major', 'high', 5)), '[]'::jsonb, '[]'::jsonb, null, 2)),
    (pg_temp.bad('r_unconfirmed_not_zero', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
      pg_temp.dz('{"company_unconfirmed": 1}'::jsonb))),
    (pg_temp.bad('s_medium_candidate', '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Acme Robotics', null, 'layoffs', 'scale_notable', 5, null, 'story-9', 'news.example.test', 'medium')))),
    (pg_temp.bad('t_candidate_name_201', '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand(repeat('n', 201), null, 'layoffs', 'scale_major', 5)))),
    (pg_temp.bad('u_candidate_name_missing', '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Acme', null, 'layoffs', 'scale_major', 5) - 'name'))),
    (pg_temp.bad('v_six_candidates', '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('One', null, 'layoffs', 'scale_major', 5), pg_temp.cand('Two', null, 'layoffs', 'scale_major', 5),
      pg_temp.cand('Three', null, 'layoffs', 'scale_major', 5), pg_temp.cand('Four', null, 'layoffs', 'scale_major', 5),
      pg_temp.cand('Five', null, 'layoffs', 'scale_major', 5), pg_temp.cand('Six', null, 'layoffs', 'scale_major', 5)))),
    (pg_temp.bad('w_listing_with_kind', '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-003', 5) || '{"kind": "company_listed"}'::jsonb))),
    (pg_temp.bad('x_listing_tomorrow', '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-003', -1)))),
    (pg_temp.bad('y_events_not_array', null)),
    (pg_temp.bad('z_drops_missing_key', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '{"duplicate": 0}'::jsonb, 0)),
    (pg_temp.bad('za_other_company_event', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-004', 'layoffs', 'scale_major', 'high', 5)))),
    (pg_temp.bad('zb_other_company_listing', '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-004', 5)))),
    (pg_temp.bad('zc_candidate_on_a_company_task', '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Acme Robotics', null, 'layoffs', 'scale_major', 5))))
  ) as attempt(value)),
  'a_person_key=invalid_request,b_missing_publisher=invalid_request,c_strength=invalid_request,'
  || 'd_leader_on_other=invalid_request,e_exit_without_role=invalid_request,'
  || 'f_wrong_role=invalid_request,g_tomorrow=invalid_request,h_before_window=invalid_request,'
  || 'i_not_a_day=invalid_request,j_date_null=invalid_request,k_http=invalid_request,'
  || 'l_other_publisher=invalid_request,m_company_not_an_id=invalid_request,'
  || 'n_other_kind=invalid_request,o_data_rule_kind=invalid_request,'
  || 'p_url_with_space=invalid_request,q_events_count_off=invalid_request,'
  || 'r_unconfirmed_not_zero=invalid_request,s_medium_candidate=invalid_request,'
  || 't_candidate_name_201=invalid_request,u_candidate_name_missing=invalid_request,'
  || 'v_six_candidates=invalid_request,w_listing_with_kind=invalid_request,'
  || 'x_listing_tomorrow=invalid_request,y_events_not_array=invalid_request,'
  || 'z_drops_missing_key=invalid_request,'
  || 'za_other_company_event=invalid_request,zb_other_company_listing=invalid_request,'
  || 'zc_candidate_on_a_company_task=invalid_request',
  'a planted name, an unknown key, a strength or role the detail does not give, a day outside the window, a page that is not https or whose host is not the publisher, a medium candidate, a miscounted answer, and an event, a listing or a candidate under a company task that names another company are each refused');
select is(pg_temp.ts(pg_temp.j('p')) || '|' || pg_temp.ai(pg_temp.j('p')) || '|' || pg_temp.sg('mn-003')
    || '|' || pg_temp.cs(pg_temp.j('p')) || '|' || pg_temp.rs(pg_temp.j('p')),
  'researching:-:0:0:0:0:0|processing:-:0:0:0:-:-:-:-:-|none|none|news_research:reserved:500000:-:-',
  'and every refusal wrote nothing: the call is still open, holding its price');
select is(pg_temp.recs(pg_temp.j('p'), pg_catalog.jsonb_build_array(
    pg_temp.ev('mn-003', 'hiring_freeze', 'freeze_partial', 'low', 3)))
  ->> 'outcome', 'recorded', 'the same task then records a valid answer');

-- ---------------------------------------------------------------------------
-- The same event from an industry task and a company task is stored once
-- ---------------------------------------------------------------------------

select pg_temp.u(pg_temp.job('ind', null, 'Industry 02'));
select pg_temp.u(pg_temp.job('c4', 'mn-004'));
select pg_temp.u(pg_temp.clm(pg_temp.j('ind')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('ind')));
select is((select (begun.result -> 'context_json') - 'rules' - 'knownCompanies'
    from nr_begun as begun where begun.job_id = pg_temp.j('ind')),
  pg_catalog.jsonb_build_object('scope', 'industry', 'industryLabel', 'Industry 02', 'company', null,
    'researchFrom', pg_temp.dayt(90), 'researchTo', pg_temp.dayt(0), 'lookbackDays', 90,
    'dedupeDays', 14, 'confirmationsPerTask', 5),
  'an industry task is given its label and no company');
select is((select pg_catalog.jsonb_array_length(begun.result -> 'context_json' -> 'knownCompanies')
      = (select pg_catalog.count(*) from app.market_companies)
      and (begun.result -> 'context_json' -> 'knownCompanies' -> 0) - 'id' =
        '{"name": "Market 1", "state": "tracked", "domain": null}'::jsonb
    from nr_begun as begun where begun.job_id = pg_temp.j('ind')), true,
  'and every market company, tracked or dormant, with its name, domain and state, to match against');
select is(pg_temp.recs(pg_temp.j('ind'), pg_catalog.jsonb_build_array(
    pg_temp.ev('mn-004', 'layoffs', 'scale_notable', 'medium', 3))) ->> 'signals_inserted', '1',
  'the industry task stores the event');
select pg_temp.u(pg_temp.clm(pg_temp.j('c4')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('c4')));
select is((select pg_catalog.jsonb_build_object('outcome', recorded.value ->> 'outcome',
      'inserted', recorded.value -> 'signals_inserted', 'duplicates', recorded.value -> 'duplicates')
    from (select pg_temp.recs(pg_temp.j('c4'), pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-004', 'layoffs', 'scale_major', 'high', 3, null, 'story-3'),
      pg_temp.ev('mn-004', 'layoffs', 'scale_notable', 'medium', 8, null, 'story-4'),
      pg_temp.ev('mn-004', 'layoffs', 'scale_notable', 'medium', 17, null, 'story-5'),
      pg_temp.ev('mn-004', 'layoffs', 'scale_small', 'low', 18, null, 'story-6'),
      pg_temp.ev('mn-004', 'hiring_freeze', 'freeze_company_wide', 'medium', 3, null, 'story-7'))) as value) as recorded),
  '{"outcome": "recorded", "inserted": 2, "duplicates": 3}'::jsonb,
  'the company task finds the same day, five days apart and fourteen days apart already stored, and stores fifteen days apart and another kind');
select is(pg_temp.sg('mn-004'),
  'layoffs:low:-18:false:news_research:true:true:news:layoffs:' || pg_temp.dayt(18)
  || ',hiring_freeze:medium:-3:false:news_research:true:true:news:hiring_freeze:' || pg_temp.dayt(3)
  || ',layoffs:medium:-3:false:news_research:true:true:news:layoffs:' || pg_temp.dayt(3),
  'so the first one stored keeps its strength and exactly three rows exist');
select is(pg_temp.ts(pg_temp.j('c4')) || '|' || pg_temp.ds(pg_temp.j('c4')), 'recorded:recorded:5:2:3:0:0|duplicate=3',
  'and the task counts three duplicates');
select is(pg_temp.ts(pg_temp.j('ind')) || '|' || pg_temp.ds(pg_temp.j('ind')), 'recorded:recorded:1:1:0:0:0|none',
  'while the industry task counts its one');
select is((select signal_row.evidence_json ->> 'scope' from app.market_signals as signal_row
    where signal_row.market_company_id = pg_temp.mid('mn-004') and signal_row.kind = 'layoffs'
      and signal_row.occurred_on = pg_temp.day(3)), 'industry',
  'and the stored one says it came from the industry task');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
    origin, strength, occurred_on, source_url, dedupe_key) values (%L, 'layoffs', 'news_research',
    'low', %L, 'https://news.example.test/z', 'news:layoffs:' || %L)$q$, pg_temp.mid('mn-004'),
    pg_temp.day(3), pg_temp.dayt(3))), 'market_signals_dedupe_key',
  'and the signal table''s own key backs the same day');


-- ---------------------------------------------------------------------------
-- A strong event for an untracked company is confirmed by Exa before it is tracked
-- ---------------------------------------------------------------------------

select pg_temp.mc('mn-090', 'dormant');
select pg_temp.u(pg_temp.job('cd', null, 'Industry 03'));
select pg_temp.u(pg_temp.clm(pg_temp.j('cd')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('cd')));
select is((select pg_catalog.jsonb_build_object('outcome', recorded.value ->> 'outcome',
      'candidates', recorded.value -> 'candidates_queued', 'inserted', recorded.value -> 'signals_inserted')
    from (select pg_temp.recs(pg_temp.j('cd'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Acme Robotics', 'acme-robotics.example.test', 'layoffs', 'scale_major', 6, null, 'story-10'),
      pg_temp.cand('Quartz Labs', null, 'acquired', 'deal_completed', 4, null, 'story-11'),
      pg_temp.cand('Dormant Holdings', 'dormant-holdings.example.test', 'down_round', 'valuation_cut', 9, null, 'story-12'),
      pg_temp.cand('Slow Systems', null, 'leadership_exits', 'exit_founder', 12, 'founder', 'story-13'),
      pg_temp.cand('Rate Limited Inc', 'ratelimited.example.test', 'layoffs', 'scale_major', 2, null, 'story-14'))) as value) as recorded),
  '{"outcome": "recorded", "candidates": 5, "inserted": 0}'::jsonb,
  'five strong events for untracked companies are queued as candidates and no signal is stored');
select is(pg_temp.ts(pg_temp.j('cd')) || '|' || pg_temp.cs(pg_temp.j('cd')),
  'confirming:-:5:0:0:5:0|1:pending:true:true:-:-:-:false,2:pending:true:false:-:-:-:false,'
  || '3:pending:true:true:-:-:-:false,4:pending:true:false:-:-:-:false,5:pending:true:true:-:-:-:false',
  'the task is confirming and each candidate holds the model''s name and its domain, when it wrote one');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies
    where name in ('Acme Robotics', 'Quartz Labs', 'Dormant Holdings')$q$), '0',
  'and nothing the model named is tracked');
select is(pg_temp.rel(pg_temp.j('cd')), 'released', 'the research step releases the claim');
select is((select pg_catalog.jsonb_build_object('outcome', claimed.value ->> 'outcome',
      'state', claimed.value ->> 'research_state', 'status', claimed.value ->> 'task_status',
      'pending', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name', entry.value ->> 'name',
          'domain', entry.value -> 'domain', 'queryText', entry.value ->> 'queryText')
          order by entry.position)
        from pg_catalog.jsonb_array_elements(claimed.value -> 'pending_candidates')
          with ordinality as entry(value, position)))
    from (select pg_temp.clm(pg_temp.j('cd')) as value) as claimed),
  pg_catalog.jsonb_build_object('outcome', 'claimed', 'state', 'settled', 'status', 'confirming',
    'pending', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('name', 'Acme Robotics', 'domain', 'acme-robotics.example.test',
        'queryText', 'Acme Robotics acme-robotics.example.test'),
      pg_catalog.jsonb_build_object('name', 'Quartz Labs', 'domain', null, 'queryText', 'Quartz Labs'),
      pg_catalog.jsonb_build_object('name', 'Dormant Holdings', 'domain', 'dormant-holdings.example.test',
        'queryText', 'Dormant Holdings dormant-holdings.example.test'),
      pg_catalog.jsonb_build_object('name', 'Slow Systems', 'domain', null, 'queryText', 'Slow Systems'),
      pg_catalog.jsonb_build_object('name', 'Rate Limited Inc', 'domain', 'ratelimited.example.test',
        'queryText', 'Rate Limited Inc ratelimited.example.test'))),
  'the confirmation step claims the task and is told the five candidates and the text to send Exa');

select is(pg_temp.bl(pg_temp.j('cd'), 1) ->> 'outcome', 'admitted', 'the first lookup is admitted');
select is(pg_temp.cs(pg_temp.j('cd')) || '|' || pg_temp.rs(pg_temp.j('cd')),
  '1:dispatching:true:true:-:-:-:false,2:pending:true:false:-:-:-:false,3:pending:true:true:-:-:-:false,'
  || '4:pending:true:false:-:-:-:false,5:pending:true:true:-:-:-:false'
  || '|news_research:settled:500000:120000:true,exa_company_lookup:reserved:7000:-:-',
  'it is dispatching with a reservation at the policy''s lookup price, written before the call');
select is(pg_temp.bl(pg_temp.j('cd'), 1) ->> 'outcome', 'already_settled',
  'a lookup begun twice is refused, so no company is sent twice');
select is(pg_temp.sl(pg_temp.j('cd'), 1, 'resolved', 'exa-acme', 'Acme Robotics Inc',
    'acme-robotics.example.test'),
  '{"outcome": "recorded", "signal_outcome": "inserted"}'::jsonb,
  'Exa returned the company: it is tracked and the event is stored');
select is(pg_temp.co('exa-acme') || '|' || pg_temp.cname('exa-acme'),
  'tracked:news_event:-:-:false|Acme Robotics Inc|acme-robotics.example.test',
  'the company is tracked as a news event, under the name Exa gave and not the model''s');
select is(pg_temp.sg('exa-acme'),
  'layoffs:high:-6:false:news_research:true:true:news:layoffs:' || pg_temp.dayt(6),
  'and holds the event as one signal');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_companies
    where name = 'Acme Robotics'$q$), '0', 'no company is named as the model wrote it');
select is(pg_temp.cs(pg_temp.j('cd')),
  '1:confirmed:false:false:-:7000:exa-acme:true,2:pending:true:false:-:-:-:false,'
  || '3:pending:true:true:-:-:-:false,4:pending:true:false:-:-:-:false,5:pending:true:true:-:-:-:false',
  'the candidate is confirmed and the model''s name and domain are cleared');


-- Settles the first candidate of a task again, as a retried step would, and says what came of it.
create function pg_temp.settle_twice(p_job uuid) returns text language sql as $function$
  select (pg_temp.sl(p_job, 1, 'resolved', 'exa-acme', 'Acme Robotics Inc',
    'acme-robotics.example.test') ->> 'outcome') || ':' || coalesce(
      pg_temp.sl(p_job, 1, 'resolved', 'exa-acme', 'Acme Robotics Inc',
        'acme-robotics.example.test') ->> 'signal_outcome', 'null')
$function$;
grant execute on function pg_temp.settle_twice(uuid) to public;
select is(pg_temp.bl(pg_temp.j('cd'), 2) ->> 'outcome', 'admitted', 'the second lookup is admitted');
select is(pg_temp.sl(pg_temp.j('cd'), 2, 'unresolved'),
  '{"outcome": "recorded", "signal_outcome": null}'::jsonb,
  'Exa returned no company that matches: nothing is tracked');
select is(pg_temp.cs(pg_temp.j('cd')) || '|' || pg_temp.q($q$select pg_catalog.count(*)::text
    from app.market_companies where entry_reason = 'news_event'$q$),
  '1:confirmed:false:false:-:7000:exa-acme:true,2:unconfirmed:false:false:-:7000:-:false,'
  || '3:pending:true:true:-:-:-:false,4:pending:true:false:-:-:-:false,5:pending:true:true:-:-:-:false|1',
  'the candidate is unconfirmed, its text is cleared and the one company tracked from news stays one');
select is(pg_temp.bl(pg_temp.j('cd'), 3) ->> 'outcome', 'admitted', 'the third lookup is admitted');
select is(pg_temp.sl(pg_temp.j('cd'), 3, 'resolved', 'mn-090', 'Dormant Holdings Ltd',
    'dormant-holdings.example.test'),
  '{"outcome": "recorded", "signal_outcome": "inserted"}'::jsonb,
  'Exa returned a company that was dormant: it is tracked again and the event is stored');
select is(pg_temp.co('mn-090') || '|' || pg_temp.sg('mn-090'),
  'tracked:role_target:-:-:false|down_round:high:-9:false:news_research:true:true:news:down_round:'
  || pg_temp.dayt(9), 'its entry reason is the first one and its quiet day is gone');
select is(pg_temp.q($q$select (quiet_since is null)::text from app.market_companies
    where exa_company_id = 'mn-090'$q$), 'true', 'a dormant company is revived, not duplicated');
select is(pg_temp.bl(pg_temp.j('cd'), 4) ->> 'outcome', 'admitted', 'the fourth lookup is admitted');
select is(pg_temp.sl(pg_temp.j('cd'), 4, 'ambiguous', null, null, null, 7000, false, 'provider_timeout'),
  '{"outcome": "recorded", "signal_outcome": null}'::jsonb,
  'an answer that is unknown is recorded at the standard price, not reported');
select is(pg_temp.bl(pg_temp.j('cd'), 5) ->> 'outcome', 'admitted', 'the fifth lookup is admitted');
select is(pg_temp.sl(pg_temp.j('cd'), 5, 'not_sent', null, null, null, 0, false, 'provider_rate_limited'),
  '{"outcome": "recorded", "signal_outcome": null}'::jsonb,
  'a lookup that never reached Exa is recorded as not sent');
select is(pg_temp.cs(pg_temp.j('cd')),
  '1:confirmed:false:false:-:7000:exa-acme:true,2:unconfirmed:false:false:-:7000:-:false,'
  || '3:confirmed:false:false:-:7000:mn-090:true,4:uncertain:false:false:provider_timeout:7000:-:false,'
  || '5:not_sent:false:false:provider_rate_limited:0:-:false',
  'each candidate ends in its own state and none holds the model''s text');
select is(pg_temp.rs(pg_temp.j('cd')),
  'news_research:settled:500000:120000:true,exa_company_lookup:settled:7000:7000:true,'
  || 'exa_company_lookup:settled:7000:7000:true,exa_company_lookup:settled:7000:7000:true,'
  || 'exa_company_lookup:settled:7000:7000:false,exa_company_lookup:not_sent:7000:0:false',
  'the market''s daily cap paid for the research and every lookup, and the unsent one gave its price back');
select is(pg_temp.ts(pg_temp.j('cd')) || '|' || pg_temp.ds(pg_temp.j('cd')),
  'confirming:-:5:2:0:5:0|company_unconfirmed=3',
  'two signals were stored and three events were dropped as unconfirmed');
select is(pg_temp.ledger(), true, 'the ledger adds up after the lookups');
select is(pg_temp.settle_twice(pg_temp.j('cd')), 'unchanged:null',
  'a lookup settled twice charges nothing twice');
select pg_temp.u(pg_temp.rel(pg_temp.j('cd')));
select is((select pg_catalog.jsonb_agg(entry.value order by entry.value)
    from pg_catalog.jsonb_array_elements_text(pg_temp.clm(pg_temp.j('cd')) -> 'recompute_company_ids')
      as entry(value)),
  (select pg_catalog.jsonb_agg(company_row.id::text order by company_row.id::text)
    from app.market_companies as company_row where company_row.exa_company_id in ('exa-acme', 'mn-090')),
  'the claim lists the two companies the task changed, for the evaluation after it');
select is(pg_temp.cmp(pg_temp.j('cd')), 'completed', 'the task is completed');
select is(pg_temp.js(pg_temp.j('cd')) || '|' || pg_temp.ts(pg_temp.j('cd')) || '|' || pg_temp.ds(pg_temp.j('cd')),
  'succeeded:-:recorded:false|recorded:recorded:5:2:0:5:0|company_unconfirmed=3',
  'and recorded with every lookup settled');

-- A candidate the task ended without looking up goes unsent, and one whose text mentions a
-- protected attribute is refused without a call.
select pg_temp.u(pg_temp.job('cd2', null, 'Industry 04'));
select pg_temp.u(pg_temp.clm(pg_temp.j('cd2')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('cd2')));
select is(pg_temp.recs(pg_temp.j('cd2'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('First Co', null, 'layoffs', 'scale_major', 6, null, 'story-20'),
      pg_temp.cand('Second Co', null, 'layoffs', 'scale_major', 7, null, 'story-21'),
      pg_temp.cand('Third Co', null, 'layoffs', 'scale_major', 8, null, 'story-22')))
  ->> 'candidates_queued', '3', 'a task queues three candidates');
select pg_temp.u(pg_temp.rel(pg_temp.j('cd2')));
select pg_temp.u(pg_temp.clm(pg_temp.j('cd2')));
select is(pg_temp.bl(pg_temp.j('cd2'), 1) ->> 'outcome', 'admitted', 'the first is looked up');
select is(pg_temp.sl(pg_temp.j('cd2'), 1, 'unresolved') ->> 'outcome', 'recorded', 'and not found');
select is(pg_temp.bl(pg_temp.j('cd2'), 2, 'query_refused') ->> 'outcome', 'query_refused',
  'the second mentions a protected attribute and is refused without a lookup');
select is(pg_temp.cs(pg_temp.j('cd2')) || '|' || pg_temp.rs(pg_temp.j('cd2')),
  '1:unconfirmed:false:false:-:7000:-:false,2:refused:false:false:-:-:-:false,3:pending:true:false:-:-:-:false'
  || '|news_research:settled:500000:120000:true,exa_company_lookup:settled:7000:7000:true',
  'it holds no reservation and no text');
select is(pg_temp.cmp(pg_temp.j('cd2')), 'completed', 'the task is completed with the third never looked up');
select is(pg_temp.cs(pg_temp.j('cd2')) || '|' || pg_temp.ds(pg_temp.j('cd2')),
  '1:unconfirmed:false:false:-:7000:-:false,2:refused:false:false:-:-:-:false,3:not_sent:false:false:-:-:-:false'
  || '|company_unconfirmed=3',
  'so it goes unsent without its text, and all three events are dropped as unconfirmed');
select is(pg_temp.bl(pg_temp.j('cd2'), 3) ->> 'outcome', 'stale',
  'and a lookup begun after the claim ended is stale');
select is(pg_temp.ledger(), true, 'the ledger still adds up');


-- ---------------------------------------------------------------------------
-- Spend comes first: no room under the day's cap, no call
-- ---------------------------------------------------------------------------

create temporary table nr_marks (key text primary key, value text not null) on commit drop;
grant all on nr_marks to public;
create function pg_temp.mark(p_key text) returns void language plpgsql as $function$
begin
  insert into nr_marks (key, value)
  values (p_key, pg_catalog.split_part(pg_temp.rn(), ':', 1) || ':' || pg_catalog.split_part(pg_temp.rn(), ':', 2))
  on conflict (key) do update set value = excluded.value;
end
$function$;
create function pg_temp.same(p_key text) returns boolean language sql as $function$
  select pg_catalog.split_part(pg_temp.rn(), ':', 1) || ':' || pg_catalog.split_part(pg_temp.rn(), ':', 2)
    = (select value from nr_marks where key = p_key)
$function$;
-- What the day holds and has spent, as it was when marked, to compare after a refusal.
-- Leaves the day exactly this much room under its cap, in millionths of a dollar.
create function pg_temp.capnow(p_room bigint) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.market_refresh_runs set
      daily_cap_micro_usd = cost_micro_usd + reserved_micro_usd + %L
    where run_date = pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp()))$q$, p_room))
$function$;
-- A task of a company, claimed and begun, so its call is open.
create function pg_temp.opened(p_label text, p_exa text, p_industry text default null,
  p_ago integer default 0) returns text language plpgsql as $function$
begin
  perform pg_temp.job(p_label, p_exa, p_industry, p_ago);
  perform pg_temp.clm(pg_temp.j(p_label));
  return pg_temp.bgn(pg_temp.j(p_label)) ->> 'outcome';
end
$function$;
grant execute on all functions in schema pg_temp to public;

select pg_temp.mark('before_cap');
select pg_temp.u(pg_temp.job('cap1', 'mn-005'));
select pg_temp.u(pg_temp.clm(pg_temp.j('cap1')));
select pg_temp.capnow(499999);
select is(pg_temp.bgn(pg_temp.j('cap1')) ->> 'outcome', 'cap_reached',
  'given a day with 499,999 of room, the begin answers cap_reached');
select is(pg_temp.tl(pg_temp.j('cap1')) || '|' || pg_temp.ai(pg_temp.j('cap1')) || '|' || pg_temp.rs(pg_temp.j('cap1')),
  'false:false:false|none|none', 'and no AI run, prompt link or reservation was written');
select is(pg_temp.ts(pg_temp.j('cap1')) || '|' || pg_temp.js(pg_temp.j('cap1')),
  'cap_reached:cap_reached:0:0:0:0:0|failed:cap_reached:cap_reached:false',
  'the task and its job end cap_reached and the claim is gone');
select is(pg_temp.same('before_cap'), true, 'and the day holds and spends exactly what it did');
select pg_temp.capnow(500000);
select is(pg_temp.opened('cap2', 'mn-006'), 'admitted', 'with exactly 500,000 of room the call is admitted');
select is(pg_temp.recs(pg_temp.j('cap2')) ->> 'outcome', 'recorded', 'and its answer is recorded');
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 50000000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- The same for a candidate's lookup at 7,000.
select pg_temp.u(pg_temp.opened('cap3', null, 'Industry 05'));
select is(pg_temp.recs(pg_temp.j('cap3'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Cap One', null, 'layoffs', 'scale_major', 6, null, 'story-30'),
      pg_temp.cand('Cap Two', null, 'layoffs', 'scale_major', 7, null, 'story-31')))
  ->> 'candidates_queued', '2', 'a task queues two candidates');
select pg_temp.u(pg_temp.rel(pg_temp.j('cap3')));
select pg_temp.u(pg_temp.clm(pg_temp.j('cap3')));
select pg_temp.mark('before_lookup_cap');
select pg_temp.capnow(6999);
select is(pg_temp.bl(pg_temp.j('cap3'), 1) ->> 'outcome', 'cap_reached',
  'given 6,999 of room the lookup answers cap_reached');
select is(pg_temp.cs(pg_temp.j('cap3')) || '|' || pg_temp.rs(pg_temp.j('cap3')),
  '1:cap_reached:false:false:-:-:-:false,2:pending:true:false:-:-:-:false|news_research:settled:500000:120000:true',
  'so no reservation was written and the candidate lost the model''s text');
select is(pg_temp.same('before_lookup_cap') and pg_temp.ds(pg_temp.j('cap3')) = 'company_unconfirmed=1', true,
  'and the day and the drop counts changed only by that one event');
select pg_temp.capnow(7000);
select is(pg_temp.bl(pg_temp.j('cap3'), 2) ->> 'outcome', 'admitted', 'with exactly 7,000 the lookup is admitted');
select is(pg_temp.sl(pg_temp.j('cap3'), 2, 'unresolved') ->> 'outcome', 'recorded', 'and settled');
select is(pg_temp.cmp(pg_temp.j('cap3')), 'completed', 'and the task completes');
select pg_temp.x($q$update app.market_refresh_runs set daily_cap_micro_usd = 50000000
  where run_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- ---------------------------------------------------------------------------
-- A refused, unreadable or failed answer stores nothing
-- ---------------------------------------------------------------------------

create function pg_temp.failed(p_label text, p_exa text, p_code text, p_cost bigint,
  p_cost_status text, p_usage text, p_input integer, p_output integer) returns text
language plpgsql as $function$
begin
  perform pg_temp.opened(p_label, p_exa);
  return pg_temp.recf(pg_temp.j(p_label), p_code, p_cost, p_cost_status, p_usage, p_input,
    p_output) ->> 'outcome';
end
$function$;
grant execute on function pg_temp.failed(text, text, text, bigint, text, text, integer, integer) to public;

select is(pg_temp.failed('f1', 'mn-007', 'provider_refused', 90000, 'calculated', 'reported', 800, 100),
  'recorded', 'a refused answer is recorded');
select is(pg_temp.ts(pg_temp.j('f1')) || '|' || pg_temp.js(pg_temp.j('f1')) || '|' || pg_temp.ai(pg_temp.j('f1'))
    || '|' || pg_temp.rs(pg_temp.j('f1')),
  'failed:provider_refused:0:0:0:0:0|failed:provider_refused:provider_refused:false'
  || '|failed:provider_refused:800:100:0:-:reported:calculated:90000:-'
  || '|news_research:settled:500000:90000:true',
  'the task and the job fail with the code, the run keeps its usage and priced cost, and the reservation settles at it');
select is(pg_temp.sg('mn-007') || '|' || pg_temp.cs(pg_temp.j('f1')) || '|' || pg_temp.co('mn-007'),
  'none|none|tracked:role_target:-:-:false', 'no signal, no candidate and no listing was written');
select is(pg_temp.failed('f2', 'mn-008', 'market_news_output_invalid', null, 'unknown', 'unknown', 0, 0),
  'recorded', 'an unreadable answer is recorded');
select is(pg_temp.ai(pg_temp.j('f2')) || '|' || pg_temp.rs(pg_temp.j('f2')) || '|' || pg_temp.ts(pg_temp.j('f2')),
  'failed:market_news_output_invalid:0:0:0:-:unknown:unknown:-:-|news_research:settled:500000:500000:false'
  || '|failed:market_news_output_invalid:0:0:0:0:0',
  'with no usage measured it is charged the reserve, not reported');
select is(pg_temp.failed('f3', 'mn-009', 'market_news_sources_invalid', null, 'unpriced', 'reported', 900, 50),
  'recorded', 'an answer whose search results cannot be read is recorded');
select is(pg_temp.ai(pg_temp.j('f3')) || '|' || pg_temp.rs(pg_temp.j('f3')),
  'failed:market_news_sources_invalid:900:50:0:-:reported:unpriced:-:-|news_research:settled:500000:500000:false',
  'usage that could not be priced is charged the reserve, not reported');
select is(pg_temp.sg('mn-008') || '|' || pg_temp.sg('mn-009') || '|' || pg_temp.ledger()::text,
  'none|none|true', 'neither stored a signal and the ledger adds up');

select pg_temp.mark('before_uncharged');
select is(pg_temp.failed('f4', 'mn-010', 'configuration_unavailable', null, 'unknown', 'unknown', 0, 0),
  'recorded', 'a call that was never made for want of a key is recorded');
select is(pg_temp.rs(pg_temp.j('f4')) || '|' || pg_temp.same('before_uncharged')::text,
  'news_research:not_sent:500000:0:false|true',
  'its reservation is given back at no cost and the day holds and spends what it did');
select is(pg_temp.failed('f5', 'mn-011', 'provider_credits_exhausted', null, 'unknown', 'unknown', 0, 0),
  'recorded', 'a call the provider refused for credits is recorded');
select is(pg_temp.rs(pg_temp.j('f5')) || '|' || pg_temp.same('before_uncharged')::text,
  'news_research:not_sent:500000:0:false|true', 'and charged nothing');
select pg_temp.mark('before_rate_limited');
select is(pg_temp.failed('f6', 'mn-012', 'provider_rate_limited', null, 'unknown', 'unknown', 0, 0),
  'recorded', 'a rate-limited call is recorded');
select is(pg_temp.rs(pg_temp.j('f6')) || '|' || pg_temp.js(pg_temp.j('f6')),
  'news_research:settled:500000:500000:false|failed:provider_rate_limited:provider_rate_limited:false',
  'and charged the reserve, as a call that may have been paid for');

-- A failed call that carries events is refused and leaves the call open.
select pg_temp.u(pg_temp.opened('f7', 'mn-013'));
select is(pg_temp.recx(pg_temp.j('f7'), 'failed', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-013', 'layoffs', 'scale_major', 'high', 5)), null, null, null, 0, 'provider_refused')
    ->> 'outcome', 'invalid_request', 'a failed call with a non-null events list is refused');
create function pg_temp.fx(p_job uuid, p_candidates jsonb, p_listings jsonb, p_drops jsonb,
  p_returned integer, p_error text) returns text language sql as $function$
  select pg_temp.recx(p_job, 'failed', null, p_candidates, p_listings, p_drops, p_returned,
    p_error) ->> 'outcome'
$function$;
grant execute on function pg_temp.fx(uuid, jsonb, jsonb, jsonb, integer, text) to public;
select is(pg_temp.fx(pg_temp.j('f7'), '[]'::jsonb, null, null, 0, 'provider_refused') || ':'
    || pg_temp.fx(pg_temp.j('f7'), null, '[]'::jsonb, null, 0, 'provider_refused') || ':'
    || pg_temp.fx(pg_temp.j('f7'), null, null, pg_temp.dz(), 0, 'provider_refused') || ':'
    || pg_temp.fx(pg_temp.j('f7'), null, null, null, 1, 'provider_refused') || ':'
    || pg_temp.fx(pg_temp.j('f7'), null, null, null, 0, 'provider_exploded'),
  'invalid_request:invalid_request:invalid_request:invalid_request:invalid_request',
  'so is one with candidates, listings, drop counts, a count of events or a code the adapter does not have');
select is(pg_temp.ai(pg_temp.j('f7')) || '|' || pg_temp.ts(pg_temp.j('f7')),
  'processing:-:0:0:0:-:-:-:-:-|researching:-:0:0:0:0:0', 'and the call is still open');
select is(pg_temp.recx(pg_temp.j('f7'), 'succeeded', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    pg_temp.dz(), 0, 'provider_refused') ->> 'outcome', 'invalid_request',
  'a succeeded call that carries an error code is refused');
select is(pg_temp.recx(pg_temp.j('f7'), 'succeeded', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    pg_temp.dz(), 0, null, 1000, 200, 'unknown') ->> 'outcome', 'invalid_request',
  'as is one that reports tokens and calls the usage unknown');
select is(pg_temp.recx(pg_temp.j('f7'), 'succeeded', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    pg_temp.dz(), 0, null, 1000, 200, 'reported', 5) ->> 'outcome', 'invalid_request',
  'or one that reports more than four search calls');
select is(pg_temp.recx(pg_temp.j('f7'), 'succeeded', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    pg_temp.dz(), 0, null, 1000, 200, 'reported', 2, 'resp_synthetic_2', 120000, 'unknown')
    ->> 'outcome', 'invalid_request', 'or a cost that does not agree with its status');
select is(pg_temp.recx(pg_temp.j('f7'), 'succeeded', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
    pg_temp.dz(), 0, null, 1000, 200, 'reported', 2, 'resp_synthetic_2', 120000, 'calculated',
    pg_temp.tid(8888)) ->> 'outcome', 'not_found', 'and an AI run that is not the task''s is not found');
select is(pg_temp.recf(pg_temp.j('f7'), 'provider_refused', 90000, 'calculated', 'reported', 10, 5) ->> 'outcome',
  'recorded', 'a valid failure then ends it');

-- The fail door ends a task that sent no call.
select pg_temp.u(pg_temp.job('fz', 'mn-014'));
select pg_temp.u(pg_temp.clm(pg_temp.j('fz')));
select is(pg_temp.fl(pg_temp.j('fz'), 'provider_refused'), 'invalid_request', 'only the unconfigured research may end a task without a call');
select is(pg_temp.fl(pg_temp.j('fz'), 'configuration_unavailable', pg_temp.tid(8888)), 'stale',
  'and only for the claim that holds the job');
select is(pg_temp.fl(pg_temp.j('fz'), 'configuration_unavailable'), 'ended', 'it ends the task');
select is(pg_temp.ts(pg_temp.j('fz')) || '|' || pg_temp.js(pg_temp.j('fz')) || '|' || pg_temp.tl(pg_temp.j('fz'))
    || '|' || pg_temp.rs(pg_temp.j('fz')),
  'failed:configuration_unavailable:0:0:0:0:0|failed:configuration_unavailable:configuration_unavailable:false|false:false:false|none',
  'and its job, with no AI run and no reservation');
select pg_temp.u(pg_temp.opened('fy', 'mn-015'));
select is(pg_temp.fl(pg_temp.j('fy'), 'configuration_unavailable'), 'invalid_request',
  'a task that has begun cannot be ended without a call: its call may have been sent');


-- ---------------------------------------------------------------------------
-- Fail closed: a stale claim, a crash after the call, a past day, no prompt, a retried step
-- ---------------------------------------------------------------------------

select pg_temp.u(pg_temp.job('g', 'mn-016'));
select pg_temp.u(pg_temp.clm(pg_temp.j('g')));
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_news_research(%L, %L)$q$,
      pg_temp.j('g'), pg_temp.tid(8888))) ->> 'outcome'
  || ':' || pg_temp.rel(pg_temp.j('g'), pg_temp.tid(8888))
  || ':' || pg_temp.cmp(pg_temp.j('g'), 'recorded', pg_temp.tid(8888))
  || ':' || pg_temp.fl(pg_temp.j('g'), 'configuration_unavailable', pg_temp.tid(8888))
  || ':' || (pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_news_company_lookup(%L, %L, %L, null)$q$,
      pg_temp.j('g'), pg_temp.tid(8888), pg_temp.tid(8889))) ->> 'outcome'),
  'stale:stale:stale:stale:stale',
  'every fenced door refuses another claim''s token as stale');
select is(pg_temp.rs(pg_temp.j('g')) || '|' || pg_temp.js(pg_temp.j('g')) || '|' || pg_temp.tl(pg_temp.j('g')),
  'none|processing:-:-:true|false:false:false', 'and none of them wrote anything');
select is(pg_temp.cmp(pg_temp.j('g')), 'invalid_state', 'a task that has not recorded an answer cannot be completed');
select is(pg_temp.cmp(pg_temp.j('g'), 'configuration_unavailable') || ':' || pg_temp.cmp(pg_temp.j('g'), null),
  'invalid_request:invalid_request', 'and the only code a completion carries is recorded');
select pg_temp.lapse(pg_temp.j('g'));
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_news_research(%L, %L)$q$,
      pg_temp.j('g'), pg_temp.tok(pg_temp.j('g')))) ->> 'outcome', 'stale',
  'a begin on a lapsed lease is stale, even with the right token');
select is(pg_temp.clm(pg_temp.j('g')) ->> 'outcome', 'claimed', 'and a new claim takes the job');

-- A crash after the call: the next claim charges the reserve and never sends the task again.
select pg_temp.u(pg_temp.opened('h', 'mn-017'));
select pg_temp.lapse(pg_temp.j('h'));
select pg_temp.mark('before_crash');
select is(pg_temp.clm(pg_temp.j('h')) ->> 'outcome', 'interrupted',
  'the claim after a crash finds the call open and answers interrupted');
select is(pg_temp.ai(pg_temp.j('h')) || '|' || pg_temp.rs(pg_temp.j('h')),
  'failed:research_interrupted:0:0:0:-:-:unknown:-:-|news_research:settled:500000:500000:false',
  'the run fails research_interrupted with no cost known, and the reservation is charged the reserve, not reported');
select is(pg_temp.ts(pg_temp.j('h')) || '|' || pg_temp.js(pg_temp.j('h')),
  'interrupted:research_interrupted:0:0:0:0:0|failed:research_interrupted:research_interrupted:false',
  'the task is interrupted and its job fails with the claim gone');
select is(split_part(pg_temp.rn(), ':', 1)::bigint - split_part(
    (select value from nr_marks where key = 'before_crash'), ':', 1)::bigint, -500000::bigint,
  'the day gave back what it held');
select is(pg_temp.recs(pg_temp.j('h'), pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-017', 'layoffs', 'scale_major', 'high', 5))) ->> 'outcome', 'replayed',
  'a late answer of the crashed attempt is a replay');
select is(pg_temp.sg('mn-017') || '|' || pg_temp.ai(pg_temp.j('h')), 'none|failed:research_interrupted:0:0:0:-:-:unknown:-:-',
  'which stores nothing and changes nothing');
select is(pg_temp.clm(pg_temp.j('h')) ->> 'outcome' || ':' || (pg_temp.dl(pg_temp.j('h')) ->> 'outcome'), 'stale:replayed',
  'the ended job cannot be claimed again, and dead-lettering it is a replay');
select is(pg_temp.ledger(), true, 'the ledger adds up after the crash');

-- A crash after a lookup was written: the candidate is uncertain, charged the reserve, never sent
-- again, and the task goes on.
select pg_temp.u(pg_temp.opened('i', null, 'Industry 06'));
select is(pg_temp.recs(pg_temp.j('i'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Crash Co', 'crash.example.test', 'layoffs', 'scale_major', 6, null, 'story-40')))
  ->> 'candidates_queued', '1', 'a task queues one candidate');
select pg_temp.u(pg_temp.rel(pg_temp.j('i')));
select pg_temp.u(pg_temp.clm(pg_temp.j('i')));
select is(pg_temp.bl(pg_temp.j('i'), 1) ->> 'outcome', 'admitted', 'its lookup is written');
select pg_temp.lapse(pg_temp.j('i'));
select is((select (clm.value - 'claim_token' - 'lease_expires_at' - 'task_id')
    from (select pg_temp.clm(pg_temp.j('i')) as value) as clm),
  pg_catalog.jsonb_build_object('outcome', 'claimed', 'task_status', 'confirming',
    'research_on', pg_temp.today(), 'research_state', 'settled', 'pending_candidates', '[]'::jsonb,
    'recompute_company_ids', '[]'::jsonb),
  'the next claim goes on with the task and no candidate left to look up');
select is(pg_temp.cs(pg_temp.j('i')) || '|' || pg_temp.rs(pg_temp.j('i')) || '|' || pg_temp.ds(pg_temp.j('i')),
  '1:uncertain:false:false:lookup_interrupted:7000:-:false'
  || '|news_research:settled:500000:120000:true,exa_company_lookup:settled:7000:7000:false'
  || '|company_unconfirmed=1',
  'the candidate is uncertain at the standard price, not reported, and without the model''s text');
select is(pg_temp.sl(pg_temp.j('i'), 1, 'resolved', 'exa-crash', 'Crash Co', 'crash.example.test'),
  '{"outcome": "unchanged", "signal_outcome": null}'::jsonb,
  'a late answer for it changes nothing, so the company is not tracked after the fact');
select is(pg_temp.co('exa-crash') || '|' || pg_temp.cmp(pg_temp.j('i')), 'none|completed',
  'and the task completes');

-- A task begun on a day other than its own expires and spends nothing.
select pg_temp.mark('before_expired');
select is(pg_temp.opened('k', 'mn-018', null, 1), 'expired', 'a task of yesterday that is begun today expires');
select is(pg_temp.ts(pg_temp.j('k')) || '|' || pg_temp.js(pg_temp.j('k')) || '|' || pg_temp.tl(pg_temp.j('k'))
    || '|' || pg_temp.rs(pg_temp.j('k')) || '|' || pg_temp.same('before_expired')::text,
  'expired:expired:0:0:0:0:0|failed:expired:expired:false|false:false:false|none|true',
  'with no AI run, no reservation and nothing held or spent');
select pg_temp.u(pg_temp.opened('ke', null, 'Industry 07'));
select is(pg_temp.recs(pg_temp.j('ke'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Late Co', null, 'layoffs', 'scale_major', 6, null, 'story-41')))
  ->> 'candidates_queued', '1', 'a task queues a candidate');
select pg_temp.u(pg_temp.rel(pg_temp.j('ke')));
select pg_temp.u(pg_temp.clm(pg_temp.j('ke')));
select pg_temp.x(pg_catalog.format($q$update app.market_news_tasks set research_on = research_on - 1
  where job_run_id = %L$q$, pg_temp.j('ke')));
select pg_temp.mark('before_late_lookup');
select is(pg_temp.bl(pg_temp.j('ke'), 1) ->> 'outcome', 'expired', 'a lookup begun on a later day expires');
select is(pg_temp.cs(pg_temp.j('ke')) || '|' || pg_temp.rs(pg_temp.j('ke')) || '|' || pg_temp.same('before_late_lookup')::text,
  '1:expired:false:false:-:-:-:false|news_research:settled:500000:120000:true|true',
  'with no reservation, no model text and nothing held');

-- No active prompt at the begin: the task fails and nothing is held.
select pg_temp.prompt(false);
select pg_temp.u(pg_temp.job('pu', 'mn-019'));
select pg_temp.u(pg_temp.clm(pg_temp.j('pu')));
select pg_temp.mark('before_prompt');
select is(pg_temp.bgn(pg_temp.j('pu')) ->> 'outcome', 'prompt_unavailable',
  'a begin with no active prompt is refused');
select is(pg_temp.ts(pg_temp.j('pu')) || '|' || pg_temp.js(pg_temp.j('pu')) || '|' || pg_temp.rs(pg_temp.j('pu'))
    || '|' || pg_temp.same('before_prompt')::text,
  'failed:prompt_unavailable:0:0:0:0:0|failed:prompt_unavailable:prompt_unavailable:false|none|true',
  'the task and job fail with the code and nothing was held');
select pg_temp.prompt(true);

-- The retries-exhausted state.
select pg_temp.u(pg_temp.opened('dd', 'mn-020'));
select is((pg_temp.dl(pg_temp.j('dd')) ->> 'outcome') || ':' || ((pg_temp.dl(pg_temp.j('dd')) ->> 'retry_at')::timestamptz
    = (select lease_expires_at from app.job_runs where id = pg_temp.j('dd'))), 'busy:true',
  'a live lease is waited out: dead-lettering answers busy with the lease end');
select pg_temp.lapse(pg_temp.j('dd'));
select is(pg_temp.dl(pg_temp.j('dd')), '{"outcome": "dead_lettered", "retry_at": null}'::jsonb,
  'an abandoned claim is dead-lettered');
select is(pg_temp.ts(pg_temp.j('dd')) || '|' || pg_temp.js(pg_temp.j('dd')) || '|' || pg_temp.ai(pg_temp.j('dd'))
    || '|' || pg_temp.rs(pg_temp.j('dd')),
  'interrupted:research_interrupted:0:0:0:0:0|dead_lettered:retries_exhausted:retries_exhausted:false'
  || '|failed:research_interrupted:0:0:0:-:-:unknown:-:-|news_research:settled:500000:500000:false',
  'after the call it left in flight was charged the reserve and will not be sent again');
select is(pg_temp.dl(pg_temp.j('dd')) ->> 'outcome', 'replayed', 'dead-lettering again is a replay');
select pg_temp.u(pg_temp.opened('dc', null, 'Industry 09'));
select is(pg_temp.recs(pg_temp.j('dc'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Never One', null, 'layoffs', 'scale_major', 6, null, 'story-42'),
      pg_temp.cand('Never Two', 'never.example.test', 'layoffs', 'scale_major', 7, null, 'story-43')))
  ->> 'candidates_queued', '2', 'a task queues two candidates');
select pg_temp.u(pg_temp.rel(pg_temp.j('dc')));
select is(pg_temp.dl(pg_temp.j('dc')) ->> 'outcome', 'dead_lettered', 'an unclaimed job is dead-lettered');
select is(pg_temp.ts(pg_temp.j('dc')) || '|' || pg_temp.cs(pg_temp.j('dc')) || '|' || pg_temp.ds(pg_temp.j('dc')),
  'dead_lettered:retries_exhausted:2:0:0:2:0|1:not_sent:false:false:-:-:-:false,2:not_sent:false:false:-:-:-:false'
  || '|company_unconfirmed=2',
  'its candidates go unsent and lose the model''s text, and the task is dead-lettered');
select pg_temp.u(pg_temp.job('dq', 'mn-021'));
select is(pg_temp.dl(pg_temp.j('dq')) ->> 'outcome', 'dead_lettered', 'a job never claimed is dead-lettered');
select is(pg_temp.ts(pg_temp.j('dq')) || '|' || pg_temp.js(pg_temp.j('dq')) || '|' || pg_temp.tl(pg_temp.j('dq')),
  'dead_lettered:retries_exhausted:0:0:0:0:0|dead_lettered:retries_exhausted:retries_exhausted:false|false:false:false',
  'with no call and no spend');
select is(pg_temp.dl(pg_temp.tid(8890)) ->> 'outcome' || ':' || (pg_temp.clm(pg_temp.tid(8890)) ->> 'outcome'), 'not_found:not_found',
  'a job that does not exist is not found');
select is(pg_temp.dl(null) ->> 'outcome', 'not_found', 'and neither is a missing id');

-- ---------------------------------------------------------------------------
-- A listing is written once and never overwritten
-- ---------------------------------------------------------------------------

select pg_temp.u(pg_temp.opened('ls', 'mn-022'));
select is(pg_temp.recs(pg_temp.j('ls'), '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-022', 30))) ->> 'listed_recorded', '1', 'a listing event sets the listing day');
select is(pg_temp.co('mn-022'),
  'tracked:role_target:-30:https://news.example.test/listing-1:true',
  'with the page that said it and the run that read it');
select is((select company_row.listed_on_ai_run_id = pg_temp.arid(pg_temp.j('ls'))
    from app.market_companies as company_row where company_row.exa_company_id = 'mn-022'), true,
  'the run is the task''s own');
select pg_temp.u(pg_temp.opened('ls2', null, 'Industry 08'));
select is((select pg_catalog.jsonb_build_object('outcome', recorded.value ->> 'outcome',
      'listed', recorded.value -> 'listed_recorded', 'duplicates', recorded.value -> 'duplicates')
    from (select pg_temp.recs(pg_temp.j('ls2'), '[]'::jsonb, '[]'::jsonb,
      pg_catalog.jsonb_build_array(pg_temp.lst('mn-022', 10, 'listing-2'))) as value) as recorded),
  '{"outcome": "recorded", "listed": 0, "duplicates": 1}'::jsonb,
  'a second listing of the company is a repeat');
select is(pg_temp.co('mn-022') || '|' || pg_temp.ds(pg_temp.j('ls2')),
  'tracked:role_target:-30:https://news.example.test/listing-1:true|duplicate=1',
  'and the day and the page stay the first ones');
select is((select company_row.listed_on_origin from app.market_companies as company_row
    where company_row.exa_company_id = 'mn-022'), 'news',
  'the record door sets the news origin with the day it writes');

-- A Member's decision wins over news: a day, and a clear as well.
select pg_temp.x($q$update app.market_companies set listed_on_origin = 'member',
    listed_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 20,
    listed_on_set_by_member_id = '00000000-0000-4000-8000-000003450011',
    listed_on_set_at = pg_catalog.transaction_timestamp()
  where exa_company_id = 'mn-026'$q$);
select pg_temp.u(pg_temp.opened('md1', 'mn-026'));
select is(pg_temp.recs(pg_temp.j('md1'), '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-026', 5, 'listing-3'))) ->> 'listed_recorded', '0',
  'a listing event for a company a Member gave a day writes nothing');
select is(pg_temp.co('mn-026') || '|' || pg_temp.ds(pg_temp.j('md1')),
  'tracked:role_target:-20:-:false|duplicate=1',
  'the Member''s day stays, with no page and no run, and the listing counts as a repeat');
select pg_temp.x($q$update app.market_companies set listed_on_origin = 'member',
    listed_on_set_by_member_id = '00000000-0000-4000-8000-000003450011',
    listed_on_set_at = pg_catalog.transaction_timestamp()
  where exa_company_id = 'mn-027'$q$);
select pg_temp.u(pg_temp.opened('md2', 'mn-027'));
select is(pg_temp.recs(pg_temp.j('md2'), '[]'::jsonb, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.lst('mn-027', 5, 'listing-4'))) ->> 'listed_recorded', '0',
  'a listing event for a company a Member cleared writes nothing either');
select is(pg_temp.co('mn-027') || '|' || pg_temp.ds(pg_temp.j('md2')),
  'tracked:role_target:-:-:false|duplicate=1',
  'the company stays without a day, and the listing counts as a repeat');

-- A company that stopped being tracked between the begin and the record is not given a signal.
select pg_temp.u(pg_temp.opened('nt', 'mn-023'));
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 1
  where exa_company_id = 'mn-023'$q$);
select is(pg_temp.recx(pg_temp.j('nt'), 'succeeded', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-023', 'layoffs', 'scale_major', 'high', 5)), '[]'::jsonb,
    pg_catalog.jsonb_build_array(pg_temp.lst('mn-023', 6)), pg_temp.dz(), 3)
    ->> 'outcome', 'invalid_request', 'an answer whose counts do not add up is refused first');
select is((select pg_catalog.jsonb_build_object('outcome', recorded.value ->> 'outcome',
      'inserted', recorded.value -> 'signals_inserted', 'listed', recorded.value -> 'listed_recorded')
    from (select pg_temp.recx(pg_temp.j('nt'), 'succeeded', pg_catalog.jsonb_build_array(
      pg_temp.ev('mn-023', 'layoffs', 'scale_major', 'high', 5)), '[]'::jsonb,
      pg_catalog.jsonb_build_array(pg_temp.lst('mn-023', 6)), pg_temp.dz(), 2) as value) as recorded),
  '{"outcome": "recorded", "inserted": 0, "listed": 0}'::jsonb,
  'the event and the listing of a company no longer tracked are dropped');
select is(pg_temp.sg('mn-023') || '|' || pg_temp.co('mn-023') || '|' || pg_temp.ds(pg_temp.j('nt')),
  'none|dormant:role_target:-:-:false|company_not_tracked=2', 'and counted as company_not_tracked');

-- ---------------------------------------------------------------------------
-- The job run's shape, and what the day left behind
-- ---------------------------------------------------------------------------

create function pg_temp.jobshape(p_cols text, p_vals text) returns text language plpgsql
as $function$
begin
  return pg_temp.trap(pg_catalog.format($q$do $d$
    declare outbox_id uuid := pg_catalog.gen_random_uuid(); job_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_news_task', job_id, 'provena/market-news.research.requested.v1',
        '{}'::jsonb, 1, 'shape:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, subject_id, idempotency_key, input_json,
        correlation_id, workflow_outbox_event_id, %s)
      values (job_id, 'research-market-news-v1', job_id, 'shape:' || job_id::text, '{}'::jsonb,
        pg_catalog.gen_random_uuid(), outbox_id, %s);
    end $d$$q$, p_cols, p_vals));
end
$function$;
grant execute on function pg_temp.jobshape(text, text) to public;
select is((select pg_catalog.string_agg(cases.label || '=' || pg_temp.jobshape(
      'workload_lane, subject_type, status, attempt_number, refresh_bucket'
        || case when cases.extra is null then '' else ', ' || cases.extra end,
      cases.vals || case when cases.extra_vals is null then '' else ', ' || cases.extra_vals end),
    ',' order by cases.label collate "C")
  from (values
    ('a_pending', $v$'bulk', 'market_news_task', 'pending', 1, current_date$v$, null, null),
    ('b_processing', $v$'bulk', 'market_news_task', 'processing', 1, current_date$v$,
      'claim_token, lease_expires_at', $v$pg_catalog.gen_random_uuid(), now() + interval '1 hour'$v$),
    ('c_lane', $v$'interactive', 'market_news_task', 'pending', 1, current_date$v$, null, null),
    ('d_subject', $v$'bulk', 'market_company', 'pending', 1, current_date$v$, null, null),
    ('e_trigger', $v$'bulk', 'market_news_task', 'pending', 1, current_date$v$,
      'trigger_kind', $v$'initial'$v$),
    ('f_attempt', $v$'bulk', 'market_news_task', 'pending', 2, current_date$v$, null, null),
    ('g_no_day', $v$'bulk', 'market_news_task', 'pending', 1, null$v$, null, null),
    ('h_processing_without_claim', $v$'bulk', 'market_news_task', 'processing', 1, current_date$v$, null, null),
    ('i_claim_while_pending', $v$'bulk', 'market_news_task', 'pending', 1, current_date$v$,
      'claim_token, lease_expires_at', $v$pg_catalog.gen_random_uuid(), now() + interval '1 hour'$v$)
  ) as cases(label, vals, extra, extra_vals)),
  'a_pending=ok,b_processing=ok,c_lane=job_runs_market_news_research_shape_check,'
  || 'd_subject=job_runs_market_news_research_shape_check,'
  || 'e_trigger=job_runs_market_news_research_shape_check,'
  || 'f_attempt=job_runs_market_news_research_shape_check,'
  || 'g_no_day=job_runs_market_news_research_shape_check,'
  || 'h_processing_without_claim=job_runs_market_news_research_shape_check,'
  || 'i_claim_while_pending=job_runs_market_news_research_shape_check',
  'a research job is a pending or claimed bulk job of a task, with an attempt of 1, a day and no trigger');

-- ---------------------------------------------------------------------------
-- What the day left behind
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_signals as signal_row
    where signal_row.origin = 'news_research'
      and (signal_row.is_live or signal_row.source_url is null or signal_row.ai_run_id is null
        or signal_row.rule_version is not null or signal_row.policy_version_id is not null
        or signal_row.ended_on is not null or signal_row.last_confirmed_on is not null)$q$), '0',
  'every news signal is not live, has its page and its AI run and carries no rule, no policy and no end');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_news_company_candidates
    where status not in ('pending', 'dispatching') and (name is not null or domain is not null)$q$), '0',
  'no settled candidate holds the model''s text');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from (
      select pg_catalog.to_jsonb(task_row)::text as row_text from app.market_news_tasks as task_row
      union all select pg_catalog.to_jsonb(candidate_row)::text
        from app.market_news_company_candidates as candidate_row
      union all select pg_catalog.to_jsonb(signal_row)::text from app.market_signals as signal_row
        where signal_row.origin = 'news_research'
      union all select pg_catalog.to_jsonb(company_row)::text from app.market_companies as company_row
      ) as stored
    where stored.row_text ~* '(Acme Robotics|Quartz Labs|Dormant Holdings|Slow Systems|Rate Limited|Crash Co|First Co|Second Co|Third Co|Late Co|Never One|Never Two|Cap One|Cap Two|Jane Example|acme-robotics)'
      and stored.row_text !~* 'Acme Robotics Inc|Dormant Holdings Ltd'$q$), '0',
  'no name the model wrote, and no person it was told of, is in a task, a candidate, a signal or a company');
select is(pg_temp.ledger(), true, 'the ledger of the day adds up after every door has run');


-- ---------------------------------------------------------------------------
-- The pure helpers, and what the doors refuse of their own operands
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(pg_temp.q(pg_catalog.format(
      'select coalesce(private.market_news_detail_strength(%L, %L), ''none'')', pair.kind, pair.detail)),
    ',' order by pair.position)
  from (values (1, 'layoffs', 'scale_major'), (2, 'layoffs', 'scale_notable'), (3, 'layoffs', 'scale_small'),
    (4, 'hiring_freeze', 'freeze_company_wide'), (5, 'hiring_freeze', 'freeze_partial'),
    (6, 'down_round', 'share_price_fall'), (7, 'down_round', 'valuation_cut'),
    (8, 'leadership_exits', 'exit_ceo'), (9, 'leadership_exits', 'exit_founder'),
    (10, 'leadership_exits', 'exit_function_head'), (11, 'acquired', 'deal_announced'),
    (12, 'acquired', 'deal_completed'), (13, 'rto_mandate', 'mandate_full_office'),
    (14, 'rto_mandate', 'mandate_hybrid_increase'), (15, 'rto_mandate', 'mandate_relocation'),
    (16, 'strategy_change', 'strategy_pivot'), (17, 'strategy_change', 'strategy_restructuring'),
    (18, 'strategy_change', 'strategy_scandal'), (19, 'layoffs', 'exit_ceo'),
    (20, 'company_listed', 'listing'), (21, 'other', 'none'), (22, 'stalled_funding', 'scale_major'))
    as pair(position, kind, detail)),
  'high,medium,low,medium,low,medium,high,high,high,medium,medium,high,medium,low,medium,medium,low,medium,none,none,none,none',
  'the strength is the one the table gives each kind and detail and nothing for any other pair');
select is((select pg_catalog.string_agg(pg_temp.q(pg_catalog.format(
      'select coalesce(private.market_news_leader_role(%L), ''none'')', detail.value)), ',' order by detail.position)
  from (values (1, 'exit_ceo'), (2, 'exit_founder'), (3, 'exit_function_head'), (4, 'scale_major'),
    (5, 'listing')) as detail(position, value)),
  'ceo,founder,function_head,none,none', 'a role is read from an exit detail alone');
select is(pg_temp.q($q$select private.market_news_dedupe_key('layoffs', null, date '2026-03-04')$q$),
  'news:layoffs:2026-03-04', 'the dedupe key is news, the kind and the day');
select is(pg_temp.q($q$select (private.market_news_drop_counts_total(private.market_news_bump_drop_counts(
      private.market_news_bump_drop_counts('{"a": 1, "b": 2}'::jsonb, 'b', 3), 'a', 1)))::text
    || ':' || (private.market_news_bump_drop_counts('{"a": 1, "b": 2}'::jsonb, 'b', 3))::text$q$),
  '7:{"a": 1, "b": 5}', 'a drop count is raised by the number given and the counts add up');

-- A company's own window edge: the oldest day is the lookback days before the research day.
select pg_temp.u(pg_temp.opened('w', 'mn-024'));
select is(pg_temp.recs(pg_temp.j('w'), pg_catalog.jsonb_build_array(
    pg_temp.ev('mn-024', 'layoffs', 'scale_major', 'high', 90))) ->> 'signals_inserted', '1',
  'an event dated exactly ninety days before the research day is inside the window');

-- What a lookup's door refuses of its own operands.
select pg_temp.u(pg_temp.opened('lv', null, 'Industry 10'));
select is(pg_temp.recs(pg_temp.j('lv'), '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.cand('Probe Co', null, 'layoffs', 'scale_major', 6, null, 'story-50'),
      pg_temp.cand('Probe Two', null, 'layoffs', 'scale_major', 6, null, 'story-51')))
  ->> 'candidates_queued', '2', 'a task queues two candidates');
select pg_temp.u(pg_temp.rel(pg_temp.j('lv')));
select pg_temp.u(pg_temp.clm(pg_temp.j('lv')));
select is(pg_temp.bl(pg_temp.j('lv'), 1, 'other') ->> 'outcome', 'invalid_request',
  'a begin gives only one reason a company is skipped');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_market_news_company_lookup(%L, %L, %L, null)$q$,
      pg_temp.j('lv'), pg_temp.tok(pg_temp.j('lv')), pg_temp.tid(8891))) ->> 'outcome', 'not_found',
  'a candidate that is not the task''s is not found');
select is(pg_temp.bl(pg_temp.j('lv'), 1) ->> 'outcome', 'admitted', 'a lookup is admitted');
select is((select pg_catalog.string_agg(attempt.label || '=' || (attempt.value ->> 'outcome'), ',' order by attempt.label collate "C")
  from (values
    ('a_resolved_without_exa', pg_temp.sl(pg_temp.j('lv'), 1, 'resolved', null, 'Probe Co', null)),
    ('b_resolved_long_name', pg_temp.sl(pg_temp.j('lv'), 1, 'resolved', 'exa-x', repeat('n', 301), null)),
    ('c_resolved_with_error', pg_temp.sl(pg_temp.j('lv'), 1, 'resolved', 'exa-x', 'Probe Co', null, 7000, true, 'provider_timeout')),
    ('d_unresolved_with_exa', pg_temp.sl(pg_temp.j('lv'), 1, 'unresolved', 'exa-x')),
    ('e_failed_without_error', pg_temp.sl(pg_temp.j('lv'), 1, 'failed')),
    ('f_interrupted_code', pg_temp.sl(pg_temp.j('lv'), 1, 'ambiguous', null, null, null, 7000, false, 'lookup_interrupted')),
    ('g_not_sent_with_cost', pg_temp.sl(pg_temp.j('lv'), 1, 'not_sent', null, null, null, 7000, false, 'provider_unavailable')),
    ('h_cost_over', pg_temp.sl(pg_temp.j('lv'), 1, 'unresolved', null, null, null, 1000000001, true)),
    ('i_unknown_outcome', pg_temp.sl(pg_temp.j('lv'), 1, 'found')),
    ('j_unknown_candidate', pg_temp.wj(pg_catalog.format($q$select * from private.settle_market_news_company_lookup(%L, 'unresolved', null, null, null, 7000, true, null)$q$, pg_temp.tid(8892))))
  ) as attempt(label, value)),
  'a_resolved_without_exa=invalid_request,b_resolved_long_name=invalid_request,'
  || 'c_resolved_with_error=invalid_request,d_unresolved_with_exa=invalid_request,'
  || 'e_failed_without_error=invalid_request,f_interrupted_code=invalid_request,'
  || 'g_not_sent_with_cost=invalid_request,h_cost_over=invalid_request,'
  || 'i_unknown_outcome=invalid_request,j_unknown_candidate=not_found',
  'a settle refuses an answer that does not fit its outcome, a crash code, a cost that is not a cost and a candidate that does not exist');
select is(pg_temp.cs(pg_temp.j('lv')) || '|' || pg_temp.rs(pg_temp.j('lv')),
  '1:dispatching:true:false:-:-:-:false,2:pending:true:false:-:-:-:false'
  || '|news_research:settled:500000:120000:true,exa_company_lookup:reserved:7000:-:-',
  'and none of them changed the lookup, which is still dispatching with its reservation held');
select is(pg_temp.sl(pg_temp.j('lv'), 1, 'unresolved') ->> 'outcome', 'recorded', 'a valid answer then settles it');
select is(pg_temp.bl(pg_temp.j('lv'), 2) ->> 'outcome', 'admitted', 'the other candidate is admitted');
select pg_temp.u(pg_temp.rel(pg_temp.j('lv')));
select is(pg_temp.bl(pg_temp.j('lv'), 2, null, pg_temp.tid(8893)) ->> 'outcome', 'stale',
  'a begin without the claim that holds the job is stale');
select is(pg_temp.sl(pg_temp.j('lv'), 2, 'not_sent', null, null, null, 0, false, 'provider_rate_limited') ->> 'outcome',
  'recorded', 'a settle is not fenced by the claim: the provider was asked either way');
select is(pg_temp.rs(pg_temp.j('lv')) || '|' || pg_temp.ledger()::text,
  'news_research:settled:500000:120000:true,exa_company_lookup:settled:7000:7000:true,'
  || 'exa_company_lookup:not_sent:7000:0:false|true',
  'and the ledger adds up');

select * from finish();
rollback;
