-- PRO-631. The autonomous sourcing tables, the stored policy and the per-Role
-- switch: no application login reaches a table directly, every refusal returns
-- an outcome and writes nothing, and a repeat of a request changes nothing.
begin;
select plan(103);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261119165636'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor because the change is additive');
select has_function('private', 'current_autonomous_sourcing_policy',
  array[]::text[], 'the policy helper exists');
select has_function('private', 'load_autonomous_sourcing_home',
  array['uuid', 'uuid'], 'the home read door exists');
select has_function('private', 'set_autonomous_sourcing',
  array['uuid', 'uuid', 'uuid', 'boolean', 'bigint', 'uuid', 'uuid'],
  'the switch door exists');
select function_privs_are('private', 'load_autonomous_sourcing_home',
  array['uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read the home');
select function_privs_are('private', 'set_autonomous_sourcing',
  array['uuid', 'uuid', 'uuid', 'boolean', 'bigint', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can switch a Role');
select ok(not exists (
  select 1
  from (values ('provena_web'), ('provena_worker'), ('authenticated'), ('anon'),
    ('service_role'), ('provena_backup')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
    'private.current_autonomous_sourcing_policy()', 'EXECUTE')),
  'no runtime role can call the policy helper');
select ok(not exists (
  select 1
  from (values ('provena_worker'), ('authenticated'), ('anon'), ('service_role'),
    ('provena_backup')) as runtime_role(role_name)
  cross join (values
    ('private.load_autonomous_sourcing_home(uuid, uuid)'),
    ('private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)')
  ) as door(signature)
  where pg_catalog.has_function_privilege(
    runtime_role.role_name, door.signature, 'EXECUTE')),
  'no other role can call either door');

create temporary table autonomous_tables (name text primary key) on commit drop;
insert into autonomous_tables (name) values
  ('autonomous_sourcing_policy_versions'), ('autonomous_sourcing_settings'),
  ('autonomous_sourcing_target_companies'), ('autonomous_sourcing_cycles'),
  ('autonomous_sourcing_persona_versions'), ('autonomous_sourcing_searches'),
  ('autonomous_sourcing_results'), ('autonomous_sourcing_judgement_batches'),
  ('autonomous_sourcing_judgements'), ('autonomous_sourcing_review_decisions');
grant select on autonomous_tables to public;

select is((select pg_catalog.count(*)::integer from autonomous_tables as listed
  join pg_catalog.pg_class as relation
    on relation.oid = pg_catalog.to_regclass('app.' || listed.name)
  where relation.relrowsecurity), 10,
  'row-level security is enabled on all ten tables');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    pg_catalog.to_regclass('app.' || listed.name), privilege.privilege_name)),
  0, 'the web and worker runtimes hold no privilege on any table');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  cross join (values ('authenticated'), ('anon'), ('service_role')) as other_role(role_name)
  where pg_catalog.has_table_privilege(other_role.role_name,
    pg_catalog.to_regclass('app.' || listed.name), 'select')),
  0, 'the browser, anonymous and service roles cannot read any table');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  where pg_catalog.has_table_privilege('provena_backup',
    pg_catalog.to_regclass('app.' || listed.name), 'select')),
  10, 'the backup role can read every table');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  join pg_catalog.pg_policy as policy
    on policy.polrelid = pg_catalog.to_regclass('app.' || listed.name)
  where policy.polname <> 'backup_select'), 0,
  'no table has a policy other than the backup read policy');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  join pg_catalog.pg_policy as policy
    on policy.polrelid = pg_catalog.to_regclass('app.' || listed.name)
  where policy.polname = 'backup_select'), 10,
  'every table has the backup read policy');
select is((
  select pg_catalog.count(*)::integer
  from autonomous_tables as listed
  join pg_catalog.pg_trigger as trigger_row
    on trigger_row.tgrelid = pg_catalog.to_regclass('app.' || listed.name)
    and trigger_row.tgname = listed.name || '_immutable'
  where listed.name in ('autonomous_sourcing_policy_versions',
    'autonomous_sourcing_persona_versions', 'autonomous_sourcing_review_decisions')),
  3, 'the policy, persona and review decision tables carry the immutability guard');

-- The seeded policy.
select is((select pg_catalog.count(*)::integer
  from app.autonomous_sourcing_policy_versions), 1,
  'exactly one policy version is seeded');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object(
    'id', policy.id, 'version', policy.version_number, 'origin', policy.origin,
    'cycle', policy.cycle_cap_micro_usd, 'monthly', policy.monthly_role_cap_micro_usd,
    'profiles', policy.profiles_per_company, 'companies', policy.companies_per_cycle)
  from private.current_autonomous_sourcing_policy() as policy),
  '{"id": "a5000000-0000-4000-8000-000000000001", "version": 1,
    "origin": "migration", "cycle": 75000000, "monthly": 500000000,
    "profiles": 50, "companies": 15}'::jsonb,
  'the helper returns version 1: $75 a cycle, $500 a Role a month, 50 profiles, 15 companies');
reset role;

