-- PRO-655. A market company's signals, their fading and its openness score. The TypeScript domain
-- works out which signals are live and the score; the database stores the event days, the days a
-- data rule stopped holding, the projection of the last evaluation and the change log, and
-- refuses an evaluation that is stale, from another day, made under other rules or inconsistent.
-- Every acceptance criterion that is visible in the database is one of the stories below.
begin;
select plan(193);

create temporary table ms_doors (signature text primary key, runtime_role text) on commit drop;
insert into ms_doors (signature, runtime_role) values
  ('private.read_market_signal_inputs(uuid, uuid, integer)', 'provena_worker'),
  ('private.apply_market_company_signals(uuid, text, date, uuid, jsonb, text, jsonb)', 'provena_worker'),
  ('private.market_signal_json_keys_match(jsonb, text[])', null),
  ('private.market_signal_json_integer_in(jsonb, numeric, numeric)', null),
  ('private.market_signal_rule_ranges()', null),
  ('private.market_signal_rules_are_valid(jsonb)', null),
  ('private.market_signal_input_fingerprint(uuid)', null);
grant select on ms_doors to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select has_table('app', 'market_signals', 'the signals table exists');
select has_table('app', 'market_signal_changes', 'the change log table exists');
select is((select pg_catalog.count(*)::integer
  from ms_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  7, 'the two worker doors and the five helpers exist');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.market_signals'::pg_catalog.regclass,
    'app.market_signal_changes'::pg_catalog.regclass)
    and class_row.relrowsecurity), 2, 'both tables have row level security');
select is((select pg_catalog.string_agg(policy_row.tablename || ':' || policy_row.policyname
    || ':' || policy_row.roles::text, ',' order by policy_row.tablename, policy_row.policyname)
  from pg_catalog.pg_policies as policy_row
  where policy_row.schemaname = 'app'
    and policy_row.tablename in ('market_signals', 'market_signal_changes')),
  'market_signal_changes:backup_select:{provena_backup},market_signals:backup_select:{provena_backup}',
  'each has the backup read policy and no other');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  cross join (values ('app.market_signals'), ('app.market_signal_changes')) as named(table_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, named.table_name,
    'select,insert,update,delete')), 0, 'no runtime role holds a table privilege on either');
select is(pg_catalog.has_table_privilege('provena_backup', 'app.market_signals', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.market_signal_changes', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.market_signals',
    'insert,update,delete')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.market_signal_changes',
    'insert,update,delete'), true, 'the backup role only reads them');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261123043434'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261123020601'
    and revision.revision <= '20261123043434'), 1,
  'and it is the only revision after the market company snapshots up to its own');
select is((select pg_catalog.count(*)::integer
  from ms_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two doors run only as the worker and the five helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join ms_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  7, 'all seven are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join ms_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'apply_market_company_signals:v,market_signal_input_fingerprint:s,market_signal_json_integer_in:i,market_signal_json_keys_match:i,market_signal_rule_ranges:i,market_signal_rules_are_valid:i,read_market_signal_inputs:s',
  'the apply door writes, the reads are stable and the validator helpers are immutable');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select conname::text as name from pg_catalog.pg_constraint
      where conrelid in ('app.market_signals'::pg_catalog.regclass,
        'app.market_signal_changes'::pg_catalog.regclass)
        or conname like 'market_companies_openness%'
        or conname like 'market_companies_listed%'
        or conname like 'autonomous_sourcing_policy_versions_market_signal%'
      union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in ('market_signals', 'market_signal_changes')
      union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      where proc_row.oid in (select door.signature::pg_catalog.regprocedure
        from ms_doors as door)) as named),
  61, 'the longest identifier this change adds is under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 343xxxx. Every row of this test shares one transaction timestamp, so "today"
-- never moves and rows written by the doors have the same created_at.
-- ---------------------------------------------------------------------------

grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000343' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

-- Every company a fixture did not write is made to look scored today, so a page of the read door
-- holds only the companies of this test.
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 1,
    openness_score = 0,
    openness_scored_on = pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())),
    openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
    openness_rule_version = 'market-signal-rules-v1'
  where id::text not like '00000000-0000-4000-8000-00000343%'$q$);

-- A market company written directly: the tracking doors are another suite.
create function pg_temp.mc(p_n integer, p_status text default 'tracked',
  p_score integer default null, p_scored_on date default null) returns uuid
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      entry_reason, tracking_status, quiet_since, openness_score, openness_scored_on,
      openness_policy_version_id, openness_rule_version)
    values (%L, %L, %L, 'role_target', %L, %L, %L, %L,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end)$q$,
    pg_temp.tid(p_n), 'm343-' || p_n::text, 'Synthetic company ' || p_n::text, p_status,
    case when p_status = 'dormant' then pg_temp.today() - 50 end,
    p_score, p_scored_on, p_score, p_score));
  return pg_temp.tid(p_n);
end
$function$;
-- A signal written directly. A data rule signal is open unless an end day is given.
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text,
  p_occurred date, p_live boolean default true, p_ended date default null,
  p_key text default null, p_confirmed date default null) returns uuid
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
    p_ended, case when is_data then coalesce(p_confirmed, p_occurred) end, p_live,
    case when is_data then null else 'https://news.example/' || p_n::text end,
    case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    coalesce(p_key, p_kind || ':' || p_occurred::text)));
  return pg_temp.tid(p_n);
end
$function$;
create function pg_temp.fp(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.market_signal_input_fingerprint(%L)$q$,
    pg_temp.tid(p_company)))
$function$;
-- The stored rules document of the current policy: ten fades, which only the validator reads.
create function pg_temp.document() returns jsonb language sql as $function$
  select pg_temp.q($q$select market_signal_rules_json::text
    from private.current_autonomous_sourcing_policy()$q$)::jsonb
$function$;
-- The rules in force, which the read door returns and the apply door compares: the stored document with
-- the talent intelligence fades merged in.
create function pg_temp.rules() returns jsonb language sql as $function$
  select pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
    from private.current_autonomous_sourcing_policy() as policy_row$q$)::jsonb
$function$;
create function pg_temp.policy() returns uuid language sql as $function$
  select pg_temp.q($q$select id::text from private.current_autonomous_sourcing_policy()$q$)::uuid
$function$;

-- One rule of a derivation. A rule found true carries its strength, event day and evidence; any
-- other state carries none.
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
-- The fourteen slots of a derivation that no test of the three original rules is about: recent raise and
-- hiring slowdown, and function shrinking for each of the twelve functions, each not judged.
create function pg_temp.slots() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(pg_temp.r('recent_raise', 'unknown'),
      pg_temp.r('hiring_slowdown', 'unknown'))
    || (select pg_catalog.jsonb_agg(pg_temp.r('function_shrinking', 'unknown', null, null, team.name)
      order by team.name)
      from pg_catalog.unnest(array['sales', 'engineering', 'product', 'marketing', 'customer_success',
        'operations', 'finance', 'people', 'design', 'legal', 'research', 'consulting']) as team(name))
$function$;
-- A derivation of the data rules, each as found: s stalled funding, h headcount shrinking and v vesting
-- cohort, and the fourteen slots of the other rules not judged.
create function pg_temp.der(p_score integer, p_live jsonb, p_s jsonb, p_h jsonb, p_v jsonb)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', p_score,
    'liveSignalIds', p_live,
    'rules', pg_catalog.jsonb_build_array(p_s, p_h, p_v) || pg_temp.slots())
$function$;
-- The same from the three rules as one array.
create function pg_temp.derm(p_score integer, p_live jsonb, p_three jsonb)
returns jsonb language sql as $function$
  select pg_temp.der(p_score, p_live, p_three -> 0, p_three -> 1, p_three -> 2)
$function$;
create function pg_temp.idle() returns jsonb language sql as $function$
  select pg_temp.der(0, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown'))
$function$;
create function pg_temp.ids(variadic p_ns integer[]) returns jsonb language sql as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_temp.tid(n)), '[]'::jsonb) from pg_catalog.unnest(p_ns) as n
$function$;

-- The apply door, as the worker calls it: its answer as json. Every argument defaults to what a
-- fresh read of the company would give.
create function pg_temp.ap(p_company integer, p_derivation jsonb, p_fingerprint text default null,
  p_as_of date default null, p_rules jsonb default null, p_policy uuid default null,
  p_rule_version text default 'market-signal-rules-v1') returns jsonb language plpgsql
as $function$
declare fingerprint text := coalesce(p_fingerprint, pg_temp.fp(p_company));
begin
  return pg_temp.wj(pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, %L, %L::jsonb, %L, %L::jsonb)$q$,
    pg_temp.tid(p_company), fingerprint, coalesce(p_as_of, pg_temp.today()),
    coalesce(p_policy, pg_temp.policy()), coalesce(p_rules, pg_temp.rules()), p_rule_version,
    p_derivation));
end
$function$;
create function pg_temp.out(p_company integer, p_derivation jsonb) returns text
language sql as $function$
  select pg_temp.ap(p_company, p_derivation) ->> 'outcome'
