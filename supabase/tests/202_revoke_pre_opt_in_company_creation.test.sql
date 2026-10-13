-- PRO-400: the pre-opt-in creation door loses its web grant. Production web
-- runs a PRO-348 build that creates through
-- private.create_role_draft_with_company_policy_and_job_description, so the
-- 17-argument door it wraps is owner-only from here: a web session can no
-- longer create a Company without recording its training opt-in.
begin;

select plan(9);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261013070000'
    and revision.minimum_runtime_revision = '20261012204221'
    and revision.release_sha is null),
  'the revocation revision keeps the previous runtime floor');

select has_function('private', 'create_role_draft_with_company_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'the pre-opt-in door stays as the inner door the opt-in door calls');
select has_function('private', 'create_role_draft_with_company_policy_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'the creation door with the opt-in exists');

select ok(not exists (
  select 1
  from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role', 'authenticator',
    'supabase_auth_admin', 'provena_web', 'provena_worker', 'provena_backup']) as role_names(role_name)
  where pg_catalog.has_function_privilege(role_names.role_name,
    'private.create_role_draft_with_company_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE')),
  'no runtime role can execute the pre-opt-in door');
select ok((select function_row.proowner = 'provena_migrator'::pg_catalog.regrole and function_row.prosecdef
  from pg_catalog.pg_proc as function_row
  where function_row.oid = pg_catalog.to_regprocedure(
    'private.create_role_draft_with_company_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)')),
  'the pre-opt-in door stays a migrator-owned definer, so the opt-in door can still call it');
select function_privs_are('private', 'create_role_draft_with_company_policy_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can still create with the opt-in');
select function_privs_are('private', 'preflight_create_role_draft_with_company',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can still preflight an inline Company');

grant provena_web to postgres with inherit false, set true;
set local role provena_web;
select throws_ok(
  $legacy$
    select * from private.create_role_draft_with_company_and_job_description(
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'new', null, 'Pre Opt In Co', null,
      'Pre Opt In Role', null, null, 'none', null, null, null, null, 3::smallint,
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())
  $legacy$,
  '42501', null, 'the web runtime is refused at the pre-opt-in door before any row is written');
select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), 'new', null, 'Pre Opt In Co', null, 'allowed',
    'Pre Opt In Role', null, null, 'none', null, null, null, null, 3::smallint,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as created),
  'actor_forbidden', 'the opt-in door still answers the web runtime');
reset role;

select * from finish();
rollback;
