-- PRO-780. A Role's autonomous sourcing has a persona mode: per_company, the engine as it ran before, or
-- role_personas. Every cycle records the mode it opened in and never changes it. One door moves a Role from
-- the first to the second, refuses while a cycle or a target list build is open, and has no way back. The
-- policy row gains eighteen settings for the persona sourcing, with two new kinds (a switch and a date), and
-- the pause reasons member_paused and weekly_target_met and the cycle trigger auto_start exist beside the
-- old ones. The sweep's list leaves out a role_personas Role, and the cycle pin refuses what the sweep
-- would otherwise open.
begin;
select plan(108);

create temporary table persona_objects (signature text primary key, runtime_role text) on commit drop;
insert into persona_objects (signature, runtime_role) values
  ('private.move_autonomous_sourcing_to_role_personas(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_persona_modes(uuid, uuid, uuid[])', 'provena_web'),
  ('private.guard_autonomous_sourcing_persona_mode()', null),
  ('private.pin_autonomous_sourcing_cycle_persona_mode()', null),
  ('private.autonomous_sourcing_policy_limits()', null),
  ('private.autonomous_sourcing_policy_setting_problems(jsonb, boolean)', null),
  ('private.list_autonomous_sourcing_roles_to_advance(integer)', 'provena_worker');
grant select on persona_objects to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer from persona_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  7, 'the two doors, the two trigger functions and the three replaced helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129105209'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from persona_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two Member doors run only as the web runtime, the sweep list only as the worker, and the helpers and triggers as no role');
select is((select pg_catalog.string_agg(attribute_row.attrelid::pg_catalog.regclass::text || '.' || attribute_row.attname
    || ':' || pg_catalog.format_type(attribute_row.atttypid, attribute_row.atttypmod) || ':'
    || attribute_row.attnotnull::text || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attrelid::pg_catalog.regclass::text)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid in ('app.autonomous_sourcing_settings'::pg_catalog.regclass,
      'app.autonomous_sourcing_cycles'::pg_catalog.regclass)
    and attribute_row.attname = 'persona_mode' and not attribute_row.attisdropped),
  'app.autonomous_sourcing_cycles.persona_mode:text:true:''per_company''::text,'
  || 'app.autonomous_sourcing_settings.persona_mode:text:true:''per_company''::text',
  'the settings row and the cycle each have a not null persona_mode that defaults to per_company');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_settings_persona_mode_check',
      'autonomous_sourcing_cycles_persona_mode_check', 'autonomous_sourcing_settings_pause_reason_check',
      'autonomous_sourcing_cycles_trigger_check', 'autonomous_sourcing_policy_versions_role_personas_check')
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) <= 63),
  5, 'the five checks exist, are validated and keep their names under the limit');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgrelid::pg_catalog.regclass::text
    || ':' || trigger_row.tgfoid::pg_catalog.regproc::text, ',' order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgname in ('autonomous_sourcing_settings_persona_mode_one_way',
      'autonomous_sourcing_cycles_persona_mode_pin')
    and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O'),
  'autonomous_sourcing_cycles_persona_mode_pin:app.autonomous_sourcing_cycles:private.pin_autonomous_sourcing_cycle_persona_mode,'
  || 'autonomous_sourcing_settings_persona_mode_one_way:app.autonomous_sourcing_settings:private.guard_autonomous_sourcing_persona_mode',
  'the guard and the pin are enabled row triggers of the settings and the cycles');
select is((select pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.pin_autonomous_sourcing_cycle_persona_mode()'::pg_catalog.regprocedure), 'for share') > 0),
  true, 'the pin reads the Role''s settings row for share, so a move and a cycle insert cannot both pass');
select is((select pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.move_autonomous_sourcing_to_role_personas(uuid,uuid,uuid,bigint,uuid,uuid)'::pg_catalog.regprocedure),
    'for update') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.move_autonomous_sourcing_to_role_personas(uuid,uuid,uuid,bigint,uuid,uuid)'::pg_catalog.regprocedure),
    'for no key update') > 0), true,
  'the move takes the Role for no key update and the settings row for update');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join persona_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (not proc_row.prosecdef
      or proc_row.proconfig is distinct from array['search_path=""']::text[])),
  0, 'each of them is security definer with an empty search path');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036101'),
  ('00000000-0000-4000-8000-000000036102');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000361' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

-- The move door, as one text: outcome, mode, lock version and whether it was a replay.
create function pg_temp.mv(p_actor uuid, p_auth uuid, p_role uuid, p_expected bigint, p_key uuid)
returns text language sql as $function$
  select moved.outcome || ':' || coalesce(moved.persona_mode, '-') || ':'
    || coalesce(moved.lock_version::text, '-') || ':' || moved.was_replayed::text
  from private.move_autonomous_sourcing_to_role_personas(
    p_actor, p_auth, p_role, p_expected, p_key, pg_catalog.gen_random_uuid()) as moved
