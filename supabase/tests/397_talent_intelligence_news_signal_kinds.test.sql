-- PRO-756. The daily news research reports two more kinds of event: a leadership arrival (a new chief
-- executive, or a new head of a function with the function named) and a tender offer (announced or
-- completed). The database stores the kinds, the function of an arrival and a role and never a person,
-- takes the two fades from the talent intelligence policy and merges them into the market rules in
-- force that the read door, the news begin door and the apply door's comparison use, and activates
-- version 2 of the research prompt in place of version 1. Every story the database can see is below.
-- The suite makes no provider call.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with it.
begin;
select plan(70);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036501');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000365' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
create function pg_temp.dayt(p_ago integer) returns text language sql as $function$
  select pg_catalog.to_char(pg_temp.today() - p_ago, 'YYYY-MM-DD')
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
-- Evaluates its argument and answers nothing, so a step of a story is a statement and not an assertion.
create function pg_temp.u(p_value anyelement) returns void language plpgsql as $function$
begin
  return;
end
$function$;
create function pg_temp.wj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', p_sql)
$function$;
create function pg_temp.jj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', p_sql)
$function$;
grant execute on all functions in schema pg_temp to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036501', 'ns-active@example.test',
    'Active Member', 'active', null);
reset role;

-- A tracked market company, written directly: the tracking doors are another suite.
create function pg_temp.mc(p_exa text) returns uuid language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (exa_company_id, name,
      entry_reason) values (%L, %L, 'role_target')$q$, p_exa, 'Name of ' || p_exa));
  return pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid;
end
$function$;
create function pg_temp.mid(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_companies
    where exa_company_id = %L$q$, p_exa))::uuid
$function$;
grant execute on all functions in schema pg_temp to public;

select pg_temp.mc('exa-365-a');
select pg_temp.mc('exa-365-b');
select pg_temp.mc('exa-365-c');
select pg_temp.mc('exa-365-d');
select pg_temp.mc('exa-365-z');
select pg_temp.mc('exa-365-p');

-- ---------------------------------------------------------------------------
-- The revision, the objects and the grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130133856'
    and revision.minimum_runtime_revision = '20261130133856'
    and revision.release_sha is null), 1,
  'the ledger records the revision and raises the runtime floor to it: both runtimes read what it adds');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261130133855'
    and revision.revision <= '20261130133856'), 1,
  'and it is the only revision after the market refresh runs up to its own');
select is(pg_catalog.to_regprocedure('private.market_news_dedupe_key(text,date)') is null
    and pg_catalog.to_regprocedure(
      'private.insert_market_news_signal(uuid,text,text,date,text,jsonb,uuid,integer)') is null,
  true, 'the dedupe key without a function and the insert without one are gone');
select is((select pg_catalog.count(*)::integer from (values
    ('private.market_news_detail_takes_function(text)'),
    ('private.market_news_dedupe_key(text,text,date)'),
    ('private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)'),
    ('private.insert_market_news_signal(uuid,text,text,text,date,text,jsonb,uuid,integer)'))
    as helper(signature)
  where pg_catalog.to_regprocedure(helper.signature) is not null), 4,
  'the four new helpers exist');
select is((select pg_catalog.count(*)::integer
  from (values
    ('private.market_news_detail_strength(text,text)'),
    ('private.market_news_leader_role(text)'),
    ('private.market_news_detail_takes_function(text)'),
    ('private.market_news_dedupe_key(text,text,date)'),
    ('private.market_signal_rules_in_force(app.autonomous_sourcing_policy_versions)'),
    ('private.market_news_payload_item_is_valid(jsonb,text,date,date)'),
    ('private.insert_market_news_signal(uuid,text,text,text,date,text,jsonb,uuid,integer)'),
    ('private.talent_intelligence_policy_limits()')) as helper(signature)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')),
  0, 'no role runs a new or replaced helper');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('market_news_detail_takes_function', 'market_news_dedupe_key',
      'market_signal_rules_in_force', 'insert_market_news_signal')
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']), 4,
  'each new helper is security definer with an empty search path');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-756%'), 14,
  'fourteen functions carry a comment of this ticket: eight helpers and six patched doors');
select is((select pg_catalog.count(*)::integer from (values
    ('private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)',
      'entry.event_json ->> ''functionKey'''),
    ('private.settle_market_news_company_lookup(uuid,text,text,text,text,bigint,boolean,text)',
      'candidate_record.kind, null::text, candidate_record.strength'),
    ('private.begin_market_news_research(uuid,uuid)',
      'private.market_signal_rules_in_force(policy_record)'),
    ('private.read_market_signal_inputs(uuid,uuid,integer)',
      'private.market_signal_rules_in_force(policy_record)'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      'private.market_signal_rules_in_force(policy_record)'),
    ('private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)',
      'strategy_change,leadership_arrival,tender_offer,'))
    as patched(signature, fragment)
  where pg_catalog.strpos(pg_catalog.pg_get_functiondef(patched.signature::pg_catalog.regprocedure),
    patched.fragment) > 0), 6,
  'the six patched doors carry their new text');
