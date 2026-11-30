-- PRO-755. Three more market signals that a rule over the stored company enrichment raises and ends:
-- recent_raise and hiring_slowdown (company-wide) and function_shrinking (one signal for each team that
-- matches, always with its function). The database stores and reads: every rule is evaluated in TypeScript.
-- What is proven here is the vocabulary (the kind, origin and function checks, the open rule key by function,
-- the twelve policy settings and the rules in force they are merged into), the read door's enrichment
-- document and fingerprint, and the apply door with a team signal: two functions open at once, each ended
-- alone, no score, no queue-first stamp and no search kind for a signal that names a function, and a
-- derivation of schema 2 with exactly seventeen slots.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with it.
begin;
select plan(97);

-- ---------------------------------------------------------------------------
-- Fixtures: ids 368xxxx
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000368' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
  pg_temp.callj(text, text), pg_temp.wj(text), pg_temp.jj(text), pg_temp.trap(text) to public;

-- A Member and a Role, so a search can point at a market company.
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036801');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036801', 'ds-active@example.test',
    'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Ds Alpha', 'ds-alpha', 'dsalpha.example.test', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
values (pg_temp.tid(100), pg_temp.tid(21), 'Ds Role', 'active', 'America/Toronto',
  pg_catalog.now(), pg_temp.tid(11));
reset role;

-- A market company, tracked unless said otherwise, scored when a score and a day are given.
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
    pg_temp.tid(p_n), 'm368-' || p_n::text, 'Synthetic company ' || p_n::text, p_status,
    case when p_status = 'dormant' then pg_temp.today() - 50 end,
    p_score, p_scored_on, p_score, p_score));
  return pg_temp.tid(p_n);
end
$function$;
-- A signal written directly. A data rule signal is open unless an end day is given, and carries the
-- function the key names when one is given.
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text,
  p_occurred date, p_live boolean default true, p_ended date default null,
  p_function text default null, p_key text default null, p_confirmed date default null) returns uuid
language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort',
    'recent_raise', 'function_shrinking', 'hiring_slowdown');
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id,
      kind, function_key, origin, strength, occurred_on, ended_on, last_confirmed_on, is_live,
      source_url, rule_version, policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_company), p_kind, p_function,
    case when is_data then 'data_rule' else 'news_research' end, p_strength, p_occurred,
    p_ended, case when is_data then coalesce(p_confirmed, p_occurred) end, p_live,
    case when is_data then null else 'https://news.example.test/' || p_n::text end,
    case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    coalesce(p_key, case when is_data
      then p_kind || ':' || coalesce(p_function || ':', '') || p_occurred::text
      else 'news:' || p_kind || ':' || coalesce(p_function || ':', '') || p_occurred::text end)));
  return pg_temp.tid(p_n);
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
create function pg_temp.policy() returns uuid language sql as $function$
  select pg_temp.q($q$select id::text from private.current_autonomous_sourcing_policy()$q$)::uuid
$function$;
-- The read door for one company, as the worker, as the one row it answers.
create function pg_temp.rd(p_company integer) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.read_market_signal_inputs(%L, null, null)$q$, pg_temp.tid(p_company)))
$function$;
-- The apply door as the worker calls it, with the fingerprint and the rules a fresh read would give.
create function pg_temp.ap(p_company integer, p_derivation jsonb, p_fingerprint text default null,
  p_rules jsonb default null) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, %L, %L::jsonb, 'market-signal-rules-v1', %L::jsonb)$q$,
    pg_temp.tid(p_company), coalesce(p_fingerprint, pg_temp.fp(p_company)), pg_temp.today(),
    pg_temp.policy(), coalesce(p_rules, pg_temp.rules()), p_derivation))
$function$;
create function pg_temp.out(p_company integer, p_derivation jsonb) returns text language sql
as $function$
  select pg_temp.ap(p_company, p_derivation) ->> 'outcome'
$function$;

-- One slot of a derivation. A slot found true carries its strength, event day and evidence; any other
-- state carries none. The key names the function when there is one.
create function pg_temp.e(p_kind text, p_state text, p_strength text default null,
  p_occurred date default null, p_function text default null) returns jsonb language sql
as $function$
  select pg_catalog.jsonb_build_object(
    'kind', p_kind, 'functionKey', p_function, 'state', p_state,
    'strength', case when p_state = 'true' then p_strength end,
    'occurredOn', case when p_state = 'true' then p_occurred::text end,
    'dedupeKey', case when p_state = 'true'
      then p_kind || ':' || coalesce(p_function || ':', '') || p_occurred::text end,
    'evidence', case when p_state = 'true' then '{"figure": 7}'::jsonb end,
    'live', p_state = 'true')
$function$;
-- The seventeen slots, none of them judged.
create function pg_temp.idle_slots() returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(pg_temp.e(slot.kind, 'unknown', null, null, slot.function_key)
    order by slot.ordinal)
  from (values
    (1, 'stalled_funding', null), (2, 'headcount_shrinking', null), (3, 'vesting_cohort', null),
    (4, 'recent_raise', null), (5, 'hiring_slowdown', null),
    (6, 'function_shrinking', 'sales'), (7, 'function_shrinking', 'engineering'),
    (8, 'function_shrinking', 'product'), (9, 'function_shrinking', 'marketing'),
    (10, 'function_shrinking', 'customer_success'), (11, 'function_shrinking', 'operations'),
    (12, 'function_shrinking', 'finance'), (13, 'function_shrinking', 'people'),
    (14, 'function_shrinking', 'design'), (15, 'function_shrinking', 'legal'),
    (16, 'function_shrinking', 'research'), (17, 'function_shrinking', 'consulting')
  ) as slot (ordinal, kind, function_key)
$function$;
-- A derivation: the idle slots with the given ones in place of those of their kind and function.
create function pg_temp.der(p_score integer, p_live jsonb, variadic p_entries jsonb[] default '{}')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', p_score,
    'liveSignalIds', p_live,
    'rules', (select pg_catalog.jsonb_agg(coalesce((
        select given.entry from pg_catalog.unnest(p_entries) as given(entry)
        where given.entry ->> 'kind' = idle.entry ->> 'kind'
          and given.entry -> 'functionKey' = idle.entry -> 'functionKey'
        limit 1), idle.entry) order by idle.ordinal)
      from pg_catalog.jsonb_array_elements(pg_temp.idle_slots()) with ordinality
        as idle(entry, ordinal)))
$function$;
create function pg_temp.ids(variadic p_ns integer[]) returns jsonb language sql as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_temp.tid(n)), '[]'::jsonb) from pg_catalog.unnest(p_ns) as n
$function$;
-- What a company's signals hold, one string each: kind, function, strength, event day, end day and
-- liveness, in the order of the kind and function.
create function pg_temp.sigs(p_company integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(signal_row.kind || ':'
      || coalesce(signal_row.function_key, '-') || ':' || signal_row.strength || ':'
      || signal_row.occurred_on::text || ':' || coalesce(signal_row.ended_on::text, '-') || ':'
      || signal_row.is_live::text, ',' order by signal_row.kind, signal_row.function_key)
    from app.market_signals as signal_row where signal_row.market_company_id = %L$q$,
    pg_temp.tid(p_company))), 'none')
$function$;
create function pg_temp.chg(p_n integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      change_row.change || '/' || change_row.reason, ',' order by change_row.ctid)
    from app.market_signal_changes as change_row where change_row.market_signal_id = %L$q$,
    pg_temp.tid(p_n))), 'none')