$function$;
-- What the company's signals hold, each as one string: kind, strength, event day, end day,
-- confirmation day and liveness.
create function pg_temp.sig(p_n integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select signal_row.kind || ':' || signal_row.strength
      || ':' || signal_row.occurred_on::text || ':' || coalesce(signal_row.ended_on::text, '-')
      || ':' || coalesce(signal_row.last_confirmed_on::text, '-') || ':'
      || signal_row.is_live::text
    from app.market_signals as signal_row where signal_row.id = %L$q$, pg_temp.tid(p_n))), 'none')
$function$;
-- The change log of one signal in the order it was written: change, reason and day.
create function pg_temp.chg(p_n integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason || '/' || change_row.changed_on::text, ','
      order by change_row.ctid)
    from app.market_signal_changes as change_row where change_row.market_signal_id = %L$q$,
    pg_temp.tid(p_n))), 'none')
$function$;
-- A company's score row: score, day and whether the policy and rule version were stamped.
create function pg_temp.sc(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(company_row.openness_score::text, '-') || ':'
      || coalesce(company_row.openness_scored_on::text, '-') || ':'
      || coalesce(company_row.openness_policy_version_id
        = 'a5000000-0000-4000-8000-000000000001', false)::text
      || ':' || coalesce(company_row.openness_rule_version, '-')
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(p_company)))
$function$;
-- How many signals and change rows a company has: what a refusal must leave as it was.
create function pg_temp.cnt(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.market_signals
      where market_company_id = %L)::text || ':' || (select pg_catalog.count(*)
      from app.market_signal_changes where market_company_id = %L)::text$q$,
    pg_temp.tid(p_company), pg_temp.tid(p_company)))
$function$;
-- The read door of one company or one page, as json rows.
create function pg_temp.rd(p_company integer) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, null, null)$q$,
    pg_temp.tid(p_company)))
$function$;
-- Every row of a statement under the worker role, as a json array.
create function pg_temp.wja(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_worker;
  execute 'select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(answer)), ''[]''::jsonb) from ('
    || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- A page of the read door after a fixture company, as json rows.
create function pg_temp.page(p_after integer, p_limit integer) returns jsonb
language sql as $function$
  select pg_temp.wja(pg_catalog.format($q$select * from private.read_market_signal_inputs(
    null, %L, %L)$q$, case when p_after is null then null else pg_temp.tid(p_after) end, p_limit))
$function$;
grant execute on function pg_temp.mc(integer, text, integer, date),
  pg_temp.sg(integer, integer, text, text, date, boolean, date, text, date), pg_temp.fp(integer),
  pg_temp.rules(), pg_temp.document(), pg_temp.policy(), pg_temp.r(text, text, text, date, text), pg_temp.slots(),
  pg_temp.der(integer, jsonb, jsonb, jsonb, jsonb), pg_temp.derm(integer, jsonb, jsonb), pg_temp.idle(), pg_temp.ids(integer[]),
  pg_temp.ap(integer, jsonb, text, date, jsonb, uuid, text), pg_temp.out(integer, jsonb),
  pg_temp.sig(integer), pg_temp.chg(integer), pg_temp.sc(integer), pg_temp.cnt(integer),
  pg_temp.rd(integer), pg_temp.wja(text), pg_temp.page(integer, integer) to public;

-- ---------------------------------------------------------------------------
-- The rules: version 1 takes the default, and the validator checks shape only
-- ---------------------------------------------------------------------------

select is((select policy_row.market_signal_rules_json
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = 'a5000000-0000-4000-8000-000000000001'),
  '{"weights":{"low":10,"medium":20,"high":30},"acquired":{"floorBp":5000,"peakMonth":12},"headcount":{"freshDays":7,"maximumPairs":4,"maximumScaleBp":13333,"minimumScaleBp":7500,"exaToleranceDays":3,"pairToleranceDays":7,"crustToleranceDays":10,"minimumBaseHeadcount":20},"fadeMonths":{"layoffs":9,"acquired":24,"down_round":12,"rto_mandate":9,"hiring_freeze":6,"vesting_cohort":null,"stalled_funding":null,"strategy_change":6,"leadership_exits":6,"headcount_shrinking":null},"schemaVersion":1,"vestingCohort":{"mediumGrowthBp":6000,"minimumGrowthBp":3000,"surgeEndMonthsAgo":42,"surgeStartMonthsAgo":54},"stalledFunding":{"roundTokens":["pre_seed","seed","angel","series_a","series_b","series_c","series_d","series_e","series_f","series_g","series_h","series_unknown","venture_round"],"maximumMonths":60,"minimumMonths":24,"minimumGrowthBp":2000,"snapshotFreshDays":30,"roundAnchorToleranceDays":10},"unknownGraceDays":14,"headcountShrinking":{"longMonths":12,"shortMonths":6,"highDeclineBp":2000,"minimumDeclineBp":1000}}'::jsonb,
  'version 1 holds the default rules with no row added for them');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_policy_versions_market_signal_rules_check'
    and constraint_row.convalidated
    and constraint_row.conrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and pg_catalog.strpos(pg_catalog.pg_get_constraintdef(constraint_row.oid),
      'market_signal_rules_are_valid') > 0), 1,
  'the policy column is checked by the shape validator');
select is(pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid) like '%surgeStartMonthsAgo%54%',
  true, 'the column default is the rules, with the 54 and 42 month vesting window')
from pg_catalog.pg_attrdef as default_row
where default_row.adrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
  and default_row.adnum = (select attribute_row.attnum from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
      and attribute_row.attname = 'market_signal_rules_json');

create function pg_temp.valid(p_rules jsonb) returns boolean language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.market_signal_rules_are_valid(%L::jsonb)::text$q$,
    p_rules))::boolean
$function$;
-- The default rules with one path replaced.
create function pg_temp.with_rule(p_path text[], p_value jsonb) returns boolean
language sql as $function$
  select pg_temp.valid(pg_catalog.jsonb_set(pg_temp.document(), p_path, p_value))
$function$;
-- The default rules with one key removed.
create function pg_temp.without_rule(p_path text[]) returns boolean language sql as $function$
  select pg_temp.valid(pg_temp.document() #- p_path)
$function$;
grant execute on function pg_temp.valid(jsonb), pg_temp.with_rule(text[], jsonb),
  pg_temp.without_rule(text[]) to public;

select is(pg_temp.valid(pg_temp.document()), true, 'the validator accepts the default rules');
select is(pg_temp.valid(null), false, 'the validator refuses no document');
select is(pg_temp.valid('[]'::jsonb), false, 'and an array');
select is(pg_temp.without_rule('{fadeMonths,layoffs}'), false, 'and a missing kind');
select is(pg_temp.with_rule('{fadeMonths,mystery}', '3'::jsonb), false, 'and an unknown kind');
select is(pg_temp.with_rule('{fadeMonths,headcount_shrinking}', '6'::jsonb), false,
  'and a fade on a kind a rule writes');
select is(pg_temp.with_rule('{fadeMonths,layoffs}', 'null'::jsonb), false,
  'and no fade on a news kind');
select is(pg_temp.with_rule('{fadeMonths,layoffs}', '121'::jsonb), false, 'and a fade of 121 months');
select is(pg_temp.with_rule('{fadeMonths,layoffs}', '6.5'::jsonb), false, 'and a fractional fade');
select is(pg_temp.with_rule('{fadeMonths,layoffs}', '"9"'::jsonb), false, 'and a fade given as text');
select is(pg_temp.with_rule('{fadeMonths,acquired}', '12'::jsonb), false,
  'and an acquired fade that ends at its peak');
select is(pg_temp.with_rule('{weights,low}', '0'::jsonb), false, 'and a weight of zero');
select is(pg_temp.with_rule('{weights,high}', '1001'::jsonb), false, 'and a weight of 1001');
select is(pg_temp.with_rule('{weights,extreme}', '40'::jsonb), false, 'and an extra strength');
select is(pg_temp.with_rule('{extra}', '1'::jsonb), false, 'and an unknown top-level key');
select is(pg_temp.with_rule('{schemaVersion}', '2'::jsonb), false, 'and another schema version');
select is(pg_temp.with_rule('{unknownGraceDays}', '-1'::jsonb), false, 'and a negative grace');
select is(pg_temp.with_rule('{headcount,minimumScaleBp}', '10001'::jsonb), false,
  'and a lower scale bound above one');
select is(pg_temp.with_rule('{headcount,maximumScaleBp}', '9999'::jsonb), false,
  'and an upper scale bound below one');
select is(pg_temp.with_rule('{headcountShrinking,shortMonths}', '12'::jsonb), false,
  'and a short shrink window that is not shorter');
select is(pg_temp.with_rule('{headcountShrinking,highDeclineBp}', '999'::jsonb), false,
  'and a high decline below the minimum');
select is(pg_temp.with_rule('{stalledFunding,maximumMonths}', '23'::jsonb), false,
  'and a stalled maximum below its minimum');
select is(pg_temp.with_rule('{stalledFunding,maximumMonths}', '61'::jsonb), false,
  'and a stalled maximum beyond the history window');
select is(pg_temp.with_rule('{stalledFunding,roundTokens}', '[]'::jsonb), false, 'and no round tokens');
select is(pg_temp.with_rule('{stalledFunding,roundTokens}', '["Series B"]'::jsonb), false,
  'and a round token that is not one');
select is(pg_temp.with_rule('{stalledFunding,roundTokens}', '["seed","seed"]'::jsonb), false,
  'and a repeated round token');
select is(pg_temp.with_rule('{stalledFunding,extra}', '1'::jsonb), false, 'and an unknown group key');
select is(pg_temp.with_rule('{vestingCohort,surgeEndMonthsAgo}', '54'::jsonb), false,
  'and a vesting window that ends where it starts');
select is(pg_temp.with_rule('{vestingCohort,surgeStartMonthsAgo}', '61'::jsonb), false,
  'and a vesting window beyond the history window');
select is(pg_temp.with_rule('{vestingCohort,mediumGrowthBp}', '2999'::jsonb), false,
  'and a medium vesting growth below the minimum');
select is(pg_temp.with_rule('{fadeMonths,layoffs}', '12'::jsonb), true,
  'it accepts a changed fade, which it never evaluates');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.market_signal_rule_ranges()$q$),
  '23', 'the range table has 23 numbers');

