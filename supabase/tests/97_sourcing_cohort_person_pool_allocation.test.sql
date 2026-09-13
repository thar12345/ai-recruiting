-- PRO-203: a resolved company cohort's narrowed person request is counted
-- before any person Search, and one frozen allocation per Run generation moves
-- the share of a cohort that matched no company, or too few people, to the
-- other routes. Doors, the pure distribution rule and route-aware patches.
-- Synthetic data only; no provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913150000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the cohort allocation revision preserves the runtime compatibility floor'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'sourcing_run_route_allocations'
      and relation.relkind = 'r' and relation.relrowsecurity
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(
      caller.role_name, 'app.sourcing_run_route_allocations',
      'SELECT,INSERT,UPDATE,DELETE'
    )
  )
  and pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_route_allocations', 'SELECT'
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.sourcing_run_route_allocations'::regclass
      and trigger_row.tgname = 'sourcing_run_route_allocations_immutable'
  ),
  'route allocations are immutable, RLS-protected evidence readable only by backup'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid)',
      'private.allocate_sourcing_run_routes(uuid,bigint,uuid)'
    ]) signature(value)
    join pg_catalog.pg_proc function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_worker', signature.value, 'EXECUTE'
      )
      and not pg_catalog.has_function_privilege(
        'provena_web', signature.value, 'EXECUTE'
      )
  ),
  2,
  'person-pool admission and route allocation are hardened worker doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.sourcing_run_route_is_released(uuid,bigint,integer)',
      'private.sourcing_run_released_route_count(uuid,bigint)',
      'private.sourcing_run_route_allocation_json(uuid,bigint,integer)',
      'private.distribute_released_route_rows(integer,integer[],integer[])',
      'private.protect_sourcing_run_route_allocations()'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'provena_web','provena_worker','provena_backup','authenticated','anon'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name, signature.value, 'EXECUTE'
    )
  )
  and not exists (
    select 1 from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and procedure_row.proname = 'pro_203_patch_function'
  ),
  'allocation helpers are not callable doors and the patch helper is gone'
);

-- Released rows go by highest share per row received, ties to the earlier
-- route, never past a route's capacity.
select is(
  private.distribute_released_route_rows(30, array[40, 30, 30], array[470, 470, 0]),
  array[17, 13, 0],
  'a released share splits by share among routes with capacity'
);
select is(
  private.distribute_released_route_rows(30, array[70, 30], array[5, 470]),
  array[5, 25],
  'a route at its capacity passes the remaining rows on'
);
select is(
  private.distribute_released_route_rows(30, array[50, 50], array[0, 0]),
  array[0, 0],
  'rows no route can take stay unabsorbed'
);
select is(
  private.distribute_released_route_rows(1, array[50, 50], array[10, 10]),
  array[1, 0],
  'an equal quotient goes to the earlier route'
);
select is(
  private.distribute_released_route_rows(0, array[100], array[500]),
  array[0],
  'nothing released moves nothing'
);
select is(
  private.distribute_released_route_rows(5, array[60, 40], array[500]),
  null::integer[],
  'mismatched shares and capacities are refused'
);

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_constraintdef((
    select constraint_row.oid from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.strategy_pool_probes'::regclass
      and constraint_row.conname = 'strategy_pool_probes_subject_check')),
    'sourcing_run_id') > 0
  and exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'app' and indexname = 'strategy_pool_probes_sourcing_route_key'
  )
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.guard_strategy_pool_probe()'::regprocedure), 'new.sourcing_route_ordinal') > 0,
  'a pool probe may count one exact Run route, once per generation, immutably'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_run_jobs_company_cohort_probe_ceiling_check'
      -- PRO-210 route policy V2 pins a cohort-only count beside each
      -- narrowed count, so the four-route ceiling is 240 milli-credits.
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%240%'
  )
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.protect_sourcing_run_job()'::regprocedure),
    'new.company_cohort_probe_maximum_milli_credits') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure),
    'company_cohort_probe_maximum_milli_credits') > 0,
  'a Run pins its person-pool probe ceiling'
);

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'::regprocedure),
    'app.sourcing_run_route_allocations') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)'::regprocedure),
    'sourcing_run_released_route_count') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_run_route_retrieval(uuid,uuid,bigint,timestamp with time zone)'::regprocedure),
    'sourcing_run_route_is_released') > 0
  and (
    select pg_catalog.count(*) from pg_catalog.regexp_matches(
      pg_catalog.pg_get_functiondef('private.reconcile_sourcing_run(uuid,uuid)'::regprocedure),
      'sourcing_run_route_is_released', 'g')
  ) = 2
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)'::regprocedure),
    'sourcing_run_route_allocation_json') > 0,
  'reservation, retrieval finish, settlement, reconciliation and the route read are allocation-aware'
);

select is(
  private.admit_company_cohort_person_probe(null, 1, 0, gen_random_uuid(), gen_random_uuid()),
  '{"outcome":"stale","schemaVersion":1}'::jsonb,
  'an incomplete probe command is stale'
);
select is(
  private.admit_company_cohort_person_probe(gen_random_uuid(), 1, 0, gen_random_uuid(),
    gen_random_uuid()),
  '{"outcome":"not_found","schemaVersion":1}'::jsonb,
  'a probe for an unknown Run is not found'
);
select is(
  private.allocate_sourcing_run_routes(gen_random_uuid(), 1, gen_random_uuid()),
  '{"outcome":"not_found","schemaVersion":1}'::jsonb,
  'an allocation for an unknown Run is not found'
);

select * from finish();
rollback;