$function$;
create function pg_temp.sc(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(company_row.openness_score::text, '-')
      || ':' || coalesce(company_row.queue_first_signal_id::text, '-')
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(p_company)))
$function$;
create function pg_temp.cnt(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select
      (select pg_catalog.count(*) from app.market_signals where market_company_id = %1$L)::text
      || ':' || (select pg_catalog.count(*) from app.market_signal_changes
        where market_company_id = %1$L)::text$q$, pg_temp.tid(p_company)))
$function$;
-- The reasons of the change rows that match a filter, in the order they were written.
create function pg_temp.reasons(p_filter text) returns text language sql as $function$
  select pg_temp.q('select pg_catalog.string_agg(change_row.reason, '','' order by change_row.ctid)
    from app.market_signal_changes as change_row where ' || p_filter)
$function$;
grant execute on function pg_temp.reasons(text) to public;
grant execute on function pg_temp.mc(integer, text, integer, date),
  pg_temp.sg(integer, integer, text, text, date, boolean, date, text, text, date),
  pg_temp.fp(integer), pg_temp.rules(), pg_temp.policy(), pg_temp.rd(integer),
  pg_temp.ap(integer, jsonb, text, jsonb), pg_temp.out(integer, jsonb),
  pg_temp.e(text, text, text, date, text), pg_temp.idle_slots(),
  pg_temp.der(integer, jsonb, jsonb[]), pg_temp.ids(integer[]), pg_temp.sigs(integer),
  pg_temp.chg(integer), pg_temp.sc(integer), pg_temp.cnt(integer) to public;

-- ---------------------------------------------------------------------------
-- Objects and the ledger
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129184629'
    and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select has_function('private', 'market_signal_enrichment_json', array['uuid', 'date'],
  'the enrichment document helper exists');
select has_function('private', 'read_market_signal_inputs', array['uuid', 'uuid', 'integer'],
  'the read door exists');
select has_function('private', 'apply_market_company_signals',
  array['uuid', 'text', 'date', 'uuid', 'jsonb', 'text', 'jsonb'], 'the apply door exists');
select is((select pg_catalog.count(*)::integer
  from (values
    ('private.read_market_signal_inputs(uuid,uuid,integer)', 'provena_worker'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)', 'provena_worker'),
    ('private.market_signal_enrichment_json(uuid,date)', null),
    ('private.market_signal_input_fingerprint(uuid)', null),
    ('private.market_signal_json(app.market_signals)', null),
    ('private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)', null),
    ('private.autonomous_sourcing_market_signal_kinds(uuid)', null),
    ('private.talent_intelligence_policy_limits()', null)) as object_row(signature, runtime_role)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the worker runs the two doors, and no role runs the helpers this change adds or replaces');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('market_signal_enrichment_json', 'market_signal_input_fingerprint',
      'market_signal_json', 'market_signal_rules_in_force', 'autonomous_sourcing_market_signal_kinds',
      'read_market_signal_inputs', 'apply_market_company_signals')
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']), 7,
  'each is security definer with an empty search path');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('market_signal_enrichment_json', 'market_signal_input_fingerprint',
      'market_signal_json', 'market_signal_rules_in_force', 'autonomous_sourcing_market_signal_kinds',
      'read_market_signal_inputs', 'apply_market_company_signals',
      'talent_intelligence_policy_limits', 'load_autonomous_sourcing_review_metrics')
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-755%'), 9,
  'nine functions carry a comment that names this ticket');
select is((select pg_catalog.count(*)::integer from (values
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'insert_company_count := insert_company_count + 1'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'openness_evaluated_at = pg_catalog.clock_timestamp()'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'insert into app.market_company_openness_changes'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'queue_first_signal_id = coalesce(armed_signal_id'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'policy_record.market_signal_rules_json := private.market_signal_rules_in_force(policy_record)'),
    ('private.read_market_signal_inputs(uuid,uuid,integer)',
      'policy_record.market_signal_rules_json := private.market_signal_rules_in_force(policy_record)'),
    ('private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)',
      'strategy_change,leadership_arrival,tender_offer,recent_raise,hiring_slowdown,none,untracked'))
    as patched(signature, fragment)
  where pg_catalog.strpos(pg_catalog.pg_get_functiondef(patched.signature::pg_catalog.regprocedure),
    patched.fragment) > 0), 7,
  'the patched doors keep every earlier patch and carry the new text');

-- ---------------------------------------------------------------------------
-- The twelve policy settings
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.jsonb_object_agg(setting.key, setting.value)::text
  from app.talent_intelligence_policy_versions as policy_row,
    pg_catalog.jsonb_each(pg_catalog.to_jsonb(policy_row)) as setting(key, value)
  where policy_row.version_number = 1
    and setting.key in ('market_recent_raise_months', 'market_recent_raise_strength_level',
      'market_function_shrinking_months', 'market_function_shrinking_min_decline_percent',
      'market_function_shrinking_high_decline_percent',
      'market_function_shrinking_min_team_headcount', 'market_function_shrinking_min_gap_percent',
      'market_hiring_slowdown_average_months', 'market_hiring_slowdown_min_drop_percent',
      'market_hiring_slowdown_min_average_open_jobs', 'market_hiring_slowdown_strength_level',
      'market_enrichment_fresh_days')$q$)::pg_catalog.jsonb,
  '{"market_recent_raise_months": 6, "market_recent_raise_strength_level": 2,
    "market_function_shrinking_months": 6, "market_function_shrinking_min_decline_percent": 15,
    "market_function_shrinking_high_decline_percent": 30,
    "market_function_shrinking_min_team_headcount": 10,
    "market_function_shrinking_min_gap_percent": 5, "market_hiring_slowdown_average_months": 6,
    "market_hiring_slowdown_min_drop_percent": 50, "market_hiring_slowdown_min_average_open_jobs": 10,
    "market_hiring_slowdown_strength_level": 1, "market_enrichment_fresh_days": 62}'::pg_catalog.jsonb,
  'version 1 reads the twelve defaults');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 16 and 27$q$),
  '16:market_recent_raise_months:1:36,17:market_recent_raise_strength_level:1:3,'
  || '18:market_function_shrinking_months:3:24,19:market_function_shrinking_min_decline_percent:1:100,'
  || '20:market_function_shrinking_high_decline_percent:1:100,'
  || '21:market_function_shrinking_min_team_headcount:1:10000,'
  || '22:market_function_shrinking_min_gap_percent:1:100,23:market_hiring_slowdown_average_months:3:12,'
  || '24:market_hiring_slowdown_min_drop_percent:1:100,'
  || '25:market_hiring_slowdown_min_average_open_jobs:1:100000,'
  || '26:market_hiring_slowdown_strength_level:1:3,27:market_enrichment_fresh_days:31:365',
  'the twelve limits are rows 16 to 27');
