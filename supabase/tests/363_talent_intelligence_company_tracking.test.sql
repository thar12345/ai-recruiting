-- PRO-752. Direct and peer company tracking and the identifiers that link a company across providers.
-- A Member asks to track a company by name or domain, a job asks for a peer company with a daily limit,
-- and a request is matched against stored identifiers before a paid Exa lookup confirms it. Every story
-- the database can see is below: the catalogue, the checks, the domain rule, the backfill, the trigger,
-- the doors for a Member and for a job, the fenced lookup, stopping a tracking, dormancy and the
-- identifier conflicts. The suite makes no provider call: the lookup's answer is what the test hands the
-- record door.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with
-- it. The days the dormancy pass settles are fresh dates far from any other suite.
begin;
select plan(383);

create temporary table tc_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into tc_objects (signature, runtime_role, volatility) values
  ('private.market_company_identifier_value_is_valid(text, text)', null, 'i'),
  ('private.attach_market_company_identifier(uuid, text, text, text, uuid)', null, 'v'),
  ('private.sync_market_company_identifiers()', null, 'v'),
  ('private.backfill_market_company_identifiers()', null, 'v'),
  ('private.interrupt_market_tracking_request(uuid)', null, 'v'),
  ('private.end_market_tracking_job(uuid, text)', null, 'v'),
  ('private.queue_market_tracking_request(uuid, uuid)', null, 'v'),
  ('private.market_tracking_request_json(app.market_tracking_requests)', null, 's'),
  ('private.request_market_company_tracking(uuid, uuid, text, text, uuid, uuid)', 'provena_web', 'v'),
  ('private.untrack_market_company_by_member(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web', 'v'),
  ('private.load_market_tracking_request(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.load_market_company_identifier_conflicts(uuid, uuid)', 'provena_web', 's'),
  ('private.resolve_market_company_identifier_conflict(uuid, uuid, uuid, text, bigint, uuid)',
    'provena_web', 'v'),
  ('private.request_market_company_peer_tracking(text, text, text, text, uuid)', 'provena_worker', 'v'),
  ('private.find_market_company_by_identifier(text, text)', 'provena_worker', 's'),
  ('private.claim_market_tracking_request(uuid)', 'provena_worker', 'v'),
  ('private.begin_market_tracking_lookup(uuid, uuid, text)', 'provena_worker', 'v'),
  ('private.record_market_tracking_lookup(uuid, uuid, text, text, text, text, bigint, boolean, text, boolean)',
    'provena_worker', 'v'),
  ('private.fail_market_tracking_request(uuid, uuid, text, boolean)', 'provena_worker', 'v'),
  ('private.dead_letter_market_tracking_request(uuid)', 'provena_worker', 'v');
grant select on tc_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129071357'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from tc_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  20, 'the eight helpers and the twelve doors exist');
select has_function('private', 'request_market_company_tracking',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'uuid'], 'the Member request door exists');
select has_function('private', 'untrack_market_company_by_member',
  array['uuid', 'uuid', 'uuid', 'bigint', 'uuid', 'uuid'], 'the untrack door exists');
select has_function('private', 'load_market_tracking_request', array['uuid', 'uuid', 'uuid'],
  'the request read door exists');
select has_function('private', 'load_market_company_identifier_conflicts', array['uuid', 'uuid'],
  'the conflict list door exists');
select has_function('private', 'resolve_market_company_identifier_conflict',
  array['uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid'], 'the conflict resolve door exists');
select has_function('private', 'request_market_company_peer_tracking',
  array['text', 'text', 'text', 'text', 'uuid'], 'the peer door exists');
select has_function('private', 'find_market_company_by_identifier', array['text', 'text'],
  'the find door exists');
select has_function('private', 'claim_market_tracking_request', array['uuid'],
  'the claim door exists');
select has_function('private', 'begin_market_tracking_lookup', array['uuid', 'uuid', 'text'],
  'the begin door exists');
select has_function('private', 'record_market_tracking_lookup',
  array['uuid', 'uuid', 'text', 'text', 'text', 'text', 'bigint', 'boolean', 'text', 'boolean'],
  'the record door exists');
select has_function('private', 'fail_market_tracking_request', array['uuid', 'uuid', 'text', 'boolean'],
  'the fail door exists');
select has_function('private', 'dead_letter_market_tracking_request', array['uuid'],
  'the dead-letter door exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join tc_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'attach_market_company_identifier:v:true:true,backfill_market_company_identifiers:v:true:true,'
  || 'begin_market_tracking_lookup:v:true:true,claim_market_tracking_request:v:true:true,'
  || 'dead_letter_market_tracking_request:v:true:true,end_market_tracking_job:v:true:true,'
  || 'fail_market_tracking_request:v:true:true,find_market_company_by_identifier:s:true:true,'
  || 'interrupt_market_tracking_request:v:true:true,load_market_company_identifier_conflicts:s:true:true,'
  || 'load_market_tracking_request:s:true:true,market_company_identifier_value_is_valid:i:true:true,'
  || 'market_tracking_request_json:s:true:true,queue_market_tracking_request:v:true:true,'
  || 'record_market_tracking_lookup:v:true:true,request_market_company_peer_tracking:v:true:true,'
  || 'request_market_company_tracking:v:true:true,resolve_market_company_identifier_conflict:v:true:true,'
  || 'sync_market_company_identifiers:v:true:true,untrack_market_company_by_member:v:true:true',
  'the find door and the three loads are stable, the rest volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from tc_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the named runtime runs each door, and no role runs a helper or the trigger function');
select function_privs_are('private', 'request_market_company_tracking',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can ask to track a company');
select function_privs_are('private', 'request_market_company_tracking',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot ask as a Member');
select function_privs_are('private', 'request_market_company_peer_tracking',
  array['text', 'text', 'text', 'text', 'uuid'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can ask for a peer');
select function_privs_are('private', 'request_market_company_peer_tracking',
  array['text', 'text', 'text', 'text', 'uuid'], 'provena_web', array[]::text[],
  'the web runtime cannot ask for a peer');
select function_privs_are('private', 'record_market_tracking_lookup',
  array['uuid', 'uuid', 'text', 'text', 'text', 'text', 'bigint', 'boolean', 'text', 'boolean'],
  'authenticated', array[]::text[], 'the browser role cannot record a lookup');
select function_privs_are('private', 'attach_market_company_identifier',
  array['uuid', 'text', 'text', 'text', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot attach an identifier directly');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-752.%'),
  20, 'twenty functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('track_market_company', 'settle_market_company_tracking',
      'talent_intelligence_policy_limits', 'talent_intelligence_spend_purpose_is_known')
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-752%'),
  4, 'the four replaced bodies say what this ticket changed');

-- ---------------------------------------------------------------------------
-- The three tables
-- ---------------------------------------------------------------------------

create temporary table tc_tables (name text primary key) on commit drop;
insert into tc_tables (name) values ('market_company_identifier_conflicts'),
  ('market_company_identifiers'), ('market_tracking_requests');
grant select on tc_tables to public;

select is((select pg_catalog.count(*)::integer from tc_tables as table_row
  join pg_catalog.pg_class as class_row
    on class_row.oid = pg_catalog.to_regclass('app.' || table_row.name)
  where class_row.relrowsecurity), 3, 'row level security is on for all three');
select is((select pg_catalog.string_agg(policy_row.polname || ':' || policy_row.polcmd::text
    || ':' || policy_row.polroles::regrole[]::text, ',' order by policy_row.polname)
  from pg_catalog.pg_policy as policy_row
  where policy_row.polrelid in (select pg_catalog.to_regclass('app.' || name) from tc_tables)),
  'backup_select:r:{provena_backup},backup_select:r:{provena_backup},backup_select:r:{provena_backup}',
  'each has the one policy that lets the backup role read');
select is((select pg_catalog.count(*)::integer
  from tc_tables as table_row
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
    ('TRIGGER')) as privilege_name(privilege)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
    privilege_name.privilege)),
  0, 'the runtime roles hold no privilege on them');
select is((select pg_catalog.string_agg(role_name || ':' || privilege, ',' order by role_name, privilege)
  from (values ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public'), ('provena_backup')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
      ('TRIGGER')) as privilege_name(privilege)
  cross join tc_tables as table_row
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
      privilege_name.privilege)),
  'provena_backup:SELECT,provena_backup:SELECT,provena_backup:SELECT',
  'only the backup role has a table privilege, and only to read');
select is((select pg_catalog.count(*)::integer from tc_tables as table_row
  where pg_catalog.obj_description(pg_catalog.to_regclass('app.' || table_row.name), 'pg_class')
    like 'PRO-752.%'), 3, 'each table carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  join tc_tables as table_row on attribute_row.attrelid = pg_catalog.to_regclass('app.' || table_row.name)
  where attribute_row.attnum > 0 and not attribute_row.attisdropped
    and pg_catalog.col_description(attribute_row.attrelid, attribute_row.attnum) is null
    and attribute_row.attname not in ('id', 'created_at', 'updated_at', 'lock_version',
      'market_company_id', 'kind', 'value', 'name', 'domain', 'status', 'idempotency_key',
      'correlation_id', 'job_run_id', 'reservation_id', 'market_company_id', 'settled_at',
      'resolved_at', 'resolved_by_member_id', 'claimant_market_company_id')),
  0, 'every column that is not self-evident has a comment');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select pg_catalog.to_regclass('app.' || name) from tc_tables)
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'c'), 5,
  'five foreign keys cascade with their market company or request');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (select pg_catalog.to_regclass('app.' || name) from tc_tables)
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 4,
  'and the four that reach a Member, a job or a reservation restrict');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer from (
    select conname::text as name from pg_catalog.pg_constraint
      where conrelid in (select pg_catalog.to_regclass('app.' || name) from tc_tables)
        or conname in ('market_companies_entry_reason_check', 'market_companies_tracked_by_member_fkey',
          'market_companies_member_tracking_check', 'job_runs_market_tracking_request_shape_check',
          'talent_intelligence_policy_versions_lookup_reserve_check',
          'talent_intelligence_policy_versions_peer_limit_check')
    union all select indexname::text from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in (select name from tc_tables)
    union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      join tc_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select name from tc_tables
    union all select 'market_companies_identifiers_sync') as named) < 63, true,
  'every identifier this change adds is under the 63 character cut');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.market_companies'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  1, 'the market company table has one trigger');
select is((select trigger_row.tgname || ':' || trigger_row.tgenabled::text || ':'
    || (trigger_row.tgconstraint = 0)::text || ':'
    || ((trigger_row.tgtype & 1) = 1)::text || ':' || ((trigger_row.tgtype & 2) = 0)::text
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.market_companies'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'market_companies_identifiers_sync:O:true:true:true',
  'it is an enabled, ordinary, per-row, after trigger, so a restore suspends it');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036301'),
  ('00000000-0000-4000-8000-000000036302'),
  ('00000000-0000-4000-8000-000000036303');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000363' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
create function pg_temp.au(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000003630' || p_n::text)::uuid
$function$;
create function pg_temp.kid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000363' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.au(integer), pg_temp.kid(integer) to public;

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
create function pg_temp.r(p_role text, p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.r(text, text),
  pg_temp.trap(text) to public;

create function pg_temp.today() returns date language sql stable as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
grant execute on function pg_temp.today() to public;

-- The id of a market company by its Exa id, and what it holds: identifiers, row state and counts.
create function pg_temp.mc(p_exa text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.id::text
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa))::uuid
$function$;
create function pg_temp.idents(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      identifier_row.kind || '=' || identifier_row.value || '/' || identifier_row.source, ','
      order by identifier_row.kind collate "C", identifier_row.value collate "C")
    from app.market_company_identifiers as identifier_row
    join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
    where company_row.exa_company_id = %L$q$, p_exa)), '-')
$function$;
create function pg_temp.mrow(p_exa text) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select company_row.tracking_status || ':'
      || company_row.entry_reason || ':' || coalesce(company_row.quiet_since::text, '-') || ':'
      || coalesce((select 'm' || pg_catalog.right(company_row.tracked_by_member_id::text, 2)), '-')
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa)),
    'none')
$function$;
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
-- A market company written as a Role or a later signal would write it.
create function pg_temp.track(p_exa text, p_name text, p_domain text,
  p_reason text default 'role_target') returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result.outcome
    from private.track_market_company(%L, %L, %L, %L) as result$q$,
    p_exa, p_name, p_domain, p_reason))
$function$;
-- The conflicts whose holder's Exa id starts with a prefix, as kind:status:source:holder>claimant lines.
create function pg_temp.conflicts(p_prefix text default 'exa-363-') returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      conflict_row.kind || ':' || conflict_row.status || ':' || conflict_row.source || ':'
        || holder_row.exa_company_id || '>' || claimant_row.exa_company_id,
      ',' order by holder_row.exa_company_id collate "C", claimant_row.exa_company_id collate "C",
        conflict_row.kind)
    from app.market_company_identifier_conflicts as conflict_row
    join app.market_companies as holder_row on holder_row.id = conflict_row.holder_market_company_id
    join app.market_companies as claimant_row
      on claimant_row.id = conflict_row.claimant_market_company_id
    where holder_row.exa_company_id like %L$q$, p_prefix || '%')), '-')