select is((select pg_catalog.count(*)::integer from (values
    ('private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)', 'provena_worker'),
    ('private.settle_market_news_company_lookup(uuid,text,text,text,text,bigint,boolean,text)', 'provena_worker'),
    ('private.begin_market_news_research(uuid,uuid)', 'provena_worker'),
    ('private.read_market_signal_inputs(uuid,uuid,integer)', 'provena_worker'),
    ('private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)', 'provena_worker'),
    ('private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)', 'provena_web'))
    as door(signature, runtime_role)
  where pg_catalog.has_function_privilege(door.runtime_role, door.signature, 'EXECUTE')
    and (select pg_catalog.count(*) from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('anon'), ('authenticated'), ('public')) as other(role_name)
      where other.role_name <> door.runtime_role
        and pg_catalog.has_function_privilege(other.role_name, door.signature, 'EXECUTE')) = 0), 6,
  'each patched door keeps its runtime and no other');

-- ---------------------------------------------------------------------------
-- Talent intelligence policy: the two fades
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select (private.talent_intelligence_policy_settings(policy_row) ->> 'market_leadership_arrival_fade_months')
    || ':' || (private.talent_intelligence_policy_settings(policy_row) ->> 'market_tender_offer_fade_months')
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '9:6', 'the seeded version holds the arrival fade at 9 months and the tender offer fade at 6');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('talent_intelligence_policy_versions_arrival_fade_check',
      'talent_intelligence_policy_versions_tender_fade_check')
    and constraint_row.conrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and constraint_row.convalidated), 2, 'each fade has a validated check');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (id, version_number, origin, %I)
        values (pg_catalog.gen_random_uuid(), 99, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_arrival_0', 'market_leadership_arrival_fade_months', 0),
    ('b_arrival_121', 'market_leadership_arrival_fade_months', 121),
    ('c_tender_0', 'market_tender_offer_fade_months', 0),
    ('d_tender_121', 'market_tender_offer_fade_months', 121),
    ('e_arrival_1', 'market_leadership_arrival_fade_months', 1),
    ('f_arrival_120', 'market_leadership_arrival_fade_months', 120),
    ('g_tender_1', 'market_tender_offer_fade_months', 1),
    ('h_tender_120', 'market_tender_offer_fade_months', 120))
    as attempt(label, column_name, value)),
  'a_arrival_0=talent_intelligence_policy_versions_arrival_fade_check,'
  || 'b_arrival_121=talent_intelligence_policy_versions_arrival_fade_check,'
  || 'c_tender_0=talent_intelligence_policy_versions_tender_fade_check,'
  || 'd_tender_121=talent_intelligence_policy_versions_tender_fade_check,'
  || 'e_arrival_1=ok,f_arrival_120=ok,g_tender_1=ok,h_tender_120=ok',
  'a fade is one to 120 whole months');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.kind || ':' || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 10 and 11$q$),
  '10:market_leadership_arrival_fade_months:integer:1:120,11:market_tender_offer_fade_months:integer:1:120',
  'the limits list the two fades after the nine of the earlier tickets');
select is(pg_temp.q($q$select pg_catalog.string_agg(problem.setting_key || ':' || problem.problem || ':'
    || coalesce(problem.minimum::text, '-') || ':' || coalesce(problem.maximum::text, '-'), ',')
  from private.talent_intelligence_policy_setting_problems(
    '{"market_leadership_arrival_fade_months": 0, "market_tender_offer_fade_months": 121}', false)
    as problem$q$),
  'market_leadership_arrival_fade_months:below_minimum:1:120,market_tender_offer_fade_months:above_maximum:1:120',
  'the checker refuses a fade of 0 and of 121');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from private.talent_intelligence_policy_setting_problems(
    '{"market_leadership_arrival_fade_months": 1, "market_tender_offer_fade_months": 120}', false)
    as problem$q$),
  '0', 'and accepts 1 and 120');

-- ---------------------------------------------------------------------------
-- Market signals: twelve kinds and the function of an arrival
-- ---------------------------------------------------------------------------

create function pg_temp.sig_insert(p_kind text, p_function text, p_key text) returns text
language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_signals (market_company_id, kind,
      origin, strength, occurred_on, source_url, dedupe_key, function_key)
    select id, %L, 'news_research', 'medium', pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())), 'https://news.example.test/probe', %L, %L
    from app.market_companies where exa_company_id = 'exa-365-p'$q$, p_kind, p_key, p_function))
$function$;
grant execute on function pg_temp.sig_insert(text, text, text) to public;

select is(pg_temp.sig_insert('leadership_arrival', null, 'k1') || ',' || pg_temp.sig_insert('tender_offer', null, 'k2'),
  'ok,ok', 'both new kinds are accepted as news signals');
select is(pg_temp.sig_insert('leadership_arrival', 'sales', 'k3'), 'ok',
  'an arrival may name a function');
select is(pg_temp.sig_insert('tender_offer', 'sales', 'k4') || ',' || pg_temp.sig_insert('leadership_arrival', 'other', 'k5')
    || ',' || pg_temp.sig_insert('leadership_arrival', 'plumbing', 'k6')
    || ',' || pg_temp.sig_insert('layoffs', 'finance', 'k7'),
  'market_signals_function_check,market_signals_function_check,market_signals_function_check,market_signals_function_check',
  'a function on another kind, other and a word outside the list are refused');
select is(pg_temp.sig_insert('mystery', null, 'k8'), 'market_signals_kind_check',
  'an unknown kind is still refused');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('market_signals_kind_check', 'market_signals_function_check',
      'market_news_company_candidates_event_check', 'autonomous_sourcing_searches_market_kinds_check')
    and constraint_row.convalidated), 4, 'the four widened checks are validated');

