-- PRO-751. The talent role brief: a worker door and a web door that read a Role's brief inputs from the
-- approved Role Brain, the Role, its Company and the client's stage, and a web door through which a
-- Member corrects or clears a Role's function. Every story the database can see is below. The reads
-- write nothing, never return a Member id, and answer from the approved version only.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time and is
-- undone with it.
begin;
select plan(126);

create temporary table rb_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into rb_objects (signature, runtime_role, volatility) values
  ('private.talent_role_function_is_known(text)', null, 'i'),
  ('private.talent_role_brief_inputs(uuid)', null, 's'),
  ('private.load_talent_role_brief_inputs(uuid)', 'provena_worker', 's'),
  ('private.load_talent_role_brief_inputs_for_member(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.set_talent_role_function(uuid, uuid, uuid, text, bigint, uuid)', 'provena_web', 'v');
grant select on rb_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129055939'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from rb_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  5, 'the two helpers and the three doors exist');
select has_function('private', 'talent_role_function_is_known', array['text'],
  'the function list helper exists');
select has_function('private', 'talent_role_brief_inputs', array['uuid'],
  'the brief inputs helper exists');
select has_function('private', 'load_talent_role_brief_inputs', array['uuid'],
  'the worker read door exists');
select has_function('private', 'load_talent_role_brief_inputs_for_member',
  array['uuid', 'uuid', 'uuid'], 'the web read door exists');
select has_function('private', 'set_talent_role_function',
  array['uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid'], 'the function correction door exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join rb_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'load_talent_role_brief_inputs:s:true:true,load_talent_role_brief_inputs_for_member:s:true:true,'
  || 'set_talent_role_function:v:true:true,talent_role_brief_inputs:s:true:true,'
  || 'talent_role_function_is_known:i:true:true',
  'the list is immutable, the reads stable and the command volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from rb_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the named runtime runs each door, and no role runs a helper');
select function_privs_are('private', 'load_talent_role_brief_inputs',
  array['uuid'], 'provena_worker', array['EXECUTE'], 'the worker runtime can read the brief inputs');
select function_privs_are('private', 'load_talent_role_brief_inputs',
  array['uuid'], 'provena_web', array[]::text[], 'the web runtime cannot call the worker door');
select function_privs_are('private', 'load_talent_role_brief_inputs_for_member',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read the brief inputs as a Member');
select function_privs_are('private', 'load_talent_role_brief_inputs_for_member',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot call the Member read door');
select function_privs_are('private', 'set_talent_role_function',
  array['uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can correct a function');
select function_privs_are('private', 'set_talent_role_function',
  array['uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot correct a function');
select function_privs_are('private', 'set_talent_role_function',
  array['uuid', 'uuid', 'uuid', 'text', 'bigint', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot correct a function');
select function_privs_are('private', 'load_talent_role_brief_inputs',
  array['uuid'], 'anon', array[]::text[], 'the anonymous role cannot read the brief inputs');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-751.%'),
  5, 'five functions carry a comment of this ticket');

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

select is((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.talent_role_function_assignments'::pg_catalog.regclass), true,
  'row level security is on');
select is((select pg_catalog.string_agg(policy_row.polname || ':' || policy_row.polcmd::text
    || ':' || policy_row.polroles::regrole[]::text, ',' order by policy_row.polname)
  from pg_catalog.pg_policy as policy_row
  where policy_row.polrelid = 'app.talent_role_function_assignments'::pg_catalog.regclass),
  'backup_select:r:{provena_backup}', 'the one policy lets the backup role read');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
    ('TRIGGER')) as privilege_name(privilege)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.talent_role_function_assignments', privilege_name.privilege)),
  0, 'the runtime roles hold no privilege on the table');
select is((select pg_catalog.string_agg(role_name || ':' || privilege, ',' order by role_name, privilege)
  from (values ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public'), ('provena_backup')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
      ('TRIGGER')) as privilege_name(privilege)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
      'app.talent_role_function_assignments', privilege_name.privilege)),
  'provena_backup:SELECT', 'only the backup role has a table privilege, and only to read');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.talent_role_function_assignments'::pg_catalog.regclass
    and pg_catalog.obj_description(class_row.oid, 'pg_class') like 'PRO-751.%'), 1,
  'the table carries a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.talent_role_function_assignments'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 2,
  'both foreign keys restrict a delete');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer from (
    select conname::text as name from pg_catalog.pg_constraint
      where conrelid = 'app.talent_role_function_assignments'::pg_catalog.regclass
    union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      join rb_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select 'talent_role_function_assignments') as named) < 63, true,
  'every identifier this change adds is under the 63 character cut');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036201'),
  ('00000000-0000-4000-8000-000000036202'),
  ('00000000-0000-4000-8000-000000036203');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000362' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000362' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.rid(integer) to public;

