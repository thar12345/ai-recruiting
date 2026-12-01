-- PRO-757. Openness for a role: how open one tracked company is for a role on one team, and why. Three
-- doors read the stored score, its day and the live signals that count for a team: a worker door and a web
-- door by team, and a worker door by person. The suite covers the objects and the grants of every role, every
-- refusal of an array and of a team, the batch shape (the order asked and every state with its exact keys),
-- the signal filter for a team, for no team and for other, the exact keys a signal carries and that no
-- evidence of a news signal beyond its detail and publisher leaves, the rules in force of each policy version
-- a batch used, the five states of a person, that nothing about a person but their employer's openness
-- leaves, the actor check of the web door before anything else, and that no door changes a market company or
-- a market signal.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time, and the whole
-- suite is undone with it. Every company and person the stories name is written here and named by id, so
-- nothing another test left in the local database changes an answer.
begin;
select plan(75);

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037301'),
  ('00000000-0000-4000-8000-000000037302');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000373' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000373' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
create function pg_temp.today_text(p_ago integer) returns text language sql as $function$
  select (pg_temp.today() - p_ago)::text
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
-- One call as a role, as the row it answers in json.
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
-- An array of the fixture ids as SQL text.
create function pg_temp.ids(variadic p_n integer[]) returns text language sql as $function$
  select 'array[' || pg_catalog.string_agg(pg_catalog.format('%L', pg_temp.tid(item.n)), ','
    order by item.position) || ']::uuid[]'
  from pg_catalog.unnest(p_n) with ordinality as item(n, position)
$function$;
-- The worker door by team, the web door by team and the worker door by person, each as the row it answers.
create function pg_temp.fn(p_ids text, p_function text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', pg_catalog.format(
    $q$select * from private.load_market_openness_for_function(%s, %L)$q$, p_ids, p_function))
$function$;
create function pg_temp.mem(p_member uuid, p_auth uuid, p_ids text, p_function text)
returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', pg_catalog.format(
    $q$select * from private.load_market_openness_for_function_for_member(%L, %L, %s, %L)$q$,
    p_member, p_auth, p_ids, p_function))
$function$;
create function pg_temp.pe(p_ids text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', pg_catalog.format(
    $q$select * from private.load_market_openness_for_person(%s)$q$, p_ids))
$function$;
-- The entry of a batch answer for one id, and the signals of a current entry as kind:function.
create function pg_temp.entry(p_answer jsonb, p_key text, p_position integer) returns jsonb
language sql as $function$
  select p_answer -> p_key -> p_position
$function$;
create function pg_temp.keys(p_object jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(p_object) as key_row(key)
$function$;
create function pg_temp.kinds(p_company jsonb) returns text language sql as $function$
  select pg_catalog.string_agg((signal.value ->> 'kind') || ':' || coalesce(signal.value ->> 'functionKey', ''),
    ',' order by signal.ordinality)
  from pg_catalog.jsonb_array_elements(p_company -> 'signals') with ordinality as signal(value, ordinality)
$function$;
-- The grants of one function to every role, and the string they must be when only the named roles run it.
create function pg_temp.grants(p_signature text) returns text language sql as $function$
  select pg_catalog.string_agg(role_row.role_name || '=' || (
    pg_catalog.has_function_privilege(role_row.role_name, p_signature, 'EXECUTE'))::text,
    ',' order by role_row.role_name collate "C")
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as role_row(role_name)
$function$;
create function pg_temp.only(p_roles text[]) returns text language sql as $function$
  select pg_catalog.string_agg(role_row.role_name || '=' || (role_row.role_name = any (p_roles))::text,
    ',' order by role_row.role_name collate "C")
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as role_row(role_name)
$function$;
-- What a door must not change: every market company's score, day, lock version and update time, and every
-- market signal's liveness, lock version and update time, as one hash.
create function pg_temp.fingerprint() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(
      (select coalesce(pg_catalog.string_agg(pg_catalog.format('%s|%s|%s|%s|%s', company_row.id,
          company_row.openness_score, company_row.openness_scored_on, company_row.lock_version,
          company_row.updated_at), ';' order by company_row.id), '')
        from app.market_companies as company_row)
      || (select coalesce(pg_catalog.string_agg(pg_catalog.format('%s|%s|%s|%s', signal_row.id,
          signal_row.is_live, signal_row.lock_version, signal_row.updated_at), ';' order by signal_row.id), '')
        from app.market_signals as signal_row))$q$)
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer), pg_temp.today(),
  pg_temp.today_text(integer), pg_temp.q(text), pg_temp.x(text), pg_temp.callj(text, text),
  pg_temp.ids(integer[]), pg_temp.fn(text, text), pg_temp.mem(uuid, uuid, text, text), pg_temp.pe(text),
  pg_temp.entry(jsonb, text, integer), pg_temp.keys(jsonb), pg_temp.kinds(jsonb),
  pg_temp.grants(text), pg_temp.only(text[]), pg_temp.fingerprint() to public;

