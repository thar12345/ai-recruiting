-- PRO-659. An operator changes the autonomous sourcing settings without a release. A change is one
-- append-only, exported row; an after-insert trigger writes the matching policy version with the same
-- id and number, so cycles keep pinning a version, and a restore that loads the change rows makes the
-- trigger write the versions again. The doors are granted to no runtime but the web read. Every
-- acceptance criterion the database can see is one of the stories below; the two sessions that race
-- are in the target list concurrency lane.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time, and
-- every policy version and change it writes is undone with it.
begin;
select plan(209);

create temporary table pc_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into pc_objects (signature, runtime_role, volatility) values
  ('private.autonomous_sourcing_policy_limits()', null, 'i'),
  ('private.autonomous_sourcing_policy_settings(app.autonomous_sourcing_policy_versions)', null, 'i'),
  ('private.autonomous_sourcing_policy_setting_problems(jsonb, boolean)', null, 'i'),
  ('private.autonomous_sourcing_policy_settings_are_valid(jsonb)', null, 'i'),
  ('private.materialize_autonomous_sourcing_policy_change()', null, 'v'),
  ('private.guard_autonomous_sourcing_policy_version_origin()', null, 'v'),
  ('private.current_autonomous_sourcing_policy()', null, 's'),
  ('private.set_autonomous_sourcing_policy(uuid, integer, jsonb, text)', null, 'v'),
  ('private.describe_autonomous_sourcing_policy(integer)', null, 's'),
  ('private.load_autonomous_sourcing_policy(uuid, uuid)', 'provena_web', 's');
grant select on pc_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants and structure
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from pc_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  10, 'the helpers, the two trigger functions and the three doors exist');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join pc_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'autonomous_sourcing_policy_limits:i:true:true,autonomous_sourcing_policy_setting_problems:i:true:true,'
  || 'autonomous_sourcing_policy_settings:i:true:true,autonomous_sourcing_policy_settings_are_valid:i:true:true,'
  || 'current_autonomous_sourcing_policy:s:true:true,describe_autonomous_sourcing_policy:s:true:true,'
  || 'guard_autonomous_sourcing_policy_version_origin:v:true:true,'
  || 'load_autonomous_sourcing_policy:s:true:true,materialize_autonomous_sourcing_policy_change:v:true:true,'
  || 'set_autonomous_sourcing_policy:v:true:true',
  'the helpers are immutable, the reads stable and the set door and the two trigger functions volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from pc_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the web runtime runs the read door, and no role runs the set door, the describe door or a helper');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('set_autonomous_sourcing_policy', 'describe_autonomous_sourcing_policy')
    and (pg_catalog.has_function_privilege('provena_web', proc_row.oid, 'EXECUTE')
      or pg_catalog.has_function_privilege('provena_worker', proc_row.oid, 'EXECUTE'))),
  0, 'neither runtime role runs the set or the describe door');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-659.%'),
  9, 'nine functions carry a comment of this ticket and the replaced one names it beside its own');
select is((select pg_catalog.obj_description(
    'private.current_autonomous_sourcing_policy()'::pg_catalog.regprocedure, 'pg_proc')
    like 'PRO-631, PRO-659.%'), true,
  'the current policy function keeps its own ticket and adds this one');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || type_row.typname
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_type as type_row on type_row.oid = attribute_row.atttypid
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,version_number:int4:true,base_version_number:int4:true,settings_json:jsonb:true,'
  || 'changed_keys:_text:true,change_reason:text:true,actor_member_id:uuid:true,created_at:timestamptz:true',
  'the change table has eight not null columns');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass),
  8, 'the table and its seven columns carry a comment');
select is((select pg_catalog.obj_description(
    'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass, 'pg_class') like 'PRO-659.%'),
  true, 'the table''s names this ticket');
select is((select pg_catalog.string_agg(constraint_row.conname || ':' || constraint_row.contype::text
    || ':' || constraint_row.convalidated::text, ',' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass),
  'autonomous_sourcing_policy_changes_actor_fkey:f:true,autonomous_sourcing_policy_changes_base_check:c:true,'
  || 'autonomous_sourcing_policy_changes_keys_check:c:true,autonomous_sourcing_policy_changes_materialize:t:true,'
  || 'autonomous_sourcing_policy_changes_pkey:p:true,'
  || 'autonomous_sourcing_policy_changes_reason_check:c:true,autonomous_sourcing_policy_changes_settings_check:c:true,'
  || 'autonomous_sourcing_policy_changes_version_check:c:true,autonomous_sourcing_policy_changes_version_key:u:true',
  'the table has its key, its unique version, its Member key, five checks and its mirror constraint trigger, all validated');
select is((select constraint_row.confdeltype::text from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_policy_changes_actor_fkey'), 'r',
  'the Member key restricts a delete');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer from (
    select conname::text as name from pg_catalog.pg_constraint
      where conrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
    union all select tgname::text from pg_catalog.pg_trigger
      where tgrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass and not tgisinternal
    union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      join pc_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select 'autonomous_sourcing_policy_changes') as named),
  49, 'the longest identifier this change adds is 49 characters, under the 63 character cut');
select is((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass),
  true, 'row level security is on');
select is((select pg_catalog.string_agg(policy_row.polname || ':' || policy_row.polcmd::text
    || ':' || policy_row.polroles::regrole[]::text, ',')
  from pg_catalog.pg_policy as policy_row
  where policy_row.polrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass),
  'backup_select:r:{provena_backup}', 'the one policy lets the backup role read');
select is((select pg_catalog.string_agg(role_name || ':' || privilege, ',' order by role_name, privilege)
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
      ('public')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
      ('TRIGGER')) as privilege_name(privilege)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_policy_changes', privilege_name.privilege)),
  'provena_backup:SELECT', 'only the backup role has a table privilege, and only to read');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgtype::text
    || ':' || trigger_row.tgenabled::text || ':' || (trigger_row.tgconstraint <> 0)::text, ','
    order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_policy_changes'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'autonomous_sourcing_policy_changes_immutable:27:O:false,autonomous_sourcing_policy_changes_materialize:5:O:true',
  'a row trigger before an update or delete, and an after-insert constraint trigger a snapshot restore keeps, both enabled');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgtype::text
    || ':' || trigger_row.tgenabled::text || ':' || (trigger_row.tgconstraint <> 0)::text, ','
    order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'autonomous_sourcing_policy_versions_immutable:27:O:false,autonomous_sourcing_policy_versions_operator_guard:5:O:true',
  'the version table has its immutability trigger and an after-insert constraint guard a snapshot restore keeps, both enabled');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261124031110'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261123224907' and revision.revision <= '20261124031110'), 1,
  'and it is the only revision after the market signal reads up to its own');

-- The migration seeded no change: a fresh database has the one seeded version and no change row.
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_changes), 0,
  'a fresh database holds no change row, so the backfill had nothing to record');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions), 1,
  'and exactly one policy version');
select is((select policy_row.id::text || ':' || policy_row.version_number || ':' || policy_row.origin
    || ':' || coalesce(policy_row.created_by_member_id::text, '-')
    || ':' || coalesce(policy_row.change_reason, '-')
  from app.autonomous_sourcing_policy_versions as policy_row),
  'a5000000-0000-4000-8000-000000000001:1:migration:-:-', 'which is the seed, unchanged');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_backup to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035101'),
  ('00000000-0000-4000-8000-000000035102'),
  ('00000000-0000-4000-8000-000000035103');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000351' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

-- Helpers read and write as the table owner role and hand the caller's role back.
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.callj(text, text) to public;

-- The set door as the table owner, as the command calls it: the outcome, the version, the keys changed,
-- the Roles over their cap and the problems, as one line.
create function pg_temp.door(p_expected integer, p_changes text, p_reason text,
  p_actor uuid default pg_temp.tid(11)) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select door.outcome || '|' || coalesce(door.version_number::text, '-')
      || '|' || coalesce(door.changed_keys::text, '-') || '|' || coalesce(door.roles_over_monthly_cap::text, '-')
      || '|' || coalesce(door.problems::text, '-')
    from private.set_autonomous_sourcing_policy(%L, %L, %L::jsonb, %L) as door$q$,
    p_actor, p_expected, p_changes, p_reason))
$function$;
grant execute on function pg_temp.door(integer, text, text, uuid) to public;