-- Read and write as the table owner role and hand the caller's role back.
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
-- Runs a statement as a runtime role and returns its first value as text.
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

-- The worker door's outcome and document for Role n, and the Member door's, as one line or one
-- document.
create function pg_temp.wo(p_role uuid) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.inputs_json::text, '-')
      from private.load_talent_role_brief_inputs(%L) as door$q$, p_role))
$function$;
create function pg_temp.wj(p_role uuid) returns jsonb language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.inputs_json::text from private.load_talent_role_brief_inputs(%L) as door$q$,
    p_role))::jsonb
$function$;
create function pg_temp.wout(p_role uuid) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome from private.load_talent_role_brief_inputs(%L) as door$q$, p_role))
$function$;
create function pg_temp.mout(p_role uuid, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000036201') returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.inputs_json::text, '-')
      from private.load_talent_role_brief_inputs_for_member(%L, %L, %L) as door$q$,
    p_actor, p_auth, p_role))
$function$;
create function pg_temp.mj(p_role uuid) returns jsonb language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.inputs_json::text
      from private.load_talent_role_brief_inputs_for_member(%L, %L, %L) as door$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000036201', p_role))::jsonb
$function$;
-- The correction door as the web runtime: outcome, function and version, as one line.
create function pg_temp.setf(p_key text, p_expected bigint, p_role uuid default pg_temp.rid(108),
  p_actor uuid default pg_temp.tid(11), p_auth uuid default '00000000-0000-4000-8000-000000036201',
  p_correlation uuid default pg_temp.tid(91)) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.function_key, '-')
      || '|' || coalesce(door.lock_version::text, '-')
    from private.set_talent_role_function(%L, %L, %L, %L, %L, %L) as door$q$,
    p_actor, p_auth, p_role, p_key, p_expected, p_correlation))
$function$;
grant execute on function pg_temp.wo(uuid), pg_temp.wj(uuid), pg_temp.wout(uuid),
  pg_temp.mout(uuid, uuid, uuid), pg_temp.mj(uuid),
  pg_temp.setf(text, bigint, uuid, uuid, uuid, uuid) to public;

select is(pg_temp.q($q$select pg_catalog.string_agg(key_row.function_key || ':'
    || private.talent_role_function_is_known(key_row.function_key)::text, ','
    order by key_row.function_key collate "C")
  from (values ('sales'), ('engineering'), ('product'), ('marketing'), ('customer_success'),
    ('operations'), ('finance'), ('people'), ('design'), ('legal'), ('research'), ('consulting'),
    ('other'), ('data'), ('Sales'), ('')) as key_row(function_key)$q$),
  ':false,Sales:false,consulting:true,customer_success:true,data:false,design:true,engineering:true,'
  || 'finance:true,legal:true,marketing:true,operations:true,other:true,people:true,product:true,'
  || 'research:true,sales:true',
  'the function list is closed and case sensitive');
select is(pg_temp.q($q$select private.talent_role_function_is_known(null)::text$q$), 'false',
  'and refuses a null');

-- ---------------------------------------------------------------------------
-- Fixtures: three Members, three Companies and eight Roles
-- ---------------------------------------------------------------------------

-- Roles: 101 ready (approved version with every section, a later draft, a stage), 102 no Role Brain,
-- 103 a draft only (the approved pointer is null), 104 an approved version without a band at a
-- Company with no stage, 105 archived, 106 at an archived Company, 107 with a Member's correction,
-- 108 the Role the correction door works on.
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036201',
   'rb-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036202',
   'rb-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000036203',
   'rb-second@example.test', 'Second Member', 'active', null);
