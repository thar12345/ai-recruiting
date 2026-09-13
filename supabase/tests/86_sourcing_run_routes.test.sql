-- A5-22 multi-route Sourcing Runs: frozen route rows, route-aware Search
-- doors, TypeScript parity of route limits and hashes, and the historical
-- single-request doors. Synthetic data only; no provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912120100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the Sourcing Run routes revision preserves the runtime compatibility floor'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app' and relation.relname = 'sourcing_run_routes'
      and relation.relkind = 'r' and relation.relrowsecurity
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(
      caller.role_name, 'app.sourcing_run_routes', 'SELECT,INSERT,UPDATE,DELETE'
    )
  )
  and pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_routes', 'SELECT'
  )
  and not pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_routes', 'INSERT,UPDATE,DELETE'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'app' and tablename = 'sourcing_run_routes'
      and roles = array['provena_backup']::name[] and cmd = 'SELECT'
  ),
  'route rows are RLS-protected evidence readable only by backup'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
      'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid)',
      'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)',
      'private.load_sourcing_search_receipt(uuid,bigint,integer,uuid)',
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)',
      'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)',
      'private.load_sourcing_run_route_plan(uuid,bigint,uuid)',
      'private.reserve_sourcing_search_attempt(uuid,bigint,uuid)',
      'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid)',
      'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb)',
      'private.load_sourcing_search_receipt(uuid,bigint,uuid)',
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)'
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
  12,
  'route-aware worker doors and their historical signatures are hardened worker doors'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web', 'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  )
  and not pg_catalog.has_function_privilege(
    'provena_worker', 'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.sourcing_route_sort_wire(text)',
      'private.allocate_sourcing_route_limits(integer,integer[])',
      'private.sourcing_run_route_dispatch_request(jsonb,jsonb)',
      'private.sourcing_run_route_request_is_valid(jsonb)',
      'private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text)',
      'private.derive_sourcing_run_routes(uuid,jsonb,integer,date,text,text,text)',
      'private.freeze_sourcing_run_routes(uuid,uuid,jsonb)',
      'private.sourcing_run_selected_returned_count(uuid,bigint)',
      'private.settle_sourcing_run_route_retrieval(uuid,uuid,bigint,timestamptz)'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'provena_web','provena_worker','authenticated','anon'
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
      and procedure_row.proname = 'a5_22_patch_function'
  ),
  'only the Member route read is a web door and the patch helper is gone'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_provider_attempts_owner_number_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%route_ordinal, attempt_number%'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_profile_references_rank_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%(sourcing_run_id, route_ordinal, provider_rank)%'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_profile_references_run_person_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%(sourcing_run_id, person_id)%'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_replacement_authorizations_run_key'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%(sourcing_run_id, route_ordinal)%'
  )
  and exists (
    select 1 from pg_catalog.pg_indexes index_row
    where index_row.indexname = 'sourcing_search_receipts_selected_run_generation_key'
      and index_row.indexdef like '%(sourcing_run_id, generation, route_ordinal)%'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_receipt_rows_state_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%duplicate_across_routes%'
  ),
  'attempts, receipts, ranks and replacements are per route while a person stays unique per Run'
);

select results_eq(
  $$
    select private.allocate_sourcing_route_limits(vector.batch, vector.shares)
    from (values
      (1, 300, array[100]),
      (2, 300, array[60,40]),
      (3, 100, array[70,10,10,10]),
      (4, 100, array[40,30,20,10]),
      (5, 200, array[40,30,20,10]),
      (6, 101, array[34,33,33]),
      (7, 100, array[50,50]),
      (8, 120, array[55,45]),
      (9, 500, array[25,25,25,25]),
      (10, 99, array[25,25,25,25])
    ) vector(ordinal, batch, shares)
    order by vector.ordinal
  $$,
  $$
    values
      (array[300]), (array[180,120]), (array[25,25,25,25]),
      (array[25,25,25,25]), (array[78,58,39,25]), (array[35,33,33]),
      (array[50,50]), (array[66,54]), (array[125,125,125,125]),
      (null::integer[])
  $$,
  'route limits match allocateStrategyRouteLimits vector for vector'
);