-- What the settings document checker answers, compactly: setting:code:minimum:maximum, in order.
create function pg_temp.problems(p_settings text, p_complete boolean default true) returns text
language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(problem.setting_key || ':' || problem.problem
      || ':' || coalesce(problem.minimum::text, '-') || ':' || coalesce(problem.maximum::text, '-'), ',')
    from private.autonomous_sourcing_policy_setting_problems(%L::jsonb, %L) with ordinality
      as problem(setting_key, problem, minimum, maximum, item_order)$q$, p_settings, p_complete)), 'none')
$function$;
-- The seeded version's settings with the given ones laid over them, as text.
create function pg_temp.over(p_changes text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (private.autonomous_sourcing_policy_settings(policy_row)
      || %L::jsonb)::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$, p_changes))
$function$;
grant execute on function pg_temp.problems(text, boolean), pg_temp.over(text) to public;

create function pg_temp.changes_now() returns integer language sql as $function$
  select pg_temp.q('select count(*)::text from app.autonomous_sourcing_policy_changes')::integer
$function$;
create function pg_temp.versions_now() returns integer language sql as $function$
  select pg_temp.q('select count(*)::text from app.autonomous_sourcing_policy_versions')::integer
$function$;
-- The audit rows of this suite: the table is append-only, so rows a lane left before it are not counted.
create function pg_temp.audits_now() returns integer language sql as $function$
  select pg_temp.q($q$select count(*)::text from app.audit_events
    where action = 'autonomous_sourcing.policy_changed'
      and recorded_at = pg_catalog.transaction_timestamp()$q$)::integer
$function$;
create function pg_temp.current_text() returns text language sql as $function$
  select pg_temp.q($q$select current_policy.version_number || ':' || current_policy.origin
    from private.current_autonomous_sourcing_policy() as current_policy$q$)
$function$;
grant execute on function pg_temp.changes_now(), pg_temp.versions_now(), pg_temp.audits_now(),
  pg_temp.current_text() to public;

-- ---------------------------------------------------------------------------
-- Fixtures: Members, a Company and the Roles of the stories
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035101',
   'policy-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000035102',
   'policy-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000035103',
   'policy-second@example.test', null, 'active', null);
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Policy Alpha', 'policy-alpha', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'policy-fixture', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- A Role whose approved Role Brain holds a must-have and a target company, with its switch on and no
-- cycle yet.
create function pg_temp.mk_role(p_n integer) returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Policy Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'policy-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id,
    latest_approved_version_id = approved_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer) to public;
create function pg_temp.new_role(p_n integer) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  perform pg_temp.mk_role(p_n);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.new_role(integer) to public;
reset role;

-- A valid persona for a target, the way the persona stage stores one.
create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.pj(uuid) to public;

-- One visit of the cron to one Role, as the worker runtime, and what it answered.
create function pg_temp.wcall(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select to_jsonb(call_row) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.sw(p_role integer) returns text language sql as $function$
  select (visit.answer ->> 'outcome') || ':' || coalesce(visit.answer ->> 'state', '-') || ':'
    || coalesce(visit.answer ->> 'cleared_reason', '-')
  from (select pg_temp.wcall(pg_catalog.format(
    'select * from private.advance_autonomous_sourcing_role(%L, %L)',
    pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid())) as answer) as visit
$function$;
-- What the engine would do now: state, the pause condition, the stored pause whose cause is gone, and
-- the trigger a start would carry.
create function pg_temp.adv(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select state_row.state || ':' || coalesce(state_row.pause_condition, '-')
    || ':' || coalesce(state_row.cleared_reason, '-') || ':' || coalesce(state_row.start_trigger, '-')
    from private.autonomous_sourcing_advance_state(%L) as state_row$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.pause_of(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(setting_row.pause_reason, '-') || ':' || setting_row.lock_version::text
    from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.pinned(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.policy_version_id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.wcall(text), pg_temp.sw(integer), pg_temp.adv(integer),
  pg_temp.pause_of(integer), pg_temp.cyc(integer), pg_temp.pinned(integer) to public;

-- The cycle's claim turns the Role Brain's target company into a mentioned target waiting for a lookup,
-- and mints the claim token the lookup door fences on.
create temporary table claim_tokens (role_number integer primary key, claim_token uuid not null)
  on commit drop;
grant all on claim_tokens to public;
create function pg_temp.claim(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; claimed record;
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(pg_temp.cyc(p_role));
  execute pg_catalog.format('set local role %I', caller);
  if claimed.claim_token is not null then
    insert into claim_tokens values (p_role, claimed.claim_token);
  end if;
  return claimed.outcome;
end
$function$;
create function pg_temp.begin_lookup(p_role integer) returns text language plpgsql as $function$
declare
  caller text := current_user;
  begun record;
  target_id uuid := pg_temp.q(pg_catalog.format($q$select target_row.id::text
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.rank = 1$q$, pg_temp.tid(p_role * 100)))::uuid;
begin
  set local role provena_worker;
  select * into begun from private.begin_autonomous_sourcing_target_lookup(
    pg_temp.cyc(p_role), (select token_row.claim_token from claim_tokens as token_row
      where token_row.role_number = p_role), target_id, null);
  execute pg_catalog.format('set local role %I', caller);
  return begun.outcome;
end
$function$;
grant execute on function pg_temp.claim(integer), pg_temp.begin_lookup(integer) to public;

-- A cycle a door opened, taken up to its judge stage and ended with nothing queued: what a Role the
-- sweep may pause looks like.
create function pg_temp.end_cycle(p_role integer) returns void language plpgsql as $function$
declare
  caller text := current_user;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(pg_temp.cyc(p_role));
  if claimed.outcome <> 'claimed' then
    raise exception 'cycle not claimed: %', claimed.outcome;
  end if;
  perform 1 from private.release_autonomous_sourcing_cycle(pg_temp.cyc(p_role), claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || p_role::text || '-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1,
    'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), pg_temp.cyc(p_role), target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = pg_temp.cyc(p_role);
  update app.autonomous_sourcing_target_list_builds set status = 'completed',
    completed_at = pg_catalog.now()
  where role_id = pg_temp.tid(p_role * 100) and status in ('queued', 'researching', 'confirming');
  update app.autonomous_sourcing_cycles set status = 'completed',
    completed_at = pg_catalog.now(), queued_count = 0, judged_count = 0,
    reject_sample_drawn_at = pg_catalog.now()
  where id = pg_temp.cyc(p_role);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.end_cycle(integer) to public;

-- ---------------------------------------------------------------------------
-- The limits, and the check that holds a document to them
-- ---------------------------------------------------------------------------

-- Every limit of a setting lies inside the column's own check: a version row with the setting at its
-- minimum, and at its maximum, is accepted by the table.
create function pg_temp.bounds_refused() returns text language plpgsql as $function$
declare
  caller text := current_user;
  limit_row record;
  bound numeric;
  refused text[] := '{}';
  seed_row app.autonomous_sourcing_policy_versions%rowtype;
begin
  set local role provena_migrator;
  select * into seed_row from app.autonomous_sourcing_policy_versions where version_number = 1;
  for limit_row in select * from private.autonomous_sourcing_policy_limits()
    where kind = 'integer' order by ordinal
  loop
    foreach bound in array array[limit_row.minimum, limit_row.maximum] loop
      begin
        insert into app.autonomous_sourcing_policy_versions
        select version_row.* from pg_catalog.jsonb_populate_record(seed_row,
          pg_catalog.jsonb_build_object(limit_row.setting_key, bound, 'id', pg_catalog.gen_random_uuid(),
            'version_number', 99)) as version_row;
        raise exception using errcode = 'PT999', message = 'undo';
      exception
        when sqlstate 'PT999' then null;
        when others then refused := refused || (limit_row.setting_key || '=' || bound::text);
      end;
    end loop;
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return case when pg_catalog.cardinality(refused) = 0 then 'none'
    else pg_catalog.array_to_string(refused, ',') end;
end
$function$;
grant execute on function pg_temp.bounds_refused() to public;

select is(pg_temp.q('select count(*)::text from private.autonomous_sourcing_policy_limits()'), '37',
  'there are 37 limits, one for each policy setting');
select is(pg_temp.q($q$select pg_catalog.string_agg(limits.setting_key, ',' order by limits.ordinal)
    from private.autonomous_sourcing_policy_limits() as limits$q$),
  (select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
    from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
      and attribute_row.attnum > 0 and not attribute_row.attisdropped
      and attribute_row.attname not in ('id', 'version_number', 'origin', 'created_by_member_id',
        'change_reason', 'created_at')),
  'in the column order of the policy table, with no column left out and none added');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
    from pg_catalog.jsonb_object_keys(private.autonomous_sourcing_policy_settings(
      (select policy_row from app.autonomous_sourcing_policy_versions as policy_row
        where policy_row.version_number = 1))) as bounded_key
    full join private.autonomous_sourcing_policy_limits() as limits
      on limits.setting_key = bounded_key
    where limits.setting_key is null or bounded_key is null$q$),
  '0', 'a version''s settings are exactly the bounded settings');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_policy_limits() as limits
    where limits.kind = 'integer'
      and ((private.autonomous_sourcing_policy_settings(
          (select policy_row from app.autonomous_sourcing_policy_versions as policy_row
            where policy_row.version_number = 1)) ->> limits.setting_key)::numeric
        not between limits.minimum and limits.maximum)$q$),
  '0', 'every seeded value is inside its limits');
select is(pg_temp.bounds_refused(), 'none',
  'every minimum and maximum is accepted by the column''s own check');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions), 1,
  'and the check wrote no version');