insert into app.companies (id, name, slug, primary_domain, status, archived_at,
  created_by_member_id) values
  (pg_temp.rid(900), 'Brief Co', 'rb-brief-co', 'brief.example.test', 'active', null, pg_temp.tid(11)),
  (pg_temp.rid(901), 'Archived Co', 'rb-archived-co', null, 'archived', pg_catalog.now(),
   pg_temp.tid(11)),
  (pg_temp.rid(902), 'Unstaged Co', 'rb-unstaged-co', null, 'active', null, pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, growth_basis_points, latest_round,
  latest_round_on, funding_total_usd, source)
values (pg_temp.rid(900), 120, 18000, 'series_b', '2026-03-01', 40000000, 'provider');

create function pg_temp.mk_role(p_n integer, p_company integer, p_title text, p_status text)
returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
    created_by_member_id)
  values (pg_temp.rid(p_n), pg_temp.rid(p_company), p_title, p_status::app.role_status,
    'America/Toronto', pg_catalog.now(),
    case when p_status = 'archived' then pg_catalog.now() end, pg_temp.tid(11));
end
$function$;
-- A Role Brain version n of Role r, with an optional band, a one-line approval when asked.
create function pg_temp.mk_version(p_r integer, p_version integer, p_band jsonb, p_approved boolean)
returns void language plpgsql as $function$
begin
  insert into app.role_brains (id, role_id)
  select pg_temp.rid(p_r + 1000), pg_temp.rid(p_r)
  where not exists (select 1 from app.role_brains as brain_row where brain_row.role_id = pg_temp.rid(p_r));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (pg_temp.rid(p_r * 10 + p_version), pg_temp.rid(p_r + 1000), p_version, 'human_edit', 1,
    'rb-fixture-' || p_r::text || '-' || p_version::text, '{}'::jsonb, pg_temp.tid(11), p_band);
  if p_approved then
    insert into app.role_brain_approvals (role_brain_version_id, approved_by_member_id, approved_at)
    values (pg_temp.rid(p_r * 10 + p_version), pg_temp.tid(11), '2026-11-01 10:00:00+00');
    update app.role_brains set latest_approved_version_id = pg_temp.rid(p_r * 10 + p_version)
    where id = pg_temp.rid(p_r + 1000);
  end if;
  update app.role_brains set current_version_id = pg_temp.rid(p_r * 10 + p_version)
  where id = pg_temp.rid(p_r + 1000);
end
$function$;
create function pg_temp.mk_item(p_r integer, p_version integer, p_section text, p_ordinal integer,
  p_text text) returns void language plpgsql as $function$
begin
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id)
  values (pg_temp.rid(p_r * 10 + p_version), p_section || ':' || p_ordinal::text, p_section, p_text,
    p_ordinal, 'human_authored', pg_temp.tid(11));
end
$function$;

select pg_temp.mk_role(101, 900, 'Staff Engineer', 'active');
select pg_temp.mk_role(102, 900, 'Account Executive', 'active');
select pg_temp.mk_role(103, 900, 'Designer', 'draft');
select pg_temp.mk_role(104, 902, 'Head of Growth', 'paused');
select pg_temp.mk_role(105, 900, 'Archived Engineer', 'archived');
select pg_temp.mk_role(106, 901, 'Engineer At Archived Co', 'active');
select pg_temp.mk_role(107, 900, 'Manager', 'active');
select pg_temp.mk_role(108, 900, 'Founder', 'active');

-- Role 101: version 1 is approved with a band and every section, version 2 is a later draft.
select pg_temp.mk_version(101, 1,
  '{"levelMin": "senior", "levelMax": "lead", "yearsMin": 5, "yearsMax": 12}'::jsonb, true);
select pg_temp.mk_item(101, 1, 'must_have', 1, 'Has led a team');
select pg_temp.mk_item(101, 1, 'must_have', 0, 'Five years of Go');
select pg_temp.mk_item(101, 1, 'must_have', 2, '   ');
select pg_temp.mk_item(101, 1, 'target_company', 0, 'Acme Robotics');
select pg_temp.mk_item(101, 1, 'location_rule', 0, 'Remote in Europe');
select pg_temp.mk_item(101, 1, 'salary_band', 0, 'SALARY-MARKER');
select pg_temp.mk_item(101, 1, 'selling_point', 0, 'SELLING-MARKER');
select pg_temp.mk_item(101, 1, 'nice_to_have', 0, 'NICE-MARKER');
select pg_temp.mk_item(101, 1, 'anti_pattern', 0, 'ANTI-MARKER');
select pg_temp.mk_item(101, 1, 'target_background', 0, 'BACKGROUND-MARKER');
select pg_temp.mk_item(101, 1, 'seniority', 0, 'SENIORITY-MARKER');
select pg_temp.mk_version(101, 2,
  '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 3}'::jsonb, false);