-- The search kinds check, run against a probe column so a search row needs no cycle or persona.
create temporary table ns_probe (market_signal_kinds text[]);
grant all on ns_probe to public;
select lives_ok($q$do $probe$
  begin
    execute pg_catalog.format('alter table pg_temp.ns_probe add constraint ns_probe_check %s',
      (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
        from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conname = 'autonomous_sourcing_searches_market_kinds_check'));
  end
$probe$$q$, 'the search kinds check is copied onto a probe column');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into pg_temp.ns_probe (market_signal_kinds) values (%L::text[])$q$, attempt.kinds)),
    ',' order by attempt.label)
  from (values
    ('a_new_kinds', '{leadership_arrival,tender_offer}'),
    ('b_old_and_new', '{layoffs,tender_offer}'),
    ('c_unknown', '{layoffs,mystery}'),
    ('d_empty', '{}')) as attempt(label, kinds)),
  'a_new_kinds=ok,b_old_and_new=ok,c_unknown=ns_probe_check,d_empty=ok',
  'a search may record the two new kinds and still refuses an unknown one');

-- ---------------------------------------------------------------------------
-- The helpers
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(pg_temp.q(pg_catalog.format(
      'select coalesce(private.market_news_detail_strength(%L, %L), ''none'')', pair.kind, pair.detail)),
    ',' order by pair.position)
  from (values (1, 'leadership_arrival', 'arrival_ceo'), (2, 'leadership_arrival', 'arrival_function_head'),
    (3, 'tender_offer', 'tender_announced'), (4, 'tender_offer', 'tender_completed'),
    (5, 'leadership_arrival', 'tender_completed'), (6, 'tender_offer', 'arrival_ceo'),
    (7, 'layoffs', 'scale_major'), (8, 'leadership_exits', 'exit_function_head'))
    as pair(position, kind, detail)),
  'high,medium,low,medium,none,none,high,medium',
  'the strength is the one the table gives each new pair and the old pairs are unchanged');
select is((select pg_catalog.string_agg(pg_temp.q(pg_catalog.format(
      'select coalesce(private.market_news_leader_role(%L), ''none'')', detail.value)), ',' order by detail.position)
  from (values (1, 'arrival_ceo'), (2, 'arrival_function_head'), (3, 'exit_ceo'),
    (4, 'tender_completed'), (5, 'scale_major')) as detail(position, value)),
  'ceo,function_head,ceo,none,none', 'a role is read from an exit or an arrival detail alone');
select is((select pg_catalog.string_agg(pg_temp.q(pg_catalog.format(
      'select coalesce(private.market_news_detail_takes_function(%L)::text, ''null'')', detail.value)), ',' order by detail.position)
  from (values (1, 'arrival_function_head'), (2, 'arrival_ceo'), (3, 'exit_function_head'),
    (4, 'tender_announced')) as detail(position, value)),
  'true,false,false,false', 'only the head of a function names a function');
select is(pg_temp.q($q$select private.market_news_dedupe_key('leadership_arrival', 'sales', date '2026-03-04')
    || '|' || private.market_news_dedupe_key('tender_offer', null, date '2026-03-04')$q$),
  'news:leadership_arrival:sales:2026-03-04|news:tender_offer:2026-03-04',
  'the dedupe key holds the function when there is one');

-- ---------------------------------------------------------------------------
-- The payload check
-- ---------------------------------------------------------------------------

create function pg_temp.item(p_kind text, p_detail text, p_strength text, p_leader text,
  p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(1), 'kind', p_kind,
    'detail', p_detail, 'strength', p_strength, 'leaderRole', p_leader,
    'occurredOn', pg_temp.dayt(5), 'publisher', 'news.example.test',
    'sourceUrl', 'https://news.example.test/probe') || p_extra
$function$;
create function pg_temp.cand_item(p_kind text, p_detail text, p_strength text, p_leader text)
returns jsonb language sql as $function$
  select (pg_temp.item(p_kind, p_detail, p_strength, p_leader) - 'marketCompanyId')
    || pg_catalog.jsonb_build_object('name', 'Probe Co', 'domain', null)
$function$;
create function pg_temp.valid(p_item jsonb, p_shape text default 'event') returns boolean language sql
as $function$
  select pg_temp.q(pg_catalog.format(
    $q$select private.market_news_payload_item_is_valid(%L::jsonb, %L, %L::date, %L::date)::text$q$,
    p_item, p_shape, pg_temp.today() - 90, pg_temp.today()))::boolean
$function$;
grant execute on function pg_temp.item(text, text, text, text, jsonb),
  pg_temp.cand_item(text, text, text, text), pg_temp.valid(jsonb, text) to public;