select is(pg_temp.problems(pg_temp.over('{}')), 'none', 'the seeded settings have no problem');
select is(pg_temp.problems(pg_temp.over('{"profiles_per_company": 101}')),
  'profiles_per_company:above_maximum:1:100', 'a value above its maximum names the setting and its limits');
select is(pg_temp.problems(pg_temp.over('{"reject_sample_percent": -1}')),
  'reject_sample_percent:below_minimum:0:100', 'a value below its minimum names them too');
select is(pg_temp.problems(pg_temp.over('{"profiles_per_company": 100}')), 'none', 'the maximum itself is accepted');
select is(pg_temp.problems(pg_temp.over('{"reject_sample_percent": 0}')), 'none', 'and the minimum');
select is((select pg_catalog.string_agg(pg_temp.problems(pg_temp.over(pg_catalog.format(
      '{"companies_per_cycle": %s}', bad.bad_value))), '|' order by bad.item_order)
  from (values (1, '5.0'), (2, '1.5'), (3, '"5"'), (4, 'null'), (5, 'true'), (6, '[5]'),
    (7, '{"a": 5}')) as bad(item_order, bad_value)),
  'companies_per_cycle:not_an_integer:1:50|companies_per_cycle:not_an_integer:1:50|'
  || 'companies_per_cycle:not_an_integer:1:50|companies_per_cycle:not_an_integer:1:50|'
  || 'companies_per_cycle:not_an_integer:1:50|companies_per_cycle:not_an_integer:1:50|'
  || 'companies_per_cycle:not_an_integer:1:50',
  'a number written with a fraction, a string, a null, a boolean, an array and an object are not integers');
select is(pg_temp.problems(pg_temp.over('{"companies_per_cycle": 1e3}')),
  'companies_per_cycle:above_maximum:1:50', 'and a number written with an exponent is read as the whole number it is');
select is(pg_temp.problems(pg_temp.over('{"zzz": 1, "Zeta": 2, "aaa": 3}')),
  'Zeta:unknown_setting:-:-,aaa:unknown_setting:-:-,zzz:unknown_setting:-:-',
  'unknown keys are listed in byte order');
select is(pg_temp.problems(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(policy_row)
    - 'reject_sample_max')::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$)), 'reject_sample_max:missing_setting:-:-',
  'a setting a complete document lacks is named');
select is(pg_temp.problems(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(policy_row)
    - 'reject_sample_max')::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$), false), 'none',
  'and an older snapshot that lacks it is valid');
select is(pg_temp.problems('[1]'), 'settings:unknown_setting:-:-', 'a document that is not an object is refused');
select is(pg_temp.problems('5'), 'settings:unknown_setting:-:-', 'whatever it is');
select is(pg_temp.problems(pg_temp.over('{"market_signal_rules_json": {"schemaVersion": 2}}')),
  'market_signal_rules_json:invalid_rules:-:-', 'an invalid rules document is named');
select is(pg_temp.problems(pg_temp.over('{"market_signal_rules_json": null}')),
  'market_signal_rules_json:invalid_rules:-:-', 'and a null one');
select is(pg_temp.problems(pg_temp.over('{"cycle_cap_micro_usd": 600000000}')),
  'cycle_cap_micro_usd:cycle_cap_above_monthly_cap:1000000:500000000',
  'a cycle cap above the monthly cap names the cycle cap and the monthly cap as its maximum');
select is(pg_temp.problems(pg_temp.over('{"cycle_cap_micro_usd": 500000000}')), 'none',
  'a cycle cap equal to the monthly cap is accepted');
select is(pg_temp.problems(pg_temp.over('{"monthly_role_cap_micro_usd": 50000000}')),
  'cycle_cap_micro_usd:cycle_cap_above_monthly_cap:1000000:50000000',
  'lowering the monthly cap under the cycle cap names the cycle cap');
select is(pg_temp.problems(pg_temp.over('{"market_daily_cap_micro_usd": 30000000}')),
  'market_backfill_daily_limit_micro_usd:backfill_limit_above_market_cap:1:30000000',
  'a market backfill limit above the market day''s cap is named');
select is(pg_temp.problems(pg_temp.over('{"market_daily_cap_micro_usd": 1000000, "market_backfill_daily_limit_micro_usd": 1000000, "market_news_reserve_micro_usd": 2000000}')),
  'market_news_reserve_micro_usd:reserve_above_market_cap:10000:1000000',
  'and so is a news reserve above it');
select is(pg_temp.problems(pg_temp.over('{"market_daily_cap_micro_usd": 1000000, "market_backfill_daily_limit_micro_usd": 1000000, "market_lookup_reserve_micro_usd": 1000000}')),
  'none', 'a lookup reserve at its own maximum fits the smallest market day cap');
select is(pg_temp.problems(pg_temp.over('{"market_targets_per_cycle": 31}')),
  'market_targets_per_cycle:market_targets_per_cycle_above_max:0:30',
  'the market group''s per-cycle number above its maximum is named');
select is(pg_temp.problems(pg_temp.over('{"market_targets_per_cycle": 30}')), 'none', 'equal is accepted');
select is(pg_temp.problems(pg_temp.over('{"market_targets_max": 0}')), 'none',
  'a maximum of 0 switches the group off, however many a cycle may add');
select is(pg_temp.problems(pg_temp.over('{"market_targets_per_cycle": 0}')), 'none',
  'and so does 0 a cycle');
select is(pg_temp.problems(pg_temp.over('{"market_targets_per_cycle": 0, "market_targets_max": 0}')), 'none',
  'or both');
select is(pg_temp.problems(pg_temp.over('{"monthly_role_cap_micro_usd": 10000000001, "cycle_cap_micro_usd": 20000000000}')),
  'cycle_cap_micro_usd:above_maximum:1000000:1000000000,monthly_role_cap_micro_usd:above_maximum:1000000:10000000000',
  'a bad value is named once and no rule between settings is checked with it');
select is(pg_temp.problems(pg_temp.over('{"zzz": 1, "market_top_companies": 0, "profiles_per_company": 0, "market_targets_per_cycle": 40}')),
  'profiles_per_company:below_minimum:1:100,market_top_companies:below_minimum:1:500,zzz:unknown_setting:-:-,'
  || 'market_targets_per_cycle:market_targets_per_cycle_above_max:0:30',
  'problems come in the order of the settings, then the unknown keys, then the rules between settings');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings_are_valid(
      private.autonomous_sourcing_policy_settings(policy_row)))::text
    from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1$q$),
  'true', 'the table check accepts the seeded settings');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings_are_valid('{"zzz": 1}'::jsonb))::text$q$),
  'false', 'and refuses an unknown key');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings_are_valid('{}'::jsonb))::text$q$),
  'true', 'accepts a document that names nothing');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings_are_valid('[]'::jsonb))::text$q$),
  'false', 'refuses one that is not an object');
select is(pg_temp.q($q$select coalesce((private.autonomous_sourcing_policy_settings_are_valid(null))::text, 'null')$q$),
  'false', 'and a null one');

-- ---------------------------------------------------------------------------
-- Criterion 1: one change, one version with the same id and values, one audit row
-- ---------------------------------------------------------------------------