select pg_temp.mk_item(101, 2, 'must_have', 0, 'DRAFT-MARKER');
-- Role 103: a draft only.
select pg_temp.mk_version(103, 1,
  '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 8}'::jsonb, false);
select pg_temp.mk_item(103, 1, 'must_have', 0, 'DRAFT-ONLY-MARKER');
-- Role 104: approved without a band.
select pg_temp.mk_version(104, 1, null, true);
select pg_temp.mk_item(104, 1, 'must_have', 0, 'Growth experience');
-- More than 50 items in a section, as a weekly diff can leave.
select pg_temp.mk_item(104, 1, 'must_have', item_number, 'Extra ' || item_number::text)
from generate_series(1, 69) as item_number;
-- Role 107: a Member's correction at version 3, set by the active Member.
insert into app.talent_role_function_assignments (role_id, function_key, assigned_by_member_id,
  lock_version) values (pg_temp.rid(107), 'product', pg_temp.tid(11), 3);
reset role;

create temporary table rb_before on commit drop as
select (select pg_catalog.count(*) from app.role_brains) as brains,
  (select pg_catalog.count(*) from app.role_brain_versions) as versions,
  (select pg_catalog.count(*) from app.role_brain_items) as items,
  (select pg_catalog.count(*) from app.role_brain_approvals) as approvals,
  (select pg_catalog.count(*) from app.audit_events) as audits,
  (select pg_catalog.count(*) from app.talent_role_function_assignments) as assignments;
grant select on rb_before to public;

-- ---------------------------------------------------------------------------
-- The table's own checks
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, 'sales', %L)$q$,
    pg_temp.rid(102), pg_temp.tid(11))), 'ok', 'a correction with a known function is accepted');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, null, %L)$q$,
    pg_temp.rid(102), pg_temp.tid(11))), 'ok', 'a cleared correction has no function');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, 'data', %L)$q$,
    pg_temp.rid(102), pg_temp.tid(11))), 'talent_role_function_assignments_function_check',
  'an unknown function is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, 'sales', %L)$q$,
    pg_temp.rid(102), '00000000-0000-4000-8000-000000036299')),
  'talent_role_function_assignments_member_fkey', 'a correction by an unknown Member is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, 'sales', %L)$q$,
    '00000000-0000-4000-8000-000000036298', pg_temp.tid(11))),
  'talent_role_function_assignments_role_fkey', 'a correction for an unknown Role is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id, lock_version) values (%L, 'sales', %L, 0)$q$,
    pg_temp.rid(102), pg_temp.tid(11))), 'talent_role_function_assignments_lock_version_check',
  'a version below 1 is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_role_function_assignments
    (role_id, function_key, assigned_by_member_id) values (%L, 'sales', %L)$q$,
    pg_temp.rid(107), pg_temp.tid(11))), 'talent_role_function_assignments_pkey',
  'a Role has one correction');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.roles where id = %L$q$,
    pg_temp.rid(107))), 'talent_role_function_assignments_role_fkey',
  'a Role with a correction cannot be deleted');

-- ---------------------------------------------------------------------------
-- The worker door: a ready Role
-- ---------------------------------------------------------------------------

select is(pg_temp.wout(pg_temp.rid(101)), 'loaded', 'a Role in scope is loaded');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.wj(pg_temp.rid(101))) as key_row(key)),
  'approved,clientStage,companyDomain,companyId,companyName,correctionLockVersion,functionCorrection,roleId,roleTitle',
  'the document has exactly these keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_object_keys(pg_temp.wj(pg_temp.rid(101)) -> 'approved') as key_row(key)),
  'approvedAt,locationRules,mustHaves,seniorityBand,targetCompanies,versionId,versionNumber',
  'the approved version has exactly these keys');