-- Fixtures: ids 3130xx. 01-02 auth users, 11-12 Members, 21-24 Companies,
-- 31-44 Roles, 41-42 Company Brains, 61-90 Role Brains, 81-94 brain versions.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031301'),
  ('00000000-0000-4000-8000-000000031302');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000031311', '00000000-0000-4000-8000-000000031301',
   'autonomous-active@example.test', 'Active Member', 'active', null),
  ('00000000-0000-4000-8000-000000031312', '00000000-0000-4000-8000-000000031302',
   'autonomous-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  ('00000000-0000-4000-8000-000000031321', 'Alpha Co', 'autonomous-alpha',
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031322', 'Beta Co', 'autonomous-beta',
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031323', 'Gamma Co', 'autonomous-gamma',
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031324', 'Delta Co', 'autonomous-delta',
   '00000000-0000-4000-8000-000000031311');
-- 31 ready, 32 Role Brain current but not the approved one, 33 draft, 34 paused,
-- 35 archived, 36 Company without a Company Brain, 37 no Role Brain, 38 Company
-- archived, 39 loses approval, 40 stale lock, 44 Company Brain without a version.
insert into app.roles (id, company_id, title, status, time_zone, activated_at,
  paused_at, archived_at, created_by_member_id) values
  ('00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031321',
   'Ready Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031332', '00000000-0000-4000-8000-000000031321',
   'Unapproved Brain Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031333', '00000000-0000-4000-8000-000000031321',
   'Draft Role', 'draft', null, null, null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031334', '00000000-0000-4000-8000-000000031321',
   'Paused Role', 'paused', 'America/Toronto', pg_catalog.now(), pg_catalog.now(), null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031335', '00000000-0000-4000-8000-000000031321',
   'Archived Role', 'archived', 'America/Toronto', pg_catalog.now(), null, pg_catalog.now(),
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031336', '00000000-0000-4000-8000-000000031322',
   'No Company Brain Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031337', '00000000-0000-4000-8000-000000031321',
   'No Brain Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031338', '00000000-0000-4000-8000-000000031323',
   'Archived Company Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031339', '00000000-0000-4000-8000-000000031321',
   'Lost Approval Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031340', '00000000-0000-4000-8000-000000031321',
   'Stale Lock Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311'),
  ('00000000-0000-4000-8000-000000031344', '00000000-0000-4000-8000-000000031324',
   'Empty Company Brain Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000031311');
update app.companies set status = 'archived', archived_at = pg_catalog.now()
where id = '00000000-0000-4000-8000-000000031323';

insert into app.company_brains (id, company_id) values
  ('00000000-0000-4000-8000-000000031341', '00000000-0000-4000-8000-000000031321'),
  ('00000000-0000-4000-8000-000000031342', '00000000-0000-4000-8000-000000031324');
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000031351', '00000000-0000-4000-8000-000000031341', 1,
   'human_edit', 1, 'autonomous-sourcing-fixture', '{}'::jsonb,
   '00000000-0000-4000-8000-000000031311');
update app.company_brains
set current_version_id = '00000000-0000-4000-8000-000000031351'
where id = '00000000-0000-4000-8000-000000031341';

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000031361', '00000000-0000-4000-8000-000000031331'),
  ('00000000-0000-4000-8000-000000031362', '00000000-0000-4000-8000-000000031332'),
  ('00000000-0000-4000-8000-000000031363', '00000000-0000-4000-8000-000000031333'),
  ('00000000-0000-4000-8000-000000031364', '00000000-0000-4000-8000-000000031334'),
  ('00000000-0000-4000-8000-000000031365', '00000000-0000-4000-8000-000000031335'),
  ('00000000-0000-4000-8000-000000031366', '00000000-0000-4000-8000-000000031336'),
  ('00000000-0000-4000-8000-000000031368', '00000000-0000-4000-8000-000000031338'),
  ('00000000-0000-4000-8000-000000031369', '00000000-0000-4000-8000-000000031339'),
  ('00000000-0000-4000-8000-000000031370', '00000000-0000-4000-8000-000000031340'),
  ('00000000-0000-4000-8000-000000031374', '00000000-0000-4000-8000-000000031344');
-- Each Role Brain's first version has its own id plus 20: 031361 holds 031381.
-- The Role Brain of Role 32 also has a second version, 031392.
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id,
  seniority_band_json)
select ('00000000-0000-4000-8000-' || pg_catalog.lpad(
    (pg_catalog.substr(brain.id::text, 25)::bigint + 20)::text, 12, '0'))::uuid,
  brain.id, 1, 'human_edit', 1, 'autonomous-sourcing-fixture', '{}'::jsonb,
  '00000000-0000-4000-8000-000000031311',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
from app.role_brains as brain
where brain.id::text like '00000000-0000-4000-8000-0000000313%';
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  ('00000000-0000-4000-8000-000000031392', '00000000-0000-4000-8000-000000031362', 2,
   'human_edit', 1, 'autonomous-sourcing-fixture-2', '{}'::jsonb,
   '00000000-0000-4000-8000-000000031311');
update app.role_brains as brain
set current_version_id = case
      when brain.id = '00000000-0000-4000-8000-000000031362'
        then '00000000-0000-4000-8000-000000031392'::uuid
      else ('00000000-0000-4000-8000-' || pg_catalog.lpad(
        (pg_catalog.substr(brain.id::text, 25)::bigint + 20)::text, 12, '0'))::uuid end,
    latest_approved_version_id = ('00000000-0000-4000-8000-' || pg_catalog.lpad(
      (pg_catalog.substr(brain.id::text, 25)::bigint + 20)::text, 12, '0'))::uuid