$function$;
-- The read door, as outcome and the modes it listed.
create function pg_temp.modes(p_actor uuid, p_auth uuid, p_roles uuid[]) returns text language sql as $function$
  select loaded.outcome || ':' || coalesce(loaded.modes_json::text, '-')
  from private.load_autonomous_sourcing_persona_modes(p_actor, p_auth, p_roles) as loaded
$function$;
grant execute on function pg_temp.mv(uuid, uuid, uuid, bigint, uuid),
  pg_temp.modes(uuid, uuid, uuid[]) to public;

-- A Role's mode, lock version and switch as stored, and what the writes of the door left.
create function pg_temp.st(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select setting_row.persona_mode || ':' || setting_row.lock_version
      || ':' || setting_row.enabled::text from app.autonomous_sourcing_settings as setting_row
    where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100))), 'no row')
$function$;
create function pg_temp.audits(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
    where audit_row.action = 'autonomous_sourcing.persona_mode_moved' and audit_row.resource_id = %L$q$,
    pg_temp.tid(p_role * 100)))::integer
$function$;
create function pg_temp.records(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.idempotency_records as record_row
    where record_row.scope = 'autonomous_sourcing.persona_mode:' || %L::text$q$, pg_temp.tid(p_role * 100)))::integer
$function$;
grant execute on function pg_temp.st(integer), pg_temp.audits(integer), pg_temp.records(integer) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: Members, a Company with a current Company Brain and a client stage, and Roles with
-- an approved Role Brain, a target company and, unless the test says otherwise, a switch that is on.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
   'persona-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036102',
   'persona-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Persona Alpha', 'persona-alpha', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'persona-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

create function pg_temp.mk_role(p_n integer, p_settings boolean default true) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Persona Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'persona-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id) values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  if p_settings then
    insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
      enabled_changed_at) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
  end if;
end
$function$;
-- Role 1 moves, 2 has a cycle open, 3 a build open, 4 never had a switch, 5 stays per company.
select pg_temp.mk_role(1);
select pg_temp.mk_role(2);
select pg_temp.mk_role(3);
select pg_temp.mk_role(4, false);
select pg_temp.mk_role(5);
-- A brief of a Role, written by hand: a role_personas cycle must name one (PRO-781).
create function pg_temp.mk_brief(p_role integer, p_number integer) returns uuid language plpgsql as $function$
declare
  brief_id uuid := pg_temp.tid(p_role * 100 + 70 + p_number);
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (brief_id, pg_temp.tid(p_role * 100), 'role_brain', pg_temp.tid(p_role * 100 + 1), pg_temp.tid(51), 1, 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role * 100), 'companyId', pg_temp.tid(21),
        'title', 'Persona Role ' || p_role::text),
      'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
      'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
      'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
      'seniority', pg_catalog.jsonb_build_object(
        'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
        'texts', '[]'::jsonb),
      'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
        'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
        'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
          'fundingTotalUsd', null, 'growthBasisPoints', null))),
    pg_catalog.md5('persona-brief-' || p_role::text || '-' || p_number::text)
      || pg_catalog.md5('persona-brief-x-' || p_role::text || '-' || p_number::text));
  return brief_id;
end
$function$;
-- A cycle row written by hand: its job run first, then the cycle the policy version 1 governs.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_status text, p_trigger text,
  p_mode text default null) returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id)
  values (pg_temp.tid(p_role * 100 + 50 + p_number), 'fixture-cycle-job', 'bulk',
    'autonomous_sourcing_cycle', pg_temp.tid(p_role * 100 + 10 + p_number), 'pending', 1,
    'persona-cycle-' || p_role::text || '-' || p_number::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  if p_mode is null then
    insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
      policy_version_id, role_brain_version_id, job_run_id, completed_at)
    values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
      p_trigger, 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1),
      pg_temp.tid(p_role * 100 + 50 + p_number),
      case when p_status in ('completed', 'failed') then pg_catalog.now() end);
  else
    insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
      policy_version_id, role_brain_version_id, job_run_id, completed_at, persona_mode, brief_id)
    values (pg_temp.tid(p_role * 100 + 10 + p_number), pg_temp.tid(p_role * 100), p_number, p_status,
      p_trigger, 'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1),
      pg_temp.tid(p_role * 100 + 50 + p_number),
      case when p_status in ('completed', 'failed') then pg_catalog.now() end, p_mode,
      case when p_mode = 'role_personas' then pg_temp.mk_brief(p_role, p_number) end);
  end if;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer, integer, text, text, text) to public;
