-- A5-24 company-first retrieval routes: Filters V3 validation and rendering
-- parity, Company Search compilation and person-condition parity, the frozen
-- cohort table, worker doors and route-aware patches. Synthetic data only; no
-- provider call.
begin;

select no_plan();

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912170000'
      and minimum_runtime_revision = '20260908022000'
  )
  and exists (
    select 1 from app.schema_revisions
    where revision = '20260912170100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'both company cohort revisions preserve the runtime compatibility floor'
);

-- Exactly the content checked by the TypeScript parity vector in
-- packages/domain/test/strategy-company-cohort.test.ts.
create function pg_temp.cohort_filters() returns jsonb
language sql immutable as $function$
  select '{"hardConstraints":[{"field":"person_region","id":"nyc_region","kind":"set","polarity":"include","values":["New York"]}],"root":{"children":[{"field":"current_title","id":"core_ic","kind":"set","polarity":"include","values":["Software Engineer"]},{"field":"current_title","id":"competitor_alumni","kind":"set","polarity":"include","values":["Backend Engineer"]}],"id":"root","kind":"any"},"routes":[{"childId":"core_ic","intent":"Core NYC ICs","kind":"filtered","share":60,"sort":"profile_updated"},{"childId":"competitor_alumni","companyQuery":{"acquisitionStatus":null,"companyDomains":["brex.com","plaid.com"],"companyLimit":25,"companyNames":["Mercury","Ramp"],"headcountGrowth":{"comparison":"lte","percent":-10,"window":"6m"},"headcountTotal":{"maximum":5000,"minimum":100},"industries":[],"lastFundraiseBeforeMonths":24},"employment":"recently_left","intent":"Recently left a competitor","kind":"company_cohort","leftWithinMonths":12,"share":40,"sort":"recently_changed_jobs"}],"schemaVersion":3}'::jsonb
$function$;

create function pg_temp.cohort_criteria() returns jsonb
language sql immutable as $function$
  select '{"items":[{"description":"Builds production systems.","effect":"positive","hardConstraintFilterIds":[],"id":"systems","label":"Systems","magnitude":2,"ordinal":0,"weightLabel":"medium"},{"description":"The Role is based in the New York area.","effect":"hard_exclude","hardConstraintFilterIds":["nyc_region"],"id":"nyc_area","label":"New York area","magnitude":null,"ordinal":1,"weightLabel":null}],"schemaVersion":1}'::jsonb
$function$;

create function pg_temp.with_cohort(p_path text[], p_value jsonb) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_set(pg_temp.cohort_filters(), p_path, p_value)
$function$;

select ok(
  private.strategy_filters_v3_is_valid(pg_temp.cohort_filters())
  and private.strategy_criteria_v3_is_valid(
    pg_temp.cohort_criteria(), pg_temp.cohort_filters()
  )
  and private.strategy_supported_content_is_valid(
    pg_temp.cohort_filters(), pg_temp.cohort_criteria(), 3, 1,
    'crust-person-search-2025-11-01.strategy-filters-v3'
  ),
  'a company cohort route beside a filtered route validates under the exact V3 pair'
);

select is(
  private.strategy_content_checksum(
    pg_temp.cohort_filters(), pg_temp.cohort_criteria()
  ),
  'b03fc29955eb7bdb8899a083be9672714c0695eb13524d1a4de121d6a161db3f',
  'the cohort route content checksum matches the TypeScript canonical checksum'
);

select is(
  private.render_strategy_filters_v1(pg_temp.cohort_filters()),
  'Targeting: (current title is any of "Software Engineer" OR current title is any of "Backend Engineer")'
    || E'\nHard constraint: region is any of "New York"'
    || E'\nRoute: "Core NYC ICs" retrieves core_ic by profile_updated for 60% of the batch'
    || E'\nRoute: "Recently left a competitor" retrieves competitor_alumni by recently_changed_jobs for 40% of the batch from people who left one of up to 25 companies within 12 months with any of names "Mercury", "Ramp"; domains brex.com, plaid.com and headcount at least 100; headcount at most 5000; 6m headcount growth at most -10%; last fundraise more than 24 months ago',
  'the stored cohort rendering matches the TypeScript renderer byte for byte'
);