select is(pg_temp.current_text(), '1:migration', 'before any change the current policy is the seed');
select is(pg_temp.door(1, '{"profiles_per_company": 20}', 'Lower the profiles kept per company.'),
  'changed|2|{profiles_per_company}|0|-', 'a change inside the limits is made as version 2');
select is(pg_temp.changes_now(), 1, 'it wrote exactly one change row');
select is(pg_temp.versions_now(), 2, 'and exactly one version row');
select is(pg_temp.audits_now(), 1, 'and exactly one audit row');
select is(pg_temp.current_text(), '2:operator', 'the current policy is the new version');
select is(pg_temp.q($q$select change_row.version_number || '|' || change_row.base_version_number || '|'
    || change_row.changed_keys::text || '|' || change_row.change_reason || '|'
    || change_row.actor_member_id || '|' || (change_row.settings_json ->> 'profiles_per_company')
  from app.autonomous_sourcing_policy_changes as change_row$q$),
  '2|1|{profiles_per_company}|Lower the profiles kept per company.|'
  || '00000000-0000-4000-8000-000003510011|20',
  'the change row holds the version, the version before, the key, the reason, the Member and the value');
select is(pg_temp.q($q$select to_jsonb(version_row) - 'created_at' = (private.autonomous_sourcing_policy_settings(version_row)
      || jsonb_build_object('id', change_row.id, 'version_number', 2, 'origin', 'operator',
        'created_by_member_id', change_row.actor_member_id, 'change_reason', change_row.change_reason))::jsonb
  from app.autonomous_sourcing_policy_changes as change_row
  join app.autonomous_sourcing_policy_versions as version_row on version_row.id = change_row.id$q$)::boolean,
  true, 'the version row has the change row''s id, number, Member, reason and every setting');
select is(pg_temp.q($q$select (version_row.created_at = change_row.created_at)::text
  from app.autonomous_sourcing_policy_changes as change_row
  join app.autonomous_sourcing_policy_versions as version_row on version_row.id = change_row.id$q$),
  'true', 'and the same time');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(version_row) = change_row.settings_json)::text
  from app.autonomous_sourcing_policy_changes as change_row
  join app.autonomous_sourcing_policy_versions as version_row on version_row.id = change_row.id$q$),
  'true', 'the change row''s snapshot is the version''s settings');
select is(pg_temp.q($q$select profiles_per_company || ':' || cycle_cap_micro_usd || ':' || companies_per_cycle
  from private.current_autonomous_sourcing_policy()$q$), '20:75000000:15',
  'the current policy has the new value and keeps every other one');
select is(pg_temp.q($q$select version_row.profiles_per_company || ':' || version_row.origin || ':'
    || coalesce(version_row.created_by_member_id::text, '-')
  from app.autonomous_sourcing_policy_versions as version_row where version_row.version_number = 1$q$),
  '50:migration:-', 'version 1 is untouched');
select is(pg_temp.q($q$select audit_row.actor_kind || '|' || audit_row.member_id || '|' || audit_row.resource_type
    || '|' || (audit_row.resource_id = change_row.id)::text || '|' || audit_row.before_json::text
    || '|' || audit_row.after_json::text
  from app.audit_events as audit_row
  join app.autonomous_sourcing_policy_changes as change_row on change_row.id = audit_row.resource_id
  where audit_row.action = 'autonomous_sourcing.policy_changed'$q$),
  'member|00000000-0000-4000-8000-000003510011|autonomous_sourcing_policy|true|'
  || '{"settings": {"profiles_per_company": 50}, "versionNumber": 1, "policyVersionId": "a5000000-0000-4000-8000-000000000001"}|'
  || (select '{"reason": "Lower the profiles kept per company.", "settings": {"profiles_per_company": 20}, "versionNumber": 2, "policyVersionId": "'
    || change_row.id || '"}' from (select pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes') as id) as change_row),
  'the audit row names the Member, the change, the setting before and after, both version numbers and the reason');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.policy_changed' and after_json::text like '%Lower the profiles kept%'
    and before_json::text not like '%Lower the profiles kept%'$q$), '1', 'the reason is in the after side only');

-- ---------------------------------------------------------------------------
-- Criterion 2: the same values again change nothing, whatever the expected version
-- ---------------------------------------------------------------------------

select is(pg_temp.door(2, '{"profiles_per_company": 20}', 'Lower the profiles kept per company.'),
  'unchanged|2|{}|0|-', 'setting the current value again is unchanged');
select is(pg_temp.door(99, '{"profiles_per_company": 20}', 'Another reason.'),
  'unchanged|2|{}|0|-', 'whatever the expected version, which is not compared');
select is(pg_temp.door(1, '{"profiles_per_company": 20, "companies_per_cycle": 15}', 'A third reason.'),
  'unchanged|2|{}|0|-', 'with several settings that all hold their values');
select is(pg_temp.door(2, pg_temp.q($q$select (to_jsonb(change_row.settings_json))::text
  from app.autonomous_sourcing_policy_changes as change_row$q$), 'The whole snapshot again.'),
  'unchanged|2|{}|0|-', 'with the whole settings document, rules included');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(),
  '1:2:1', 'and nothing was written anywhere');

-- ---------------------------------------------------------------------------
-- Criterion 3: a stale expected version with different values conflicts
-- ---------------------------------------------------------------------------

select is(pg_temp.door(1, '{"profiles_per_company": 30}', 'A stale change.'),
  'version_conflict|2|-|-|-', 'a stale expected version answers the current version');
select is(pg_temp.door(3, '{"profiles_per_company": 30}', 'A change from the future.'),
  'version_conflict|2|-|-|-', 'and so does an expected version ahead of the current one');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(),
  '1:2:1', 'and nothing was written');

-- ---------------------------------------------------------------------------
-- Criterion 4: a value outside its limits, an unknown key, a non-integer, a cycle cap above the
-- monthly cap or invalid rules is refused, with each problem named
-- ---------------------------------------------------------------------------

select is(pg_temp.door(2, '{"profiles_per_company": 101}', 'Too many profiles.'),
  'invalid_request|-|-|-|[{"code": "above_maximum", "maximum": 100, "minimum": 1, "setting": "profiles_per_company"}]',
  'a value above its maximum is refused with the setting, the code and the limits');
select is(pg_temp.door(2, '{"reject_sample_percent": -1}', 'Below.'),
  'invalid_request|-|-|-|[{"code": "below_minimum", "maximum": 100, "minimum": 0, "setting": "reject_sample_percent"}]',
  'a value below its minimum too');
select is(pg_temp.door(2, '{"zzz": 1, "Zeta": 2}', 'Unknown.'),
  'invalid_request|-|-|-|[{"code": "unknown_setting", "maximum": null, "minimum": null, "setting": "Zeta"}, '
  || '{"code": "unknown_setting", "maximum": null, "minimum": null, "setting": "zzz"}]',
  'unknown keys are named, in byte order');
select is(pg_temp.door(2, '{"companies_per_cycle": 5.0}', 'Fraction.'),
  'invalid_request|-|-|-|[{"code": "not_an_integer", "maximum": 50, "minimum": 1, "setting": "companies_per_cycle"}]',
  'a number written with a fraction is not an integer');
select is(pg_temp.door(2, '{"companies_per_cycle": "5"}', 'String.'),
  'invalid_request|-|-|-|[{"code": "not_an_integer", "maximum": 50, "minimum": 1, "setting": "companies_per_cycle"}]',
  'and neither is a string');
select is(pg_temp.door(2, '{"cycle_cap_micro_usd": 600000000}', 'Cycle cap.'),
  'invalid_request|-|-|-|[{"code": "cycle_cap_above_monthly_cap", "maximum": 500000000, "minimum": 1000000, "setting": "cycle_cap_micro_usd"}]',
  'a cycle cap above the monthly cap is refused');
select is(pg_temp.door(2, '{"market_signal_rules_json": {"schemaVersion": 1}}', 'Rules.'),
  'invalid_request|-|-|-|[{"code": "invalid_rules", "maximum": null, "minimum": null, "setting": "market_signal_rules_json"}]',
  'an invalid rules document is refused');
