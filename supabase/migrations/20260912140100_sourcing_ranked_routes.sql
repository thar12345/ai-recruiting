-- A5-23: a Sourcing Run executes a ranked route as one exact-pool hybrid
-- Search. The route's filters define the pool (`mode: exact`), the provider
-- ranks it by relevance to the route's reviewed query, the request lists the
-- projection followed by `fit`, carries no sort and asks for at most 100 rows.
-- The provider's relevance tier is retained beside each accepted row and its
-- profile reference as retrieval evidence, shown per route and passed to the
-- scorer as retrieval context that no criterion verdict can cite. Filtered
-- routes and every earlier Run keep their exact requests, hashes and rows.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912140100', '20260908022000', null);

-- Apply every exact marker replacement to one reviewed definition and execute
-- it once. A marker that does not match its expected count aborts.
create function private.a5_23_patch_function(
  p_function pg_catalog.regprocedure,
  p_markers text[],
  p_replacements text[],
  p_occurrences integer[] default null
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  marker_index integer;
  occurrences integer;
begin
  if pg_catalog.cardinality(p_markers) is distinct from
    pg_catalog.cardinality(p_replacements)
  then
    raise exception 'A5-23 patch of % has unpaired markers', p_function;
  end if;
  definition := pg_catalog.pg_get_functiondef(p_function);
  for marker_index in 1 .. pg_catalog.cardinality(p_markers) loop
    occurrences := (
      pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(
        definition, p_markers[marker_index], ''
      ))
    ) / pg_catalog.length(p_markers[marker_index]);
    if occurrences is distinct from coalesce(p_occurrences[marker_index], 1) then
      raise exception 'A5-23 could not patch % marker %: matched % time(s)',
        p_function, marker_index, occurrences;
    end if;
    definition := pg_catalog.replace(
      definition, p_markers[marker_index], p_replacements[marker_index]
    );
  end loop;
  execute definition;
end
$function$;

-- The snapshot schema a ranked request's projection produces: the indexed
-- validator judges the same projection, filters and exclusions without `fit`.
create function private.sourcing_ranked_request_profile_schema_version(
  p_request jsonb
)
returns integer
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select private.sourcing_request_profile_schema_version(
    pg_catalog.jsonb_build_object(
      'fields', (p_request -> 'fields')
        - (pg_catalog.jsonb_array_length(p_request -> 'fields') - 1),
      'filters', p_request -> 'filters',
      'limit', 100,
      'sorts', '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    ) || case when p_request ? 'post_processing'
      then pg_catalog.jsonb_build_object(
        'post_processing', p_request -> 'post_processing'
      )
      else '{}'::jsonb end
  )
$function$;

-- Mirrors sourcingCrustRankedSearchTransportRequestSchema for product ranked
-- requests: exact pool, hybrid retrieval of one canonical query, the reviewed
-- projection followed by fit, no sort, and a limit within the relevance window.
create function private.sourcing_ranked_request_is_valid(
  p_request jsonb,
  p_minimum_limit integer
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_request) = 'object'
    and private.strategy_json_has_exact_keys(
      p_request,
      case when p_request ? 'post_processing'
        then array['fields','filters','limit','mode','post_processing','search']::text[]
        else array['fields','filters','limit','mode','search']::text[] end
    )
    and p_request ->> 'mode' = 'exact'
    and pg_catalog.jsonb_typeof(p_request -> 'search') = 'object'
    and private.strategy_json_has_exact_keys(
      p_request -> 'search', array['mode','query']::text[]
    )
    and p_request #>> '{search,mode}' = 'hybrid'
    and pg_catalog.jsonb_typeof(p_request #> '{search,query}') = 'string'
    and private.strategy_ranked_route_query_is_valid(
      p_request #>> '{search,query}'
    )
    and pg_catalog.jsonb_typeof(p_request -> 'fields') = 'array'
    and pg_catalog.jsonb_array_length(p_request -> 'fields') >= 2
    and p_request -> 'fields' -> -1 = '"fit"'::jsonb
    and pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
    and (p_request ->> 'limit') ~ '^[0-9]{1,3}$'
    and (p_request ->> 'limit')::integer between p_minimum_limit and 100
    and private.sourcing_ranked_request_profile_schema_version(p_request)
      is not null,
    false
  )
$function$;

-- A stored route request is either an indexed route request or a ranked one;
-- neither stores the Run's exclusions.
create or replace function private.sourcing_run_route_request_is_valid(p_request jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_request) = 'object'
    and not (p_request ? 'post_processing')
    and case when p_request ? 'search'
      then private.sourcing_ranked_request_is_valid(p_request, 25)
      else pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
        and (p_request ->> 'limit') ~ '^[0-9]{1,3}$'
        and (p_request ->> 'limit')::integer between 25 and 500
        and private.sourcing_request_profile_schema_version(
          p_request || '{"limit":100}'::jsonb
        ) is not null
      end,
    false
  )