-- ---------------------------------------------------------------------------
-- The company columns: four openness columns null together, and a listing day
-- ---------------------------------------------------------------------------

select pg_temp.mc(1);
select pg_temp.mc(2);

select is(pg_temp.trap($q$update app.market_companies set openness_score = 0,
  openness_scored_on = current_date where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_check', 'a score and day without the policy and rule version are refused');
select is(pg_temp.trap($q$update app.market_companies set openness_score = 0,
  openness_scored_on = current_date,
  openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_check', 'and one without the rule version');
select is(pg_temp.trap($q$update app.market_companies set
  openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
  openness_rule_version = 'market-signal-rules-v1'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_check', 'and a version without a score');
select is(pg_temp.trap($q$update app.market_companies set openness_score = 3,
  openness_scored_on = current_date,
  openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
  openness_rule_version = 'market-signal-rules-v1'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'ok', 'all four together are accepted');
select is(pg_temp.trap($q$update app.market_companies set openness_score = -1,
  openness_scored_on = current_date,
  openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
  openness_rule_version = 'market-signal-rules-v1'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_check', 'a negative score is refused');
select is(pg_temp.trap($q$update app.market_companies set openness_score = 3,
  openness_scored_on = current_date,
  openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
  openness_rule_version = 'v1'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_rule_version_check', 'and a rule version that does not name one');
select is(pg_temp.trap($q$update app.market_companies set openness_score = 3,
  openness_scored_on = current_date,
  openness_policy_version_id = '00000000-0000-4000-8000-000000000999',
  openness_rule_version = 'market-signal-rules-v1'
  where id = '00000000-0000-4000-8000-000003430001'$q$),
  'market_companies_openness_policy_fkey', 'and a policy version that does not exist');
select is(pg_temp.trap($q$do $d$ begin
    insert into app.members (id, email) values ('00000000-0000-4000-8000-000003430098', 'ms-trap@example.test');
    update app.market_companies set listed_on = date '1899-12-31', listed_on_origin = 'member',
      listed_on_set_by_member_id = '00000000-0000-4000-8000-000003430098', listed_on_set_at = now()
    where id = '00000000-0000-4000-8000-000003430001';
  end $d$$q$),
  'market_companies_listed_on_check', 'a listing day before 1900 is refused');
select is(pg_temp.trap($q$do $d$ begin
    insert into app.members (id, email) values ('00000000-0000-4000-8000-000003430098', 'ms-trap@example.test');
    update app.market_companies set listed_on = current_date + 30, listed_on_origin = 'member',
      listed_on_set_by_member_id = '00000000-0000-4000-8000-000003430098', listed_on_set_at = now()
    where id = '00000000-0000-4000-8000-000003430001';
  end $d$$q$),
  'ok', 'a listing day after the row was written is accepted: the doors that write it refuse the future');

-- ---------------------------------------------------------------------------
-- The signals table
-- ---------------------------------------------------------------------------

create function pg_temp.ins(p_columns text, p_values text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id,
      dedupe_key, %s) values ('00000000-0000-4000-8000-000003430001', 'k' || pg_catalog.gen_random_uuid()::text, %s)$q$,
    p_columns, p_values))
$function$;
grant execute on function pg_temp.ins(text, text) to public;

-- A data rule row and a news row that satisfy every check.
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'ok', 'a data rule signal with its rule, policy and confirmation day is accepted');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://news.example/a'$v$),
  'ok', 'and a news signal with a source link');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id',
  $v$'layoffs', 'data_rule', 'high', current_date, current_date, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_origin_kind_check', 'a news kind cannot be a data rule');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'vesting_cohort', 'news_research', 'low', current_date, 'https://news.example/a'$v$),
  'market_signals_origin_kind_check', 'and a data rule kind cannot be news');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'mystery', 'news_research', 'low', current_date, 'https://news.example/a'$v$),
  'market_signals_kind_check', 'an unknown kind is refused');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'rumour', 'low', current_date, 'https://news.example/a'$v$),
  'market_signals_origin_check', 'and an unknown origin');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'extreme', current_date, 'https://news.example/a'$v$),
  'market_signals_strength_check', 'and an unknown strength');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'low', date '1989-12-31', 'https://news.example/a'$v$),
  'market_signals_occurred_check', 'an event before 1990 is refused');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date + 2, 'https://news.example/a'$v$),
  'market_signals_occurred_check', 'and an event after the day the row was created');
select is(pg_temp.ins('kind, origin, strength, occurred_on, ended_on, last_confirmed_on, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date - 1, current_date, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_ended_check', 'a data rule cannot end before it began');
select is(pg_temp.ins('kind, origin, strength, occurred_on, ended_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date - 3, current_date, 'https://news.example/a'$v$),
  'market_signals_ended_check', 'and a news signal is never ended, it only fades');
select is(pg_temp.ins('kind, origin, strength, occurred_on, ended_on, last_confirmed_on, is_live, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date - 3, current_date, current_date, true, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_live_check', 'an ended signal is not live');
select is(pg_temp.ins('kind, origin, strength, occurred_on, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_confirmed_check', 'a data rule signal needs its confirmation day');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date, current_date, 'https://news.example/a'$v$),
  'market_signals_confirmed_check', 'and a news signal has none');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date - 1, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_confirmed_check', 'a confirmation cannot precede the event');
select is(pg_temp.ins('kind, origin, strength, occurred_on',
  $v$'layoffs', 'news_research', 'low', current_date$v$),
  'market_signals_source_url_check', 'a news signal needs a source link');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date, 'http://news.example/a'$v$),
  'market_signals_source_url_check', 'an https one');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://' || pg_catalog.repeat('a', 2041)$v$),
  'market_signals_source_url_check', 'of at most 2048 characters');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, source_url, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date, 'https://news.example/a', 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_source_url_check', 'and a data rule has none');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url, evidence_json',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://news.example/a', '[]'::jsonb$v$),
  'market_signals_evidence_check', 'evidence must be an object');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url, evidence_json',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://news.example/a', pg_catalog.jsonb_build_object('a', pg_catalog.repeat('x', 4100))$v$),
  'market_signals_evidence_check', 'of at most 4096 bytes');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date, 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_rule_check', 'a data rule signal names the rules it was confirmed under');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date, 'v1', 'a5000000-0000-4000-8000-000000000001'$v$),
  'market_signals_rule_check', 'by a version that names one');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url, rule_version',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://news.example/a', 'market-signal-rules-v1'$v$),
  'market_signals_rule_check', 'and a news signal names none');
select is(pg_temp.ins('kind, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id, ai_run_id',
  $v$'headcount_shrinking', 'data_rule', 'high', current_date, current_date, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000999'$v$),
  'market_signals_ai_run_check', 'a data rule has no AI run');
select is(pg_temp.ins('kind, origin, strength, occurred_on, source_url, ai_run_id',
  $v$'layoffs', 'news_research', 'low', current_date, 'https://news.example/a', '00000000-0000-4000-8000-000000000999'$v$),
  'market_signals_ai_run_fkey', 'and a news signal names an AI run that exists');
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, source_url)
  values ('00000000-0000-4000-8000-000003430001', '', 'layoffs', 'news_research', 'low',
    current_date, 'https://news.example/a')$q$),
  'market_signals_dedupe_check', 'a dedupe key is not empty');
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, source_url)
  values ('00000000-0000-4000-8000-000003430001', pg_catalog.repeat('k', 201), 'layoffs',
    'news_research', 'low', current_date, 'https://news.example/a')$q$),
  'market_signals_dedupe_check', 'or longer than 200 characters');
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, source_url, lock_version)
  values ('00000000-0000-4000-8000-000003430001', 'k', 'layoffs', 'news_research', 'low',
    current_date, 'https://news.example/a', -1)$q$),
  'market_signals_lock_version_check', 'and the lock version is not negative');
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, source_url)
  values ('00000000-0000-4000-8000-000003430999', 'k', 'layoffs', 'news_research', 'low',
    current_date, 'https://news.example/a')$q$),
  'market_signals_company_fkey', 'a signal belongs to a market company');