reset role;

-- Existing rows read per_company, and the widened lists accept the new values and refuse others.
select is(pg_temp.st(1), 'per_company:0:true', 'a Role that was switched on reads per_company');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_settings
  where persona_mode <> 'per_company'$q$), '0', 'and no settings row reads anything else');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at, persona_mode)
  values (%L, false, %L, pg_catalog.now(), 'bogus')$q$, pg_temp.tid(400), pg_temp.tid(11))),
  'autonomous_sourcing_settings_persona_mode_check', 'a settings row refuses a mode that is not one of the two');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_cycles_persona_mode_check'),
  'CHECK ((persona_mode = ANY (ARRAY[''per_company''::text, ''role_personas''::text])))',
  'and a cycle''s check names the same two, which the pin never lets a wrong value reach');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(5, 1, 'completed', 'switch_on')$q$),
  'ok', 'a cycle written without a mode is accepted');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(5, 1, 'completed', 'auto_start')$q$),
  'ok', 'the cycle trigger auto_start is accepted');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(5, 1, 'completed', 'every_hour')$q$),
  'autonomous_sourcing_cycles_trigger_check', 'and a trigger outside the four is refused');
select pg_temp.x($q$select pg_temp.mk_cycle(5, 1, 'completed', 'manual')$q$);
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.persona_mode from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = %L$q$, pg_temp.tid(500))), 'per_company', 'a cycle that does not name the mode reads per_company');
select is((select pg_catalog.count(*)::integer
  from (values ('member_paused'), ('weekly_target_met'), ('queue_full'), ('targets_exhausted'),
    ('low_approval'), ('monthly_cap_reached'), ('role_inactive'), ('role_brain_not_approved')) as reason(code)
  where pg_temp.trap(pg_catalog.format(
    $q$update app.autonomous_sourcing_settings set pause_reason = %L, paused_at = pg_catalog.now()
      where role_id = %L$q$, reason.code, pg_temp.tid(500))) = 'ok'),
  8, 'the pause check accepts all eight reasons, the two new ones among them');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set pause_reason = 'paused_by_hand', paused_at = pg_catalog.now()
    where role_id = %L$q$, pg_temp.tid(500))),
  'autonomous_sourcing_settings_pause_reason_check', 'and refuses a ninth');

-- ---------------------------------------------------------------------------
-- The move door
-- ---------------------------------------------------------------------------

set local role provena_web;
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(100), 0,
    pg_temp.tid(9001)),
  'moved:role_personas:1:false', 'an active Member moves a Role with its current lock version');
select is(pg_temp.st(1), 'role_personas:1:true', 'the mode is role_personas, the lock version rose by one and the switch is as it was');
select is(pg_temp.audits(1), 1, 'one audit row records the move');
select is(pg_temp.records(1), 1, 'and one idempotency record');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.before_json::text || audit_row.after_json::text
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.persona_mode_moved'
    and audit_row.resource_id = %L$q$, pg_temp.tid(100))),
  pg_catalog.format('{"lockVersion": 0, "personaMode": "per_company"}{"roleId": "%s", "lockVersion": 1, "personaMode": "role_personas"}', pg_temp.tid(100)),
  'the audit row holds the modes, the lock versions and the Role id and nothing else');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.outbox_events as event_row
  where event_row.event_type like '%persona%'$q$), '0', 'and the move writes no outbox event');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(100), 0,
    pg_temp.tid(9001)),
  'replayed:role_personas:1:true', 'a repeat of the finished request is a replay');
select is(pg_temp.audits(1), 1, 'and writes nothing');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(100), 5,
    pg_temp.tid(9001)),
  'idempotency_conflict:role_personas:1:false', 'the same key with other input is a conflict');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(100), 7,
    pg_temp.tid(9002)),
  'unchanged:role_personas:1:false', 'a Role already in role_personas is unchanged, whatever lock version was sent');
select is(pg_temp.st(1), 'role_personas:1:true', 'and nothing moved');
select is(pg_temp.records(1), 1, 'and no second record was kept');

select is(pg_temp.mv(pg_temp.tid(12), '00000000-0000-4000-8000-000000036102', pg_temp.tid(300), 0,
    pg_temp.tid(9003)),
  'actor_forbidden:-:-:false', 'a revoked Member is forbidden');
select is(pg_temp.mv(pg_temp.tid(11), pg_catalog.gen_random_uuid(), pg_temp.tid(300), 0, pg_temp.tid(9003)),
  'actor_forbidden:-:-:false', 'and so is an auth user that is not the Member''s');
