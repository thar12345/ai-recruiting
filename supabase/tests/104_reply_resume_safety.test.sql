begin;
select plan(4);
set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
  where revision='20260914030000' and minimum_runtime_revision='20260908022000'),
  'reply/Resume repair retains the existing runtime compatibility floor');
select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'private.enrollment_resume_reply_stop_cause(uuid)',
    'private.queue_reply_stop_after_resume(uuid,boolean)']) target(signature)
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role',
    'authenticator','supabase_auth_admin','provena_web','provena_worker','provena_backup']) caller(name)
  where pg_catalog.has_function_privilege(caller.name,target.signature,'EXECUTE')),
  'reply compensation helpers cannot be invoked outside protected command composition');
select is((select count(*)::integer from pg_catalog.pg_proc
  where oid in ('private.enrollment_resume_reply_stop_cause(uuid)'::regprocedure,
    'private.queue_reply_stop_after_resume(uuid,boolean)'::regprocedure)
    and proowner='provena_migrator'::regrole and prosecdef
    and proconfig=array['search_path=""']::text[]),2,
  'reply helpers are migrator-owned empty-path security definers');
select ok(pg_catalog.has_function_privilege('provena_worker',
  'private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
  'private.claim_enrollment_control_request(uuid,text,uuid,uuid,integer)','EXECUTE'),
  'the repaired provider control claim retains its worker-only authority');

select * from finish();
rollback;