$function$;
grant execute on function pg_temp.mc(text), pg_temp.idents(text), pg_temp.mrow(text),
  pg_temp.n(text), pg_temp.track(text, text, text, text), pg_temp.conflicts(text) to public;

-- The Member request door as the web runtime: outcome, request status, replay and whether a company
-- answered, as one line.
create function pg_temp.mreq(p_name text, p_domain text, p_key uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1), p_corr uuid default pg_temp.tid(91)) returns text
language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.request_status, '-') || '|' || door.was_replayed::text
      || '|' || (door.market_company_id is not null)::text
    from private.request_market_company_tracking(%L, %L, %L, %L, %L, %L) as door$q$,
    p_actor, p_auth, p_name, p_domain, p_key, p_corr))
$function$;
-- The id of a Member's request by the key they sent, and of a peer's by its key.
create function pg_temp.mrid(p_key uuid, p_member integer default 11) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.id::text
    from app.market_tracking_requests as request_row
    where request_row.idempotency_key = %L$q$,
    'member:' || pg_temp.tid(p_member)::text || ':' || p_key::text))::uuid
$function$;
create function pg_temp.prid(p_key text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.id::text
    from app.market_tracking_requests as request_row
    where request_row.idempotency_key = %L$q$, 'peer:' || p_key))::uuid
$function$;
create function pg_temp.job_of(p_request uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.job_run_id::text
    from app.market_tracking_requests as request_row where request_row.id = %L$q$, p_request))::uuid
$function$;
-- A request's state, as one line: status, code, queued, attempts, company, tracker of that company.
create function pg_temp.rq(p_request uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.status || ':'
      || coalesce(request_row.result_code, '-') || ':' || request_row.lookup_queued::text || ':'
      || request_row.lookup_attempts::text || ':'
      || coalesce(request_row.crust_linked::text, '-') || ':'
      || coalesce(request_row.cost_micro_usd::text, '-') || ':'
      || coalesce(request_row.cost_reported::text, '-') || ':'
      || coalesce(company_row.exa_company_id, '-') || ':' || coalesce(company_row.entry_reason, '-')
    from app.market_tracking_requests as request_row
    left join app.market_companies as company_row on company_row.id = request_row.market_company_id
    where request_row.id = %L$q$, p_request))
$function$;
create function pg_temp.jb(p_job uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':' || coalesce(job_row.error_code, '-')
      || ':' || (job_row.claim_token is not null)::text
    from app.job_runs as job_row where job_row.id = %L$q$, p_job))
$function$;
grant execute on function pg_temp.mreq(text, text, uuid, uuid, uuid, uuid), pg_temp.mrid(uuid, integer),
  pg_temp.prid(text), pg_temp.job_of(uuid), pg_temp.rq(uuid), pg_temp.jb(uuid) to public;

-- The peer door as the worker runtime: outcome, replay and whether a company answered.
create function pg_temp.preq(p_key text, p_name text, p_domain text default null,
  p_crust text default null, p_corr uuid default pg_temp.tid(92)) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || door.was_replayed::text || '|' || (door.market_company_id is not null)::text
    from private.request_market_company_peer_tracking(%L, %L, %L, %L, %L) as door$q$,
    p_key, p_name, p_domain, p_crust, p_corr))
$function$;
create function pg_temp.find(p_kind text, p_value text) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.exa_company_id, '-') || '|'
      || coalesce(door.tracking_status, '-')
    from private.find_market_company_by_identifier(%L, %L) as door$q$, p_kind, p_value))
$function$;
-- The policy's current version and the save door as the Member, to set the peer limit.
create function pg_temp.policy_version() returns integer language sql as $function$
  select pg_temp.q($q$select policy_row.version_number::text
    from private.current_talent_intelligence_policy() as policy_row$q$)::integer
$function$;
create function pg_temp.set_limit(p_limit integer) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome from private.save_talent_intelligence_policy(%L, %L, %L,
      jsonb_build_object('peer_tracking_daily_limit', %s), %L, %L) as door$q$,
    pg_temp.tid(11), pg_temp.au(1), pg_temp.policy_version(), p_limit,
    'set the peer limit for the tracking suite', pg_temp.tid(93)))
$function$;
grant execute on function pg_temp.preq(text, text, text, text, uuid), pg_temp.find(text, text),
  pg_temp.policy_version(), pg_temp.set_limit(integer) to public;

-- The job doors as the worker runtime. The claim stores its token, because the token never leaves
-- the worker's step.
create temporary table tc_tokens (seq serial primary key, job_id uuid not null, token uuid not null)
  on commit drop;
grant select, insert on tc_tokens to public;
grant usage on sequence tc_tokens_seq_seq to public;
create function pg_temp.tok(p_job uuid) returns uuid language sql as $function$
  select token from tc_tokens where job_id = p_job order by seq desc limit 1
$function$;
create function pg_temp.clm(p_job uuid) returns text language plpgsql as $function$
declare door_line text; parts text[];
begin
  door_line := pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.claim_token::text, '-') || '|'
      || coalesce(door.entry_reason, '-') || '|' || coalesce(door.name, '-') || '|'
      || coalesce(door.domain, '-') || '|' || coalesce(door.query_text, '-') || '|'
      || coalesce(door.final_attempt::text, '-')
    from private.claim_market_tracking_request(%L) as door$q$, p_job));
  parts := pg_catalog.string_to_array(door_line, '|');
  if parts[2] <> '-' then
    insert into tc_tokens (job_id, token) values (p_job, parts[2]::uuid);
  end if;
  return parts[1] || '|' || parts[3] || '|' || parts[4] || '|' || parts[5] || '|' || parts[6]
    || '|' || parts[7];
end
$function$;
create function pg_temp.bgn(p_job uuid, p_skip text default null, p_token uuid default null)
returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome from private.begin_market_tracking_lookup(%L, %L, %L) as door$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_skip))
$function$;
create function pg_temp.rec(p_job uuid, p_outcome text, p_exa text default null,
  p_name text default null, p_domain text default null, p_cost bigint default 7000,
  p_reported boolean default true, p_error text default null, p_final boolean default false)
returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.request_status, '-') || '|'
      || (door.market_company_id is not null)::text
    from private.record_market_tracking_lookup(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L) as door$q$,
    p_job, pg_temp.tok(p_job), p_outcome, p_exa, p_name, p_domain, p_cost, p_reported, p_error,
    p_final))
$function$;
create function pg_temp.fl(p_job uuid, p_code text, p_release boolean default false,
  p_token uuid default null) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome from private.fail_market_tracking_request(%L, %L, %L, %L) as door$q$,
    p_job, coalesce(p_token, pg_temp.tok(p_job)), p_code, p_release))
$function$;
create function pg_temp.dl(p_job uuid) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || (door.retry_at is not null)::text
    from private.dead_letter_market_tracking_request(%L) as door$q$, p_job))
$function$;
-- A reservation of a request, as one line: key attempt, purpose, reserved, status, settled, reported.
create function pg_temp.resv(p_request uuid, p_attempt integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select reservation_row.purpose || ':'
      || reservation_row.reserved_micro_usd::text || ':' || reservation_row.status || ':'
      || coalesce(reservation_row.settled_micro_usd::text, '-') || ':'
      || coalesce(reservation_row.cost_reported::text, '-')
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = %L$q$,
    'market-tracking-lookup:' || p_request::text || ':' || p_attempt::text)), 'none')
$function$;
grant execute on function pg_temp.tok(uuid), pg_temp.clm(uuid), pg_temp.bgn(uuid, text, uuid),
  pg_temp.rec(uuid, text, text, text, text, bigint, boolean, text, boolean),
  pg_temp.fl(uuid, text, boolean, uuid), pg_temp.dl(uuid), pg_temp.resv(uuid, integer) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: three Members
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.au(1), 'tc-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), pg_temp.au(2), 'tc-revoked@example.test', 'Revoked Member', 'revoked',
    pg_catalog.now()),
  (pg_temp.tid(13), pg_temp.au(3), 'tc-second@example.test', 'Second Member', 'active', null);
reset role;

-- The helper functions of the migration, called as the table owner: no runtime or login holds EXECUTE.
create function pg_temp.purpose_known(p_purpose text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select private.talent_intelligence_spend_purpose_is_known(%L)::text', p_purpose))
$function$;
create function pg_temp.dkey(p_value text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select private.autonomous_sourcing_company_domain_key(%L)', p_value))
$function$;
create function pg_temp.employer(p_domain text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select private.is_employer_identity_domain(%L)::text', p_domain))
$function$;
create function pg_temp.vvalid(p_kind text, p_value text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select private.market_company_identifier_value_is_valid(%L, %L)::text', p_kind, p_value))
$function$;
grant execute on function pg_temp.purpose_known(text), pg_temp.dkey(text), pg_temp.employer(text),
  pg_temp.vvalid(text, text) to public;

-- ---------------------------------------------------------------------------
-- Checks: each one refuses what it names
-- ---------------------------------------------------------------------------

select is(pg_temp.track('exa-363-chk', 'Check Co', 'chk363.example.test'), 'tracked',
  'a company to check against is tracked');
select is(pg_temp.track('exa-363-chk2', 'Check Co Two', null), 'tracked',
  'and a second one without a domain');

create function pg_temp.ident_trap(p_kind text, p_value text, p_exa text default 'exa-363-chk')
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_company_identifiers
    (market_company_id, kind, value, source) values (%L, %L, %L, 'repair')$q$,
    pg_temp.mc(p_exa), p_kind, p_value))
$function$;
grant execute on function pg_temp.ident_trap(text, text, text) to public;

select is(pg_temp.ident_trap('name', 'Check Co'), 'market_company_identifiers_kind_check',
  'a name is not an identifier kind');
select is(pg_temp.ident_trap('domain', 'WWW.Acme.com'), 'market_company_identifiers_value_check',
  'a domain with capitals and www is refused');
select is(pg_temp.ident_trap('domain', 'https://acme.com'), 'market_company_identifiers_value_check',
  'a domain with a scheme is refused');
select is(pg_temp.ident_trap('domain', 'bit.ly'), 'market_company_identifiers_value_check',
  'a link shortener is no employer domain');
select is(pg_temp.ident_trap('crust_id', 'crust-363-ok', 'exa-363-chk2'), 'ok',
  'a company without a Crustdata id may take one');
select is(pg_temp.ident_trap('exa_id', ''), 'market_company_identifiers_value_check',
  'an empty Exa id is refused');
select is(pg_temp.ident_trap('crust_id', pg_catalog.repeat('9', 65)),
  'market_company_identifiers_value_check', 'a 65 character Crustdata id is refused');
select is(pg_temp.ident_trap('crust_id', pg_catalog.repeat('9', 64)), 'ok',
  'and a 64 character one is accepted');
select is(pg_temp.ident_trap('crust_id', 'crust-1'), 'ok',
  'a fixture id that is no number is accepted: the column holds what the market row holds');
select is(pg_temp.ident_trap('exa_id', 'exa-363-chk', 'exa-363-chk2'),
  'market_company_identifiers_kind_value_key', 'an identifier belongs to one company');
select is(pg_temp.ident_trap('exa_id', 'another-exa'), 'market_company_identifiers_one_exa_key',
  'a company has one Exa id');
select is(pg_temp.ident_trap('domain', 'chk363.example.test', 'exa-363-chk2'),
  'market_company_identifiers_kind_value_key', 'a domain belongs to one company');

create function pg_temp.conflict_trap(p_extra text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_company_identifier_conflicts
    (kind, value, holder_market_company_id, claimant_market_company_id, source %s$q$,
    p_extra))
$function$;
grant execute on function pg_temp.conflict_trap(text) to public;

select is(pg_temp.conflict_trap(pg_catalog.format($q$) values ('domain', 'x363.example.test', %L, %L,
    'repair')$q$, pg_temp.mc('exa-363-chk'), pg_temp.mc('exa-363-chk2'))), 'ok',
  'a conflict between two companies is accepted');
select is(pg_temp.conflict_trap(pg_catalog.format($q$) values ('domain', 'x363.example.test', %L, %L,
    'repair')$q$, pg_temp.mc('exa-363-chk'), pg_temp.mc('exa-363-chk'))),
  'market_company_identifier_conflicts_parties_check', 'a company cannot conflict with itself');
select is(pg_temp.conflict_trap(pg_catalog.format($q$, status) values ('domain', 'x363.example.test',
    %L, %L, 'repair', 'resolved')$q$, pg_temp.mc('exa-363-chk'), pg_temp.mc('exa-363-chk2'))),
  'market_company_identifier_conflicts_resolution_check',
  'a resolved conflict needs its resolution, resolver and time');