select is(pg_temp.q('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 27'), '27',
  'twenty-seven settings can be changed');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_raise_months_0', 'market_recent_raise_months', '0'),
    ('b_raise_months_37', 'market_recent_raise_months', '37'),
    ('c_raise_strength_0', 'market_recent_raise_strength_level', '0'),
    ('d_raise_strength_4', 'market_recent_raise_strength_level', '4'),
    ('e_shrink_months_2', 'market_function_shrinking_months', '2'),
    ('f_shrink_months_25', 'market_function_shrinking_months', '25'),
    ('g_min_decline_0', 'market_function_shrinking_min_decline_percent', '0'),
    ('h_high_decline_101', 'market_function_shrinking_high_decline_percent', '101'),
    ('i_min_team_0', 'market_function_shrinking_min_team_headcount', '0'),
    ('j_min_team_10001', 'market_function_shrinking_min_team_headcount', '10001'),
    ('k_gap_0', 'market_function_shrinking_min_gap_percent', '0'),
    ('l_average_months_13', 'market_hiring_slowdown_average_months', '13'),
    ('m_drop_101', 'market_hiring_slowdown_min_drop_percent', '101'),
    ('n_open_jobs_0', 'market_hiring_slowdown_min_average_open_jobs', '0'),
    ('o_slowdown_strength_4', 'market_hiring_slowdown_strength_level', '4'),
    ('p_fresh_30', 'market_enrichment_fresh_days', '30'),
    ('q_fresh_366', 'market_enrichment_fresh_days', '366'),
    ('r_fresh_31', 'market_enrichment_fresh_days', '31'),
    ('s_fresh_365', 'market_enrichment_fresh_days', '365')) as attempt(label, column_name, value)),
  'a_raise_months_0=talent_intelligence_policy_versions_raise_months_check,'
  || 'b_raise_months_37=talent_intelligence_policy_versions_raise_months_check,'
  || 'c_raise_strength_0=talent_intelligence_policy_versions_raise_strength_check,'
  || 'd_raise_strength_4=talent_intelligence_policy_versions_raise_strength_check,'
  || 'e_shrink_months_2=talent_intelligence_policy_versions_shrink_months_check,'
  || 'f_shrink_months_25=talent_intelligence_policy_versions_shrink_months_check,'
  || 'g_min_decline_0=talent_intelligence_policy_versions_shrink_min_decline_check,'
  || 'h_high_decline_101=talent_intelligence_policy_versions_shrink_high_decline_check,'
  || 'i_min_team_0=talent_intelligence_policy_versions_shrink_min_team_check,'
  || 'j_min_team_10001=talent_intelligence_policy_versions_shrink_min_team_check,'
  || 'k_gap_0=talent_intelligence_policy_versions_shrink_min_gap_check,'
  || 'l_average_months_13=talent_intelligence_policy_versions_slowdown_months_check,'
  || 'm_drop_101=talent_intelligence_policy_versions_slowdown_min_drop_check,'
  || 'n_open_jobs_0=talent_intelligence_policy_versions_slowdown_min_average_check,'
  || 'o_slowdown_strength_4=talent_intelligence_policy_versions_slowdown_strength_check,'
  || 'p_fresh_30=talent_intelligence_policy_versions_enrichment_fresh_check,'
  || 'q_fresh_366=talent_intelligence_policy_versions_enrichment_fresh_check,'
  || 'r_fresh_31=ok,s_fresh_365=ok',
  'each column holds the limits of its setting, and its bounds are allowed');

-- ---------------------------------------------------------------------------
-- Market signals: fifteen kinds, the function and the open rule key
-- ---------------------------------------------------------------------------

select pg_temp.mc(1);
create function pg_temp.sig_try(p_kind text, p_origin text, p_function text, p_key text)
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
      function_key, origin, strength, occurred_on, last_confirmed_on, source_url, rule_version,
      policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, 'medium', %L, case when %L = 'data_rule' then %L::date end,
      case when %L = 'news_research' then 'https://news.example.test/probe' end,
      case when %L = 'data_rule' then 'market-signal-rules-v1' end,
      case when %L = 'data_rule' then 'a5000000-0000-4000-8000-000000000001'::uuid end, %L)$q$,
    pg_temp.tid(1), p_kind, p_function, p_origin, pg_temp.today(), p_origin, pg_temp.today(), p_origin,
    p_origin, p_origin, p_key))
$function$;
grant execute on function pg_temp.sig_try(text, text, text, text) to public;

select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.sig_try(attempt.kind,
      attempt.origin, attempt.function_key, attempt.label), ',' order by attempt.label)
  from (values
    ('a_recent_raise', 'recent_raise', 'data_rule', null),
    ('b_hiring_slowdown', 'hiring_slowdown', 'data_rule', null),
    ('c_function_shrinking_sales', 'function_shrinking', 'data_rule', 'sales'),
    ('d_function_shrinking_no_function', 'function_shrinking', 'data_rule', null),
    ('e_function_shrinking_other', 'function_shrinking', 'data_rule', 'other'),
    ('f_function_shrinking_unknown', 'function_shrinking', 'data_rule', 'plumbing'),
    ('g_recent_raise_with_function', 'recent_raise', 'data_rule', 'sales'),
    ('h_hiring_slowdown_with_function', 'hiring_slowdown', 'data_rule', 'finance'),
    ('i_function_shrinking_as_news', 'function_shrinking', 'news_research', 'sales'),
    ('j_recent_raise_as_news', 'recent_raise', 'news_research', null),
    ('k_layoffs_as_data_rule', 'layoffs', 'data_rule', null),
    ('l_arrival_with_function', 'leadership_arrival', 'news_research', 'sales'),
    ('m_unknown_kind', 'mystery', 'news_research', null))
    as attempt(label, kind, origin, function_key)),
  'a_recent_raise=ok,b_hiring_slowdown=ok,c_function_shrinking_sales=ok,'
  || 'd_function_shrinking_no_function=market_signals_function_required_check,'
  || 'e_function_shrinking_other=market_signals_function_check,'
  || 'f_function_shrinking_unknown=market_signals_function_check,'
  || 'g_recent_raise_with_function=market_signals_function_check,'
  || 'h_hiring_slowdown_with_function=market_signals_function_check,'
  || 'i_function_shrinking_as_news=market_signals_origin_kind_check,'
  || 'j_recent_raise_as_news=market_signals_origin_kind_check,'
  || 'k_layoffs_as_data_rule=market_signals_origin_kind_check,'
  || 'l_arrival_with_function=ok,m_unknown_kind=market_signals_kind_check',
  'the kind, origin and function checks hold for the fifteen kinds');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('market_signals_kind_check', 'market_signals_origin_kind_check',
      'market_signals_function_check', 'market_signals_function_required_check',
      'autonomous_sourcing_searches_market_kinds_check')
    and constraint_row.convalidated), 5, 'the five checks are validated');
select matches(pg_catalog.pg_get_indexdef(
    'app.market_signals_one_open_rule_key'::pg_catalog.regclass),
  'UNIQUE.*\(market_company_id, kind, function_key\) NULLS NOT DISTINCT.*WHERE.*origin.*data_rule.*ended_on IS NULL',
  'the open rule key is over the company, kind and function, with a missing function one value');

select pg_temp.mc(2);
select pg_temp.sg(10, 2, 'function_shrinking', 'medium', pg_temp.today() - 3, true, null, 'sales');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
    function_key, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id,
    dedupe_key) values (%L, 'function_shrinking', 'engineering', 'data_rule', 'medium', %L, %L,
    'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001', 'k:engineering')$q$,
    pg_temp.tid(2), pg_temp.today() - 3, pg_temp.today() - 3)), 'ok',
  'a second team may have its own open signal beside the first');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
    function_key, origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id,
    dedupe_key) values (%L, 'function_shrinking', 'sales', 'data_rule', 'medium', %L, %L,
    'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001', 'k:sales-again')$q$,
    pg_temp.tid(2), pg_temp.today() - 2, pg_temp.today() - 2)), 'market_signals_one_open_rule_key',
  'but a second open signal of the same team is refused');
select pg_temp.sg(11, 2, 'recent_raise', 'medium', pg_temp.today() - 3);
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
    origin, strength, occurred_on, last_confirmed_on, rule_version, policy_version_id, dedupe_key)
  values (%L, 'recent_raise', 'data_rule', 'medium', %L, %L, 'market-signal-rules-v1',
    'a5000000-0000-4000-8000-000000000001', 'k:raise-again')$q$,
    pg_temp.tid(2), pg_temp.today() - 2, pg_temp.today() - 2)), 'market_signals_one_open_rule_key',
  'two open company-wide signals of one kind are still refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
    function_key, origin, strength, occurred_on, ended_on, last_confirmed_on, rule_version,
    policy_version_id, dedupe_key) values (%L, 'function_shrinking', 'sales', 'data_rule', 'medium',
    %L, %L, %L, 'market-signal-rules-v1', 'a5000000-0000-4000-8000-000000000001',
    'k:sales-ended')$q$, pg_temp.tid(2), pg_temp.today() - 9, pg_temp.today() - 5,
    pg_temp.today() - 6)), 'ok', 'and an ended signal of a team that has an open one is allowed');