select pg_temp.sg(10, 1, 'headcount_shrinking', 'medium', pg_temp.today() - 9);
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id)
  values ('00000000-0000-4000-8000-000003430001', 'headcount_shrinking:other',
    'headcount_shrinking', 'data_rule', 'low', current_date, current_date,
    'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001')$q$),
  'market_signals_one_open_rule_key', 'a second open data rule signal of one kind is refused');
select is(pg_temp.trap($q$insert into app.market_signals (market_company_id, dedupe_key, kind,
    origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id)
  values ('00000000-0000-4000-8000-000003430001', 'headcount_shrinking:' || (current_date - 9)::text,
    'headcount_shrinking', 'data_rule', 'low', current_date - 9, current_date,
    'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001')$q$),
  'market_signals_dedupe_key', 'and so is a second row with the same dedupe key');
select is(pg_temp.trap($q$update app.market_signals set ended_on = current_date, is_live = false
    where id = '00000000-0000-4000-8000-000003430010';
  insert into app.market_signals (market_company_id, dedupe_key, kind, origin, strength,
    occurred_on, last_confirmed_on, rule_version, policy_version_id)
  values ('00000000-0000-4000-8000-000003430001', 'headcount_shrinking:later',
    'headcount_shrinking', 'data_rule', 'low', current_date, current_date,
    'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001')$q$),
  'ok', 'a new one is accepted once the open one has ended');

-- ---------------------------------------------------------------------------
-- The change log table
-- ---------------------------------------------------------------------------

create function pg_temp.insc(p_values text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_signal_changes (market_signal_id,
      market_company_id, change, reason, changed_on, policy_version_id, rule_version)
    values (%s)$q$, p_values))
$function$;
grant execute on function pg_temp.insc(text) to public;

select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'gained', 'rule_true', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'ok', 'a gain for the signal''s own company is accepted');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430002', 'gained', 'rule_true', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'market_signal_changes_signal_fkey', 'a change cannot name another company than its signal''s');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'gained', 'faded', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'market_signal_changes_reason_check', 'a gain cannot be faded');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'lost', 'rule_true', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'market_signal_changes_reason_check', 'a loss cannot be rule_true');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'lost', 'company_dormant', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'ok', 'a loss as company_dormant is accepted');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'moved', 'faded', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'$v$),
  'market_signal_changes_change_check', 'only gained and lost are changes');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'lost', 'faded', current_date, 'a5000000-0000-4000-8000-000000000001', 'v1'$v$),
  'market_signal_changes_rule_version_check', 'a rule version must name one');
select is(pg_temp.insc($v$'00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'lost', 'faded', current_date, '00000000-0000-4000-8000-000000000999', 'market-signal-rules-v1'$v$),
  'market_signal_changes_policy_fkey', 'and the policy version must exist');
select pg_temp.x($q$insert into app.market_signal_changes (market_signal_id, market_company_id,
    change, reason, changed_on, policy_version_id, rule_version)
  values ('00000000-0000-4000-8000-000003430010', '00000000-0000-4000-8000-000003430001', 'gained',
    'rule_true', current_date, 'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1')$q$);
select is(pg_temp.trap($q$update app.market_signal_changes set reason = 'recorded'$q$), '55000',
  'a change row is never updated');
select is(pg_temp.trap($q$delete from app.market_signal_changes$q$), '55000',
  'and never deleted');
select is(pg_temp.trap($q$delete from app.market_signals
  where id = '00000000-0000-4000-8000-000003430010'$q$), 'market_signal_changes_signal_fkey',
  'a signal with a change row cannot be deleted either');

-- ---------------------------------------------------------------------------
-- The read door: pages, the single company, the windows and the fingerprint
-- ---------------------------------------------------------------------------

select is(pg_temp.wj($q$select * from private.read_market_signal_inputs(null, null, null)$q$) ->> 'outcome',
  'invalid_request', 'a page needs a limit');
select is(pg_temp.wj($q$select * from private.read_market_signal_inputs(null, null, 0)$q$) ->> 'outcome',
  'invalid_request', 'of at least 1');
select is(pg_temp.wj($q$select * from private.read_market_signal_inputs(null, null, 51)$q$) ->> 'outcome',
  'invalid_request', 'and at most 50');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, null, 5)$q$,
  pg_temp.tid(1))) ->> 'outcome', 'invalid_request', 'one company takes no limit');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, %L, null)$q$,
  pg_temp.tid(1), pg_temp.tid(2))) ->> 'outcome', 'invalid_request', 'and no cursor');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, null, null)$q$,
  pg_temp.tid(999))) ->> 'outcome', 'not_found', 'a company that does not exist is not found');

-- Companies 3 to 8: tracked and never scored, tracked and scored yesterday, tracked and scored
-- today, dormant with a score, dormant with a score of zero, and dormant and never scored.
select pg_temp.mc(3);
select pg_temp.mc(4, 'tracked', 7, pg_temp.today() - 1);
select pg_temp.mc(5, 'tracked', 7, pg_temp.today());
select pg_temp.mc(6, 'dormant', 5, pg_temp.today() - 1);
select pg_temp.mc(7, 'dormant', 0, pg_temp.today() - 1);
select pg_temp.mc(8, 'dormant');
-- Companies 1 and 2 were written above, tracked and never scored: they are in the page too.
select is(pg_temp.page(null, 50) -> 0 ->> 'outcome', 'read', 'a page reads');
select is((select pg_catalog.string_agg(row_value ->> 'market_company_id', ',' order by row_value ->> 'market_company_id')
  from pg_catalog.jsonb_array_elements(pg_temp.page(null, 50)) as row_value),
  (select pg_catalog.string_agg(pg_temp.tid(n)::text, ',' order by pg_temp.tid(n)::text)
   from pg_catalog.unnest(array[1, 2, 3, 4, 6, 8]) as n),
  'it holds every tracked company not scored today and every dormant one whose score is not zero');
select is((pg_temp.page(null, 50) -> 0) - 'market_company_id' - 'tracking_status' - 'listed_on'
    - 'input_fingerprint' - 'points_json' - 'funding_json' - 'signals_json' - 'enrichment_json',
  pg_catalog.jsonb_build_object('outcome', 'read', 'as_of', pg_temp.today(),
    'policy_version_id', pg_temp.policy(), 'rules_json', pg_temp.rules(), 'has_more', false,
    'remaining_count', 6),
  'every row carries the day, the current policy and its rules, and what remains');
select is(pg_temp.page(null, 2) -> 0 ->> 'market_company_id', pg_temp.tid(1)::text,
  'a page of two starts at the lowest id');
select is((select pg_catalog.string_agg(row_value ->> 'has_more' || ':' || (row_value ->> 'remaining_count'), ',')
  from pg_catalog.jsonb_array_elements(pg_temp.page(null, 2)) as row_value), 'true:6,true:6',
  'and says there is more, with the whole count');
select is((select pg_catalog.string_agg(row_value ->> 'market_company_id', ',' order by row_value ->> 'market_company_id')
  from pg_catalog.jsonb_array_elements(pg_temp.page(2, 2)) as row_value),
  pg_temp.tid(3)::text || ',' || pg_temp.tid(4)::text, 'the cursor continues after a company');
select is((select pg_catalog.string_agg(row_value ->> 'has_more' || ':' || (row_value ->> 'remaining_count'), ',')
  from pg_catalog.jsonb_array_elements(pg_temp.page(4, 2)) as row_value), 'false:6,false:6',
  'and the last page says there is no more');
select is(pg_temp.page(8, 5) -> 0 ->> 'outcome', 'empty',
  'a page past the last company is empty');
select is(pg_temp.page(8, 5) -> 0 ->> 'remaining_count', '6',
  'and still counts what a page from the start would hold');
select is(pg_temp.rd(5) ->> 'tracking_status' || ':' || (pg_temp.rd(5) ->> 'outcome'), 'tracked:read',
  'one company is read even when it was scored today');
select is(pg_temp.rd(7) ->> 'tracking_status' || ':' || (pg_temp.rd(7) ->> 'remaining_count'), 'dormant:0',
  'or is dormant with a score of zero, and the count is zero');
select is(pg_temp.rd(1) ->> 'input_fingerprint', pg_temp.fp(1),
  'the fingerprint a read returns is the one the apply door computes');

