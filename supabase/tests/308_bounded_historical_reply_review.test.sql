begin;
select plan(5);

select ok(exists(select 1 from app.schema_revisions
  where revision='20261117094324' and minimum_runtime_revision='20261117030958'),
  'bounded historical review preserves the existing runtime floor');
select has_function('private','historical_reply_review_candidates',array['uuid'],
  'historical candidate reader keeps its signature');
select ok(not exists(
  select 1 from pg_catalog.unnest(array['anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker','provena_release_operator','provena_backup']) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.historical_reply_review_candidates(uuid)','EXECUTE')),
  'historical candidate evidence remains internal to protected doors');
select ok((select prosecdef and provolatile='s' and proconfig=array['search_path=""']
  from pg_catalog.pg_proc
  where oid='private.historical_reply_review_candidates(uuid)'::pg_catalog.regprocedure),
  'candidate evidence remains stable with a protected empty search path');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer
  from private.historical_reply_review_candidates(null)),0,
  'missing reply evidence never yields historical ownership');
reset role;

select * from finish();
rollback;
