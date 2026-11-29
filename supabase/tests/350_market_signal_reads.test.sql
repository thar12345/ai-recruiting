-- PRO-658. The Beta screens read market signals and a Member marks a company listed. Three web doors
-- read the projection (is_live, the score and its day) and the change log and never derive liveness; a
-- fourth door sets, changes or clears the listing day with a compare and set on the company's lock
-- version, one audit row and an idempotency record; the listing day gains an origin, the news record
-- door's guard follows it, and the input fingerprint covers it. Every acceptance criterion the database
-- can see is one of the stories below. The news record door's own stories are in 345, which holds its
-- fixtures.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time. The rows
-- the stories need older than that are written with an explicit time, and the stories that need hundreds
-- of rows run in a function that undoes them.
begin;
select plan(166);

create temporary table sr_objects (signature text primary key, kind text, volatility text)
  on commit drop;
insert into sr_objects (signature, kind, volatility) values
  ('private.market_signal_score_state(date, date)', 'helper', 'i'),
  ('private.market_signal_score_json(integer, date, date)', 'helper', 'i'),
  ('private.market_signal_json(app.market_signals)', 'helper', 's'),
  ('private.market_company_live_signals_json(uuid, integer)', 'helper', 's'),
  ('private.load_market_signals_overview(uuid, uuid)', 'door', 's'),
  ('private.load_market_company_signals(uuid, uuid, uuid)', 'door', 's'),
  ('private.load_autonomous_sourcing_target_market_signals(uuid, uuid, uuid, uuid[])', 'door', 's'),
  ('private.set_market_company_listed_on(uuid, uuid, uuid, date, bigint, uuid, uuid)', 'door', 'v');
grant select on sr_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from sr_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  8, 'the four helpers and the four doors exist');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join sr_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'load_autonomous_sourcing_target_market_signals:s:true:true,load_market_company_signals:s:true:true,'
  || 'load_market_signals_overview:s:true:true,market_company_live_signals_json:s:true:true,'
  || 'market_signal_json:s:true:true,market_signal_score_json:i:false:true,'
  || 'market_signal_score_state:i:false:true,set_market_company_listed_on:v:true:true',
  'the three reads and their helpers are stable, the score helpers immutable and the listing door volatile, each with an empty search path');
select is((select pg_catalog.string_agg(object_row.signature || '=' || (
      pg_catalog.has_function_privilege('provena_web', object_row.signature, 'EXECUTE'))::text,
    ',' order by object_row.signature)
  from sr_objects as object_row),
  'private.load_autonomous_sourcing_target_market_signals(uuid, uuid, uuid, uuid[])=true,'
  || 'private.load_market_company_signals(uuid, uuid, uuid)=true,'
  || 'private.load_market_signals_overview(uuid, uuid)=true,'
  || 'private.market_company_live_signals_json(uuid, integer)=false,'
  || 'private.market_signal_json(app.market_signals)=false,'
  || 'private.market_signal_score_json(integer, date, date)=false,'
  || 'private.market_signal_score_state(date, date)=false,'
  || 'private.set_market_company_listed_on(uuid, uuid, uuid, date, bigint, uuid, uuid)=true',
  'the web runtime runs the four doors and none of the helpers');
select is((select pg_catalog.count(*)::integer
  from sr_objects as object_row
  cross join (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')),
  0, 'no other role runs any of them');
select is((select pg_catalog.count(*)::integer from sr_objects as object_row
  where object_row.kind = 'door'
    and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(
      object_row.signature::pg_catalog.regprocedure)), 'fade') > 0
    or pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(
      object_row.signature::pg_catalog.regprocedure)), 'market_signal_rules_json') > 0),
  0, 'no door or helper names a fade or the rules document');
select is((select pg_catalog.count(*)::integer from sr_objects as object_row
  cross join (values ('insert into'), ('update app.'), ('delete from')) as word(text_value)
  where object_row.volatility = 's'
    and pg_catalog.strpos(pg_catalog.lower(pg_catalog.pg_get_functiondef(
      object_row.signature::pg_catalog.regprocedure)), word.text_value) > 0),
  0, 'no stable object contains a write');
select is((select pg_catalog.count(*)::integer from sr_objects as object_row
  where pg_catalog.obj_description(object_row.signature::pg_catalog.regprocedure, 'pg_proc')
    like 'PRO-658.%'), 8, 'every object carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261123224907'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261123191615' and revision.revision <= '20261123224907'), 1,
  'and it is the only revision after the market group up to its own');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || type_row.typname
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_type as type_row on type_row.oid = attribute_row.atttypid
  where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
    and attribute_row.attname in ('listed_on_origin', 'listed_on_set_by_member_id',
      'listed_on_set_at')),
  'listed_on_origin:text:false,listed_on_set_at:timestamptz:false,listed_on_set_by_member_id:uuid:false',
  'the origin, the Member and the time are nullable columns');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.convalidated::text
    || ':' || constraint_row.contype::text || pg_catalog.btrim(constraint_row.confdeltype::text), ',' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.market_companies'::pg_catalog.regclass
    and constraint_row.conname like 'market_companies_listed_on%'),
  'market_companies_listed_on_ai_run_fkey:true:fr,market_companies_listed_on_check:true:c,'
  || 'market_companies_listed_on_origin_check:true:c,market_companies_listed_on_set_by_fkey:true:fr',
  'the pairing check replaced the source check, the lower bound stays, and both keys restrict deletion');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = 'app.market_companies'::pg_catalog.regclass
    and description_row.objsubid in (select attribute_row.attnum
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in ('listed_on_origin', 'listed_on_set_by_member_id',
          'listed_on_set_at'))
    and description_row.description like 'PRO-658.%'), 3,
  'the three columns carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from app.market_companies as company_row
  where company_row.listed_on is not null and company_row.listed_on_origin is distinct from 'news'
    and company_row.listed_on_origin is distinct from 'member'), 0,
  'no company has a listing day without an origin');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer
  from (select proc_row.proname::text as name from pg_catalog.pg_proc as proc_row
      join sr_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select conname::text from pg_catalog.pg_constraint
      where conname in ('market_companies_listed_on_origin_check',
        'market_companies_listed_on_set_by_fkey')) as named),
  46, 'the longest identifier this change adds is 46 characters, under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Fixtures: ids 350xxxx
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000035001'),
  ('00000000-0000-4000-8000-000000035002'), ('00000000-0000-4000-8000-000000035003');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000350' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000350' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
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
  select pg_temp.callj('provena_web', p_sql)
$function$;
create function pg_temp.today_text(p_ago integer) returns text language sql as $function$
  select (pg_temp.today() - p_ago)::text
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer), pg_temp.today(), pg_temp.q(text),
  pg_temp.x(text), pg_temp.trap(text), pg_temp.callj(text, text), pg_temp.wj(text),
  pg_temp.today_text(integer) to public;

-- The overview, the detail and the companion read as the web runtime calls them, as one json row.
create function pg_temp.ov(p_member integer default 11, p_auth integer default 1) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.load_market_signals_overview(%L, %L)$q$,
    pg_temp.tid(p_member), pg_temp.au(p_auth)))
$function$;
create function pg_temp.det(p_company integer, p_member integer default 11, p_auth integer default 1)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.load_market_company_signals(%L, %L, %L)$q$,
    pg_temp.tid(p_member), pg_temp.au(p_auth), pg_temp.tid(p_company)))
$function$;
create function pg_temp.tgt(p_role integer, p_ids uuid[], p_member integer default 11,
  p_auth integer default 1) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.load_autonomous_sourcing_target_market_signals(
      %L, %L, %L, %L::uuid[])$q$, pg_temp.tid(p_member), pg_temp.au(p_auth), pg_temp.tid(p_role),
    p_ids))
$function$;
-- The listing door: the company, the day (null clears it), the lock version, the key and the actor.
create function pg_temp.setl(p_company integer, p_day text, p_lock bigint, p_key integer,
  p_member integer default 11, p_auth integer default 1, p_correlation integer default 8000)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.set_market_company_listed_on(
      %L, %L, %L, %L::date, %L::bigint, %L, %L)$q$, pg_temp.tid(p_member), pg_temp.au(p_auth),
    pg_temp.tid(p_company), p_day, p_lock, pg_temp.tid(p_key), pg_temp.tid(p_correlation)))
$function$;
grant execute on function pg_temp.ov(integer, integer), pg_temp.det(integer, integer, integer),
  pg_temp.tgt(integer, uuid[], integer, integer),
  pg_temp.setl(integer, text, bigint, integer, integer, integer, integer) to public;