select is(pg_temp.wj(pg_temp.rid(101)) ->> 'roleTitle', 'Staff Engineer', 'the title is the Role''s');
select is(pg_temp.wj(pg_temp.rid(101)) ->> 'companyName', 'Brief Co', 'the Company is the Role''s');
select is(pg_temp.wj(pg_temp.rid(101)) ->> 'companyDomain', 'brief.example.test',
  'the domain is the Company''s');
select is(pg_temp.wj(pg_temp.rid(101)) #>> '{approved,versionId}', pg_temp.rid(1011)::text,
  'the version is the approved one, not the later draft');
select is(pg_temp.wj(pg_temp.rid(101)) #>> '{approved,versionNumber}', '1', 'and its number is 1');
select ok((pg_temp.wj(pg_temp.rid(101)) #>> '{approved,approvedAt}')::timestamptz
  = '2026-11-01 10:00:00+00'::timestamptz, 'with the time it was approved');
select is(pg_temp.wj(pg_temp.rid(101)) #> '{approved,seniorityBand}',
  '{"levelMin": "senior", "levelMax": "lead", "yearsMin": 5, "yearsMax": 12}'::jsonb,
  'the band is the approved version''s');
select is(pg_temp.wj(pg_temp.rid(101)) #> '{approved,mustHaves}',
  '[{"key": "must_have:0", "text": "Five years of Go"}, {"key": "must_have:1", "text": "Has led a team"}]'::jsonb,
  'the must-haves are in ordinal order with their keys, and a blank one is left out');
select is(pg_temp.wj(pg_temp.rid(101)) #> '{approved,targetCompanies}',
  '[{"key": "target_company:0", "text": "Acme Robotics"}]'::jsonb, 'the target companies are listed');
select is(pg_temp.wj(pg_temp.rid(101)) #> '{approved,locationRules}',
  '[{"key": "location_rule:0", "text": "Remote in Europe"}]'::jsonb, 'the location rules are listed');
select is(pg_temp.wj(pg_temp.rid(101)) -> 'clientStage',
  '{"source": "provider", "headcount": 120, "latestRound": "series_b", "latestRoundOn": "2026-03-01", "fundingTotalUsd": 40000000, "growthBasisPoints": 18000}'::jsonb,
  'the stage figures are the client Company''s');
select is(pg_temp.wj(pg_temp.rid(101)) -> 'functionCorrection', 'null'::jsonb,
  'there is no correction');
select is(pg_temp.wj(pg_temp.rid(101)) -> 'correctionLockVersion', '0'::jsonb,
  'and its version is 0');
select is((select pg_catalog.count(*)::integer
  from (values ('SALARY-MARKER'), ('SELLING-MARKER'), ('NICE-MARKER'), ('ANTI-MARKER'),
    ('BACKGROUND-MARKER'), ('SENIORITY-MARKER'), ('DRAFT-MARKER')) as marker(text)
  where pg_catalog.strpos(pg_temp.wj(pg_temp.rid(101))::text, marker.text) > 0), 0,
  'no salary, selling point, nice-to-have, anti-pattern, background, seniority or draft text is returned');
select is(pg_catalog.strpos(pg_temp.wj(pg_temp.rid(101))::text, pg_temp.tid(11)::text), 0,
  'no Member id is returned');

-- ---------------------------------------------------------------------------
-- The worker door: the other Roles
-- ---------------------------------------------------------------------------

select is(pg_temp.wout(pg_temp.rid(102)), 'loaded', 'a Role with no Role Brain is loaded');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(102)) -> 'approved'), 'null',
  'with no approved version');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(103)) -> 'approved'), 'null',
  'a Role whose Role Brain has only a draft has no approved version, and the draft is not read');
select is(pg_catalog.strpos(pg_temp.wj(pg_temp.rid(103))::text, 'DRAFT-ONLY-MARKER'), 0,
  'the draft''s text is not returned');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(104)) #> '{approved,seniorityBand}'), 'null',
  'an approved version with no band has a null band');
select is(pg_temp.wj(pg_temp.rid(104)) #>> '{approved,mustHaves,0,text}', 'Growth experience',
  'and still lists its items');
select is(pg_catalog.jsonb_array_length(pg_temp.wj(pg_temp.rid(104)) #> '{approved,mustHaves}'), 70,
  'in full, with no cap on how many a section holds');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(104)) -> 'clientStage'), 'null',
  'a Company with no stage has a null stage');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(102)) -> 'clientStage'), 'object',
  'while a Company with one has it');