-- A snapshot of a company on a day, written directly with the job, run row and reservation it
-- needs, and with the exa point a matched answer with a headcount appends.
create function pg_temp.snap(p_n integer, p_day date, p_status text default 'observed',
  p_matched boolean default true, p_headcount integer default null, p_funding bigint default null,
  p_token text default null, p_round_on date default null) returns void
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
    values (%L, 'market_company', %L, 'provena/market-company.refresh.requested.v1', '{}'::jsonb,
      1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket)
    values (%L, 'refresh-market-company-v1', 'bulk', 'market_company', %L, 'pending', 1,
      'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L);
    update app.job_runs set status = 'succeeded', completed_at = pg_catalog.now()
      where id = %L;
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (%L, 'a5000000-0000-4000-8000-000000000001', 50000000)
    on conflict (run_date) do nothing;
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, (select id from app.market_refresh_runs where run_date = %L),
      'exa_company_lookup', %L, %L, 7000, 'settled', 7000, false, pg_catalog.now());
    insert into app.market_company_snapshots (id, market_company_id, snapshot_on, job_run_id,
      reservation_id, status, matched, headcount, funding_total_usd, last_round_token,
      last_round_on, error_code, settled_at)
    values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L,
      case %L when 'uncertain' then 'provider_timeout' when 'not_sent'
        then 'provider_rate_limited' end, pg_catalog.now())$q$,
    outbox_id, pg_temp.tid(p_n), job_id, job_id, pg_temp.tid(p_n), job_id, outbox_id, p_day,
    job_id, p_day, reservation_id, p_day, 'fixture:' || reservation_id::text, pg_temp.tid(p_n),
    snapshot_id, pg_temp.tid(p_n), p_day, job_id, reservation_id, p_status,
    case when p_status = 'observed' then p_matched end,
    case when p_matched then p_headcount end, case when p_matched then p_funding end,
    case when p_matched then p_token end, case when p_matched then p_round_on end, p_status));
  if p_status = 'observed' and p_matched and p_headcount is not null then
    perform pg_temp.x(pg_catalog.format($q$insert into app.market_company_headcount_points (
        market_company_id, snapshot_id, provider, observed_on, headcount)
      values (%L, %L, 'exa', %L, %L)$q$, pg_temp.tid(p_n), snapshot_id, p_day, p_headcount));
  end if;
end
$function$;
grant execute on function pg_temp.snap(integer, date, text, boolean, integer, bigint, text, date)
  to public;
create function pg_temp.months_ago(p_months integer, p_extra integer default 0) returns date
language sql as $function$
  select (pg_temp.today() - pg_catalog.make_interval(months => p_months))::pg_catalog.date + p_extra
$function$;
grant execute on function pg_temp.months_ago(integer, integer) to public;

-- Company 9: points at the edge of the 62 month window, and every kind of snapshot.
select pg_temp.mc(9);
select pg_temp.snap(9, pg_temp.months_ago(62, -1), 'observed', true, 111);
select pg_temp.snap(9, pg_temp.months_ago(62), 'observed', true, 222);
select pg_temp.snap(9, pg_temp.today() - 40, 'observed', true, 333, 5000000, 'seed',
  pg_temp.today() - 900);
select pg_temp.snap(9, pg_temp.today() - 30, 'observed', true, 444, 9000000, 'series_b',
  pg_temp.today() - 700);
select pg_temp.snap(9, pg_temp.today() - 20, 'observed', false);
select pg_temp.snap(9, pg_temp.today() - 10, 'uncertain', false);
select pg_temp.snap(9, pg_temp.today() - 5, 'not_sent', false);

select is(pg_temp.rd(9) -> 'points_json',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('provider', 'exa', 'observedOn', pg_temp.months_ago(62)::text,
      'headcount', 222),
    pg_catalog.jsonb_build_object('provider', 'exa', 'observedOn', (pg_temp.today() - 40)::text,
      'headcount', 333),
    pg_catalog.jsonb_build_object('provider', 'exa', 'observedOn', (pg_temp.today() - 30)::text,
      'headcount', 444)),
  'the points are those of the last 62 months, oldest first, one day outside the window is left out');
select is(pg_temp.rd(9) -> 'funding_json',
  pg_catalog.jsonb_build_object('snapshotOn', (pg_temp.today() - 30)::text,
    'lastRoundToken', 'series_b', 'lastRoundOn', (pg_temp.today() - 700)::text,
    'fundingTotalUsd', 9000000),
  'the funding is the latest matched observed snapshot, not a miss, an unknown answer or an unsent one');
select is(pg_temp.rd(1) -> 'funding_json', 'null'::jsonb, 'a company with no snapshot has no funding');
select is(pg_temp.rd(1) -> 'points_json', '[]'::jsonb, 'and no points');

-- Company 10: signals of every age and state.
select pg_temp.mc(10);
select pg_temp.sg(20, 10, 'headcount_shrinking', 'medium', pg_temp.months_ago(130));
select pg_temp.sg(21, 10, 'stalled_funding', 'medium', pg_temp.months_ago(130), false,
  pg_temp.months_ago(129));
select pg_temp.sg(22, 10, 'vesting_cohort', 'low', pg_temp.months_ago(100), false,
  pg_temp.months_ago(99));
select pg_temp.sg(23, 10, 'layoffs', 'low', pg_temp.months_ago(130), true);
select pg_temp.sg(24, 10, 'hiring_freeze', 'low', pg_temp.months_ago(130), false);
select pg_temp.sg(25, 10, 'down_round', 'high', pg_temp.months_ago(100), false);
select is((select pg_catalog.string_agg(signal ->> 'id', ',' order by signal ->> 'id')
  from pg_catalog.jsonb_array_elements(pg_temp.rd(10) -> 'signals_json') as signal),
  (select pg_catalog.string_agg(pg_temp.tid(n)::text, ',' order by pg_temp.tid(n)::text)
   from pg_catalog.unnest(array[20, 22, 23, 25]) as n),
  'the signals are those open, live or within 121 months: not an old ended or an old faded one');
select is((select signal from pg_catalog.jsonb_array_elements(pg_temp.rd(10) -> 'signals_json') as signal
  where signal ->> 'id' = pg_temp.tid(22)::text),
  pg_catalog.jsonb_build_object('id', pg_temp.tid(22), 'kind', 'vesting_cohort',
    'functionKey', null, 'origin', 'data_rule', 'strength', 'low', 'occurredOn', pg_temp.months_ago(100)::text,
    'endedOn', pg_temp.months_ago(99)::text, 'lastConfirmedOn', pg_temp.months_ago(100)::text,
    'isLive', false, 'dedupeKey', 'vesting_cohort:' || pg_temp.months_ago(100)::text),
  'a signal is read with exactly its days, strength, liveness and key');

-- The fingerprint changes with every input an evaluation reads, and with nothing else.
select is(pg_temp.fp(9) = pg_temp.fp(9), true, 'the fingerprint of an unchanged company is stable');
create temporary table ms_fp (n integer primary key, value text not null) on commit drop;
grant all on ms_fp to public;
insert into ms_fp values (0, pg_temp.fp(9));
select pg_temp.x($q$update app.market_companies set lock_version = lock_version + 1
  where id = '00000000-0000-4000-8000-000003430009'$q$);
insert into ms_fp values (1, pg_temp.fp(9));
select is((select a.value <> b.value from ms_fp as a, ms_fp as b where a.n = 0 and b.n = 1), true,
  'it changes when the company row is written');
select pg_temp.x($q$do $d$ begin
    insert into app.members (id, email) values ('00000000-0000-4000-8000-000003430099', 'ms-listed@example.test');
    update app.market_companies set listed_on = date '2025-01-01', listed_on_origin = 'member',
      listed_on_set_by_member_id = '00000000-0000-4000-8000-000003430099', listed_on_set_at = now()
    where id = '00000000-0000-4000-8000-000003430009';
  end $d$$q$);
insert into ms_fp values (2, pg_temp.fp(9));
select is((select a.value <> b.value from ms_fp as a, ms_fp as b where a.n = 1 and b.n = 2), true,
  'when the company is listed');
select pg_temp.snap(9, pg_temp.today() - 3, 'observed', true, 555);
insert into ms_fp values (3, pg_temp.fp(9));
select is((select a.value <> b.value from ms_fp as a, ms_fp as b where a.n = 2 and b.n = 3), true,
  'when a snapshot and its point are recorded');
select pg_temp.sg(30, 9, 'layoffs', 'low', pg_temp.today() - 2, false);
insert into ms_fp values (4, pg_temp.fp(9));
select is((select a.value <> b.value from ms_fp as a, ms_fp as b where a.n = 3 and b.n = 4), true,
  'when a signal is recorded');
select pg_temp.x($q$update app.market_signals set strength = 'high', updated_at = updated_at + interval '1 second'
  where id = '00000000-0000-4000-8000-000003430030'$q$);
insert into ms_fp values (5, pg_temp.fp(9));
select is((select a.value <> b.value from ms_fp as a, ms_fp as b where a.n = 4 and b.n = 5), true,
  'when a signal is updated');