-- Exactly the whole request and routes of the TypeScript parity vector in
-- packages/application/test/strategy-crustdata-routes.test.ts.
create function pg_temp.whole_request() returns jsonb
language sql immutable as $function$
  select '{"fields":["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools","metadata.updated_at","profile_ranking","basic_profile.normalized_title"],"filters":{"conditions":[{"conditions":[{"conditions":[{"field":"experience.employment_details.current.title","type":"in","value":["Senior Software Engineer","Software Engineer"]},{"field":"experience.employment_details.current.seniority_level","type":"=","value":"Senior"},{"conditions":[{"field":"experience.employment_details.current.function_category","type":"=","value":"Engineering"},{"field":"experience.employment_details.current.function_category","type":"=","value":"Research"}],"op":"or"}],"op":"and"},{"field":"experience.employment_details.current.title","type":"[.]","value":"Staff Software Engineer"}],"op":"or"},{"field":"basic_profile.location.state","type":"in","value":["Connecticut","New Jersey","New York"]},{"field":"experience.employment_details.current.title","type":"(!)","value":"Founder"},{"field":"years_of_experience_raw","type":"=>","value":5}],"op":"and"},"limit":100,"post_processing":{"exclude_profiles":["https://www.linkedin.com/in/synthetic-excluded-a","https://www.linkedin.com/in/synthetic-excluded-b"]},"sorts":[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]}'::jsonb
$function$;

create function pg_temp.named_routes() returns jsonb
language sql immutable as $function$
  select '{"routes":[{"childId":"senior_engineer","intent":"Core NYC ICs","kind":"filtered","share":70,"sort":"profile_updated"},{"childId":"staff_title","intent":"Staff engineers","kind":"filtered","share":30,"sort":"company_tenure"}],"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.derived(p_filters jsonb, p_batch integer) returns jsonb
language sql immutable as $function$
  select private.derive_sourcing_run_routes_from_filters(
    p_filters, pg_temp.whole_request() || pg_catalog.jsonb_build_object('limit', p_batch),
    p_batch, '2026-09-11'::date, '2025-11-01', 'strategy-crustdata-compiler-v3',
    'crust-person-search-2025-11-01.strategy-filters-v3'
  )
$function$;

select is(
  private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'apiVersion', '2025-11-01',
      'compilerId', 'strategy-crustdata-compiler-v3',
      'mappingContractId', 'crust-person-search-2025-11-01.strategy-filters-v3',
      'request', pg_temp.whole_request()
    )
  )),
  '54399f9f2ad8dbc44e9f6c2a59c896c25986ac98674e24ee2f3023e18d1b44d1',
  'the whole Run request hash matches the TypeScript request hash'
);

select results_eq(
  $$
    select (route.value ->> 'ordinal')::integer, route.value ->> 'childId',
      (route.value ->> 'limit')::integer, route.value ->> 'filterHash',
      route.value ->> 'requestHash',
      route.value #> '{request,sorts}',
      route.value -> 'request' ? 'post_processing'
    from pg_catalog.jsonb_array_elements(
      pg_temp.derived(pg_temp.named_routes(), 100)
    ) route(value)
    order by 1
  $$,
  $$
    values
      (0, 'senior_engineer'::text, 70,
        '205d9a81ce10e9b6c53f17ded018513f13829bad31659045ca6ced61f1baa7e9'::text,
        '05a74c40db8a05d66c2f0c726eea2c8eed291919f6ea5633a1c9fd480501a5f2'::text,
        private.sourcing_route_sort_wire('profile_updated'), false),
      (1, 'staff_title'::text, 30,
        '1ded40672e2a874d2e2ae11c65d8074505aa87761e8438e0b03ffbc4d5aeef3a'::text,
        'a8337a79f72dfa0a23a6dbf461af388e99530948bb5908d615e5633d29489da7'::text,
        private.sourcing_route_sort_wire('company_tenure'), false)
  $$,
  'derived route limits, filter hashes and dispatched request hashes match TypeScript'
);