select is(pg_temp.door(2, '{"profiles_per_company": 101, "market_targets_per_cycle": 40, "companies_per_cycle": 0}', 'Several.'),
  'invalid_request|-|-|-|[{"code": "above_maximum", "maximum": 100, "minimum": 1, "setting": "profiles_per_company"}, '
  || '{"code": "below_minimum", "maximum": 50, "minimum": 1, "setting": "companies_per_cycle"}, '
  || '{"code": "market_targets_per_cycle_above_max", "maximum": 30, "minimum": 0, "setting": "market_targets_per_cycle"}]',
  'every problem is named in one answer, in the order of the settings');
select is(pg_temp.door(1, '{"profiles_per_company": 101}', 'Stale and wrong.'),
  'version_conflict|2|-|-|-', 'a stale expected version is answered before the values are checked');
select is(pg_temp.door(2, '{"zzz": 1}', 'Stale and unknown.'),
  'invalid_request|-|-|-|[{"code": "unknown_setting", "maximum": null, "minimum": null, "setting": "zzz"}]',
  'but an unknown key is refused before the version is compared');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(),
  '1:2:1', 'and no refusal wrote a row');

-- The request itself: the actor, the reason, the version and the changes.
select is(pg_temp.door(2, '{"profiles_per_company": 30}', 'Reason.', pg_temp.tid(12)),
  'invalid_request|-|-|-|[{"code": "actor_invalid", "maximum": null, "minimum": null, "setting": "actor"}]',
  'a revoked Member cannot answer for a change');
select is(pg_temp.door(2, '{"profiles_per_company": 30}', 'Reason.', pg_temp.tid(99)),
  'invalid_request|-|-|-|[{"code": "actor_invalid", "maximum": null, "minimum": null, "setting": "actor"}]',
  'nor can a Member that does not exist');
select is(pg_temp.q($q$select door.outcome || '|' || door.problems::text
  from private.set_autonomous_sourcing_policy(null, 2, '{"profiles_per_company": 30}'::jsonb, 'Reason.') as door$q$),
  'invalid_request|[{"code": "actor_invalid", "maximum": null, "minimum": null, "setting": "actor"}]',
  'nor can no Member');
select is((select pg_catalog.string_agg(pg_temp.door(2, '{"profiles_per_company": 30}', bad.reason),
    ' ; ' order by bad.item_order)
  from (values (1, ''), (2, ' padded'), (3, 'padded '), (4, repeat('x', 1001))) as bad(item_order, reason)),
  (select pg_catalog.string_agg('invalid_request|-|-|-|[{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}]',
    ' ; ') from generate_series(1, 4)),
  'an empty reason, one with a space at either end and one over 1000 characters are refused');
select is(pg_temp.q($q$select door.outcome || '|' || door.problems::text
  from private.set_autonomous_sourcing_policy(
    '00000000-0000-4000-8000-000003510011', 2, '{"profiles_per_company": 30}'::jsonb, null) as door$q$),
  'invalid_request|[{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}]',
  'and so is no reason');
select is((select pg_catalog.string_agg(pg_temp.door(2, bad.changes, 'Reason.'), ' ; ' order by bad.item_order)
  from (values (1, '{}'), (2, '[]'), (3, '"x"'), (4, 'null'), (5, '5')) as bad(item_order, changes)),
  (select pg_catalog.string_agg('invalid_request|-|-|-|[{"code": "changes_invalid", "maximum": null, "minimum": null, "setting": "changes"}]',
    ' ; ') from generate_series(1, 5)),
  'changes that are empty, an array, a string, a null or a number are refused');
select is(pg_temp.q($q$select door.outcome || '|' || door.problems::text
  from private.set_autonomous_sourcing_policy(
    '00000000-0000-4000-8000-000003510011', null, '{"profiles_per_company": 30}'::jsonb, 'Reason.') as door$q$),
  'invalid_request|[{"code": "expected_version_invalid", "maximum": null, "minimum": null, "setting": "expected_version"}]',
  'an expected version that is not given is refused');
select is(pg_temp.door(0, '{"profiles_per_company": 30}', 'Reason.'),
  'invalid_request|-|-|-|[{"code": "expected_version_invalid", "maximum": null, "minimum": null, "setting": "expected_version"}]',
  'and so is 0');
select is(pg_temp.door(0, '{}', ' ', pg_temp.tid(12)),
  'invalid_request|-|-|-|[{"code": "expected_version_invalid", "maximum": null, "minimum": null, "setting": "expected_version"}, '
  || '{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}, '
  || '{"code": "changes_invalid", "maximum": null, "minimum": null, "setting": "changes"}, '
  || '{"code": "actor_invalid", "maximum": null, "minimum": null, "setting": "actor"}]',
  'a request wrong in every part names each');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(),
  '1:2:1', 'and none of them wrote a row');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_policy_changes
  where change_reason like '%Reason.%' or change_reason = 'Reason.'$q$), '0', 'no refused reason is stored');

-- ---------------------------------------------------------------------------
-- A chain of changes: two settings, a rules document replaced whole, money
-- ---------------------------------------------------------------------------

select is(pg_temp.door(2, '{"reject_sample_max": 5, "cycle_cap_micro_usd": 50000000}', 'Smaller cycles and sample.'),
  'changed|3|{cycle_cap_micro_usd,reject_sample_max}|0|-',
  'two settings are one change, listed in the order of the settings');
select is(pg_temp.q($q$select change_row.version_number || '|' || change_row.base_version_number || '|'
    || (change_row.settings_json ->> 'profiles_per_company') || '|'
    || (change_row.settings_json ->> 'reject_sample_max') || '|'
    || (change_row.settings_json ->> 'cycle_cap_micro_usd')
  from app.autonomous_sourcing_policy_changes as change_row where change_row.version_number = 3$q$),
  '3|2|20|5|50000000', 'its snapshot keeps the earlier change and adds both');
select is(pg_temp.q($q$select cycle_cap_micro_usd || ':' || reject_sample_max || ':' || profiles_per_company
  from private.current_autonomous_sourcing_policy()$q$), '50000000:5:20', 'the current policy has all three');
select is(pg_temp.q($q$select audit_row.before_json::text || '|' || (audit_row.after_json - 'policyVersionId')::text
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.policy_changed' and audit_row.after_json ->> 'versionNumber' = '3'
    and audit_row.recorded_at = pg_catalog.transaction_timestamp()$q$),
  '{"settings": {"reject_sample_max": 10, "cycle_cap_micro_usd": 75000000}, "versionNumber": 2, "policyVersionId": "'
  || pg_temp.q($q$select id::text from app.autonomous_sourcing_policy_changes where version_number = 2$q$)
  || '"}|{"reason": "Smaller cycles and sample.", "settings": {"reject_sample_max": 5, "cycle_cap_micro_usd": 50000000}, "versionNumber": 3}',
  'its audit row holds only the two settings that changed, before and after');
select is(pg_temp.door(3, '{"market_signal_rules_json": ' || pg_temp.q($q$select
    jsonb_set(settings_json -> 'market_signal_rules_json', '{fadeMonths,layoffs}', '12')::text
  from app.autonomous_sourcing_policy_changes where version_number = 3$q$) || '}', 'Layoffs fade in a year.'),
  'changed|4|{market_signal_rules_json}|0|-', 'a rules document is replaced whole');