-- Every market company this suite did not write is dormant, and the change log of the day is empty,
-- so the stories read nothing another test left in the local database. All of it is undone.
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
    quiet_since = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 1,
    openness_score = 0,
    openness_scored_on = pg_catalog.date(pg_catalog.timezone('UTC',
      pg_catalog.transaction_timestamp())),
    openness_policy_version_id = 'a5000000-0000-4000-8000-000000000001',
    openness_rule_version = 'market-signal-rules-v1'
  where id::text not like '00000000-0000-4000-8000-00000350%'$q$);
select pg_temp.x($q$alter table app.market_signal_changes disable trigger market_signal_changes_immutable;
  delete from app.market_signal_changes;
  alter table app.market_signal_changes enable trigger market_signal_changes_immutable$q$);

-- A market company written directly. The score is given with the days since it was scored; a null score
-- leaves the company unscored. The Exa id is exa-350-<n>.
create function pg_temp.mk(p_n integer, p_name text, p_status text default 'tracked',
  p_score integer default null, p_scored_days integer default 0, p_created_days integer default 0)
returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      domain, entry_reason, tracking_status, quiet_since, openness_score, openness_scored_on,
      openness_policy_version_id, openness_rule_version, created_at, updated_at)
    values (%L, %L, %L, %L, 'role_target', %L,
      case when %L = 'dormant' then pg_temp.today() - 50 end,
      %L::integer,
      case when %L::integer is not null then pg_temp.today() - %L::integer end,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end,
      pg_catalog.transaction_timestamp() - pg_catalog.make_interval(days => %L),
      pg_catalog.transaction_timestamp() - pg_catalog.make_interval(days => %L))$q$,
    pg_temp.tid(p_n), 'exa-350-' || p_n::text, p_name, 'co' || p_n::text || '.example.test',
    p_status, p_status, p_score, p_score, p_scored_days, p_score, p_score, p_created_days,
    p_created_days));
end
$function$;
-- A signal written directly. A data rule signal has no page; a news signal has a page and a publisher.
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text,
  p_occurred_days integer, p_live boolean default true) returns void language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort');
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id,
      kind, origin, strength, occurred_on, last_confirmed_on, is_live, source_url, evidence_json,
      rule_version, policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, %L, pg_temp.today() - %L::integer, %L, %L, %L, %L::jsonb, %L, %L, %L)$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_company), p_kind,
    case when is_data then 'data_rule' else 'news_research' end, p_strength, p_occurred_days,
    case when is_data then pg_temp.today() - p_occurred_days end, p_live,
    case when is_data then null else 'https://news.example.test/story-' || p_n::text end,
    case when is_data then '{"figure": 7}' else pg_catalog.format(
      '{"publisher": "news.example.test", "detail": "secret-%s"}', p_n) end,
    case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    p_kind || ':' || p_n::text));
end
$function$;
-- A change written directly, with the seconds before this transaction began it is dated.
create function pg_temp.ch(p_n integer, p_signal integer, p_company integer, p_change text,
  p_reason text, p_days integer, p_seconds integer default 0) returns void language plpgsql
as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signal_changes (id, market_signal_id,
      market_company_id, change, reason, changed_on, policy_version_id, rule_version, created_at)
    values (%L, %L, %L, %L, %L, pg_temp.today() - %L::integer,
      'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
      pg_catalog.transaction_timestamp() - pg_catalog.make_interval(secs => %L))$q$,
    pg_temp.tid(p_n), pg_temp.tid(p_signal), pg_temp.tid(p_company), p_change, p_reason, p_days,
    p_seconds));
end
$function$;
grant execute on function pg_temp.mk(integer, text, text, integer, integer, integer),
  pg_temp.sg(integer, integer, text, text, integer, boolean),
  pg_temp.ch(integer, integer, integer, text, text, integer, integer) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'sr-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'sr-revoked@example.test', 'Revoked Member', 'revoked',
    pg_catalog.transaction_timestamp()),
  (pg_temp.tid(13), pg_temp.au(3), 'sr-plain@example.test', null, 'active', null);
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Sr Alpha', 'sr-alpha', 'sralpha.example.test', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
values (pg_temp.tid(100), pg_temp.tid(21), 'Sr Role A', 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11)),
  (pg_temp.tid(200), pg_temp.tid(21), 'Sr Role B', 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
reset role;

-- Seven tracked or dormant companies: 1 Alpha (30, today), 2 Bravo (50, today), 3 Charlie (20, two days
-- ago), 4 Delta (stale: three days ago), 5 Echo (never scored), 6 Foxtrot (dormant), 7 Golf (30, today).
select pg_temp.mk(1, 'Sr Alpha Co', 'tracked', 30, 0);
select pg_temp.mk(2, 'Sr Bravo Co', 'tracked', 50, 0);
select pg_temp.mk(3, 'Sr Charlie Co', 'tracked', 20, 2);
select pg_temp.mk(4, 'Sr Delta Co', 'tracked', 30, 3);
select pg_temp.mk(5, 'Sr Echo Co', 'tracked', null);
select pg_temp.mk(6, 'Sr Foxtrot Co', 'dormant', 0, 0);
select pg_temp.mk(7, 'Sr Golf Co', 'tracked', 30, 0);

-- Alpha: one live strong news signal and one that is not live. Bravo: four live signals of every
-- strength and both origins, to be ordered. Delta: two live signals and a stale score.
select pg_temp.sg(101, 1, 'layoffs', 'high', 10);
select pg_temp.sg(102, 1, 'rto_mandate', 'medium', 5, false);
select pg_temp.sg(201, 2, 'strategy_change', 'low', 1);
select pg_temp.sg(202, 2, 'stalled_funding', 'medium', 40);
select pg_temp.sg(203, 2, 'acquired', 'high', 20);
select pg_temp.sg(204, 2, 'down_round', 'medium', 3);
select pg_temp.sg(205, 2, 'leadership_exits', 'high', 20);
select pg_temp.sg(401, 4, 'hiring_freeze', 'medium', 4);
select pg_temp.sg(402, 4, 'vesting_cohort', 'low', 30);
select pg_temp.sg(701, 7, 'layoffs', 'low', 2);

-- ---------------------------------------------------------------------------
-- The staleness helper
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(
    pg_temp.q(pg_catalog.format($q$select private.market_signal_score_state(%L::date, %L::date)$q$,
      day_row.scored, '2026-06-10')), ',' order by day_row.position)
  from (values (1, null), (2, '2026-06-10'), (3, '2026-06-09'), (4, '2026-06-08'), (5, '2026-06-07'),
    (6, '2026-06-11')) as day_row(position, scored)),
  'unscored,current,current,current,stale,current',
  'a score counts on the day it was scored and the two days after, is stale from the third and counts on an earlier day for one dated later');
select is(pg_temp.q($q$select private.market_signal_score_json(30, date '2026-06-10',
  date '2026-06-10')::text$q$)::jsonb,
  '{"state": "current", "opennessScore": 30, "scoredOn": "2026-06-10"}'::jsonb,
  'a current score is a number with its day');
select is(pg_temp.q($q$select private.market_signal_score_json(30, date '2026-06-07',
  date '2026-06-10')::text$q$)::jsonb,
  '{"state": "stale", "opennessScore": null, "scoredOn": "2026-06-07"}'::jsonb,
  'a stale score keeps its day and loses its number');
select is(pg_temp.q($q$select private.market_signal_score_json(null, null,
  date '2026-06-10')::text$q$)::jsonb,
  '{"state": "unscored", "opennessScore": null, "scoredOn": null}'::jsonb,
  'an unscored company has neither');

-- ---------------------------------------------------------------------------
-- Changes: today's, an older one, and the boundary days of the history
-- ---------------------------------------------------------------------------

select pg_temp.ch(1, 101, 1, 'gained', 'recorded', 0, 1);
select pg_temp.ch(2, 203, 2, 'gained', 'rule_true', 0, 2);
select pg_temp.ch(3, 401, 4, 'lost', 'faded', 0, 3);
select pg_temp.ch(4, 101, 1, 'lost', 'faded', 1, 4);
select pg_temp.ch(5, 202, 2, 'gained', 'rule_true', 5, 5);
select pg_temp.ch(6, 202, 2, 'lost', 'no_longer_true', 90, 6);
select pg_temp.ch(7, 202, 2, 'gained', 'rule_true', 91, 7);

-- ---------------------------------------------------------------------------
-- The overview
-- ---------------------------------------------------------------------------

select is(pg_temp.ov() ->> 'outcome', 'loaded', 'an active Member reads the overview');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.ov() -> 'summary_json') as key_row(key)),
  'asOf,changesTruncated,companiesTruncated,dormantCount,latestScoredOn,trackedCount',
  'the summary has exactly six keys');
select is(pg_temp.ov() -> 'summary_json',
  pg_catalog.jsonb_build_object('asOf', pg_temp.today(), 'trackedCount', 6,
    'dormantCount', (select pg_catalog.count(*) from app.market_companies
      where tracking_status = 'dormant'),
    'latestScoredOn', pg_temp.today(), 'companiesTruncated', false, 'changesTruncated', false),
  'the summary counts six tracked companies and every dormant one, the day and the latest score day');
