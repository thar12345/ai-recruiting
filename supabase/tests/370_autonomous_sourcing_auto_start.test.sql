-- PRO-790. A Role of the role_personas persona mode starts sourcing by itself. One table holds each
-- start; one helper lists every reason a Role is not running; one core starts a Role by the Beta
-- switch's own helpers and is undone by a refusal of the gate every target list build passes; four
-- worker doors list the Roles to enrol, enrol one, list the starts whose build has ended and record
-- an attempt at the first round; two web doors let a Member start a Role and read where a Role
-- stands. Every scenario below runs in a subtransaction that is undone unless it says it commits, so
-- a few fixtures serve many attempts.
begin;
select plan(160);

create temporary table start_objects (signature text primary key, runtime_role text) on commit drop;
insert into start_objects (signature, runtime_role) values
  ('private.list_autonomous_sourcing_roles_to_enrol(integer)', 'provena_worker'),
  ('private.enrol_autonomous_sourcing_role(uuid, uuid)', 'provena_worker'),
  ('private.list_autonomous_sourcing_role_starts_to_open(integer)', 'provena_worker'),
  ('private.record_autonomous_sourcing_role_start_attempt(uuid, text, uuid, text[], uuid)', 'provena_worker'),
  ('private.start_autonomous_sourcing_role_personas(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_start_state(uuid, uuid, uuid[])', 'provena_web'),
  ('private.autonomous_sourcing_start_waits(uuid)', null),
  ('private.start_autonomous_sourcing_role_personas_core(uuid, uuid, text, uuid, uuid, uuid, uuid)', null);
grant select on start_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from start_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  8, 'the six doors and the two helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129235314'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from start_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'four doors run only as the worker, two only as the web and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join start_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef)),
  0, 'every object is security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join start_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_start_waits:s,enrol_autonomous_sourcing_role:v,'
  || 'list_autonomous_sourcing_role_starts_to_open:s,list_autonomous_sourcing_roles_to_enrol:s,'
  || 'load_autonomous_sourcing_start_state:s,record_autonomous_sourcing_role_start_attempt:v,'
  || 'start_autonomous_sourcing_role_personas:v,start_autonomous_sourcing_role_personas_core:v',
  'the reads and the waits helper are stable and every function that writes is volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('enrol_autonomous_sourcing_role', 'start_autonomous_sourcing_role_personas')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.role_brains') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update')),
  2, 'both doors that start a Role take the Company for share, then the Role, then the Brains');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'enrol_autonomous_sourcing_role'
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'skip locked') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for update') = 0),
  1, 'the enrol door skips locked rows and never locks the settings row');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join start_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.open_autonomous_sourcing_cycle(') > 0
      or pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'private.set_autonomous_sourcing(') > 0)),
  0, 'no door or helper calls the per-company open door or the Beta switch');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from start_objects as object_row)
    and description_row.description like '%PRO-790%'), 8,
  'every door and helper names this change in its comment');

-- The table.
select is((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass), true,
  'row level security is on for the start table');
select is((select pg_catalog.array_agg(policy_row.polname::text)
  from pg_catalog.pg_policy as policy_row
  where policy_row.polrelid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass),
  array['backup_select'], 'the start table has the backup read policy and no other');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('anon'), ('authenticated'), ('service_role'),
    ('provena_release_operator')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.autonomous_sourcing_role_starts',
    privilege.privilege_name)), 0, 'no runtime role holds a privilege on the start table');
select is((select pg_catalog.has_table_privilege('provena_backup', 'app.autonomous_sourcing_role_starts', 'select')),
  true, 'the backup role reads the start table');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, null),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid,role_id:uuid,start_kind:text,requested_by_member_id:uuid,build_id:uuid,status:text,'
  || 'end_reason:text,first_cycle_id:uuid,last_outcome:text,last_missing_parts:text[],'
  || 'attempt_count:integer,last_attempted_at:timestamp with time zone,correlation_id:uuid,'
  || 'lock_version:bigint,created_at:timestamp with time zone,updated_at:timestamp with time zone,'
  || 'opened_at:timestamp with time zone,ended_at:timestamp with time zone,active_role_id:uuid',
  'the start table has these columns');