create temporary table ro_objects (signature text primary key, volatility text) on commit drop;
insert into ro_objects (signature, volatility) values
  ('private.market_openness_id_list_is_valid(uuid[])', 'i'),
  ('private.market_openness_company_json(uuid, text, date)', 's'),
  ('private.market_openness_rules_json(uuid[])', 's'),
  ('private.load_market_openness_for_function(uuid[], text)', 's'),
  ('private.load_market_openness_for_function_for_member(uuid, uuid, uuid[], text)', 's'),
  ('private.load_market_openness_for_person(uuid[])', 's');
grant select on ro_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, grants and the ledger
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from ro_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  6, 'the three helpers and the three doors exist');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join ro_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'load_market_openness_for_function:s:true:true,load_market_openness_for_function_for_member:s:true:true,'
  || 'load_market_openness_for_person:s:true:true,market_openness_company_json:s:true:true,'
  || 'market_openness_id_list_is_valid:i:true:true,market_openness_rules_json:s:true:true',
  'the doors and two helpers are stable, the id check immutable, each a security definer with an empty search path');
select is(pg_temp.grants('private.load_market_openness_for_function(uuid[], text)'),
  pg_temp.only(array['provena_worker']), 'only the worker runtime runs the door by team');
select is(pg_temp.grants('private.load_market_openness_for_function_for_member(uuid, uuid, uuid[], text)'),
  pg_temp.only(array['provena_web']), 'only the web runtime runs the Member door by team');
select is(pg_temp.grants('private.load_market_openness_for_person(uuid[])'),
  pg_temp.only(array['provena_worker']), 'only the worker runtime runs the door by person');
select is(pg_temp.grants('private.market_openness_company_json(uuid, text, date)'),
  pg_temp.only(array[]::text[]), 'no role runs the company helper');
select is(pg_temp.grants('private.market_openness_rules_json(uuid[])'),
  pg_temp.only(array[]::text[]), 'no role runs the rules helper');
select is(pg_temp.grants('private.market_openness_id_list_is_valid(uuid[])'),
  pg_temp.only(array[]::text[]), 'no role runs the id check');
select is((select pg_catalog.count(*)::integer from ro_objects as object_row
  where pg_catalog.obj_description(object_row.signature::pg_catalog.regprocedure, 'pg_proc')
    like 'PRO-757.%'), 6, 'every object carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from ro_objects as object_row
  cross join (values ('insert into'), ('update app.'), ('delete from'), (' for update'),
    (' for share')) as word(text_value)
  where pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(
      object_row.signature::pg_catalog.regprocedure)), word.text_value) > 0),
  0, 'no object contains a write or a lock');
select is((select pg_catalog.count(*)::integer from ro_objects as object_row
  cross join (values ('fade'), ('weight'), ('market_signal_rules_json')) as word(text_value)
  where pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(
      object_row.signature::pg_catalog.regprocedure)), word.text_value) > 0),
  0, 'no object evaluates a fade or a weight or reads the rules document');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130133904'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the head before it');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261130133903' and revision.revision <= '20261130133904'), 1,
  'and it is the only revision after the outcome events up to its own');
select is((select pg_catalog.max(pg_catalog.char_length(proc_row.proname::text)) < 63
  from pg_catalog.pg_proc as proc_row
  join ro_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  true, 'no identifier this change adds reaches the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 373xxxx
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'ro-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'ro-revoked@example.test', 'Revoked Member', 'revoked',
    pg_catalog.transaction_timestamp());
insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
values (pg_temp.tid(91), 990373, 'migration', 75000000, 500000000, 5, 2);
reset role;

-- A market company written directly. The score is given with the days since it was scored and the policy
-- version that scored it; a null score leaves the company unscored.
create function pg_temp.mk(p_n integer, p_name text, p_status text, p_score integer, p_scored_days integer,
  p_policy uuid) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      domain, entry_reason, tracking_status, quiet_since, openness_score, openness_scored_on,
      openness_policy_version_id, openness_rule_version)
    values (%L, %L, %L, %L, 'role_target', %L,
      case when %L = 'dormant' then pg_temp.today() - 50 end,
      %L::integer,
      case when %L::integer is not null then pg_temp.today() - %L::integer end,
      case when %L::integer is not null then %L::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end)$q$,
    pg_temp.tid(p_n), 'exa-373-' || p_n::text, p_name, 'ro' || p_n::text || '.example.test',
    p_status, p_status, p_score, p_score, p_scored_days, p_score, p_policy, p_score));