select is((select pg_catalog.string_agg(company.value ->> 'name', ',' order by company.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ov() -> 'companies_json')
    with ordinality as company(value, ordinality)),
  'Sr Bravo Co,Sr Alpha Co,Sr Golf Co,Sr Charlie Co,Sr Delta Co,Sr Echo Co',
  'tracked companies only: current scores best first, ties by name, then the stale and the unscored by name; the dormant one is absent');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.ov() -> 'companies_json' -> 0) as key_row(key)),
  'domain,liveSignalCount,marketCompanyId,name,score,signals,signalsTruncated',
  'a company has exactly seven keys');
select is(pg_temp.ov() -> 'companies_json' -> 0 -> 'score',
  pg_catalog.jsonb_build_object('state', 'current', 'opennessScore', 50, 'scoredOn', pg_temp.today()),
  'its score is current with the number and the day');
select is((select pg_catalog.string_agg(signal.value ->> 'kind' || ':' || (signal.value ->> 'strength')
    || ':' || (signal.value ->> 'occurredOn'), ',' order by signal.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ov() -> 'companies_json' -> 0 -> 'signals')
    with ordinality as signal(value, ordinality)),
  'acquired:high:' || pg_temp.today_text(20) || ',leadership_exits:high:' || pg_temp.today_text(20)
  || ',down_round:medium:' || pg_temp.today_text(3) || ',stalled_funding:medium:' || pg_temp.today_text(40)
  || ',strategy_change:low:' || pg_temp.today_text(1),
  'a company''s signals run high to low, newest first inside a strength, and the id breaks a tie');
select is(pg_temp.ov() -> 'companies_json' -> 0 -> 'liveSignalCount', '5'::jsonb,
  'the count is of the live signals');
select is(pg_temp.ov() -> 'companies_json' -> 3 -> 'score',
  pg_catalog.jsonb_build_object('state', 'current', 'opennessScore', 20,
    'scoredOn', pg_temp.today() - 2),
  'a score two days old is still current');
select is(pg_temp.ov() -> 'companies_json' -> 4 -> 'score',
  pg_catalog.jsonb_build_object('state', 'stale', 'opennessScore', null,
    'scoredOn', pg_temp.today() - 3),
  'a score three days old is stale, with no number and its day');
select is(pg_temp.ov() -> 'companies_json' -> 5 -> 'score',
  '{"state": "unscored", "opennessScore": null, "scoredOn": null}'::jsonb,
  'a company never scored is unscored');
select is(pg_temp.ov() -> 'companies_json' -> 4 -> 'liveSignalCount',
  '2'::jsonb, 'a stale company still lists its last live signals');
select is(pg_temp.ov() -> 'companies_json' -> 1 -> 'signals',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'signalId', pg_temp.tid(101), 'kind', 'layoffs', 'functionKey', null, 'strength', 'high',
    'origin', 'news_research', 'occurredOn', pg_temp.today() - 10, 'sourceUrl', 'https://news.example.test/story-101',
    'publisher', 'news.example.test')),
  'a live news signal carries its page and publisher, and the signal that is not live is absent');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.ov() -> 'companies_json' -> 1 -> 'signals' -> 0)
    as key_row(key)),
  'functionKey,kind,occurredOn,origin,publisher,signalId,sourceUrl,strength',
  'a signal has exactly eight keys');
select is(pg_temp.ov() -> 'companies_json' -> 4 -> 'signals' -> 1,
  pg_catalog.jsonb_build_object('signalId', pg_temp.tid(402), 'kind', 'vesting_cohort',
    'functionKey', null, 'strength', 'low', 'origin', 'data_rule', 'occurredOn', pg_temp.today() - 30,
    'sourceUrl', null, 'publisher', null),
  'a data rule signal has no page and no publisher');
select is(pg_temp.ov()::text like '%secret-%', false,
  'no evidence detail leaves the database');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.ov() -> 'changes_json')), 3,
  'only the changes of today are listed');
select is((select pg_catalog.string_agg(change.value ->> 'changeId', ',' order by change.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.ov() -> 'changes_json')
    with ordinality as change(value, ordinality)),
  pg_temp.tid(1)::text || ',' || pg_temp.tid(2)::text || ',' || pg_temp.tid(3)::text,
  'newest first');
select is(pg_temp.ov() -> 'changes_json' -> 2,
  pg_catalog.jsonb_build_object('changeId', pg_temp.tid(3), 'marketCompanyId', pg_temp.tid(4),
    'companyName', 'Sr Delta Co', 'change', 'lost', 'reason', 'faded',
    'changedOn', pg_temp.today(),
    'signal', pg_catalog.jsonb_build_object('signalId', pg_temp.tid(401), 'kind', 'hiring_freeze',
      'functionKey', null,
      'strength', 'medium', 'origin', 'news_research', 'occurredOn', pg_temp.today() - 4,
      'sourceUrl', 'https://news.example.test/story-401', 'publisher', 'news.example.test')),
  'a change names its company, what changed, why, the day and the signal, whether or not it is still live');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.ov() -> 'changes_json' -> 0) as key_row(key)),
  'change,changeId,changedOn,companyName,marketCompanyId,reason,signal',
  'a change has exactly seven keys');

-- Hundreds of rows, undone: 201 tracked companies, 51 live signals, 101 changes of the day.
create function pg_temp.probe(p_kind text) returns text language plpgsql as $function$
declare caller text := current_user; answer jsonb; outcome text;
begin
  set local role provena_migrator;
  begin
    if p_kind in ('companies_201', 'companies_200') then
      insert into app.market_companies (exa_company_id, name, entry_reason, tracking_status)
      select 'probe-' || series.n::text, 'Probe ' || series.n::text, 'role_target', 'tracked'
      from pg_catalog.generate_series(1,
        case when p_kind = 'companies_201' then 195 else 194 end) as series(n);
      set local role provena_web;
      select pg_catalog.to_jsonb(read_row) into answer
      from private.load_market_signals_overview(pg_temp.tid(11), pg_temp.au(1)) as read_row;
      outcome := (answer -> 'summary_json' ->> 'companiesTruncated') || ':'
        || (answer -> 'summary_json' ->> 'trackedCount') || ':'
        || pg_catalog.jsonb_array_length(answer -> 'companies_json')::text;
    elsif p_kind = 'signals_101' then
      insert into app.market_signals (market_company_id, kind, origin, strength, occurred_on,
        is_live, source_url, evidence_json, dedupe_key)
      select pg_temp.tid(5), 'layoffs', 'news_research', 'low', pg_temp.today() - series.n,
        true, 'https://news.example.test/many-' || series.n::text,
        '{"publisher": "news.example.test"}'::jsonb, 'many:' || series.n::text
      from pg_catalog.generate_series(1, 101) as series(n);
      set local role provena_web;
      select pg_catalog.to_jsonb(read_row) into answer
      from private.load_market_company_signals(pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(5))
        as read_row;
      outcome := (answer -> 'company_json' ->> 'signalsTruncated') || ':'
        || (answer -> 'company_json' ->> 'liveSignalCount') || ':'
        || pg_catalog.jsonb_array_length(answer -> 'signals_json')::text || '/';
      select pg_catalog.to_jsonb(read_row) into answer
      from private.load_market_signals_overview(pg_temp.tid(11), pg_temp.au(1)) as read_row;
      outcome := outcome || (select (company.value ->> 'signalsTruncated') || ':'
          || (company.value ->> 'liveSignalCount') || ':'
          || pg_catalog.jsonb_array_length(company.value -> 'signals')::text
        from pg_catalog.jsonb_array_elements(answer -> 'companies_json') as company(value)
        where company.value ->> 'name' = 'Sr Echo Co');
    elsif p_kind in ('today_101', 'today_100') then
      insert into app.market_signal_changes (market_signal_id, market_company_id, change, reason,
        changed_on, policy_version_id, rule_version, created_at)
      select pg_temp.tid(101), pg_temp.tid(1), 'gained', 'recorded', pg_temp.today(),
        'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
        pg_catalog.transaction_timestamp() - pg_catalog.make_interval(secs => 100 + series.n)
      from pg_catalog.generate_series(1,
        case when p_kind = 'today_101' then 98 else 97 end) as series(n);
      set local role provena_web;
      select pg_catalog.to_jsonb(read_row) into answer
      from private.load_market_signals_overview(pg_temp.tid(11), pg_temp.au(1)) as read_row;
      outcome := (answer -> 'summary_json' ->> 'changesTruncated') || ':'
        || pg_catalog.jsonb_array_length(answer -> 'changes_json')::text;
    elsif p_kind in ('history_101', 'history_100') then
      insert into app.market_signal_changes (market_signal_id, market_company_id, change, reason,
        changed_on, policy_version_id, rule_version, created_at)
      select pg_temp.tid(101), pg_temp.tid(1), 'gained', 'recorded', pg_temp.today() - 10,
        'a5000000-0000-4000-8000-000000000001', 'market-signal-rules-v1',
        pg_catalog.transaction_timestamp() - pg_catalog.make_interval(secs => 100 + series.n)
      from pg_catalog.generate_series(1,
        case when p_kind = 'history_101' then 99 else 98 end) as series(n);
      set local role provena_web;
      select pg_catalog.to_jsonb(read_row) into answer
      from private.load_market_company_signals(pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1))
        as read_row;
      outcome := (answer -> 'company_json' ->> 'changesTruncated') || ':'
        || pg_catalog.jsonb_array_length(answer -> 'changes_json')::text;
    end if;
    set local role provena_migrator;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.probe(text) to public;