select is((select pg_catalog.string_agg(constraint_row.conname::text, ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass),
  'autonomous_sourcing_role_starts_attempt_check,autonomous_sourcing_role_starts_build_fkey,'
  || 'autonomous_sourcing_role_starts_cycle_fkey,autonomous_sourcing_role_starts_end_reason_check,'
  || 'autonomous_sourcing_role_starts_ended_check,autonomous_sourcing_role_starts_kind_check,'
  || 'autonomous_sourcing_role_starts_last_outcome_check,autonomous_sourcing_role_starts_lock_check,'
  || 'autonomous_sourcing_role_starts_member_fkey,autonomous_sourcing_role_starts_missing_check,'
  || 'autonomous_sourcing_role_starts_opened_check,autonomous_sourcing_role_starts_pkey,'
  || 'autonomous_sourcing_role_starts_requester_check,autonomous_sourcing_role_starts_role_fkey,'
  || 'autonomous_sourcing_role_starts_status_check',
  'the start table has these named constraints');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes
  where schemaname = 'app' and tablename = 'autonomous_sourcing_role_starts'
    and indexname in ('autonomous_sourcing_role_starts_one_pending_key', 'autonomous_sourcing_role_starts_role_idx')),
  2, 'the one-pending index and the Role index exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass
    and constraint_row.confdeltype is not null and constraint_row.contype = 'f'
    and constraint_row.confdeltype <> 'r'), 0, 'every foreign key of the start table restricts deletes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = 'app.autonomous_sourcing_role_starts'::pg_catalog.regclass
    and description_row.objsubid > 0), 16,
  'every column of the start table has a comment except the id and the two row timestamps');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037001');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000370' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The request key and the correlation id of attempt n.
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
grant execute on function pg_temp.tid(integer), pg_temp.rk(integer), pg_temp.corr() to public;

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
create function pg_temp.scene_as(p_role text, p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    execute pg_catalog.format('set local role %I', p_role);
    foreach call_sql in array p_calls loop
      execute call_sql into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end loop;
    set local role provena_migrator;
    if p_after is not null then
      execute p_after into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end if;
    joined := pg_catalog.array_to_string(answers, ' | ');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
    when others then
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create function pg_temp.scene(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_worker', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_web(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_web', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_owner(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_migrator', p_setup, p_calls, p_after) $function$;
create function pg_temp.x(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.scene_as(text, text, text[], text), pg_temp.scene(text, text[], text),
  pg_temp.scene_web(text, text[], text), pg_temp.scene_owner(text, text[], text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', 'start-active@example.test', 'Active Member', 'active');
-- Company 21 is ready; 22 has no client stage; 23 has no Company Brain.
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Start Client', 'start-client', 'https://www.startclient.example.test/about', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Stageless Client', 'stageless-client', 'https://stageless.example.test', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Brainless Client', 'brainless-client', 'https://brainless.example.test', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(23), 40, 'provider');
insert into app.company_brains (id, company_id) values
  (pg_temp.tid(41), pg_temp.tid(21)), (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'start-fixture-21', '{}'::jsonb, pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'start-fixture-22', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- Role p_n of a company. p_brain is ready (approved, a band, two target companies), unapproved (a
-- newer version is current), noband or notargets.
create function pg_temp.mk_role(p_n integer, p_company integer, p_created timestamptz, p_status text,
  p_brain text default 'ready') returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Start Role ' || p_n::text,
    p_status::app.role_status, 'America/Toronto',
    case when p_status = 'draft' then null else p_created end,
    case when p_status = 'archived' then p_created end, p_created, pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'start-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11),
    case when p_brain = 'noband' then null
      else '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb end);
  if p_brain <> 'notargets' then
    insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
      origin_kind, created_by_member_id)
    values (approved_id, 'target-1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
      (approved_id, 'target-2', 'target_company', 'Brightwell', 1, 'human_authored', pg_temp.tid(11));
  end if;
  if p_brain = 'unapproved' then
    insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
      content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
    values (pg_temp.tid(p_n * 100 + 2), new_brain_id, 2, 'human_edit', 1, 'start-v2-' || p_n::text,
      '{}'::jsonb, pg_temp.tid(11),
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
    update app.role_brains set current_version_id = pg_temp.tid(p_n * 100 + 2),
      latest_approved_version_id = approved_id where id = new_brain_id;
  else
    update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
    where id = new_brain_id;
  end if;
  -- A brief of the sources as they stand, for a Role whose Company has a stage and a Brain.
  if p_company = 21 and p_brain = 'ready' then
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id, pg_temp.tid(51),
      (select stage_row.lock_version from app.client_company_stages as stage_row
        where stage_row.company_id = pg_temp.tid(21)), 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'Start Role ' || p_n::text),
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
      pg_catalog.md5('start-brief-' || p_n::text) || pg_catalog.md5('start-brief-x-' || p_n::text));
  end if;
end
$function$;
create function pg_temp.mk_settings(p_n integer, p_mode text, p_enabled boolean, p_lock bigint default 1)
returns void language sql as $function$
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode, lock_version)
  values (pg_temp.tid(p_n * 100), p_enabled, pg_temp.tid(11), pg_catalog.now(), p_mode, p_lock)
$function$;

-- The go-live date is 2026-06-01 (UTC midnight).
do $policy$
begin
  perform (select door.outcome from private.set_autonomous_sourcing_policy(
    pg_temp.tid(11), 1, '{"autostart_roles_created_from": "2026-06-01"}'::jsonb, 'Auto start test.') as door);
end
$policy$;

-- 1 is ready and was created on the go-live midnight; 2 was created one second before it; 3 and 4
-- have settings; 5 is a draft; 6 has an unapproved Role Brain, 7 no band; 8 has no client stage and
-- 9 no Company Brain; 10 has no target companies; 11 is archived; 12 and 13 are started below; 14 is
-- a per_company Role that is on; 15 has several reasons; 16 is ready and newer than 1.
select pg_temp.mk_role(1, 21, '2026-06-01 00:00:00+00', 'active');
select pg_temp.mk_role(2, 21, '2026-05-31 23:59:59+00', 'active');
select pg_temp.mk_role(3, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(4, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(5, 21, '2026-07-15 12:00:00+00', 'draft');
select pg_temp.mk_role(6, 21, '2026-07-15 12:00:00+00', 'active', 'unapproved');
select pg_temp.mk_role(7, 21, '2026-07-15 12:00:00+00', 'active', 'noband');
select pg_temp.mk_role(8, 22, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(9, 23, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(10, 21, '2026-07-20 12:00:00+00', 'active', 'notargets');
select pg_temp.mk_role(11, 21, '2026-07-15 12:00:00+00', 'archived');
select pg_temp.mk_role(12, 21, '2026-07-16 12:00:00+00', 'active');
select pg_temp.mk_role(13, 21, '2026-07-17 12:00:00+00', 'active');
select pg_temp.mk_role(14, 21, '2026-07-15 12:00:00+00', 'active');
select pg_temp.mk_role(15, 22, '2026-05-01 12:00:00+00', 'draft', 'unapproved');
select pg_temp.mk_role(16, 21, '2026-06-02 12:00:00+00', 'active');
select pg_temp.mk_settings(3, 'per_company', false);
select pg_temp.mk_settings(4, 'role_personas', false, 3);
select pg_temp.mk_settings(14, 'per_company', true);
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

-- The enrol door as outcome.
create function pg_temp.enrol(p_role integer) returns text language sql as $function$
  select door.outcome from private.enrol_autonomous_sourcing_role(pg_temp.tid(p_role * 100), pg_temp.corr()) as door
$function$;
-- The Member door as outcome:lock:replayed:has a start.
create function pg_temp.mstart(p_role integer, p_lock bigint, p_key integer default 1,
  p_auth uuid default '00000000-0000-4000-8000-000000037001') returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.lock_version::text, '-') || ':' || door.was_replayed::text
    || ':' || (door.start_id is not null)::text
  from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), p_auth, pg_temp.tid(p_role * 100),
    p_lock, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
-- The newest start of Role n.
create function pg_temp.sid(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select start_row.id::text from app.autonomous_sourcing_role_starts as start_row
    where start_row.role_id = %L order by start_row.created_at desc, start_row.id desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
-- The newest cycle of Role n.
create function pg_temp.cy(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L order by cycle_row.cycle_number desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
-- The waits of Role n, joined.
create function pg_temp.waits(p_role integer) returns text language sql as $function$
  select coalesce(nullif(pg_catalog.array_to_string(private.autonomous_sourcing_start_waits(pg_temp.tid(p_role * 100)), ','), ''), '-')
$function$;
-- The first wait and the cycle gate's answer of Role n.
create function pg_temp.parity(p_role integer) returns text language sql as $function$
  select coalesce((private.autonomous_sourcing_start_waits(pg_temp.tid(p_role * 100)))[1], 'none') || '='
    || coalesce(private.autonomous_sourcing_cycle_blocker(pg_temp.tid(p_role * 100)), 'none')
$function$;
-- The record door as outcome:status.
create function pg_temp.rec(p_start uuid, p_outcome text, p_cycle uuid default null, p_parts text[] default null)
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.status, '-')
  from private.record_autonomous_sourcing_role_start_attempt(p_start, p_outcome, p_cycle, p_parts, pg_temp.corr()) as door
$function$;
-- Opens a round of Role n for a request key by the persona round's own door, as the owner.
create function pg_temp.open_for(p_role integer, p_key uuid) returns text language sql as $function$
  select opened.outcome from private.open_autonomous_sourcing_persona_cycle(
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 71), 'auto_start', null, p_key, pg_temp.corr()) as opened
$function$;
-- Ends the build of Role n.
create function pg_temp.end_build(p_role integer, p_status text default 'completed') returns text
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds
    set status = %L, completed_at = pg_catalog.now(),
      error_code = case when %L = 'failed' then 'research_interrupted' end
    where role_id = %L$q$, p_status, p_status, pg_temp.tid(p_role * 100)))
$function$;
-- What a Role has written: settings, exclusions, builds, starts and audit rows.
create function pg_temp.foot(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select
    (select pg_catalog.count(*) from app.autonomous_sourcing_settings where role_id = %1$L)::text || ',' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_exclusions where role_id = %1$L)::text || ',' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds where role_id = %1$L)::text || ',' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_role_starts where role_id = %1$L)::text || ',' ||
    (select pg_catalog.count(*) from app.audit_events where after_json ->> 'roleId' = %2$L)::text$q$,
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100)::text))
$function$;
-- The settings of Role n as mode:enabled:lock:attributed to the Member:pause override.
create function pg_temp.sett(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce((select setting_row.persona_mode || ':' || setting_row.enabled::text
      || ':' || setting_row.lock_version::text || ':' || (setting_row.enabled_changed_by_member_id = %L)::text
      || ':' || coalesce(setting_row.pause_override_reason, '-') || ':' || coalesce(setting_row.pause_reason, '-')
      from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L), 'none')$q$,
    pg_temp.tid(11), pg_temp.tid(p_role * 100)))