where brain.id::text like '00000000-0000-4000-8000-0000000313%';
reset role;

create temporary table baseline on commit drop as
select (select pg_catalog.count(*) from app.outbox_events) as outbox_count;
grant select on baseline to provena_migrator;

create function pg_temp.sw(p_member uuid, p_auth uuid, p_role uuid, p_enabled boolean,
  p_lock bigint, p_key uuid)
returns text language sql as $function$
  select door.outcome || ':' || coalesce(door.enabled::text, 'null') || ':'
    || coalesce(door.lock_version::text, 'null') || ':' || door.was_replayed::text
  from private.set_autonomous_sourcing(p_member, p_auth, p_role, p_enabled, p_lock,
    p_key, pg_catalog.gen_random_uuid()) as door
$function$;
grant execute on function pg_temp.sw(uuid, uuid, uuid, boolean, bigint, uuid) to public;

create function pg_temp.sw_ok(p_role uuid, p_enabled boolean, p_lock bigint, p_key uuid)
returns text language sql as $function$
  select pg_temp.sw('00000000-0000-4000-8000-000000031311',
    '00000000-0000-4000-8000-000000031301', p_role, p_enabled, p_lock, p_key)
$function$;
grant execute on function pg_temp.sw_ok(uuid, boolean, bigint, uuid) to public;

set local role provena_web;

-- The home before any switch.
select is((select outcome || ':' || truncated::text
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
    '00000000-0000-4000-8000-000000031301')),
  'loaded:false', 'an active Member loads the home');
select is((select pg_catalog.string_agg(item.value ->> 'roleTitle', ',' order by item.ordinality)
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
      '00000000-0000-4000-8000-000000031301') as home,
    pg_catalog.jsonb_array_elements(home.roles_json) with ordinality as item(value, ordinality)),
  'Lost Approval Role,No Brain Role,Ready Role,Stale Lock Role,Unapproved Brain Role,No Company Brain Role,Empty Company Brain Role',
  'only active Roles of active Companies are listed, by Company name then title');
select is((select pg_catalog.string_agg(
      (item.value ->> 'roleTitle') || '=' || (item.value ->> 'readiness'), ',' order by item.ordinality)
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
      '00000000-0000-4000-8000-000000031301') as home,
    pg_catalog.jsonb_array_elements(home.roles_json) with ordinality as item(value, ordinality)),
  'Lost Approval Role=ready,No Brain Role=role_brain_not_approved,Ready Role=ready,Stale Lock Role=ready,Unapproved Brain Role=role_brain_not_approved,No Company Brain Role=company_brain_missing,Empty Company Brain Role=company_brain_missing',
  'readiness names the Role Brain or Company Brain that is missing');
select ok((select pg_catalog.bool_and(
      (item.value ->> 'enabled') = 'false' and (item.value ->> 'lockVersion') = '0'
      and item.value -> 'pauseReason' = 'null'::jsonb
      and item.value -> 'enabledChangedAt' = 'null'::jsonb)
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
      '00000000-0000-4000-8000-000000031301') as home,
    pg_catalog.jsonb_array_elements(home.roles_json) as item(value)),
  'a Role with no settings row is off at lock version 0');
select is((select home.policy_json
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
    '00000000-0000-4000-8000-000000031301') as home),
  '{"policyVersionId": "a5000000-0000-4000-8000-000000000001", "versionNumber": 1,
    "cycleCapMicroUsd": 75000000, "monthlyRoleCapMicroUsd": 500000000,
    "profilesPerCompany": 50, "companiesPerCycle": 15}'::jsonb,
  'the home reports the numbers from the stored policy');
select is((select outcome from private.load_autonomous_sourcing_home(
  '00000000-0000-4000-8000-000000031312', '00000000-0000-4000-8000-000000031302')),
  'actor_forbidden', 'the home refuses a revoked Member');
select is((select outcome from private.load_autonomous_sourcing_home(
  '00000000-0000-4000-8000-000000031311', pg_catalog.gen_random_uuid())),
  'actor_forbidden', 'the home refuses a mismatched Member pair');

-- No application login reads or writes a table directly.
select throws_ok($$select * from app.autonomous_sourcing_settings$$, '42501', null,
  'the web runtime cannot read the settings table');
select throws_ok($$insert into app.autonomous_sourcing_settings (role_id, enabled,
  enabled_changed_by_member_id, enabled_changed_at) values (
  '00000000-0000-4000-8000-000000031331', true,
  '00000000-0000-4000-8000-000000031311', pg_catalog.now())$$, '42501', null,
  'the web runtime cannot write the settings table');
select throws_ok($$select * from app.autonomous_sourcing_policy_versions$$, '42501', null,
  'the web runtime cannot read the policy table');
set local role provena_worker;
select throws_ok($$select * from app.autonomous_sourcing_cycles$$, '42501', null,
  'the worker runtime cannot read the cycles table');
select throws_ok($$update app.autonomous_sourcing_policy_versions
  set cycle_cap_micro_usd = 1$$, '42501', null,
  'the worker runtime cannot write the policy table');
select throws_ok($$select private.current_autonomous_sourcing_policy()$$, '42501', null,
  'the worker runtime cannot call the policy helper');