-- ---------------------------------------------------------------------------
-- The apply door: what it refuses, with nothing written
-- ---------------------------------------------------------------------------

-- A change row written directly, for a fixture signal whose history a door did not write.
create function pg_temp.chgrow(p_n integer, p_change text, p_reason text, p_day date)
returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_signal_changes (market_signal_id,
      market_company_id, change, reason, changed_on, policy_version_id, rule_version)
    select signal_row.id, signal_row.market_company_id, %L, %L, %L,
      'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1'
    from app.market_signals as signal_row where signal_row.id = %L$q$,
    p_change, p_reason, p_day, pg_temp.tid(p_n)))
$function$;
-- The id of a company's signal of a kind with a dedupe key, or of its only one of the kind.
create function pg_temp.sigid(p_company integer, p_kind text, p_key text default null)
returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_signals
    where market_company_id = %L and kind = %L and (%L::text is null or dedupe_key = %L)$q$,
    pg_temp.tid(p_company), p_kind, p_key, p_key))::uuid
$function$;
create function pg_temp.sigs(p_company integer, p_kind text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      signal_row.strength || ':' || signal_row.occurred_on::text || ':'
      || coalesce(signal_row.ended_on::text, '-') || ':' || signal_row.is_live::text,
      ',' order by signal_row.occurred_on, signal_row.id)
    from app.market_signals as signal_row
    where signal_row.market_company_id = %L and signal_row.kind = %L$q$,
    pg_temp.tid(p_company), p_kind)), 'none')
$function$;
create function pg_temp.chgs(p_company integer, p_kind text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason || '/' || change_row.changed_on::text, ','
      order by change_row.ctid)
    from app.market_signal_changes as change_row
    join app.market_signals as signal_row on signal_row.id = change_row.market_signal_id
    where change_row.market_company_id = %L and signal_row.kind = %L$q$,
    pg_temp.tid(p_company), p_kind)), 'none')
$function$;
grant execute on function pg_temp.chgrow(integer, text, text, date),
  pg_temp.sigid(integer, text, text), pg_temp.sigs(integer, text), pg_temp.chgs(integer, text)
  to public;

select pg_temp.mc(11);
select is(pg_temp.ap(11, pg_temp.idle(), 'not a fingerprint') ->> 'outcome', 'invalid_request',
  'a fingerprint that is not a digest is refused');
select is(pg_temp.ap(11, pg_temp.idle(), null, null, null, null, 'v1') ->> 'outcome',
  'invalid_request', 'and a rule version that does not name one');
select is(pg_temp.ap(999, pg_temp.idle(), pg_catalog.repeat('a', 32)) ->> 'outcome', 'not_found',
  'a company that does not exist is not found');
select is(pg_temp.ap(11, pg_temp.idle(), null, pg_temp.today() - 1) ->> 'outcome', 'expired',
  'an evaluation of yesterday has expired');
select is(pg_temp.ap(11, pg_temp.idle(), null, pg_temp.today() + 1) ->> 'outcome', 'expired',
  'and so has one of tomorrow');
select is(pg_temp.ap(11, pg_temp.idle(), pg_catalog.repeat('0', 32)) ->> 'outcome', 'stale',
  'a fingerprint that is not the current one is stale');
select is(pg_temp.ap(11, pg_temp.idle(), null, null,
  pg_catalog.jsonb_set(pg_temp.rules(), '{weights,low}', '11'::jsonb)) ->> 'outcome',
  'policy_changed', 'other rules than the current policy''s are refused');
select is(pg_temp.ap(11, pg_temp.idle(), null, null, null, pg_temp.tid(999)) ->> 'outcome',
  'policy_changed', 'and so is another policy version');
select is(pg_temp.cnt(11) || '/' || pg_temp.sc(11), '0:0/-:-:false:-',
  'none of those refusals wrote a signal, a change or a score');

-- Each derivation that is not consistent is refused, and the company stays as it was.
create temporary table ms_bad (label text primary key, derivation jsonb not null) on commit drop;
grant all on ms_bad to public;
insert into ms_bad (label, derivation) values
  ('a_extra_key', pg_temp.idle() || '{"extra": 1}'::jsonb),
  ('b_schema_version', pg_catalog.jsonb_set(pg_temp.idle(), '{schemaVersion}', '1'::jsonb)),
  ('c_negative_score', pg_catalog.jsonb_set(pg_temp.idle(), '{score}', '-1'::jsonb)),
  ('d_score_over_cap', pg_catalog.jsonb_set(pg_temp.idle(), '{score}', '10001'::jsonb)),
  ('e_fractional_score', pg_catalog.jsonb_set(pg_temp.idle(), '{score}', '1.5'::jsonb)),
  ('f_rules_not_array', pg_catalog.jsonb_set(pg_temp.idle(), '{rules}', '{}'::jsonb)),
  ('g_sixteen_rules', pg_catalog.jsonb_set(pg_temp.idle(), '{rules}', (pg_temp.idle() -> 'rules') - 2)),
  ('h_repeated_kind', pg_catalog.jsonb_set(pg_temp.idle(), '{rules,1}',
    pg_temp.r('stalled_funding', 'unknown'))),
  ('i_news_kind', pg_catalog.jsonb_set(pg_temp.idle(), '{rules,1}',
    pg_temp.r('layoffs', 'unknown'))),
  ('j_unknown_state', pg_catalog.jsonb_set(pg_temp.idle(), '{rules,0,state}', '"maybe"'::jsonb)),
  ('k_live_without_true', pg_catalog.jsonb_set(pg_temp.idle(), '{rules,0,live}', 'true'::jsonb)),
  ('l_true_without_strength', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', null, pg_temp.today()),
    pg_temp.r('vesting_cohort', 'unknown'))),
  ('m_bad_strength', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'extreme', pg_temp.today()),
    pg_temp.r('vesting_cohort', 'unknown'))),
  ('n_unpadded_day', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_temp.r('headcount_shrinking', 'true', 'medium',
      pg_temp.today()), '{occurredOn}', '"2026-1-1"'::jsonb), '{dedupeKey}',
      '"headcount_shrinking:2026-1-1"'::jsonb), pg_temp.r('vesting_cohort', 'unknown'))),
  ('o_impossible_day', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_temp.r('headcount_shrinking', 'true', 'medium',
      pg_temp.today()), '{occurredOn}', '"2026-02-30"'::jsonb), '{dedupeKey}',
      '"headcount_shrinking:2026-02-30"'::jsonb), pg_temp.r('vesting_cohort', 'unknown'))),
  ('p_future_day', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today() + 1),
    pg_temp.r('vesting_cohort', 'unknown'))),
  ('q_day_before_1990', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'medium', date '1989-12-31'),
    pg_temp.r('vesting_cohort', 'unknown'))),
  ('r_key_not_the_day', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_catalog.jsonb_set(pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today()),
      '{dedupeKey}', '"headcount_shrinking:another"'::jsonb), pg_temp.r('vesting_cohort', 'unknown'))),
  ('s_strength_on_unknown', pg_catalog.jsonb_set(pg_temp.idle(), '{rules,0,strength}', '"low"'::jsonb)),
  ('t_evidence_not_object', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_catalog.jsonb_set(pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today()),
      '{evidence}', '[]'::jsonb), pg_temp.r('vesting_cohort', 'unknown'))),
  ('u_evidence_too_large', pg_temp.der(20, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_catalog.jsonb_set(pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today()),
      '{evidence}', pg_catalog.jsonb_build_object('a', pg_catalog.repeat('x', 4100))),
    pg_temp.r('vesting_cohort', 'unknown'))),
  ('v_live_id_not_an_id', pg_catalog.jsonb_set(pg_temp.idle(), '{liveSignalIds}', '["nope"]'::jsonb)),
  ('w_live_id_of_another_company', pg_catalog.jsonb_set(pg_temp.idle(), '{liveSignalIds}',
    pg_catalog.jsonb_build_array(pg_temp.tid(20)))),
  ('x_live_id_repeated', pg_catalog.jsonb_set(pg_temp.idle(), '{liveSignalIds}',
    pg_catalog.jsonb_build_array(pg_temp.tid(20), pg_temp.tid(20)))),
  ('y_score_without_a_live_signal', pg_catalog.jsonb_set(pg_temp.idle(), '{score}', '5'::jsonb)),
  ('z_live_signal_without_a_score', pg_temp.der(0, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today()),
    pg_temp.r('vesting_cohort', 'unknown')));
select is((select coalesce(pg_catalog.string_agg(bad.label || '=' || pg_temp.out(11, bad.derivation),
    ',' order by bad.label) filter (where pg_temp.out(11, bad.derivation) <> 'invalid_request'),
    'none') from ms_bad as bad), 'none',
  'every inconsistent derivation is invalid_request');
select is((select pg_catalog.count(*)::integer from ms_bad), 26, 'and there are 26 of them');
select is(pg_temp.cnt(11) || '/' || pg_temp.sc(11), '0:0/-:-:false:-',
  'none of them wrote a signal, a change or a score');