select is(pg_temp.q($q$select (market_signal_rules_json #>> '{fadeMonths,layoffs}') || ':'
    || (market_signal_rules_json #>> '{weights,high}')
  from private.current_autonomous_sourcing_policy()$q$), '12:30', 'and the current rules have the new fade and the old weight');
select is(pg_temp.q($q$select (market_signal_rules_json #>> '{fadeMonths,layoffs}')
  from app.autonomous_sourcing_policy_versions where version_number = 1$q$), '9', 'while version 1 keeps its own');
select is(pg_temp.door(4, '{"market_targets_per_cycle": 0, "market_targets_max": 0}', 'Switch the market group off.'),
  'changed|5|{market_targets_per_cycle,market_targets_max}|0|-', 'the market group is switched off by 0 and 0');
select is(pg_temp.door(5, '{"market_targets_per_cycle": 7, "market_targets_max": 20}', 'Back on.'),
  'changed|6|{market_targets_per_cycle,market_targets_max}|0|-', 'and on again');
select is(pg_temp.door(6, '{"market_daily_cap_micro_usd": 500000000, "market_backfill_daily_limit_micro_usd": 500000000}', 'Larger market day.'),
  'changed|7|{market_daily_cap_micro_usd,market_backfill_daily_limit_micro_usd}|0|-',
  'money above the 32 bit integers is stored and read back');
select is(pg_temp.q($q$select market_daily_cap_micro_usd || ':' || market_backfill_daily_limit_micro_usd
  from private.current_autonomous_sourcing_policy()$q$), '500000000:500000000', 'as the same numbers');
select is(pg_temp.door(7, '{"monthly_role_cap_micro_usd": 10000000000}', 'Largest monthly cap.'),
  'changed|8|{monthly_role_cap_micro_usd}|0|-', 'the largest monthly cap, which needs a 64 bit integer, is stored');
select is(pg_temp.q($q$select monthly_role_cap_micro_usd::text from private.current_autonomous_sourcing_policy()$q$),
  '10000000000', 'and read back');
select is(pg_temp.q($q$select pg_catalog.string_agg(change_row.version_number || ':' || change_row.base_version_number
    || ':' || pg_catalog.cardinality(change_row.changed_keys), ',' order by change_row.version_number)
  from app.autonomous_sourcing_policy_changes as change_row$q$),
  '2:1:1,3:2:2,4:3:1,5:4:2,6:5:2,7:6:2,8:7:1', 'the chain is seven changes, each based on the version before');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_policy_versions as version_row
  join app.autonomous_sourcing_policy_changes as change_row on change_row.id = version_row.id
    and change_row.version_number = version_row.version_number
    and private.autonomous_sourcing_policy_settings(version_row) = change_row.settings_json
  where version_row.origin = 'operator'$q$), '7', 'and every change has a version row with its settings, and the reverse');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_policy_versions
  where origin = 'operator'$q$), '7', 'there is no operator version without a change');

-- ---------------------------------------------------------------------------
-- Append-only, and the table's own checks
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$update app.autonomous_sourcing_policy_changes set change_reason = 'Edited.'
  where version_number = 2$q$), '55000', 'a change cannot be updated');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_policy_changes where version_number = 2$q$),
  '55000', 'or deleted');
select is(pg_temp.trap($q$delete from app.autonomous_sourcing_policy_changes$q$), '55000',
  'not even all of them');

-- A change row written directly, as a restore writes it: the version, the version before, the settings
-- document, the changed keys, the reason and the Member.
create function pg_temp.ins(p_version integer, p_base integer, p_settings text, p_keys text,
  p_reason text, p_actor uuid default pg_temp.tid(11), p_id uuid default pg_catalog.gen_random_uuid())
returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, %s, %s, %L::jsonb, %L::text[], %L, %L)$q$,
    p_id, p_version, p_base, p_settings, p_keys, p_reason, p_actor))
$function$;
grant execute on function pg_temp.ins(integer, integer, text, text, text, uuid, uuid) to public;

select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', 'Written directly.'), 'ok',
  'a valid change row is accepted when written directly');
select is(pg_temp.ins(1, 0, pg_temp.over('{}'), '{profiles_per_company}', 'Version one.'),
  'autonomous_sourcing_policy_changes_version_check', 'version 1 belongs to the migration');
select is(pg_temp.ins(9, 7, pg_temp.over('{}'), '{profiles_per_company}', 'Wrong base.'),
  'autonomous_sourcing_policy_changes_base_check', 'the base is always the version before');
select is(pg_temp.ins(8, 7, pg_temp.over('{}'), '{profiles_per_company}', 'Taken.'),
  'autonomous_sourcing_policy_changes_version_key', 'a version number is written once');
select is(pg_temp.ins(9, 8, pg_temp.over('{"profiles_per_company": 101}'), '{profiles_per_company}', 'Too far.'),
  'autonomous_sourcing_policy_changes_settings_check', 'a value outside its limits is refused');
select is(pg_temp.ins(9, 8, pg_temp.over('{"zzz": 1}'), '{profiles_per_company}', 'Unknown.'),
  'autonomous_sourcing_policy_changes_settings_check', 'an unknown setting is refused');
select is(pg_temp.ins(9, 8, '["profiles_per_company"]', '{profiles_per_company}', 'Array.'),
  'autonomous_sourcing_policy_changes_settings_check', 'a document that is not an object is refused');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{}', 'No keys.'),
  'autonomous_sourcing_policy_changes_keys_check', 'a change that changed no key is refused');
select is(pg_temp.ins(9, 8, '{"profiles_per_company": 20}', '{reject_sample_max}', 'Key not in the document.'),
  'autonomous_sourcing_policy_changes_keys_check', 'so is a changed key the document does not hold');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', ' padded'),
  'autonomous_sourcing_policy_changes_reason_check', 'a reason with a space at the start is refused');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', ''),
  'autonomous_sourcing_policy_changes_reason_check', 'an empty reason is refused');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', repeat('x', 1001)),
  'autonomous_sourcing_policy_changes_reason_check', 'and one over 1000 characters');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', repeat('x', 1000)), 'ok',
  'while 1000 characters are accepted');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', repeat(E'\U0001F600', 1000)), 'ok',
  'counted as characters, not bytes');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', 'Unknown Member.', pg_temp.tid(99)),
  'autonomous_sourcing_policy_changes_actor_fkey', 'the Member must exist');
select is(pg_temp.ins(9, 8, pg_temp.over('{}'), '{profiles_per_company}', 'Taken id.', pg_temp.tid(11),
    'a5000000-0000-4000-8000-000000000001'),
  'autonomous_sourcing_policy_versions_pkey',
  'a change whose id a version already has fails the insert instead of hiding a second history');

-- A change written before a column was added has no key for it: the version row takes the default.
create function pg_temp.peek(p_write text, p_read text) returns text language plpgsql
as $function$
declare caller text := current_user; seen text;
begin
  set local role provena_migrator;
  begin
    execute p_write;
    execute p_read into seen;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return seen;
end
$function$;
grant execute on function pg_temp.peek(text, text) to public;

select is(pg_temp.peek(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 9, 8, %L::jsonb, '{profiles_per_company}', 'An older snapshot.', %L)$q$,
    pg_temp.tid(901), pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(policy_row)
        - 'market_fit_min_headcount')::text from private.current_autonomous_sourcing_policy() as policy_row$q$),
    pg_temp.tid(11)),
  pg_catalog.format($q$select version_row.market_fit_min_headcount || ':' || version_row.profiles_per_company
    from app.autonomous_sourcing_policy_versions as version_row where version_row.id = %L$q$, pg_temp.tid(901))),
  '200:20', 'a snapshot that lacks a setting is mirrored with the seeded default for it');
select is(pg_temp.peek(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 9, 8, %L::jsonb, '{profiles_per_company}', 'Written directly.', %L)$q$,
    pg_temp.tid(902), pg_temp.over('{"profiles_per_company": 33}'), pg_temp.tid(11)),
  pg_catalog.format($q$select version_row.version_number || ':' || version_row.origin || ':'
      || version_row.created_by_member_id || ':' || version_row.change_reason || ':' || version_row.profiles_per_company
    from app.autonomous_sourcing_policy_versions as version_row where version_row.id = %L$q$, pg_temp.tid(902))),
  '9:operator:00000000-0000-4000-8000-000003510011:Written directly.:33',
  'a change written directly is mirrored as an operator version');

-- A version that says an operator made it exists only with its change row, because only the change table is
-- exported: a version written any other way would be lost by a restore.
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      outcome := sqlstate || ':' || sqlerrm;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.refusal(text) to public;

create function pg_temp.version_insert(p_id uuid, p_version integer, p_origin text, p_creator uuid)
returns text language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
      cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
      created_by_member_id, change_reason) values (%L, %s, %L, 75000000, 500000000, 50, 15, %L, 'Written directly.')$q$,
    p_id, p_version, p_origin, p_creator)
$function$;
grant execute on function pg_temp.version_insert(uuid, integer, text, uuid) to public;

select is(pg_temp.refusal(pg_temp.version_insert(pg_temp.tid(910), 9, 'operator', pg_temp.tid(11))),
  '55000:An operator policy version needs its change row.',
  'an operator version with no change row is refused with 55000');
select is(pg_temp.refusal(pg_temp.version_insert(pg_temp.q($q$select id::text from app.autonomous_sourcing_policy_changes
    where version_number = 2$q$)::uuid, 9, 'operator', pg_temp.tid(11))),
  '23505:duplicate key value violates unique constraint "autonomous_sourcing_policy_versions_pkey"',
  'so is one that has the id of a change row but not its version number, by the key, before the after-insert guard');