select is(pg_temp.probe('companies_200'), 'false:200:200',
  'exactly 200 tracked companies are all listed and the list is not cut');
select is(pg_temp.probe('companies_201'), 'true:201:200',
  '201 tracked companies list 200 and say the list was cut short');
select is(pg_temp.probe('signals_101'), 'true:101:100/true:101:50',
  'with 101 live signals the detail lists 100 and the overview 50, each with the true count and the cut flag');
select is(pg_temp.probe('today_100'), 'false:100',
  'exactly 100 changes today are all listed and not flagged');
select is(pg_temp.probe('today_101'), 'true:100',
  '101 changes today list 100 and say the list was cut short');
select is(pg_temp.probe('history_100'), 'false:100',
  'exactly 100 changes in the last 90 days are all listed in the history and not flagged');
select is(pg_temp.probe('history_101'), 'true:100',
  '101 changes in the history list 100 and say the list was cut short');
select is((select pg_catalog.count(*)::integer from app.market_companies
  where exa_company_id like 'probe-%'), 0, 'the probes left nothing behind');

-- ---------------------------------------------------------------------------
-- The detail
-- ---------------------------------------------------------------------------

select is(pg_temp.det(1) ->> 'outcome', 'loaded', 'an active Member reads one company');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.det(1) -> 'company_json') as key_row(key)),
  'changesTruncated,domain,listedOn,listedOnOrigin,listedOnRefreshPending,listedOnSetAt,'
  || 'listedOnSetByName,listedOnSourceUrl,liveSignalCount,lockVersion,marketCompanyId,name,score,'
  || 'signalsTruncated,trackingStatus',
  'the company has exactly fifteen keys');
select is(pg_temp.det(1) -> 'company_json',
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(1), 'name', 'Sr Alpha Co',
    'domain', 'co1.example.test', 'trackingStatus', 'tracked',
    'score', pg_catalog.jsonb_build_object('state', 'current', 'opennessScore', 30,
      'scoredOn', pg_temp.today()),
    'liveSignalCount', 1, 'signalsTruncated', false, 'listedOn', null, 'listedOnSourceUrl', null,
    'listedOnOrigin', null, 'listedOnSetByName', null, 'listedOnSetAt', null,
    'listedOnRefreshPending', false, 'lockVersion', 0, 'changesTruncated', false),
  'a company nobody decided a listing for has no day, no origin and no Member, and its lock version');
select is(pg_temp.det(1) -> 'signals_json' -> 0 ->> 'signalId', pg_temp.tid(101)::text,
  'its live signals are listed');
select is((select pg_catalog.string_agg(change.value ->> 'changedOn', ',' order by change.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.det(2) -> 'changes_json')
    with ordinality as change(value, ordinality)),
  pg_temp.today_text(0) || ',' || pg_temp.today_text(5) || ',' || pg_temp.today_text(90),
  'the history runs back 90 days inclusive, newest first, and leaves out the 91st');
select is(pg_temp.det(2) -> 'changes_json' -> 1,
  pg_catalog.jsonb_build_object('changeId', pg_temp.tid(5), 'marketCompanyId', pg_temp.tid(2),
    'companyName', 'Sr Bravo Co', 'change', 'gained', 'reason', 'rule_true',
    'changedOn', pg_temp.today() - 5,
    'signal', pg_catalog.jsonb_build_object('signalId', pg_temp.tid(202), 'kind', 'stalled_funding',
      'functionKey', null,
      'strength', 'medium', 'origin', 'data_rule', 'occurredOn', pg_temp.today() - 40,
      'sourceUrl', null, 'publisher', null)),
  'a change in the history has the overview''s seven keys');
select is((select pg_catalog.string_agg(signal.value ->> 'signalId', ',' order by signal.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.det(2) -> 'signals_json')
    with ordinality as signal(value, ordinality)),
  pg_temp.tid(203)::text || ',' || pg_temp.tid(205)::text || ',' || pg_temp.tid(204)::text || ','
  || pg_temp.tid(202)::text || ',' || pg_temp.tid(201)::text,
  'signals run high to low, newest first inside a strength, and the id breaks a tie (the two strong signals share a day)');
select is(pg_temp.det(6) -> 'company_json' ->> 'trackingStatus', 'dormant',
  'a dormant company is found');
select is(pg_temp.det(999) ->> 'outcome', 'not_found', 'an unknown company is not found');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.load_market_company_signals(%L, %L,
  null)$q$, pg_temp.tid(11), pg_temp.au(1))) ->> 'outcome', 'not_found', 'and so is a missing id');
select is(pg_temp.det(999) -> 'company_json', 'null'::jsonb, 'a refusal carries no company');
select is(pg_temp.det(1, 12, 2) ->> 'outcome', 'actor_forbidden', 'a revoked Member is refused');

-- ---------------------------------------------------------------------------
-- The two reads and a Member who may not read
-- ---------------------------------------------------------------------------

select is(pg_temp.ov(12, 2),
  '{"outcome": "actor_forbidden", "summary_json": null, "companies_json": null, "changes_json": null}'::jsonb,
  'a revoked Member is refused the overview with nothing');
select is(pg_temp.det(1, 12, 2),
  '{"outcome": "actor_forbidden", "company_json": null, "signals_json": null, "changes_json": null}'::jsonb,
  'and the detail with nothing');
select is(pg_temp.ov(11, 2) ->> 'outcome', 'actor_forbidden',
  'a member id with another Member''s login is refused');
select is(pg_temp.ov(999, 1) ->> 'outcome', 'actor_forbidden', 'and so is an id that is no Member');
select is(pg_temp.wj($q$select * from private.load_market_signals_overview(null, null)$q$) ->> 'outcome',
  'actor_forbidden', 'and a missing pair');

-- ---------------------------------------------------------------------------
-- The companion read, keyed by target ids
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies (id, role_id,
    provider, provider_company_id, name, domain, source_group, status) values
  (%L, %L, 'exa', 'exa-350-1', 'Target One', null, 'recommended', 'queued'),
  (%L, %L, 'exa', 'exa-350-4', 'Target Four', null, 'recommended', 'queued'),
  (%L, %L, 'exa', 'exa-350-nobody', 'Target Nobody', null, 'recommended', 'queued'),
  (%L, %L, 'exa', null, 'Target Unidentified', null, 'recommended', 'pending_lookup'),
  (%L, %L, 'exa', 'exa-350-6', 'Target Dormant', null, 'recommended', 'queued'),
  (%L, %L, 'exa', 'exa-350-2', 'Target Other Role', null, 'recommended', 'queued')$q$,
  pg_temp.tid(1001), pg_temp.tid(100), pg_temp.tid(1002), pg_temp.tid(100),
  pg_temp.tid(1003), pg_temp.tid(100), pg_temp.tid(1004), pg_temp.tid(100),
  pg_temp.tid(1005), pg_temp.tid(100), pg_temp.tid(1006), pg_temp.tid(200)));

select is(pg_temp.tgt(100, array[pg_temp.tid(1002), pg_temp.tid(1001), pg_temp.tid(1006),
    pg_temp.tid(1003), pg_temp.tid(1004), pg_temp.tid(1005)]) ->> 'outcome', 'loaded',
  'a Role''s targets are read by their ids');
select is((select pg_catalog.string_agg(company.value ->> 'targetCompanyId', ',' order by company.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.tgt(100, array[pg_temp.tid(1002), pg_temp.tid(1001),
    pg_temp.tid(1006), pg_temp.tid(1003), pg_temp.tid(1004), pg_temp.tid(1005)]) -> 'companies_json')
    with ordinality as company(value, ordinality)),
  pg_temp.tid(1002)::text || ',' || pg_temp.tid(1001)::text || ',' || pg_temp.tid(1003)::text || ','
  || pg_temp.tid(1004)::text || ',' || pg_temp.tid(1005)::text,
  'the answer follows the order asked and drops the target of another Role');