set local role provena_web;

-- Refusals: each returns an outcome and writes nothing.
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031333', true, 0,
  '00000000-0000-4000-8000-0000000313b1'), 'role_inactive:false:0:false',
  'a draft Role is refused as inactive');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031334', true, 0,
  '00000000-0000-4000-8000-0000000313b2'), 'role_inactive:false:0:false',
  'a paused Role is refused as inactive');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031335', true, 0,
  '00000000-0000-4000-8000-0000000313b3'), 'role_inactive:false:0:false',
  'an archived Role is refused as inactive');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031338', true, 0,
  '00000000-0000-4000-8000-0000000313b4'), 'role_inactive:false:0:false',
  'a Role of an archived Company is refused as inactive');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031332', true, 0,
  '00000000-0000-4000-8000-0000000313b5'), 'role_brain_not_approved:false:0:false',
  'a Role Brain whose current version is not the approved one is refused');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031337', true, 0,
  '00000000-0000-4000-8000-0000000313b6'), 'role_brain_not_approved:false:0:false',
  'a Role with no Role Brain is refused');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031336', true, 0,
  '00000000-0000-4000-8000-0000000313b7'), 'company_brain_missing:false:0:false',
  'a Company with no Company Brain is refused');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031344', true, 0,
  '00000000-0000-4000-8000-0000000313b8'), 'company_brain_missing:false:0:false',
  'a Company Brain with no current version is refused');
select is(pg_temp.sw('00000000-0000-4000-8000-000000031312',
  '00000000-0000-4000-8000-000000031302', '00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313b9'), 'actor_forbidden:null:null:false',
  'a revoked Member is forbidden');
select is(pg_temp.sw('00000000-0000-4000-8000-000000031311', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313ba'), 'actor_forbidden:null:null:false',
  'a mismatched Member pair is forbidden');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, -1,
  '00000000-0000-4000-8000-0000000313bb'), 'invalid_request:null:null:false',
  'a negative lock version is an invalid request');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', null, 0,
  '00000000-0000-4000-8000-0000000313bc'), 'invalid_request:null:null:false',
  'a missing switch value is an invalid request');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 0, null),
  'invalid_request:null:null:false', 'a missing idempotency key is an invalid request');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031399', true, 0,
  '00000000-0000-4000-8000-0000000313bd'), 'role_not_found:null:null:false',
  'an unknown Role is not found');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_settings), 0,
  'no refusal wrote a settings row');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action like 'autonomous_sourcing.%'), 0, 'no refusal wrote an audit row');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope like 'autonomous_sourcing.set:%'), 0, 'no refusal wrote an idempotency record');
set local role provena_web;

-- Switching on, and every way to repeat it.
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313a1'), 'enabled:true:1:false',
  'a ready Role switches on');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313a1'), 'replayed:true:1:true',
  'the same request again replays the first answer');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 1,
  '00000000-0000-4000-8000-0000000313a2'), 'unchanged:true:1:false',
  'a new key asking for the state the Role already has changes nothing');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313a3'), 'unchanged:true:1:false',
  'a stale repeat of the same state is unchanged, not a conflict');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', false, 1,
  '00000000-0000-4000-8000-0000000313a1'), 'idempotency_conflict:true:1:false',
  'the same key with a different request is a conflict');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'autonomous_sourcing.enabled'
    and resource_type = 'role' and resource_id = '00000000-0000-4000-8000-000000031331'
    and actor_kind = 'member'
    and member_id = '00000000-0000-4000-8000-000000031311'
    and request_id = '00000000-0000-4000-8000-0000000313a1'
    and before_json = '{"enabled": false, "lockVersion": 0}'::jsonb
    and after_json = '{"enabled": true, "lockVersion": 1}'::jsonb), 1,
  'the switch wrote exactly one audit row, and no repeat wrote another');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope = 'autonomous_sourcing.set:00000000-0000-4000-8000-000000031331'
    and status = 'completed'), 1, 'the switch stored one completed idempotency record');
select is((select setting.enabled::text || ':' || setting.lock_version::text || ':'
    || (setting.pause_reason is null)::text
    || ':' || (setting.enabled_changed_by_member_id =
      '00000000-0000-4000-8000-000000031311')::text
  from app.autonomous_sourcing_settings as setting
  where setting.role_id = '00000000-0000-4000-8000-000000031331'),
  'true:1:true:true', 'the settings row records the switch and who made it');
set local role provena_web;

-- Switching off, and a stale lock.
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', false, 1,
  '00000000-0000-4000-8000-0000000313a4'), 'disabled:false:2:false',
  'the Role switches off');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 0,
  '00000000-0000-4000-8000-0000000313a5'), 'state_conflict:false:2:false',
  'a stale lock version on a real change is a conflict');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031331', true, 2,
  '00000000-0000-4000-8000-0000000313a6'), 'enabled:true:3:false',
  'the Role switches on again with the current lock version');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031340', true, 0,
  '00000000-0000-4000-8000-0000000313c1'), 'enabled:true:1:false',
  'a second Role switches on');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031340', false, 0,
  '00000000-0000-4000-8000-0000000313c2'), 'state_conflict:true:1:false',
  'switching off with a stale lock version is a conflict');