select is((select coalesce(pg_catalog.string_agg(probe.label, ',' order by probe.label), '')
  from (values
    ('a_arrival_ceo', pg_temp.item('leadership_arrival', 'arrival_ceo', 'high', 'ceo'), true),
    ('b_head_sales', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head', '{"functionKey": "sales"}'), true),
    ('c_tender_announced', pg_temp.item('tender_offer', 'tender_announced', 'low', null), true),
    ('d_layoffs_without_key', pg_temp.item('layoffs', 'scale_major', 'high', null), true),
    ('e_layoffs_null_key', pg_temp.item('layoffs', 'scale_major', 'high', null, '{"functionKey": null}'), true),
    ('f_exit_head_without_key', pg_temp.item('leadership_exits', 'exit_function_head', 'medium',
      'function_head'), true)) as probe(label, item, expected)
  where pg_temp.valid(probe.item) is distinct from probe.expected), '',
  'an arrival, a tender offer and an event of the earlier kinds with no function key are valid');
select is((select coalesce(pg_catalog.string_agg(probe.label, ',' order by probe.label), '')
  from (values
    ('a_head_without_key', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head'), false),
    ('b_head_null_key', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head', '{"functionKey": null}'), false),
    ('c_head_other', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head', '{"functionKey": "other"}'), false),
    ('d_head_unknown', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head', '{"functionKey": "plumbing"}'), false),
    ('e_head_number', pg_temp.item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head', '{"functionKey": 5}'), false),
    ('f_ceo_with_function', pg_temp.item('leadership_arrival', 'arrival_ceo', 'high', 'ceo',
      '{"functionKey": "sales"}'), false),
    ('g_layoffs_with_function', pg_temp.item('layoffs', 'scale_major', 'high', null,
      '{"functionKey": "sales"}'), false),
    ('h_wrong_strength', pg_temp.item('leadership_arrival', 'arrival_ceo', 'medium', 'ceo'), false),
    ('i_wrong_role', pg_temp.item('leadership_arrival', 'arrival_ceo', 'high', 'function_head'), false),
    ('j_unknown_extra_key', pg_temp.item('leadership_arrival', 'arrival_ceo', 'high', 'ceo',
      '{"person": "x"}'), false)) as probe(label, item, expected)
  where pg_temp.valid(probe.item) is distinct from probe.expected), '',
  'a function-head arrival without a known function, a function on any other detail and a stray key are invalid');
select is((select coalesce(pg_catalog.string_agg(probe.label, ',' order by probe.label), '')
  from (values
    ('a_ceo_candidate', pg_temp.cand_item('leadership_arrival', 'arrival_ceo', 'high', 'ceo'), true),
    ('b_tender_candidate', pg_temp.cand_item('tender_offer', 'tender_completed', 'medium', null), false),
    ('c_head_candidate', pg_temp.cand_item('leadership_arrival', 'arrival_function_head', 'medium',
      'function_head'), false)) as probe(label, item, expected)
  where pg_temp.valid(probe.item, 'candidate') is distinct from probe.expected), '',
  'a chief executive arrival may be a candidate and no other new event can');

-- ---------------------------------------------------------------------------
-- The record door, end to end
-- ---------------------------------------------------------------------------

create temporary table ns_tokens (job_id uuid primary key, claim_token uuid not null) on commit drop;
create temporary table ns_runs (job_id uuid primary key, ai_run_id uuid not null) on commit drop;
create temporary table ns_begun (job_id uuid primary key, result jsonb not null) on commit drop;
create temporary table ns_jobs (label text primary key, job_id uuid not null) on commit drop;
grant all on ns_tokens, ns_runs, ns_begun, ns_jobs to public;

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
-- A task for a company (or an industry when the company is null), written directly with its job and
-- event, as the daily door leaves it. Returns the job.
create function pg_temp.newtask(p_label text, p_exa text, p_industry text default null) returns uuid
language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  task_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  day date := pg_temp.today();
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
  insert into ns_jobs (label, job_id) values (p_label, job_id);
  return job_id;
end
$function$;
create function pg_temp.j(p_label text) returns uuid language sql as $function$
  select job_id from ns_jobs where label = p_label
$function$;
create function pg_temp.clm(p_job uuid) returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_market_news_research(%L)$q$, p_job));
  if result ->> 'outcome' = 'claimed' then
    insert into ns_tokens (job_id, claim_token)
    values (p_job, (result ->> 'claim_token')::uuid)
    on conflict (job_id) do update set claim_token = excluded.claim_token;
  end if;
  return result;
end
$function$;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select claim_token from ns_tokens where job_id = p_job
$function$;
create function pg_temp.bgn(p_job uuid) returns jsonb language plpgsql as $function$
declare result jsonb;
begin
  result := pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_news_research(%L, %L)$q$, p_job, pg_temp.tok(p_job)));
  if result ->> 'outcome' = 'admitted' then
    insert into ns_runs (job_id, ai_run_id) values (p_job, (result ->> 'ai_run_id')::uuid);
    insert into ns_begun (job_id, result) values (p_job, result);
  end if;
  return result;
end
$function$;
create function pg_temp.arid(p_job uuid) returns uuid language sql as $function$
  select ai_run_id from ns_runs where job_id = p_job
$function$;
create function pg_temp.tkid(p_job uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select subject_id::text from app.job_runs
    where id = %L$q$, p_job))::uuid
$function$;
create function pg_temp.dz() returns jsonb language sql as $function$
  select pg_catalog.jsonb_object_agg(reason.value, 0)
  from pg_catalog.unnest(array['company_not_tracked', 'company_unconfirmed',
    'company_unidentified', 'confirmation_limit', 'date_future', 'date_invalid',
    'date_missing', 'date_too_old', 'detail_mismatch', 'duplicate', 'kind_unknown',
    'personal_data', 'source_invalid', 'source_not_returned']) as reason(value)
$function$;
-- A successful answer, with the number of events the answer held worked out from it.
create function pg_temp.recs(p_job uuid, p_events jsonb, p_candidates jsonb default '[]'::jsonb)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.record_market_news_research(%L, %L, 'succeeded', %L::jsonb,
      %L::jsonb, '[]'::jsonb, %L::jsonb, %L::integer, null::text, 1000, 200, 'reported', 2,
      'resp_synthetic_1', 120000::bigint, 'calculated')$q$,
    pg_temp.tkid(p_job), pg_temp.arid(p_job), p_events, p_candidates, pg_temp.dz(),
    pg_catalog.jsonb_array_length(p_events) + pg_catalog.jsonb_array_length(p_candidates)))