select is(pg_temp.tgt(100, array[pg_temp.tid(1001)]) -> 'companies_json' -> 0,
  pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1001),
    'market', pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(1),
      'trackingStatus', 'tracked',
      'score', pg_catalog.jsonb_build_object('state', 'current', 'opennessScore', 30,
        'scoredOn', pg_temp.today()),
      'liveSignalCount', 1, 'signalsTruncated', false,
      'signals', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'signalId', pg_temp.tid(101), 'kind', 'layoffs', 'functionKey', null, 'strength', 'high',
        'origin', 'news_research', 'occurredOn', pg_temp.today() - 10,
        'sourceUrl', 'https://news.example.test/story-101', 'publisher', 'news.example.test')))),
  'a matched target carries its market company, its score and its signals in one object');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.tgt(100, array[pg_temp.tid(1001)])
    -> 'companies_json' -> 0 -> 'market') as key_row(key)),
  'liveSignalCount,marketCompanyId,score,signals,signalsTruncated,trackingStatus',
  'the market object has exactly six keys');
select is(pg_temp.tgt(100, array[pg_temp.tid(1002)]) -> 'companies_json' -> 0 -> 'market' -> 'score',
  pg_catalog.jsonb_build_object('state', 'stale', 'opennessScore', null,
    'scoredOn', pg_temp.today() - 3),
  'a stale score is a state without a number');
select is(pg_temp.tgt(100, array[pg_temp.tid(1003)]) -> 'companies_json' -> 0 -> 'market', 'null'::jsonb,
  'a target no market company matches has no market object');
select is(pg_temp.tgt(100, array[pg_temp.tid(1004)]) -> 'companies_json' -> 0 -> 'market', 'null'::jsonb,
  'and neither has a target Exa never identified');
select is(pg_temp.tgt(100, array[pg_temp.tid(1005)]) -> 'companies_json' -> 0 -> 'market' ->> 'trackingStatus',
  'dormant', 'a dormant company is answered with its status');
select is(pg_temp.tgt(100, array[pg_temp.tid(1006)]) -> 'companies_json', '[]'::jsonb,
  'a target of another Role alone answers nothing');
select is(pg_temp.tgt(200, array[pg_temp.tid(1006)]) -> 'companies_json' -> 0 -> 'market' ->> 'marketCompanyId',
  pg_temp.tid(2)::text, 'and answers for its own Role');
select is(pg_temp.tgt(100, array[pg_temp.tid(1001), pg_temp.tid(1001)]) ->> 'outcome', 'invalid_request',
  'a repeated id is refused');
select is(pg_temp.tgt(100, null) ->> 'outcome', 'invalid_request', 'a null list is refused');
select is(pg_temp.tgt(100, array[]::uuid[]) ->> 'outcome', 'invalid_request', 'an empty list is refused');
select is(pg_temp.tgt(100, array[pg_temp.tid(1001), null]::uuid[]) ->> 'outcome', 'invalid_request',
  'a null element is refused');
select is(pg_temp.tgt(100, (select pg_catalog.array_agg(pg_temp.tid(2000 + series.n))
  from pg_catalog.generate_series(1, 201) as series(n))) ->> 'outcome', 'invalid_request',
  '201 ids are refused');
select is(pg_temp.tgt(100, (select pg_catalog.array_agg(pg_temp.tid(2000 + series.n))
  from pg_catalog.generate_series(1, 200) as series(n))) ->> 'outcome', 'loaded',
  'and 200 ids that match nothing are answered with an empty list');
select is(pg_temp.tgt(999, array[pg_temp.tid(1001)]) ->> 'outcome', 'role_not_found',
  'an unknown Role is not found');
select is(pg_temp.tgt(100, array[pg_temp.tid(1001)], 12, 2),
  '{"outcome": "actor_forbidden", "companies_json": null}'::jsonb,
  'a revoked Member is refused with nothing');
select is(pg_temp.tgt(100, array[pg_temp.tid(1001)], 11, 2) ->> 'outcome', 'actor_forbidden',
  'and so is a pair that does not match');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.load_autonomous_sourcing_target_market_signals(
  %L, %L, null, array[%L]::uuid[])$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1001))) ->> 'outcome',
  'invalid_request', 'a missing Role id is refused');

-- ---------------------------------------------------------------------------
-- Only the projection is read
-- ---------------------------------------------------------------------------

select pg_temp.x(pg_catalog.format($q$update app.market_signals set is_live = false
  where id = %L$q$, pg_temp.tid(101)));
select is(pg_temp.det(1) -> 'signals_json', '[]'::jsonb,
  'a signal that is not live is not listed, whatever its dates');
select is(pg_temp.det(1) -> 'company_json' ->> 'liveSignalCount', '0', 'and is not counted');
select pg_temp.x(pg_catalog.format($q$update app.market_signals set is_live = true
  where id = %L$q$, pg_temp.tid(101)));
select pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id, kind, origin,
    strength, occurred_on, is_live, source_url, evidence_json, dedupe_key)
  values (%L, %L, 'layoffs', 'news_research', 'high', pg_temp.today() - 400, true,
    'https://news.example.test/old', '{"publisher": "news.example.test"}'::jsonb, 'old:1')$q$,
  pg_temp.tid(103), pg_temp.tid(1)));
select is(pg_temp.det(1) -> 'company_json' ->> 'liveSignalCount', '2',
  'a signal marked live is shown until the next evaluation unmarks it, even when its event is long past');

-- ---------------------------------------------------------------------------
-- The listing door: refusals first
-- ---------------------------------------------------------------------------

create function pg_temp.snap(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.lock_version::text || '|'
      || coalesce(company_row.listed_on::text, '-') || '|' || coalesce(company_row.listed_on_origin, '-')
      || '|' || coalesce(company_row.listed_on_source_url, '-') || '|'
      || (company_row.listed_on_ai_run_id is not null)::text || '|'
      || (company_row.listed_on_set_by_member_id is not null)::text || '|'
      || (company_row.listed_on_set_at is not null)::text
    from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(p_company)))
$function$;
create function pg_temp.audits() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
    where action like 'market_signals.company_listed_on%'$q$)::integer
$function$;
create function pg_temp.records(p_company integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.idempotency_records
    where scope = %L$q$, 'market_company.listed_on:' || pg_temp.tid(p_company)::text))::integer
$function$;
-- When a Member's decision was stamped, read back from the row.
create function pg_temp.set_at(p_company integer) returns timestamptz language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.listed_on_set_at::text
    from app.market_companies as company_row where company_row.id = %L$q$,
    pg_temp.tid(p_company)))::timestamptz
$function$;
-- Whether the detail says a company's listing day still waits for an evaluation.
create function pg_temp.pending(p_company integer) returns jsonb language sql as $function$
  select pg_temp.det(p_company) -> 'company_json' -> 'listedOnRefreshPending'
$function$;
grant execute on function pg_temp.snap(integer), pg_temp.audits(), pg_temp.records(integer),
  pg_temp.set_at(integer), pg_temp.pending(integer) to public;

select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text || '/' || pg_temp.records(1)::text,
  '0|-|-|-|false|false|false/0/0', 'before any decision the company has no origin, no audit row and no record');

select is(pg_temp.setl(1, pg_temp.today_text(0), 0, 1, 12, 2),
  '{"outcome": "actor_forbidden", "listed_on": null, "listed_on_origin": null, "lock_version": null, "was_replayed": false}'::jsonb,
  'a revoked Member is refused with nothing');
select is(pg_temp.setl(1, pg_temp.today_text(0), 0, 1, 11, 2) ->> 'outcome', 'actor_forbidden',
  'so is a pair that does not match');
select is(pg_temp.setl(1, pg_temp.today_text(0), 0, 1, 999, 1) ->> 'outcome', 'actor_forbidden',
  'and an id that is no Member');
select is((select pg_catalog.string_agg(case_row.label || '=' || (pg_temp.wj(case_row.call) ->> 'outcome'),
    ',' order by case_row.label)
  from (values
    ('a_tomorrow', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      %L::date, 0, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      (pg_temp.today() + 1)::text, pg_temp.tid(9001), pg_temp.tid(8000))),
    ('b_1899', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      date '1899-12-31', 0, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      pg_temp.tid(9001), pg_temp.tid(8000))),
    ('c_lock_null', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      %L::date, null, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      pg_temp.today_text(1), pg_temp.tid(9001), pg_temp.tid(8000))),
    ('d_lock_negative', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      %L::date, -1, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      pg_temp.today_text(1), pg_temp.tid(9001), pg_temp.tid(8000))),
    ('e_key_null', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      %L::date, 0, null, %L)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      pg_temp.today_text(1), pg_temp.tid(8000))),
    ('f_correlation_null', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, %L,
      %L::date, 0, %L, null)$q$, pg_temp.tid(11), pg_temp.au(1), pg_temp.tid(1),
      pg_temp.today_text(1), pg_temp.tid(9001))),
    ('g_company_null', pg_catalog.format($q$select * from private.set_market_company_listed_on(%L, %L, null,
      %L::date, 0, %L, %L)$q$, pg_temp.tid(11), pg_temp.au(1),
      pg_temp.today_text(1), pg_temp.tid(9001), pg_temp.tid(8000)))
  ) as case_row(label, call)),
  'a_tomorrow=invalid_request,b_1899=invalid_request,c_lock_null=invalid_request,'
  || 'd_lock_negative=invalid_request,e_key_null=invalid_request,f_correlation_null=invalid_request,'
  || 'g_company_null=invalid_request',
  'a day in the future, a day before 1900, a missing or negative lock version, a missing key, a missing correlation id and a missing company are each refused');