-- Switching off stays allowed after the Role Brain loses approval.
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031339', true, 0,
  '00000000-0000-4000-8000-0000000313d1'), 'enabled:true:1:false',
  'a Role switches on while its Role Brain is approved');
set local role provena_migrator;
update app.role_brains
set latest_approved_version_id = null
where role_id = '00000000-0000-4000-8000-000000031339';
set local role provena_web;
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031339', true, 1,
  '00000000-0000-4000-8000-0000000313d2'), 'role_brain_not_approved:true:1:false',
  'switching on again is refused once the Role Brain is no longer approved');
select is(pg_temp.sw_ok('00000000-0000-4000-8000-000000031339', false, 1,
  '00000000-0000-4000-8000-0000000313d3'), 'disabled:false:2:false',
  'switching off is allowed without an approved Role Brain');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action in ('autonomous_sourcing.enabled', 'autonomous_sourcing.disabled')),
  6, 'six real changes wrote six audit rows');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type <> 'provena/autonomous-sourcing-target-list.build.requested.v1'),
  (select baseline.outbox_count::integer from baseline),
  'the switch wrote no outbox row of its own');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type = 'provena/autonomous-sourcing-target-list.build.requested.v1'),
  3, 'each of the three switches on asked for a build');
set local role provena_web;

select is((select item.value ->> 'enabled' || ':' || (item.value ->> 'lockVersion') || ':'
    || (item.value -> 'enabledChangedAt' <> 'null'::jsonb)::text
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
      '00000000-0000-4000-8000-000000031301') as home,
    pg_catalog.jsonb_array_elements(home.roles_json) as item(value)
  where item.value ->> 'roleId' = '00000000-0000-4000-8000-000000031331'),
  'true:3:true', 'the home shows the switch and lock version of a Role');
select is((select item.value ->> 'enabled' || ':' || (item.value ->> 'lockVersion')
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
      '00000000-0000-4000-8000-000000031301') as home,
    pg_catalog.jsonb_array_elements(home.roles_json) as item(value)
  where item.value ->> 'roleId' = '00000000-0000-4000-8000-000000031339'),
  'false:2', 'a Role switched off stays listed at its new lock version');

-- Constraints and the immutable tables, as the owner.
set local role provena_migrator;
insert into app.people (id, full_name) values
  ('00000000-0000-4000-8000-000000031411', 'Fixture Person One'),
  ('00000000-0000-4000-8000-000000031412', 'Fixture Person Two');
insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
  profile_json, content_checksum, observed_at) values
  ('00000000-0000-4000-8000-000000031421', '00000000-0000-4000-8000-000000031411', 1,
   'Fixture Person One', '{}'::jsonb, 'autonomous-fixture-1', pg_catalog.now()),
  ('00000000-0000-4000-8000-000000031422', '00000000-0000-4000-8000-000000031412', 1,
   'Fixture Person Two', '{}'::jsonb, 'autonomous-fixture-2', pg_catalog.now());
-- Each cycle names its own job run (ids 0315xx), which carries no outbox event
-- because the fixture job type is not the cycle job type.
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id)
select ('00000000-0000-4000-8000-0000000315' || pg_catalog.lpad(fixture.n::text, 2, '0'))::uuid,
  'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
  ('00000000-0000-4000-8000-0000000316' || pg_catalog.lpad(fixture.n::text, 2, '0'))::uuid,
  'pending', 1, 'fixture-cycle-' || fixture.n::text, '{}'::jsonb, pg_catalog.gen_random_uuid()
from pg_catalog.generate_series(1, 6) as fixture(n);
insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
  policy_version_id, role_brain_version_id, job_run_id, started_at) values
  ('00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031331', 1,
   'searching', 'switch_on', 'a5000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000031381', '00000000-0000-4000-8000-000000031501',
   pg_catalog.now());
insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group,
  source_text, source_key, mentioned_in_role_brain_version_id) values
  ('00000000-0000-4000-8000-000000031441', '00000000-0000-4000-8000-000000031331',
   'Fixture Target One', 'mentioned', 'Fixture Target One',
   pg_catalog.repeat('a', 64), '00000000-0000-4000-8000-000000031381'),
  ('00000000-0000-4000-8000-000000031443', '00000000-0000-4000-8000-000000031340',
   'Fixture Target Elsewhere', 'recommended', null, null, null);
insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
  version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
  role_brain_version_id) values
  ('00000000-0000-4000-8000-000000031451', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031441', 1, 'human_edit', 1,
   '{"schemaVersion": 1, "company": {"targetCompanyId": "00000000-0000-4000-8000-000000031441", "providerCompanyId": "fixture-provider-1"}, "employment": "current", "titles": ["Fixture Engineer"], "locations": [], "experienceYears": {"min": 3, "max": null}, "minTenureMonths": 12, "education": null, "sourceGroup": "mentioned", "rationale": "Fixture rationale."}'::jsonb,
   'Fixture rationale.', '00000000-0000-4000-8000-000000031311',
   '00000000-0000-4000-8000-000000031381');
insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
  persona_version_id) values
  ('00000000-0000-4000-8000-000000031461', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031441',
   '00000000-0000-4000-8000-000000031451');
insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
  first_cycle_id, search_id, target_company_id) values
  ('00000000-0000-4000-8000-000000031471', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031411', '00000000-0000-4000-8000-000000031421',
   '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031461',
   '00000000-0000-4000-8000-000000031441');
insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
  result_ids) values
  ('00000000-0000-4000-8000-000000031481', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031431', 0,
   array['00000000-0000-4000-8000-000000031471'::uuid]);
insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
  status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
  prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version) values
  ('00000000-0000-4000-8000-000000031495', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031471', '00000000-0000-4000-8000-000000031431',
   '00000000-0000-4000-8000-000000031481', 'judged', 'maybe', 'maybe', '[]'::jsonb,
   '[]'::jsonb, 'Fixture reason.',
   (select prompt.id from app.ai_prompt_versions as prompt limit 1),
   '00000000-0000-4000-8000-000000031381', '00000000-0000-4000-8000-000000031421', 1);
insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id,
  cycle_id, decision, quick_picks, decided_by_member_id, judgement_id) values
  ('00000000-0000-4000-8000-000000031491', '00000000-0000-4000-8000-000000031331',
   '00000000-0000-4000-8000-000000031471', '00000000-0000-4000-8000-000000031411',
   '00000000-0000-4000-8000-000000031431', 'rejected', array['wrong_level'],
   '00000000-0000-4000-8000-000000031311', '00000000-0000-4000-8000-000000031495');
select candidacy_id as fixture_candidacy from private.open_candidacy(
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031411', 'system',
  null, null, null, null, 'autonomous-fixture', null, pg_catalog.now(), null, null) \gset

select throws_ok($$insert into app.autonomous_sourcing_results (role_id, person_id,
  first_cycle_id, search_id, target_company_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031411',
  '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031461',
  '00000000-0000-4000-8000-000000031441')$$, '23505', null,
  'a person is one result per Role');
select throws_ok($$insert into app.autonomous_sourcing_results (role_id, person_id,
  profile_snapshot_id, first_cycle_id, search_id, target_company_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031412',
  '00000000-0000-4000-8000-000000031421', '00000000-0000-4000-8000-000000031431',
  '00000000-0000-4000-8000-000000031461', '00000000-0000-4000-8000-000000031441')$$,
  '23503', null, 'a result cannot point at another person''s profile snapshot');
select throws_ok($$insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status,
  trigger, policy_version_id, role_brain_version_id, job_run_id, started_at) values (
  '00000000-0000-4000-8000-000000031331', 2, 'queued', 'manual',
  'a5000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000031381',
  '00000000-0000-4000-8000-000000031502', null)$$, '23505', null,
  'a Role has at most one open cycle');
select lives_ok($$update app.autonomous_sourcing_cycles
  set status = 'completed', completed_at = pg_catalog.now()
  where id = '00000000-0000-4000-8000-000000031431';
  insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id) values (
    '00000000-0000-4000-8000-000000031331', 2, 'queued', 'threshold',
    'a5000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000031381',
    '00000000-0000-4000-8000-000000031502')$$,
  'a new cycle opens once the earlier one is closed');
select throws_ok($$insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status,
  trigger, policy_version_id, role_brain_version_id, job_run_id) values (
  '00000000-0000-4000-8000-000000031340', 1, 'running', 'manual',
  'a5000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000031390',
  '00000000-0000-4000-8000-000000031503')$$, '23514', null,
  'a cycle status outside the closed set is refused');
select throws_ok($$insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status,
  trigger, policy_version_id, role_brain_version_id, job_run_id) values (
  '00000000-0000-4000-8000-000000031340', 1, 'completed', 'manual',
  'a5000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000031390',
  '00000000-0000-4000-8000-000000031504')$$, '23514', null,
  'a closed cycle needs its completion time');
select throws_ok($$insert into app.autonomous_sourcing_cycles (role_id, cycle_number, status,
  trigger, policy_version_id, role_brain_version_id, job_run_id) values (
  '00000000-0000-4000-8000-000000031340', 1, 'queued', 'manual',
  pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000031390',
  '00000000-0000-4000-8000-000000031505')$$, '23503', null,
  'a cycle must name a stored policy version');
select throws_ok($$insert into app.autonomous_sourcing_searches (role_id, cycle_id,
  target_company_id, persona_version_id, status) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031431',
  '00000000-0000-4000-8000-000000031441', '00000000-0000-4000-8000-000000031451',
  'paid')$$, '23514', null, 'a search status outside the closed set is refused');
select throws_ok($$insert into app.autonomous_sourcing_searches (role_id, cycle_id,
  target_company_id, persona_version_id) values (
  '00000000-0000-4000-8000-000000031340', '00000000-0000-4000-8000-000000031431',
  '00000000-0000-4000-8000-000000031443', '00000000-0000-4000-8000-000000031451')$$,
  '23503', null, 'a search cannot mix the cycle of one Role with another Role');
select throws_ok($$insert into app.autonomous_sourcing_results (role_id, person_id,
  first_cycle_id, search_id, target_company_id, status) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031412',
  '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031461',
  '00000000-0000-4000-8000-000000031441', 'shown')$$, '23514', null,
  'a result status outside the closed set is refused');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, status) values ('00000000-0000-4000-8000-000000031340', 'Odd Co',
  'recommended', 'ranked')$$, '23514', null,
  'a target company status outside the closed set is refused');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group) values ('00000000-0000-4000-8000-000000031340', 'Odd Co', 'guessed')$$,
  '23514', null, 'a target company source group outside the closed set is refused');