select is(pg_temp.mv(null, null, pg_temp.tid(300), 0, pg_temp.tid(9003)),
  'actor_forbidden:-:-:false', 'and no Member at all');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', null, 0, pg_temp.tid(9003)),
  'invalid_request:-:-:false', 'a missing Role is an invalid request');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), -1,
    pg_temp.tid(9003)),
  'invalid_request:-:-:false', 'a negative lock version is invalid');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), null,
    pg_temp.tid(9003)),
  'invalid_request:-:-:false', 'a missing lock version is invalid');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), 0, null),
  'invalid_request:-:-:false', 'and a missing idempotency key');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(999), 0,
    pg_temp.tid(9003)),
  'role_not_found:-:-:false', 'a Role that does not exist is not found');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), 9,
    pg_temp.tid(9003)),
  'state_conflict:per_company:0:false', 'a stale lock version is a conflict that names the mode and the lock version it found');
select is(pg_temp.st(3), 'per_company:0:true', 'and writes nothing');

-- A cycle that is not completed or failed holds the Role, whatever state it is in.
reset role;
select pg_temp.x($q$select pg_temp.mk_cycle(2, 1, 'searching', 'switch_on')$q$);
set local role provena_web;
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(200), 0,
    pg_temp.tid(9004)),
  'cycle_active:per_company:0:false', 'a Role with a cycle in flight is refused');
select is(pg_temp.st(2) || ':' || pg_temp.audits(2) || ':' || pg_temp.records(2), 'per_company:0:true:0:0',
  'and nothing was written');
select is((select pg_catalog.count(*)::integer from (values ('queued'), ('planning'), ('searching'),
    ('judging'), ('reviewing')) as open_status(status)
  where pg_temp.trap(pg_catalog.format(
      $q$update app.autonomous_sourcing_cycles set status = %L where role_id = %L$q$,
      open_status.status, pg_temp.tid(200))) = 'ok'), 5,
  'every open status of a cycle is one the door refuses on, which the cycle states list');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(200), 0,
    pg_temp.tid(9004)),
  'cycle_active:per_company:0:false', 'and the refusal is repeatable, as no record was kept');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_cycles set status = 'failed', completed_at = pg_catalog.now()
  where role_id = '00000000-0000-4000-8000-000003610200'$q$);
set local role provena_web;
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(200), 0,
    pg_temp.tid(9004)),
  'moved:role_personas:1:false', 'a Role whose only cycle failed can move, and the new key is its own request');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.persona_mode from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = %L$q$, pg_temp.tid(200))), 'per_company', 'and the cycle it already had keeps its mode');

-- A target list build that is queued, researching or confirming holds the Role too.
reset role;
select pg_temp.x(pg_catalog.format($q$insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id,
    status, attempt_number, idempotency_key, input_json, correlation_id)
  values (%1$L, 'fixture-build-job', 'bulk', 'autonomous_sourcing_target_list_build', %2$L, 'pending', 1,
    'persona-build-3', '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.autonomous_sourcing_target_list_builds (id, role_id, trigger_kind, role_brain_version_id,
    company_brain_version_id, job_run_id, status)
  values (%2$L, %3$L, 'inputs_changed', %4$L, %5$L, %1$L, 'queued')$q$,
  pg_temp.tid(380), pg_temp.tid(381), pg_temp.tid(300), pg_temp.tid(301), pg_temp.tid(51)));
set local role provena_web;
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), 0,
    pg_temp.tid(9005)),
  'target_list_build_active:per_company:0:false', 'a Role with a build in flight is refused');
select is(pg_temp.st(3) || ':' || pg_temp.audits(3) || ':' || pg_temp.records(3), 'per_company:0:true:0:0',
  'and nothing was written');
select is((select pg_catalog.count(*)::integer from (values ('queued'), ('researching'), ('confirming')) as open_status(status)
  where pg_temp.trap(pg_catalog.format(
      $q$update app.autonomous_sourcing_target_list_builds set status = %L where role_id = %L$q$,
      open_status.status, pg_temp.tid(300))) = 'ok'), 3,
  'the three open statuses of a build are the ones the door refuses on');
reset role;
select pg_temp.x($q$update app.autonomous_sourcing_target_list_builds set status = 'completed',
  completed_at = pg_catalog.now() where role_id = '00000000-0000-4000-8000-000003610300'$q$);
set local role provena_web;
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(300), 0,
    pg_temp.tid(9005)),
  'moved:role_personas:1:false', 'once the build has ended the Role can move');