select is(pg_temp.wj(pg_temp.rid(107)) -> 'functionCorrection', '"product"'::jsonb,
  'a Member''s correction is returned');
select is(pg_temp.wj(pg_temp.rid(107)) -> 'correctionLockVersion', '3'::jsonb,
  'with its version');
select is(pg_catalog.strpos(pg_temp.wj(pg_temp.rid(107))::text, pg_temp.tid(11)::text), 0,
  'and not the Member who made it');
select is(pg_temp.wo(pg_temp.rid(105)), 'role_not_found|-', 'an archived Role is not found');
select is(pg_temp.wo(pg_temp.rid(106)), 'role_not_found|-', 'a Role of an archived Company is not found');
select is(pg_temp.wo('00000000-0000-4000-8000-000000036297'), 'role_not_found|-',
  'an unknown Role is not found');
select is(pg_temp.r('provena_worker', $q$select door.outcome || '|' || coalesce(door.inputs_json::text, '-')
  from private.load_talent_role_brief_inputs(null) as door$q$), 'role_not_found|-',
  'and so is a null id');
select is(pg_temp.wout(pg_temp.rid(103)), 'loaded', 'a draft Role is in scope');
select is(pg_temp.wout(pg_temp.rid(104)), 'loaded', 'and so is a paused one');

-- ---------------------------------------------------------------------------
-- The Member read door
-- ---------------------------------------------------------------------------

select is(pg_temp.mout(pg_temp.rid(101), p_auth => '00000000-0000-4000-8000-000000036203'),
  'actor_forbidden|-', 'a wrong auth user is forbidden');
select is(pg_temp.mout(pg_temp.rid(101), pg_temp.tid(12), '00000000-0000-4000-8000-000000036202'),
  'actor_forbidden|-', 'a revoked Member is forbidden');
select is(pg_temp.mout(pg_temp.rid(101), pg_temp.tid(19), '00000000-0000-4000-8000-000000036201'),
  'actor_forbidden|-', 'an unknown Member is forbidden');
select is(pg_temp.mout('00000000-0000-4000-8000-000000036297', pg_temp.tid(12),
    '00000000-0000-4000-8000-000000036202'), 'actor_forbidden|-',
  'the Member is checked before the Role');
select is(pg_temp.r('provena_web', pg_catalog.format($q$select door.outcome
  from private.load_talent_role_brief_inputs_for_member(null, null, %L) as door$q$, pg_temp.rid(101))),
  'actor_forbidden', 'a null pair is forbidden');
select is(pg_temp.mj(pg_temp.rid(101)), pg_temp.wj(pg_temp.rid(101)),
  'an active Member reads the same document the worker does');
select is(pg_temp.mj(pg_temp.rid(107)), pg_temp.wj(pg_temp.rid(107)),
  'including a correction');
select is(pg_temp.mout(pg_temp.rid(105)), 'role_not_found|-', 'an archived Role is not found');
select is(pg_temp.mout(pg_temp.rid(106)), 'role_not_found|-', 'a Role of an archived Company is not found');
select is(pg_temp.mout('00000000-0000-4000-8000-000000036297'), 'role_not_found|-',
  'an unknown Role is not found');
select is(pg_temp.r('provena_web', pg_catalog.format($q$select door.outcome
  from private.load_talent_role_brief_inputs_for_member(%L, %L, null) as door$q$, pg_temp.tid(11),
  '00000000-0000-4000-8000-000000036201')), 'role_not_found', 'and so is a null id');

-- ---------------------------------------------------------------------------
-- The reads wrote nothing
-- ---------------------------------------------------------------------------

select is((select row(current_row.*)::text from (select
    (select pg_catalog.count(*) from app.role_brains) as brains,
    (select pg_catalog.count(*) from app.role_brain_versions) as versions,
    (select pg_catalog.count(*) from app.role_brain_items) as items,
    (select pg_catalog.count(*) from app.role_brain_approvals) as approvals,
    (select pg_catalog.count(*) from app.audit_events) as audits,
    (select pg_catalog.count(*) from app.talent_role_function_assignments) as assignments) as current_row),
  (select row(before_row.*)::text from rb_before as before_row),
  'the Role Brain tables, the audit log and the corrections hold the rows they held before any read');