$function$;

-- Mirrors allocateStrategyRouteLimits in packages/domain with per-route
-- maximums: a route whose share would exceed its maximum is pinned there
-- first, one below the 25-row minimum is pinned there next, and the rest
-- follows shares by largest remainder with ties to the earlier route.
create function private.allocate_sourcing_route_limits(
  p_batch_size integer,
  p_shares integer[],
  p_maximums integer[]
)
returns integer[]
language plpgsql
immutable
set search_path = ''
as $function$
declare
  route_count integer := coalesce(pg_catalog.array_length(p_shares, 1), 0);
  minimum_limit constant integer := 25;
  pinned integer[];
  limits integer[];
  remainders bigint[];
  ordered integer[];
  budget bigint;
  share_total bigint;
  assigned bigint;
  free_count integer;
  changed boolean;
  route_index integer;
  extra_index bigint;
begin
  if route_count = 0 or p_batch_size is null
    or coalesce(pg_catalog.array_length(p_maximums, 1), 0) <> route_count
    or exists (
      select 1 from pg_catalog.unnest(p_shares) share_value
      where share_value is null or share_value < 1
    )
    or exists (
      select 1 from pg_catalog.unnest(p_maximums) maximum_value
      where maximum_value is not null and maximum_value < minimum_limit
    )
    or p_batch_size < minimum_limit * route_count
  then
    return null;
  end if;
  pinned := pg_catalog.array_fill(null::integer, array[route_count]);
  loop
    budget := p_batch_size - coalesce((
      select pg_catalog.sum(pinned_value)
      from pg_catalog.unnest(pinned) pinned_value
      where pinned_value is not null
    ), 0);
    select pg_catalog.count(*)::integer,
      coalesce(pg_catalog.sum(p_shares[subscript]), 0)
    into free_count, share_total
    from pg_catalog.generate_subscripts(p_shares, 1) subscript
    where pinned[subscript] is null;
    if free_count = 0 then
      if budget <> 0 then
        return null;
      end if;
      return pinned;
    end if;
    changed := false;
    for route_index in 1 .. route_count loop
      if pinned[route_index] is null and p_maximums[route_index] is not null
        and budget * p_shares[route_index]
          > p_maximums[route_index]::bigint * share_total
      then
        pinned[route_index] := p_maximums[route_index];
        changed := true;
      end if;
    end loop;
    if changed then
      continue;
    end if;
    for route_index in 1 .. route_count loop
      if pinned[route_index] is null
        and budget * p_shares[route_index] < minimum_limit::bigint * share_total
      then
        pinned[route_index] := minimum_limit;
        changed := true;
      end if;
    end loop;
    if changed then
      continue;
    end if;
    limits := pg_catalog.array_fill(0, array[route_count]);
    remainders := pg_catalog.array_fill(0::bigint, array[route_count]);
    assigned := 0;
    for route_index in 1 .. route_count loop
      if pinned[route_index] is null then
        limits[route_index] := (budget * p_shares[route_index]) / share_total;
        remainders[route_index] := (budget * p_shares[route_index]) % share_total;
        assigned := assigned + limits[route_index];
      else
        limits[route_index] := pinned[route_index];
      end if;
    end loop;
    select pg_catalog.array_agg(subscript order by remainders[subscript] desc, subscript)
    into ordered
    from pg_catalog.generate_subscripts(p_shares, 1) subscript
    where pinned[subscript] is null;
    for extra_index in 0 .. budget - assigned - 1 loop
      route_index := ordered[
        (extra_index % pg_catalog.array_length(ordered, 1))::integer + 1
      ];
      limits[route_index] := limits[route_index] + 1;
    end loop;
    return limits;
  end loop;
end
$function$;

