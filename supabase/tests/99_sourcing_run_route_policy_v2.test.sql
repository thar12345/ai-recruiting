-- PRO-210: immutable route policies pinned per Run, a 10-row route minimum
-- for new Runs, a released cohort's cohort-only count and its frozen cause,
-- and the past-role recently-left person template. Synthetic data only; no
-- provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913180000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the route policy revision preserves the runtime compatibility floor'
);

select results_eq(
  $$
    select id, schema_version, minimum_route_limit,
      cohort_probe_milli_credits_per_route, cohort_only_person_probe,
      recently_left_title_scope, activated_at is not null, retired_at is null
    from app.sourcing_run_route_policies
    order by id
  $$,
  $$
    values
      ('sourcing-run-routes-2026-09-12-v1'::text, 1, 25, 30::bigint, false,
       'current'::text, true, false),
      ('sourcing-run-routes-2026-09-13-v2'::text, 1, 10, 60::bigint, true,
       'past'::text, true, true)
  $$,
  'V1 is retired with the 25-row rules and V2 is the one active policy'
);

select ok(
  (select relrowsecurity from pg_catalog.pg_class
    where oid = 'app.sourcing_run_route_policies'::regclass)
  and pg_catalog.has_table_privilege('provena_backup',
    'app.sourcing_run_route_policies', 'SELECT')
  and not exists (
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(caller.role_name,
      'app.sourcing_run_route_policies', 'SELECT,INSERT,UPDATE,DELETE')
  ),
  'route policies are RLS-protected evidence readable only by backup'
);

select throws_ok(
  $$update app.sourcing_run_route_policies set minimum_route_limit = 5
    where id = 'sourcing-run-routes-2026-09-13-v2'$$,
  '55000',
  'Sourcing Run route policies are immutable.',
  'a policy rule cannot be rewritten'
);
select throws_ok(
  $$delete from app.sourcing_run_route_policies
    where id = 'sourcing-run-routes-2026-09-12-v1'$$,
  '55000',
  'Sourcing Run route policies are immutable.',
  'a policy cannot be deleted'
);
select throws_ok(
  $$insert into app.sourcing_run_route_policies (id, schema_version,
      minimum_route_limit, cohort_probe_milli_credits_per_route,
      cohort_only_person_probe, recently_left_title_scope, activated_at)
    values ('sourcing-run-routes-2026-09-14-v3', 1, 10, 60, true, 'past',
      pg_catalog.transaction_timestamp())$$,
  '23505',
  null,
  'a second active policy is refused'
);

select ok(
  (select column_row.column_default like '%sourcing-run-routes-2026-09-12-v1%'
     and column_row.is_nullable = 'NO'
   from information_schema.columns column_row
   where column_row.table_schema = 'app'
     and column_row.table_name = 'sourcing_run_jobs'
     and column_row.column_name = 'sourcing_run_route_policy_id')
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.protect_sourcing_run_job()'::regprocedure),
    'new.sourcing_run_route_policy_id') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure),
    'derive_sourcing_run_routes_with_minimum') > 0
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_run_jobs_company_cohort_probe_ceiling_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%240%'
  ),
  'a Run pins its route policy immutably, derives limits under it and pins both cohort counts'
);

-- The 25-row minimum planned every route at 25; a 10-row minimum follows the
-- shares. The three-argument form keeps its reviewed 25-row rule.
select is(
  private.allocate_sourcing_route_limits(100, array[35, 30, 15, 20],
    array[null, null, null, null]::integer[]),
  array[25, 25, 25, 25],
  'the reviewed three-argument allocation keeps its 25-row minimum'
);
select is(
  private.allocate_sourcing_route_limits(100, array[35, 30, 15, 20],
    array[null, null, null, null]::integer[], 10),
  array[35, 30, 15, 20],
  'a 10-row minimum plans four routes by their shares'
);
select is(
  private.allocate_sourcing_route_limits(500, array[40, 60],
    array[100, null]::integer[], 10),
  array[100, 400],
  'a ranked route is still capped at its relevance window'
);
select is(
  private.allocate_sourcing_route_limits(100, array[50, 50],
    array[null, null]::integer[], 0),
  null::integer[],
  'a non-positive minimum is refused'
);
select ok(
  private.sourcing_run_route_request_is_valid(pg_catalog.jsonb_build_object(
    'fields', '["crustdata_person_id"]'::jsonb, 'filters', '{}'::jsonb,
    'limit', 9, 'sorts', '[]'::jsonb)) is false,
  'a stored route request below ten rows is refused'
);