end
$function$;
-- A signal written directly. A data rule signal has no page; a news signal has a page and a publisher.
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text, p_days integer,
  p_live boolean, p_function text, p_evidence jsonb) returns void language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort',
    'recent_raise', 'function_shrinking', 'hiring_slowdown');
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id,
      kind, function_key, origin, strength, occurred_on, last_confirmed_on, is_live, source_url,
      evidence_json, rule_version, policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, %L, %L, %L::date, %L::date, %L, %L, %L::jsonb, %L, %L, %L)$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_company), p_kind, p_function,
    case when is_data then 'data_rule' else 'news_research' end, p_strength,
    pg_temp.today() - p_days, case when is_data then pg_temp.today() - p_days end, p_live,
    case when is_data then null else 'https://news.example.test/story-' || p_n::text end,
    p_evidence, case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    p_kind || ':' || coalesce(p_function, '') || ':' || p_n::text));
end
$function$;
grant execute on function pg_temp.mk(integer, text, text, integer, integer, uuid),
  pg_temp.sg(integer, integer, text, text, integer, boolean, text, jsonb) to public;

-- A is scored today under the first policy version, B two days ago under the second (still current), C three
-- days ago (stale), D never, E is dormant and was scored today. The id 999 is no company.
select pg_temp.mk(1, 'Ro Alpha Co', 'tracked', 50, 0, 'a5000000-0000-4000-8000-000000000001');
select pg_temp.mk(2, 'Ro Bravo Co', 'tracked', 20, 2, pg_temp.tid(91));
select pg_temp.mk(3, 'Ro Charlie Co', 'tracked', 20, 3, 'a5000000-0000-4000-8000-000000000001');
select pg_temp.mk(4, 'Ro Delta Co', 'tracked', null, 0, null);
select pg_temp.mk(5, 'Ro Echo Co', 'dormant', 0, 0, 'a5000000-0000-4000-8000-000000000001');

-- Alpha: a company-wide data signal and a news signal (50 together), a sales and an engineering shrinking,
-- a sales head arriving and one company-wide signal that is not live.
select pg_temp.sg(101, 1, 'headcount_shrinking', 'medium', 6, true, null,
  '{"anchorHeadcount": 500, "anchorMonths": 6, "anchorProvider": "exa", "declineBp": 1200,
    "nowHeadcount": 440, "nowProvider": "exa", "pairCount": 3, "scaleBp": null}');
select pg_temp.sg(102, 1, 'layoffs', 'high', 10, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_major",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(103, 1, 'function_shrinking', 'high', 3, true, 'sales',
  '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100, "companyNow": 396,
    "declineBp": 1786, "periodMonth": "2026-11-01", "teamBase": 84, "teamNow": 69}');
select pg_temp.sg(104, 1, 'function_shrinking', 'medium', 3, true, 'engineering',
  '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100, "companyNow": 396,
    "declineBp": 2000, "periodMonth": "2026-11-01", "teamBase": 50, "teamNow": 40}');
select pg_temp.sg(105, 1, 'leadership_arrival', 'medium', 4, true, 'sales',
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company",
    "detail": "arrival_function_head", "leaderRole": "PRIVATE_LEADER_ROLE",
    "publisher": "news.example.test"}');
select pg_temp.sg(106, 1, 'hiring_freeze', 'medium', 5, false, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "freeze_company_wide",
    "leaderRole": null, "publisher": "news.example.test"}');