-- A ranked route has a query instead of an order and never outgrows the
-- relevance window. Earlier rows are filtered routes.
alter table app.sourcing_run_routes
  add column kind text not null default 'filtered',
  add column query text,
  alter column sort drop not null,
  drop constraint sourcing_run_routes_values_check,
  add constraint sourcing_run_routes_values_check check (
    share_percent between 10 and 100
    and max_credits_milli = requested_limit::bigint * 30
    and filter_hash ~ '^[0-9a-f]{64}$'
    and request_hash ~ '^[0-9a-f]{64}$'
    and private.sourcing_run_route_request_is_valid(request_json)
    and (request_json ->> 'limit')::integer = requested_limit
    and (
      (
        kind = 'filtered'
        and query is null
        and sort in (
          'provider_id', 'recently_changed_jobs', 'profile_updated',
          'role_started', 'company_tenure'
        )
        and requested_limit between 25 and 500
        and request_json -> 'sorts' = private.sourcing_route_sort_wire(sort)
      )
      or (
        kind = 'ranked'
        and sort is null
        and child_id is not null
        and private.strategy_ranked_route_query_is_valid(query)
        and requested_limit between 25 and 100
        and not (request_json ? 'sorts')
        and request_json #>> '{search,query}' = query
      )
    )
  );

comment on column app.sourcing_run_routes.kind is
  'filtered reads the route pool in its reviewed sort; ranked lets the provider rank the exact pool by relevance to query.';

-- The provider's relevance tier for one accepted ranked row. It describes how
-- the Search ranked the profile, never the profile itself.
alter table app.sourcing_search_receipt_rows
  add column retrieval_fit text,
  add constraint sourcing_search_receipt_rows_retrieval_fit_check check (
    retrieval_fit is null or retrieval_fit in ('strong', 'possible', 'weak')
  );

alter table app.sourcing_search_profile_references
  add column retrieval_fit text,
  add constraint sourcing_search_profile_references_retrieval_fit_check check (
    retrieval_fit is null or retrieval_fit in ('strong', 'possible', 'weak')
  );

create function private.protect_sourcing_search_receipt_row_retrieval_fit()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Sourcing Search retrieval fit is immutable.';
end
$function$;

create trigger sourcing_search_receipt_rows_retrieval_fit_immutable
before update of retrieval_fit on app.sourcing_search_receipt_rows
for each row
when (old.retrieval_fit is distinct from new.retrieval_fit)
execute function private.protect_sourcing_search_receipt_row_retrieval_fit();

-- An accepted settlement profile may carry a closed retrieval tier.
select private.a5_23_patch_function(
  'private.sourcing_search_settlement_valid(jsonb)',
  array[$old$    if not private.strategy_json_has_exact_keys(
        profile_record,array['identity','inputOrdinal','record']::text[]
      )$old$],
  array[$new$    if not (
        private.strategy_json_has_exact_keys(
          profile_record,array['identity','inputOrdinal','record']::text[]
        )
        or (
          private.strategy_json_has_exact_keys(
            profile_record,
            array['identity','inputOrdinal','record','retrievalFit']::text[]
          )
          and (
            profile_record->'retrievalFit'='null'::jsonb
            or profile_record->>'retrievalFit' in ('strong','possible','weak')
          )
        )
      )$new$]
);

-- A ranked route's accepted rows each carry their tier, possibly null; an
-- indexed route's rows carry none. The tier is stored beside the row.
select private.a5_23_patch_function(
  'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)',
  array[
    E'    or attempt_record.route_ordinal is distinct from p_route_ordinal\n',
    $old$        provider_ordinal,profile_json,profile_checksum,provider_person_id,
        professional_network_url
      ) values ($old$,
    $old$        case when profile_record#>'{identity,professionalNetworkProfileUrl}'
          <>'null'::jsonb
          then profile_record#>>'{identity,professionalNetworkProfileUrl}' end
      );$old$
  ],
  array[
    $new$    or attempt_record.route_ordinal is distinct from p_route_ordinal
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(
        case when p_result->>'outcome'='accepted'
          then p_result#>'{value,profiles}' else '[]'::jsonb end
      ) settled_profile(value)
      where (settled_profile.value ? 'retrievalFit') is distinct from exists (
        select 1 from app.sourcing_run_routes ranked_route
        where ranked_route.sourcing_run_id=p_sourcing_run_id
          and ranked_route.route_ordinal=attempt_record.route_ordinal
          and ranked_route.kind='ranked'
      )
    )