select is(pg_temp.conflict_trap(pg_catalog.format($q$, resolved_by_member_id) values ('domain',
    'x363.example.test', %L, %L, 'repair', %L)$q$, pg_temp.mc('exa-363-chk'),
    pg_temp.mc('exa-363-chk2'), pg_temp.tid(11))),
  'market_company_identifier_conflicts_resolution_check', 'and an open one has none of them');
select is(pg_temp.conflict_trap(pg_catalog.format($q$, status, resolution, resolved_by_member_id,
    resolved_at) values ('exa_id', 'x363', %L, %L, 'repair', 'resolved', 'moved_to_claimant', %L,
    pg_catalog.now())$q$, pg_temp.mc('exa-363-chk'), pg_temp.mc('exa-363-chk2'), pg_temp.tid(11))),
  'market_company_identifier_conflicts_move_check', 'an Exa id is never moved');
select is(pg_temp.conflict_trap(pg_catalog.format($q$, status, resolution, resolved_by_member_id,
    resolved_at) values ('domain', 'x363.example.test', %L, %L, 'repair', 'resolved',
    'moved_to_claimant', %L, pg_catalog.now())$q$, pg_temp.mc('exa-363-chk'),
    pg_temp.mc('exa-363-chk2'), pg_temp.tid(11))),
  'ok', 'a domain may be');
select is(pg_temp.conflict_trap(pg_catalog.format($q$) values ('domain', 'x363.example.test', %L, %L,
    'member')$q$, pg_temp.mc('exa-363-chk'), pg_temp.mc('exa-363-chk2'))),
  'market_company_identifier_conflicts_source_check', 'a conflict is first seen by one of four sources');

create function pg_temp.request_trap(p_columns text, p_values text) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.market_tracking_requests
    (idempotency_key, correlation_id, lookup_queued, %s) values ('trap-363', %L, false, %s)$q$,
    p_columns, pg_temp.tid(90), p_values))
$function$;
grant execute on function pg_temp.request_trap(text, text) to public;

select is(pg_temp.request_trap('entry_reason, requested_by_member_id, name',
    pg_catalog.format($q$'member', %L, 'N'$q$, pg_temp.tid(11))), 'ok',
  'a Member request is accepted');
select is(pg_temp.request_trap('entry_reason, name', $q$'member', 'N'$q$),
  'market_tracking_requests_requester_check', 'a Member request needs its Member');
select is(pg_temp.request_trap('entry_reason, requested_by_member_id, name',
    pg_catalog.format($q$'peer', %L, 'N'$q$, pg_temp.tid(11))),
  'market_tracking_requests_requester_check', 'and a peer request has none');
select is(pg_temp.request_trap('entry_reason, requested_by_member_id, name, crust_company_id',
    pg_catalog.format($q$'member', %L, 'N', '123'$q$, pg_temp.tid(11))),
  'market_tracking_requests_subject_check', 'a Crustdata id belongs to a peer request');
select is(pg_temp.request_trap('entry_reason, requested_by_member_id',
    pg_catalog.format($q$'member', %L$q$, pg_temp.tid(11))),
  'market_tracking_requests_subject_check', 'a request needs a name or a domain');
select is(pg_temp.request_trap('entry_reason, domain', $q$'peer', 'acme.example.test'$q$),
  'market_tracking_requests_subject_check', 'a peer request needs its name');
select is(pg_temp.request_trap('entry_reason, requested_by_member_id, domain',
    pg_catalog.format($q$'member', %L, 'WWW.Acme.com'$q$, pg_temp.tid(11))),
  'market_tracking_requests_domain_check', 'its domain is canonical');
select is(pg_temp.request_trap('entry_reason, name, crust_company_id',
    $q$'peer', 'N', '0123'$q$), 'market_tracking_requests_crust_check',
  'a Crustdata id has no leading zero');
select is(pg_temp.request_trap('entry_reason, name, status, result_code',
    $q$'peer', 'N', 'pending', 'confirmed'$q$), 'market_tracking_requests_result_check',
  'a pending request has no result');
select is(pg_temp.request_trap('entry_reason, name, status, result_code, settled_at',
    $q$'peer', 'N', 'not_confirmed', 'confirmed', pg_catalog.now()$q$),
  'market_tracking_requests_result_check', 'a status allows only its own result codes');
select is(pg_temp.request_trap('entry_reason, name, status, result_code',
    $q$'peer', 'N', 'failed', 'provider_failed'$q$), 'market_tracking_requests_result_check',
  'and an ended request has its settle time');
select is(pg_temp.request_trap('entry_reason, name, status, result_code, settled_at',
    $q$'peer', 'N', 'tracked', 'confirmed', pg_catalog.now()$q$),
  'market_tracking_requests_tracked_check', 'a tracked request names its company');
select is(pg_temp.request_trap('entry_reason, name, status',
    $q$'peer', 'N', 'dispatching'$q$), 'market_tracking_requests_dispatching_check',
  'a dispatching request holds a reservation');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_tracking_requests
    (idempotency_key, correlation_id, lookup_queued, entry_reason, name)
    values ('trap-363', %L, true, 'peer', 'N')$q$, pg_temp.tid(90))),
  'market_tracking_requests_queue_check', 'a queued lookup has its job');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.market_tracking_requests
    (idempotency_key, correlation_id, lookup_queued, entry_reason, name)
    values ('', %L, false, 'peer', 'N')$q$, pg_temp.tid(90))),
  'market_tracking_requests_key_check', 'a request key is not empty');
select is(pg_temp.trap($q$insert into app.job_runs (job_type, workload_lane, subject_type, subject_id,
    attempt_number, idempotency_key, input_json, correlation_id)
  values ('track-market-company-v1', 'bulk', 'market_tracking_request', gen_random_uuid(), 1,
    'trap-363', '{}'::jsonb, gen_random_uuid())$q$),
  'job_runs_market_tracking_request_shape_check', 'a tracking job is interactive and has its event');
select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason)
  values ('exa-363-er', 'Entry Co', 'member')$q$), 'ok',
  'a market company may enter as member');
select is(pg_temp.trap($q$insert into app.market_companies (exa_company_id, name, entry_reason)
  values ('exa-363-er', 'Entry Co', 'other')$q$), 'market_companies_entry_reason_check',
  'and still not as anything else');
select is(pg_temp.trap(pg_catalog.format($q$update app.market_companies
  set tracked_by_member_id = %L where exa_company_id = 'exa-363-chk'$q$, pg_temp.tid(11))),
  'market_companies_member_tracking_check', 'a tracker has its day');
select is(pg_temp.trap(pg_catalog.format($q$update app.market_companies
  set tracked_by_member_id = %L, tracked_by_member_at = pg_catalog.now()
  where exa_company_id = 'exa-363-chk'$q$, pg_temp.tid(11))), 'ok', 'and both together are accepted');

create function pg_temp.policy_trap(p_column text, p_value integer) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.talent_intelligence_policy_versions
    (version_number, origin, %I) values (990, 'migration', %s)$q$, p_column, p_value))
$function$;
grant execute on function pg_temp.policy_trap(text, integer) to public;
select is(pg_temp.policy_trap('peer_tracking_daily_limit', 0) || ',' ||
    pg_temp.policy_trap('peer_tracking_daily_limit', 1000) || ',' ||
    pg_temp.policy_trap('peer_tracking_daily_limit', 1001),
  'ok,ok,talent_intelligence_policy_versions_peer_limit_check',
  'the peer limit is held to 0 through 1000 by its column');
select is(pg_temp.policy_trap('company_lookup_reserve_micro_usd', 0) || ',' ||
    pg_temp.policy_trap('company_lookup_reserve_micro_usd', 1) || ',' ||
    pg_temp.policy_trap('company_lookup_reserve_micro_usd', 1000000) || ',' ||
    pg_temp.policy_trap('company_lookup_reserve_micro_usd', 1000001),
  'talent_intelligence_policy_versions_lookup_reserve_check,ok,ok,'
  || 'talent_intelligence_policy_versions_lookup_reserve_check',
  'the lookup reserve is held to 1 through 1000000 by its column');
select is((select pg_catalog.string_agg(key_row.purpose || ':'
    || pg_temp.purpose_known(key_row.purpose), ',' order by key_row.purpose)
  from (values ('company_lookup'), ('company_enrichment'), ('role_study'), ('profile_refresh'),
    ('company_lookups')) as key_row(purpose)),
  'company_enrichment:true,company_lookup:true,company_lookups:false,profile_refresh:true,role_study:true',
  'the lookup is a spend purpose and the list stays closed');

-- ---------------------------------------------------------------------------
-- The domain rule: the vectors of the domain package's own test
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(vector.value || '=>' || coalesce(
      case when pg_temp.dkey(vector.value) is not null
        and pg_temp.employer(pg_temp.dkey(vector.value)) = 'true'
      then pg_temp.dkey(vector.value) end, '-'), ' ; ' order by vector.ordinal)
  from (values (1, 'Acme.COM'), (2, 'https://www.acme.com/careers'), (3, 'acme.com.'),
    (4, 'www.www.acme.com'), (5, 'eu.acme.com'), (6, 'acme.co.uk'), (7, 'localhost'),
    (8, '10.0.0.1'), (9, 'bit.ly'), (10, 'careers.linkedin.com'), (11, 'linkedin.com'))
    as vector(ordinal, value)),
  'Acme.COM=>acme.com ; https://www.acme.com/careers=>acme.com ; acme.com.=>acme.com ; '
  || 'www.www.acme.com=>- ; eu.acme.com=>eu.acme.com ; acme.co.uk=>acme.co.uk ; localhost=>- ; '
  || '10.0.0.1=>- ; bit.ly=>- ; careers.linkedin.com=>- ; linkedin.com=>linkedin.com',
  'the domain key and the employer rule give the domain package''s answers: exact hosts, never reduced');
select is((select pg_catalog.string_agg(vector.value || ':'
    || pg_temp.vvalid('domain', vector.value), ',' order by vector.value collate "C")
  from (values ('acme.com'), ('eu.acme.com'), ('Acme.com'), ('www.acme.com'), ('bit.ly'), ('')) as vector(value)),
  ':false,Acme.com:false,acme.com:true,bit.ly:false,eu.acme.com:true,www.acme.com:false',
  'a stored domain is exactly the canonical host');

-- ---------------------------------------------------------------------------
-- Backfill: the oldest holder of a domain keeps it and the rest are conflicts
-- ---------------------------------------------------------------------------

select pg_temp.x($q$alter table app.market_companies disable trigger market_companies_identifiers_sync$q$);
select pg_temp.x($q$insert into app.market_companies
    (exa_company_id, name, domain, crust_company_id, crust_match_confidence, entry_reason,
      created_at) values
  ('exa-363-bf1', 'Backfill One', 'Acme363.com', 'crust-363-1', 0.9, 'role_target', '2026-01-01 00:00:00+00'),
  ('exa-363-bf2', 'Backfill Two', 'acme363.com', null, null, 'role_target', '2026-01-02 00:00:00+00'),
  ('exa-363-bf3', 'Backfill Three', 'bit.ly', null, null, 'role_target', '2026-01-03 00:00:00+00'),
  ('exa-363-bf4', 'Backfill Four', null, null, null, 'peer', '2026-01-04 00:00:00+00')$q$);
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where company_row.exa_company_id like 'exa-363-bf%'$q$), 0,
  'with the trigger off, the four companies have no identifier');
select is(pg_temp.q('select private.backfill_market_company_identifiers()::text'), '6',
  'the backfill attaches four Exa ids, one Crustdata id and one domain');
select is(pg_temp.idents('exa-363-bf1'),
  'crust_id=crust-363-1/backfill,domain=acme363.com/backfill,exa_id=exa-363-bf1/backfill',
  'the oldest company holds the shared domain, lower-cased');
select is(pg_temp.idents('exa-363-bf2') || ' ' || pg_temp.idents('exa-363-bf3') || ' '
    || pg_temp.idents('exa-363-bf4'),
  'exa_id=exa-363-bf2/backfill exa_id=exa-363-bf3/backfill exa_id=exa-363-bf4/backfill',
  'the younger one holds none, a shortener is no identifier, and the last has nothing but its Exa id');
select is(pg_temp.conflicts('exa-363-bf'), 'domain:open:backfill:exa-363-bf1>exa-363-bf2',
  'one open conflict names the younger company as claimant');
select is(pg_temp.q('select private.backfill_market_company_identifiers()::text'), '0',
  'a second backfill attaches nothing');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifier_conflicts
  where kind = 'domain' and value = 'acme363.com'$q$), 1, 'and records no second conflict');
select pg_temp.x($q$alter table app.market_companies enable trigger market_companies_identifiers_sync$q$);

-- ---------------------------------------------------------------------------
-- The trigger keeps the identifiers in step with the company row
-- ---------------------------------------------------------------------------

select is(pg_temp.track('exa-363-t1', 'Trigger One', 'T1.Trigger363.example.test'), 'tracked',
  'a company is tracked');