-- The search kinds check, run against a probe column so a search row needs no cycle or persona.
create temporary table ds_probe (market_signal_kinds text[]);
grant all on ds_probe to public;
select lives_ok($q$do $probe$
  begin
    execute pg_catalog.format('alter table pg_temp.ds_probe add constraint ds_probe_check %s',
      (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
        from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conname = 'autonomous_sourcing_searches_market_kinds_check'));
  end
$probe$$q$, 'the search kinds check is copied onto a probe column');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into pg_temp.ds_probe (market_signal_kinds) values (%L::text[])$q$, attempt.kinds)),
    ',' order by attempt.label)
  from (values
    ('a_raise_and_slowdown', '{recent_raise,hiring_slowdown}'),
    ('b_old_and_new', '{layoffs,recent_raise,tender_offer}'),
    ('c_team_kind', '{function_shrinking}'),
    ('d_team_and_company', '{layoffs,function_shrinking}'),
    ('e_unknown', '{layoffs,mystery}'),
    ('f_empty', '{}')) as attempt(label, kinds)),
  'a_raise_and_slowdown=ok,b_old_and_new=ok,c_team_kind=ds_probe_check,'
  || 'd_team_and_company=ds_probe_check,e_unknown=ds_probe_check,f_empty=ok',
  'a search may record the two new company-wide kinds and refuses the team kind');

-- ---------------------------------------------------------------------------
-- The rules in force
-- ---------------------------------------------------------------------------

select is(pg_temp.rules(),
  '{"acquired":{"floorBp":5000,"peakMonth":12},"fadeMonths":{"acquired":24,"down_round":12,"headcount_shrinking":null,"hiring_freeze":6,"layoffs":9,"leadership_exits":6,"rto_mandate":9,"stalled_funding":null,"strategy_change":6,"vesting_cohort":null,"function_shrinking":null,"hiring_slowdown":null,"leadership_arrival":9,"recent_raise":null,"tender_offer":6},"headcount":{"crustToleranceDays":10,"exaToleranceDays":3,"freshDays":7,"maximumPairs":4,"maximumScaleBp":13333,"minimumBaseHeadcount":20,"minimumScaleBp":7500,"pairToleranceDays":7},"headcountShrinking":{"highDeclineBp":2000,"longMonths":12,"minimumDeclineBp":1000,"shortMonths":6},"schemaVersion":1,"stalledFunding":{"maximumMonths":60,"minimumGrowthBp":2000,"minimumMonths":24,"roundAnchorToleranceDays":10,"roundTokens":["pre_seed","seed","angel","series_a","series_b","series_c","series_d","series_e","series_f","series_g","series_h","series_unknown","venture_round"],"snapshotFreshDays":30},"unknownGraceDays":14,"vestingCohort":{"mediumGrowthBp":6000,"minimumGrowthBp":3000,"surgeEndMonthsAgo":42,"surgeStartMonthsAgo":54},"weights":{"high":30,"low":10,"medium":20},"enrichment":{"freshDays":62},"functionShrinking":{"highDeclinePercent":30,"minimumDeclinePercent":15,"minimumGapPercent":5,"minimumTeamHeadcount":10,"months":6},"hiringSlowdown":{"averageMonths":6,"minimumAverageOpenJobs":10,"minimumDropPercent":50,"strength":"low"},"recentRaise":{"months":6,"strength":"medium"}}'::jsonb,
  'under version 1 the rules in force are the domain''s defaults');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(pg_temp.rules() -> 'fadeMonths')),
  15, 'they hold fifteen fades');
select is((select pg_temp.q($q$select (policy_row.market_signal_rules_json -> 'fadeMonths')::text
    || (policy_row.market_signal_rules_json ? 'recentRaise')::text
    from private.current_autonomous_sourcing_policy() as policy_row$q$)) like '%false',
  true, 'while the stored document keeps its own fades and none of the groups');

-- ---------------------------------------------------------------------------
-- The enrichment a company stored, as the read door returns it
-- ---------------------------------------------------------------------------

create temporary table ds_fetches (label text primary key, fetch_id uuid not null) on commit drop;
grant all on ds_fetches to public;
-- A completed paid fetch of a company, settled the given days ago, with the status of each series.
-- p_refused makes it a refused payload, whose spend is settled and which stored nothing.
create function pg_temp.fx(p_label text, p_company integer, p_days integer, p_funding text,
  p_function text, p_jobs text, p_refused boolean default false) returns uuid
language plpgsql as $function$
declare
  fetch_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid;
begin
  reservation_id := pg_temp.q(pg_catalog.format($q$select reserved.reservation_id::text
    from private.reserve_talent_intelligence_spend(%L, 'company_enrichment', 600000) as reserved$q$,
    'fixture-368:' || fetch_id::text))::uuid;
  perform pg_temp.x(pg_catalog.format($q$select private.settle_talent_intelligence_spend(%L,
      'settled', 0, true)$q$, reservation_id));
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_company_enrichment_fetches (
      id, market_company_id, period_month, stage, crust_company_id, reservation_id,
      reserved_micro_usd, credit_price_micro_usd, status, result_code, credits_used_milli,
      credits_reported, cost_micro_usd, funding_status, function_headcount_status,
      open_jobs_status, rows_added, items_dropped, dispatched_at, settled_at)
    values (%1$L, %2$L,
      private.market_company_enrichment_period(pg_catalog.now() - pg_catalog.make_interval(days => %3$s)),
      'enrich', '368990', %4$L, 600000, 300000, 'completed',
      case when %8$L::boolean then 'payload_refused' end, 0, true, 0, %5$L, %6$L, %7$L, 0, 0,
      pg_catalog.now() - pg_catalog.make_interval(days => %3$s),
      pg_catalog.now() - pg_catalog.make_interval(days => %3$s))$q$,
    fetch_id, pg_temp.tid(p_company), p_days, reservation_id, p_funding, p_function, p_jobs,
    p_refused));
  insert into pg_temp.ds_fetches (label, fetch_id) values (p_label, fetch_id);
  return fetch_id;
end
$function$;
grant execute on function pg_temp.fx(text, integer, integer, text, text, text, boolean) to public;
create function pg_temp.round(p_label text, p_company integer, p_announced date, p_type text,
  p_amount bigint, p_minutes integer default 0) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_funding_rounds (market_company_id,
      fetch_id, provider, round_key, announced_on, round_type, amount_usd, observed_at)
    select %L, fetch_row.fetch_id, 'crust', %L || ':' || %L, %L, %L, %L,
      pg_catalog.now() + pg_catalog.make_interval(mins => %s)
    from pg_temp.ds_fetches as fetch_row where fetch_row.label = %L$q$,
    pg_temp.tid(p_company), p_announced::text, p_type, p_announced, p_type, p_amount, p_minutes,
    p_label))
$function$;
create function pg_temp.team(p_label text, p_company integer, p_function text, p_name text,
  p_month date, p_headcount integer, p_minutes integer default 0) returns void language sql