select is(pg_temp.setl(999, pg_temp.today_text(1), 0, 1) ->> 'outcome', 'not_found',
  'an unknown company is not found');
select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text || '/' || pg_temp.records(1)::text,
  '0|-|-|-|false|false|false/0/0', 'none of those refusals wrote a row, an audit row or a record');
select is(pg_temp.setl(1, pg_temp.today_text(1), 5, 1),
  pg_catalog.jsonb_build_object('outcome', 'conflict', 'listed_on', null, 'listed_on_origin', null,
    'lock_version', 0, 'was_replayed', false),
  'a stale lock version is a conflict with the current values');
select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text || '/' || pg_temp.records(1)::text,
  '0|-|-|-|false|false|false/0/0', 'and writes nothing');

-- ---------------------------------------------------------------------------
-- Setting, replaying, repeating and clearing
-- ---------------------------------------------------------------------------

select is(pg_temp.setl(1, pg_temp.today_text(100), 0, 11),
  pg_catalog.jsonb_build_object('outcome', 'set', 'listed_on', pg_temp.today() - 100,
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', false),
  'a Member sets the day with the current lock version');
select is(pg_temp.snap(1), '1|' || pg_temp.today_text(100) || '|member|-|false|true|true',
  'the row holds the day, the Member origin, the Member and the time, and the lock version rose by one');
select is(pg_temp.q(pg_catalog.format($q$select (company_row.listed_on_set_by_member_id = %L
    and company_row.listed_on_set_at >= pg_catalog.transaction_timestamp()
    and company_row.listed_on_set_at <= pg_catalog.clock_timestamp())::text
  from app.market_companies as company_row where company_row.id = %L$q$,
  pg_temp.tid(11), pg_temp.tid(1))), 'true', 'the Member is the actor and the time is taken from the clock during the call');
select is(pg_temp.audits(), 1, 'one audit row was written');
select is((select pg_catalog.jsonb_build_object('action', audit_row.action,
      'resourceType', audit_row.resource_type, 'resourceId', audit_row.resource_id,
      'actorKind', audit_row.actor_kind::text, 'memberId', audit_row.member_id,
      'requestId', audit_row.request_id, 'correlationId', audit_row.correlation_id,
      'before', audit_row.before_json, 'after', audit_row.after_json)
  from app.audit_events as audit_row where audit_row.action like 'market_signals.company_listed_on%'),
  pg_catalog.jsonb_build_object('action', 'market_signals.company_listed_on_set',
    'resourceType', 'market_company', 'resourceId', pg_temp.tid(1), 'actorKind', 'member',
    'memberId', pg_temp.tid(11), 'requestId', pg_temp.tid(11), 'correlationId', pg_temp.tid(8000),
    'before', pg_catalog.jsonb_build_object('listedOn', null),
    'after', pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(1),
      'listedOn', pg_temp.today() - 100)),
  'it holds the ids, the day before and after and the actor, and nothing else: exactly the keys listedOn and marketCompanyId with listedOn');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
  where audit_row.action like 'market_signals.company_listed_on%'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(audit_row.before_json)) = 1
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(audit_row.after_json)) = 2$q$),
  '1', 'the key counts of the two documents are one and two');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object('status', record_row.status,
    'resourceType', record_row.resource_type, 'resourceId', record_row.resource_id,
    'lives24Hours', record_row.expires_at - record_row.completed_at = interval '24 hours',
    'response', record_row.response_json)::text
  from app.idempotency_records as record_row where record_row.scope = %L$q$,
  'market_company.listed_on:' || pg_temp.tid(1)::text))::jsonb,
  pg_catalog.jsonb_build_object('status', 'completed', 'resourceType', 'market_company',
    'resourceId', pg_temp.tid(1), 'lives24Hours', true,
    'response', pg_catalog.jsonb_build_object('outcome', 'set', 'listedOn', pg_temp.today() - 100,
      'listedOnOrigin', 'member', 'lockVersion', 1)),
  'the idempotency record is completed, keeps the answer and lives for 24 hours');

select is(pg_temp.setl(1, pg_temp.today_text(100), 0, 11),
  pg_catalog.jsonb_build_object('outcome', 'set', 'listed_on', pg_temp.today() - 100,
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', true),
  'the same request again replays the answer, flagged as a replay, with the lock version it first gave');
select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text || '/' || pg_temp.records(1)::text,
  '1|' || pg_temp.today_text(100) || '|member|-|false|true|true/1/1',
  'and writes no second row, audit row or record');
select is(pg_temp.setl(1, pg_temp.today_text(50), 0, 11),
  pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict', 'listed_on', pg_temp.today() - 100,
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', false),
  'the same key for another day is an idempotency conflict with the current values');
select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text, '1|' || pg_temp.today_text(100)
  || '|member|-|false|true|true/1', 'and writes nothing');

select is(pg_temp.setl(1, pg_temp.today_text(100), 1, 12),
  pg_catalog.jsonb_build_object('outcome', 'unchanged', 'listed_on', pg_temp.today() - 100,
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', false),
  'asking for the day a Member already left is unchanged');
select is(pg_temp.snap(1) || '/' || pg_temp.audits()::text || '/' || pg_temp.records(1)::text,
  '1|' || pg_temp.today_text(100) || '|member|-|false|true|true/1/2',
  'it writes no audit row and does not touch the row, and the record is stored');

select is(pg_temp.setl(1, pg_temp.today_text(10), 1, 13),
  pg_catalog.jsonb_build_object('outcome', 'set', 'listed_on', pg_temp.today() - 10,
    'listed_on_origin', 'member', 'lock_version', 2, 'was_replayed', false),
  'a Member changes the day');
select is(pg_temp.q($q$select pg_catalog.jsonb_agg(audit_row.before_json -> 'listedOn'
    order by audit_row.recorded_at, audit_row.after_json ->> 'listedOn')::text
  from app.audit_events as audit_row
  where audit_row.action = 'market_signals.company_listed_on_set'$q$)::jsonb ? (pg_temp.today() - 100)::text,
  true, 'its audit row holds the day it replaced');

select is(pg_temp.setl(1, null, 2, 14),
  pg_catalog.jsonb_build_object('outcome', 'cleared', 'listed_on', null,
    'listed_on_origin', 'member', 'lock_version', 3, 'was_replayed', false),
  'a Member clears the day');
select is(pg_temp.snap(1), '3|-|member|-|false|true|true',
  'the row holds no day and keeps the Member origin');
select is((select pg_catalog.jsonb_build_object('action', audit_row.action, 'before', audit_row.before_json,
      'after', audit_row.after_json)
  from app.audit_events as audit_row
  where audit_row.action = 'market_signals.company_listed_on_cleared'),
  pg_catalog.jsonb_build_object('action', 'market_signals.company_listed_on_cleared',
    'before', pg_catalog.jsonb_build_object('listedOn', pg_temp.today() - 10),
    'after', pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(1), 'listedOn', null)),
  'the clear has its own audit action with the day before and none after');
select is(pg_temp.setl(1, null, 3, 15) ->> 'outcome', 'unchanged',
  'clearing a day that is already cleared is unchanged');
select is(pg_temp.audits(), 3, 'three audit rows in all, none for the unchanged ones');