$function$;
-- The newest start of Role n as kind:status:end reason:requester:build is the Role's active build:attempts:last outcome.
create function pg_temp.strt(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce((select start_row.start_kind || ':' || start_row.status
      || ':' || coalesce(start_row.end_reason, '-') || ':' || coalesce(start_row.requested_by_member_id::text, '-')
      || ':' || start_row.attempt_count::text || ':' || coalesce(start_row.last_outcome, '-')
      || ':' || coalesce(pg_catalog.array_to_string(start_row.last_missing_parts, ','), '')
      from app.autonomous_sourcing_role_starts as start_row where start_row.role_id = %L
      order by start_row.created_at desc, start_row.id desc limit 1), 'none')$q$, pg_temp.tid(p_role * 100)))
$function$;
-- The count of audit rows of an action for Role n.
create function pg_temp.aud(p_role integer, p_action text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row
    where audit_row.action = %L and audit_row.after_json ->> 'roleId' = %L$q$, p_action,
    pg_temp.tid(p_role * 100)::text))
$function$;
-- Makes the Role spent: a completed cycle that cost nearly the policy's monthly cap.
create function pg_temp.spend(p_role integer) returns text language plpgsql as $function$
declare new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_catalog.gen_random_uuid(), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, cost_micro_usd, completed_at)
  select pg_temp.tid(p_role * 100), 1, 'completed', 'manual',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    brain_row.latest_approved_version_id, new_job_id, 499995000, pg_catalog.now()
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  return 'done';
end
$function$;
-- A normal sourcing search running on Role n.
create function pg_temp.search(p_role integer) returns text language plpgsql as $function$
begin
  insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
  values (pg_temp.tid(p_role * 100 + 81), pg_temp.tid(p_role * 100), 'Search strategy',
    pg_temp.tid(p_role * 100 + 82), pg_temp.tid(p_role * 100 + 82));
  insert into app.strategy_versions (id, strategy_id, version_number, source,
    role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
    change_reason, created_by_member_id) values (pg_temp.tid(p_role * 100 + 82),
    pg_temp.tid(p_role * 100 + 81), 1, 'human_edit', pg_temp.tid(p_role * 100 + 1),
    '{"filters":[],"ranking":[],"sort":"stable"}', 'No filters', 'No ranking criteria',
    'PRO-790 synthetic', pg_temp.tid(11));
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id) values
    (pg_temp.tid(p_role * 100 + 83), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
     pg_temp.tid(p_role * 100 + 84), 'pending', 1, 'start-wait-job-' || p_role::text, '{}'::jsonb,
     pg_catalog.gen_random_uuid());
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
    strategy_version_id, role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
    query_variant_cap) values (pg_temp.tid(p_role * 100 + 84), pg_temp.tid(p_role * 100),
    pg_temp.tid(p_role * 100 + 81), 1, 'exa_search', pg_temp.tid(p_role * 100 + 82),
    pg_temp.tid(p_role * 100 + 1), 100, 'queued', pg_temp.tid(11),
    pg_temp.tid(p_role * 100 + 83), pg_catalog.gen_random_uuid(), 1000000, 5);
  return 'done';
end
$function$;
-- Removes the go-live date, as a new policy version.
create function pg_temp.no_go_live() returns text language sql as $function$
  select door.outcome from private.set_autonomous_sourcing_policy(
    pg_temp.tid(11), 2, '{"autostart_roles_created_from": null}'::jsonb, 'Auto start test.') as door
$function$;
-- The read door as the states array, for the listed Roles of the Member.
create function pg_temp.state(p_roles integer[]) returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.states_json::text, '-')
  from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001',
    array(select pg_temp.tid(listed.role_number * 100) from pg_catalog.unnest(p_roles) as listed(role_number))) as door
$function$;
grant execute on function pg_temp.enrol(integer), pg_temp.mstart(integer, bigint, integer, uuid),
  pg_temp.sid(integer), pg_temp.cy(integer), pg_temp.waits(integer), pg_temp.parity(integer),
  pg_temp.rec(uuid, text, uuid, text[]), pg_temp.open_for(integer, uuid),
  pg_temp.end_build(integer, text), pg_temp.foot(integer), pg_temp.sett(integer), pg_temp.strt(integer),
  pg_temp.aud(integer, text), pg_temp.spend(integer), pg_temp.search(integer), pg_temp.no_go_live(),
  pg_temp.state(integer[]) to public;

-- Roles 12 and 13 are started and kept: 12 by the sweep, 13 by the Member.
set local role provena_worker;
do $start$ begin perform pg_temp.enrol(12); end $start$;
reset role;
set local role provena_web;
do $start$ begin perform pg_temp.mstart(13, 0, 13); end $start$;
reset role;

-- ---------------------------------------------------------------------------
-- The waits helper
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_temp.waits(1)$q$), '-', 'a ready Role created on the go-live midnight waits for nothing');
select is(pg_temp.q($q$select pg_temp.waits(2)$q$), 'before_go_live',
  'a Role created a second before the go-live midnight waits for the date');
select is(pg_temp.q($q$select pg_temp.waits(5)$q$), 'role_inactive', 'a draft Role waits as inactive');
select is(pg_temp.q($q$select pg_temp.waits(11)$q$), 'role_inactive', 'an archived Role waits as inactive');
select is(pg_temp.q($q$select pg_temp.waits(6)$q$), 'role_brain_not_approved',
  'a Role whose current Role Brain version is not the approved one waits for approval');
select is(pg_temp.q($q$select pg_temp.waits(7)$q$), 'seniority_band_missing',
  'an approved Role Brain without a band waits for the band');
select is(pg_temp.q($q$select pg_temp.waits(8)$q$), 'client_stage_unknown', 'a Company with no stage waits for it');
select is(pg_temp.q($q$select pg_temp.waits(9)$q$), 'company_brain_missing', 'a Company without a Company Brain waits for it');
select is(pg_temp.q($q$select pg_temp.waits(10)$q$), 'no_target_companies',
  'a Role with no target company and no build waits for targets');
select is(pg_temp.scene_owner(null, array[$q$select pg_temp.waits(1)$q$]), '-',
  'the wait helper is a read, so a worker scene sees the same');
select is(pg_temp.scene_owner(
    pg_catalog.format($q$select private.queue_autonomous_sourcing_target_list_build(%L, 'switch_on', null, %L, false)$q$,
      pg_temp.tid(1000), pg_temp.corr()),
    array[$q$select pg_temp.waits(10)$q$]),
  '-', 'an active build hides no_target_companies: the list is not known to be empty yet');
select is(pg_temp.scene_owner('select pg_temp.spend(1)', array[$q$select pg_temp.waits(1)$q$]), 'monthly_cap_reached',
  'spend near the policy cap and one more lookup are over the cap');
select is(pg_temp.scene_owner(pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000
    where role_id = %L$q$, pg_temp.tid(1200)), array[$q$select pg_temp.waits(12)$q$]), 'monthly_cap_reached',
  'a Role''s own cap is used before the policy''s');
select is(pg_temp.scene_owner('select pg_temp.search(1)', array[$q$select pg_temp.waits(1)$q$]), 'sourcing_search_active',
  'a chat search that is running is a wait');
select is(pg_temp.q($q$select pg_temp.waits(15)$q$),
  'role_inactive,role_brain_not_approved,client_stage_unknown,before_go_live',
  'several reasons are all returned, in the application''s order');
select is(pg_temp.q($q$select pg_temp.waits(12)$q$), '-',
  'a Role that has settings is past the go-live date, and its running build hides the target wait');
select is(pg_temp.scene_owner('select pg_temp.no_go_live()', array[$q$select pg_temp.waits(1)$q$, $q$select pg_temp.waits(12)$q$]),
  'before_go_live | -', 'with no go-live date a Role with no settings waits for it and one with settings does not');