as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_company_function_headcount_points (
      market_company_id, fetch_id, provider, function_key, provider_label, period_month, observed_on,
      headcount, observed_at)
    select %L, fetch_row.fetch_id, 'crust', %L, %L, %L, (%L::date + interval '1 month - 1 day')::date,
      %L, pg_catalog.now() + pg_catalog.make_interval(mins => %s)
    from pg_temp.ds_fetches as fetch_row where fetch_row.label = %L$q$,
    pg_temp.tid(p_company), p_function, p_name, p_month, p_month, p_headcount, p_minutes, p_label))
$function$;
create function pg_temp.jobs(p_label text, p_company integer, p_month date, p_open integer,
  p_minutes integer default 0) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$insert into app.market_company_open_jobs_points (
      market_company_id, fetch_id, provider, period_month, observed_on, open_jobs, observed_at)
    select %L, fetch_row.fetch_id, 'crust', %L, (%L::date + interval '1 month - 1 day')::date,
      %L, pg_catalog.now() + pg_catalog.make_interval(mins => %s)
    from pg_temp.ds_fetches as fetch_row where fetch_row.label = %L$q$,
    pg_temp.tid(p_company), p_month, p_month, p_open, p_minutes, p_label))
$function$;
-- The first day of the month a given number of months before this one.
create function pg_temp.mon(p_back integer) returns date language sql as $function$
  select (pg_catalog.date_trunc('month', pg_temp.today()::pg_catalog.timestamp)
    - pg_catalog.make_interval(months => p_back))::pg_catalog.date
$function$;
grant execute on function pg_temp.round(text, integer, date, text, bigint, integer),
  pg_temp.team(text, integer, text, text, date, integer, integer),
  pg_temp.jobs(text, integer, date, integer, integer), pg_temp.mon(integer) to public;

-- Company 3 stored two answers. The first, 100 days ago, stored every series. The second, 40 days ago,
-- could not read the funding, stored the teams and found no open jobs. A third, 5 days ago, was refused.
select pg_temp.mc(3);
select pg_temp.fx('f1', 3, 100, 'stored', 'stored', 'stored');
select pg_temp.fx('f2', 3, 40, 'unrecognized', 'stored', 'absent');
select pg_temp.fx('f3', 3, 5, 'stored', 'stored', 'stored', true);
-- Funding: a round 40 months ago is outside the 37 month window, one tomorrow is not announced yet, and a
-- second round the same day is a round of its own.
select pg_temp.round('f1', 3, pg_temp.today() - 1200, 'seed', 1000);
select pg_temp.round('f1', 3, pg_temp.today() + 1, 'series_b', 5000);
select pg_temp.round('f1', 3, pg_temp.today() - 40, 'series_a', 20000000);
select pg_temp.round('f1', 3, pg_temp.today() - 40, 'debt', 3000000);
-- Teams: a point 39 months back is outside the 38 month window; Sales has two labels; Other is read like
-- any team.
select pg_temp.team('f1', 3, 'sales', 'Sales', pg_temp.mon(39), 99);
select pg_temp.team('f1', 3, 'sales', 'Sales', pg_temp.mon(6), 40);
select pg_temp.team('f1', 3, 'sales', 'Sales', pg_temp.mon(0), 30);
select pg_temp.team('f1', 3, 'sales', 'Sales Operations', pg_temp.mon(0), 4);
select pg_temp.team('f1', 3, 'other', 'Miscellaneous', pg_temp.mon(0), 8);
-- Open jobs: a month 39 back is outside the window.
select pg_temp.jobs('f1', 3, pg_temp.mon(39), 77);
select pg_temp.jobs('f1', 3, pg_temp.mon(1), 20);
select pg_temp.jobs('f1', 3, pg_temp.mon(0), 12);

select is(pg_temp.rd(3) ->> 'outcome', 'read', 'the read door reads the company');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.rd(3)) as key_row(key)),
  'as_of,enrichment_json,funding_json,has_more,input_fingerprint,listed_on,market_company_id,outcome,'
  || 'points_json,policy_version_id,remaining_count,rules_json,signals_json,tracking_status',
  'its answer has the enrichment document beside the points, funding and signals');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.rd(3) -> 'enrichment_json') as key_row(key)),
  'functionHeadcount,functionHeadcountStoredOn,fundingRounds,fundingStoredOn,openJobs,openJobsStoredOn',
  'the enrichment document has exactly six keys');
select is(pg_temp.rd(3) -> 'enrichment_json' ->> 'fundingStoredOn',
  (pg_temp.today() - 100)::text,
  'funding was last stored 100 days ago: the later answer could not read it');
select is(pg_temp.rd(3) -> 'enrichment_json' ->> 'functionHeadcountStoredOn',
  (pg_temp.today() - 40)::text, 'the teams were last stored 40 days ago, not by the refused answer');
select is(pg_temp.rd(3) -> 'enrichment_json' ->> 'openJobsStoredOn', (pg_temp.today() - 100)::text,
  'open jobs were last stored 100 days ago: the later answer found none');
select is(pg_temp.rd(3) -> 'enrichment_json' -> 'fundingRounds',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('announcedOn', (pg_temp.today() - 40)::text, 'roundType', 'debt',
      'amountUsd', 3000000),
    pg_catalog.jsonb_build_object('announcedOn', (pg_temp.today() - 40)::text, 'roundType', 'series_a',
      'amountUsd', 20000000)),
  'rounds are those inside 37 months and announced by today, oldest first, each round on its own');
select is(pg_temp.rd(3) -> 'enrichment_json' -> 'functionHeadcount',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('functionKey', 'sales', 'providerLabel', 'Sales',
      'periodMonth', pg_temp.mon(6)::text,
      'observedOn', ((pg_temp.mon(6) + interval '1 month - 1 day')::date)::text, 'headcount', 40),
    pg_catalog.jsonb_build_object('functionKey', 'other', 'providerLabel', 'Miscellaneous',
      'periodMonth', pg_temp.mon(0)::text,
      'observedOn', ((pg_temp.mon(0) + interval '1 month - 1 day')::date)::text, 'headcount', 8),
    pg_catalog.jsonb_build_object('functionKey', 'sales', 'providerLabel', 'Sales',
      'periodMonth', pg_temp.mon(0)::text,
      'observedOn', ((pg_temp.mon(0) + interval '1 month - 1 day')::date)::text, 'headcount', 30),
    pg_catalog.jsonb_build_object('functionKey', 'sales', 'providerLabel', 'Sales Operations',
      'periodMonth', pg_temp.mon(0)::text,
      'observedOn', ((pg_temp.mon(0) + interval '1 month - 1 day')::date)::text, 'headcount', 4)),
  'team points are those of each label and month inside 38 months, oldest month first');
select is(pg_temp.rd(3) -> 'enrichment_json' -> 'openJobs',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('periodMonth', pg_temp.mon(1)::text,
      'observedOn', ((pg_temp.mon(1) + interval '1 month - 1 day')::date)::text, 'openJobs', 20),
    pg_catalog.jsonb_build_object('periodMonth', pg_temp.mon(0)::text,
      'observedOn', ((pg_temp.mon(0) + interval '1 month - 1 day')::date)::text, 'openJobs', 12)),
  'open jobs are the observation of each month inside 38 months, oldest first');