select is(pg_temp.refusal(pg_temp.version_insert(pg_temp.tid(911), 2, 'operator', pg_temp.tid(11))),
  '23505:duplicate key value violates unique constraint "autonomous_sourcing_policy_versions_version_key"',
  'and one that has the version number of a change row but not its id, by the unique version, before the guard');
select is(pg_temp.refusal(pg_temp.version_insert(pg_temp.tid(912), 9, 'operator', null)),
  '23514:new row for relation "autonomous_sourcing_policy_versions" violates check constraint "autonomous_sourcing_policy_versions_operator_check"',
  'an operator version with no creator is still refused by the table check, which names the missing operator');
select is(pg_temp.refusal(pg_temp.version_insert(pg_temp.tid(913), 99, 'migration', null)), 'ok',
  'a version of another origin is not held to a change row');
select is(pg_temp.refusal(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 9, 8, %L::jsonb, '{profiles_per_company}', 'Through the change row.', %L)$q$,
    pg_temp.tid(914), pg_temp.over('{}'), pg_temp.tid(11))), 'ok',
  'while a change row writes its operator version through the trigger, which the guard lets pass');

-- ---------------------------------------------------------------------------
-- The current policy refuses to answer when a change has no version row
-- ---------------------------------------------------------------------------

create function pg_temp.guard_state() returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  begin
    alter table app.autonomous_sourcing_policy_changes disable trigger autonomous_sourcing_policy_changes_materialize;
    insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (pg_temp.tid(903), 9, 8, pg_temp.over('{}')::jsonb, '{profiles_per_company}', 'No version row.',
      pg_temp.tid(11));
    begin
      perform 1 from private.current_autonomous_sourcing_policy();
      outcome := 'answered';
    exception when others then
      outcome := sqlstate || ':' || sqlerrm;
    end;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.guard_state() to public;

select is(pg_temp.guard_state(), '55000:A policy change has no version row.',
  'a change row with no version row makes the current policy raise 55000');
select is(pg_temp.current_text(), '8:operator', 'and once it is gone the current policy answers again');

-- A restore loads change rows with the foreign keys deferred: the trigger writes the version before the
-- commit-time check.
create function pg_temp.restore_state(p_with_change boolean) returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  alter table app.market_refresh_runs alter constraint market_refresh_runs_policy_fkey
    deferrable initially deferred;
  begin
    insert into app.market_refresh_runs (id, run_date, policy_version_id, daily_cap_micro_usd)
    values (pg_temp.tid(904), date '2000-01-01', pg_temp.tid(905), 50000000);
    if p_with_change then
      insert into app.autonomous_sourcing_policy_changes (
        id, version_number, base_version_number, settings_json, changed_keys, change_reason,
        actor_member_id)
      values (pg_temp.tid(905), 9, 8, pg_temp.over('{}')::jsonb, '{profiles_per_company}',
        'Restored.', pg_temp.tid(11));
    end if;
    begin
      set constraints all immediate;
      outcome := 'committed';
    exception when others then
      outcome := sqlstate;
    end;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  alter table app.market_refresh_runs alter constraint market_refresh_runs_policy_fkey
    not deferrable initially immediate;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.restore_state(boolean) to public;

select is(pg_temp.restore_state(false), '23503',
  'a market run pointing at a version that nothing writes fails the commit-time check');
select is(pg_temp.restore_state(true), 'committed',
  'and one pointing at a version whose change row is loaded passes, because the trigger wrote the version');
select is(pg_temp.q($q$select (condeferrable::text || ':' || condeferred::text) from pg_catalog.pg_constraint
  where conname = 'market_refresh_runs_policy_fkey'$q$), 'false:false',
  'and the key is as it was');

-- ---------------------------------------------------------------------------
-- The race branch of the door: a version number taken between the read and the insert
-- ---------------------------------------------------------------------------

create function pg_temp.race_state() returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  begin
    create function pg_temp.take_version() returns trigger language plpgsql as $f$
    begin
      if pg_catalog.pg_trigger_depth() = 1 then
        insert into app.autonomous_sourcing_policy_changes (
          id, version_number, base_version_number, settings_json, changed_keys, change_reason,
          actor_member_id)
        values (pg_catalog.gen_random_uuid(), new.version_number, new.base_version_number,
          new.settings_json || '{"reject_sample_max": 6}'::jsonb, '{reject_sample_max}', 'Another session.',
          new.actor_member_id);
      end if;
      return new;
    end
    $f$;
    create trigger a_take_version before insert on app.autonomous_sourcing_policy_changes
      for each row execute function pg_temp.take_version();
    outcome := pg_temp.door(8, '{"profiles_per_company": 44}', 'Racing change.');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.race_state() to public;

select is(pg_temp.race_state(), 'version_conflict|8|-|-|-',
  'a version number taken at the last moment is a version conflict and writes nothing');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(),
  '7:8:7', 'the chain of seven changes is as it was');

-- ---------------------------------------------------------------------------
-- The web read: the current settings, for an active Member, with no Member id in it
-- ---------------------------------------------------------------------------

select is(pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')) ->> 'outcome', 'loaded',
  'an active Member reads the current settings');