-- A dormant company scores nothing and holds no live signal: any other claim is refused.
select pg_temp.mc(12, 'dormant');
select pg_temp.sg(40, 12, 'headcount_shrinking', 'medium', pg_temp.today() - 10, true, null, null,
  pg_temp.today() - 1);
select pg_temp.chgrow(40, 'gained', 'rule_true', pg_temp.today() - 10);
select pg_temp.sg(41, 12, 'layoffs', 'low', pg_temp.today() - 10, true);
select pg_temp.chgrow(41, 'gained', 'recorded', pg_temp.today() - 10);
select is(pg_temp.out(12, pg_temp.idle()), 'invalid_request',
  'a dormant company is refused rules to apply');
select is(pg_temp.out(12, '{"schemaVersion":2,"score":5,"rules":[],"liveSignalIds":[]}'::jsonb),
  'invalid_request', 'and a score above zero');
select is(pg_temp.out(12, pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', 0,
  'rules', '[]'::jsonb, 'liveSignalIds', pg_catalog.jsonb_build_array(pg_temp.tid(41)))),
  'invalid_request', 'and a live signal');
select is(pg_temp.cnt(12) || '/' || pg_temp.sc(12), '2:2/-:-:false:-',
  'and the refusals changed nothing');
select is(pg_temp.ap(12, '{"schemaVersion":2,"score":0,"rules":[],"liveSignalIds":[]}'::jsonb),
  '{"outcome":"applied","gained_count":0,"lost_count":2,"openness_score":0}'::jsonb,
  'a dormant company with no score and nothing live is applied: both live signals are lost');
select is(pg_temp.sig(40), 'headcount_shrinking:medium:' || (pg_temp.today() - 10)::text || ':'
  || pg_temp.today()::text || ':' || (pg_temp.today() - 1)::text || ':false',
  'its open data rule signal ended today and is not live');
select is(pg_temp.chg(40), 'gained/rule_true/' || (pg_temp.today() - 10)::text
  || ',lost/company_dormant/' || pg_temp.today()::text, 'as company_dormant');
select is(pg_temp.sig(41), 'layoffs:low:' || (pg_temp.today() - 10)::text || ':-:-:false',
  'its news signal is no longer live and has no end day');
select is(pg_temp.chg(41), 'gained/recorded/' || (pg_temp.today() - 10)::text
  || ',lost/company_dormant/' || pg_temp.today()::text, 'as company_dormant too');
select is(pg_temp.sc(12), '0:' || pg_temp.today()::text || ':true:market-signal-rules-v1',
  'its score is zero for today, under the policy and the rule version');

-- ---------------------------------------------------------------------------
-- Gaining a signal, restating it, and the signal found true again
-- ---------------------------------------------------------------------------

select pg_temp.mc(13);
select is(pg_temp.ap(13, pg_temp.der(30, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'high', pg_temp.today()),
    pg_temp.r('vesting_cohort', 'unknown'))),
  '{"outcome":"applied","gained_count":1,"lost_count":0,"openness_score":30}'::jsonb,
  'a data rule found true for the first time is applied with one gain');
select is(pg_temp.sigs(13, 'headcount_shrinking'),
  'high:' || pg_temp.today()::text || ':-:true', 'a live signal dated that day was inserted');
select is(pg_temp.q(pg_catalog.format($q$select signal_row.evidence_json::text || ':'
    || signal_row.rule_version || ':' || signal_row.last_confirmed_on::text || ':'
    || signal_row.dedupe_key || ':' || signal_row.origin || ':' || signal_row.lock_version::text
    || ':' || (signal_row.policy_version_id = 'a5000000-0000-4000-8000-000000000001')::text
    from app.market_signals as signal_row where signal_row.id = %L$q$,
    pg_temp.sigid(13, 'headcount_shrinking'))),
  '{"figure": 7}:market-signal-rules-v1:' || pg_temp.today()::text || ':headcount_shrinking:'
  || pg_temp.today()::text || ':data_rule:1:true',
  'with its evidence, rule version, confirmation day, key and policy version');
select is(pg_temp.chgs(13, 'headcount_shrinking'), 'gained/rule_true/' || pg_temp.today()::text,
  'and one gained change row, as rule_true');
select is(pg_temp.sc(13), '30:' || pg_temp.today()::text || ':true:market-signal-rules-v1',
  'the company is scored with the day, the policy version and the rule version');

-- Found true again the same day with a weaker strength: the signal is restated, no change row.
select is(pg_temp.ap(13, pg_temp.derm(20, pg_catalog.jsonb_build_array(pg_temp.sigid(13, 'headcount_shrinking')), pg_catalog.jsonb_build_array(pg_temp.r('stalled_funding', 'unknown'),
      pg_temp.r('headcount_shrinking', 'true', 'medium', pg_temp.today()),
      pg_temp.r('vesting_cohort', 'unknown')))),
  '{"outcome":"applied","gained_count":0,"lost_count":0,"openness_score":20}'::jsonb,
  'a rule still true with the same key changes no liveness');
select is(pg_temp.sigs(13, 'headcount_shrinking'), 'medium:' || pg_temp.today()::text || ':-:true',
  'the signal has its new strength and is still the only one');
select is(pg_temp.chgs(13, 'headcount_shrinking'), 'gained/rule_true/' || pg_temp.today()::text,
  'and no change row was written');
select is(pg_temp.sc(13), '20:' || pg_temp.today()::text || ':true:market-signal-rules-v1',
  'but the score follows');

-- Acceptance: an open signal live yesterday, the rule false today.
select pg_temp.mc(14, 'tracked', 20, pg_temp.today() - 1);
select pg_temp.sg(50, 14, 'headcount_shrinking', 'medium', pg_temp.today() - 10, true, null, null,
  pg_temp.today() - 1);
select pg_temp.chgrow(50, 'gained', 'rule_true', pg_temp.today() - 10);
select is(pg_temp.ap(14, pg_temp.der(0, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'false'), pg_temp.r('vesting_cohort', 'unknown'))),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a rule found false is applied with one loss');
select is(pg_temp.sig(50), 'headcount_shrinking:medium:' || (pg_temp.today() - 10)::text || ':'
  || pg_temp.today()::text || ':' || (pg_temp.today() - 1)::text || ':false',
  'the signal ended today and is not live');
select is(pg_temp.chg(50), 'gained/rule_true/' || (pg_temp.today() - 10)::text
  || ',lost/no_longer_true/' || pg_temp.today()::text,
  'exactly one lost no_longer_true row was written, dated today');
select is(pg_temp.sc(14), '0:' || pg_temp.today()::text || ':true:market-signal-rules-v1',
  'and the score fell by its weight to zero');

-- A rule that cannot be judged: left alone, or ended as stale once the evaluation says so.
select pg_temp.mc(15, 'tracked', 20, pg_temp.today() - 1);
select pg_temp.sg(51, 15, 'headcount_shrinking', 'medium', pg_temp.today() - 10, true, null, null,
  pg_temp.today() - 1);