select is(pg_temp.idents('exa-363-t1'),
  'domain=t1.trigger363.example.test/market_row,exa_id=exa-363-t1/market_row',
  'the insert attaches its Exa id and its domain, normalised');
select pg_temp.x($q$update app.market_companies set crust_company_id = 'crust-363-t1',
  crust_match_confidence = 0.9 where exa_company_id = 'exa-363-t1'$q$);
select is(pg_temp.idents('exa-363-t1'),
  'crust_id=crust-363-t1/market_row,domain=t1.trigger363.example.test/market_row,exa_id=exa-363-t1/market_row',
  'an update of the Crustdata id attaches it');
select pg_temp.x($q$update app.market_companies set domain = domain where exa_company_id = 'exa-363-t1'$q$);
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where company_row.exa_company_id = 'exa-363-t1'$q$), 3, 'an update of the domain to itself writes nothing');
select is(pg_temp.track('exa-363-t2', 'Trigger Two', 'https://www.T1.Trigger363.example.test/jobs'),
  'tracked', 'a second company names the same host');
select is(pg_temp.idents('exa-363-t2'), 'exa_id=exa-363-t2/market_row',
  'it does not take the domain');
select is(pg_temp.conflicts('exa-363-t'), 'domain:open:market_row:exa-363-t1>exa-363-t2',
  'and exactly one open conflict names it as claimant');
select pg_temp.x($q$update app.market_companies set domain = 'T1.trigger363.example.test'
  where exa_company_id = 'exa-363-t2'$q$);
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifier_conflicts
  as conflict_row join app.market_companies as holder_row
    on holder_row.id = conflict_row.holder_market_company_id
  where holder_row.exa_company_id = 'exa-363-t1'$q$), 1, 'a second claim of the same host adds no duplicate');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers
  where kind = 'domain' and value = 't1.trigger363.example.test'$q$), 1,
  'and the domain still has one holder');

-- ---------------------------------------------------------------------------
-- The find door
-- ---------------------------------------------------------------------------

select is(pg_temp.find('exa_id', 'exa-363-t1'), 'found|exa-363-t1|tracked', 'found by Exa id');
select is(pg_temp.find('crust_id', 'crust-363-t1'), 'found|exa-363-t1|tracked', 'found by Crustdata id');
select is(pg_temp.find('domain', 't1.trigger363.example.test'), 'found|exa-363-t1|tracked',
  'found by domain');
select is(pg_temp.find('domain', 'https://www.T1.Trigger363.example.test/x'), 'found|exa-363-t1|tracked',
  'and by a website that names the same host');
select is(pg_temp.find('domain', 'eu.t1.trigger363.example.test'), 'not_found|-|-',
  'a subdomain is another host');
select is(pg_temp.find('exa_id', 'nothing-363'), 'not_found|-|-', 'an unknown identifier is not found');
select is(pg_temp.find('name', 'Trigger One'), 'invalid_request|-|-', 'a name is never a kind');
select is(pg_temp.find('domain', null), 'invalid_request|-|-', 'a null value is invalid');
select is(pg_temp.find('domain', 'bit.ly'), 'invalid_request|-|-', 'and so is a shortener');

-- ---------------------------------------------------------------------------
-- A Member asks to track a company
-- ---------------------------------------------------------------------------

select is(pg_temp.track('exa-363-dm', 'Dormant Co', 'dm363.example.test'), 'tracked',
  'a company a Role named is tracked');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant',
  quiet_since = date '2026-01-01' where exa_company_id = 'exa-363-dm'$q$);
select is(pg_temp.mrow('exa-363-dm'), 'dormant:role_target:2026-01-01:-', 'and then it went dormant');

create function pg_temp.n_requests() returns integer language sql as $function$
  select pg_temp.n('select pg_catalog.count(*)::text from app.market_tracking_requests')
$function$;
create function pg_temp.audits(p_action text, p_resource uuid default null) returns integer
language sql as $function$
  select pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
    where audit_row.action = %L and (%L::uuid is null or audit_row.resource_id = %L::uuid)$q$,
    p_action, p_resource, p_resource))
$function$;
grant execute on function pg_temp.n_requests(), pg_temp.audits(text, uuid) to public;

select is(pg_temp.mreq('Dormant Co', null, pg_temp.kid(1), p_auth => pg_temp.au(3)),
  'actor_forbidden|-|false|false', 'a wrong auth user is forbidden');
select is(pg_temp.mreq('Dormant Co', null, pg_temp.kid(1), pg_temp.tid(12), pg_temp.au(2)),
  'actor_forbidden|-|false|false', 'a revoked Member is forbidden');
select is(pg_temp.mreq('Dormant Co', null, pg_temp.kid(1), pg_temp.tid(99), pg_temp.au(1)),
  'actor_forbidden|-|false|false', 'an unknown Member is forbidden');
select is(pg_temp.mreq(' Dormant Co', null, pg_temp.kid(1)), 'invalid_request|-|false|false',
  'a padded name is invalid');
select is(pg_temp.mreq('', null, pg_temp.kid(1)), 'invalid_request|-|false|false', 'an empty name is invalid');
select is(pg_temp.mreq(null, null, pg_temp.kid(1)), 'invalid_request|-|false|false',
  'a request with neither a name nor a domain is invalid');
select is(pg_temp.mreq(null, 'WWW.dm363.example.test', pg_temp.kid(1)), 'invalid_request|-|false|false',
  'a domain that is not canonical is invalid');
select is(pg_temp.mreq(null, 'dm363.example.test', null), 'invalid_request|-|false|false',
  'a missing key is invalid');
select is(pg_temp.mreq(null, 'dm363.example.test', pg_temp.kid(1), p_corr => null),
  'invalid_request|-|false|false', 'and so is a missing correlation id');
select is(pg_temp.n_requests(), 0, 'none of them wrote a request');

select is(pg_temp.mreq(null, 'dm363.example.test', pg_temp.kid(2)), 'tracked|tracked|false|true',
  'a domain a company holds tracks that company with no lookup');
select is(pg_temp.mrow('exa-363-dm'), 'tracked:role_target:-:m11',
  'the dormant company is revived, keeps its entry reason and the Member is its tracker');
select is(pg_temp.rq(pg_temp.mrid(pg_temp.kid(2))),
  'tracked:identifier_match:false:0:-:-:-:exa-363-dm:role_target',
  'the request is tracked by an identifier match and queued no lookup');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.job_runs
  where subject_id = %L$q$, pg_temp.mrid(pg_temp.kid(2)))), 0, 'no job exists for it');
select is(pg_temp.audits('market_signals.company_tracking_requested', pg_temp.mrid(pg_temp.kid(2))), 1,
  'one audit row records it');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.before_json is null)::text || ':'
    || (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
      from pg_catalog.jsonb_object_keys(audit_row.after_json) as entry(key))
    || ':' || (audit_row.after_json::text like '%%dm363%%' or audit_row.after_json::text like '%%Dormant%%')::text
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.mrid(pg_temp.kid(2)))),
  'true:entryReason,marketCompanyId,resultCode,status:false',
  'it holds ids and codes and no company text');
select is(pg_temp.mreq(null, 'dm363.example.test', pg_temp.kid(2)), 'tracked|tracked|true|true',
  'the same key answers the same, replayed');
select is(pg_temp.n_requests() || ':' || pg_temp.audits('market_signals.company_tracking_requested'), '1:1',
  'and writes nothing again');
select is(pg_temp.mreq('Another name', 'dm363.example.test', pg_temp.kid(2)),
  'idempotency_conflict|-|false|false', 'the same key with other text is an idempotency conflict');
select is(pg_temp.mreq(null, 'dm363.example.test', pg_temp.kid(3), pg_temp.tid(13), pg_temp.au(3)),
  'already_tracked|tracked|false|true', 'a second Member on a tracked company is told it is tracked');
select is(pg_temp.mrow('exa-363-dm'), 'tracked:role_target:-:m11', 'and the first tracker is kept');
select is(pg_temp.q(pg_catalog.format($q$select 'm' || pg_catalog.right(request_row.requested_by_member_id::text, 2)
  from app.market_tracking_requests as request_row where request_row.id = %L$q$,
  pg_temp.mrid(pg_temp.kid(3), 13))), 'm13', 'the second request is still recorded as the second Member''s');

select is(pg_temp.mreq('Zeta Co', null, pg_temp.kid(4)), 'queued|pending|false|false',
  'a name no identifier holds queues a lookup');
select is(pg_temp.rq(pg_temp.mrid(pg_temp.kid(4))), 'pending:-:true:0:-:-:-:-:-',
  'the request is pending with a queued lookup');
select is(pg_temp.jb(pg_temp.job_of(pg_temp.mrid(pg_temp.kid(4)))), 'pending:-:false',
  'and its job is pending and unclaimed');
select is(pg_temp.q(pg_catalog.format($q$select job_row.job_type || ':' || job_row.workload_lane || ':'
    || job_row.subject_type || ':' || job_row.attempt_number::text || ':'
    || (job_row.idempotency_key = 'market-company.track:' || job_row.subject_id::text)::text || ':'
    || (job_row.workflow_outbox_event_id is not null)::text || ':'
    || (select pg_catalog.string_agg(entry.key, ',') from pg_catalog.jsonb_object_keys(job_row.input_json) as entry(key))
    || ':' || (job_row.input_json::text like '%%Zeta%%')::text
  from app.job_runs as job_row where job_row.id = %L$q$, pg_temp.job_of(pg_temp.mrid(pg_temp.kid(4))))),
  'track-market-company-v1:interactive:market_tracking_request:1:true:true:marketTrackingRequestId:false',
  'the job is interactive, keyed by its request and carries the request id and no text');
select is(pg_temp.q(pg_catalog.format($q$select outbox_row.event_type || ':' || outbox_row.aggregate_type || ':'
    || (outbox_row.aggregate_id = %L)::text || ':'
    || (outbox_row.idempotency_key = 'market-company.track.requested.v1:' || (outbox_row.payload_json ->> 'recordId'))::text
    || ':' || (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
      from pg_catalog.jsonb_object_keys(outbox_row.payload_json) as entry(key))
    || ':' || (outbox_row.payload_json::text like '%%Zeta%%')::text
    || ':' || (outbox_row.payload_json ->> 'recordId' = %L)::text
    || ':' || (outbox_row.payload_json ->> 'outboxEventId' = outbox_row.id::text)::text
  from app.outbox_events as outbox_row where outbox_row.aggregate_id = %L$q$,
  pg_temp.mrid(pg_temp.kid(4)), pg_temp.job_of(pg_temp.mrid(pg_temp.kid(4))), pg_temp.mrid(pg_temp.kid(4)))),
  'provena/market-company.track.requested.v1:market_tracking_request:true:true:'
  || 'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion:false:true:true',
  'the event is ids only, with exactly the envelope''s keys, and its record is the job');
select is(pg_temp.mreq('Quartz Co', 'quartz363.example.test', pg_temp.kid(5)), 'queued|pending|false|false',
  'a name and a domain that no identifier holds queue a lookup too');
select is(pg_temp.q(pg_catalog.format($q$select request_row.name || '/' || request_row.domain
  from app.market_tracking_requests as request_row where request_row.id = %L$q$, pg_temp.mrid(pg_temp.kid(5)))),
  'Quartz Co/quartz363.example.test', 'and keep both');
select is(pg_temp.mreq('Dormant Co', null, pg_temp.kid(6)), 'queued|pending|false|false',
  'a name alone never matches an identifier, even one that is a company''s own name');

create function pg_temp.ld(p_request uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1)) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce((select pg_catalog.string_agg(entry.key, ',' order by entry.key)
      from pg_catalog.jsonb_object_keys(door.request_json) as entry(key)), '-')
    from private.load_market_tracking_request(%L, %L, %L) as door$q$, p_actor, p_auth, p_request))
$function$;
grant execute on function pg_temp.ld(uuid, uuid, uuid) to public;
select is(pg_temp.ld(pg_temp.mrid(pg_temp.kid(5))),
  'loaded|createdAt,domain,entryReason,marketCompanyId,name,requestId,resultCode,settledAt,status',
  'a Member reads a request: ids, codes and the company text');
select is(pg_temp.ld(pg_temp.mrid(pg_temp.kid(5)), pg_temp.tid(12), pg_temp.au(2)), 'actor_forbidden|-',
  'a revoked Member cannot');
select is(pg_temp.ld(pg_temp.tid(98)), 'not_found|-', 'an unknown request is not found');

-- ---------------------------------------------------------------------------
-- A job asks for a peer company, and the daily limit
-- ---------------------------------------------------------------------------

select is(pg_temp.preq('', 'Peer'), 'invalid_request|false|false', 'an empty key is invalid');
select is(pg_temp.preq(pg_catalog.repeat('k', 196), 'Peer'), 'invalid_request|false|false',
  'a key longer than 195 characters is invalid');