select lives_ok($$insert into app.autonomous_sourcing_target_companies (role_id, name,
  source_group, status, source_text, source_key, mentioned_in_role_brain_version_id) values (
  '00000000-0000-4000-8000-000000031340', 'Unknown Co', 'mentioned', 'not_found',
  'Unknown Co', pg_catalog.repeat('b', 64), '00000000-0000-4000-8000-000000031390')$$,
  'a company the provider does not know is stored as not_found');
select is((select target.status from app.autonomous_sourcing_target_companies as target
  where target.id = '00000000-0000-4000-8000-000000031441'), 'pending_lookup',
  'a new target company waits for its provider lookup');
select throws_ok($$insert into app.autonomous_sourcing_target_companies (role_id,
  provider_company_id, name, source_group, source_text, source_key,
  mentioned_in_role_brain_version_id) values (
  '00000000-0000-4000-8000-000000031340', 'exa-1', 'Twin Co', 'mentioned', 'Twin Co',
  pg_catalog.repeat('c', 64), '00000000-0000-4000-8000-000000031390'),
  ('00000000-0000-4000-8000-000000031340', 'exa-1', 'Twin Co Again', 'market', null, null,
  null)$$,
  '23505', null, 'a provider company is one target company per Role');
select throws_ok($$insert into app.autonomous_sourcing_persona_versions (role_id,
  target_company_id, version_number, origin, schema_version, persona_json, rationale,
  role_brain_version_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031441', 2,
  'human_edit', 1,
  '{"schemaVersion": 1, "company": {"targetCompanyId": "00000000-0000-4000-8000-000000031441", "providerCompanyId": "fixture-provider-1"}, "employment": "current", "titles": ["Fixture Engineer"], "locations": [], "experienceYears": {"min": 3, "max": null}, "minTenureMonths": 12, "education": null, "sourceGroup": "mentioned", "rationale": "Fixture rationale."}'::jsonb,
  'Fixture rationale.', '00000000-0000-4000-8000-000000031381')$$, '23514',
  'new row for relation "autonomous_sourcing_persona_versions" violates check constraint "autonomous_sourcing_persona_versions_author_check"',
  'a human edit of a persona names the Member who made it');
select throws_ok($$insert into app.autonomous_sourcing_persona_versions (role_id,
  target_company_id, version_number, origin, schema_version, persona_json, rationale,
  created_by_member_id, role_brain_version_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031441', 2,
  'human_edit', 1, '[]'::jsonb, 'x', '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031381')$$, '23514',
  'new row for relation "autonomous_sourcing_persona_versions" violates check constraint "autonomous_sourcing_persona_versions_json_check"',
  'a persona is a JSON object');
select throws_ok($$insert into app.autonomous_sourcing_judgements (role_id, result_id,
  cycle_id, batch_id, status, verdict, model_verdict, must_have_readings_json,
  anti_patterns_json, prompt_version_id, role_brain_version_id, profile_snapshot_id,
  projection_version) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031481',
  'judged', 'strong', 'strong', '[]'::jsonb, '[]'::jsonb,
  (select prompt.id from app.ai_prompt_versions as prompt limit 1),
  '00000000-0000-4000-8000-000000031381', '00000000-0000-4000-8000-000000031421', 1)$$,
  '23514', null, 'a judged result needs its one-sentence reason');
select throws_ok($$insert into app.autonomous_sourcing_judgements (role_id, result_id,
  cycle_id, batch_id, status, verdict, model_verdict, must_have_readings_json,
  anti_patterns_json, reason, prompt_version_id, role_brain_version_id, profile_snapshot_id,
  projection_version) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031481',
  'judged', 'strong', 'strong', '[]'::jsonb, '[]'::jsonb, 'Meets every must-have.',
  (select prompt.id from app.ai_prompt_versions as prompt limit 1),
  '00000000-0000-4000-8000-000000031381', '00000000-0000-4000-8000-000000031421', 1)$$,
  '23514', null, 'a strong verdict with no must-have read as met is refused');
select lives_ok($$insert into app.autonomous_sourcing_judgements (role_id, result_id,
  cycle_id, batch_id, attempt, status, verdict, model_verdict, must_have_readings_json,
  anti_patterns_json, reason, prompt_version_id, role_brain_version_id, profile_snapshot_id,
  projection_version) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031431', '00000000-0000-4000-8000-000000031481', 2,
  'judged', 'strong', 'strong',
  '[{"stableKey": "must_have:1", "modelReading": "met", "reading": "met", "evidence": "Fixture excerpt"}]'::jsonb,
  '[]'::jsonb, 'Meets every must-have.',
  (select prompt.id from app.ai_prompt_versions as prompt limit 1),
  '00000000-0000-4000-8000-000000031381', '00000000-0000-4000-8000-000000031421', 1)$$,
  'a judged result with its readings, both verdicts, snapshot and reason is stored');
select throws_ok($$insert into app.autonomous_sourcing_review_decisions (role_id, result_id,
  person_id, cycle_id, decision, decided_by_member_id, judgement_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031411', '00000000-0000-4000-8000-000000031431',
  'rejected', '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031495')$$, '23514',
  'new row for relation "autonomous_sourcing_review_decisions" violates check constraint "autonomous_sourcing_review_decisions_reject_reason_check"',
  'a rejection needs a quick pick or a note');