select is(pg_temp.q($q$select pg_catalog.array_to_string(private.autonomous_sourcing_start_waits(
  '00000000-0000-4000-8000-000003709999'::uuid), ',')$q$), 'role_inactive', 'an unknown Role waits as inactive');

-- Parity with the cycle gate: with one reason, its first code is the gate's answer.
select is(pg_temp.q($q$select pg_temp.parity(12)$q$), 'none=none', 'a ready started Role has no wait and no refusal');
select is(pg_temp.scene_owner(pg_catalog.format($q$update app.role_brains set latest_approved_version_id = null
    where role_id = %L$q$, pg_temp.tid(1200)), array[$q$select pg_temp.parity(12)$q$]),
  'role_brain_not_approved=role_brain_not_approved', 'an unapproved Role Brain: the same code');
select is(pg_temp.scene_owner(pg_catalog.format($q$update app.roles set status = 'paused' where id = %L$q$, pg_temp.tid(1200)),
    array[$q$select pg_temp.parity(12)$q$]), 'role_inactive=role_inactive', 'a paused Role: the same code');
select is(pg_temp.scene_owner('select pg_temp.mk_settings(7, ''role_personas'', true)', array[$q$select pg_temp.parity(7)$q$]),
  'seniority_band_missing=seniority_band_missing', 'a missing band: the same code');
select is(pg_temp.scene_owner('select pg_temp.mk_settings(8, ''role_personas'', true)', array[$q$select pg_temp.parity(8)$q$]),
  'client_stage_unknown=client_stage_unknown', 'an unknown client stage: the same code');
select is(pg_temp.scene_owner('select pg_temp.mk_settings(9, ''role_personas'', true)', array[$q$select pg_temp.parity(9)$q$]),
  'company_brain_missing=company_brain_missing', 'a missing Company Brain: the same code');
select is(pg_temp.scene_owner('select pg_temp.mk_settings(10, ''role_personas'', true)', array[$q$select pg_temp.parity(10)$q$]),
  'no_target_companies=no_target_companies', 'no target company and no build: the same code');
select is(pg_temp.scene_owner(pg_catalog.format($q$update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000
    where role_id = %L$q$, pg_temp.tid(1200)), array[$q$select pg_temp.parity(12)$q$]),
  'monthly_cap_reached=monthly_cap_reached', 'a reached cap: the same code');
select is(pg_temp.scene_owner('select pg_temp.search(12)', array[$q$select pg_temp.parity(12)$q$]),
  'sourcing_search_active=sourcing_search_active', 'a running chat search: the same code');

-- ---------------------------------------------------------------------------
-- The Roles to enrol
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null, array[
    $q$select pg_catalog.string_agg(listed.role_id::text, ',' order by listed.role_id) from private.list_autonomous_sourcing_roles_to_enrol(10) as listed$q$]),
  (select pg_catalog.string_agg(pg_temp.tid(n * 100)::text, ',' order by pg_temp.tid(n * 100)) from (values (1), (10), (16)) as roles(n)),
  'the list is the ready Roles with no settings created on or after the date: not an older Role, one with settings, a draft, an archived one or one with a wait');
select is(pg_temp.scene(null, array[
    $q$select pg_catalog.string_agg(listed.role_id::text, ',') from (select * from private.list_autonomous_sourcing_roles_to_enrol(10)) as listed$q$]),
  pg_temp.tid(100)::text || ',' || pg_temp.tid(1600)::text || ',' || pg_temp.tid(1000)::text,
  'oldest first');
select is(pg_temp.scene(null, array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(2) as listed$q$]), '2',
  'the limit applies');
select is(pg_temp.scene('select pg_temp.no_go_live()', array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(10) as listed$q$]), '0',
  'with no go-live date nothing is listed');
select is(pg_temp.scene('select pg_temp.spend(1)', array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(10) as listed where listed.role_id = '00000000-0000-4000-8000-000003700100'$q$]), '0',
  'a Role whose cap is reached is not listed');
select is(pg_temp.scene(null, array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(0)$q$]), ' | raised 22023', 'a limit of 0 raises');
select is(pg_temp.scene(null, array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(501)$q$]), ' | raised 22023', 'a limit past 500 raises');
select is(pg_temp.scene(null, array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_roles_to_enrol(null)$q$]), ' | raised 22023', 'a null limit raises');

-- ---------------------------------------------------------------------------
-- Enrol
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$, $q$select pg_temp.sett(1)$q$, $q$select pg_temp.foot(1)$q$,
    $q$select pg_temp.enrol(1)$q$, $q$select pg_temp.foot(1)$q$]),
  'started | role_personas:true:1:true:-:- | 1,1,1,1,3 | has_settings | 1,1,1,1,3',
  'a start writes the settings in role_personas mode switched on and attributed to the creator, the exclusion, one build, one start and three audit rows; a second call finds settings and writes nothing');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$], $q$select
    (select b.trigger_kind || ':' || b.open_cycle_on_finish::text || ':' || coalesce(b.requested_by_member_id::text, '-') || ':' || b.status
      from app.autonomous_sourcing_target_list_builds as b where b.role_id = '00000000-0000-4000-8000-000003700100')
    || ' | ' || (select e.kind || ':' || e.origin from app.autonomous_sourcing_exclusions as e where e.role_id = '00000000-0000-4000-8000-000003700100')$q$),
  'started | switch_on:false:-:queued | client_self:system',
  'the build is a switch_on build with no Member that will not open a per-company cycle, and the client company is excluded');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$], $q$select pg_temp.strt(1)$q$),
  'started | automatic:pending:-:-:0:-:', 'the start is automatic, pending, with no requester and no attempt');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$], $q$select
    s.build_id = b.id from app.autonomous_sourcing_role_starts as s join app.autonomous_sourcing_target_list_builds as b on b.role_id = s.role_id
    where s.role_id = '00000000-0000-4000-8000-000003700100'$q$),
  'started | true', 'the start names the build the door queued');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$], $q$select
    a.actor_kind::text || ':' || coalesce(a.member_id::text, '-') || ':' || a.resource_type || ':' || (a.after_json ->> 'startKind')
      || ':' || (a.after_json ->> 'personaMode') || ':' || (a.after_json ->> 'enabled')
    from app.audit_events as a where a.action = 'autonomous_sourcing.started' and a.after_json ->> 'roleId' = '00000000-0000-4000-8000-000003700100'$q$),
  'started | system:-:role:automatic:role_personas:true', 'the audit row is a system row that names the start, its kind and the mode');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(2)$q$, $q$select pg_temp.foot(2)$q$]), 'before_go_live | 0,0,0,0,0',
  'a Role created before the date is refused and nothing is written');
select is(pg_temp.scene('select pg_temp.no_go_live()', array[$q$select pg_temp.enrol(1)$q$, $q$select pg_temp.foot(1)$q$]),
  'automatic_start_off | 0,0,0,0,0', 'with no go-live date nothing is started');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(3)$q$, $q$select pg_temp.enrol(4)$q$, $q$select pg_temp.enrol(14)$q$,
    $q$select pg_temp.enrol(12)$q$]), 'has_settings | has_settings | has_settings | has_settings',
  'a Role with settings of either mode, on or off, is never started again');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(5)$q$, $q$select pg_temp.foot(5)$q$]), 'role_inactive | 0,0,0,0,0',
  'a draft Role is refused by the build gate and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(11)$q$, $q$select pg_temp.foot(11)$q$]), 'role_inactive | 0,0,0,0,0',
  'an archived Role is refused and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(6)$q$, $q$select pg_temp.foot(6)$q$]), 'role_brain_not_approved | 0,0,0,0,0',
  'an unapproved Role Brain is refused and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(7)$q$, $q$select pg_temp.foot(7)$q$]), 'seniority_band_missing | 0,0,0,0,0',
  'a missing band is refused and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(9)$q$, $q$select pg_temp.foot(9)$q$]), 'company_brain_missing | 0,0,0,0,0',
  'a missing Company Brain is refused and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(8)$q$, $q$select pg_temp.foot(8)$q$]), 'client_stage_unknown | 0,0,0,0,0',
  'an unknown client stage is refused and nothing is written');