-- Company 20 stored the same keys twice: the newest observation of each is the one read.
select pg_temp.mc(20);
select pg_temp.fx('h1', 20, 100, 'stored', 'stored', 'stored');
select pg_temp.fx('h2', 20, 40, 'stored', 'stored', 'stored');
select pg_temp.round('h1', 20, pg_temp.today() - 40, 'series_a', 20000000);
select pg_temp.round('h2', 20, pg_temp.today() - 40, 'series_a', 21000000, 5);
select pg_temp.team('h1', 20, 'sales', 'Sales', pg_temp.mon(0), 30);
select pg_temp.team('h2', 20, 'sales', 'Sales', pg_temp.mon(0), 31, 5);
select pg_temp.jobs('h1', 20, pg_temp.mon(0), 12);
select pg_temp.jobs('h2', 20, pg_temp.mon(0), 10, 5);
select is((pg_temp.rd(20) -> 'enrichment_json' -> 'fundingRounds' -> 0 ->> 'amountUsd') || ','
    || (pg_temp.rd(20) -> 'enrichment_json' -> 'functionHeadcount' -> 0 ->> 'headcount') || ','
    || (pg_temp.rd(20) -> 'enrichment_json' -> 'openJobs' -> 0 ->> 'openJobs') || ','
    || pg_catalog.jsonb_array_length(pg_temp.rd(20) -> 'enrichment_json' -> 'fundingRounds') || ','
    || pg_catalog.jsonb_array_length(pg_temp.rd(20) -> 'enrichment_json' -> 'functionHeadcount') || ','
    || pg_catalog.jsonb_array_length(pg_temp.rd(20) -> 'enrichment_json' -> 'openJobs'),
  '21000000,31,10,1,1,1',
  'a later observation of a round, a team month and a jobs month replaces the earlier one');
select is(pg_temp.rd(20) -> 'enrichment_json' ->> 'openJobsStoredOn', (pg_temp.today() - 40)::text,
  'and each series was last stored by the newer answer');

select pg_temp.mc(4);
select is(pg_temp.rd(4) -> 'enrichment_json',
  '{"openJobs": [], "fundingRounds": [], "fundingStoredOn": null, "openJobsStoredOn": null,
    "functionHeadcount": [], "functionHeadcountStoredOn": null}'::jsonb,
  'a company with nothing stored has three null days and three empty lists');
select is(pg_temp.rd(3) -> 'signals_json', '[]'::jsonb, 'a company with no signal has none in the document');
select pg_temp.sg(20, 4, 'function_shrinking', 'high', pg_temp.today() - 5, true, null, 'sales');
select pg_temp.sg(21, 4, 'recent_raise', 'medium', pg_temp.today() - 5);
select is((select pg_catalog.string_agg((signal ->> 'kind') || ':' || coalesce(signal ->> 'functionKey', '-'),
    ',' order by signal ->> 'kind')
  from pg_catalog.jsonb_array_elements(pg_temp.rd(4) -> 'signals_json') as signal),
  'function_shrinking:sales,recent_raise:-', 'each signal carries its function, or null');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.rd(4) -> 'signals_json' -> 0) as key_row(key)),
  'dedupeKey,endedOn,functionKey,id,isLive,kind,lastConfirmedOn,occurredOn,origin,strength',
  'and a signal has ten keys');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, null, null)$q$,
    '00000000-0000-4000-8000-000000368999')) ->> 'outcome', 'not_found',
  'a company that does not exist is not found');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_market_signal_inputs(%L, null, null)$q$,
    '00000000-0000-4000-8000-000000368999')) -> 'enrichment_json', 'null'::jsonb,
  'and has no enrichment document');
select is(pg_temp.wj($q$select * from private.read_market_signal_inputs(null, null, 0)$q$) ->> 'outcome',
  'invalid_request', 'a page of no size is invalid');
select is(pg_temp.wj($q$select * from private.read_market_signal_inputs(null, null, 0)$q$) -> 'enrichment_json',
  'null'::jsonb, 'and has no enrichment document either');

-- ---------------------------------------------------------------------------
-- The fingerprint
-- ---------------------------------------------------------------------------

create temporary table ds_prints (label text primary key, print text not null) on commit drop;
grant all on ds_prints to public;
select pg_temp.mc(19);
select pg_temp.fx('g1', 19, 100, 'stored', 'stored', 'stored');
insert into ds_prints (label, print) values ('base', pg_temp.fp(19));
select is(pg_temp.fp(19), (select print from ds_prints where label = 'base'),
  'two reads with nothing changed give one digest');
-- A refused payload settles no new stored answer.
select pg_temp.fx('g2', 19, 5, 'stored', 'stored', 'stored', true);
select is(pg_temp.fp(19), (select print from ds_prints where label = 'base'),
  'a refused answer leaves the digest as it was');
select pg_temp.fx('g3', 19, 40, 'stored', 'stored', 'stored');
select isnt(pg_temp.fp(19), (select print from ds_prints where label = 'base'),
  'a new completed answer changes it');
insert into ds_prints (label, print) values ('answered', pg_temp.fp(19));
select pg_temp.jobs('g3', 19, pg_temp.mon(3), 14);
select isnt(pg_temp.fp(19), (select print from ds_prints where label = 'answered'),
  'and so does a new observation of it');
select is(pg_catalog.length(pg_temp.fp(19)), 32, 'the digest is 32 hex characters');

-- ---------------------------------------------------------------------------
-- The apply door: seventeen slots
-- ---------------------------------------------------------------------------

select is(pg_catalog.jsonb_array_length(pg_temp.idle_slots()), 17, 'a derivation has seventeen slots');

-- Two teams match at once: both are raised, none counts in the score and neither arms the queue.
select pg_temp.mc(5, 'tracked', 0, pg_temp.today() - 1);
select is(pg_temp.ap(5, pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'high', pg_temp.today(), 'sales'),
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'engineering'))),
  '{"outcome":"applied","gained_count":2,"lost_count":0,"openness_score":0}'::jsonb,
  'two teams raised at once and a score of zero are applied with two gains');
select is(pg_temp.sigs(5),
  'function_shrinking:engineering:medium:' || pg_temp.today()::text || ':-:true,'
  || 'function_shrinking:sales:high:' || pg_temp.today()::text || ':-:true',
  'each team has its own open signal, dated that day and live');
select is(pg_temp.sc(5), '0:-', 'the company scores zero and a high team signal armed no queue-first stamp');
select is(pg_temp.reasons(pg_catalog.format('change_row.market_company_id = %L', pg_temp.tid(5))), 'rule_true,rule_true',
  'and the change log holds one rule_true for each');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(signal_row.dedupe_key, ',' order by signal_row.dedupe_key)
  from app.market_signals as signal_row where signal_row.market_company_id = %L$q$, pg_temp.tid(5))),
  'function_shrinking:engineering:' || pg_temp.today()::text || ',function_shrinking:sales:'
  || pg_temp.today()::text, 'the keys name the function and the day');

-- Sales stops matching and engineering still does: only sales ends. The sales signal's id is read.
create function pg_temp.sid(p_company integer, p_function text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_signals
    where market_company_id = %L and function_key = %L$q$, pg_temp.tid(p_company), p_function))::uuid
$function$;
grant execute on function pg_temp.sid(integer, text) to public;
select is(pg_temp.ap(5, pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb,
      pg_temp.e('function_shrinking', 'false', null, null, 'sales'),
      pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'engineering')),
    '{liveSignalIds}', pg_catalog.jsonb_build_array(pg_temp.sid(5, 'engineering')))),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a team that stops matching is applied with one loss');
select is(pg_temp.sigs(5),
  'function_shrinking:engineering:medium:' || pg_temp.today()::text || ':-:true,'
  || 'function_shrinking:sales:high:' || pg_temp.today()::text || ':' || pg_temp.today()::text || ':false',
  'sales ended today and engineering stays open and live');
select is(pg_temp.reasons(pg_catalog.format('change_row.market_signal_id = %L', pg_temp.sid(5, 'sales'))), 'rule_true,no_longer_true',
  'sales has one rule_true and one no_longer_true');
select is(pg_temp.reasons(pg_catalog.format('change_row.market_signal_id = %L', pg_temp.sid(5, 'engineering'))), 'rule_true',
  'and engineering has only its rule_true');