select results_eq(
  $$
    select private.strategy_filters_v3_is_valid(candidate.filters)
    from (values
      (1, pg_temp.with_cohort('{routes,1,companyQuery,companyNames}', '["Ramp","Mercury"]')),
      (2, pg_temp.with_cohort('{routes,1,companyQuery,companyNames}', '["631394"]')),
      (3, pg_temp.with_cohort('{routes,1,companyQuery}', '{"acquisitionStatus":null,"companyDomains":[],"companyLimit":25,"companyNames":[],"headcountGrowth":null,"headcountTotal":null,"industries":[],"lastFundraiseBeforeMonths":null}')),
      (4, pg_temp.with_cohort('{routes,1,companyQuery,companyLimit}', '51')),
      (5, pg_temp.with_cohort('{routes,1,employment}', '"current"')),
      (6, pg_temp.with_cohort('{routes,1,companyQuery,providerCompanyIds}', '[631394]')),
      (7, pg_temp.with_cohort('{routes,1,companyQuery,companyDomains}', '["https://plaid.com"]')),
      (8, pg_temp.with_cohort('{routes,1,companyQuery,headcountTotal}', '{"maximum":10,"minimum":100}')),
      (9, pg_temp.with_cohort('{routes,1,companyQuery,acquisitionStatus}', '"ipo"')),
      (10, pg_temp.with_cohort('{routes,1,leftWithinMonths}', '25')),
      (11, pg_temp.with_cohort('{routes,1,kind}', '"filtered"')),
      (12, pg_temp.with_cohort('{routes,1,companyQuery,headcountGrowth,window}', '"1m"')),
      (13, pg_catalog.jsonb_set(
        pg_temp.with_cohort('{routes,1,employment}', '"current"'),
        '{routes,1,leftWithinMonths}', 'null'
      ))
    ) candidate(ordinal, filters)
    order by candidate.ordinal
  $$,
  $$
    values (false), (false), (false), (false), (false), (false), (false),
      (false), (false), (false), (false), (false), (true)
  $$,
  'unsorted, identifier-like, unanchored, oversized or malformed cohorts are refused'
);

-- Exactly the query and output of the TypeScript compiler vector in
-- packages/application/test/strategy-company-cohort.test.ts.
select is(
  private.compile_company_cohort_search_request(
    '{"acquisitionStatus":"acquired","companyDomains":["brex.com","plaid.com"],"companyLimit":12,"companyNames":["Ramp"],"headcountGrowth":{"comparison":"lte","percent":-15,"window":"12m"},"headcountTotal":{"maximum":2000,"minimum":50},"industries":["Financial Services"],"lastFundraiseBeforeMonths":1}'::jsonb,
    '2026-03-31'::date
  ),
  '{"fields":["crustdata_company_id","basic_info.name","headcount.total","headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date","revenue.acquisition_status"],"filters":{"conditions":[{"conditions":[{"field":"basic_info.name","type":"in","value":["Ramp"]},{"field":"basic_info.primary_domain","type":"in","value":["brex.com","plaid.com"]},{"field":"taxonomy.professional_network_industry","type":"in","value":["Financial Services"]}],"op":"or"},{"field":"headcount.total","type":"=>","value":50},{"field":"headcount.total","type":"=<","value":2000},{"field":"headcount.growth_percent.12m","type":"=<","value":-15},{"field":"revenue.acquisition_status","type":"=","value":"acquired"},{"field":"funding.last_fundraise_date","type":"=<","value":"2026-02-28"}],"op":"and"},"limit":12,"sorts":[{"field":"headcount.total","order":"desc"},{"field":"crustdata_company_id","order":"asc"}]}'::jsonb,
  'the database compiles a cohort query exactly as the TypeScript compiler'
);