select is(pg_temp.scene('select pg_temp.spend(1)', array[$q$select pg_temp.enrol(1)$q$, $q$select pg_temp.foot(1)$q$]),
  'monthly_cap_reached | 0,0,0,0,0', 'a reached cap is refused by the build gate and nothing is written');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(10)$q$, $q$select pg_temp.sett(10)$q$]),
  'started | role_personas:true:1:true:-:-', 'a Role with no target company yet is started: its first build finds them');
select is(pg_temp.scene('', array[
    $q$select door.outcome from private.enrol_autonomous_sourcing_role(null, null) as door$q$,
    $q$select door.outcome from private.enrol_autonomous_sourcing_role('00000000-0000-4000-8000-000003700100', null) as door$q$,
    $q$select door.outcome from private.enrol_autonomous_sourcing_role('00000000-0000-4000-8000-000003709999', '00000000-0000-4000-8000-000003700999') as door$q$]),
  'invalid_request | invalid_request | role_not_found', 'a null Role or correlation id is invalid and an unknown Role is not found');
select is(pg_temp.scene_web(null, array[$q$select pg_temp.enrol(1)$q$]), ' | raised 42501', 'the web cannot enrol a Role');
select is(pg_temp.scene('', array[$q$select pg_temp.enrol(1)$q$], $q$select pg_temp.aud(1, 'autonomous_sourcing.target_list_build_requested')
  || ':' || pg_temp.aud(1, 'autonomous_sourcing.exclusion_added')$q$), 'started | 1:1',
  'the build and the exclusion each write their own audit row, through the helpers the switch calls');

-- The committed start of Role 12.
select is(pg_temp.q($q$select pg_temp.sett(12) || ' | ' || pg_temp.strt(12) || ' | ' || pg_temp.foot(12)$q$),
  'role_personas:true:1:true:-:- | automatic:pending:-:-:0:-: | 1,1,1,1,3',
  'Role 12 was started by the sweep and its start is pending');

-- ---------------------------------------------------------------------------
-- A Member starts a Role
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0)$q$, $q$select pg_temp.sett(1)$q$, $q$select pg_temp.strt(1)$q$, $q$select pg_temp.foot(1)$q$]),
  'started:1:false:true | role_personas:true:1:true:-:- | member:pending:-:00000000-0000-4000-8000-000003700011:0:-: | 1,1,1,1,3',
  'a Role with no settings is started by a Member: same writes, a member start with its requester');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0)$q$], $q$select
    a.actor_kind::text || ':' || coalesce(a.member_id::text, '-') || ':' || (a.request_id = '00000000-0000-4000-8000-000003700901')::text
    from app.audit_events as a where a.action = 'autonomous_sourcing.started' and a.after_json ->> 'roleId' = '00000000-0000-4000-8000-000003700100'$q$),
  'started:1:false:true | member:00000000-0000-4000-8000-000003700011:true', 'the audit row is the Member''s with the idempotency key as request');
select is(pg_temp.scene_web(pg_catalog.format($q$update app.autonomous_sourcing_settings set pause_override_reason = 'queue_full',
      pause_override_cycle_number = 1 where role_id = %L$q$, pg_temp.tid(400)),
    array[$q$select pg_temp.mstart(4, 3)$q$, $q$select pg_temp.sett(4)$q$, $q$select pg_temp.foot(4)$q$]),
  'started:4:false:true | role_personas:true:4:true:-:- | 1,1,1,1,3',
  'a switched-off role_personas Role is switched on, its override is cleared and its lock moves by one');
select is(pg_temp.scene_web(pg_catalog.format($s$update app.autonomous_sourcing_settings set enabled = false where role_id = %L;
      update app.autonomous_sourcing_role_starts set created_at = created_at - interval '1 hour' where role_id = %L$s$,
      pg_temp.tid(1200), pg_temp.tid(1200)),
    array[$q$select pg_temp.mstart(12, 1)$q$, $q$select pg_temp.strt(12)$q$],
    $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_role_starts where role_id = '00000000-0000-4000-8000-000003701200' and status = 'cancelled' and end_reason = 'restarted')::text
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_role_starts where role_id = '00000000-0000-4000-8000-000003701200' and status = 'pending')::text
      || ':' || (select pg_catalog.count(*) from app.audit_events where action = 'autonomous_sourcing.start_settled' and after_json ->> 'roleId' = '00000000-0000-4000-8000-000003701200')::text$q$),
  'started:2:false:true | member:pending:-:00000000-0000-4000-8000-000003700011:0:-: | 1:1:1',
  'a new start cancels the Role''s pending start as restarted, leaving one pending start and one settled audit row');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(13, 1)$q$, $q$select pg_temp.mstart(12, 0)$q$]),
  'unchanged:1:false:false | unchanged:1:false:false', 'a Role already switched on is unchanged, whatever lock version is sent');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0, 5)$q$, $q$select pg_temp.mstart(1, 0, 5)$q$, $q$select pg_temp.foot(1)$q$]),
  'started:1:false:true | replayed:1:true:true | 1,1,1,1,3', 'a repeat of a finished request is replayed with its start and writes nothing');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0, 5)$q$, $q$select pg_temp.mstart(1, 7, 5)$q$]),
  'started:1:false:true | idempotency_conflict:1:false:false', 'the same key with another lock version is an idempotency conflict');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 5)$q$, $q$select pg_temp.mstart(4, 0)$q$, $q$select pg_temp.foot(1)$q$]),
  'state_conflict:0:false:false | state_conflict:3:false:false | 0,0,0,0,0', 'a stale lock version is a state conflict and writes nothing');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(3, 1)$q$, $q$select pg_temp.mstart(14, 1)$q$]),
  'not_role_personas:1:false:false | not_role_personas:1:false:false',
  'a per_company Role, on or off, is not started: it moves to role_personas first');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0, 1, '00000000-0000-4000-8000-000000370777')$q$]),
  'actor_forbidden:-:false:false', 'an actor pair that is not an active Member is forbidden');
select is(pg_temp.scene_web('', array[
    $q$select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', null, 0, pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', pg_temp.tid(100), -1, pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', pg_temp.tid(100), 0, null, pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', pg_temp.tid(100), 0, pg_temp.rk(1), null) as door$q$]),
  'invalid_request | invalid_request | invalid_request | invalid_request', 'a null Role, key or correlation id and a negative lock version are invalid');
select is(pg_temp.scene_web('', array[
    $q$select door.outcome from private.start_autonomous_sourcing_role_personas(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', '00000000-0000-4000-8000-000003709999', 0, pg_temp.rk(1), pg_temp.corr()) as door$q$]),
  'role_not_found', 'an unknown Role is not found');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(5, 0)$q$, $q$select pg_temp.foot(5)$q$]), 'role_inactive:0:false:false | 0,0,0,0,0',
  'a draft Role is refused and nothing is written');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(11, 0)$q$, $q$select pg_temp.foot(11)$q$]), 'role_inactive:0:false:false | 0,0,0,0,0',
  'an archived Role is refused and nothing is written');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(6, 0)$q$, $q$select pg_temp.foot(6)$q$]),
  'role_brain_not_approved:0:false:false | 0,0,0,0,0', 'an unapproved Role Brain is refused and nothing is written');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(7, 0)$q$, $q$select pg_temp.foot(7)$q$]),
  'seniority_band_missing:0:false:false | 0,0,0,0,0', 'a missing band is refused and nothing is written');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(9, 0)$q$, $q$select pg_temp.foot(9)$q$]),
  'company_brain_missing:0:false:false | 0,0,0,0,0', 'a missing Company Brain is refused and nothing is written');