$new$,
    $new$        provider_ordinal,profile_json,profile_checksum,provider_person_id,
        professional_network_url,retrieval_fit
      ) values ($new$,
    $new$        case when profile_record#>'{identity,professionalNetworkProfileUrl}'
          <>'null'::jsonb
          then profile_record#>>'{identity,professionalNetworkProfileUrl}' end,
        profile_record->>'retrievalFit'
      );$new$
  ]
);

-- The profile reference keeps its row's tier.
select private.a5_23_patch_function(
  'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)',
  array[$old$      person_id,profile_snapshot_id,route_ordinal
    ) values (
      p_sourcing_run_id,receipt_record.id,row_record.id,
      row_record.provider_ordinal+1,person_id_value,snapshot_id_value,
      p_route_ordinal
    );$old$],
  array[$new$      person_id,profile_snapshot_id,route_ordinal,retrieval_fit
    ) values (
      p_sourcing_run_id,receipt_record.id,row_record.id,
      row_record.provider_ordinal+1,person_id_value,snapshot_id_value,
      p_route_ordinal,row_record.retrieval_fit
    );$new$]
);

-- Derive a Run's routes from the exact whole-Strategy request and its Filters.
-- Mirrors compileStrategyCrustdataRoutes and buildStrategyCrustdataRouteRequests:
-- a filtered route keeps its reviewed sort, a ranked route becomes an
-- exact-pool hybrid request of its query capped at the relevance window.
create or replace function private.derive_sourcing_run_routes_from_filters(
  p_filters jsonb,
  p_request jsonb,
  p_requested_batch_size integer,
  p_as_of_date date,
  p_api_version text,
  p_compiler_id text,
  p_mapping_contract_id text
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
declare
  filters jsonb := p_filters;
  named jsonb;
  wire jsonb;
  root_node jsonb;
  hard_nodes jsonb;
  route jsonb;
  route_filter jsonb;
  route_request jsonb;
  default_sort text;
  shares integer[];
  maximums integer[];
  limits integer[];
  routes jsonb := '[]'::jsonb;
  route_index integer;
begin
  wire := p_request -> 'filters';
  if filters is null or pg_catalog.jsonb_typeof(wire) is distinct from 'object'
    or wire ->> 'op' is distinct from 'and'
    or pg_catalog.jsonb_typeof(wire -> 'conditions') is distinct from 'array'
    or pg_catalog.jsonb_array_length(wire -> 'conditions') < 1
  then
    return null;
  end if;
  root_node := wire -> 'conditions' -> 0;
  select coalesce(
    pg_catalog.jsonb_agg(item.value order by item.ordinality), '[]'::jsonb
  ) into hard_nodes
  from pg_catalog.jsonb_array_elements(wire -> 'conditions')
    with ordinality item(value, ordinality)
  where item.ordinality > 1;

  if not (filters ? 'routes') then
    default_sort := case p_request -> 'sorts'
      when private.sourcing_route_sort_wire('profile_updated')
        then 'profile_updated'
      when private.sourcing_route_sort_wire('provider_id') then 'provider_id'
    end;
    if default_sort is null then
      return null;
    end if;
    return pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal', 0, 'childId', null, 'intent', null, 'kind', 'filtered',
      'sort', default_sort, 'query', null,
      'share', 100, 'limit', p_requested_batch_size,
      'filterHash', private.strategy_sha256(private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'apiVersion', p_api_version, 'asOfDateUtc', p_as_of_date,
          'compilerId', p_compiler_id,
          'mappingContractId', p_mapping_contract_id, 'wireFilter', wire
        )
      )),
      'request', p_request - 'post_processing',
      'requestHash', private.strategy_sha256(private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'apiVersion', p_api_version, 'compilerId', p_compiler_id,
          'mappingContractId', p_mapping_contract_id, 'request', p_request
        )
      ))
    ));
  end if;

  named := filters -> 'routes';
  if pg_catalog.jsonb_typeof(root_node -> 'conditions') is distinct from 'array'
    or pg_catalog.jsonb_array_length(root_node -> 'conditions')
      <> pg_catalog.jsonb_array_length(named)
  then
    return null;
  end if;
  select pg_catalog.array_agg(
      (item.value ->> 'share')::integer order by item.ordinality
    ),
    pg_catalog.array_agg(
      case when item.value ->> 'kind' = 'ranked' then 100 end
      order by item.ordinality
    )
  into shares, maximums
  from pg_catalog.jsonb_array_elements(named) with ordinality item(value, ordinality);
  limits := private.allocate_sourcing_route_limits(
    p_requested_batch_size, shares, maximums
  );
  if limits is null then
    return null;
  end if;
  for route_index in 0 .. pg_catalog.jsonb_array_length(named) - 1 loop
    route := named -> route_index;
    route_filter := pg_catalog.jsonb_build_object(
      'op', 'and',
      'conditions', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'conditions', pg_catalog.jsonb_build_array(
            root_node -> 'conditions' -> route_index
          ),
          'op', root_node -> 'op'
        )
      ) || hard_nodes
    );
    route_request := case when route ->> 'kind' = 'ranked'
      then pg_catalog.jsonb_build_object(
        'fields', (p_request -> 'fields') || '["fit"]'::jsonb,
        'filters', route_filter,
        'limit', limits[route_index + 1],
        'mode', 'exact',
        'search', pg_catalog.jsonb_build_object(
          'mode', 'hybrid', 'query', route -> 'query'
        )
      )
      else pg_catalog.jsonb_build_object(
        'fields', p_request -> 'fields', 'filters', route_filter,
        'limit', limits[route_index + 1],
        'sorts', private.sourcing_route_sort_wire(route ->> 'sort')
      ) end;
    routes := routes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal', route_index, 'childId', route -> 'childId',
      'intent', route -> 'intent', 'kind', route -> 'kind',
      'sort', coalesce(route -> 'sort', 'null'::jsonb),
      'query', coalesce(route -> 'query', 'null'::jsonb),
      'share', route -> 'share', 'limit', limits[route_index + 1],
      'filterHash', private.strategy_sha256(private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'apiVersion', p_api_version, 'asOfDateUtc', p_as_of_date,
          'compilerId', p_compiler_id,
          'mappingContractId', p_mapping_contract_id,
          'wireFilter', route_filter
        )
      )),
      'request', route_request,
      'requestHash', private.strategy_sha256(private.strategy_canonical_json(
        pg_catalog.jsonb_build_object(
          'apiVersion', p_api_version, 'compilerId', p_compiler_id,
          'mappingContractId', p_mapping_contract_id,
          'request', private.sourcing_run_route_dispatch_request(
            route_request, p_request
          )
        )
      ))
    ));
  end loop;
  return routes;