-- ---------------------------------------------------------------------------
-- The correction door: refusals first, none of them writes
-- ---------------------------------------------------------------------------

select is(pg_temp.setf('sales', 0, p_auth => '00000000-0000-4000-8000-000000036203'),
  'actor_forbidden|-|-', 'a wrong auth user is forbidden');
select is(pg_temp.setf('sales', 0, p_actor => pg_temp.tid(12),
    p_auth => '00000000-0000-4000-8000-000000036202'),
  'actor_forbidden|-|-', 'a revoked Member is forbidden');
select is(pg_temp.setf('sales', 0, p_actor => pg_temp.tid(19)), 'actor_forbidden|-|-',
  'an unknown Member is forbidden');
select is(pg_temp.setf('data', -1, p_actor => pg_temp.tid(12),
    p_auth => '00000000-0000-4000-8000-000000036202'),
  'actor_forbidden|-|-', 'the Member is checked before the request');
select is(pg_temp.setf('data', 0), 'invalid_request|-|-', 'a function off the list is invalid');
select is(pg_temp.setf('Sales', 0), 'invalid_request|-|-', 'a function in the wrong case is invalid');
select is(pg_temp.setf('', 0), 'invalid_request|-|-', 'an empty function is invalid');
select is(pg_temp.setf('sales', -1), 'invalid_request|-|-', 'a negative expected version is invalid');
select is(pg_temp.setf('sales', null), 'invalid_request|-|-', 'a null expected version is invalid');
select is(pg_temp.setf('sales', 0, p_correlation => null), 'invalid_request|-|-',
  'a null correlation id is invalid');
select is(pg_temp.setf('sales', 0, p_role => null), 'invalid_request|-|-', 'a null Role is invalid');
select is(pg_temp.setf('sales', 0, p_role => pg_temp.rid(105)), 'role_not_found|-|-',
  'an archived Role is not found');
select is(pg_temp.setf('sales', 0, p_role => pg_temp.rid(106)), 'role_not_found|-|-',
  'a Role of an archived Company is not found');
select is(pg_temp.setf('sales', 0, p_role => '00000000-0000-4000-8000-000000036297'),
  'role_not_found|-|-', 'an unknown Role is not found');
select is(pg_temp.setf(null, 0, p_role => pg_temp.rid(102)), 'unchanged|-|0',
  'clearing a Role that was never corrected is unchanged and writes no row');
select is((select row(current_row.*)::text from (select
    (select pg_catalog.count(*) from app.audit_events) as audits,
    (select pg_catalog.count(*) from app.talent_role_function_assignments) as assignments) as current_row),
  (select row(before_row.audits, before_row.assignments)::text from rb_before as before_row),
  'no refusal wrote a row');

-- ---------------------------------------------------------------------------
-- The correction door: set, change, clear
-- ---------------------------------------------------------------------------

select is(pg_temp.setf('sales', 0), 'set|sales|1', 'the first correction is version 1');
select is(pg_temp.q(pg_catalog.format($q$select assignment_row.function_key || '|'
    || assignment_row.lock_version || '|' || assignment_row.assigned_by_member_id
  from app.talent_role_function_assignments as assignment_row where assignment_row.role_id = %L$q$,
  pg_temp.rid(108))), 'sales|1|' || pg_temp.tid(11)::text, 'the row holds the function, the version and the Member');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.action || '|' || audit_row.resource_type
    || '|' || audit_row.resource_id || '|' || audit_row.actor_kind || '|' || audit_row.member_id
    || '|' || audit_row.correlation_id || '|' || coalesce(audit_row.before_json::text, '-')
    || '|' || audit_row.after_json::text
  from app.audit_events as audit_row
  where audit_row.resource_id = %L and audit_row.action like 'talent_intelligence.role_function_%%'$q$,
  pg_temp.rid(108))),
  'talent_intelligence.role_function_set|role|' || pg_temp.rid(108)::text || '|member|'
    || pg_temp.tid(11)::text || '|' || pg_temp.tid(91)::text
    || '|-|{"functionKey": "sales", "lockVersion": 1}',
  'one audit row records the Role, the Member, the correlation id and the state after');
select is(pg_temp.setf('sales', 5), 'unchanged|sales|1', 'asking for the same function again is unchanged, whatever the version');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
  where action like 'talent_intelligence.role_function_%'$q$), '1', 'and writes no audit row');