select is(pg_temp.scene_web('select pg_temp.spend(1)', array[$q$select pg_temp.mstart(1, 0)$q$, $q$select pg_temp.foot(1)$q$]),
  'monthly_cap_reached:0:false:false | 0,0,0,0,0', 'a reached cap is refused and nothing is written');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(8, 0)$q$, $q$select pg_temp.mstart(2, 0)$q$]),
  'started:1:false:true | started:1:false:true',
  'a Member can start a Role with no client stage or one created before the go-live date, as the Beta switch can');
select is(pg_temp.scene_web('select pg_temp.no_go_live()', array[$q$select pg_temp.mstart(2, 0)$q$]), 'started:1:false:true',
  'and with no go-live date at all');
select is(pg_temp.scene('', array[$q$select pg_temp.mstart(1, 0)$q$]), ' | raised 42501', 'the worker cannot start a Role for a Member');
select is(pg_temp.scene_web('', array[$q$select pg_temp.mstart(1, 0)$q$, $q$select pg_temp.mstart(4, 3, 2)$q$, $q$select pg_temp.foot(4)$q$]),
  'started:1:false:true | started:4:false:true | 1,1,1,1,3',
  'two Roles started in one scene each write their own rows');

-- The committed start of Role 13.
select is(pg_temp.q($q$select pg_temp.sett(13) || ' | ' || pg_temp.strt(13)$q$),
  'role_personas:true:1:true:-:- | member:pending:-:00000000-0000-4000-8000-000003700011:0:-:',
  'Role 13 was started by a Member and its start is pending');

-- ---------------------------------------------------------------------------
-- The starts whose build has ended
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null, array[$q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]),
  '0', 'a start whose build is still active is not listed');
select is(pg_temp.scene('select pg_temp.end_build(12)', array[
    $q$select pg_catalog.string_agg(listed.role_id::text || ':' || listed.start_kind, ',') from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]),
  pg_temp.tid(1200)::text || ':automatic', 'a start whose build completed is listed with its Role and kind');
select is(pg_temp.scene('select pg_temp.end_build(13, ''failed'')', array[
    $q$select pg_catalog.string_agg(listed.role_id::text || ':' || listed.start_kind, ',') from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]),
  pg_temp.tid(1300)::text || ':member', 'and so is one whose build failed');
select is(pg_temp.scene(pg_catalog.format($s$select pg_temp.end_build(12); select pg_temp.end_build(13);
    update app.autonomous_sourcing_role_starts set created_at = pg_catalog.now() - interval '1 day' where role_id = %L$s$, pg_temp.tid(1300)),
    array[$q$select pg_catalog.string_agg(listed.role_id::text, ',') from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]),
  pg_temp.tid(1300)::text || ',' || pg_temp.tid(1200)::text, 'the oldest start comes first');
select is(pg_temp.scene(pg_catalog.format($s$select pg_temp.end_build(12); select pg_temp.end_build(13);
    update app.autonomous_sourcing_role_starts set created_at = pg_catalog.now() - interval '1 day' where role_id = %L;
    update app.autonomous_sourcing_role_starts set last_attempted_at = pg_catalog.now() where role_id = %L$s$, pg_temp.tid(1300), pg_temp.tid(1300)),
    array[$q$select pg_catalog.string_agg(listed.role_id::text, ',') from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]),
  pg_temp.tid(1200)::text || ',' || pg_temp.tid(1300)::text, 'a start never attempted comes before one attempted');
select is(pg_temp.scene('select pg_temp.end_build(12); select pg_temp.end_build(13)', array[
    $q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(1) as listed$q$]), '1', 'the limit applies');
select is(pg_temp.scene(pg_catalog.format($s$select pg_temp.end_build(12);
    select pg_temp.rec(%L, 'cycle_active')$s$, pg_temp.sid(12)),
    array[$q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(10) as listed$q$]), '0',
  'a start that is no longer pending is not listed');
select is(pg_temp.scene(null, array[$q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(0)$q$]),
  ' | raised 22023', 'a limit of 0 raises');
select is(pg_temp.scene(null, array[$q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(101)$q$]),
  ' | raised 22023', 'a limit past 100 raises');
select is(pg_temp.scene_web(null, array[$q$select pg_catalog.count(*)::text from private.list_autonomous_sourcing_role_starts_to_open(10)$q$]),
  ' | raised 42501', 'the web cannot list the starts');

-- ---------------------------------------------------------------------------
-- The record of an attempt
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.open_for(12, pg_temp.rk(50))', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'opened', pg_temp.cy(12))$q$],
    $q$select pg_temp.strt(12) || ' | ' || (select s.first_cycle_id = c.id and s.opened_at is not null and s.ended_at is null
      from app.autonomous_sourcing_role_starts as s join app.autonomous_sourcing_cycles as c on c.role_id = s.role_id
      where s.role_id = '00000000-0000-4000-8000-000003701200')::text$q$),
  'recorded:opened | automatic:opened:-:-:1:opened: | true', 'an opened round settles the start opened with the round');
select is(pg_temp.scene('select pg_temp.open_for(12, pg_temp.rk(50))', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'replayed', pg_temp.cy(12))$q$],
    $q$select pg_temp.strt(12)$q$), 'recorded:opened | automatic:opened:-:-:1:opened:', 'a replayed open settles the start opened too');
select is(pg_temp.scene('select pg_temp.open_for(12, pg_temp.sid(12))', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'brief_stale')$q$],
    $q$select pg_temp.strt(12) || ' | ' || pg_temp.aud(12, 'autonomous_sourcing.start_settled')$q$),
  'recorded:opened | automatic:opened:-:-:1:opened: | 1',
  'a round opened under the start''s own key settles the start opened whatever the attempt answered');
select is(pg_temp.scene('select pg_temp.open_for(13, pg_temp.rk(50))', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'opened', pg_temp.cy(13))$q$]),
  'invalid_request:-', 'a round of another Role is refused');
select is(pg_temp.scene('', array[$q$select pg_temp.rec(pg_temp.sid(12), 'cycle_active')$q$],
    $q$select pg_temp.strt(12)$q$), 'recorded:superseded | automatic:superseded:cycle_active:-:1:cycle_active:',
  'a round already open settles the start superseded');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_enabled')$q$], $q$select pg_temp.strt(12)$q$),
  'recorded:cancelled | automatic:cancelled:not_enabled:-:1:not_enabled:', 'sourcing switched off cancels the start');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_role_personas')$q$], $q$select pg_temp.strt(12)$q$),
  'recorded:cancelled | automatic:cancelled:not_role_personas:-:1:not_role_personas:', 'a mode that is not role_personas cancels the start');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'role_not_found')$q$], $q$select pg_temp.strt(12)$q$),
  'recorded:cancelled | automatic:cancelled:role_not_found:-:1:role_not_found:', 'a Role that is gone cancels the start');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'cycle_active')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'no_target_companies')$q$]),
  'recorded:superseded | already_settled:superseded', 'a start that is settled answers already_settled');