-- A recently-left cohort under a past-role policy matches every title include
-- against past roles and leaves exclusions and other fields alone.
select is(
  private.company_cohort_person_template(
    '{"fields":["a"],"filters":{"op":"and","conditions":[{"op":"or","conditions":[{"op":"and","conditions":[{"field":"basic_profile.location.state","type":"in","value":["New York"]},{"field":"experience.employment_details.current.title","type":"(.)","value":"software engineer"}]}]},{"field":"experience.employment_details.current.title","type":"(!)","value":"Director"},{"field":"experience.employment_details.current.title","type":"in","value":["Staff Engineer"]}]},"limit":25}'::jsonb,
    'recently_left', 'sourcing-run-routes-2026-09-13-v2'
  ),
  '{"fields":["a"],"filters":{"op":"and","conditions":[{"op":"or","conditions":[{"op":"and","conditions":[{"field":"basic_profile.location.state","type":"in","value":["New York"]},{"field":"experience.employment_details.past.title","type":"(.)","value":"software engineer"}]}]},{"field":"experience.employment_details.current.title","type":"(!)","value":"Director"},{"field":"experience.employment_details.past.title","type":"in","value":["Staff Engineer"]}]},"limit":25}'::jsonb,
  'title includes move to past roles; the exclusion keeps its current-title field'
);
select is(
  private.company_cohort_person_template(
    '{"filters":{"op":"and","conditions":[{"field":"experience.employment_details.current.title","type":"[.]","value":"engineer"}]}}'::jsonb,
    'recently_left', 'sourcing-run-routes-2026-09-12-v1'
  ),
  '{"filters":{"op":"and","conditions":[{"field":"experience.employment_details.current.title","type":"[.]","value":"engineer"}]}}'::jsonb,
  'a Run pinned to V1 keeps its current-title template'
);
select is(
  private.company_cohort_person_template(
    '{"filters":{"op":"and","conditions":[{"field":"experience.employment_details.current.title","type":"[.]","value":"engineer"}]}}'::jsonb,
    'current', 'sourcing-run-routes-2026-09-13-v2'
  ),
  '{"filters":{"op":"and","conditions":[{"field":"experience.employment_details.current.title","type":"[.]","value":"engineer"}]}}'::jsonb,
  'a current-employment cohort keeps its current-title template'
);
select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.settle_company_cohort_call(uuid,uuid,jsonb)'::regprocedure),
    'company_cohort_person_template') > 0,
  'cohort settlement freezes the person request from the policy template'
);

-- The cohort-only count is a scoped admission with its own probe row and a
-- closed cause on the frozen allocation.
select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid)',
      'private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid,text)'
    ]) signature(value)
    join pg_catalog.pg_proc function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege('provena_worker', signature.value, 'EXECUTE')
      and not pg_catalog.has_function_privilege('provena_web', signature.value, 'EXECUTE')
  ),
  2,
  'the narrowed and scoped person-pool admissions are hardened worker doors'
);
select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.allocate_sourcing_route_limits(integer,integer[],integer[],integer)',
      'private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text,integer)',
      'private.derive_sourcing_run_routes_with_minimum(integer,uuid,jsonb,integer,date,text,text,text)',
      'private.company_cohort_past_role_filter(jsonb)',
      'private.company_cohort_person_template(jsonb,text,text)',
      'private.protect_sourcing_run_route_policy()'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'provena_web','provena_worker','provena_backup','authenticated','anon'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name, signature.value, 'EXECUTE')
  )
  and not exists (
    select 1 from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and procedure_row.proname = 'pro_210_replace'
  ),
  'policy helpers are not callable doors and the patch helper is gone'
);
select is(
  private.admit_company_cohort_person_probe(gen_random_uuid(), 1, 0,
    gen_random_uuid(), gen_random_uuid(), 'whole_run'),
  '{"outcome":"stale","schemaVersion":1}'::jsonb,
  'an unknown probe scope is stale'
);
select is(
  private.admit_company_cohort_person_probe(gen_random_uuid(), 1, 0,
    gen_random_uuid(), gen_random_uuid(), 'cohort_only'),
  '{"outcome":"not_found","schemaVersion":1}'::jsonb,
  'a cohort-only count for an unknown Run is not found'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'app' and indexname = 'strategy_pool_probes_sourcing_route_key'
      and indexdef like '%sourcing_probe_scope%'
  )
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.guard_strategy_pool_probe()'::regprocedure), 'new.sourcing_probe_scope') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.allocate_sourcing_run_routes(uuid,bigint,uuid)'::regprocedure),
    'template_excludes_cohort') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.sourcing_run_route_allocation_json(uuid,bigint,integer)'::regprocedure),
    'emptyPoolCause') > 0,
  'a Run route counts each scope once, immutably, and its allocation reads the cause'
);
select ok(
  pg_catalog.pg_get_constraintdef((
    select constraint_row.oid from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.sourcing_run_route_allocations'::regclass
      and constraint_row.conname = 'sourcing_run_route_allocations_values_check'))
    like '%cohort_pool_below_minimum%',
  'an allocation cause must agree with its cohort-only count and route minimum'
);

select * from finish();
rollback;