-- A Role that never had a switch gets a row, switched off.
select is(pg_temp.st(4), 'no row', 'a Role that was never switched has no settings row');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(400), 3,
    pg_temp.tid(9006)),
  'state_conflict:per_company:0:false', 'and expects lock version 0');
select is(pg_temp.st(4), 'no row', 'a refusal does not create the row');
select is(pg_temp.mv(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', pg_temp.tid(400), 0,
    pg_temp.tid(9006)),
  'moved:role_personas:1:false', 'the move creates it at lock version 1');
select is(pg_temp.st(4), 'role_personas:1:false', 'in role_personas and switched off');
select is(pg_temp.q(pg_catalog.format($q$select setting_row.enabled_changed_by_member_id::text
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L$q$, pg_temp.tid(400))),
  pg_temp.tid(11)::text, 'and records the Member who moved the Role as the one who set the switch');
select is(pg_temp.audits(4), 1, 'with one audit row');

-- ---------------------------------------------------------------------------
-- One way, and the pin
-- ---------------------------------------------------------------------------

reset role;
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set persona_mode = 'per_company' where role_id = %L$q$, pg_temp.tid(100))),
  '55000', 'moving a role_personas Role back to per_company raises 55000');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set persona_mode = 'per_company', lock_version = lock_version + 1
    where role_id = %L$q$, pg_temp.tid(400))),
  '55000', 'whatever else the statement changes');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set persona_mode = 'role_personas' where role_id = %L$q$, pg_temp.tid(100))),
  'ok', 'writing the mode it already has is no change');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set persona_mode = 'role_personas' where role_id = %L$q$, pg_temp.tid(500))),
  'ok', 'and the guard allows the one move forward by itself');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_settings set enabled = false where role_id = %L$q$, pg_temp.tid(100))),
  'ok', 'every other column of a role_personas Role still updates');
select is(pg_temp.st(1), 'role_personas:1:true', 'and the mode of Role 1 is what the door left');

-- A cycle opens in its Role's mode.
select is(pg_temp.trap($q$select pg_temp.mk_cycle(1, 1, 'queued', 'switch_on')$q$), '55000',
  'a cycle written without the mode for a role_personas Role raises 55000');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(1, 1, 'queued', 'switch_on', 'per_company')$q$), '55000',
  'and so does one that names per_company');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(1, 1, 'queued', 'auto_start', 'role_personas')$q$), 'ok',
  'a cycle that names role_personas for a role_personas Role is accepted');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(5, 2, 'queued', 'switch_on', 'role_personas')$q$), '55000',
  'a cycle that names role_personas for a per_company Role raises 55000');
select is(pg_temp.trap($q$select pg_temp.mk_cycle(5, 2, 'queued', 'switch_on', 'per_company')$q$), 'ok',
  'and one that names per_company for it is accepted');
select pg_temp.x($q$select pg_temp.mk_cycle(1, 1, 'completed', 'auto_start', 'role_personas')$q$);
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_cycles set persona_mode = 'per_company' where role_id = %L$q$, pg_temp.tid(100))),
  '55000', 'a cycle''s mode cannot be changed to the other one');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_cycles set persona_mode = 'role_personas' where role_id = %L$q$, pg_temp.tid(500))),
  '55000', 'in either direction');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_cycles set persona_mode = persona_mode, cost_micro_usd = 5 where role_id = %L$q$, pg_temp.tid(100))),
  'ok', 'and a cycle still updates every other column');
select is(pg_temp.trap(pg_catalog.format(
  $q$update app.autonomous_sourcing_cycles set status = 'failed' where role_id = %L$q$, pg_temp.tid(100))),
  'ok', 'including its status, which the pin does not read');

-- The door the engine used before the mode opens a per-company cycle: it works for a per_company Role and
-- raises for a role_personas one, and then no cycle exists.
select is(pg_temp.trap(pg_catalog.format(
  $q$select outcome from private.open_autonomous_sourcing_cycle(%L, pg_catalog.gen_random_uuid(), 'switch_on')$q$,
  pg_temp.tid(500))), 'ok', 'the old door still opens a cycle for a per_company Role');
select is(pg_temp.q(pg_catalog.format($q$select outcome from private.open_autonomous_sourcing_cycle(%L,
  pg_catalog.gen_random_uuid(), 'switch_on')$q$, pg_temp.tid(500))), 'opened', 'which is the opened outcome');
select is(pg_temp.q(pg_catalog.format($q$select persona_mode from app.autonomous_sourcing_cycles where role_id = %L$q$,
  pg_temp.tid(500))), 'per_company', 'and the cycle it wrote is per_company');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set persona_mode = 'role_personas'
  where role_id = %L$q$, pg_temp.tid(500)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'failed', completed_at = pg_catalog.now()
  where role_id = %L$q$, pg_temp.tid(500)));