select is(pg_temp.scene('', array(select pg_catalog.format($q$select pg_temp.rec(%L, %L)$q$, pg_temp.sid(12), waiting.outcome)
      from (values ('no_target_companies'), ('monthly_cap_reached'), ('sourcing_search_active'), ('paused'),
        ('brief_stale'), ('role_inactive'), ('role_brain_not_approved'), ('company_brain_missing'),
        ('client_stage_unknown'), ('seniority_band_missing'), ('idempotency_conflict'), ('invalid_request')) as waiting(outcome))),
  'recorded:pending | recorded:pending | recorded:pending | recorded:pending | recorded:pending | recorded:pending'
  || ' | recorded:pending | recorded:pending | recorded:pending | recorded:pending | recorded:pending | recorded:pending',
  'every answer that can pass keeps the start pending');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'monthly_cap_reached')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'paused')$q$],
    $q$select pg_temp.strt(12) || ' | ' || pg_temp.aud(12, 'autonomous_sourcing.start_settled')$q$),
  'recorded:pending | recorded:pending | automatic:pending:-:-:2:paused: | 0',
  'a waiting attempt counts, keeps the last answer and writes no audit row');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_ready', null, array['client_stage_unknown', 'role_title_screened'])$q$],
    $q$select pg_temp.strt(12) || ' | ' || (select s.last_attempted_at is not null from app.autonomous_sourcing_role_starts as s
      where s.role_id = '00000000-0000-4000-8000-000003701200')::text$q$),
  'recorded:pending | automatic:pending:-:-:1:not_ready:client_stage_unknown,role_title_screened | true',
  'not_ready keeps the start pending with the parts the brief lacks');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_ready', null, array['client_stage_unknown'])$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'no_target_companies')$q$],
    $q$select pg_temp.strt(12)$q$), 'recorded:pending | recorded:pending | automatic:pending:-:-:2:no_target_companies:',
  'the parts of an earlier attempt are cleared by a later answer');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(null, 'paused')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), null)$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'bogus')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'opened')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'paused', pg_temp.tid(1))$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_ready')$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_ready', null, array[]::text[])$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'paused', null, array['client_stage_unknown'])$q$,
    $q$select pg_temp.rec(pg_temp.sid(12), 'not_ready', null, array['seniority'])$q$],
    $q$select pg_temp.strt(12)$q$),
  'invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | automatic:pending:-:-:0:-:',
  'a null argument, an unknown answer, a round without opened or replayed, a round with another answer, not_ready without parts, parts with another answer or an unknown part are invalid and write nothing');
select is(pg_temp.scene('', array[$q$select pg_temp.rec('00000000-0000-4000-8000-000003709999', 'paused')$q$]),
  'not_found:-', 'an unknown start is not found');
select is(pg_temp.scene_web('', array[$q$select pg_temp.rec(pg_temp.sid(12), 'paused')$q$]),
  ' | raised 42501', 'the web cannot record an attempt');
select is(pg_temp.scene('', array[
    $q$select pg_temp.rec(pg_temp.sid(12), 'cycle_active')$q$],
    $q$select (a.after_json ->> 'status') || ':' || (a.after_json ->> 'endReason') || ':' || a.actor_kind::text || ':' || coalesce(a.member_id::text, '-')
      from app.audit_events as a where a.action = 'autonomous_sourcing.start_settled' and a.after_json ->> 'roleId' = '00000000-0000-4000-8000-000003701200'$q$),
  'recorded:superseded | superseded:cycle_active:system:-', 'a settlement writes one system audit row with ids and codes');

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web('', array[
    pg_catalog.format($q$select door.outcome from private.load_autonomous_sourcing_start_state(%L, %L, array[%L]::uuid[]) as door$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037777'::uuid, pg_temp.tid(100))]),
  'actor_forbidden', 'an actor pair that is not an active Member is forbidden');
select is(pg_temp.scene_web('', array[
    $q$select door.outcome from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', null) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[null]::uuid[]) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001',
      array(select pg_catalog.gen_random_uuid() from pg_catalog.generate_series(1, 501))) as door$q$,
    $q$select door.outcome from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001',
      array(select pg_catalog.gen_random_uuid() from pg_catalog.generate_series(1, 500))) as door$q$]),
  'invalid_request | invalid_request | invalid_request | loaded', 'a null list, a null id or more than 500 ids are invalid; 500 are read');
select is(pg_temp.scene_web('', array[$q$select pg_temp.state(array[]::integer[])$q$]), 'loaded:[]', 'an empty list reads nothing');
select is(pg_temp.scene_web('', array[
    pg_catalog.format($q$select pg_catalog.jsonb_array_length(door.states_json)::text from private.load_autonomous_sourcing_start_state(%L, %L,
      array[%L, %L, %L, %L]::uuid[]) as door$q$, pg_temp.tid(11), '00000000-0000-4000-8000-000000037001'::uuid,
      pg_temp.tid(200), '00000000-0000-4000-8000-000003709999'::uuid, pg_temp.tid(100), pg_temp.tid(200))]),
  '2', 'an unknown Role is omitted and a repeated Role is listed once');
select is(pg_temp.scene_web('', array[
    pg_catalog.format($q$select pg_catalog.string_agg(entry ->> 'roleId', ',') from private.load_autonomous_sourcing_start_state(%L, %L,
      array[%L, %L, %L]::uuid[]) as door, pg_catalog.jsonb_array_elements(door.states_json) as entry$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037001'::uuid, pg_temp.tid(1600), pg_temp.tid(100), pg_temp.tid(200))]),
  pg_temp.tid(1600)::text || ',' || pg_temp.tid(100)::text || ',' || pg_temp.tid(200)::text, 'the Roles come back in the order they were listed');
select is((select (pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0) - 'roleTitle' ||  pg_catalog.jsonb_build_object('roleTitle', door.states_json -> 0 ->> 'roleTitle')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(200)]) as door$q$]))::jsonb),
  pg_catalog.jsonb_build_object('roleId', pg_temp.tid(200), 'roleTitle', 'Start Role 2', 'personaMode', null, 'enabled', false,
    'pauseReason', null, 'openCycleId', null, 'running', false, 'waits', pg_catalog.jsonb_build_array('before_go_live'), 'start', null),
  'a Role that was never started: no mode, switched off, not running, waiting for the go-live date, no start');
select is((select (pg_temp.scene_web('', array[
    $q$select door.states_json -> 0 from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(100)]) as door$q$]))::jsonb ->> 'running'),
  'false', 'a ready Role that has not been started is not running');
select is((select (pg_temp.scene_web('', array[
    $q$select door.states_json -> 0 from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]))::jsonb
    - 'start' - 'roleTitle'),
  pg_catalog.jsonb_build_object('roleId', pg_temp.tid(1200), 'personaMode', 'role_personas', 'enabled', true,
    'pauseReason', null, 'openCycleId', null, 'running', true, 'waits', '[]'::jsonb),
  'a started Role is switched on and running while its first build works');
select is(pg_temp.scene_web('', array[
    $q$select (select pg_catalog.string_agg(key, ',' order by key collate pg_catalog."C") from pg_catalog.jsonb_object_keys(door.states_json -> 0 -> 'start') as key)
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'attemptCount,buildId,buildStatus,createdAt,endReason,firstCycleId,kind,lastAttemptedAt,lastMissingParts,lastOutcome,openedAt,startId,status',
  'the start object has these keys');
select is(pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0 -> 'start' ->> 'kind') || ':' || (door.states_json -> 0 -> 'start' ->> 'status') || ':' || (door.states_json -> 0 -> 'start' ->> 'buildStatus')
      || ':' || (door.states_json -> 0 -> 'start' ->> 'attemptCount') || ':' || (door.states_json -> 0 -> 'start' -> 'lastMissingParts')::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'automatic:pending:queued:0:[]', 'a pending start shows its kind, its build and no attempt');
select is(pg_temp.scene_web('select pg_temp.end_build(13); select pg_temp.rec(pg_temp.sid(13), ''not_ready'', null, array[''client_stage_unknown'', ''role_title_screened''])', array[
    $q$select (door.states_json -> 0 -> 'start' ->> 'buildStatus') || ':' || (door.states_json -> 0 -> 'start' ->> 'lastOutcome')
      || ':' || (door.states_json -> 0 -> 'start' -> 'lastMissingParts')::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1300)]) as door$q$]),
  'completed:not_ready:["client_stage_unknown", "role_title_screened"]', 'a start that waits shows its last answer and the parts that are missing');
