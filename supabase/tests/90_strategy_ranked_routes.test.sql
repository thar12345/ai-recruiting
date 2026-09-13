-- A5-23 ranked retrieval routes: the Filters V3 ranked route contract with
-- TypeScript checksum and rendering parity, bounded route-limit allocation,
-- ranked Run route derivation parity, the exact ranked Search request, and the
-- retrieval-fit evidence columns and doors. Synthetic data only; no provider.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  (
    select pg_catalog.count(*) = 2
    from app.schema_revisions
    where revision in ('20260912140000', '20260912140100')
      and minimum_runtime_revision = '20260908022000'
  ),
  'the ranked route revisions preserve the runtime compatibility floor'
);

-- Exactly the content checked by the ranked parity vector in
-- packages/domain/test/strategy-routes.test.ts.
create function pg_temp.ranked_filters() returns jsonb
language sql immutable as $function$
  select '{"hardConstraints":[{"field":"person_region","id":"nyc_region","kind":"set","polarity":"include","values":["New York"]}],"root":{"children":[{"field":"current_title","id":"core_ic","kind":"set","polarity":"include","values":["Software Engineer"]},{"children":[{"field":"current_title","id":"mover_title","kind":"set","polarity":"include","values":["Backend Engineer"]},{"field":"recently_changed_jobs","id":"mover_signal","kind":"boolean","value":true}],"id":"active_movers","kind":"all"}],"id":"root","kind":"any"},"routes":[{"childId":"core_ic","intent":"Core NYC ICs","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"Backend engineer distributed systems","share":40}],"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.ranked_criteria() returns jsonb
language sql immutable as $function$
  select '{"items":[{"description":"Builds production systems.","effect":"positive","hardConstraintFilterIds":[],"id":"systems","label":"Systems","magnitude":2,"ordinal":0,"weightLabel":"medium"},{"description":"The Role is based in the New York area.","effect":"hard_exclude","hardConstraintFilterIds":["nyc_region"],"id":"nyc_area","label":"New York area","magnitude":null,"ordinal":1,"weightLabel":null}],"schemaVersion":1}'::jsonb
$function$;

create function pg_temp.with_ranked(p_route jsonb) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_set(pg_temp.ranked_filters(), '{routes,1}', p_route)
$function$;

select ok(
  private.strategy_filters_v3_is_valid(pg_temp.ranked_filters())
  and private.strategy_criteria_v3_is_valid(
    pg_temp.ranked_criteria(), pg_temp.ranked_filters()
  )
  and private.strategy_supported_content_is_valid(
    pg_temp.ranked_filters(), pg_temp.ranked_criteria(), 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v3'
  ),
  'a ranked route beside a filtered route validates under the exact V3 pair'
);

select is(
  private.strategy_content_checksum(
    pg_temp.ranked_filters(), pg_temp.ranked_criteria()
  ),
  'd38f60943db1460650209b92b81cbbceec1839605bd4aee0d61bd6caeb47c38c',
  'the ranked V3 content checksum matches the TypeScript canonical checksum'
);

select is(
  private.render_strategy_filters_v1(pg_temp.ranked_filters()),
  'Targeting: (current title is any of "Software Engineer" OR (current title is any of "Backend Engineer" AND recently changed jobs))'
    || E'\nHard constraint: region is any of "New York"'
    || E'\nRoute: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch'
    || E'\nRoute: "Backend movers" ranks active_movers by relevance to "Backend engineer distributed systems" for 40% of the batch',
  'the stored ranked rendering matches the TypeScript renderer byte for byte'
);