-- Engineering's data goes stale: it ends as data_stale.
select is(pg_temp.ap(5, pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'stale', null, null, 'engineering'))),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a team whose data went stale is applied with one loss');
select is(pg_temp.reasons(pg_catalog.format('change_row.market_signal_id = %L', pg_temp.sid(5, 'engineering'))), 'rule_true,data_stale',
  'and it ended as data_stale');
select is(pg_temp.sc(5), '0:-', 'the score is still zero');

-- A score with only a team signal live is not consistent, and a team signal alone needs a score of zero.
select pg_temp.mc(6, 'tracked', 0, pg_temp.today() - 1);
select is(pg_temp.out(6, pg_temp.der(20, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'sales'))),
  'invalid_request', 'a score of 20 with only a team signal is refused');
select is(pg_temp.cnt(6) || '/' || pg_temp.sc(6), '0:0/0:-', 'and nothing was written');
select is(pg_temp.out(6, pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'sales'))),
  'applied', 'a score of zero with only a team signal is applied');

-- A company-wide recent raise and a team signal in one pass: only the raise scores.
select pg_temp.mc(7, 'tracked', 0, pg_temp.today() - 1);
select is(pg_temp.ap(7, pg_temp.der(20, '[]'::jsonb,
    pg_temp.e('recent_raise', 'true', 'medium', pg_temp.today() - 10),
    pg_temp.e('function_shrinking', 'true', 'high', pg_temp.today(), 'product'))),
  '{"outcome":"applied","gained_count":2,"lost_count":0,"openness_score":20}'::jsonb,
  'a recent raise and a team signal are applied with the raise''s weight');
select is(pg_temp.sigs(7),
  'function_shrinking:product:high:' || pg_temp.today()::text || ':-:true,'
  || 'recent_raise:-:medium:' || (pg_temp.today() - 10)::text || ':-:true',
  'both signals are live');
select is(pg_temp.sc(7), '20:-', 'and the medium raise did not arm the queue');

-- A high company-wide recent raise arms the queue-first stamp, and a high team signal beside it does not.
select pg_temp.mc(8, 'tracked', 0, pg_temp.today() - 1);
select is(pg_temp.ap(8, pg_temp.der(30, '[]'::jsonb,
    pg_temp.e('recent_raise', 'true', 'high', pg_temp.today() - 3),
    pg_temp.e('function_shrinking', 'true', 'high', pg_temp.today(), 'sales'))) ->> 'openness_score',
  '30', 'a high raise and a high team signal score 30');
select is(pg_temp.q(pg_catalog.format($q$select (company_row.queue_first_signal_id
      = (select signal_row.id from app.market_signals as signal_row
        where signal_row.market_company_id = company_row.id and signal_row.kind = 'recent_raise'))::text
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(8))),
  'true', 'the queue-first stamp names the raise');
select pg_temp.mc(9, 'tracked', 0, pg_temp.today() - 1);
select is(pg_temp.ap(9, pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'high', pg_temp.today(), 'sales'))) ->> 'outcome',
  'applied', 'a high team signal alone is applied');
select is(pg_temp.q(pg_catalog.format($q$select (company_row.queue_first_signal_id is null
      and company_row.queue_first_signal_at is null)::text
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(9))),
  'true', 'and leaves the queue-first columns as they were');

-- Two teams are open already, written directly: the derivation ends one and keeps the other.
select pg_temp.mc(10, 'tracked', 0, pg_temp.today() - 1);
select pg_temp.sg(30, 10, 'function_shrinking', 'medium', pg_temp.today() - 10, true, null, 'sales',
  null, pg_temp.today() - 1);
select pg_temp.sg(31, 10, 'function_shrinking', 'medium', pg_temp.today() - 10, true, null, 'engineering',
  null, pg_temp.today() - 1);
select is(pg_temp.ap(10, pg_temp.der(0, pg_temp.ids(30),
    pg_temp.e('function_shrinking', 'true', 'high', pg_temp.today() - 10, 'sales'),
    pg_temp.e('function_shrinking', 'false', null, null, 'engineering'))),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a team kept with a new strength and another ended are applied with one loss');
select is(pg_temp.sigs(10),
  'function_shrinking:engineering:medium:' || (pg_temp.today() - 10)::text || ':' || pg_temp.today()::text
  || ':false,function_shrinking:sales:high:' || (pg_temp.today() - 10)::text || ':-:true',
  'the kept team has its new strength and the other is closed');
select is(pg_temp.sc(10), '0:-', 'with no score');

-- A dormant company ends every open signal, a team signal included.
select pg_temp.mc(11, 'dormant', 0, pg_temp.today() - 1);
select pg_temp.sg(32, 11, 'function_shrinking', 'medium', pg_temp.today() - 10, true, null, 'sales');
select is(pg_temp.ap(11, '{"schemaVersion":2,"score":0,"rules":[],"liveSignalIds":[]}'::jsonb),
  '{"outcome":"applied","gained_count":0,"lost_count":1,"openness_score":0}'::jsonb,
  'a dormant company is applied with the loss of its team signal');
select is(pg_temp.chg(32), 'lost/company_dormant', 'as company_dormant');

-- Each derivation that is not consistent is refused, and the company stays as it was.
select pg_temp.mc(12, 'tracked', 0, pg_temp.today() - 1);
create temporary table ds_bad (label text primary key, derivation jsonb not null) on commit drop;
grant all on ds_bad to public;
insert into ds_bad (label, derivation) values
  ('a_schema_1', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{schemaVersion}', '1'::jsonb)),
  ('b_schema_3', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{schemaVersion}', '3'::jsonb)),
  ('c_sixteen_slots', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules}',
    (pg_temp.der(0, '[]'::jsonb) -> 'rules') - 16)),
  ('d_three_slots', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules}',
    (pg_temp.der(0, '[]'::jsonb) -> 'rules') - 16 - 15 - 14 - 13 - 12 - 11 - 10 - 9 - 8 - 7 - 6 - 5 - 4 - 3)),
  ('e_eighteen_slots', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules}',
    (pg_temp.der(0, '[]'::jsonb) -> 'rules') || pg_temp.e('function_shrinking', 'unknown', null, null, 'sales'))),
  ('f_repeated_company_slot', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,1}',
    pg_temp.e('stalled_funding', 'unknown'))),
  ('g_repeated_team_slot', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,6}',
    pg_temp.e('function_shrinking', 'unknown', null, null, 'sales'))),
  ('h_team_without_function', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5,functionKey}',
    'null'::jsonb)),
  ('i_function_on_recent_raise', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,3,functionKey}',
    '"sales"'::jsonb)),
  ('j_function_on_stalled_funding', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,0,functionKey}',
    '"sales"'::jsonb)),
  ('k_function_other', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5,functionKey}',
    '"other"'::jsonb)),
  ('l_function_not_in_list', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5,functionKey}',
    '"plumbing"'::jsonb)),
  ('m_function_a_number', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5,functionKey}',
    '7'::jsonb)),
  ('n_function_key_missing', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5}',
    (pg_temp.der(0, '[]'::jsonb) -> 'rules' -> 5) - 'functionKey')),
  ('o_team_key_without_the_function', pg_temp.der(0, '[]'::jsonb,
    pg_catalog.jsonb_set(pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'sales'),
      '{dedupeKey}', pg_catalog.to_jsonb('function_shrinking:' || pg_temp.today()::text)))),
  ('p_team_key_of_another_function', pg_temp.der(0, '[]'::jsonb,
    pg_catalog.jsonb_set(pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'sales'),
      '{dedupeKey}', pg_catalog.to_jsonb('function_shrinking:engineering:' || pg_temp.today()::text)))),
  ('q_company_key_with_a_function', pg_temp.der(20, '[]'::jsonb,
    pg_catalog.jsonb_set(pg_temp.e('recent_raise', 'true', 'medium', pg_temp.today()),
      '{dedupeKey}', pg_catalog.to_jsonb('recent_raise:sales:' || pg_temp.today()::text)))),
  ('r_team_score_without_company_signal', pg_temp.der(20, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today(), 'sales'))),
  ('s_company_signal_without_score', pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('hiring_slowdown', 'true', 'low', pg_temp.today()))),
  ('t_team_slot_listed_on_company_kind', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,4,kind}',
    '"function_shrinking"'::jsonb)),
  ('u_news_kind_in_a_slot', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,3,kind}',
    '"layoffs"'::jsonb)),
  ('v_extra_key_in_a_slot', pg_catalog.jsonb_set(pg_temp.der(0, '[]'::jsonb), '{rules,5}',
    (pg_temp.der(0, '[]'::jsonb) -> 'rules' -> 5) || '{"extra": 1}'::jsonb));