select is(pg_temp.preq('p-bad', null), 'invalid_request|false|false', 'a peer needs a name');
select is(pg_temp.preq('p-bad', ' Peer'), 'invalid_request|false|false', 'a padded name is invalid');
select is(pg_temp.preq('p-bad', 'Peer', 'Peer.Example.Test'), 'invalid_request|false|false',
  'a domain that is not canonical is invalid');
select is(pg_temp.preq('p-bad', 'Peer', null, '0123'), 'invalid_request|false|false',
  'a Crustdata id with a leading zero is invalid');
select is(pg_temp.preq('p-bad', 'Peer', null, null, null), 'invalid_request|false|false',
  'a missing correlation id is invalid');

select is(pg_temp.set_limit(2), 'changed', 'a Member sets the peer limit to 2');
select is(pg_temp.preq('p-1', 'Peer Alpha'), 'queued|false|false', 'the first new peer is queued');
select is(pg_temp.preq('p-2', 'Peer Beta', 'peerbeta363.example.test'), 'queued|false|false',
  'the second is queued');
select is(pg_temp.preq('p-3', 'Peer Gamma'), 'limit_reached|false|false', 'the third is refused');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.market_tracking_requests
  where idempotency_key = 'peer:p-3'$q$), '0', 'and writes nothing');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.job_runs
  where job_type = 'track-market-company-v1'
    and subject_id in (select id from app.market_tracking_requests where entry_reason = 'peer')$q$), 2,
  'two peer jobs exist');
select is(pg_temp.preq('p-1', 'Peer Alpha'), 'queued|true|false', 'a replay of a queued peer answers from its request');
select is(pg_temp.preq('p-1', 'Peer Alpha Two'), 'idempotency_conflict|false|false',
  'the same key with another name is an idempotency conflict');
select is(pg_temp.preq('p-1', 'Peer Alpha', null, '3630001'), 'idempotency_conflict|false|false',
  'and so is another Crustdata id');
select is(pg_temp.preq('p-3', 'Peer Gamma'), 'limit_reached|false|false', 'a refused request is asked again, not replayed');

select is(pg_temp.track('exa-363-pm', 'Peer Match Co', null), 'tracked', 'a company that will hold a Crustdata id');
select pg_temp.x($q$update app.market_companies set crust_company_id = '3630001', crust_match_confidence = 0.9
  where exa_company_id = 'exa-363-pm'$q$);
select is(pg_temp.preq('p-4', 'Peer Match', null, '3630001'), 'tracked|false|true',
  'a Crustdata id a company holds tracks it with no lookup, past the limit');
select is(pg_temp.rq(pg_temp.prid('p-4')), 'tracked:identifier_match:false:0:-:-:-:exa-363-pm:role_target',
  'the request records the match and the company keeps its entry reason');
select is(pg_temp.preq('p-5', 'Peer Delta'), 'limit_reached|false|false',
  'the match was not counted: a new name is still refused');
select is(pg_temp.preq('p-4', 'Peer Match', null, '3630001'), 'tracked|true|true', 'and its replay answers tracked');

select is(pg_temp.track('exa-363-pa', 'Peer Claimant', null), 'tracked', 'a company holds a Crustdata id');
select is(pg_temp.track('exa-363-pb', 'Peer Holder', 'pb363.example.test'), 'tracked',
  'another holds a domain');
select pg_temp.x($q$update app.market_companies set crust_company_id = '3630002', crust_match_confidence = 0.9
  where exa_company_id = 'exa-363-pa'$q$);
select is(pg_temp.preq('p-6', 'Peer Both', 'pb363.example.test', '3630002'), 'conflict|false|false',
  'a Crustdata id and a domain that name two companies are a conflict');
select is(pg_temp.rq(pg_temp.prid('p-6')), 'conflict:identifier_conflict:false:0:-:-:-:-:-',
  'the request ends in conflict and tracks nothing');
select is(pg_temp.conflicts('exa-363-pb'), 'domain:open:request:exa-363-pb>exa-363-pa',
  'one open conflict records it, the domain''s holder against the Crustdata id''s company');
select is(pg_temp.q($q$select (conflict_row.request_id = (select id from app.market_tracking_requests
    where idempotency_key = 'peer:p-6'))::text from app.market_company_identifier_conflicts as conflict_row
  where conflict_row.source = 'request'$q$), 'true', 'and names the request that found it');
select is(pg_temp.mrow('exa-363-pa') || ' ' || pg_temp.mrow('exa-363-pb'),
  'tracked:role_target:-:- tracked:role_target:-:-', 'neither company is changed');
select is(pg_temp.idents('exa-363-pa') || ' ' || pg_temp.idents('exa-363-pb'),
  'crust_id=3630002/market_row,exa_id=exa-363-pa/market_row domain=pb363.example.test/market_row,exa_id=exa-363-pb/market_row',
  'and no identifier moves');
select is(pg_temp.preq('p-6', 'Peer Both', 'pb363.example.test', '3630002'), 'conflict|true|false',
  'a replay answers conflict');
select is(pg_temp.preq('p-6b', 'Peer Both Again', 'pb363.example.test', '3630002'), 'conflict|false|false',
  'the same two companies named by another request are a conflict again');
select is(pg_temp.conflicts('exa-363-pb'), 'domain:open:request:exa-363-pb>exa-363-pa',
  'and record no second conflict row');

select is(pg_temp.preq('p-7', 'Peer Domain', 'pb363.example.test'), 'tracked|false|true',
  'a domain alone is matched too');

select pg_temp.x($q$update app.market_tracking_requests set status = 'not_sent',
  result_code = 'retries_exhausted', settled_at = pg_catalog.now()
  where idempotency_key = 'peer:p-1'$q$);
select is(pg_temp.preq('p-8', 'Peer Epsilon'), 'queued|false|false',
  'a request that ended unsent frees its slot');
select is(pg_temp.preq('p-9', 'Peer Zeta'), 'limit_reached|false|false', 'and the day is full again');
select is(pg_temp.set_limit(0), 'changed', 'a limit of 0 stops peer tracking');
select is(pg_temp.preq('p-10', 'Peer Eta'), 'limit_reached|false|false', 'it refuses every lookup');
select is(pg_temp.preq('p-11', 'Peer Match Again', null, '3630001'), 'tracked|false|true',
  'and still answers an identifier match');
select is(pg_temp.set_limit(25), 'changed', 'the limit goes back to 25');

-- ---------------------------------------------------------------------------
-- The fenced lookup: claim, begin and record
-- ---------------------------------------------------------------------------

create temporary table tc_jobs (label text primary key, request_id uuid not null, job_id uuid not null)
  on commit drop;
grant select on tc_jobs to public;
create function pg_temp.jr(p_label text) returns uuid language sql as $function$
  select job_id from tc_jobs where label = p_label
$function$;
create function pg_temp.rr(p_label text) returns uuid language sql as $function$
  select request_id from tc_jobs where label = p_label
$function$;
grant execute on function pg_temp.jr(text), pg_temp.rr(text) to public;
-- A Member request queued under a label, so the stories can name its job.
create function pg_temp.queue(p_label text, p_name text, p_key integer, p_member integer default 11)
returns text language plpgsql as $function$
declare door_line text; request_id uuid;
begin
  door_line := pg_temp.mreq(p_name, null, pg_temp.kid(p_key), pg_temp.tid(p_member),
    pg_temp.au(case p_member when 11 then 1 else 3 end));
  request_id := pg_temp.mrid(pg_temp.kid(p_key), p_member);
  insert into tc_jobs (label, request_id, job_id) values (p_label, request_id, pg_temp.job_of(request_id));
  return door_line;
end
$function$;
create function pg_temp.queue_peer(p_label text, p_key text, p_name text, p_domain text, p_crust text)
returns text language plpgsql as $function$
declare door_line text; request_id uuid;
begin
  door_line := pg_temp.preq(p_key, p_name, p_domain, p_crust);
  request_id := pg_temp.prid(p_key);
  insert into tc_jobs (label, request_id, job_id) values (p_label, request_id, pg_temp.job_of(request_id));
  return door_line;
end
$function$;
grant execute on function pg_temp.queue(text, text, integer, integer),
  pg_temp.queue_peer(text, text, text, text, text) to public;

select is(pg_temp.queue('zeta', 'Zeta Co', 4, 11), 'queued|pending|true|false',
  'the Member request of Zeta Co is the one already queued');
select is(pg_temp.clm(pg_temp.jr('zeta')), 'claimed|member|Zeta Co|-|Zeta Co|false',
  'the claim returns the company text, the text to send and whether it is the last attempt');
select is(pg_temp.jb(pg_temp.jr('zeta')), 'processing:-:true', 'and the job is leased');
select is(pg_temp.clm(pg_temp.jr('zeta')), 'busy|-|-|-|-|-', 'a second claim finds the lease busy');
select is(pg_temp.bgn(pg_temp.jr('zeta'), null, pg_temp.tid(80)), 'stale', 'a claim token that is not the holder''s is stale');
select is(pg_temp.bgn(pg_temp.jr('zeta'), 'something_else'), 'invalid_request', 'a skip reason is query_refused or nothing');
select is(pg_temp.bgn(pg_temp.jr('zeta')), 'admitted', 'begin admits the lookup');
select is(pg_temp.rq(pg_temp.rr('zeta')), 'dispatching:-:true:1:-:-:-:-:-', 'the request is dispatching with one attempt');
select is(pg_temp.resv(pg_temp.rr('zeta'), 1), 'company_lookup:7000:reserved:-:-',
  'it holds the policy''s lookup price under the company lookup purpose, keyed by its attempt');
select is(pg_temp.bgn(pg_temp.jr('zeta')), 'stale', 'a request already dispatching is never begun again');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'resolved'), 'invalid_request|-|false',
  'a resolved answer without a company is invalid');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'resolved', 'exa-363-zeta', 'Zeta Co', null, null),
  'invalid_request|-|false', 'a null cost is invalid');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'failed', p_error => 'provider_exploded'), 'invalid_request|-|false',
  'an unknown error code is invalid');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'unresolved', p_error => 'provider_unavailable'),
  'invalid_request|-|false', 'an unresolved answer carries no error');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'not_sent', p_error => 'provider_unavailable'),
  'invalid_request|-|false', 'an unsent call costs nothing, and a cost is refused');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'resolved', 'exa-363-zeta', 'Zeta Co', 'zeta363.example.test', 6500),
  'recorded|tracked|true', 'a resolved company is recorded and tracked');
select is(pg_temp.rq(pg_temp.rr('zeta')), 'tracked:confirmed:true:1:-:6500:true:exa-363-zeta:member',
  'the request is tracked with the cost the provider reported and the company''s entry reason is member');
select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:-:m11', 'the asking Member is its tracker');
select is(pg_temp.idents('exa-363-zeta'),
  'domain=zeta363.example.test/market_row,exa_id=exa-363-zeta/market_row',
  'its identifiers were attached');
select is(pg_temp.resv(pg_temp.rr('zeta'), 1), 'company_lookup:7000:settled:6500:true',
  'the reservation is settled at the reported cost');
select is(pg_temp.jb(pg_temp.jr('zeta')), 'succeeded:-:false', 'the job succeeded and its claim is cleared');
select is(pg_temp.rec(pg_temp.jr('zeta'), 'resolved', 'exa-363-zeta', 'Zeta Co', null, 6500),
  'unchanged|tracked|true', 'a record for a request that is no longer dispatching changes nothing');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.talent_intelligence_spend_reservations
  where purpose = 'company_lookup'$q$), 1, 'and charges nothing again');
select is(pg_temp.clm(pg_temp.jr('zeta')), 'stale|-|-|-|-|-', 'a finished job is stale to a new claim');
select is(pg_temp.clm(pg_temp.tid(97)), 'not_found|-|-|-|-|-', 'and an unknown job is not found');

select is(pg_temp.queue_peer('peer1', 'role-study:1:3630101', 'Peer One', 'peer1363.example.test', '3630101'),
  'queued|false|false', 'a peer is queued with a Crustdata id and a domain');
select is(pg_temp.clm(pg_temp.jr('peer1')),
  'claimed|peer|Peer One|peer1363.example.test|Peer One peer1363.example.test|false',
  'its claim carries the name and the domain');
select is(pg_temp.bgn(pg_temp.jr('peer1')), 'admitted', 'begin admits it');
select is(pg_temp.rec(pg_temp.jr('peer1'), 'resolved', 'exa-363-peer1', 'Peer One Inc', 'peer1363.example.test'),
  'recorded|tracked|true', 'Exa confirms the company at the requested domain');
select is(pg_temp.rq(pg_temp.rr('peer1')), 'tracked:confirmed:true:1:true:7000:true:exa-363-peer1:peer',
  'the request is tracked as a peer and the Crustdata id is linked');
select is(pg_temp.idents('exa-363-peer1'),
  'crust_id=3630101/request,domain=peer1363.example.test/market_row,exa_id=exa-363-peer1/market_row',
  'the Crustdata id was attached because the domain is the company''s');
select is(pg_temp.mrow('exa-363-peer1'), 'tracked:peer:-:-', 'a peer has no Member tracker');

