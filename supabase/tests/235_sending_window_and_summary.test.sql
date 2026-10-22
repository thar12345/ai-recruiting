begin;
select plan(5);

select ok(exists(select 1 from app.schema_revisions
  where revision='20261022191504' and minimum_runtime_revision='20261021042258'),
  'sending correction records its additive schema revision');
select has_function('private','load_member_sending_facets_with_summary',
  array['uuid','uuid','uuid','uuid[]'],'the complete sending summary has a protected read door');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the web runtime can read complete sending summaries');
select ok(not exists(select 1 from (values
  ('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),
  ('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.load_member_sending_facets_with_summary(uuid,uuid,uuid,uuid[])','EXECUTE')),
  'no generic, worker or operator role can bypass the Member read');

grant provena_web to postgres with inherit false, set true;
set local role provena_web;
select is(private.load_member_sending_facets_with_summary(
  '19000000-0000-4000-8000-000000000001', '19000000-0000-4000-8000-000000000002',
  '19000000-0000-4000-8000-000000000003','{}'::uuid[])->>'outcome',
  'actor_forbidden','the complete summary retains the active actor guard');
reset role;
select * from finish();
rollback;
