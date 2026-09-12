-- A5-22 named retrieval routes inside Filters V3: validation, TypeScript
-- checksum and rendering parity, and unchanged content without routes.
-- Synthetic data only; no provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912100000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the Filters V3 routes revision preserves the runtime compatibility floor'
);

-- Exactly the content checked by the TypeScript parity vector in
-- packages/domain/test/strategy-routes.test.ts.
create function pg_temp.routed_filters() returns jsonb
language sql immutable as $function$
  select '{"hardConstraints":[{"field":"person_region","id":"nyc_region","kind":"set","polarity":"include","values":["New York"]}],"root":{"children":[{"field":"current_title","id":"core_ic","kind":"set","polarity":"include","values":["Software Engineer"]},{"children":[{"field":"current_title","id":"mover_title","kind":"set","polarity":"include","values":["Backend Engineer"]},{"field":"recently_changed_jobs","id":"mover_signal","kind":"boolean","value":true}],"id":"active_movers","kind":"all"}],"id":"root","kind":"any"},"routes":[{"childId":"core_ic","intent":"Core NYC ICs","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Active movers","kind":"filtered","share":40,"sort":"recently_changed_jobs"}],"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.routed_criteria() returns jsonb
language sql immutable as $function$
  select '{"items":[{"description":"Builds production systems.","effect":"positive","hardConstraintFilterIds":[],"id":"systems","label":"Systems","magnitude":2,"ordinal":0,"weightLabel":"medium"},{"description":"The Role is based in the New York area.","effect":"hard_exclude","hardConstraintFilterIds":["nyc_region"],"id":"nyc_area","label":"New York area","magnitude":null,"ordinal":1,"weightLabel":null}],"schemaVersion":1}'::jsonb
$function$;

create function pg_temp.with_routes(p_routes jsonb) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_set(pg_temp.routed_filters(), '{routes}', p_routes)
$function$;

select ok(
  private.strategy_filters_v3_is_valid(pg_temp.routed_filters())
  and private.strategy_criteria_v3_is_valid(
    pg_temp.routed_criteria(), pg_temp.routed_filters()
  )
  and private.strategy_supported_content_is_valid(
    pg_temp.routed_filters(), pg_temp.routed_criteria(), 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v3'
  ),
  'named routes over an any root validate under the exact V3 pair'
);

select ok(
  private.strategy_filters_v3_is_valid(pg_temp.routed_filters() - 'routes')
  and private.strategy_criteria_v3_is_valid(
    pg_temp.routed_criteria(), pg_temp.routed_filters() - 'routes'
  ),
  'the same content without routes remains valid'
);

select is(
  private.strategy_content_checksum(
    pg_temp.routed_filters(), pg_temp.routed_criteria()
  ),
  '7ab9a24893edd9152c81df8480ad312912dad2757d279585fee6534d95022d38',
  'the routed V3 content checksum matches the TypeScript canonical checksum'
);

select is(
  private.render_strategy_filters_v1(pg_temp.routed_filters()),
  'Targeting: (current title is any of "Software Engineer" OR (current title is any of "Backend Engineer" AND recently changed jobs))'
    || E'\nHard constraint: region is any of "New York"'
    || E'\nRoute: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch'
    || E'\nRoute: "Active movers" retrieves active_movers by recently_changed_jobs for 40% of the batch',
  'the stored routed rendering matches the TypeScript renderer byte for byte'
);

select is(
  private.render_strategy_filters_v1(pg_temp.routed_filters() - 'routes'),
  'Targeting: (current title is any of "Software Engineer" OR (current title is any of "Backend Engineer" AND recently changed jobs))'
    || E'\nHard constraint: region is any of "New York"',
  'content without routes renders exactly as before'
);

select results_eq(
  $$
    select private.strategy_filters_v3_is_valid(candidate.filters)
    from (values
      (1, pg_temp.with_routes('[]'::jsonb)),
      (2, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":30,"sort":"profile_updated"}]'::jsonb)),
      (3, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":95,"sort":"profile_updated"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":5,"sort":"profile_updated"}]'::jsonb)),
      (4, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":100,"sort":"profile_updated"}]'::jsonb)),
      (5, pg_temp.with_routes('[{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"profile_updated"},{"childId":"core_ic","intent":"Core","kind":"filtered","share":60,"sort":"profile_updated"}]'::jsonb)),
      (6, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":60,"sort":"salary"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"profile_updated"}]'::jsonb)),
      (7, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"ranked","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"profile_updated"}]'::jsonb)),
      (8, pg_temp.with_routes('[{"childId":"core_ic","intent":" Core","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"profile_updated"}]'::jsonb)),
      (9, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":60,"sort":"profile_updated","limit":50},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"profile_updated"}]'::jsonb)),
      (10, pg_catalog.jsonb_set(pg_temp.routed_filters(), '{root,kind}', '"all"')),
      (11, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":60,"sort":"company_tenure"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":40,"sort":"role_started"}]'::jsonb)),
      (12, pg_temp.with_routes('[{"childId":"core_ic","intent":"Core","kind":"filtered","share":60.5,"sort":"provider_id"},{"childId":"active_movers","intent":"Movers","kind":"filtered","share":39.5,"sort":"provider_id"}]'::jsonb))
    ) candidate(ordinal, filters)
    order by candidate.ordinal
  $$,
  $$
    values (false), (false), (false), (false), (false), (false), (false),
      (false), (false), (false), (true), (false)
  $$,
  'routes must partition the any root in order with reviewed sorts and shares'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row
      on namespace_row.oid = procedure_row.pronamespace
    where namespace_row.nspname = 'private'
      and procedure_row.proname = 'a5_22_patch_function'
  ),
  'the temporary A5-22 patch helper is removed'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web', 'private.strategy_filter_routes_v3_are_valid(jsonb)',
    'execute'
  )
  and not pg_catalog.has_function_privilege(
    'provena_worker', 'private.strategy_filter_routes_v3_are_valid(jsonb)',
    'execute'
  ),
  'the route validator is not a runtime door'
);

select * from finish();
rollback;