-- Bravo: a live company-wide news signal and a live marketing signal. Charlie and Echo hold a live signal
-- each, which a stale or dormant answer must not return.
select pg_temp.sg(201, 2, 'hiring_freeze', 'medium', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "freeze_partial",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(202, 2, 'function_shrinking', 'medium', 3, true, 'marketing',
  '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100, "companyNow": 396,
    "declineBp": 2000, "periodMonth": "2026-11-01", "teamBase": 50, "teamNow": 40}');
select pg_temp.sg(301, 3, 'layoffs', 'low', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(501, 5, 'layoffs', 'low', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');

create temporary table ro_before (value text) on commit drop;
grant select, insert on ro_before to public;
insert into ro_before select pg_temp.fingerprint();

-- ---------------------------------------------------------------------------
-- The door by team: refusals
-- ---------------------------------------------------------------------------

create function pg_temp.refused(p_role text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('outcome', p_role, 'as_of', null, 'companies_json', null,
    'rules_json', null)
$function$;
grant execute on function pg_temp.refused(text) to public;

select is(pg_temp.fn('null::uuid[]', 'sales'), pg_temp.refused('invalid_request'),
  'a null array is invalid');
select is(pg_temp.fn('''{}''::uuid[]', 'sales'), pg_temp.refused('invalid_request'),
  'an empty array is invalid');
select is(pg_temp.fn('(select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 501))', 'sales'), pg_temp.refused('invalid_request'),
  'five hundred and one ids are invalid');
select is(pg_temp.fn(pg_catalog.format('array[%L, null]::uuid[]', pg_temp.tid(1)), 'sales'),
  pg_temp.refused('invalid_request'), 'an array with a null element is invalid');
select is(pg_temp.fn(pg_temp.ids(1, 2, 1), 'sales'), pg_temp.refused('invalid_request'),
  'a repeated id is invalid');
select is(pg_temp.fn(pg_catalog.format('array[array[%L, %L], array[%L, %L]]::uuid[]',
    pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), pg_temp.tid(4)), 'sales'),
  pg_temp.refused('invalid_request'), 'a two dimensional array is invalid');
select is(pg_temp.fn(pg_temp.ids(1), 'astronaut'), pg_temp.refused('invalid_request'),
  'a team outside the closed list is invalid');
select is(pg_temp.fn(pg_temp.ids(1), 'Sales'), pg_temp.refused('invalid_request'),
  'a team in another case is invalid');
select is(pg_temp.fn('(select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 500))', null) ->> 'outcome', 'loaded',
  'five hundred distinct ids are answered');

-- ---------------------------------------------------------------------------
-- The door by team: the batch
-- ---------------------------------------------------------------------------

-- Untracked, Delta, Charlie, Alpha, Echo and Bravo, for sales.
create temporary table ro_batch (answer jsonb) on commit drop;
grant select on ro_batch to public;
insert into ro_batch select pg_temp.fn(pg_temp.ids(999, 4, 3, 1, 5, 2), 'sales');

select is((select pg_temp.keys(answer) from ro_batch), 'as_of,companies_json,outcome,rules_json',
  'an answer has exactly four keys');
select is((select answer ->> 'as_of' from ro_batch), pg_temp.today()::text,
  'it names the UTC day of the call');
select is((select answer ->> 'outcome' from ro_batch), 'loaded', 'the batch is loaded');
select is((select pg_catalog.string_agg(company.value ->> 'state', ',' order by company.ordinality)
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json')
    with ordinality as company(value, ordinality)),
  'untracked,unscored,stale,current,unscored,current',
  'one answer per company in the order asked: untracked is not zero, never scored and dormant are unscored, three days is stale');
select is((select pg_catalog.string_agg(company.value ->> 'marketCompanyId', ',' order by company.ordinality)
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json')
    with ordinality as company(value, ordinality)),
  pg_temp.tid(999)::text || ',' || pg_temp.tid(4)::text || ',' || pg_temp.tid(3)::text || ','
  || pg_temp.tid(1)::text || ',' || pg_temp.tid(5)::text || ',' || pg_temp.tid(2)::text,
  'each answer names the company asked, in the order asked');
select is((select pg_catalog.string_agg(pg_temp.keys(company.value), ' | ' order by company.ordinality)
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json')
    with ordinality as company(value, ordinality)),
  'marketCompanyId,state | marketCompanyId,state | marketCompanyId,scoredOn,state | '
  || 'companyScore,marketCompanyId,policyVersionId,scoredOn,signals,state | marketCompanyId,state | '
  || 'companyScore,marketCompanyId,policyVersionId,scoredOn,signals,state',
  'each state has exactly its keys, and a stale company has its day and no signal');
select is((select answer -> 'companies_json' -> 2 from ro_batch),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(3), 'state', 'stale',
    'scoredOn', pg_temp.today_text(3)),
  'a stale company keeps its day and nothing else, though it holds a live signal');
select is((select answer -> 'companies_json' -> 3 -> 'companyScore' from ro_batch), '50'::jsonb,
  'a current company carries its stored score');
select is((select answer -> 'companies_json' -> 3 ->> 'policyVersionId' from ro_batch),
  'a5000000-0000-4000-8000-000000000001', 'and the policy version that scored it');
select is((select answer -> 'companies_json' -> 5 ->> 'policyVersionId' || ' ' ||
    (answer -> 'companies_json' -> 5 ->> 'scoredOn') from ro_batch),
  pg_temp.tid(91)::text || ' ' || pg_temp.today_text(2),
  'a company scored two days ago is still current, under its own policy version and day');

-- ---------------------------------------------------------------------------
-- The signal filter and the keys of a signal
-- ---------------------------------------------------------------------------

select is(pg_temp.kinds(pg_temp.entry(pg_temp.fn(pg_temp.ids(1), 'sales'), 'companies_json', 0)),
  'headcount_shrinking:,layoffs:,function_shrinking:sales,leadership_arrival:sales',
  'for sales: the live company-wide signals, the sales shrinking and the sales arrival, by id, with no engineering signal and no signal that is not live');
select is(pg_temp.kinds(pg_temp.entry(pg_temp.fn(pg_temp.ids(1), null), 'companies_json', 0)),
  'headcount_shrinking:,layoffs:', 'for no team: the company-wide signals only');
select is(pg_temp.kinds(pg_temp.entry(pg_temp.fn(pg_temp.ids(1), 'other'), 'companies_json', 0)),
  'headcount_shrinking:,layoffs:', 'for other: the company-wide signals only');
select is(pg_temp.kinds(pg_temp.entry(pg_temp.fn(pg_temp.ids(1), 'engineering'), 'companies_json', 0)),
  'headcount_shrinking:,layoffs:,function_shrinking:engineering',
  'for engineering: its own shrinking and no sales signal');
select is(pg_temp.kinds(pg_temp.entry(pg_temp.fn(pg_temp.ids(1), 'legal'), 'companies_json', 0)),
  'headcount_shrinking:,layoffs:', 'for a team with no signal: the company-wide signals');
select is((select pg_temp.keys(signal.value)
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json' -> 3 -> 'signals') as signal(value)
  limit 1),
  'detail,evidence,functionKey,kind,occurredOn,origin,publisher,signalId,sourceUrl,strength',
  'a signal has exactly ten keys');
select is((select pg_catalog.jsonb_build_object('evidence', signal.value -> 'evidence',
      'detail', signal.value -> 'detail', 'sourceUrl', signal.value -> 'sourceUrl',
      'publisher', signal.value -> 'publisher', 'occurredOn', signal.value -> 'occurredOn')
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json' -> 3 -> 'signals') as signal(value)
  where signal.value ->> 'signalId' = pg_temp.tid(101)::text),
  pg_catalog.jsonb_build_object(
    'evidence', '{"anchorHeadcount": 500, "anchorMonths": 6, "anchorProvider": "exa", "declineBp": 1200,
      "nowHeadcount": 440, "nowProvider": "exa", "pairCount": 3, "scaleBp": null}'::jsonb,
    'detail', null, 'sourceUrl', null, 'publisher', null,
    'occurredOn', pg_temp.today_text(6)),
  'a data signal carries its stored figures and no detail, page or publisher');
select is((select pg_catalog.jsonb_build_object('evidence', signal.value -> 'evidence',
      'detail', signal.value -> 'detail', 'sourceUrl', signal.value -> 'sourceUrl',
      'publisher', signal.value -> 'publisher', 'kind', signal.value -> 'kind',
      'strength', signal.value -> 'strength', 'origin', signal.value -> 'origin')
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json' -> 3 -> 'signals') as signal(value)
  where signal.value ->> 'signalId' = pg_temp.tid(102)::text),
  pg_catalog.jsonb_build_object('evidence', null, 'detail', 'scale_major',
    'sourceUrl', 'https://news.example.test/story-102', 'publisher', 'news.example.test',
    'kind', 'layoffs', 'strength', 'high', 'origin', 'news_research'),
  'a news signal carries its closed detail, its page and its publisher and no evidence');
select is((select signal.value ->> 'functionKey' || ' ' || (signal.value ->> 'detail')
  from ro_batch, pg_catalog.jsonb_array_elements(answer -> 'companies_json' -> 3 -> 'signals') as signal(value)
  where signal.value ->> 'signalId' = pg_temp.tid(105)::text),
  'sales arrival_function_head', 'a head arrival names its function and its detail');
select is((select pg_catalog.count(*)::integer
  from (values ('PRIVATE_TASK_ID'), ('taskId'), ('schemaVersion'), ('leaderRole'),
    ('PRIVATE_LEADER_ROLE'), ('"scope"')) as word(text_value), ro_batch
  where pg_catalog.strpos((answer -> 'companies_json')::text, word.text_value) > 0),
  0, 'the task, scope, schema version and leader role of a news signal appear nowhere in the companies answered');

-- ---------------------------------------------------------------------------
-- The rules in force
-- ---------------------------------------------------------------------------

select is((select pg_temp.keys(answer -> 'rules_json') from ro_batch),
  pg_temp.tid(91)::text || ',a5000000-0000-4000-8000-000000000001',
  'the rules cover exactly the two policy versions the current companies used');
select is((select answer -> 'rules_json' -> 'a5000000-0000-4000-8000-000000000001' from ro_batch),
  pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = 'a5000000-0000-4000-8000-000000000001'$q$)::jsonb,
  'the rules of the first version are its rules in force');
select is((select answer -> 'rules_json' -> pg_temp.tid(91)::text from ro_batch),
  pg_temp.q(pg_catalog.format($q$select private.market_signal_rules_in_force(policy_row)::text
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.id = %L$q$, pg_temp.tid(91)))::jsonb,
  'the rules of the second version are its rules in force');
select is(pg_temp.fn(pg_temp.ids(3, 4), 'sales') -> 'rules_json', '{}'::jsonb,
  'a stale and an unscored company need no rules');
select is(pg_temp.fn(pg_temp.ids(999, 5), 'sales') -> 'rules_json', '{}'::jsonb,
  'an untracked and a dormant company need no rules');

-- ---------------------------------------------------------------------------
-- The door by team for a Member
-- ---------------------------------------------------------------------------

select is(pg_temp.mem(pg_temp.tid(11), pg_temp.au(1), pg_temp.ids(999, 4, 3, 1, 5, 2), 'sales'),
  (select answer from ro_batch), 'an active Member reads the same answer as the worker');
select is(pg_temp.mem(pg_temp.tid(11), pg_temp.au(2), pg_temp.ids(1), 'sales'),
  pg_temp.refused('actor_forbidden'), 'a wrong auth user is forbidden');
select is(pg_temp.mem(pg_temp.tid(12), pg_temp.au(2), pg_temp.ids(1), 'sales'),
  pg_temp.refused('actor_forbidden'), 'a revoked Member is forbidden');
select is(pg_temp.mem(pg_temp.tid(998), pg_temp.au(1), pg_temp.ids(1), 'sales'),
  pg_temp.refused('actor_forbidden'), 'an unknown Member is forbidden');
select is(pg_temp.mem(pg_temp.tid(11), pg_temp.au(2), 'null::uuid[]', 'astronaut'),
  pg_temp.refused('actor_forbidden'), 'the actor is checked before the arguments');
select is(pg_temp.mem(pg_temp.tid(11), pg_temp.au(1), pg_temp.ids(1, 1), 'sales'),
  pg_temp.refused('invalid_request'), 'an active Member with a repeated id is invalid');
select is(pg_temp.mem(pg_temp.tid(11), pg_temp.au(1), pg_temp.ids(1), 'astronaut'),
  pg_temp.refused('invalid_request'), 'an active Member with an unknown team is invalid');

-- ---------------------------------------------------------------------------
-- The door by person
-- ---------------------------------------------------------------------------

create function pg_temp.profile() returns jsonb language sql as $function$
  select $json$
  {"schemaVersion": 5, "fullName": "PRIVATE_FULL_NAME_V5", "firstName": "PRIVATE_FIRST",
   "exaPersonId": "PRIVATE_EXA_PERSON", "linkedinUrl": "https://www.linkedin.com/in/private-exa",
   "location": "PRIVATE_LOCATION", "observedAt": "2026-11-01T00:00:00Z",
   "profileText": "PRIVATE_PROFILE_TEXT about a career", "headline": "PRIVATE_HEADLINE",
   "schools": [{"name": "PRIVATE_SCHOOL_V5", "degree": "PRIVATE_DEGREE", "startYear": 2008, "endYear": 2012}],
   "currentEmployment": [{"providerCompanyId": "exa-a", "employerName": "Acme Career",
     "title": "Product Manager", "location": "PRIVATE_JOB_LOCATION",
     "startDate": {"precision": "month", "value": "2021-03"}, "endDate": null}],
   "pastEmployment": [{"providerCompanyId": "exa-unknown", "employerName": "Elsewhere Ltd",
     "title": "Associate", "location": "PRIVATE_JOB_LOCATION",
     "startDate": {"precision": "year", "value": "2018"}, "endDate": {"precision": "year", "value": "2021"}}]}
  $json$::jsonb
$function$;
create function pg_temp.mkp(p_n integer) returns void language plpgsql as $function$
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_n), 'PRIVATE_PERSON_NAME');
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.tid(100 + p_n), pg_temp.tid(p_n), 5, 'exa', 'PRIVATE_PERSON_NAME',
    pg_temp.profile(), 'checksum-' || p_n::text, pg_catalog.now());
  update app.people set current_profile_snapshot_id = pg_temp.tid(100 + p_n)
  where id = pg_temp.tid(p_n);
end
$function$;
-- A facts row for a person, with any column replaced, and a stint row on top of it.
create function pg_temp.facts_row(p_person integer, p_over jsonb default '{}'::jsonb) returns text
language sql as $function$
  select pg_catalog.format($q$insert into app.person_career_facts
    select (jsonb_populate_record(null::app.person_career_facts, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'person_id', pg_temp.tid(p_person), 'profile_snapshot_id', pg_temp.tid(100 + p_person),
      'provider', 'exa', 'profile_schema_version', 5, 'rule_version', 1,
      'figures_as_of', (pg_temp.today() - (pg_catalog.date_part('day', pg_temp.today())::integer - 1))::text, 'build_status', 'built', 'history_truncated', false,
      'stint_count', 1, 'employer_count', 1, 'current_stint_ordinal', 1,
      'months_at_current_employer', 5, 'months_in_current_title', 5,
      'months_since_last_title_change', null, 'title_changes_at_current_employer', 0,
      'promotions_at_current_employer_heuristic', 0, 'promoted_into_current_title_heuristic', false,
      'built_at', pg_catalog.transaction_timestamp())
      || p_over)
$function$;
create function pg_temp.stint_row(p_person integer, p_over jsonb default '{}'::jsonb) returns text
language sql as $function$
  select pg_catalog.format($q$insert into app.person_employment_stints
    select (jsonb_populate_record(null::app.person_employment_stints, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'person_id', pg_temp.tid(p_person), 'ordinal', 1,
      'source', 'current', 'source_index', 0, 'provider', 'exa', 'employer_name', 'PRIVATE_EMPLOYER',
      'provider_company_id', 'exa-a', 'link_status', 'unlinked', 'title', 'PRIVATE_TITLE',
      'function_key', 'engineering', 'seniority_min', 'unknown', 'seniority_max', 'unknown',
      'start_month', '2021-03-01', 'start_precision', 'month', 'is_current', true,
      'employer_span_ordinal', 1, 'title_ordinal', 1, 'span_start_month', '2021-03-01',
      'span_start_precision', 'month', 'span_is_current', true,
      'created_at', pg_catalog.transaction_timestamp()) || p_over)
$function$;
-- A stint linked to a fixture company.
create function pg_temp.linked(p_company integer, p_function text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('link_status', 'linked', 'link_kind', 'exa_id',
    'market_company_id', pg_temp.tid(p_company), 'function_key', p_function)
$function$;
grant execute on function pg_temp.profile(), pg_temp.mkp(integer), pg_temp.facts_row(integer, jsonb),
  pg_temp.stint_row(integer, jsonb), pg_temp.linked(integer, text) to public;

-- 61 has no facts. 62 has facts and no current job. 63 has a current job at no tracked company. 64 has a
-- current job at Alpha as sales and a past job at Bravo as engineering. 65 is at Alpha as other. 66 is at
-- Echo, the dormant company. 67 has unreadable facts. 68 is at Charlie, the stale one.
set local role provena_migrator;
select pg_temp.mkp(61);
select pg_temp.mkp(62);
select pg_temp.mkp(63);
select pg_temp.mkp(64);
select pg_temp.mkp(65);
select pg_temp.mkp(66);
select pg_temp.mkp(67);
select pg_temp.mkp(68);
reset role;
select pg_temp.x(pg_temp.facts_row(62, '{"stint_count": 0, "employer_count": 0, "current_stint_ordinal": null,
  "months_at_current_employer": null, "months_in_current_title": null,
  "title_changes_at_current_employer": null, "promotions_at_current_employer_heuristic": null,
  "promoted_into_current_title_heuristic": null}'));
select pg_temp.x(pg_temp.facts_row(63));
select pg_temp.x(pg_temp.stint_row(63));
select pg_temp.x(pg_temp.facts_row(64, '{"stint_count": 2, "employer_count": 2}'));
select pg_temp.x(pg_temp.stint_row(64, pg_temp.linked(1, 'sales')));
select pg_temp.x(pg_temp.stint_row(64, pg_catalog.jsonb_build_object('source', 'past', 'ordinal', 2,
  'is_current', false, 'employer_span_ordinal', 2, 'title_ordinal', 1, 'span_is_current', false,
  'start_month', null, 'start_precision', null, 'span_start_month', null, 'span_start_precision', null)
  || pg_temp.linked(2, 'engineering')));
select pg_temp.x(pg_temp.facts_row(65));
select pg_temp.x(pg_temp.stint_row(65, pg_temp.linked(1, 'other')));
select pg_temp.x(pg_temp.facts_row(66));
select pg_temp.x(pg_temp.stint_row(66, pg_temp.linked(5, 'sales')));
select pg_temp.x(pg_temp.facts_row(67, '{"build_status": "unreadable", "stint_count": 0, "employer_count": 0,
  "current_stint_ordinal": null, "months_at_current_employer": null, "months_in_current_title": null,
  "title_changes_at_current_employer": null, "promotions_at_current_employer_heuristic": null,
  "promoted_into_current_title_heuristic": null}'));
select pg_temp.x(pg_temp.facts_row(68));
select pg_temp.x(pg_temp.stint_row(68, pg_temp.linked(3, 'sales')));

create temporary table ro_people (answer jsonb) on commit drop;
grant select on ro_people to public;
insert into ro_people select pg_temp.pe(pg_temp.ids(61, 62, 63, 64, 65, 66, 67, 68, 99));

select is((select pg_temp.keys(answer) from ro_people), 'as_of,outcome,people_json,rules_json',
  'a person answer has exactly four keys');
select is((select answer ->> 'outcome' || ' ' || (answer ->> 'as_of') from ro_people),
  'loaded ' || pg_temp.today()::text, 'it is loaded and names the day');
select is((select pg_catalog.string_agg(person.value ->> 'employment', ',' order by person.ordinality)
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality)),
  'no_facts,no_current_employer,untracked,tracked,tracked,tracked,no_facts,tracked,no_facts',
  'no facts, no current job, an unlinked employer, three tracked, unreadable facts, a stale one and a person that does not exist, in the order asked');
select is((select pg_catalog.string_agg(pg_temp.keys(person.value), ' | ' order by person.ordinality)
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality)
  where person.ordinality in (1, 4)),
  'employment,personId | company,employment,functionKey,marketCompanyId,personId',
  'a person without an employer has two keys and a tracked one has five: no name, title, employer name or domain');
select is((select person.value ->> 'marketCompanyId' || ' ' || (person.value ->> 'functionKey')
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality) where person.ordinality = 4),
  pg_temp.tid(1)::text || ' sales',
  'a person is read at the company of the current job the facts name, with its function, not at a past job');
select is((select pg_temp.kinds(person.value -> 'company')
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality) where person.ordinality = 4),
  'headcount_shrinking:,layoffs:,function_shrinking:sales,leadership_arrival:sales',
  'the company is filtered to the function of the current job');
select is((select person.value ->> 'functionKey' || ' ' || pg_temp.kinds(person.value -> 'company')
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality) where person.ordinality = 5),
  'other headcount_shrinking:,layoffs:', 'a job whose function is other counts company-wide signals only');
select is((select person.value -> 'company'
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality) where person.ordinality = 6),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(5), 'state', 'unscored'),
  'a person at a dormant company is unscored');
select is((select person.value -> 'company'
  from ro_people, pg_catalog.jsonb_array_elements(answer -> 'people_json')
    with ordinality as person(value, ordinality) where person.ordinality = 8),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(3), 'state', 'stale',
    'scoredOn', pg_temp.today_text(3)),
  'a person at a stale company has the state and the day only');
select is((select pg_temp.keys(answer -> 'rules_json') from ro_people),
  'a5000000-0000-4000-8000-000000000001',
  'the rules cover only the policy version of the current companies reached');
select is((select pg_catalog.count(*)::integer
  from (values ('PRIVATE'), ('Acme'), ('Elsewhere'), ('Engineer'), ('Manager')) as word(text_value), ro_people
  where pg_catalog.strpos(answer::text, word.text_value) > 0),
  0, 'no name, title, employer, profile text or location of a person appears in the answer');

select is(pg_temp.pe('null::uuid[]'), pg_catalog.jsonb_build_object('outcome', 'invalid_request',
    'as_of', null, 'people_json', null, 'rules_json', null), 'a null array of people is invalid');
select is(pg_temp.pe('''{}''::uuid[]') ->> 'outcome', 'invalid_request', 'an empty array of people is invalid');
select is(pg_temp.pe('(select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 501))') ->> 'outcome', 'invalid_request',
  'five hundred and one people are invalid');
select is(pg_temp.pe(pg_catalog.format('array[%L, null]::uuid[]', pg_temp.tid(61))) ->> 'outcome',
  'invalid_request', 'a null person is invalid');
select is(pg_temp.pe(pg_temp.ids(61, 62, 61)) ->> 'outcome', 'invalid_request',
  'a repeated person is invalid');
select is(pg_temp.pe(pg_catalog.format('array[array[%L, %L], array[%L, %L]]::uuid[]',
    pg_temp.tid(61), pg_temp.tid(62), pg_temp.tid(63), pg_temp.tid(64))) ->> 'outcome',
  'invalid_request', 'a two dimensional array of people is invalid');
select is(pg_catalog.jsonb_array_length(pg_temp.pe('(select pg_catalog.array_agg(pg_catalog.gen_random_uuid())
  from pg_catalog.generate_series(1, 500))') -> 'people_json'), 500,
  'five hundred distinct people are answered');

-- ---------------------------------------------------------------------------
-- Nothing is written
-- ---------------------------------------------------------------------------

select is(pg_temp.fingerprint(), (select value from ro_before),
  'no market company and no market signal changed through any door above');
select is((select pg_catalog.count(*)::integer from app.market_companies as company_row
  where company_row.id = pg_temp.tid(1) and company_row.openness_score = 50
    and company_row.openness_scored_on = pg_temp.today()), 1,
  'the stored score of the company is the one it had');

select * from finish();
rollback;