select throws_ok($$insert into app.autonomous_sourcing_review_decisions (role_id, result_id,
  person_id, cycle_id, decision, quick_picks, decided_by_member_id, judgement_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031411', '00000000-0000-4000-8000-000000031431',
  'rejected', array['too_old'], '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031495')$$, '23514',
  'new row for relation "autonomous_sourcing_review_decisions" violates check constraint "autonomous_sourcing_review_decisions_picks_check"',
  'a quick pick outside the closed list is refused');
select throws_ok($$insert into app.autonomous_sourcing_review_decisions (role_id, result_id,
  person_id, cycle_id, decision, note, decided_by_member_id, judgement_id, candidacy_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031411', '00000000-0000-4000-8000-000000031431',
  'approved', pg_catalog.repeat('x', 2001), '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031495', gen_random_uuid())$$,
  '23514',
  'new row for relation "autonomous_sourcing_review_decisions" violates check constraint "autonomous_sourcing_review_decisions_note_check"',
  'a decision note is at most 2000 characters');
select throws_ok($$insert into app.autonomous_sourcing_review_decisions (role_id, result_id,
  person_id, cycle_id, decision, quick_picks, supersedes_decision_id, decided_by_member_id,
  judgement_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031412', '00000000-0000-4000-8000-000000031431',
  'rejected', array['wrong_level'], '00000000-0000-4000-8000-000000031491',
  '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031495')$$, '23503',
  'insert or update on table "autonomous_sourcing_review_decisions" violates foreign key constraint "autonomous_sourcing_review_decisions_result_person_fkey"',
  'a decision names the person its result found');
select lives_ok(pg_catalog.format($$insert into app.autonomous_sourcing_review_decisions (id,
  role_id, result_id, person_id, cycle_id, decision, supersedes_decision_id,
  decided_by_member_id, judgement_id, candidacy_id) values (
  '00000000-0000-4000-8000-000000031492', '00000000-0000-4000-8000-000000031331',
  '00000000-0000-4000-8000-000000031471', '00000000-0000-4000-8000-000000031411',
  '00000000-0000-4000-8000-000000031431', 'approved',
  '00000000-0000-4000-8000-000000031491', '00000000-0000-4000-8000-000000031311',
  '00000000-0000-4000-8000-000000031495', %L)$$, :'fixture_candidacy'),
  'an approval needs no reason and can supersede an earlier decision');
select throws_ok(pg_catalog.format($$insert into app.autonomous_sourcing_review_decisions (role_id,
  result_id, person_id, cycle_id, decision, supersedes_decision_id, decided_by_member_id,
  judgement_id, candidacy_id) values (
  '00000000-0000-4000-8000-000000031331', '00000000-0000-4000-8000-000000031471',
  '00000000-0000-4000-8000-000000031411', '00000000-0000-4000-8000-000000031431',
  'approved', '00000000-0000-4000-8000-000000031491',
  '00000000-0000-4000-8000-000000031311', '00000000-0000-4000-8000-000000031495', %L)$$,
  :'fixture_candidacy'), '23505', null, 'a decision is superseded at most once');
select throws_ok($$update app.autonomous_sourcing_policy_versions set cycle_cap_micro_usd = 1$$,
  '55000', null, 'a policy version cannot be updated');
select throws_ok($$delete from app.autonomous_sourcing_policy_versions$$, '55000', null,
  'a policy version cannot be deleted');
select throws_ok($$update app.autonomous_sourcing_persona_versions set rationale = 'x'$$,
  '55000', null, 'a persona version cannot be updated');
select throws_ok($$delete from app.autonomous_sourcing_persona_versions$$, '55000', null,
  'a persona version cannot be deleted');
select throws_ok($$update app.autonomous_sourcing_review_decisions set note = 'x'$$,
  '55000', null, 'a review decision cannot be updated');
select throws_ok($$delete from app.autonomous_sourcing_review_decisions$$, '55000', null,
  'a review decision cannot be deleted');
select throws_ok($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company,
  companies_per_cycle) values (2, 'operator', 1, 1, 1, 1)$$, '23514', null,
  'an operator policy version names the operator who made it');
select throws_ok($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company,
  companies_per_cycle) values (1, 'migration', 1, 1, 1, 1)$$, '23505', null,
  'a policy version number is used once');

-- More than 500 qualifying Roles are cut off and reported as truncated.
insert into app.roles (company_id, title, status, time_zone, activated_at, created_by_member_id)
select '00000000-0000-4000-8000-000000031321', 'Bulk Role ' || bulk.n, 'active',
  'America/Toronto', pg_catalog.now(), '00000000-0000-4000-8000-000000031311'
from pg_catalog.generate_series(1, 501) as bulk(n);
set local role provena_web;
select is((select home.truncated::text || ':' || pg_catalog.jsonb_array_length(home.roles_json)::text
  from private.load_autonomous_sourcing_home('00000000-0000-4000-8000-000000031311',
    '00000000-0000-4000-8000-000000031301') as home),
  'true:500', 'the home lists at most 500 Roles and says when it cut the list');

select * from finish();
rollback;