select is(pg_temp.setf('finance', 0), 'version_conflict|sales|1',
  'a stale version is a conflict that names the current function and version');
select is(pg_temp.setf('finance', 2), 'version_conflict|sales|1', 'so is a version ahead of the row');
select is(pg_temp.setf('finance', 1), 'set|finance|2', 'a change at the current version raises it');
select is(pg_temp.wj(pg_temp.rid(108)) -> 'functionCorrection', '"finance"'::jsonb,
  'the worker door shows the correction');
select is(pg_temp.wj(pg_temp.rid(108)) -> 'correctionLockVersion', '2'::jsonb, 'and its version');
select is(pg_temp.setf('other', 2), 'set|other|3', 'other is a function a Member may choose');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.before_json::text || '>' || audit_row.after_json::text
  from app.audit_events as audit_row
  where audit_row.resource_id = %L and audit_row.action = 'talent_intelligence.role_function_set'
    and audit_row.after_json ->> 'functionKey' = 'other'$q$, pg_temp.rid(108))),
  '{"functionKey": "finance", "lockVersion": 2}>{"functionKey": "other", "lockVersion": 3}',
  'a change records the state before and after');
select is(pg_temp.setf(null, 2), 'version_conflict|other|3', 'clearing at a stale version is a conflict');
select is(pg_temp.setf(null, 3), 'cleared|-|4',
  'clearing at the current version raises the version like any change');
select is(pg_temp.q(pg_catalog.format($q$select coalesce(assignment_row.function_key, '-') || '|'
    || assignment_row.lock_version
  from app.talent_role_function_assignments as assignment_row where assignment_row.role_id = %L$q$,
  pg_temp.rid(108))), '-|4', 'the row stays, with no function and the new version');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.action || '|' || audit_row.before_json::text
    || '|' || audit_row.after_json::text
  from app.audit_events as audit_row
  where audit_row.resource_id = %L and audit_row.action = 'talent_intelligence.role_function_cleared'$q$,
  pg_temp.rid(108))),
  'talent_intelligence.role_function_cleared|{"functionKey": "other", "lockVersion": 3}|{"functionKey": null, "lockVersion": 4}',
  'one audit row records the state before and after');
select is(pg_catalog.jsonb_typeof(pg_temp.wj(pg_temp.rid(108)) -> 'functionCorrection'), 'null',
  'the worker door shows no correction');
select is(pg_temp.wj(pg_temp.rid(108)) -> 'correctionLockVersion', '4'::jsonb,
  'and the version the clear reached');
select is(pg_temp.setf(null, 4), 'unchanged|-|4', 'clearing a cleared correction is unchanged');
select is(pg_temp.setf(null, 9), 'unchanged|-|4', 'whatever the version');
select is(pg_temp.setf('sales', 3), 'version_conflict|-|4',
  'a writer that read the correction before it was cleared is refused');
select is(pg_temp.setf('sales', 0), 'version_conflict|-|4',
  'and so is one that expects no correction at all');
select is(pg_temp.setf('sales', 4), 'set|sales|5', 'a correction after a clear continues the version');
select is(pg_temp.setf('legal', 5, p_actor => pg_temp.tid(13),
    p_auth => '00000000-0000-4000-8000-000000036203'), 'set|legal|6',
  'any active Member may correct it');
select is(pg_temp.q(pg_catalog.format($q$select assignment_row.assigned_by_member_id::text
  from app.talent_role_function_assignments as assignment_row where assignment_row.role_id = %L$q$,
  pg_temp.rid(108))), pg_temp.tid(13)::text, 'and the row names the Member who did');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
  where action like 'talent_intelligence.role_function_%'$q$), '6',
  'six changes wrote six audit rows and no other call wrote one');
select is((select row(current_row.*)::text from (select
    (select pg_catalog.count(*) from app.role_brains) as brains,
    (select pg_catalog.count(*) from app.role_brain_versions) as versions,
    (select pg_catalog.count(*) from app.role_brain_items) as items,
    (select pg_catalog.count(*) from app.role_brain_approvals) as approvals) as current_row),
  (select row(before_row.brains, before_row.versions, before_row.items, before_row.approvals)::text
    from rb_before as before_row),
  'correcting a function left the Role Brain tables as they were');

select * from finish();
rollback;