select is(pg_temp.queue_peer('peer2', 'role-study:1:3630102', 'Peer Two', 'other363.example.test', '3630102'),
  'queued|false|false', 'a second peer carries a domain that Exa will not confirm');
select is(pg_temp.clm(pg_temp.jr('peer2')) || '/' || pg_temp.bgn(pg_temp.jr('peer2')),
  'claimed|peer|Peer Two|other363.example.test|Peer Two other363.example.test|false/admitted',
  'it is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('peer2'), 'resolved', 'exa-363-peer2', 'Peer Two Inc', 'peer2363.example.test'),
  'recorded|tracked|true', 'Exa confirms a company at another domain');
select is(pg_temp.rq(pg_temp.rr('peer2')), 'tracked:confirmed:true:1:false:7000:true:exa-363-peer2:peer',
  'the company is tracked and the Crustdata id is not linked');
select is(pg_temp.idents('exa-363-peer2'),
  'domain=peer2363.example.test/market_row,exa_id=exa-363-peer2/market_row',
  'a name match alone never attaches it');
select is(pg_temp.queue_peer('peer3', 'role-study:1:3630103', 'Peer Three', null, '3630103'),
  'queued|false|false', 'a third peer has no domain');
select is(pg_temp.clm(pg_temp.jr('peer3')) || '/' || pg_temp.bgn(pg_temp.jr('peer3')),
  'claimed|peer|Peer Three|-|Peer Three|false/admitted', 'and is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('peer3'), 'resolved', 'exa-363-peer3', 'Peer Three Inc', 'peer3363.example.test'),
  'recorded|tracked|true', 'Exa confirms it');
select is(pg_temp.rq(pg_temp.rr('peer3')), 'tracked:confirmed:true:1:false:7000:true:exa-363-peer3:peer',
  'without a requested domain the Crustdata id is not linked');

select is(pg_temp.queue('again_peer', 'Peer One', 7, 13), 'queued|pending|false|false',
  'a second Member asks for a company that is already tracked as a peer');
select is(pg_temp.clm(pg_temp.jr('again_peer')) || '/' || pg_temp.bgn(pg_temp.jr('again_peer')),
  'claimed|member|Peer One|-|Peer One|false/admitted', 'it is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('again_peer'), 'resolved', 'exa-363-peer1', 'Peer One Inc', 'peer1363.example.test'),
  'recorded|tracked|true', 'Exa confirms the same company');
select is(pg_temp.mrow('exa-363-peer1'), 'tracked:peer:-:m13',
  'the company keeps its entry reason and the Member becomes its tracker');
select is(pg_temp.queue('again_zeta', 'Zeta Again', 8, 13), 'queued|pending|false|false',
  'and a second Member asks for Zeta Co by another name');
select is(pg_temp.clm(pg_temp.jr('again_zeta')) || '/' || pg_temp.bgn(pg_temp.jr('again_zeta')),
  'claimed|member|Zeta Again|-|Zeta Again|false/admitted', 'it is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('again_zeta'), 'resolved', 'exa-363-zeta', 'Zeta Co', 'zeta363.example.test'),
  'recorded|tracked|true', 'Exa confirms Zeta Co');
select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:-:m11', 'the first tracker is kept');
select is(pg_temp.rq(pg_temp.rr('again_zeta')), 'tracked:confirmed:true:1:-:7000:true:exa-363-zeta:member',
  'and the request is tracked');

select is(pg_temp.queue('nothing', 'Nothing Co', 9, 11), 'queued|pending|false|false', 'a request Exa will not confirm');
select is(pg_temp.clm(pg_temp.jr('nothing')) || '/' || pg_temp.bgn(pg_temp.jr('nothing')),
  'claimed|member|Nothing Co|-|Nothing Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('nothing'), 'unresolved'), 'recorded|not_confirmed|false',
  'an unresolved answer is recorded and tracks nothing');
select is(pg_temp.rq(pg_temp.rr('nothing')), 'not_confirmed:not_matched:true:1:-:7000:true:-:-',
  'the request is not confirmed, and the lookup is still charged');
select is(pg_temp.resv(pg_temp.rr('nothing'), 1) || ' ' || pg_temp.jb(pg_temp.jr('nothing')),
  'company_lookup:7000:settled:7000:true succeeded:-:false', 'its reservation is settled and its job succeeded');
select is(pg_temp.mrow('exa-363-nothing'), 'none', 'no company was written');
select is(pg_temp.queue('vague', 'Vague Co', 10, 11), 'queued|pending|false|false', 'a request Exa answers ambiguously');
select is(pg_temp.clm(pg_temp.jr('vague')) || '/' || pg_temp.bgn(pg_temp.jr('vague')),
  'claimed|member|Vague Co|-|Vague Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('vague'), 'ambiguous', p_error => 'provider_response_malformed'),
  'recorded|not_confirmed|false', 'an ambiguous answer is recorded');
select is(pg_temp.rq(pg_temp.rr('vague')) || ' ' || pg_temp.jb(pg_temp.jr('vague')),
  'not_confirmed:ambiguous:true:1:-:7000:true:-:- succeeded:-:false', 'as not confirmed, ambiguous, and the job succeeded');
select is(pg_temp.queue('broken', 'Broken Co', 11, 11), 'queued|pending|false|false', 'a request whose lookup fails');
select is(pg_temp.clm(pg_temp.jr('broken')) || '/' || pg_temp.bgn(pg_temp.jr('broken')),
  'claimed|member|Broken Co|-|Broken Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('broken'), 'failed', p_error => 'provider_response_oversized'),
  'recorded|failed|false', 'a failed answer is recorded');
select is(pg_temp.rq(pg_temp.rr('broken')) || ' ' || pg_temp.jb(pg_temp.jr('broken')),
  'failed:provider_failed:true:1:-:7000:true:-:- failed:provider_failed:false',
  'as failed with provider_failed, charged, and its job failed');

select is(pg_temp.queue('limited', 'Limited Co', 12, 11), 'queued|pending|false|false', 'a request the provider rate-limits');
select is(pg_temp.clm(pg_temp.jr('limited')) || '/' || pg_temp.bgn(pg_temp.jr('limited')),
  'claimed|member|Limited Co|-|Limited Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('limited'), 'not_sent', p_cost => 0, p_reported => false,
    p_error => 'provider_rate_limited'), 'released|pending|false',
  'a call that never reached Exa is released on a round that is not the last');
select is(pg_temp.rq(pg_temp.rr('limited')), 'pending:-:true:1:-:-:-:-:-', 'the request is pending again with one attempt');
select is(pg_temp.resv(pg_temp.rr('limited'), 1), 'company_lookup:7000:not_sent:0:false',
  'its reservation gave the hold back and cost nothing');
select is(pg_temp.jb(pg_temp.jr('limited')), 'pending:-:false', 'and its job is pending and unclaimed');
select is(pg_temp.clm(pg_temp.jr('limited')) || '/' || pg_temp.bgn(pg_temp.jr('limited')),
  'claimed|member|Limited Co|-|Limited Co|false/admitted', 'the next claim begins again');
select is(pg_temp.resv(pg_temp.rr('limited'), 2), 'company_lookup:7000:reserved:-:-', 'under a key of the next attempt');
select is(pg_temp.rec(pg_temp.jr('limited'), 'not_sent', p_cost => 0, p_reported => false,
    p_error => 'provider_rate_limited', p_final => true), 'recorded|not_sent|false',
  'on the final round the request ends unsent');
select is(pg_temp.rq(pg_temp.rr('limited')) || ' ' || pg_temp.jb(pg_temp.jr('limited')),
  'not_sent:provider_rate_limited:true:2:-:0:false:-:- failed:provider_rate_limited:false',
  'with the provider''s code, and its job failed');
select is(pg_temp.clm(pg_temp.jr('limited')), 'stale|-|-|-|-|-', 'and it is never claimed again');
select is(pg_temp.queue('slow', 'Slow Co', 13, 11), 'queued|pending|false|false', 'a request whose call times out');
select is(pg_temp.clm(pg_temp.jr('slow')) || '/' || pg_temp.bgn(pg_temp.jr('slow')),
  'claimed|member|Slow Co|-|Slow Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('slow'), 'not_sent', p_cost => 0, p_reported => false,
    p_error => 'provider_timeout', p_final => true), 'recorded|not_sent|false',
  'a timeout on the final round ends unsent');
select is(pg_temp.rq(pg_temp.rr('slow')), 'not_sent:provider_unavailable:true:1:-:0:false:-:-',
  'and reads as unavailable');
select is(pg_temp.queue('malformed', 'Malformed Co', 14, 11), 'queued|pending|false|false',
  'a request whose call is refused as malformed');
select is(pg_temp.clm(pg_temp.jr('malformed')) || '/' || pg_temp.bgn(pg_temp.jr('malformed')),
  'claimed|member|Malformed Co|-|Malformed Co|false/admitted', 'is claimed and begun');
select is(pg_temp.rec(pg_temp.jr('malformed'), 'not_sent', p_cost => 0, p_reported => false,
    p_error => 'provider_invalid_request'), 'recorded|not_sent|false',
  'a call that was never sent for another reason is not retried');
select is(pg_temp.rq(pg_temp.rr('malformed')), 'not_sent:provider_unavailable:true:1:-:0:false:-:-',
  'and reads as unavailable');

select pg_temp.x($q$update app.talent_intelligence_spend_days set daily_cap_micro_usd = 1
  where spend_date = (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::date$q$);
select is(pg_temp.queue('capped', 'Capped Co', 15, 11), 'queued|pending|false|false', 'a request on a day whose cap is reached');
select is(pg_temp.clm(pg_temp.jr('capped')) || '/' || pg_temp.bgn(pg_temp.jr('capped')),
  'claimed|member|Capped Co|-|Capped Co|false/cap_reached', 'begin answers cap_reached');
select is(pg_temp.rq(pg_temp.rr('capped')) || ' ' || pg_temp.resv(pg_temp.rr('capped'), 1)
    || ' ' || pg_temp.jb(pg_temp.jr('capped')),
  'not_sent:cap_reached:true:1:-:-:-:-:- none failed:cap_reached:false',
  'the request ends unsent with no reservation');
select pg_temp.x($q$update app.talent_intelligence_spend_days set daily_cap_micro_usd = 50000000
  where spend_date = (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::date$q$);

select is(pg_temp.queue('refused', 'Refused Co', 16, 11), 'queued|pending|false|false', 'a request whose text is refused');
select is(pg_temp.clm(pg_temp.jr('refused')) || '/' || pg_temp.bgn(pg_temp.jr('refused'), 'query_refused'),
  'claimed|member|Refused Co|-|Refused Co|false/query_refused', 'the caller skips it');
select is(pg_temp.rq(pg_temp.rr('refused')) || ' ' || pg_temp.resv(pg_temp.rr('refused'), 1)
    || ' ' || pg_temp.jb(pg_temp.jr('refused')),
  'not_sent:query_refused:true:0:-:-:-:-:- none failed:query_refused:false',
  'it ends unsent, attempted never, with no reservation');

select is(pg_temp.queue('failing', 'Failing Co', 17, 11), 'queued|pending|false|false', 'a request that the worker cannot send');
select is(pg_temp.clm(pg_temp.jr('failing')), 'claimed|member|Failing Co|-|Failing Co|false', 'it is claimed');
select is(pg_temp.fl(pg_temp.jr('failing'), 'cap_reached'), 'invalid_request', 'a code the fail door does not know is invalid');
select is(pg_temp.fl(pg_temp.jr('failing'), null, false), 'invalid_request', 'a release carries no code and an end needs one');
select is(pg_temp.fl(pg_temp.jr('failing'), 'gate_unavailable', false, pg_temp.tid(80)), 'stale',
  'a claim token that is not the holder''s is stale');
select is(pg_temp.fl(pg_temp.jr('failing'), 'gate_unavailable'), 'ended', 'the gate being unavailable ends it');
select is(pg_temp.rq(pg_temp.rr('failing')) || ' ' || pg_temp.jb(pg_temp.jr('failing')),
  'not_sent:gate_unavailable:true:0:-:-:-:-:- failed:gate_unavailable:false', 'unsent, and its job failed');
select is(pg_temp.fl(pg_temp.tid(97), 'gate_busy', false, pg_temp.tid(80)), 'not_found', 'an unknown job is not found');
select is(pg_temp.queue('released', 'Released Co', 18, 11), 'queued|pending|false|false', 'a request the gate keeps busy');
select is(pg_temp.clm(pg_temp.jr('released')), 'claimed|member|Released Co|-|Released Co|false', 'is claimed');
select is(pg_temp.fl(pg_temp.jr('released'), null, true), 'released', 'the job is handed back for another round');
select is(pg_temp.rq(pg_temp.rr('released')) || ' ' || pg_temp.jb(pg_temp.jr('released')),
  'pending:-:true:0:-:-:-:-:- pending:-:false', 'the request stays pending');
select is(pg_temp.clm(pg_temp.jr('released')), 'claimed|member|Released Co|-|Released Co|false', 'and is claimed again');
select is(pg_temp.fl(pg_temp.jr('released'), 'gate_busy', false,
    (select token from tc_tokens where job_id = pg_temp.jr('released') order by seq limit 1)), 'stale',
  'the first claim''s token is stale after the second claim');
select is(pg_temp.fl(pg_temp.jr('released'), 'gate_busy'), 'ended', 'the last round ends it with gate_busy');
select is(pg_temp.rq(pg_temp.rr('released')), 'not_sent:gate_busy:true:0:-:-:-:-:-', 'unsent');

select is(pg_temp.queue('crash', 'Crash Co', 19, 11), 'queued|pending|false|false', 'a request whose worker crashes after the lookup');
select is(pg_temp.clm(pg_temp.jr('crash')) || '/' || pg_temp.bgn(pg_temp.jr('crash')),
  'claimed|member|Crash Co|-|Crash Co|false/admitted', 'is claimed and begun');
select is(pg_temp.fl(pg_temp.jr('crash'), 'gate_busy'), 'invalid_request',
  'a dispatching request cannot be ended by the fail door');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
  where id = %L$q$, pg_temp.jr('crash')));