$function$;
-- One kept event of a tracked company, as the grounding gives it. A function key is written only when given.
create function pg_temp.ev(p_exa text, p_kind text, p_detail text, p_strength text, p_ago integer,
  p_leader text default null, p_function text default null, p_path text default 'story-1')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid(p_exa), 'kind', p_kind,
    'detail', p_detail, 'strength', p_strength, 'leaderRole', p_leader,
    'occurredOn', pg_temp.dayt(p_ago), 'publisher', 'news.example.test',
    'sourceUrl', 'https://news.example.test/' || p_path)
    || case when p_function is null then '{}'::jsonb
      else pg_catalog.jsonb_build_object('functionKey', p_function) end
$function$;
create function pg_temp.cand(p_name text, p_domain text, p_kind text, p_detail text, p_ago integer,
  p_leader text default null, p_strength text default 'high', p_path text default 'story-9')
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('name', p_name, 'domain', p_domain, 'kind', p_kind,
    'detail', p_detail, 'strength', p_strength, 'leaderRole', p_leader,
    'occurredOn', pg_temp.dayt(p_ago), 'publisher', 'news.example.test',
    'sourceUrl', 'https://news.example.test/' || p_path)
$function$;
create function pg_temp.rel(p_job uuid) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.release_market_news_research(%L, %L)$q$,
    p_job, pg_temp.tok(p_job))) ->> 'outcome'
$function$;
create function pg_temp.cid(p_job uuid, p_n integer default 1) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.market_news_company_candidates
    where task_id = %L and ordinal = %s$q$, pg_temp.tkid(p_job), p_n))::uuid
$function$;
create function pg_temp.bl(p_job uuid, p_n integer default 1) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_market_news_company_lookup(%L, %L, %L, null)$q$,
    p_job, pg_temp.tok(p_job), pg_temp.cid(p_job, p_n)))
$function$;
create function pg_temp.sl(p_job uuid, p_exa text, p_name text, p_domain text) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.settle_market_news_company_lookup(%L, 'resolved', %L::text, %L::text,
      %L::text, 7000::bigint, true, null::text)$q$,
    pg_temp.cid(p_job, 1), p_exa, p_name, p_domain))
$function$;
-- A company's signals as one string: kind, function, strength, day offset, live, dedupe key.
create function pg_temp.sg(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      signal_row.kind || ':' || coalesce(signal_row.function_key, '-') || ':' || signal_row.strength || ':'
      || (signal_row.occurred_on - pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp())))::text || ':' || signal_row.is_live::text || ':'
      || signal_row.dedupe_key,
      ',' order by signal_row.occurred_on, signal_row.kind, coalesce(signal_row.function_key, ''))
    from app.market_signals as signal_row
    where signal_row.market_company_id = %L and signal_row.dedupe_key like 'news:%%'$q$,
    pg_temp.mid(p_exa))), 'none')
$function$;
grant execute on all functions in schema pg_temp to public;

-- Company a: a chief executive, two function heads, a second head of sales inside the dedupe days and a
-- function-head exit on the day of the heads.
select pg_temp.newtask('a', 'exa-365-a');
select is(pg_temp.clm(pg_temp.j('a')) ->> 'outcome', 'claimed', 'the research task of company a is claimed');
select is(pg_temp.bgn(pg_temp.j('a')) ->> 'outcome', 'admitted',
  'and begun against version 2 of the prompt, the only one active');
select is((select pg_catalog.jsonb_build_object(
      'prompt', begun.result ->> 'prompt_version_id', 'model', begun.result ->> 'model',
      'effort', begun.result ->> 'reasoning_effort',
      'kinds', (begun.result -> 'output_schema_json' #>
        '{properties,events,items,properties,kind,enum}') ? 'tender_offer',
      'function', (begun.result -> 'output_schema_json' #>
        '{properties,events,items,required}') ? 'function')
    from ns_begun as begun where begun.job_id = pg_temp.j('a')),
  pg_catalog.jsonb_build_object('prompt', 'aa000000-0000-4000-8000-000000000002', 'model', 'gpt-6-sol',
    'effort', 'medium', 'kinds', true, 'function', true),
  'the begin door hands the worker version 2, its model and effort, and a schema that asks for the function');
select is(pg_temp.recs(pg_temp.j('a'), pg_catalog.jsonb_build_array(
    pg_temp.ev('exa-365-a', 'leadership_arrival', 'arrival_ceo', 'high', 5, 'ceo', null, 'story-1'),
    pg_temp.ev('exa-365-a', 'leadership_arrival', 'arrival_function_head', 'medium', 4, 'function_head',
      'sales', 'story-2'),
    pg_temp.ev('exa-365-a', 'leadership_arrival', 'arrival_function_head', 'medium', 4, 'function_head',
      'engineering', 'story-3'),
    pg_temp.ev('exa-365-a', 'leadership_exits', 'exit_function_head', 'medium', 4, 'function_head',
      null, 'story-4'),
    pg_temp.ev('exa-365-a', 'leadership_arrival', 'arrival_function_head', 'medium', 2, 'function_head',
      'sales', 'story-5'))) - 'candidates_queued' - 'listed_recorded',
  '{"outcome": "recorded", "signals_inserted": 4, "duplicates": 1}'::jsonb,
  'four signals are stored and a second head of sales inside the dedupe days is a duplicate');