-- A company nobody decided: a clear records that a Member said it is not listed.
select is(pg_temp.setl(5, null, 0, 16),
  pg_catalog.jsonb_build_object('outcome', 'cleared', 'listed_on', null,
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', false),
  'clearing where no day was ever set still records the Member''s decision');
select is(pg_temp.snap(5), '1|-|member|-|false|true|true', 'as an origin with no day');

-- A day later than the day the row was created, which the earlier upper bound refused.
select pg_temp.mk(8, 'Sr Hotel Co', 'tracked', null, 0, 40);
select is(pg_temp.setl(8, pg_temp.today_text(0), 0, 17) ->> 'outcome', 'set',
  'a company that began to be tracked weeks ago can be marked listed today');
select is(pg_temp.setl(8, pg_temp.today_text(0), 1, 18) ->> 'outcome', 'unchanged',
  'and the day of today itself is the last day allowed');

-- A news day, replaced by a Member.
select pg_temp.x(pg_catalog.format($q$insert into app.ai_runs (id, capability, prompt_version_id,
    provider, model, status, idempotency_key, input_manifest_json)
  values (%L, 'market_news_research', 'aa000000-0000-4000-8000-000000000001', 'openai',
    'gpt-6-sol', 'processing', 'sr-350-news', '{}'::jsonb)$q$, pg_temp.tid(5001)));
select pg_temp.mk(9, 'Sr India Co', 'tracked', null, 0, 5);
select pg_temp.x(pg_catalog.format($q$update app.market_companies set listed_on = date '2025-03-01',
    listed_on_origin = 'news', listed_on_source_url = 'https://news.example.test/listing',
    listed_on_ai_run_id = %L where id = %L$q$, pg_temp.tid(5001), pg_temp.tid(9)));
select is(pg_temp.snap(9), '0|2025-03-01|news|https://news.example.test/listing|true|false|false',
  'a news day holds its page and run');
select is(pg_temp.det(9) -> 'company_json' ->> 'listedOnSourceUrl', 'https://news.example.test/listing',
  'and the detail shows its page');
select is(pg_temp.setl(9, '2025-04-01', 0, 19),
  pg_catalog.jsonb_build_object('outcome', 'set', 'listed_on', '2025-04-01',
    'listed_on_origin', 'member', 'lock_version', 1, 'was_replayed', false),
  'a Member may change a day news set');
select is(pg_temp.snap(9), '1|2025-04-01|member|-|false|true|true',
  'the origin is the Member, the page and the run are cleared and the Member and time are set');
select is((pg_temp.det(9) -> 'company_json') - 'marketCompanyId'::text - 'score'::text,
  pg_catalog.jsonb_build_object('name', 'Sr India Co', 'domain', 'co9.example.test',
    'trackingStatus', 'tracked', 'liveSignalCount', 0, 'signalsTruncated', false,
    'listedOn', '2025-04-01', 'listedOnSourceUrl', null, 'listedOnOrigin', 'member',
    'listedOnSetByName', 'Active Member',
    'listedOnSetAt', pg_catalog.to_jsonb(pg_temp.set_at(9)), 'listedOnRefreshPending', true,
    'lockVersion', 1, 'changesTruncated', false),
  'the detail names the Member by display name, when, whether the edit waits for an evaluation, and the lock version a change must name');
select is(pg_temp.set_at(9) >= pg_catalog.transaction_timestamp()
    and pg_temp.set_at(9) <= pg_catalog.clock_timestamp(), true,
  'the decision is stamped from the clock, not before the transaction began');
select pg_temp.mk(10, 'Sr Juliet Co', 'tracked', null, 0, 5);
select is(pg_temp.setl(10, '2025-04-01', 0, 20, 13, 3) ->> 'outcome', 'set',
  'a Member with no display name sets a day');
select is(pg_temp.det(10) -> 'company_json' -> 'listedOnSetByName', 'null'::jsonb,
  'and the detail gives no name at all, never the email');
select pg_temp.x(pg_catalog.format($q$update app.members set display_name = '   ' where id = %L$q$,
  pg_temp.tid(13)));
select is(pg_temp.det(10) -> 'company_json' -> 'listedOnSetByName', 'null'::jsonb,
  'a display name of only spaces gives none either');
select pg_temp.x(pg_catalog.format($q$update app.members set display_name = '  Padded Name ' where id = %L$q$,
  pg_temp.tid(13)));
select is(pg_temp.det(10) -> 'company_json' -> 'listedOnSetByName', '"Padded Name"'::jsonb,
  'a display name is given without its padding');
select is(pg_temp.setl(9, null, 1, 21) ->> 'outcome', 'cleared',
  'a Member clears a day a Member set');

-- Whether an edit still waits for an evaluation. The apply door stamps openness_evaluated_at from the clock
-- under the row lock and the Member door stamps listed_on_set_at the same way, so the later stamp is the
-- later write. Each story edits through the door and writes the evaluation stamp directly.
select pg_temp.mk(12, 'Sr Lima Co', 'tracked', 10, 0, 5);
select is(pg_temp.pending(12), 'false'::jsonb, 'a company nobody edited has nothing waiting');
select pg_temp.x(pg_catalog.format($q$update app.market_companies
  set openness_evaluated_at = pg_catalog.clock_timestamp() - interval '1 hour' where id = %L$q$,
  pg_temp.tid(12)));
select is(pg_temp.setl(12, '2025-04-01', 0, 30) ->> 'outcome', 'set', 'a Member edits a tracked company');
select is(pg_temp.pending(12), 'true'::jsonb,
  'an edit after the last evaluation waits, however fresh the score');
select pg_temp.x(pg_catalog.format($q$update app.market_companies
  set openness_evaluated_at = listed_on_set_at where id = %L$q$, pg_temp.tid(12)));
select is(pg_temp.pending(12), 'true'::jsonb, 'an evaluation stamped at the very instant does not count');
select pg_temp.x(pg_catalog.format($q$update app.market_companies
  set openness_evaluated_at = listed_on_set_at + interval '1 microsecond' where id = %L$q$,
  pg_temp.tid(12)));
select is(pg_temp.pending(12), 'false'::jsonb, 'an evaluation after the edit has taken it in');
select is(pg_temp.setl(12, '2025-05-01', 1, 31) ->> 'outcome', 'set', 'a second edit');
select is(pg_temp.pending(12), 'true'::jsonb, 'waits again, though the score was evaluated today');
select pg_temp.mk(13, 'Sr Mike Co', 'tracked', null, 0, 5);
select is(pg_temp.setl(13, '2025-04-01', 0, 32) ->> 'outcome', 'set', 'an edit to a company never scored');
select is(pg_temp.pending(13), 'true'::jsonb, 'waits for its first evaluation');
select pg_temp.mk(14, 'Sr November Co', 'dormant', 0, 3, 5);
select is(pg_temp.setl(14, '2025-04-01', 0, 33) ->> 'outcome', 'set',
  'an edit to a dormant company scored zero');
select is(pg_temp.pending(14), 'false'::jsonb,
  'waits for nothing, because the daily evaluation never picks that company up');
select pg_temp.mk(15, 'Sr Oscar Co', 'dormant', 5, 3, 5);
select is(pg_temp.setl(15, '2025-04-01', 0, 34) ->> 'outcome', 'set',
  'an edit to a dormant company whose score is not yet zero');
select is(pg_temp.pending(15), 'true'::jsonb, 'waits, because that company is evaluated until its score is zero');
select pg_temp.mk(16, 'Sr Papa Co', 'dormant', null, 0, 5);
select is(pg_temp.setl(16, null, 0, 35) ->> 'outcome', 'cleared', 'a clear on a dormant company never scored');
select is(pg_temp.pending(16), 'true'::jsonb, 'waits for its first evaluation, as a day does');
select is(pg_temp.trap(pg_catalog.format($q$update app.market_companies
  set openness_evaluated_at = now() where id = %L$q$, pg_temp.tid(13))),
  'market_companies_openness_evaluated_check', 'an evaluation stamp needs a score');

-- The checks that hold the pairing.
select is((select pg_catalog.string_agg(case_row.label || '=' || pg_temp.trap(case_row.statement),
    ',' order by case_row.label)
  from (values
    ('a_day_no_origin', pg_catalog.format($q$update app.market_companies set listed_on = date '2025-01-01'
      where id = %L$q$, pg_temp.tid(7))),
    ('b_origin_no_member', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'member',
      listed_on = date '2025-01-01' where id = %L$q$, pg_temp.tid(7))),
    ('c_member_with_page', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'member',
      listed_on = date '2025-01-01', listed_on_set_by_member_id = %L, listed_on_set_at = now(),
      listed_on_source_url = 'https://news.example.test/x', listed_on_ai_run_id = %L
      where id = %L$q$, pg_temp.tid(11), pg_temp.tid(5001), pg_temp.tid(7))),
    ('d_member_no_day_ok', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'member',
      listed_on_set_by_member_id = %L, listed_on_set_at = now() where id = %L$q$,
      pg_temp.tid(11), pg_temp.tid(7))),
    ('e_news_without_run', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on = date '2025-01-01', listed_on_source_url = 'https://news.example.test/x'
      where id = %L$q$, pg_temp.tid(7))),
    ('f_news_without_day', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on_source_url = 'https://news.example.test/x', listed_on_ai_run_id = %L
      where id = %L$q$, pg_temp.tid(5001), pg_temp.tid(7))),
    ('g_news_with_member', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on = date '2025-01-01', listed_on_source_url = 'https://news.example.test/x',
      listed_on_ai_run_id = %L, listed_on_set_by_member_id = %L where id = %L$q$,
      pg_temp.tid(5001), pg_temp.tid(11), pg_temp.tid(7))),
    ('h_news_http', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on = date '2025-01-01', listed_on_source_url = 'http://news.example.test/x',
      listed_on_ai_run_id = %L where id = %L$q$, pg_temp.tid(5001), pg_temp.tid(7))),
    ('i_news_long_page', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on = date '2025-01-01', listed_on_source_url = 'https://' || repeat('a', 2041),
      listed_on_ai_run_id = %L where id = %L$q$, pg_temp.tid(5001), pg_temp.tid(7))),
    ('j_news_ok', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'news',
      listed_on = date '2025-01-01', listed_on_source_url = 'https://news.example.test/x',
      listed_on_ai_run_id = %L where id = %L$q$, pg_temp.tid(5001), pg_temp.tid(7))),
    ('k_unknown_origin', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'other'
      where id = %L$q$, pg_temp.tid(7))),
    ('l_set_at_alone', pg_catalog.format($q$update app.market_companies set listed_on_set_at = now()
      where id = %L$q$, pg_temp.tid(7))),
    ('m_unknown_member', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'member',
      listed_on_set_by_member_id = %L, listed_on_set_at = now() where id = %L$q$,
      pg_temp.tid(999), pg_temp.tid(7))),
    ('n_day_1899', pg_catalog.format($q$update app.market_companies set listed_on_origin = 'member',
      listed_on = date '1899-12-31', listed_on_set_by_member_id = %L, listed_on_set_at = now()
      where id = %L$q$, pg_temp.tid(11), pg_temp.tid(7)))
  ) as case_row(label, statement)),
  'a_day_no_origin=market_companies_listed_on_origin_check,'
  || 'b_origin_no_member=market_companies_listed_on_origin_check,'
  || 'c_member_with_page=market_companies_listed_on_origin_check,'
  || 'd_member_no_day_ok=ok,'
  || 'e_news_without_run=market_companies_listed_on_origin_check,'
  || 'f_news_without_day=market_companies_listed_on_origin_check,'
  || 'g_news_with_member=market_companies_listed_on_origin_check,'
  || 'h_news_http=market_companies_listed_on_origin_check,'
  || 'i_news_long_page=market_companies_listed_on_origin_check,'
  || 'j_news_ok=ok,'
  || 'k_unknown_origin=market_companies_listed_on_origin_check,'
  || 'l_set_at_alone=market_companies_listed_on_origin_check,'
  || 'm_unknown_member=market_companies_listed_on_set_by_fkey,'
  || 'n_day_1899=market_companies_listed_on_check',
  'the origin pairs with its day, page, run, Member and time, a Member may say not listed with no day, and the lower bound and both keys hold');
