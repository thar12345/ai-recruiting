-- PRO-153: protected non-dispatch settlement and successor ownership surface.
begin;
select plan(14);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_migrator;

select ok(exists(select 1 from app.schema_revisions
    where revision = '20260913170000'
      and minimum_runtime_revision = '20260908022000'),
  'the forward migration records the inherited runtime floor');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class
    where oid in ('app.sending_address_current_owners'::regclass,
      'app.send_release_not_dispatched_settlements'::regclass)
      and relrowsecurity), 2,
  'both new evidence tables are default-deny RLS tables');

select ok(not exists(
    select 1
    from pg_catalog.unnest(array['app.sending_address_current_owners',
      'app.send_release_not_dispatched_settlements']) as target(name)
    cross join pg_catalog.unnest(array['public','anon','authenticated','service_role',
      'provena_web','provena_worker']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name,target.name,'SELECT')
       or pg_catalog.has_table_privilege(caller.name,target.name,'INSERT')
       or pg_catalog.has_table_privilege(caller.name,target.name,'UPDATE')),
  'no runtime role reads or writes successor evidence directly');

select is((select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array['app.sending_address_current_owners',
      'app.send_release_not_dispatched_settlements']) as target(name)
    where pg_catalog.has_table_privilege('provena_backup',target.name,'SELECT')),
  2, 'backup can export both successor evidence tables');

select ok(pg_catalog.has_function_privilege('provena_worker',
    'private.settle_release_not_dispatched(uuid,uuid,bigint,uuid,bigint,uuid)',
    'EXECUTE'),
  'the settlement writer is worker-only');

select matches(pg_catalog.pg_get_functiondef(
    'private.release_members(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure),
  'private.release_members_pre_scoped',
  'the ordinary release command delegates through the scoped boundary');

select matches(pg_catalog.pg_get_functiondef(
    'private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure),
  'predecessorBatchMemberId',
  'the protected release implementation retains successor-aware behavior');

select ok(not exists(select 1
    from pg_catalog.unnest(array['public','anon','authenticated','service_role',
      'provena_web','provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.settle_release_not_dispatched(uuid,uuid,bigint,uuid,bigint,uuid)',
      'EXECUTE')),
  'no web, API, backup, or implicit role can settle non-dispatch');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
    where oid = 'private.settle_release_not_dispatched(uuid,uuid,bigint,uuid,bigint,uuid)'::regprocedure
      and proowner = 'provena_migrator'::regrole and prosecdef
      and proconfig = array['search_path=""']::text[] and provolatile = 'v'),
  1, 'the writer is a volatile migrator-owned empty-path definer');

select matches(pg_catalog.pg_get_functiondef(
    'private.settle_release_not_dispatched(uuid,uuid,bigint,uuid,bigint,uuid)'::regprocedure),
  'dispatch_started_at',
  'typed before-request non-dispatch refuses a control whose dispatch marker was set');

select matches(pg_catalog.pg_get_functiondef(
    'private.settle_release_not_dispatched(uuid,uuid,bigint,uuid,bigint,uuid)'::regprocedure),
  '''not_dispatched'', ''not_dispatched'', null',
  'the dedicated writer supplies only the closed typed non-dispatch resolution');

select ok(exists(select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.send_release_batch_members'::regclass
      and conname = 'send_release_batch_members_predecessor_key'
      and contype = 'u'),
  'one predecessor batch member can have at most one successor');

select ok(exists(select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.sending_address_ownership'::regclass
      and conname = 'sending_address_ownership_predecessor_key'
      and contype = 'u'),
  'one historical ownership claim can have at most one successor');

select throws_ok(
  $$select private.settle_release_not_dispatched(null,null,null,null,null,null)$$,
  '22023','Release not-dispatched settlement input is invalid.',
  'the writer refuses an incomplete fence before mutation');

select * from finish();
rollback;