select is(pg_temp.scene_web('select pg_temp.open_for(12, pg_temp.sid(12)); select pg_temp.rec(pg_temp.sid(12), ''opened'', pg_temp.cy(12))', array[
    $q$select (door.states_json -> 0 ->> 'running') || ':' || (door.states_json -> 0 ->> 'openCycleId' = pg_temp.cy(12)::text)::text
      || ':' || (door.states_json -> 0 -> 'start' ->> 'status') || ':' || (door.states_json -> 0 -> 'start' ->> 'firstCycleId' = pg_temp.cy(12)::text)::text
      || ':' || (door.states_json -> 0 -> 'start' ->> 'openedAt' is not null)::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'true:true:opened:true:true', 'an opened start shows its round and the Role is running');
select is(pg_temp.scene_web('select pg_temp.open_for(12, pg_temp.sid(12)); select pg_temp.rec(pg_temp.sid(12), ''opened'', pg_temp.cy(12)); select pg_temp.x(pg_catalog.format($s$update app.autonomous_sourcing_cycles set status = ''completed'', completed_at = pg_catalog.now() where role_id = %L$s$, pg_temp.tid(1200)))', array[
    $q$select (door.states_json -> 0 ->> 'running') || ':' || coalesce(door.states_json -> 0 ->> 'openCycleId', '-')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'true:-', 'with its round done a switched-on Role with no wait is still running, between rounds');
select is(pg_temp.scene_web(pg_catalog.format($s$update app.autonomous_sourcing_settings set pause_reason = 'queue_full', paused_at = pg_catalog.now() where role_id = %L$s$, pg_temp.tid(1200)), array[
    $q$select (door.states_json -> 0 ->> 'running') || ':' || (door.states_json -> 0 ->> 'pauseReason')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'false:queue_full', 'a paused Role is not running and says why');
select is(pg_temp.scene_web('select pg_temp.search(12)', array[
    $q$select (door.states_json -> 0 ->> 'running') || ':' || (door.states_json -> 0 -> 'waits')::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'false:["sourcing_search_active"]', 'a Role with a wait is not running and names it');
select is(pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0 ->> 'personaMode') || ':' || (door.states_json -> 0 ->> 'enabled') || ':' || (door.states_json -> 0 ->> 'running')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(300)]) as door$q$]),
  'per_company:false:false', 'a switched-off per_company Role is shown in its own mode and not running');
select is(pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0 ->> 'personaMode') || ':' || (door.states_json -> 0 ->> 'enabled') || ':' || (door.states_json -> 0 ->> 'running')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1400)]) as door$q$]),
  'per_company:true:true', 'a switched-on per_company Role with nothing in the way is running');
select is(pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0 ->> 'personaMode') || ':' || (door.states_json -> 0 ->> 'enabled') || ':' || (door.states_json -> 0 ->> 'running')
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(400)]) as door$q$]),
  'role_personas:false:false', 'a switched-off role_personas Role is not running');
select is(pg_temp.scene_web('', array[
    $q$select (door.states_json -> 0 -> 'waits')::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1500)]) as door$q$]),
  '["role_inactive", "role_brain_not_approved", "client_stage_unknown", "before_go_live"]',
  'every wait comes back in the application''s order');
select is(pg_temp.scene_web('select pg_temp.open_for(12, pg_temp.sid(12))', array[
    $q$select (door.states_json -> 0 ->> 'openCycleId' = pg_temp.cy(12)::text)::text
      from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[pg_temp.tid(1200)]) as door$q$]),
  'true', 'an open round is the Role''s open cycle even before the start records it');
select is(pg_temp.scene('', array[$q$select door.outcome from private.load_autonomous_sourcing_start_state(pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', array[]::uuid[]) as door$q$]),
  ' | raised 42501', 'the worker cannot read the start state');

-- The Member start by the same core as the sweep: the core's own refusals and invariants.
select is(pg_temp.trap(pg_catalog.format($q$select * from private.start_autonomous_sourcing_role_personas_core(
    %L, %L, 'automatic', null, %L, null, %L)$q$, pg_temp.tid(1200), pg_temp.tid(21), pg_temp.tid(11), pg_temp.corr())),
  '55000', 'the core refuses a Role that is already switched on');
select is(pg_temp.trap(pg_catalog.format($q$select * from private.start_autonomous_sourcing_role_personas_core(
    %L, %L, 'automatic', null, %L, null, %L)$q$, pg_temp.tid(300), pg_temp.tid(21), pg_temp.tid(11), pg_temp.corr())),
  '55000', 'the core refuses a per_company Role');
select is(pg_temp.trap(pg_catalog.format($q$select * from private.start_autonomous_sourcing_role_personas_core(
    %L, %L, 'member', null, %L, null, %L)$q$, pg_temp.tid(100), pg_temp.tid(21), pg_temp.tid(11), pg_temp.corr())),
  '55000', 'the core refuses a member start with no Member');

-- The table's checks.
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_starts (role_id, start_kind, build_id, correlation_id)
    select role_id, 'other', build_id, correlation_id from app.autonomous_sourcing_role_starts where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_kind_check', 'a start kind is automatic or member');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_starts (role_id, start_kind, build_id, correlation_id)
    select role_id, 'member', build_id, correlation_id from app.autonomous_sourcing_role_starts where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_requester_check', 'a member start names its Member and an automatic one does not');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_role_starts (role_id, start_kind, build_id, correlation_id)
    select role_id, 'automatic', build_id, correlation_id from app.autonomous_sourcing_role_starts where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_one_pending_key', 'a Role has at most one pending start');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set status = 'closed' where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_status_check', 'a status is one of four');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set end_reason = 'cycle_active' where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_end_reason_check', 'a pending start has no end reason');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set status = 'cancelled', end_reason = 'gone', ended_at = pg_catalog.now()
    where role_id = %L$q$, pg_temp.tid(1200))), 'autonomous_sourcing_role_starts_end_reason_check', 'an end reason is one of five');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set status = 'cancelled', end_reason = 'restarted'
    where role_id = %L$q$, pg_temp.tid(1200))), 'autonomous_sourcing_role_starts_ended_check', 'a settled start has its end time');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set status = 'opened', opened_at = pg_catalog.now()
    where role_id = %L$q$, pg_temp.tid(1200))), 'autonomous_sourcing_role_starts_opened_check', 'an opened start names its round');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set last_outcome = 'bogus' where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_last_outcome_check', 'the last answer is one of the door''s');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set last_missing_parts = array['seniority']
    where role_id = %L$q$, pg_temp.tid(1200))), 'autonomous_sourcing_role_starts_missing_check', 'a missing part is one of the brief''s');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set attempt_count = -1 where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_attempt_check', 'attempts are not negative');
select is(pg_temp.trap(pg_catalog.format($q$update app.autonomous_sourcing_role_starts set lock_version = -1 where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_lock_check', 'the lock version is not negative');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.autonomous_sourcing_target_list_builds where role_id = %L$q$, pg_temp.tid(1200))),
  'autonomous_sourcing_role_starts_build_fkey', 'a build a start names cannot be deleted');

select * from finish();
rollback;