select ok(
  private.company_cohort_search_request_is_valid(
    private.compile_company_cohort_search_request(
      pg_temp.cohort_filters() #> '{routes,1,companyQuery}', '2026-09-12'::date
    )
  )
  and not private.company_cohort_search_request_is_valid(
    private.compile_company_cohort_search_request(
      pg_temp.cohort_filters() #> '{routes,1,companyQuery}', '2026-09-12'::date
    ) || '{"limit":51}'::jsonb
  )
  and not private.company_cohort_search_request_is_valid(
    private.compile_company_cohort_search_request(
      pg_temp.cohort_filters() #> '{routes,1,companyQuery}', '2026-09-12'::date
    ) || '{"cursor":"x"}'::jsonb
  )
  and not private.company_cohort_search_request_is_valid(
    pg_catalog.jsonb_set(
      private.compile_company_cohort_search_request(
        pg_temp.cohort_filters() #> '{routes,1,companyQuery}', '2026-09-12'::date
      ),
      '{filters,conditions,1,field}', '"people.title"'
    )
  )
  and private.compile_company_cohort_search_request(
    '{"acquisitionStatus":null,"companyDomains":[],"companyLimit":5,"companyNames":[],"headcountGrowth":null,"headcountTotal":null,"industries":[],"lastFundraiseBeforeMonths":null}'::jsonb,
    '2026-09-12'::date
  ) is null,
  'only the closed Company Search shape is accepted and an unanchored query compiles to nothing'
);

select results_eq(
  $$
    select private.company_cohort_person_condition(
      vector.employment, vector.months, vector.ids, '2026-09-12'::date
    )
    from (values
      (1, 'current', null::integer, array[30,10,20,10]::bigint[]),
      (2, 'recently_left', 12, array[42]::bigint[]),
      (3, 'current', null::integer, array[]::bigint[]),
      (4, 'recently_left', null::integer, array[42]::bigint[]),
      (5, 'current', null::integer,
        (select pg_catalog.array_agg(value) from pg_catalog.generate_series(1::bigint, 51::bigint) value))
    ) vector(ordinal, employment, months, ids)
    order by vector.ordinal
  $$,
  $$
    values
      ('{"field":"experience.employment_details.current.company_id","type":"in","value":[10,20,30]}'::jsonb),
      ('{"conditions":[{"field":"experience.employment_details.past.company_id","type":"in","value":[42]},{"field":"experience.employment_details.end_date","type":"=>","value":"2025-09-12"}],"op":"and"}'::jsonb),
      (null::jsonb), (null::jsonb), (null::jsonb)
  $$,
  'person conditions match TypeScript and an empty or oversized cohort binds no Search'
);

-- The derived route plan freezes each cohort route's compiled Company Search.
create function pg_temp.cohort_request() returns jsonb
language sql immutable as $function$
  select '{"fields":["crustdata_person_id","basic_profile.name","basic_profile.headline","basic_profile.current_title","basic_profile.location","professional_network.profile_picture_permalink","social_handles.professional_network_identifier.profile_url","experience.employment_details.current","experience.employment_details.past","education.schools","metadata.updated_at","profile_ranking","basic_profile.normalized_title"],"filters":{"conditions":[{"conditions":[{"field":"experience.employment_details.current.title","type":"in","value":["Software Engineer"]},{"field":"experience.employment_details.current.title","type":"in","value":["Backend Engineer"]}],"op":"or"},{"field":"basic_profile.location.state","type":"in","value":["New York"]}],"op":"and"},"limit":100,"sorts":[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]}'::jsonb
$function$;