select results_eq(
  $$
    select private.strategy_filters_v3_is_valid(pg_temp.with_ranked(candidate.route))
    from (values
      (1, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"Backend engineer distributed systems","share":40,"sort":"profile_updated"}'::jsonb),
      (2, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","share":40}'::jsonb),
      (3, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"Engineer","share":40}'::jsonb),
      (4, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"engineer | \"staff\"","share":40}'::jsonb),
      (5, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"Backend  engineer","share":40}'::jsonb),
      (6, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":" Backend engineer","share":40}'::jsonb),
      (7, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"Ingénieur backend","share":40}'::jsonb),
      (8, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":"C++ and Node.js backend","share":40}'::jsonb),
      (9, '{"childId":"active_movers","intent":"Backend movers","kind":"ranked","query":123,"share":40}'::jsonb),
      (10, '{"childId":"active_movers","intent":"Backend movers","kind":"semantic","query":"Backend engineer","share":40}'::jsonb)
    ) candidate(ordinal, route)
    order by candidate.ordinal
  $$,
  $$
    values (false), (false), (false), (false), (false), (false), (false),
      (true), (false), (false)
  $$,
  'a ranked route carries exactly one canonical plain query and no sort'
);

select results_eq(
  $$
    select private.strategy_ranked_route_query_is_valid(vector.query)
    from (values
      (1, 'Backend engineer'),
      (2, 'Staff Software Engineer backend distributed systems'),
      (3, 'backend'),
      (4, pg_catalog.repeat('a', 199) || ' b'),
      (5, (
        select pg_catalog.string_agg('word' || word.value::text, ' ')
        from pg_catalog.generate_series(1, 24) word(value)
      )),
      (6, (
        select pg_catalog.string_agg('word' || word.value::text, ' ')
        from pg_catalog.generate_series(1, 25) word(value)
      )),
      (7, 'engineer (staff)'),
      (8, null::text)
    ) vector(ordinal, query)
    order by vector.ordinal
  $$,
  $$ values (true), (true), (false), (false), (true), (false), (false), (false) $$,
  'ranked queries mirror the TypeScript word, length and character rules'
);

select results_eq(
  $$
    select private.allocate_sourcing_route_limits(
      vector.batch, vector.shares, vector.maximums
    )
    from (values
      (1, 300, array[60,40], array[null,null]::integer[]),
      (2, 500, array[60,40], array[null,100]),
      (3, 100, array[90,10], array[100,null]),
      (4, 200, array[50,50], array[100,null]),
      (5, 500, array[40,30,30], array[100,null,100]),
      (6, 100, array[100], array[100]),
      (7, 300, array[50,50], array[100,100]),
      (8, 200, array[100], array[100]),
      (9, 100, array[40,30,20,10], array[null,null,null,null]::integer[])
    ) vector(ordinal, batch, shares, maximums)
    order by vector.ordinal
  $$,
  $$
    values
      (array[180,120]), (array[400,100]), (array[75,25]), (array[100,100]),
      (array[100,300,100]), (array[100]), (null::integer[]), (null::integer[]),
      (array[25,25,25,25])
  $$,
  'bounded route limits match allocateStrategyRouteLimits vector for vector'
);

-- Exactly the whole request and ranked routes of the TypeScript parity vector
-- in packages/application/test/strategy-crustdata-routes.test.ts.
create function pg_temp.whole_request() returns jsonb
language sql immutable as $function$
  select '{"fields":["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools","metadata.updated_at","profile_ranking","basic_profile.normalized_title"],"filters":{"conditions":[{"conditions":[{"conditions":[{"field":"experience.employment_details.current.title","type":"in","value":["Senior Software Engineer","Software Engineer"]},{"field":"experience.employment_details.current.seniority_level","type":"=","value":"Senior"},{"conditions":[{"field":"experience.employment_details.current.function_category","type":"=","value":"Engineering"},{"field":"experience.employment_details.current.function_category","type":"=","value":"Research"}],"op":"or"}],"op":"and"},{"field":"experience.employment_details.current.title","type":"[.]","value":"Staff Software Engineer"}],"op":"or"},{"field":"basic_profile.location.state","type":"in","value":["Connecticut","New Jersey","New York"]},{"field":"experience.employment_details.current.title","type":"(!)","value":"Founder"},{"field":"years_of_experience_raw","type":"=>","value":5}],"op":"and"},"limit":500,"post_processing":{"exclude_profiles":["https://www.linkedin.com/in/synthetic-excluded-a","https://www.linkedin.com/in/synthetic-excluded-b"]},"sorts":[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]}'::jsonb
$function$;

create function pg_temp.ranked_routes() returns jsonb
language sql immutable as $function$
  select '{"routes":[{"childId":"senior_engineer","intent":"Core NYC ICs","kind":"filtered","share":70,"sort":"profile_updated"},{"childId":"staff_title","intent":"Staff backend engineers","kind":"ranked","query":"Staff Software Engineer backend distributed systems","share":30}],"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.derived(p_filters jsonb, p_batch integer) returns jsonb
language sql immutable as $function$
  select private.derive_sourcing_run_routes_from_filters(
    p_filters, pg_temp.whole_request() || pg_catalog.jsonb_build_object('limit', p_batch),
    p_batch, '2026-09-11'::date, '2025-11-01', 'strategy-crustdata-compiler-v3',
    'crust-person-search-2025-11-01.strategy-filters-v3'
  )
$function$;

select results_eq(
  $$
    select (route.value ->> 'ordinal')::integer, route.value ->> 'kind',
      (route.value ->> 'limit')::integer, route.value ->> 'filterHash',
      route.value -> 'sort', route.value -> 'query'
    from pg_catalog.jsonb_array_elements(
      pg_temp.derived(pg_temp.ranked_routes(), 500)
    ) route(value)
    order by 1
  $$,
  $$
    values
      (0, 'filtered'::text, 400,
        '205d9a81ce10e9b6c53f17ded018513f13829bad31659045ca6ced61f1baa7e9'::text,
        '"profile_updated"'::jsonb, 'null'::jsonb),
      (1, 'ranked'::text, 100,
        '1ded40672e2a874d2e2ae11c65d8074505aa87761e8438e0b03ffbc4d5aeef3a'::text,
        'null'::jsonb,
        '"Staff Software Engineer backend distributed systems"'::jsonb)
  $$,
  'a ranked route is capped at the relevance window and keeps its filtered twin pool'
);

select ok(
  (
    select derived #>> '{1,requestHash}'
        = 'b16cb4c16a63b5442007ca13758905c921a64eebf8588911b386f3ea373d8609'
      and derived #> '{1,request}' = pg_catalog.jsonb_build_object(
        'fields', (pg_temp.whole_request() -> 'fields') || '["fit"]'::jsonb,
        'filters', derived #> '{1,request,filters}',
        'limit', 100,
        'mode', 'exact',
        'search', '{"mode":"hybrid","query":"Staff Software Engineer backend distributed systems"}'::jsonb
      )
      and not (derived #> '{1,request}' ? 'sorts')
      and not (derived #> '{1,request}' ? 'post_processing')
      and private.sourcing_run_route_request_is_valid(derived #> '{1,request}')
      and private.sourcing_run_route_request_is_valid(derived #> '{0,request}')
    from (select pg_temp.derived(pg_temp.ranked_routes(), 500) derived) item
  ),
  'the ranked route request and dispatched hash match TypeScript exactly'
);

select ok(
  pg_temp.derived(
    '{"routes":[{"childId":"senior_engineer","intent":"Core","kind":"ranked","query":"Senior Software Engineer New York","share":50},{"childId":"staff_title","intent":"Staff","kind":"ranked","query":"Staff Software Engineer backend","share":50}]}'::jsonb,
    300
  ) is null,
  'a batch the ranked routes cannot hold within the window derives no routes'
);

create function pg_temp.ranked_request() returns jsonb
language sql immutable as $function$
  select pg_temp.derived(pg_temp.ranked_routes(), 500) #> '{1,request}'
$function$;

select results_eq(
  $$
    select private.sourcing_ranked_request_is_valid(candidate.request, 25)
    from (values
      (1, pg_temp.ranked_request()),
      (2, pg_temp.ranked_request() || '{"limit":101}'::jsonb),
      (3, pg_temp.ranked_request() || '{"limit":24}'::jsonb),
      (4, pg_temp.ranked_request() || '{"mode":"managed"}'::jsonb),
      (5, pg_temp.ranked_request() || '{"search":{"mode":"semantic","query":"Staff Software Engineer"}}'::jsonb),
      (6, pg_temp.ranked_request() || pg_catalog.jsonb_build_object('sorts', private.sourcing_route_sort_wire('profile_updated'))),
      (7, pg_temp.ranked_request() || pg_catalog.jsonb_build_object('fields', pg_temp.whole_request() -> 'fields')),
      (8, pg_temp.ranked_request() || pg_catalog.jsonb_build_object('post_processing', pg_temp.whole_request() -> 'post_processing')),
      (9, pg_temp.ranked_request() || '{"search":{"mode":"hybrid","query":"engineer (staff)"}}'::jsonb)
    ) candidate(ordinal, request)
    order by candidate.ordinal
  $$,
  $$ values (true), (false), (false), (false), (false), (false), (false), (true), (false) $$,
  'a ranked Search is exact-pool hybrid with fit, no sort and at most 100 rows'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_run_routes_values_check'
      -- PRO-210 route policy V2 lowers the route row floor to 10.
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like
        '%ranked%requested_limit >= 10%requested_limit <= 100%'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_receipt_rows_retrieval_fit_check'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_search_profile_references_retrieval_fit_check'
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgname = 'sourcing_search_receipt_rows_retrieval_fit_immutable'
      and trigger_row.tgrelid = 'app.sourcing_search_receipt_rows'::pg_catalog.regclass
  )
  and (
    select attribute.attnotnull
    from pg_catalog.pg_attribute attribute
    where attribute.attrelid = 'app.sourcing_run_routes'::pg_catalog.regclass
      and attribute.attname = 'sort'
  ) = false,
  'route kind, ranked limits and retained retrieval fit are enforced by the schema'
);

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.sourcing_search_settlement_valid(jsonb)'::regprocedure
    ),
    'array[''identity'',''inputOrdinal'',''record'',''retrievalFit'']'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)'::regprocedure
    ),
    'profile_record->>''retrievalFit'''
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'::regprocedure
    ),
    'row_record.retrieval_fit'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)'::regprocedure
    ),
    '''retrievalFitCounts'''
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid)'::regprocedure
    ),
    'private.sourcing_evaluation_retrieval_json(work_record.id)'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.sourcing_scoring_manifest_v2_is_valid(jsonb,uuid)'::regprocedure
    ),
    '{evaluationInput,retrieval}'
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure
    ),
    '''retrievalFit'''
  ) > 0,
  'Search settlement, ingestion, route and results reads and the scorer carry retrieval fit'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.strategy_ranked_route_query_is_valid(text)',
      'private.sourcing_ranked_request_profile_schema_version(jsonb)',
      'private.sourcing_ranked_request_is_valid(jsonb,integer)',
      'private.allocate_sourcing_route_limits(integer,integer[],integer[])',
      'private.protect_sourcing_search_receipt_row_retrieval_fit()',
      'private.sourcing_evaluation_retrieval_json(uuid)'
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
      and procedure_row.proname = 'a5_23_patch_function'
  ),
  'ranked route helpers are not runtime doors and the patch helper is gone'
);

select * from finish();
rollback;