exception when data_exception or numeric_value_out_of_range then
  return null;
end
$function$;

-- Freeze derived routes with the latest fresh pool estimate for the exact
-- route filter of the exact Strategy version, when one exists. A ranked
-- route's pool is its filter pool, so it pins the same estimate.
create or replace function private.freeze_sourcing_run_routes(
  p_sourcing_run_id uuid,
  p_strategy_version_id uuid,
  p_routes jsonb
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  route jsonb;
  estimate record;
begin
  for route in
    select item.value from pg_catalog.jsonb_array_elements(p_routes) item(value)
    order by (item.value ->> 'ordinal')::integer
  loop
    select probe_row.total_count, probe_row.observed_at into estimate
    from app.strategy_pool_probes probe_row
    where probe_row.strategy_version_id = p_strategy_version_id
      and probe_row.route_id is not distinct from (route ->> 'childId')
      and probe_row.filter_hash = route ->> 'filterHash'
      and probe_row.status = 'succeeded'
      and probe_row.expires_at > pg_catalog.clock_timestamp()
    order by probe_row.observed_at desc, probe_row.id desc
    limit 1;
    insert into app.sourcing_run_routes (
      sourcing_run_id, route_ordinal, child_id, intent, kind, sort, query,
      share_percent, requested_limit, filter_hash, request_json, request_hash,
      max_credits_milli, probe_total_count, probe_observed_at
    ) values (
      p_sourcing_run_id, (route ->> 'ordinal')::smallint,
      route ->> 'childId', route ->> 'intent',
      coalesce(route ->> 'kind', 'filtered'), route ->> 'sort',
      route ->> 'query', (route ->> 'share')::integer,
      (route ->> 'limit')::integer, route ->> 'filterHash', route -> 'request',
      route ->> 'requestHash', (route ->> 'limit')::bigint * 30,
      estimate.total_count, estimate.observed_at
    );
  end loop;
end
$function$;

-- Member read of one Run's routes: frozen plan, Search and ingestion state,
-- the people each route lost to an earlier route's duplicate and, for a
-- ranked route, the provider's relevance tiers across its accepted rows.
create or replace function private.load_sourcing_run_routes(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  detail_record app.sourcing_run_jobs%rowtype;
  plan jsonb;
  routes jsonb := '[]'::jsonb;
  route jsonb;
  latest_attempt app.sourcing_provider_attempts%rowtype;
  receipt_record app.sourcing_search_receipts%rowtype;
  attempt_count integer;
  duplicate_count integer;
  fit_counts jsonb;
  route_ordinal_value integer;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_sourcing_run_id is null
    or not exists (
      select 1 from app.members member_row
      where member_row.id = p_actor_member_id
        and member_row.auth_user_id = p_actor_auth_user_id
        and member_row.status = 'active'
    )
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id = p_sourcing_run_id and run_row.role_id = p_role_id
    and run_row.source = 'crust_search';
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id = run_record.id;
  if run_record.id is null or detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'ordinal', route_row.route_ordinal, 'childId', route_row.child_id,
      'intent', route_row.intent, 'kind', route_row.kind,
      'sort', route_row.sort, 'query', route_row.query,
      'share', route_row.share_percent,
      'requestedLimit', route_row.requested_limit,
      'probeTotalCount', route_row.probe_total_count,
      'probeObservedAt', private.enrichment_timestamp(route_row.probe_observed_at)
    ) order by route_row.route_ordinal), '[]'::jsonb)
  into plan
  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = run_record.id;
  if pg_catalog.jsonb_array_length(plan) = 0 then
    plan := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal', 0, 'childId', null, 'intent', null, 'kind', 'filtered',
      'sort', case run_record.provider_query_json -> 'sorts'
        when private.sourcing_route_sort_wire('provider_id') then 'provider_id'
        else 'profile_updated' end,
      'query', null,
      'share', 100, 'requestedLimit', run_record.requested_batch_size,
      'probeTotalCount', null, 'probeObservedAt', null
    ));
  end if;
  for route in
    select item.value from pg_catalog.jsonb_array_elements(plan) item(value)
  loop
    route_ordinal_value := (route ->> 'ordinal')::integer;
    latest_attempt := null;
    receipt_record := null;
    fit_counts := null;
    select attempt_row.* into latest_attempt
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id = run_record.id
      and attempt_row.endpoint = 'search'
      and attempt_row.generation = detail_record.work_generation
      and attempt_row.route_ordinal = route_ordinal_value
    order by attempt_row.attempt_number desc
    limit 1;
    select pg_catalog.count(*)::integer into attempt_count
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id = run_record.id
      and attempt_row.endpoint = 'search'
      and attempt_row.generation = detail_record.work_generation
      and attempt_row.route_ordinal = route_ordinal_value;
    select receipt_row.* into receipt_record
    from app.sourcing_search_receipts receipt_row
    where receipt_row.sourcing_run_id = run_record.id
      and receipt_row.generation = detail_record.work_generation
      and receipt_row.route_ordinal = route_ordinal_value
      and receipt_row.selected_for_ingestion;
    select pg_catalog.count(*)::integer into duplicate_count
    from app.sourcing_search_receipt_rows row_record
    where row_record.receipt_id = receipt_record.id
      and row_record.quarantine_reason = 'duplicate_across_routes';
    if route ->> 'kind' = 'ranked' and receipt_record.id is not null then
      select pg_catalog.jsonb_build_object(
        'strong', pg_catalog.count(*) filter (
          where row_record.retrieval_fit = 'strong'),
        'possible', pg_catalog.count(*) filter (
          where row_record.retrieval_fit = 'possible'),
        'weak', pg_catalog.count(*) filter (
          where row_record.retrieval_fit = 'weak'),
        'unreported', pg_catalog.count(*) filter (
          where row_record.retrieval_fit is null)
      ) into fit_counts
      from app.sourcing_search_receipt_rows row_record
      where row_record.receipt_id = receipt_record.id;
    end if;
    routes := routes || pg_catalog.jsonb_build_array(
      route || pg_catalog.jsonb_build_object(
        'searchState', coalesce(latest_attempt.state, 'not_started'),
        'attemptCount', attempt_count,
        'replacementAuthorized', exists (
          select 1 from app.sourcing_search_replacement_authorizations auth_row
          where auth_row.sourcing_run_id = run_record.id
            and auth_row.route_ordinal = route_ordinal_value
        ),
        'providerTotalCount', receipt_record.provider_total_count,
        'returnedCount', receipt_record.returned_count,
        'ingestionState', receipt_record.ingestion_state,
        'ingestedCount', coalesce(receipt_record.ingested_count, 0),
        'quarantinedCount', coalesce(receipt_record.quarantined_count, 0),
        'duplicateAcrossRoutesCount', duplicate_count,
        'retrievalFitCounts', fit_counts
      )
    );
  end loop;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','available',
    'sourcingRunId',run_record.id,'routes',routes
  );