select ok(
  (
    select derived #>> '{0,kind}' = 'filtered'
      and derived #> '{0,cohort}' = 'null'::jsonb
      and derived #>> '{1,kind}' = 'company_cohort'
      and derived #>> '{1,cohort,employment}' = 'recently_left'
      and (derived #>> '{1,cohort,leftWithinMonths}')::integer = 12
      and derived #> '{1,cohort,companyRequest}'
        = private.compile_company_cohort_search_request(
          pg_temp.cohort_filters() #> '{routes,1,companyQuery}', '2026-09-12'::date
        )
      and derived #>> '{1,cohort,companyRequestHash}' = private.strategy_sha256(
        private.strategy_canonical_json(pg_catalog.jsonb_build_object(
          'apiVersion', '2025-11-01',
          'request', derived #> '{1,cohort,companyRequest}'
        ))
      )
      and (derived #>> '{1,limit}')::integer = 40
      and not (derived #> '{1,request,filters}')::text like '%company_id%'
    from (
      select private.derive_sourcing_run_routes_from_filters(
        pg_temp.cohort_filters(), pg_temp.cohort_request(), 100,
        '2026-09-12'::date, '2025-11-01', 'strategy-crustdata-compiler-v3',
        'crust-person-search-2025-11-01.strategy-filters-v3'
      ) derived
    ) item
  ),
  'a derived cohort route carries its frozen Company Search and a person template without identities'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'sourcing_run_route_cohorts'
      and relation.relkind = 'r' and relation.relrowsecurity
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(
      caller.role_name, 'app.sourcing_run_route_cohorts',
      'SELECT,INSERT,UPDATE,DELETE'
    )
  )
  and pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_route_cohorts', 'SELECT'
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.sourcing_run_route_cohorts'::regclass
      and trigger_row.tgname = 'sourcing_run_route_cohorts_immutable'
  ),
  'frozen cohorts are immutable, RLS-protected evidence readable only by backup'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.admit_company_cohort_call(uuid,bigint,integer,uuid)',
      'private.settle_company_cohort_call(uuid,uuid,jsonb)',
      'private.refuse_company_cohort_route(uuid,bigint,integer,text,uuid)'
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
  3,
  'company cohort admission, settlement and refusal are hardened worker doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.compile_company_cohort_search_request(jsonb,date)',
      'private.company_cohort_search_request_is_valid(jsonb)',
      'private.company_cohort_person_condition(text,integer,bigint[],date)',
      'private.insert_refused_company_cohort(uuid,bigint,integer,text,text,uuid,uuid)',
      'private.strategy_company_cohort_query_v3_is_valid(jsonb)',
      'private.strategy_company_cohort_route_v3_is_valid(jsonb)',
      'private.render_strategy_company_cohort_route_v3(jsonb)'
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
      and procedure_row.proname = 'a5_24_patch_function'
  ),
  'cohort helpers are not callable doors and the patch helper is gone'
);

select ok(
  (
    select pg_catalog.bool_and(
      pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%company_cohort%'
    ) and pg_catalog.count(*) = 3
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.sourcing_provider_attempts'::regclass
      and constraint_row.conname in (
        'sourcing_provider_attempts_owner_check',
        'sourcing_provider_attempts_endpoint_check',
        'sourcing_provider_attempts_route_check'
      )
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_run_routes_kind_check'
  )
  and exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conname = 'sourcing_run_jobs_company_cohort_ceiling_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%6000%'
  ),
  'cohort attempts, route kinds and the pinned Run ceiling are constrained'
);

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'::regprocedure
  ), 'cohort_record.person_request_hash') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)'::regprocedure
  ), 'app.sourcing_run_route_cohorts') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.reconcile_sourcing_run(uuid,uuid)'::regprocedure
  ), 'failed_cohort.outcome') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_route_plan(uuid,bigint,uuid)'::regprocedure
  ), 'cohortRouteOrdinals') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)'::regprocedure
  ), 'cohortPlan') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.protect_sourcing_run_job()'::regprocedure
  ), 'new.company_cohort_maximum_milli_credits') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
  ), 'company_cohort_maximum_milli_credits') > 0,
  'Search reservation, retrieval finish, reconciliation, reads and Run requests are cohort-aware'
);

select * from finish();
rollback;