select is(pg_temp.trap(pg_catalog.format(
  $q$select outcome from private.open_autonomous_sourcing_cycle(%L, pg_catalog.gen_random_uuid(), 'threshold')$q$,
  pg_temp.tid(500))), '55000', 'for the same Role in role_personas the old door raises 55000');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles
  where role_id = %L and cycle_number > 2$q$, pg_temp.tid(500))), '0', 'and no cycle exists after it');

-- The sweep's list leaves out a role_personas Role.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = true where role_id in (%L, %L)$q$,
  pg_temp.tid(100), pg_temp.tid(300)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = true
  where role_id = %L$q$, pg_temp.tid(200)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at) values (%L, true, %L, pg_catalog.now())
  on conflict (role_id) do update set enabled = true$q$, pg_temp.tid(400), pg_temp.tid(11)));
set local role provena_worker;
select is((select pg_catalog.count(*)::integer from private.list_autonomous_sourcing_roles_to_advance(500) as listed
  where listed.role_id in (pg_temp.tid(100), pg_temp.tid(200), pg_temp.tid(300), pg_temp.tid(400), pg_temp.tid(500))),
  0, 'the sweep lists none of the five Roles, which are all in role_personas now');
reset role;
select pg_temp.x(pg_catalog.format($q$insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id) values (%L, %L, 'Persona Role 6', 'active', 'America/Toronto', pg_catalog.now(), %L);
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at) values (%L, true, %L, pg_catalog.now())$q$,
  pg_temp.tid(600), pg_temp.tid(21), pg_temp.tid(11), pg_temp.tid(600), pg_temp.tid(11)));
set local role provena_worker;
select is((select pg_catalog.array_agg(listed.role_id::text order by listed.role_id)
  from private.list_autonomous_sourcing_roles_to_advance(500) as listed
  where listed.role_id in (pg_temp.tid(100), pg_temp.tid(200), pg_temp.tid(300), pg_temp.tid(400),
    pg_temp.tid(500), pg_temp.tid(600))), array[pg_temp.tid(600)::text],
  'and lists a switched-on per_company Role');
reset role;
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled = false where role_id = %L$q$,
  pg_temp.tid(600)));
set local role provena_worker;
select is((select pg_catalog.count(*)::integer from private.list_autonomous_sourcing_roles_to_advance(500) as listed
  where listed.role_id = pg_temp.tid(600)), 0, 'and not a Role that is switched off');
reset role;

-- ---------------------------------------------------------------------------
-- The read door
-- ---------------------------------------------------------------------------

set local role provena_web;
select is(pg_temp.modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
    array[pg_temp.tid(100), pg_temp.tid(600), pg_temp.tid(999)]),
  pg_catalog.format('loaded:[{"roleId": "%s", "personaMode": "role_personas"}, {"roleId": "%s", "personaMode": "per_company"}]',
    pg_temp.tid(100), pg_temp.tid(600)),
  'the read lists each Role that exists with its mode, and leaves out one that does not');
select is(pg_temp.modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', '{}'::uuid[]),
  'loaded:[]', 'an empty list is an empty answer');
select is((select loaded.modes_json -> 0 ->> 'personaMode'
  from private.load_autonomous_sourcing_persona_modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
    array[pg_temp.tid(100), pg_temp.tid(100)]) as loaded),
  'role_personas', 'a repeated id does not break it');
select is(pg_temp.modes(pg_temp.tid(12), '00000000-0000-4000-8000-000000036102', array[pg_temp.tid(100)]),
  'actor_forbidden:-', 'a revoked Member cannot read');
select is(pg_temp.modes(pg_temp.tid(11), pg_catalog.gen_random_uuid(), array[pg_temp.tid(100)]),
  'actor_forbidden:-', 'nor an auth user that is not the Member''s');
select is(pg_temp.modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', null),
  'invalid_request:-', 'a null list is invalid');
select is(pg_temp.modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101', array[pg_temp.tid(100), null]::uuid[]),
  'invalid_request:-', 'and so is a null element');
select is(pg_temp.modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
    (select pg_catalog.array_agg(pg_catalog.gen_random_uuid()) from pg_catalog.generate_series(1, 501))),
  'invalid_request:-', 'and so are 501 ids');
select is((select pg_catalog.jsonb_array_length(loaded.modes_json)
  from private.load_autonomous_sourcing_persona_modes(pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
    (select pg_catalog.array_agg(role_row.id) from (select pg_catalog.gen_random_uuid() as id
      from pg_catalog.generate_series(1, 498) union all select pg_temp.tid(100)
      union all select pg_temp.tid(600)) as role_row)) as loaded),
  2, 'and 500 ids are answered');