end
$function$;

-- The relevance tier of the ranked route that retrieved one evaluation work
-- item's person, or null when no ranked route retrieved it.
create function private.sourcing_evaluation_retrieval_json(p_work_item_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object('fit', reference_row.retrieval_fit)
  from app.sourcing_evaluation_work_items work_row
  join app.sourcing_search_profile_references reference_row
    on reference_row.sourcing_run_id = work_row.sourcing_run_id
    and reference_row.person_id = work_row.person_id
  join app.sourcing_run_routes route_row
    on route_row.sourcing_run_id = reference_row.sourcing_run_id
    and route_row.route_ordinal = reference_row.route_ordinal
  where work_row.id = p_work_item_id
    and route_row.kind = 'ranked'
$function$;

-- Policy-v2 scoring input carries the retrieval context beside the evidence.
select private.a5_23_patch_function(
  'private.load_sourcing_candidate_evaluation_input(uuid,bigint,uuid)',
  array[$old$    'criterionEvidence',criterion_evidence_value,$old$],
  array[$new$    'criterionEvidence',criterion_evidence_value,
    'retrieval',case when policy_record.input_schema_version=2
      then private.sourcing_evaluation_retrieval_json(work_record.id) end,$new$]
);

-- The manifest backstop recomputes that context: present exactly for a
-- ranked-route result and equal to its stored tier. No assessment can cite it,
-- because evidence resolves only against the professional projection.
select private.a5_23_patch_function(
  'private.sourcing_scoring_manifest_v2_is_valid(jsonb,uuid)',
  array[$old$      is distinct from array[
        'criteria','professionalEvidence','schemaVersion','truncation'
      ]::text[]$old$],
  array[$new$      is distinct from (case
        when private.sourcing_evaluation_retrieval_json(p_work_item_id) is null
        then array[
          'criteria','professionalEvidence','schemaVersion','truncation'
        ]::text[]
        else array[
          'criteria','professionalEvidence','retrieval','schemaVersion',
          'truncation'
        ]::text[] end)
    or p_manifest#>'{evaluationInput,retrieval}' is distinct from
      private.sourcing_evaluation_retrieval_json(p_work_item_id)$new$]
);

-- The results page shows how a ranked route ranked each result.
select private.a5_23_patch_function(
  'private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)',
  array[$old$        'providerRank',result_row.provider_rank,$old$],
  array[$new$        'providerRank',result_row.provider_rank,
        'retrievalFit',(
          select reference_row.retrieval_fit
          from app.sourcing_search_profile_references reference_row
          where reference_row.sourcing_run_id=result_row.sourcing_run_id
            and reference_row.person_id=result_row.person_id
        ),$new$]
);

drop function private.a5_23_patch_function(
  pg_catalog.regprocedure, text[], text[], integer[]
);

revoke all privileges on function
  private.sourcing_ranked_request_profile_schema_version(jsonb),
  private.sourcing_ranked_request_is_valid(jsonb,integer),
  private.sourcing_run_route_request_is_valid(jsonb),
  private.allocate_sourcing_route_limits(integer,integer[],integer[]),
  private.protect_sourcing_search_receipt_row_retrieval_fit(),
  private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text),
  private.freeze_sourcing_run_routes(uuid,uuid,jsonb),
  private.sourcing_evaluation_retrieval_json(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

comment on function private.sourcing_ranked_request_is_valid(jsonb,integer) is
  'Exact-pool hybrid Search request of one canonical query with the reviewed projection followed by fit, no sort and at most 100 rows.';
comment on function private.sourcing_evaluation_retrieval_json(uuid) is
  'Ranked-route relevance tier for one evaluation work item, or null when no ranked route retrieved the person. Retrieval context only, never professional evidence.';

reset search_path;
reset role;
commit;