select ok(
  (
    select pg_catalog.jsonb_array_length(derived) = 1
      and derived #>> '{0,requestHash}' = private.strategy_sha256(
        private.strategy_canonical_json(pg_catalog.jsonb_build_object(
          'apiVersion', '2025-11-01',
          'compilerId', 'strategy-crustdata-compiler-v3',
          'mappingContractId',
            'crust-person-search-2025-11-01.strategy-filters-v3',
          'request', pg_temp.whole_request() || '{"limit":300}'::jsonb
        ))
      )
      and (derived #>> '{0,limit}')::integer = 300
      and derived #> '{0,childId}' = 'null'::jsonb
      and derived #>> '{0,sort}' = 'profile_updated'
      and not (derived #> '{0,request}' ? 'post_processing')
    from (select pg_temp.derived('{"schemaVersion":3}'::jsonb, 300) derived) item
  ),
  'content without routes derives one whole-root route whose hash is the Run request hash'
);

select ok(
  pg_temp.derived(
    '{"routes":[{"childId":"a","intent":"A","kind":"filtered","share":100,"sort":"provider_id"}]}'::jsonb,
    100
  ) is null
  and pg_temp.derived(pg_temp.named_routes(), 49) is null
  and pg_temp.derived(
    '{"schemaVersion":3}'::jsonb,
    300
  ) is not null
  and private.derive_sourcing_run_routes_from_filters(
    '{"schemaVersion":3}'::jsonb,
    pg_catalog.jsonb_set(
      pg_temp.whole_request(), '{sorts}',
      private.sourcing_route_sort_wire('company_tenure')
    ),
    100, '2026-09-11'::date, '2025-11-01', 'strategy-crustdata-compiler-v3',
    'crust-person-search-2025-11-01.strategy-filters-v3'
  ) is null,
  'routes that do not partition the root, fit the batch or match the request order are refused'
);

select ok(
  private.sourcing_run_route_request_is_valid(
    pg_temp.derived(pg_temp.named_routes(), 100) #> '{1,request}'
  )
  and not private.sourcing_run_route_request_is_valid(
    pg_temp.whole_request()
  )
  -- The stored shape accepts the smallest minimum any route policy pins
  -- (PRO-210 V2: 10 rows); the pinned policy decides a Run's own minimum.
  and not private.sourcing_run_route_request_is_valid(
    (pg_temp.derived(pg_temp.named_routes(), 100) #> '{1,request}')
      || '{"limit":9}'::jsonb
  )
  and (
    select pg_catalog.bool_and(
      private.sourcing_request_profile_schema_version(pg_catalog.jsonb_set(
        pg_temp.whole_request(), '{sorts}', private.sourcing_route_sort_wire(sort.value)
      )) is not null
    )
    from pg_catalog.unnest(array[
      'provider_id', 'recently_changed_jobs', 'profile_updated', 'role_started',
      'company_tenure'
    ]) sort(value)
  )
  and private.sourcing_route_sort_wire('unsupported') is null
  and private.sourcing_run_route_dispatch_request(
    '{"limit":30}'::jsonb, pg_temp.whole_request()
  ) -> 'post_processing' = pg_temp.whole_request() -> 'post_processing',
  'route requests store no exclusions, keep the route minimum and dispatch with the Run exclusions'
);

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)'::regprocedure
    ),
    'route_id is not distinct from p_route_id'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.reconcile_sourcing_run(uuid,uuid)'::regprocedure
    ),
    'from app.sourcing_run_routes route_row'
  ) > 0
  -- A Run whose retrieval never started still reconciles as before routes.
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.reconcile_sourcing_run(uuid,uuid)'::regprocedure
    ),
    'from app.sourcing_provider_attempts started_attempt'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
    ),
    'private.freeze_sourcing_run_routes('
  ) > 0,
  'pool estimates, reconciliation and Run requests are route-aware'
);

select * from finish();
rollback;