select is(pg_temp.trap(pg_catalog.format($q$do $d$ begin
    insert into app.members (id, email) values (%L, 'sr-gone@example.test');
    update app.market_companies set listed_on_origin = 'member', listed_on_set_by_member_id = %L,
      listed_on_set_at = now() where id = %L;
    delete from app.members where id = %L;
  end $d$$q$, pg_temp.tid(14), pg_temp.tid(14), pg_temp.tid(7), pg_temp.tid(14))),
  'market_companies_listed_on_set_by_fkey',
  'a Member who decided a day cannot be deleted');

-- ---------------------------------------------------------------------------
-- The fingerprint covers the origin and the day
-- ---------------------------------------------------------------------------

select pg_temp.mk(11, 'Sr Kilo Co', 'tracked', null, 0, 0);
select is(pg_temp.q(pg_catalog.format($q$select private.market_signal_input_fingerprint(%L)$q$, pg_temp.tid(11))),
  pg_catalog.md5('0|tracked|||0||||0||||0'),
  'a company with no day, no points, no snapshot and no signal has the digest of its bare inputs: lock version, status, and empty day, origin, count zero, empty time, snapshot, settlement, count zero, empty time, enrichment and its settlement, and count zero');
create function pg_temp.fp(p_company integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select private.market_signal_input_fingerprint(%L)$q$,
    pg_temp.tid(p_company)))
$function$;
create temporary table sr_prints (label text primary key, print text) on commit drop;
grant all on sr_prints to public;
insert into sr_prints values ('before', pg_temp.fp(11));
select is((select print from sr_prints where label = 'before'), pg_temp.fp(11),
  'two reads with nothing changed give one digest');
select is(pg_temp.setl(11, pg_temp.today_text(3), 0, 22) ->> 'outcome', 'set',
  'a Member marks the company listed');
select is(pg_temp.fp(11), pg_catalog.md5('1|tracked|' || pg_temp.today_text(3) || '|member|0||||0||||0'),
  'the digest now holds the day, the origin and the new lock version');
select is((select print from sr_prints where label = 'before') = pg_temp.fp(11), false,
  'so it is not the digest read before the decision');
create function pg_temp.apply_with(p_company integer, p_fingerprint text) returns jsonb
language sql as $function$
  select pg_temp.callj('provena_worker', pg_catalog.format($q$select * from private.apply_market_company_signals(
      %L, %L, %L, 'a5000000-0000-4000-8000-000000000001', %L::jsonb,
      'market-signal-rules-v1',
      %L::jsonb)$q$,
    pg_temp.tid(p_company), p_fingerprint, pg_temp.today(),
    pg_temp.q($q$select private.market_signal_rules_in_force(policy_row)::text
      from private.current_autonomous_sourcing_policy() as policy_row$q$),
    pg_catalog.jsonb_build_object('schemaVersion', 2, 'score', 0, 'liveSignalIds', '[]'::jsonb,
      'rules', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', slot.kind, 'functionKey', slot.function_key, 'state', 'unknown', 'strength', null,
          'occurredOn', null, 'dedupeKey', null, 'evidence', null, 'live', false)
        order by slot.ordinal)
        from (values
          (1, 'stalled_funding', null), (2, 'headcount_shrinking', null),
          (3, 'vesting_cohort', null), (4, 'recent_raise', null), (5, 'hiring_slowdown', null),
          (6, 'function_shrinking', 'sales'), (7, 'function_shrinking', 'engineering'),
          (8, 'function_shrinking', 'product'), (9, 'function_shrinking', 'marketing'),
          (10, 'function_shrinking', 'customer_success'), (11, 'function_shrinking', 'operations'),
          (12, 'function_shrinking', 'finance'), (13, 'function_shrinking', 'people'),
          (14, 'function_shrinking', 'design'), (15, 'function_shrinking', 'legal'),
          (16, 'function_shrinking', 'research'), (17, 'function_shrinking', 'consulting')
        ) as slot (ordinal, kind, function_key)))::text))
$function$;
grant execute on function pg_temp.apply_with(integer, text) to public;
select is(pg_temp.apply_with(11, (select print from sr_prints where label = 'before')) ->> 'outcome',
  'stale', 'an apply whose inputs were read before the Member''s decision is stale');
select is(pg_temp.snap(11), '1|' || pg_temp.today_text(3) || '|member|-|false|true|true',
  'and wrote nothing');
select is(pg_temp.setl(11, pg_temp.today_text(3), 1, 23) ->> 'outcome', 'unchanged',
  'an unchanged request');
select is(pg_temp.fp(11), pg_catalog.md5('1|tracked|' || pg_temp.today_text(3) || '|member|0||||0||||0'),
  'leaves the digest as it was');
select is(pg_temp.setl(11, null, 1, 24) ->> 'outcome', 'cleared', 'a clear');
select is(pg_temp.fp(11), pg_catalog.md5('2|tracked||member|0||||0||||0'),
  'changes it again, with the origin and no day');
select is(pg_temp.pending(11), 'true'::jsonb, 'the clear waits for an evaluation');
select is(pg_temp.apply_with(11, pg_temp.fp(11)) ->> 'outcome', 'applied',
  'an apply that read the inputs after the decision stores its score');
select is(pg_temp.q(pg_catalog.format($q$select (company_row.openness_evaluated_at > company_row.listed_on_set_at)::text
  from app.market_companies as company_row where company_row.id = %L$q$, pg_temp.tid(11))), 'true',
  'and stamps the evaluation after the decision');
select is(pg_temp.pending(11), 'false'::jsonb, 'so the clear no longer waits');

-- ---------------------------------------------------------------------------
-- The news record door's guard follows the origin
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from (values
    ('and company_row.listed_on_origin is null'),
    ('listed_on_origin = ''news''')) as marker(text_value)
  where pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)'::pg_catalog.regprocedure),
    marker.text_value) > 0), 2,
  'the record door writes the news origin and guards on the origin');
select is(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)'::pg_catalog.regprocedure),
    'and company_row.listed_on is null'), 0, 'and no longer guards on the day');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'record_market_news_research'
    and pg_catalog.has_function_privilege('provena_worker', proc_row.oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_web', proc_row.oid, 'EXECUTE')), 1,
  'it is still a worker door and no web door');

select * from finish();
rollback;