select is((select coalesce(pg_catalog.string_agg(bad.label || '=' || pg_temp.out(12, bad.derivation),
    ',' order by bad.label) filter (where pg_temp.out(12, bad.derivation) <> 'invalid_request'),
    'none') from ds_bad as bad), 'none', 'every inconsistent derivation is invalid_request');
select is((select pg_catalog.count(*)::integer from ds_bad), 22, 'and there are 22 of them');
select is(pg_temp.cnt(12) || '/' || pg_temp.sc(12), '0:0/0:-', 'none of them wrote a signal, a change or a score');

-- A row that carries a dedupe key of another function is not reopened as this team's signal.
select pg_temp.mc(13, 'tracked', 0, pg_temp.today() - 1);
select pg_temp.sg(40, 13, 'function_shrinking', 'medium', pg_temp.today() - 4, false, pg_temp.today() - 2,
  'sales', 'function_shrinking:engineering:' || (pg_temp.today() - 4)::text, pg_temp.today() - 3);
select is(pg_temp.out(13, pg_temp.der(0, '[]'::jsonb,
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today() - 4, 'engineering'))),
  'invalid_request', 'a stored key that another function holds is refused for this team');
select is(pg_temp.cnt(13), '1:0', 'and nothing was written');
-- An ended team signal of the same function and day is reopened under its key.
select pg_temp.mc(14, 'tracked', 0, pg_temp.today() - 1);
select pg_temp.sg(41, 14, 'function_shrinking', 'medium', pg_temp.today() - 4, false, pg_temp.today() - 2,
  'sales', null, pg_temp.today() - 3);
select is(pg_temp.ap(14, pg_temp.der(0, pg_temp.ids(41),
    pg_temp.e('function_shrinking', 'true', 'medium', pg_temp.today() - 4, 'sales'))),
  '{"outcome":"applied","gained_count":1,"lost_count":0,"openness_score":0}'::jsonb,
  'an ended team signal of the same key is reopened with one gain');
select is(pg_temp.cnt(14), '1:1', 'and no second row was inserted');

-- ---------------------------------------------------------------------------
-- The signals a search records, and the rules a Member changes
-- ---------------------------------------------------------------------------

create function pg_temp.point(p_exa text) returns uuid language plpgsql as $function$
declare target_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies (id,
      role_id, provider, provider_company_id, name, source_group, status)
    values (%L, %L, 'exa', %L, %L, 'recommended', 'queued')$q$,
    target_id, pg_temp.tid(100), p_exa, 'Name of ' || p_exa));
  return target_id;
end
$function$;
create function pg_temp.kinds(p_company integer) returns text language plpgsql as $function$
declare target_id uuid := pg_temp.point('m368-' || p_company::text);
begin
  return pg_temp.q(pg_catalog.format($q$select case when found_kinds is null then 'null'
      else coalesce(nullif(pg_catalog.array_to_string(found_kinds, ','), ''), 'empty') end
    from (select private.autonomous_sourcing_market_signal_kinds(%L) as found_kinds) as found$q$,
    target_id));
end
$function$;
grant execute on function pg_temp.point(text), pg_temp.kinds(integer) to public;
select pg_temp.mc(15, 'tracked', 20, pg_temp.today());
select pg_temp.sg(50, 15, 'layoffs', 'medium', pg_temp.today() - 3);
select pg_temp.sg(51, 15, 'recent_raise', 'medium', pg_temp.today() - 3);
select pg_temp.sg(52, 15, 'function_shrinking', 'high', pg_temp.today() - 3, true, null, 'sales');
select pg_temp.sg(53, 15, 'leadership_arrival', 'medium', pg_temp.today() - 3, true, null, 'engineering');
select is(pg_temp.kinds(15), 'layoffs,recent_raise',
  'a search records the company-wide kinds that are live and neither a team signal nor a function-head arrival');
select pg_temp.mc(16, 'tracked', 0, pg_temp.today());
select pg_temp.sg(54, 16, 'function_shrinking', 'medium', pg_temp.today() - 3, true, null, 'sales');
select is(pg_temp.kinds(16), 'empty', 'a company whose only live signal names a team is recorded with no kinds');
select pg_temp.mc(17);
select is(pg_temp.kinds(17), 'null', 'and a company never scored is recorded as not known');

-- A Member changes the recent raise: the rules in force carry it, and an apply that read the rules before
-- is refused as a changed policy.
create function pg_temp.save(p_changes text) returns text language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, 'fixture', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036801',
    pg_temp.q($q$select pg_catalog.max(version_number)::text
      from app.talent_intelligence_policy_versions$q$)::integer, p_changes,
    pg_temp.tid(91))) ->> 'outcome'
$function$;
grant execute on function pg_temp.save(text) to public;
select pg_temp.mc(18, 'tracked', 0, pg_temp.today() - 1);
create temporary table ds_rules_before on commit drop as select pg_temp.rules() as rules_json;
grant select on ds_rules_before to public;
select is(pg_temp.save('{"market_recent_raise_months": 37}'), 'invalid_request',
  'the save door refuses a raise of 37 months');
select is(pg_temp.save('{"market_hiring_slowdown_strength_level": 4}'), 'invalid_request',
  'and a strength level of 4');
select is(pg_temp.save('{"market_enrichment_fresh_days": 30}'), 'invalid_request',
  'and freshness of 30 days');
select is(pg_temp.save('{"market_recent_raise_months": 9, "market_recent_raise_strength_level": 3}'),
  'changed', 'a Member saves a raise of 9 months at the high strength');
select is(pg_temp.rules() -> 'recentRaise', '{"months": 9, "strength": "high"}'::jsonb,
  'the rules in force show the new raise');
select is(pg_temp.rules() - 'recentRaise', (select rules_json from ds_rules_before) - 'recentRaise',
  'and everything else as it was');
select is(pg_temp.ap(18, pg_temp.der(0, '[]'::jsonb), null,
    (select rules_json from ds_rules_before)) ->> 'outcome', 'policy_changed',
  'an apply that carries the rules read before the change is refused as a changed policy');
select is(pg_temp.ap(18, pg_temp.der(0, '[]'::jsonb)) ->> 'outcome', 'applied',
  'and one that carries the rules in force is applied');
select is(pg_temp.save('{"market_enrichment_fresh_days": 90}'), 'changed',
  'a Member saves another of the twelve settings');
select is(pg_temp.ap(18, pg_temp.der(0, '[]'::jsonb), null, pg_temp.rules() || '{"enrichment":{"freshDays":62}}')
  ->> 'outcome', 'policy_changed',
  'and the freshness the worker read before is refused too');
select is(pg_temp.rules() #>> '{enrichment,freshDays}', '90', 'the rules in force carry the new freshness');

select * from finish();

rollback;