select is(pg_temp.clm(pg_temp.jr('crash')), 'interrupted|-|-|-|-|-', 'the next claim finds the lookup the crash left and settles it');
select is(pg_temp.rq(pg_temp.rr('crash')) || ' ' || pg_temp.resv(pg_temp.rr('crash'), 1)
    || ' ' || pg_temp.jb(pg_temp.jr('crash')),
  'failed:lookup_interrupted:true:1:-:7000:false:-:- company_lookup:7000:settled:7000:false failed:lookup_interrupted:false',
  'the request failed interrupted, charged the reserve with the cost not reported');
select is(pg_temp.clm(pg_temp.jr('crash')), 'stale|-|-|-|-|-', 'and the lookup is never sent again');

select is(pg_temp.queue('lapse', 'Lapse Co', 20, 11), 'queued|pending|false|false', 'a request whose claim is abandoned');
select is(pg_temp.clm(pg_temp.jr('lapse')), 'claimed|member|Lapse Co|-|Lapse Co|false', 'is claimed');
select is(pg_temp.dl(pg_temp.jr('lapse')), 'busy|true', 'the dead-letter door waits out a live lease');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
  where id = %L$q$, pg_temp.jr('lapse')));
select is(pg_temp.dl(pg_temp.jr('lapse')), 'dead_lettered|false', 'once the lease lapsed it dead-letters the job');
select is(pg_temp.rq(pg_temp.rr('lapse')) || ' ' || pg_temp.jb(pg_temp.jr('lapse')),
  'not_sent:retries_exhausted:true:0:-:-:-:-:- dead_lettered:retries_exhausted:false',
  'and the pending request ends unsent with retries_exhausted');
select is(pg_temp.dl(pg_temp.jr('lapse')), 'replayed|false', 'a second call is a replay');
select is(pg_temp.queue('never', 'Never Co', 21, 11), 'queued|pending|false|false', 'a request whose job was never claimed');
select is(pg_temp.dl(pg_temp.jr('never')), 'dead_lettered|false', 'dead-letters at once');
select is(pg_temp.queue('dying', 'Dying Co', 22, 11), 'queued|pending|false|false', 'a request abandoned while dispatching');
select is(pg_temp.clm(pg_temp.jr('dying')) || '/' || pg_temp.bgn(pg_temp.jr('dying')),
  'claimed|member|Dying Co|-|Dying Co|false/admitted', 'is claimed and begun');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
  where id = %L$q$, pg_temp.jr('dying')));
select is(pg_temp.dl(pg_temp.jr('dying')), 'dead_lettered|false', 'the dead-letter door settles the lookup first');
select is(pg_temp.rq(pg_temp.rr('dying')) || ' ' || pg_temp.resv(pg_temp.rr('dying'), 1),
  'failed:lookup_interrupted:true:1:-:7000:false:-:- company_lookup:7000:settled:7000:false',
  'the request keeps its interrupted answer and is charged the reserve');
select is(pg_temp.dl(pg_temp.tid(97)), 'not_found|false', 'an unknown job is not found');

-- ---------------------------------------------------------------------------
-- Stopping a tracking
-- ---------------------------------------------------------------------------

create function pg_temp.lv(p_exa text) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select company_row.lock_version::text
    from app.market_companies as company_row where company_row.exa_company_id = %L$q$, p_exa))::bigint
$function$;
create function pg_temp.unt(p_company uuid, p_expected bigint, p_key uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default pg_temp.au(1)) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.lock_version::text, '-') || '|' || door.was_replayed::text
    from private.untrack_market_company_by_member(%L, %L, %L, %L, %L, %L) as door$q$,
    p_actor, p_auth, p_company, p_expected, p_key, pg_temp.tid(91)))
$function$;
grant execute on function pg_temp.lv(text), pg_temp.unt(uuid, bigint, uuid, uuid, uuid) to public;

select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:-:m11', 'Zeta Co is tracked by a Member');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta'), pg_temp.kid(50),
    pg_temp.tid(12), pg_temp.au(2)), 'actor_forbidden|-|false', 'a revoked Member cannot stop it');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta'), null), 'invalid_request|-|false',
  'a missing key is invalid');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), -1, pg_temp.kid(50)), 'invalid_request|-|false',
  'and so is a negative lock version');
select is(pg_temp.unt(pg_temp.tid(97), 0, pg_temp.kid(50)), 'not_found|-|false', 'an unknown company is not found');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta') + 5, pg_temp.kid(50)),
  'conflict|' || pg_temp.lv('exa-363-zeta') || '|false', 'a lock version other than the Member read is a conflict');
select is(pg_temp.mrow('exa-363-zeta') || ' ' || pg_temp.audits('market_signals.company_tracking_stopped'),
  'tracked:member:-:m11 0', 'which changes nothing and writes no audit row');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta'), pg_temp.kid(51), pg_temp.tid(13), pg_temp.au(3)),
  'untracked|' || pg_temp.lv('exa-363-zeta') || '|false',
  'any active Member may stop a tracking another Member started');
select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:-:-',
  'the tracker is cleared and the company is left tracked for the next dormancy pass');
select is(pg_temp.audits('market_signals.company_tracking_stopped', pg_temp.mc('exa-363-zeta')), 1,
  'one audit row records it');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.before_json ->> 'trackedByMemberId' = %L)::text || ':'
    || (audit_row.after_json ->> 'trackedByMemberId' is null)::text || ':' || audit_row.actor_kind::text
  from app.audit_events as audit_row where audit_row.action = 'market_signals.company_tracking_stopped'
    and audit_row.resource_id = %L$q$, pg_temp.tid(11), pg_temp.mc('exa-363-zeta'))),
  'true:true:member', 'it names the tracker before and the Member who stopped it');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta') - 1, pg_temp.kid(51), pg_temp.tid(13), pg_temp.au(3)),
  'untracked|' || pg_temp.lv('exa-363-zeta') || '|true', 'the same key and request replays the answer');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta'), pg_temp.kid(51), pg_temp.tid(13), pg_temp.au(3)),
  'idempotency_conflict|' || pg_temp.lv('exa-363-zeta') || '|false', 'the same key for another request is a conflict');
select is(pg_temp.unt(pg_temp.mc('exa-363-zeta'), pg_temp.lv('exa-363-zeta'), pg_temp.kid(52)),
  'unchanged|' || pg_temp.lv('exa-363-zeta') || '|false', 'a company no Member tracks is unchanged');
select is(pg_temp.audits('market_signals.company_tracking_stopped'), 1, 'and writes no second audit row');

-- ---------------------------------------------------------------------------
-- Dormancy: a Member's tracking keeps a company, a peer follows the existing rule
-- ---------------------------------------------------------------------------

create function pg_temp.pass(p_day date) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result.outcome from private.settle_market_company_tracking(%L) as result$q$, p_day))
$function$;
grant execute on function pg_temp.pass(date) to public;

select is(pg_temp.track('exa-363-da', 'Dormancy A', null), 'tracked', 'a company with no Role and no score');
select pg_temp.x($q$update app.market_companies set tracked_by_member_id = pg_temp.tid(11),
  tracked_by_member_at = pg_catalog.now(), quiet_since = date '2030-12-01'
  where exa_company_id = 'exa-363-da'$q$);
select is(pg_temp.track('exa-363-db', 'Dormancy B', null), 'tracked', 'and one that was dormant');
select pg_temp.x($q$update app.market_companies set tracked_by_member_id = pg_temp.tid(11),
  tracked_by_member_at = pg_catalog.now(), tracking_status = 'dormant', quiet_since = date '2030-01-01'
  where exa_company_id = 'exa-363-db'$q$);
select is(pg_temp.mrow('exa-363-da') || ' ' || pg_temp.mrow('exa-363-db') || ' ' || pg_temp.mrow('exa-363-peer3'),
  'tracked:role_target:2030-12-01:m11 dormant:role_target:2030-01-01:m11 tracked:peer:-:-',
  'one has been quiet for 91 days, one is dormant and a Member tracks both, and a peer is tracked');
select is(pg_temp.pass(date '2031-03-01'), 'settled', 'the dormancy pass of a day settles');
select is(pg_temp.mrow('exa-363-da'), 'tracked:role_target:-:m11',
  'a company a Member tracks has its quiet day cleared, though it was quiet for 91 days');
select is(pg_temp.mrow('exa-363-db'), 'tracked:role_target:-:m11', 'a dormant one is revived');
select is(pg_temp.mrow('exa-363-peer3'), 'tracked:peer:2031-03-01:-', 'a peer with no pointer is quieted by the existing rule');
select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:2031-03-01:-',
  'and so is the company whose Member stopped tracking it');
select is(pg_temp.pass(date '2031-03-01'), 'already_settled', 'a day is settled once');
select is(pg_temp.pass(date '2031-03-02'), 'settled', 'the next day settles');
select is(pg_temp.mrow('exa-363-zeta'), 'tracked:member:2031-03-01:-', 'and keeps the day it first went quiet');
select is(pg_temp.pass(date '2031-05-31'), 'settled', 'a pass 90 days after the first quiet day settles');
select is(pg_temp.mrow('exa-363-peer3') || ' ' || pg_temp.mrow('exa-363-zeta'),
  'dormant:peer:2031-03-01:- dormant:member:2031-03-01:-',
  'a peer and a company nobody tracks any more go dormant by the existing rule');
select is(pg_temp.mrow('exa-363-da') || ' ' || pg_temp.mrow('exa-363-db'),
  'tracked:role_target:-:m11 tracked:role_target:-:m11', 'while the Member-tracked companies stay tracked');

-- The repair sweep attaches what the trigger skipped.
select pg_temp.x($q$delete from app.market_company_identifiers
  where kind = 'domain' and value = 't1.trigger363.example.test'$q$);
select is(pg_temp.idents('exa-363-t1'),
  'crust_id=crust-363-t1/market_row,exa_id=exa-363-t1/market_row', 'an identifier is missing from a company');
select pg_temp.x($q$alter table app.market_companies disable trigger market_companies_identifiers_sync$q$);
select pg_temp.x($q$insert into app.market_companies (exa_company_id, name, domain, entry_reason, created_at) values
  ('exa-363-rp1', 'Repair One', 'rp363.example.test', 'role_target', '2026-02-01 00:00:00+00'),
  ('exa-363-rp2', 'Repair Two', 'RP363.example.test', 'role_target', '2026-02-02 00:00:00+00')$q$);
select pg_temp.x($q$alter table app.market_companies enable trigger market_companies_identifiers_sync$q$);
select is(pg_temp.idents('exa-363-rp1') || ' ' || pg_temp.conflicts('exa-363-rp'), '- -',
  'two companies were written while the trigger was off, so they hold nothing and conflict nowhere');
select is(pg_temp.pass(date '2031-06-01'), 'settled', 'the next pass repairs');
select is(pg_temp.idents('exa-363-t1'),
  'crust_id=crust-363-t1/market_row,domain=t1.trigger363.example.test/repair,exa_id=exa-363-t1/market_row',
  'it attached the missing identifier');
select is(pg_temp.idents('exa-363-rp1') || ' ' || pg_temp.idents('exa-363-rp2'),
  'domain=rp363.example.test/repair,exa_id=exa-363-rp1/repair exa_id=exa-363-rp2/repair',
  'and the Exa ids, and the domain to the first company in Exa id order');
select is(pg_temp.conflicts('exa-363-rp'), 'domain:open:repair:exa-363-rp1>exa-363-rp2',
  'and recorded the conflict the trigger skipped');
select is(pg_temp.conflicts('exa-363-t'), 'domain:open:market_row:exa-363-t1>exa-363-t2',
  'while the conflict that was already open is not duplicated');

-- ---------------------------------------------------------------------------
-- Identifier conflicts: list and resolve
-- ---------------------------------------------------------------------------