select is((select pg_catalog.string_agg(key_name, ',' order by key_name)
  from pg_catalog.jsonb_object_keys(pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')) -> 'policy_json') as key_name),
  'changedAt,origin,policyVersionId,reason,settings,versionNumber',
  'the document has exactly six keys');
select is((pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')) -> 'policy_json') ->> 'versionNumber', '8',
  'it is the current version');
select is((pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')) -> 'policy_json') ->> 'reason', 'Largest monthly cap.',
  'with the reason');
select is((pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')) -> 'policy_json') #>> '{settings,monthly_role_cap_micro_usd}',
  '10000000000', 'and the settings');
create function pg_temp.web_policy(p_member uuid, p_auth uuid) returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', p_member, p_auth))
$function$;
grant execute on function pg_temp.web_policy(uuid, uuid) to public;

select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_object_keys(pg_temp.web_policy(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101') #> '{policy_json,settings}')), 37,
  'the settings hold all 37 policy settings');
select is(pg_temp.web_policy(pg_temp.tid(11), '00000000-0000-4000-8000-000000035101')::text
  like '%00000000-0000-4000-8000-000003510011%', false, 'and no Member id appears anywhere in the answer');
select is(pg_temp.web_policy(pg_temp.tid(12), '00000000-0000-4000-8000-000000035102')::text,
  '{"outcome": "actor_forbidden", "policy_json": null}', 'a revoked Member is forbidden');
select is(pg_temp.web_policy(pg_temp.tid(11), '00000000-0000-4000-8000-000000035103')::text,
  '{"outcome": "actor_forbidden", "policy_json": null}', 'a Member with another Member''s sign-in is forbidden');
select is(pg_temp.web_policy(pg_temp.tid(99), '00000000-0000-4000-8000-000000035101')::text,
  '{"outcome": "actor_forbidden", "policy_json": null}', 'an unknown Member is forbidden');
select is(pg_temp.web_policy(null, null)::text,
  '{"outcome": "actor_forbidden", "policy_json": null}', 'and so is no Member');

-- A runtime role that tries a door it was not given is refused with 42501, and the table is not readable.
create function pg_temp.refused(p_role text, p_sql text) returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  execute pg_catalog.format('set local role %I', p_role);
  begin
    execute p_sql;
    outcome := 'allowed';
  exception when others then
    outcome := sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.refused(text, text) to public;

select is((select pg_catalog.string_agg(pg_temp.refused(runtime_role.role_name, door.statement), ',' order by runtime_role.role_name, door.item_order)
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values
    (1, 'select * from private.set_autonomous_sourcing_policy(null, null, null, null)'),
    (2, 'select * from private.describe_autonomous_sourcing_policy(5)'),
    (3, 'select * from private.autonomous_sourcing_policy_limits()'),
    (4, 'select * from app.autonomous_sourcing_policy_changes'),
    (5, 'insert into app.autonomous_sourcing_policy_changes (id) values (gen_random_uuid())')) as door(item_order, statement)),
  '42501,42501,42501,42501,42501,42501,42501,42501,42501,42501',
  'neither runtime role can run the set or describe door or a helper, or read or write the change table');
select is(pg_temp.refused('provena_worker', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035101')), '42501', 'the worker runtime cannot run the web read');

-- ---------------------------------------------------------------------------
-- The describe door: the current settings and the changes, newest first
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select (door.current_json ->> 'versionNumber') || ':' || (door.current_json ->> 'origin')
    || ':' || jsonb_array_length(door.history_json) || ':' || door.history_truncated
  from private.describe_autonomous_sourcing_policy(null) as door$q$), '8:operator:7:false',
  'the default limit shows all seven changes');
select is(pg_temp.q($q$select jsonb_array_length(door.history_json) || ':' || door.history_truncated
  from private.describe_autonomous_sourcing_policy(3) as door$q$), '3:true',
  'a smaller limit says there are more');
select is(pg_temp.q($q$select jsonb_array_length(door.history_json) || ':' || door.history_truncated
  from private.describe_autonomous_sourcing_policy(7) as door$q$), '7:false', 'a limit of exactly all of them says there are no more');
select is(pg_temp.q($q$select jsonb_array_length(door.history_json) || ':' || door.history_truncated
  from private.describe_autonomous_sourcing_policy(100000) as door$q$), '7:false', 'a limit past 200 is held to 200');
select is(pg_temp.trap('select * from private.describe_autonomous_sourcing_policy(0)'), '22023',
  'a limit below 1 is refused');
select is(pg_temp.q($q$select (door.history_json -> 0) - 'createdAt' - 'policyVersionId'
  from private.describe_autonomous_sourcing_policy(null) as door$q$)::jsonb::text,
  '{"after": {"monthly_role_cap_micro_usd": 10000000000}, "before": {"monthly_role_cap_micro_usd": 500000000}, '
  || '"reason": "Largest monthly cap.", "changedKeys": ["monthly_role_cap_micro_usd"], '
  || '"actorMemberId": "00000000-0000-4000-8000-000003510011", "versionNumber": 8}',
  'the newest change names the version, the Member, the reason and the setting before and after');
select is(pg_temp.q($q$select pg_catalog.string_agg(entry ->> 'versionNumber', ',' order by ordinality)
  from private.describe_autonomous_sourcing_policy(null) as door,
    jsonb_array_elements(door.history_json) with ordinality as history(entry, ordinality)$q$),
  '8,7,6,5,4,3,2', 'the changes are newest first');
select is(pg_temp.q($q$select ((door.history_json -> 6) #>> '{before,profiles_per_company}') || ':'
    || ((door.history_json -> 6) #>> '{after,profiles_per_company}')
  from private.describe_autonomous_sourcing_policy(null) as door$q$), '50:20',
  'and the first reads the seed as its before');
select is(pg_temp.q($q$select (door.current_json -> 'settings') = private.autonomous_sourcing_policy_settings(
      (select current_policy from private.current_autonomous_sourcing_policy() as current_policy))
  from private.describe_autonomous_sourcing_policy(null) as door$q$)::boolean, true,
  'the current settings are the current version''s');

-- ---------------------------------------------------------------------------
-- Criterion 5: a cycle keeps the version it opened under; a cycle opened after a change pins the change
-- ---------------------------------------------------------------------------

select pg_temp.new_role(1);
select pg_temp.new_role(2);
select pg_temp.new_role(3);
select is(pg_temp.sw(2), 'started:waiting_for_cycle:-', 'the sweep opens Role 2''s first cycle');
select is(pg_temp.pinned(2), (select pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 8')),
  'which pins version 8, the version in force');
select is(pg_temp.claim(2), 'claimed', 'the cycle is claimed and its company waits for a lookup');
select is(pg_temp.door(8, '{"cycle_cap_micro_usd": 1000000}', 'Cycles of one dollar.'),
  'changed|9|{cycle_cap_micro_usd}|0|-', 'version 9 lowers the cycle cap to its minimum, $1');
select is(pg_temp.pinned(2), (select pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 8')),
  'Role 2''s cycle still pins version 8');
select is(pg_temp.sw(1), 'started:waiting_for_cycle:-', 'the sweep opens Role 1''s first cycle after the change');
select is(pg_temp.pinned(1), (select pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 9')),
  'which pins version 9');
select is(pg_temp.claim(1), 'claimed', 'and it is claimed too');
-- Each cycle has spent $0.995, so one more $0.007 lookup is $1.002: over version 9's cap, under version 8's.
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 995000 where id in (%L, %L)',
  pg_temp.cyc(1), pg_temp.cyc(2)));
select is(pg_temp.begin_lookup(1), 'cycle_cap_reached',
  'the cycle opened after the change reads the new cycle cap in its paid door');
select is(pg_temp.begin_lookup(2), 'admitted',
  'and the cycle opened before it still reads the cap it opened under');
select is(pg_temp.begin_lookup(2), 'already_dispatched', 'a second lookup for the same company is refused as before');
select is(pg_temp.pinned(1) = pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 9')
  and pg_temp.pinned(2) = pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 8'),
  true, 'and neither cycle changed its pinned version');

-- ---------------------------------------------------------------------------
-- Criterion 6: a lowered monthly cap pauses, never raises
-- ---------------------------------------------------------------------------

select is(pg_temp.sw(3), 'started:waiting_for_cycle:-', 'Role 3''s first cycle opens');
select pg_temp.end_cycle(3);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 400000000 where id = %L',
  pg_temp.cyc(3)));
select is(pg_temp.adv(3), 'starting:-:-:threshold', 'with $400 spent under a cap of $10,000 the Role would start its next cycle');
select is(pg_temp.q(pg_catalog.format('select coalesce(private.autonomous_sourcing_cycle_blocker(%L), ''none'')',
  pg_temp.tid(300))), 'none', 'and nothing blocks it');
select is(pg_temp.door(9, '{"monthly_role_cap_micro_usd": 300000000}', 'Lower the monthly cap.'),
  'changed|10|{monthly_role_cap_micro_usd}|1|-',
  'lowering the monthly cap to $300 under what the Role spent is a change, and counts the Role');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_cycle_blocker(%L)', pg_temp.tid(300))),
  'monthly_cap_reached', 'the blocker answers monthly_cap_reached at once');
select is(pg_temp.adv(3), 'paused:monthly_cap_reached:-:-', 'the engine would pause the Role');
select is(pg_temp.sw(3), 'paused:paused:-', 'the next sweep writes the pause and raises nothing');
select is(pg_temp.pause_of(3), 'monthly_cap_reached:1', 'with the reason');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events
  where action = 'autonomous_sourcing.paused' and resource_id = %L$q$, pg_temp.tid(300))), '1',
  'and one audit row');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles where role_id = %L',
  pg_temp.tid(300))), '1', 'no cycle was opened');
select is(pg_temp.door(10, '{"monthly_role_cap_micro_usd": 300000000}', 'Lower it again.'),
  'unchanged|10|{}|1|-', 'the same values again write nothing and still say one Role is over its cap');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now(), '9:10', 'so there are nine changes and ten versions');
select is(pg_temp.door(10, '{"monthly_role_cap_micro_usd": 500000000}', 'Raise the monthly cap to $500.'),
  'changed|11|{monthly_role_cap_micro_usd}|0|-', 'raising the cap counts no Role over it');
select is(pg_temp.adv(3), 'starting:-:monthly_cap_reached:threshold', 'the engine would clear the pause and start');
select is(pg_temp.sw(3), 'started:waiting_for_cycle:monthly_cap_reached', 'the next sweep clears it and opens the next cycle');
select is(pg_temp.pause_of(3), '-:2', 'leaving no pause');
select is(pg_temp.pinned(3) = pg_temp.q('select id::text from app.autonomous_sourcing_policy_changes where version_number = 11'),
  true, 'and the new cycle pins version 11');

-- ---------------------------------------------------------------------------
-- What the stories left, and who may read it
-- ---------------------------------------------------------------------------

select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now()
  || ':' || pg_temp.current_text(), '10:11:10:11:operator',
  'ten changes, eleven versions, ten audit rows, and version 11 is current');
select is(pg_temp.callj('provena_backup', 'select count(*)::integer as n from app.autonomous_sourcing_policy_changes') ->> 'n',
  '10', 'the backup role reads every change row');
select is(pg_temp.refused('provena_backup', $q$update app.autonomous_sourcing_policy_changes set change_reason = 'x'$q$),
  '42501', 'but cannot write one');
select is(pg_temp.refused('provena_backup', 'select * from private.describe_autonomous_sourcing_policy(5)'),
  '42501', 'or run a door');

select * from finish();
rollback;