reset role;

-- ---------------------------------------------------------------------------
-- The policy columns
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.string_agg(limits.setting_key || ':' || limits.kind || ':'
    || coalesce(limits.minimum::text, '-') || ':' || coalesce(limits.maximum::text, '-'), ',' order by limits.ordinal)
  from private.autonomous_sourcing_policy_limits() as limits where limits.ordinal > 37$q$),
  'personas_per_role_max:integer:1:30,persona_source_companies_max:integer:1:50,'
  || 'persona_company_pool:integer:1:200,searches_per_cycle_max:integer:1:200,'
  || 'profiles_per_search:integer:1:100,market_searches_per_persona:integer:0:5,'
  || 'market_spend_share_max_percent:integer:0:100,search_min_new_percent:integer:0:100,'
  || 'search_cooldown_days:integer:1:365,judged_per_cycle_max:integer:1:1000,'
  || 'persona_retire_min_decisions:integer:1:1000,persona_retire_max_approval_percent:integer:0:100,'
  || 'unverifiable_must_have_percent:integer:1:100,unverifiable_must_have_min_judged:integer:1:1000,'
  || 'review_undo_hours:integer:1:168,learning_outcome_weight_percent:integer:0:100,'
  || 'autostart_roles_created_from:date:-:-,move_read_enabled:switch:-:-',
  'the limits list the eighteen new settings after the 37 there were, a date and a switch with no bounds');
select is(pg_temp.q($q$select pg_catalog.string_agg(version_row.personas_per_role_max || ':'
    || version_row.persona_source_companies_max || ':' || version_row.persona_company_pool || ':'
    || version_row.searches_per_cycle_max || ':' || version_row.profiles_per_search || ':'
    || version_row.market_searches_per_persona || ':' || version_row.market_spend_share_max_percent || ':'
    || version_row.search_min_new_percent || ':' || version_row.search_cooldown_days || ':'
    || version_row.judged_per_cycle_max || ':' || version_row.persona_retire_min_decisions || ':'
    || version_row.persona_retire_max_approval_percent || ':' || version_row.unverifiable_must_have_percent || ':'
    || version_row.unverifiable_must_have_min_judged || ':' || version_row.review_undo_hours || ':'
    || version_row.learning_outcome_weight_percent || ':' || coalesce(version_row.autostart_roles_created_from::text, 'unset')
    || ':' || version_row.move_read_enabled::text, ',')
  from app.autonomous_sourcing_policy_versions as version_row where version_row.version_number = 1$q$),
  '15:12:40:40:50:1:25:10:30:200:15:5:70:30:24:50:unset:true',
  'the seeded version holds the defaults, with the go-live date unset and the willingness step on');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_policy_versions$q$), '1',
  'and no version row was written');

-- Every limit is the column check's: the minimum and maximum are accepted and one past either is refused.
create function pg_temp.bound_misses() returns integer language plpgsql as $function$
declare
  limit_row record;
  misses integer := 0;
  base_columns text := 'id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle';
  sql_text text;
begin
  for limit_row in
    select split_part(entry, ':', 1) as setting_key, split_part(entry, ':', 2)::integer as minimum,
      split_part(entry, ':', 3)::integer as maximum
    from pg_catalog.unnest(pg_catalog.string_to_array(pg_temp.q($q$select pg_catalog.string_agg(
        limits.setting_key || ':' || limits.minimum || ':' || limits.maximum, ',' order by limits.ordinal)
      from private.autonomous_sourcing_policy_limits() as limits
      where limits.kind = 'integer' and limits.ordinal > 37$q$), ',')) as listed (entry)
  loop
    foreach sql_text in array array[limit_row.minimum::text, limit_row.maximum::text] loop
      if pg_temp.trap(pg_catalog.format(
        $q$insert into app.autonomous_sourcing_policy_versions (%s, %I)
          values (pg_catalog.gen_random_uuid(), 2, 'migration', 1, 1, 1, 1, %s)$q$,
        base_columns, limit_row.setting_key, sql_text)) is distinct from 'ok' then
        misses := misses + 1;
      end if;
    end loop;
    if pg_temp.trap(pg_catalog.format(
      $q$insert into app.autonomous_sourcing_policy_versions (%s, %I)
        values (pg_catalog.gen_random_uuid(), 2, 'migration', 1, 1, 1, 1, %s)$q$,
      base_columns, limit_row.setting_key, limit_row.minimum - 1))
      is distinct from 'autonomous_sourcing_policy_versions_role_personas_check' then
      misses := misses + 1;
    end if;
    if pg_temp.trap(pg_catalog.format(
      $q$insert into app.autonomous_sourcing_policy_versions (%s, %I)
        values (pg_catalog.gen_random_uuid(), 2, 'migration', 1, 1, 1, 1, %s)$q$,
      base_columns, limit_row.setting_key, limit_row.maximum + 1))
      is distinct from 'autonomous_sourcing_policy_versions_role_personas_check' then
      misses := misses + 1;
    end if;
  end loop;
  return misses;