create function pg_temp.cid(p_holder text, p_claimant text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select conflict_row.id::text
    from app.market_company_identifier_conflicts as conflict_row
    join app.market_companies as holder_row on holder_row.id = conflict_row.holder_market_company_id
    join app.market_companies as claimant_row on claimant_row.id = conflict_row.claimant_market_company_id
    where holder_row.exa_company_id = %L and claimant_row.exa_company_id = %L$q$, p_holder, p_claimant))::uuid
$function$;
create function pg_temp.clv(p_conflict uuid) returns bigint language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select lock_version::text from app.market_company_identifier_conflicts
    where id = %L$q$, p_conflict))::bigint
$function$;
create function pg_temp.rsv(p_conflict uuid, p_resolution text, p_expected bigint,
  p_actor uuid default pg_temp.tid(11), p_auth uuid default pg_temp.au(1)) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.lock_version::text, '-')
    from private.resolve_market_company_identifier_conflict(%L, %L, %L, %L, %L, %L) as door$q$,
    p_actor, p_auth, p_conflict, p_resolution, p_expected, pg_temp.tid(91)))
$function$;
create function pg_temp.lst(p_actor uuid default pg_temp.tid(11), p_auth uuid default pg_temp.au(1))
returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(pg_catalog.jsonb_array_length(door.conflicts_json -> 'conflicts')::text, '-')
      || '|' || coalesce(door.conflicts_json ->> 'truncated', '-') || '|' || coalesce((
        select pg_catalog.string_agg((entry.conflict -> 'holder' ->> 'exaCompanyId') || '>'
          || (entry.conflict -> 'claimant' ->> 'exaCompanyId'), ',' order by entry.position)
        from pg_catalog.jsonb_array_elements(door.conflicts_json -> 'conflicts')
          with ordinality as entry(conflict, position)), '-')
    from private.load_market_company_identifier_conflicts(%L, %L) as door$q$, p_actor, p_auth))
$function$;
create function pg_temp.lstkeys() returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
        from pg_catalog.jsonb_object_keys((door.conflicts_json -> 'conflicts') -> 0) as entry(key))
      || '/' || (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
        from pg_catalog.jsonb_object_keys((door.conflicts_json -> 'conflicts') -> 0 -> 'holder') as entry(key))
    from private.load_market_company_identifier_conflicts(%L, %L) as door$q$, pg_temp.tid(11), pg_temp.au(1)))
$function$;
grant execute on function pg_temp.cid(text, text), pg_temp.clv(uuid),
  pg_temp.rsv(uuid, text, bigint, uuid, uuid), pg_temp.lst(uuid, uuid), pg_temp.lstkeys() to public;

select pg_temp.x($q$update app.market_company_identifier_conflicts as conflict_row set created_at = staged.created_at
  from (values ('exa-363-bf1', timestamptz '2031-02-01 00:00:00+00'), ('exa-363-t1', '2031-02-02 00:00:00+00'),
    ('exa-363-pb', '2031-02-03 00:00:00+00'), ('exa-363-rp1', '2031-02-04 00:00:00+00'))
    as staged(holder, created_at)
  where conflict_row.holder_market_company_id = (select company_row.id from app.market_companies as company_row
    where company_row.exa_company_id = staged.holder)$q$);
select is(pg_temp.lst(pg_temp.tid(12), pg_temp.au(2)), 'actor_forbidden|-|-|-', 'a revoked Member cannot list conflicts');
select is(pg_temp.lst(),
  'loaded|4|false|exa-363-bf1>exa-363-bf2,exa-363-t1>exa-363-t2,exa-363-pb>exa-363-pa,exa-363-rp1>exa-363-rp2',
  'the open conflicts are listed with both companies, oldest first');
select is(pg_temp.lstkeys(),
  'claimant,conflictId,createdAt,holder,kind,lockVersion,source,value/domain,exaCompanyId,marketCompanyId,name',
  'each names the identifier and both companies, and the lock version to resolve against');

select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), 'kept_holder', 0, pg_temp.tid(12), pg_temp.au(2)),
  'actor_forbidden|-', 'a revoked Member cannot resolve one');
select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), 'merged', 0), 'invalid_request|-',
  'a resolution that is neither kept_holder nor moved_to_claimant is invalid');
select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), null, 0), 'invalid_request|-', 'and so is none');
select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), 'kept_holder', -1), 'invalid_request|-',
  'and a negative lock version');
select is(pg_temp.rsv(pg_temp.tid(97), 'kept_holder', 0), 'not_found|-', 'an unknown conflict is not found');
select is(pg_temp.rsv(pg_temp.cid('exa-363-pb', 'exa-363-pa'), 'kept_holder', 99), 'conflict|0',
  'a lock version the Member did not read is a conflict');
select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), 'kept_holder', 0), 'resolved|1',
  'a Member keeps the holder');
select is(pg_temp.conflicts('exa-363-bf'), 'domain:resolved:backfill:exa-363-bf1>exa-363-bf2',
  'the conflict is closed');
select is(pg_temp.q($q$select (conflict_row.resolution || ':' || (conflict_row.resolved_by_member_id is not null)::text)
  from app.market_company_identifier_conflicts as conflict_row where conflict_row.value = 'acme363.com'$q$),
  'kept_holder:true', 'with its resolution and resolver');
select is(pg_temp.idents('exa-363-bf1') || ' ' || pg_temp.idents('exa-363-bf2'),
  'crust_id=crust-363-1/backfill,domain=acme363.com/backfill,exa_id=exa-363-bf1/backfill exa_id=exa-363-bf2/backfill',
  'and nothing moved');
select is(pg_temp.rsv(pg_temp.cid('exa-363-bf1', 'exa-363-bf2'), 'kept_holder', 0), 'unchanged|1',
  'a resolved conflict is unchanged whatever version is asked');
select is(pg_temp.pass(date '2031-06-02'), 'settled', 'a later pass runs');
select is(pg_temp.conflicts('exa-363-bf'), 'domain:resolved:backfill:exa-363-bf1>exa-363-bf2',
  'and does not reopen a resolved pair');
select is(pg_temp.audits('market_signals.identifier_conflict_resolved'), 1, 'one audit row records the resolution');

select is(pg_temp.rsv(pg_temp.cid('exa-363-t1', 'exa-363-t2'), 'moved_to_claimant', 0), 'resolved|1',
  'a Member moves a domain to the claimant');
select is(pg_temp.idents('exa-363-t1') || ' ' || pg_temp.idents('exa-363-t2'),
  'crust_id=crust-363-t1/market_row,exa_id=exa-363-t1/market_row domain=t1.trigger363.example.test/member,exa_id=exa-363-t2/market_row',
  'the identifier now belongs to the claimant, as a Member''s doing');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.before_json ->> 'holderMarketCompanyId' = %L)::text || ':'
    || (audit_row.after_json ->> 'holderMarketCompanyId' = %L)::text || ':' || (audit_row.after_json ->> 'resolution')
    || ':' || (audit_row.after_json::text like '%%363%%' and audit_row.after_json::text like '%%example%%')::text
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$,
  pg_temp.mc('exa-363-t1'), pg_temp.mc('exa-363-t2'), pg_temp.cid('exa-363-t1', 'exa-363-t2'))),
  'true:true:moved_to_claimant:false', 'the audit row names the holder before and after, and no identifier');
select is(pg_temp.pass(date '2031-06-03'), 'settled', 'another pass runs');
select is(pg_temp.conflicts('exa-363-t'), 'domain:resolved:market_row:exa-363-t1>exa-363-t2',
  'and does not reopen the reverse claim of the company that lost the identifier');

select pg_temp.x(pg_catalog.format($q$insert into app.market_company_identifier_conflicts (kind, value,
  holder_market_company_id, claimant_market_company_id, source) values ('exa_id', 'exa-363-contested', %L, %L, 'repair')$q$,
  pg_temp.mc('exa-363-rp1'), pg_temp.mc('exa-363-rp2')));
select is(pg_temp.rsv(pg_temp.q($q$select id::text from app.market_company_identifier_conflicts
  where kind = 'exa_id' and value = 'exa-363-contested'$q$)::uuid, 'moved_to_claimant', 0), 'invalid_request|-',
  'an Exa id never moves');
select is(pg_temp.rsv(pg_temp.q($q$select id::text from app.market_company_identifier_conflicts
  where kind = 'exa_id' and value = 'exa-363-contested'$q$)::uuid, 'kept_holder', 0), 'stale|0',
  'and a conflict over an identifier nobody holds is stale and stays open');

select pg_temp.x(pg_catalog.format($q$update app.market_company_identifiers set market_company_id = %L
  where kind = 'domain' and value = 'rp363.example.test'$q$, pg_temp.mc('exa-363-rp2')));
select is(pg_temp.rsv(pg_temp.cid('exa-363-rp1', 'exa-363-rp2'), 'kept_holder', 0), 'stale|0',
  'a holder that is no longer the recorded one is stale');
select is(pg_temp.conflicts('exa-363-rp'), 'domain:open:repair:exa-363-rp1>exa-363-rp2,exa_id:open:repair:exa-363-rp1>exa-363-rp2',
  'and the conflict stays open');

select is(pg_temp.track('exa-363-mh', 'Move Holder', 'mh363.example.test'), 'tracked', 'a holder of a domain');
select is(pg_temp.track('exa-363-mc1', 'Move Claimant One', 'MH363.example.test'), 'tracked', 'one claimant');
select is(pg_temp.track('exa-363-mc2', 'Move Claimant Two', 'https://mh363.example.test/x'), 'tracked', 'and another');
select is(pg_temp.conflicts('exa-363-mh'), 'domain:open:market_row:exa-363-mh>exa-363-mc1,domain:open:market_row:exa-363-mh>exa-363-mc2',
  'two open conflicts name the same holder');
select is(pg_temp.rsv(pg_temp.cid('exa-363-mh', 'exa-363-mc1'), 'moved_to_claimant', 0), 'resolved|1',
  'the identifier moves to the first claimant');
select is(pg_temp.conflicts('exa-363-m'),
  'domain:open:market_row:exa-363-mc1>exa-363-mc2,domain:resolved:market_row:exa-363-mh>exa-363-mc1',
  'the other open conflict now names the new holder');
select is(pg_temp.rsv(pg_temp.cid('exa-363-mc1', 'exa-363-mc2'), 'kept_holder', 1), 'resolved|2',
  'and a Member can resolve it against the lock version the move left');

-- ---------------------------------------------------------------------------
-- Separation from the evaluator's company facts
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.strpos(proc_row.prosrc, 'market_compan') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0), 0,
  'no private function names both the market tables and company_facts');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join tc_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where pg_catalog.strpos(proc_row.prosrc, 'company_facts') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'company_headcount_history') > 0
    or pg_catalog.strpos(proc_row.prosrc, 'company_funding_rounds') > 0), 0,
  'and none of this change''s functions reads the evaluator cache');

-- ---------------------------------------------------------------------------
-- Many companies: the backfill and the repair hold no unbounded number of locks
-- ---------------------------------------------------------------------------

select pg_temp.x($q$alter table app.market_companies disable trigger market_companies_identifiers_sync$q$);
select pg_temp.x($q$insert into app.market_companies (exa_company_id, name, domain, entry_reason, created_at)
  select 'exa-363-bulk-bf-' || pg_catalog.lpad(n::text, 5, '0'), 'Bulk Backfill ' || n::text,
    'bulkbf' || n::text || '.example.test', 'role_target', '2026-03-01 00:00:00+00'
  from pg_catalog.generate_series(1, 2000) as n$q$);
select is(pg_temp.q('select private.backfill_market_company_identifiers()::text'), '4000',
  'the backfill of 2,000 companies attaches an Exa id and a domain for each, with no lock for any');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where company_row.exa_company_id like 'exa-363-bulk-bf-%'$q$), 4000, 'and they are all held');
select is(pg_temp.q('select private.backfill_market_company_identifiers()::text'), '0',
  'a second backfill attaches nothing');
select pg_temp.x($q$insert into app.market_companies (exa_company_id, name, entry_reason, created_at)
  select 'exa-363-bulk-rp-' || pg_catalog.lpad(n::text, 4, '0'), 'Bulk Repair ' || n::text,
    'role_target', '2026-03-02 00:00:00+00'
  from pg_catalog.generate_series(1, 600) as n$q$);
select pg_temp.x($q$alter table app.market_companies enable trigger market_companies_identifiers_sync$q$);
select is(pg_temp.pass(date '2031-07-01'), 'settled', 'a pass over 600 companies that hold no identifier settles');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where company_row.exa_company_id like 'exa-363-bulk-rp-%'$q$), 500,
  'and its repair attaches at most 500 identifiers, so it holds at most that many locks');
select is(pg_temp.pass(date '2031-07-02'), 'settled', 'the next pass settles');
select is(pg_temp.n($q$select pg_catalog.count(*)::text from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where company_row.exa_company_id like 'exa-363-bulk-rp-%'$q$), 600, 'and repairs the rest');

select finish();
rollback;
