-- SND-09: the release worker's recovery, dispatch and terminal-settlement doors.
-- Catalogue and privilege assertions only. No provider is contacted and nothing sends.
begin;
select plan(12);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local role provena_migrator;

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260908060000' and minimum_runtime_revision = '20260908022000'),
  'recovery migration records the inherited runtime floor');

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260908061000' and minimum_runtime_revision = '20260908022000'),
  'terminal settlement migration records the inherited runtime floor');

select has_column(
  'app', 'provider_campaign_control_requests', 'dispatch_started_at',
  'the ordered control records the provider-dispatch boundary');

select ok(
  exists(select 1 from pg_catalog.pg_trigger
    where tgrelid = 'app.send_release_batches'::regclass
      and tgname = 'send_release_batches_connection_ready'
      and tgenabled = 'O' and not tgisinternal),
  'release admission has an enabled connection-readiness trigger');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_proc where oid in (
    'private.list_release_campaigns_page(integer,timestamp with time zone,uuid)'::regprocedure,
    'private.list_unfinished_release_batches_page(integer,timestamp with time zone,uuid)'::regprocedure,
    'private.mark_release_control_dispatched(uuid,uuid,bigint)'::regprocedure,
    'private.recover_pre_dispatch_release_control(uuid)'::regprocedure,
    'private.load_release_batch_payload(uuid)'::regprocedure,
    'private.recheck_release_before_dispatch(uuid)'::regprocedure,
    'private.settle_release_leads_add(uuid,uuid,bigint,uuid,bigint,text,text,text,uuid,text,boolean,jsonb,uuid)'::regprocedure,
    'private.settle_release_provider_failure(uuid,uuid,bigint,uuid,bigint,uuid,text,text)'::regprocedure)
    and proowner = 'provena_migrator'::regrole and prosecdef
    and proconfig = array['search_path=""']::text[]),
  8,
  'all release worker doors are migrator-owned empty-path definers');

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.list_release_campaigns_page(integer,timestamp with time zone,uuid)',
      'private.list_unfinished_release_batches_page(integer,timestamp with time zone,uuid)',
      'private.mark_release_control_dispatched(uuid,uuid,bigint)',
      'private.recover_pre_dispatch_release_control(uuid)',
      'private.load_release_batch_payload(uuid)',
      'private.recheck_release_before_dispatch(uuid)',
      'private.settle_release_leads_add(uuid,uuid,bigint,uuid,bigint,text,text,text,uuid,text,boolean,jsonb,uuid)',
      'private.settle_release_provider_failure(uuid,uuid,bigint,uuid,bigint,uuid,text,text)'
    ]) as target(signature)
    where pg_catalog.has_function_privilege('provena_worker', target.signature, 'EXECUTE')),
  8,
  'the worker can execute every release door');

select ok(
  not exists(
    select 1
    from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_backup']) as caller(name)
    cross join pg_catalog.unnest(array[
      'private.list_release_campaigns_page(integer,timestamp with time zone,uuid)',
      'private.list_unfinished_release_batches_page(integer,timestamp with time zone,uuid)',
      'private.mark_release_control_dispatched(uuid,uuid,bigint)',
      'private.recover_pre_dispatch_release_control(uuid)',
      'private.load_release_batch_payload(uuid)',
      'private.recheck_release_before_dispatch(uuid)',
      'private.settle_release_leads_add(uuid,uuid,bigint,uuid,bigint,text,text,text,uuid,text,boolean,jsonb,uuid)',
      'private.settle_release_provider_failure(uuid,uuid,bigint,uuid,bigint,uuid,text,text)'
    ]) as target(signature)
    where pg_catalog.has_function_privilege(caller.name, target.signature, 'EXECUTE')),
  'no web, API, backup or implicit role can execute a release door');

select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.guard_release_batch_connection_ready()', 'EXECUTE'),
  'the trigger helper has no direct worker door');

select ok(
  pg_catalog.pg_get_function_result('private.load_release_batch_payload(uuid)'::regprocedure)
    like '%request_hash text%',
  'the frozen payload projects the database-authored request hash');

select is(
  (select provolatile from pg_catalog.pg_proc
    where oid = 'private.settle_release_provider_failure(uuid,uuid,bigint,uuid,bigint,uuid,text,text)'::regprocedure),
  'v'::"char",
  'terminal provider settlement is volatile');

select ok(
  pg_catalog.pg_get_functiondef(
    'private.settle_release_provider_failure(uuid,uuid,bigint,uuid,bigint,uuid,text,text)'::regprocedure
  ) ~ $regexp$p_kind not in \('conflict', 'invalid_request', 'permanent',\s+'unauthorized', 'unknown'\)$regexp$,
  'terminal settlement accepts every definite non-retryable provider kind');

select throws_ok(
  $$select private.settle_release_provider_failure(null,null,null,null,null,null,'permanent','provider_disabled')$$,
  '22023', 'Release provider failure input is invalid.',
  'terminal settlement rejects an incomplete fence before writing');

select * from finish();
rollback;