select pg_temp.chgrow(51, 'gained', 'rule_true', pg_temp.today() - 10);
select is(pg_temp.ap(15, pg_temp.derm(20, pg_catalog.jsonb_build_array(pg_temp.tid(51)), pg_catalog.jsonb_build_array(pg_temp.r('stalled_funding', 'unknown'),
      pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown')))),
  '{"outcome":"applied","gained_count":0,"lost_count":0,"openness_score":20}'::jsonb,
  'a rule that cannot be judged leaves its open signal live');
select is(pg_temp.sig(51) || '/' || pg_temp.chg(51),
  'headcount_shrinking:medium:' || (pg_temp.today() - 10)::text || ':-:' || (pg_temp.today() - 1)::text
  || ':true/gained/rule_true/' || (pg_temp.today() - 10)::text,
  'with its confirmation day and history untouched');
select is(pg_temp.ap(15, pg_temp.der(0, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'stale'), pg_temp.r('vesting_cohort', 'unknown'))),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a rule stale beyond its grace is applied with one loss');
select is(pg_temp.chg(51), 'gained/rule_true/' || (pg_temp.today() - 10)::text
  || ',lost/data_stale/' || pg_temp.today()::text, 'as data_stale');

-- An ended signal found true again with the same key is reopened, not inserted twice.
select pg_temp.mc(16, 'tracked', 0, pg_temp.today() - 1);
select pg_temp.sg(60, 16, 'stalled_funding', 'medium', pg_temp.today() - 5, false,
  pg_temp.today() - 1, null, pg_temp.today() - 2);
select pg_temp.chgrow(60, 'gained', 'rule_true', pg_temp.today() - 5);
select pg_temp.chgrow(60, 'lost', 'no_longer_true', pg_temp.today() - 1);
select is(pg_temp.ap(16, pg_temp.derm(20, pg_catalog.jsonb_build_array(pg_temp.tid(60)), pg_catalog.jsonb_build_array(
      pg_temp.r('stalled_funding', 'true', 'medium', pg_temp.today() - 5),
      pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown')))),
  '{"outcome":"applied","gained_count":1,"lost_count":0,"openness_score":20}'::jsonb,
  'a rule found true again under the key of an ended signal is applied with one gain');
select is(pg_temp.sig(60), 'stalled_funding:medium:' || (pg_temp.today() - 5)::text || ':-:'
  || pg_temp.today()::text || ':true', 'the same row is open again, confirmed today');
select is(pg_temp.chg(60), 'gained/rule_true/' || (pg_temp.today() - 5)::text
  || ',lost/no_longer_true/' || (pg_temp.today() - 1)::text || ',gained/rule_true/'
  || pg_temp.today()::text, 'and its history alternates');
select is(pg_temp.cnt(16), '1:3', 'no second row was inserted');

-- An open signal whose key changed (a new round) ends, and the new one is inserted.
select pg_temp.mc(17, 'tracked', 20, pg_temp.today() - 1);
select pg_temp.sg(70, 17, 'stalled_funding', 'medium', pg_temp.today() - 30, true, null, null,
  pg_temp.today() - 1);
select pg_temp.chgrow(70, 'gained', 'rule_true', pg_temp.today() - 30);
select is(pg_temp.ap(17, pg_temp.derm(30, '[]'::jsonb, pg_catalog.jsonb_build_array(
      pg_temp.r('stalled_funding', 'true', 'high', pg_temp.today() - 2),
      pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown')))),
  '{"outcome":"applied","gained_count":1,"lost_count":1,"openness_score":30}'::jsonb,
  'a rule true under a new key is applied with one loss and one gain');
select is(pg_temp.sigs(17, 'stalled_funding'),
  'medium:' || (pg_temp.today() - 30)::text || ':' || pg_temp.today()::text || ':false,high:'
  || (pg_temp.today() - 2)::text || ':-:true', 'the old signal ended today and the new one is live');
select is(pg_temp.chgs(17, 'stalled_funding'), 'gained/rule_true/' || (pg_temp.today() - 30)::text
  || ',lost/no_longer_true/' || pg_temp.today()::text || ',gained/rule_true/' || pg_temp.today()::text,
  'with a loss for the old one and a gain for the new');

-- A derivation that ends a signal and keeps it live in one breath is not consistent.
select pg_temp.mc(18, 'tracked', 20, pg_temp.today() - 1);
select pg_temp.sg(75, 18, 'headcount_shrinking', 'medium', pg_temp.today() - 10, true, null, null,
  pg_temp.today() - 1);
select pg_temp.chgrow(75, 'gained', 'rule_true', pg_temp.today() - 10);
select is(pg_temp.out(18, pg_temp.der(20, pg_temp.ids(75), pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'false'), pg_temp.r('vesting_cohort', 'unknown'))),
  'invalid_request', 'a signal that the pass ends cannot also be listed live');
select is(pg_temp.cnt(18) || '/' || pg_temp.sig(75),
  '1:1/headcount_shrinking:medium:' || (pg_temp.today() - 10)::text || ':-:'
  || (pg_temp.today() - 1)::text || ':true', 'and nothing was written');

-- A dedupe key that names another kind of row is never overwritten.
select pg_temp.mc(19);
select pg_temp.sg(76, 19, 'layoffs', 'low', pg_temp.today() - 1, false, null,
  'headcount_shrinking:' || pg_temp.today()::text);
select is(pg_temp.out(19, pg_temp.der(30, '[]'::jsonb, pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'true', 'high', pg_temp.today()),
    pg_temp.r('vesting_cohort', 'unknown'))),
  'invalid_request', 'a key that a news row already holds is refused');

-- ---------------------------------------------------------------------------
-- News signals: recorded, faded and a fade that grew
-- ---------------------------------------------------------------------------

select pg_temp.mc(20);
select pg_temp.sg(80, 20, 'layoffs', 'medium', pg_temp.today() - 3, false);
select is(pg_temp.ap(20, pg_temp.der(20, pg_temp.ids(80), pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown'))),
  '{"outcome":"applied","gained_count":1,"lost_count":0,"openness_score":20}'::jsonb,
  'a news signal that counts for the first time is applied with one gain');
select is(pg_temp.sig(80) || '/' || pg_temp.chg(80),
  'layoffs:medium:' || (pg_temp.today() - 3)::text || ':-:-:true/gained/recorded/'
  || pg_temp.today()::text, 'it is live, recorded');

select pg_temp.mc(21, 'tracked', 20, pg_temp.today() - 1);
select pg_temp.sg(81, 21, 'layoffs', 'medium', pg_temp.today() - 300, true);
select pg_temp.chgrow(81, 'gained', 'recorded', pg_temp.today() - 290);
select is(pg_temp.ap(21, pg_temp.idle()),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a news signal the evaluation no longer counts is applied with one loss');
select is(pg_temp.sig(81) || '/' || pg_temp.chg(81),
  'layoffs:medium:' || (pg_temp.today() - 300)::text || ':-:-:false/gained/recorded/'
  || (pg_temp.today() - 290)::text || ',lost/faded/' || pg_temp.today()::text,
  'it is not live and has no end day: it faded');

select pg_temp.mc(22, 'tracked', 0, pg_temp.today() - 1);
select pg_temp.sg(82, 22, 'layoffs', 'medium', pg_temp.today() - 300, false);
select pg_temp.chgrow(82, 'gained', 'recorded', pg_temp.today() - 290);
select pg_temp.chgrow(82, 'lost', 'faded', pg_temp.today() - 1);
select is(pg_temp.ap(22, pg_temp.der(20, pg_temp.ids(82), pg_temp.r('stalled_funding', 'unknown'),
    pg_temp.r('headcount_shrinking', 'unknown'), pg_temp.r('vesting_cohort', 'unknown'))),
  '{"outcome":"applied","gained_count":1,"lost_count":0,"openness_score":20}'::jsonb,
  'a faded news signal a longer fade brings back is applied with one gain');
select is(pg_temp.sig(82) || '/' || pg_temp.chg(82),
  'layoffs:medium:' || (pg_temp.today() - 300)::text || ':-:-:true/gained/recorded/'
  || (pg_temp.today() - 290)::text || ',lost/faded/' || (pg_temp.today() - 1)::text
  || ',gained/fade_extended/' || pg_temp.today()::text,
  'it is live again with its event day untouched, as fade_extended');

-- ---------------------------------------------------------------------------
-- What holds after every apply above
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer
  from app.market_signals as signal_row
  where signal_row.market_company_id::text like '00000000-0000-4000-8000-00000343%'
    and exists (select 1 from app.market_signal_changes as change_row
      where change_row.market_signal_id = signal_row.id)
    and signal_row.is_live is distinct from (select change_row.change = 'gained'
      from app.market_signal_changes as change_row
      where change_row.market_signal_id = signal_row.id
      order by change_row.ctid desc limit 1)), 0,
  'a signal''s latest change is gained exactly when it is live');
select is((select pg_catalog.count(*)::integer
  from (select change_row.market_signal_id, change_row.change,
      pg_catalog.lag(change_row.change) over (partition by change_row.market_signal_id
        order by change_row.ctid) as previous
    from app.market_signal_changes as change_row
    where change_row.market_company_id::text like '00000000-0000-4000-8000-00000343%') as ordered
  where ordered.change = ordered.previous
    or (ordered.previous is null and ordered.change <> 'gained')), 0,
  'and every signal''s changes alternate, starting with gained');
select is((select pg_catalog.count(*)::integer
  from app.market_companies as company_row
  where company_row.id >= pg_temp.tid(11) and company_row.id <= pg_temp.tid(30)
    and company_row.openness_scored_on = pg_temp.today()
    and (company_row.openness_score > 0) is distinct from exists (
      select 1 from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id and signal_row.is_live)), 0,
  'a company''s score is above zero exactly when one of its signals is live');
select is((select pg_catalog.count(*)::integer
  from app.market_signals as signal_row
  where signal_row.is_live and signal_row.ended_on is not null), 0,
  'and no ended signal is live');

-- ---------------------------------------------------------------------------
-- SQL never evaluates a fade or a rule
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(proc_row.proname, ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.strpos(proc_row.prosrc, 'fadeMonths') > 0
    and proc_row.proname like '%market_signal%'),
  'market_signal_rules_are_valid,market_signal_rules_in_force',
  'only the shape validator and the merge of the talent intelligence fades name the fade table');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('apply_market_company_signals', 'read_market_signal_inputs',
      'market_signal_input_fingerprint')
    and (pg_catalog.strpos(proc_row.prosrc, 'minimumDeclineBp') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'minimumGrowthBp') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'roundTokens') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'weights') > 0)), 0,
  'and the doors read no threshold, round token or weight');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.strpos(proc_row.prosrc, 'market_signal') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0), 0,
  'no private function names both the market signals and company_facts');

select * from finish();
rollback;