end
$function$;
grant execute on function pg_temp.bound_misses() to public;
select is(pg_temp.bound_misses(), 0,
  'the column check accepts each of the 16 numeric limits exactly and refuses one past it, as the limits function says');

-- The operator door takes a date, null and a switch, and refuses the wrong kinds with the new codes.
create function pg_temp.setp(p_version integer, p_changes text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select door.outcome || ':' || coalesce(door.version_number::text, '-') || ':'
      || coalesce(door.problems::text, '-')
    from private.set_autonomous_sourcing_policy(%L, %s, %L::jsonb, 'Persona mode test.') as door$q$,
    pg_temp.tid(11), p_version, p_changes))
$function$;
grant execute on function pg_temp.setp(integer, text) to public;
select is(pg_temp.setp(1, '{"autostart_roles_created_from": "2026-02-30"}'),
  'invalid_request:-:[{"code": "not_a_date", "maximum": null, "minimum": null, "setting": "autostart_roles_created_from"}]',
  'a day that does not exist is refused as not a date, with no limits');
select is(pg_temp.setp(1, '{"autostart_roles_created_from": "tomorrow"}'),
  'invalid_request:-:[{"code": "not_a_date", "maximum": null, "minimum": null, "setting": "autostart_roles_created_from"}]',
  'and so is a word');
select is(pg_temp.setp(1, '{"autostart_roles_created_from": "2026-1-01"}') like 'invalid_request:-:%not_a_date%', true,
  'and a date that is not written with two digits for the month');
select is(pg_temp.setp(1, '{"autostart_roles_created_from": 20261201}') like 'invalid_request:-:%not_a_date%', true,
  'and a number');
select is(pg_temp.setp(1, '{"move_read_enabled": 1}'),
  'invalid_request:-:[{"code": "not_a_boolean", "maximum": null, "minimum": null, "setting": "move_read_enabled"}]',
  'a number for the switch is refused as not a boolean');
select is(pg_temp.setp(1, '{"move_read_enabled": "true"}') like 'invalid_request:-:%not_a_boolean%', true,
  'and so is the word true in quotes');
select is(pg_temp.setp(1, '{"move_read_enabled": null}') like 'invalid_request:-:%not_a_boolean%', true,
  'and null');
select is(pg_temp.setp(1, '{"personas_per_role_max": 31}'),
  'invalid_request:-:[{"code": "above_maximum", "maximum": 30, "minimum": 1, "setting": "personas_per_role_max"}]',
  'a number past its limit is refused with the limits');
select is(pg_temp.setp(1, '{"review_undo_hours": 0}'),
  'invalid_request:-:[{"code": "below_minimum", "maximum": 168, "minimum": 1, "setting": "review_undo_hours"}]',
  'in either direction');
select is(pg_temp.setp(1, '{"autostart_roles_created_from": "2028-02-29", "move_read_enabled": false, "review_undo_hours": 48}'),
  'changed:2:-', 'a real day, a switch and a number are accepted together as version 2');
select is(pg_temp.q($q$select version_row.autostart_roles_created_from::text || ':' || version_row.move_read_enabled::text
    || ':' || version_row.review_undo_hours::text || ':' || version_row.origin
  from app.autonomous_sourcing_policy_versions as version_row where version_row.version_number = 2$q$),
  '2028-02-29:false:48:operator', 'the mirror writes them to the version row');
select is(pg_temp.setp(2, '{"autostart_roles_created_from": null, "move_read_enabled": true}'),
  'changed:3:-', 'a null date and the switch back on are a change');
select is(pg_temp.q($q$select coalesce(version_row.autostart_roles_created_from::text, 'unset') || ':' || version_row.move_read_enabled::text
    || ':' || version_row.review_undo_hours::text
  from app.autonomous_sourcing_policy_versions as version_row where version_row.version_number = 3$q$),
  'unset:true:48', 'and the third version reads unset and on');
select is(pg_temp.setp(3, '{"autostart_roles_created_from": null, "move_read_enabled": true}'),
  'unchanged:3:-', 'setting the values a version holds is unchanged');

select * from finish();
rollback;