select is(pg_temp.sg('exa-365-a'),
  'leadership_arrival:-:high:-5:false:news:leadership_arrival:' || pg_temp.dayt(5)
  || ',leadership_arrival:engineering:medium:-4:false:news:leadership_arrival:engineering:' || pg_temp.dayt(4)
  || ',leadership_arrival:sales:medium:-4:false:news:leadership_arrival:sales:' || pg_temp.dayt(4)
  || ',leadership_exits:-:medium:-4:false:news:leadership_exits:' || pg_temp.dayt(4),
  'a chief executive, a head of engineering, a head of sales and an exit are four signals, none live, each with its own key');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || pg_catalog.count(distinct signal_row.dedupe_key)::text
    || ':' || pg_catalog.count(*) filter (where signal_row.function_key is not null)::text
  from app.market_signals as signal_row
  where signal_row.market_company_id = (select id from app.market_companies
      where exa_company_id = 'exa-365-a')
    and signal_row.kind = 'leadership_arrival'$q$),
  '3:3:2', 'three arrivals have three keys and only the two heads of a function carry one');
select is(pg_temp.q($q$select pg_catalog.string_agg(distinct (select pg_catalog.string_agg(key_name, ','
        order by key_name) from pg_catalog.jsonb_object_keys(signal_row.evidence_json) as key_name), '|')
    || '/' || pg_catalog.string_agg(distinct signal_row.evidence_json ->> 'leaderRole', ','
        order by signal_row.evidence_json ->> 'leaderRole')
  from app.market_signals as signal_row
  where signal_row.market_company_id = (select id from app.market_companies
      where exa_company_id = 'exa-365-a')$q$),
  'detail,leaderRole,publisher,schemaVersion,scope,taskId/ceo,function_head',
  'the evidence keeps the closed six keys and a role, never a person');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_signals as signal_row
  where pg_catalog.to_jsonb(signal_row)::text ~* '(Name of|exa-365)'$q$), '0',
  'no column or evidence of a stored signal holds the company text');

-- Company b and c: a tender offer announced and one completed.
select pg_temp.newtask('b', 'exa-365-b');
select pg_temp.u(pg_temp.clm(pg_temp.j('b')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('b')));
select pg_temp.u(pg_temp.recs(pg_temp.j('b'), pg_catalog.jsonb_build_array(
  pg_temp.ev('exa-365-b', 'tender_offer', 'tender_announced', 'low', 6))));
select pg_temp.newtask('c', 'exa-365-c');
select pg_temp.u(pg_temp.clm(pg_temp.j('c')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('c')));
select pg_temp.u(pg_temp.recs(pg_temp.j('c'), pg_catalog.jsonb_build_array(
  pg_temp.ev('exa-365-c', 'tender_offer', 'tender_completed', 'medium', 6))));
select is(pg_temp.sg('exa-365-b') || '|' || pg_temp.sg('exa-365-c'),
  'tender_offer:-:low:-6:false:news:tender_offer:' || pg_temp.dayt(6)
  || '|tender_offer:-:medium:-6:false:news:tender_offer:' || pg_temp.dayt(6),
  'an announced tender offer is stored low and a completed one medium, with no function');

-- Company d: what the door refuses and what an older payload may still do.
select pg_temp.newtask('d', 'exa-365-d');
select pg_temp.u(pg_temp.clm(pg_temp.j('d')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('d')));
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.recs(pg_temp.j('d'),
      pg_catalog.jsonb_build_array(attempt.event)) ->> 'outcome'), ',' order by attempt.label)
  from (values
    ('a_head_without_function', pg_temp.ev('exa-365-d', 'leadership_arrival', 'arrival_function_head',
      'medium', 3, 'function_head')),
    ('b_head_other', pg_temp.ev('exa-365-d', 'leadership_arrival', 'arrival_function_head',
      'medium', 3, 'function_head', 'other')),
    ('c_ceo_with_function', pg_temp.ev('exa-365-d', 'leadership_arrival', 'arrival_ceo',
      'high', 3, 'ceo', 'sales')),
    ('d_tender_with_function', pg_temp.ev('exa-365-d', 'tender_offer', 'tender_completed',
      'medium', 3, null, 'sales'))) as attempt(label, event)),
  'a_head_without_function=invalid_request,b_head_other=invalid_request,'
  || 'c_ceo_with_function=invalid_request,d_tender_with_function=invalid_request',
  'a function-head arrival with no usable function and a function on any other detail are refused');
select is(pg_temp.sg('exa-365-d'), 'none', 'and the refusals wrote nothing');
select is(pg_temp.recs(pg_temp.j('d'), pg_catalog.jsonb_build_array(
    pg_temp.ev('exa-365-d', 'layoffs', 'scale_major', 'high', 3))) ->> 'outcome', 'recorded',
  'an event of an earlier kind with no function key, as a task begun on version 1 sends it, is recorded');
select is(pg_temp.sg('exa-365-d'), 'layoffs:-:high:-3:false:news:layoffs:' || pg_temp.dayt(3),
  'and stored with no function');

