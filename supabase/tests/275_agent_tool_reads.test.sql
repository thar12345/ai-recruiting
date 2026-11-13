-- PRO-571: the two web-only read doors behind the agent tool layer, on
-- synthetic Members and Companies.
begin;

select plan(24);

-- 1. The revision row. Nothing calls the doors yet, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113110000'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the agent tool reads revision keeps the previous runtime floor');

-- 2. The doors exist with exactly the signatures callers use.
select has_function('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'the Company identity by id door exists');
select has_function('private', 'load_acting_member',
  array['uuid', 'uuid'], 'the acting Member door exists');

-- 3. EXECUTE for the web runtime and for no other role.
select function_privs_are('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read a Company identity by id');
select function_privs_are('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read a Company identity by id');
select function_privs_are('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read a Company identity by id');
select function_privs_are('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read a Company identity by id');
select function_privs_are('private', 'load_company_identity_by_id',
  array['uuid', 'uuid', 'uuid'], 'provena_backup', array[]::text[],
  'the backup role cannot read a Company identity by id');
select function_privs_are('private', 'load_acting_member',
  array['uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read the acting Member');
select function_privs_are('private', 'load_acting_member',
  array['uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read the acting Member');
select function_privs_are('private', 'load_acting_member',
  array['uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read the acting Member');
select function_privs_are('private', 'load_acting_member',
  array['uuid', 'uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read the acting Member');
select function_privs_are('private', 'load_acting_member',
  array['uuid', 'uuid'], 'provena_backup', array[]::text[],
  'the backup role cannot read the acting Member');

-- 4. Fixtures. Auth users first, then app rows as the owner role.
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027501'),
  ('00000000-0000-4000-8000-000000027502'),
  ('00000000-0000-4000-8000-000000027503');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501',
   'tool-active@example.test', '  Tool Reader  ', 'active', null),
  ('00000000-0000-4000-8000-000000027512', '00000000-0000-4000-8000-000000027502',
   'tool-revoked@example.test', 'Tool Revoked', 'revoked', '2026-10-01 00:00:00+00'),
  ('00000000-0000-4000-8000-000000027513', '00000000-0000-4000-8000-000000027503',
   'tool-blank@example.test', '   ', 'active', null);
insert into app.companies (id, name, slug, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000027521', 'Tool Read Co', 'tool-read-co', 'active',
   '00000000-0000-4000-8000-000000027511', null),
  ('00000000-0000-4000-8000-000000027522', 'Tool Archived Co', 'tool-archived-co', 'archived',
   '00000000-0000-4000-8000-000000027511', '2026-10-01 00:00:00+00'),
  ('00000000-0000-4000-8000-000000027523', 'Tool Logo Co', 'tool-logo-co', 'active',
   '00000000-0000-4000-8000-000000027511', null);
insert into app.company_logos (company_id, media_type, content, byte_size, sha256, uploaded_by_member_id)
values ('00000000-0000-4000-8000-000000027523', 'image/png',
  '\x89504e470d0a1a0a0000000d49484452'::bytea, 16, pg_catalog.repeat('a', 64),
  '00000000-0000-4000-8000-000000027511');

-- 5. Company identity by id, as the web runtime.
set local role provena_web;
select is((select row_to_json(identity)::jsonb from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501',
    '00000000-0000-4000-8000-000000027521') as identity),
  '{"outcome":"loaded","company_id":"00000000-0000-4000-8000-000000027521","company_name":"Tool Read Co","company_slug":"tool-read-co","company_status":"active","primary_domain":null,"logo_version":null}'::jsonb,
  'an active Member reads an active Company by id with no logo version');
select is((select identity.logo_version from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501',
    '00000000-0000-4000-8000-000000027523') as identity),
  0::bigint, 'the identity carries the logo version when a logo was uploaded');
select is((select identity.outcome from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027512', '00000000-0000-4000-8000-000000027502',
    '00000000-0000-4000-8000-000000027521') as identity),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select identity.outcome from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027502',
    '00000000-0000-4000-8000-000000027521') as identity),
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is((select identity.outcome from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501',
    '00000000-0000-4000-8000-000000027522') as identity),
  'not_found', 'an archived Company is not found');
select is((select identity.outcome from private.load_company_identity_by_id(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501',
    '00000000-0000-4000-8000-000000027599') as identity),
  'not_found', 'an unknown Company id is not found');

-- 6. The acting Member, as the web runtime.
select is((select row_to_json(acting)::jsonb from private.load_acting_member(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027501') as acting),
  '{"outcome":"loaded","member_id":"00000000-0000-4000-8000-000000027511","display_name":"Tool Reader"}'::jsonb,
  'the acting Member loads with a trimmed display name');
select is((select acting.display_name from private.load_acting_member(
    '00000000-0000-4000-8000-000000027513', '00000000-0000-4000-8000-000000027503') as acting),
  null::text, 'a blank display name loads as null');
select is((select acting.outcome from private.load_acting_member(
    '00000000-0000-4000-8000-000000027512', '00000000-0000-4000-8000-000000027502') as acting),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select acting.outcome from private.load_acting_member(
    '00000000-0000-4000-8000-000000027511', '00000000-0000-4000-8000-000000027502') as acting),
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is((select acting.outcome from private.load_acting_member(
    '00000000-0000-4000-8000-000000027599', '00000000-0000-4000-8000-000000027501') as acting),
  'actor_forbidden', 'an unknown Member is forbidden');

set local role provena_migrator;
select * from finish();
rollback;