-- An industry task: a chief executive arrival at a company that is not tracked is a candidate, and
-- a tender offer there never is.
select pg_temp.newtask('i', null, 'Industry 365');
select pg_temp.u(pg_temp.clm(pg_temp.j('i')));
select pg_temp.u(pg_temp.bgn(pg_temp.j('i')));
select is(pg_temp.recs(pg_temp.j('i'), '[]'::jsonb, pg_catalog.jsonb_build_array(
    pg_temp.cand('Zeta Robotics', 'zeta365.example.test', 'tender_offer', 'tender_completed', 6, null,
      'medium'))) ->> 'outcome', 'invalid_request',
  'a tender offer candidate is refused: only a high strength event may be one');
select is(pg_temp.recs(pg_temp.j('i'), '[]'::jsonb, pg_catalog.jsonb_build_array(
    pg_temp.cand('Zeta Robotics', 'zeta365.example.test', 'leadership_arrival', 'arrival_ceo', 6, 'ceo')))
  - 'listed_recorded' - 'duplicates',
  '{"outcome": "recorded", "candidates_queued": 1, "signals_inserted": 0}'::jsonb,
  'a chief executive arrival at an untracked company is queued as a candidate');
select pg_temp.u(pg_temp.rel(pg_temp.j('i')));
select pg_temp.u(pg_temp.clm(pg_temp.j('i')));
select is(pg_temp.bl(pg_temp.j('i')) ->> 'outcome', 'admitted', 'its lookup is admitted');
select is(pg_temp.sl(pg_temp.j('i'), 'exa-365-zeta', 'Zeta Robotics Inc', 'zeta365.example.test'),
  '{"outcome": "recorded", "signal_outcome": "inserted"}'::jsonb,
  'Exa confirmed the company and the arrival is stored as a signal');
select is(pg_temp.sg('exa-365-zeta'),
  'leadership_arrival:-:high:-6:false:news:leadership_arrival:' || pg_temp.dayt(6),
  'with no function, as a chief executive has none');

-- ---------------------------------------------------------------------------
-- The rules in force
-- ---------------------------------------------------------------------------

create function pg_temp.document() returns jsonb language sql as $function$
  select pg_temp.q($q$select market_signal_rules_json::text
    from private.current_autonomous_sourcing_policy()$q$)::jsonb
$function$;
create function pg_temp.in_force() returns jsonb language sql as $function$
  select pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
    from private.current_autonomous_sourcing_policy() as policy_row$q$)::jsonb
$function$;
create function pg_temp.read_rules(p_exa text) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.read_market_signal_inputs(%L, null, null)$q$, pg_temp.mid(p_exa))) -> 'rules_json'
$function$;
grant execute on function pg_temp.document(), pg_temp.in_force(), pg_temp.read_rules(text) to public;

select is((pg_temp.document() -> 'fadeMonths') ? 'tender_offer', false,
  'the stored rules document still holds ten fades and none of the two new kinds');
select is((pg_temp.read_rules('exa-365-z') -> 'fadeMonths' ->> 'leadership_arrival') || ':'
    || (pg_temp.read_rules('exa-365-z') -> 'fadeMonths' ->> 'tender_offer'),
  '9:6', 'the read door returns the two fades at the policy''s 9 and 6 months');
select is((pg_temp.read_rules('exa-365-z') -> 'fadeMonths') - 'leadership_arrival' - 'tender_offer'
    - 'recent_raise' - 'function_shrinking' - 'hiring_slowdown',
  pg_temp.document() -> 'fadeMonths', 'with the ten fades of the stored document unchanged');
select is(pg_temp.read_rules('exa-365-z') - 'fadeMonths' - 'recentRaise' - 'functionShrinking'
    - 'hiringSlowdown' - 'enrichment', pg_temp.document() - 'fadeMonths',
  'and every other rule of the document unchanged');
select is(pg_temp.read_rules('exa-365-z'), pg_temp.in_force(),
  'the rules the read door returns are the rules in force');
select is((select begun.result -> 'context_json' -> 'rules' from ns_begun as begun
    where begun.job_id = pg_temp.j('a')), pg_temp.in_force(),
  'and so are the rules the news begin door handed the worker');

-- A rules document the worker read before the Member moved a fade.
create temporary table ns_rules_before on commit drop as select pg_temp.read_rules('exa-365-z') as rules_json;
grant select on ns_rules_before to public;

select is(pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, 1,
      '{"market_leadership_arrival_fade_months": 12}', 'a longer arrival fade', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036501', pg_temp.tid(91))) ->> 'outcome',
  'changed', 'a Member saves an arrival fade of 12 months');
select is(pg_temp.q($q$select (change_row.settings_json ->> 'market_leadership_arrival_fade_months')
    || ':' || (change_row.settings_json ->> 'market_tender_offer_fade_months')
  from app.talent_intelligence_policy_changes as change_row where change_row.version_number = 2$q$),
  '12:6', 'the change row holds the whole snapshot, with both fades');
select is((pg_temp.read_rules('exa-365-z') -> 'fadeMonths' ->> 'leadership_arrival') || ':'
    || (pg_temp.read_rules('exa-365-z') -> 'fadeMonths' ->> 'tender_offer'),
  '12:6', 'the read door now returns 12 and the tender offer fade as it was');

create function pg_temp.idle_rule(p_kind text, p_function text default null)
returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('kind', p_kind, 'functionKey', p_function, 'state', 'unknown',
    'strength', null, 'occurredOn', null, 'dedupeKey', null, 'evidence', null, 'live', false)
$function$;
-- The apply door as the worker calls it for company z, which holds no signal, with the given rules.
create function pg_temp.apply_z(p_rules jsonb) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, %L, %L::jsonb, 'market-signal-rules-v1', %L::jsonb)$q$,
    pg_temp.mid('exa-365-z'),
    pg_temp.q(pg_catalog.format($f$select private.market_signal_input_fingerprint(%L)$f$,
      pg_temp.mid('exa-365-z'))),
    pg_temp.today(),
    pg_temp.q($q$select id::text from private.current_autonomous_sourcing_policy()$q$)::uuid,
    p_rules,
    pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', 0, 'liveSignalIds', '[]'::jsonb,
      'rules', pg_catalog.jsonb_build_array(pg_temp.idle_rule('stalled_funding'),
        pg_temp.idle_rule('headcount_shrinking'), pg_temp.idle_rule('vesting_cohort'),
        pg_temp.idle_rule('recent_raise'), pg_temp.idle_rule('hiring_slowdown'))
        || (select pg_catalog.jsonb_agg(pg_temp.idle_rule('function_shrinking', team.name)
          order by team.name)
          from pg_catalog.unnest(array['sales', 'engineering', 'product', 'marketing',
            'customer_success', 'operations', 'finance', 'people', 'design', 'legal', 'research',
            'consulting']) as team(name)))::text)) ->> 'outcome'
$function$;
grant execute on function pg_temp.idle_rule(text, text), pg_temp.apply_z(jsonb) to public;

select is(pg_temp.apply_z((select rules_json from ns_rules_before)), 'policy_changed',
  'an apply carrying the rules read before the Member moved the fade is refused as a changed policy');
select is(pg_temp.apply_z(pg_temp.document()), 'policy_changed',
  'and so is one carrying the stored document alone, which lacks the two fades');
select is(pg_temp.apply_z(pg_temp.read_rules('exa-365-z')), 'applied',
  'an apply carrying the rules in force is applied');

-- ---------------------------------------------------------------------------
-- The prompt
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(prompt_row.id::text || ':' || prompt_row.version_number::text || ':'
      || case when prompt_row.retired_at is not null then 'retired'
              when prompt_row.activated_at is not null then 'active' else 'inactive' end,
    ',' order by prompt_row.version_number)
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'market_news_research'),
  'aa000000-0000-4000-8000-000000000001:1:retired,aa000000-0000-4000-8000-000000000002:2:active',
  'version 1 is retired and version 2 is the one active version');
select is((select prompt_row.provider || ':' || prompt_row.model_default || ':' || prompt_row.reasoning_effort
  from app.ai_prompt_versions as prompt_row where prompt_row.version_number = 2
    and prompt_row.capability = 'market_news_research'),
  'openai:gpt-6-sol:medium', 'it runs on the model and effort version 1 ran on');
select is((select prompt_row.activated_at = revision_row.applied_at
  from app.ai_prompt_versions as prompt_row cross join app.schema_revisions as revision_row
  where prompt_row.version_number = 2 and prompt_row.capability = 'market_news_research'
    and revision_row.revision = '20261130133856'), true,
  'it was activated by this migration''s transaction');
select is((select prompt_row.retired_at = revision_row.applied_at and prompt_row.activated_at < revision_row.applied_at
  from app.ai_prompt_versions as prompt_row cross join app.schema_revisions as revision_row
  where prompt_row.version_number = 1 and prompt_row.capability = 'market_news_research'
    and revision_row.revision = '20261130133856'), true,
  'and version 1 was retired in it and kept its own activation time');
select is((select prompt_row.schema_hash = pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
        prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    from app.ai_prompt_versions as prompt_row
    where prompt_row.version_number = 2 and prompt_row.capability = 'market_news_research'), true,
  'the stored schema hash is the digest of the stored schema, computed in SQL');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row
  where prompt_row.version_number = 2 and prompt_row.capability = 'market_news_research'),
  'f36e164b387710178e261f9768f91162bcae95d2f784653e7c7a172f17282592', 'the version 2 template is the reviewed text');
select is((select prompt_row.schema_hash from app.ai_prompt_versions as prompt_row
  where prompt_row.version_number = 2 and prompt_row.capability = 'market_news_research'),
  'de001a2df33401533981d039593e66d4db177cb55fcf908bfd25e105c87b43e2', 'and its schema is the reviewed schema');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
  from app.ai_prompt_versions as prompt_row
  where prompt_row.version_number = 1 and prompt_row.capability = 'market_news_research'),
  '0f775ea3a8fbece55fb1c3642f0312c3d9b909ed179971dbfe159a6d34fdeb37',
  'version 1 keeps its text');
select is((select (prompt_row.output_schema_json #> '{properties,events,items,properties,function,anyOf,0,enum}')
    = pg_catalog.to_jsonb(array['sales', 'engineering', 'product', 'marketing', 'customer_success',
      'operations', 'finance', 'people', 'design', 'legal', 'research', 'consulting'])
  from app.ai_prompt_versions as prompt_row
  where prompt_row.version_number = 2 and prompt_row.capability = 'market_news_research'), true,
  'the schema asks for one of the twelve functions without other, or null');
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'market_news_research'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null), 1,
  'exactly one market news research prompt is active');
set local role provena_migrator;
select throws_ok($q$insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
    prompt_template, output_schema_json, schema_hash) values (
    'aa000000-0000-4000-8000-000000000003', 'market_news_research', 2, 'openai', 'gpt-6-sol', 'x',
    '{}'::jsonb, 'x')$q$,
  '23505', null, 'a second version 2 of the prompt is refused');
reset role;

select * from finish();
rollback;
