-- A5-22: a Sourcing Run executes one to four frozen retrieval routes. Each
-- route is its own fenced Search whose limit is its share of the batch; the
-- Run's exclusions are stored once, spliced into each route before dispatch
-- and covered by that route's request hash. A Run created before routes has
-- no route rows and remains its single historical request as route 0.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912100100', '20260908022000', null);

-- Apply every exact marker replacement to one reviewed definition and execute
-- it once. A marker that does not match its expected count aborts. A changed
-- parameter list creates the new overload beside the original function.
create function private.a5_22_patch_function(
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
    raise exception 'A5-22 patch of % has unpaired markers', p_function;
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
      raise exception 'A5-22 could not patch % marker %: matched % time(s)',
        p_function, marker_index, occurrences;
    end if;
    definition := pg_catalog.replace(
      definition, p_markers[marker_index], p_replacements[marker_index]
    );
  end loop;
  execute definition;
end
$function$;

-- Route orders. Every route order but the identity order breaks ties by
-- provider identity. The account sorts start date and tenure only across
-- every employment (verified by the A5-22 account canary).
create function private.sourcing_route_sort_wire(p_sort text)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select case p_sort
    when 'provider_id' then
      '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    when 'profile_updated' then
      '[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    when 'recently_changed_jobs' then
      '[{"field":"recently_changed_jobs","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    when 'role_started' then
      '[{"field":"experience.employment_details.start_date","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    when 'company_tenure' then
      '[{"field":"experience.employment_details.years_at_company_raw","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
  end
$function$;

select private.a5_22_patch_function(
  'private.sourcing_request_v1_is_valid(jsonb)',
  array[$old$    and p_request -> 'sorts' in (
      '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    )$old$],
  array[$new$    and p_request -> 'sorts' in (
      '[{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"recently_changed_jobs","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"experience.employment_details.start_date","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb,
      '[{"field":"experience.employment_details.years_at_company_raw","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]'::jsonb
    )$new$]
);

-- Mirrors allocateStrategyRouteLimits in packages/domain: every route gets at
-- least 25 rows, the rest follows shares by largest remainder with ties to
-- the earlier route. One route receives the whole batch.
create function private.allocate_sourcing_route_limits(
  p_batch_size integer,
  p_shares integer[]
)
returns integer[]
language plpgsql
immutable
set search_path = ''
as $function$
declare
  route_count integer := coalesce(pg_catalog.array_length(p_shares, 1), 0);
  minimum_limit constant integer := 25;
  pinned boolean[];
  limits integer[];
  remainders bigint[];
  budget bigint;
  share_total bigint;
  extra bigint;
  pinned_now boolean;
  route_index integer;
begin
  if route_count = 0 or p_batch_size is null
    or exists (
      select 1 from pg_catalog.unnest(p_shares) share_value
      where share_value is null or share_value < 1
    )
  then
    return null;
  end if;
  if route_count = 1 then
    return array[p_batch_size];
  end if;
  if p_batch_size < minimum_limit * route_count then
    return null;
  end if;
  pinned := pg_catalog.array_fill(false, array[route_count]);
  loop
    budget := p_batch_size - minimum_limit * (
      select pg_catalog.count(*) from pg_catalog.unnest(pinned) flag
      where flag
    );
    share_total := 0;
    for route_index in 1 .. route_count loop
      if not pinned[route_index] then
        share_total := share_total + p_shares[route_index];
      end if;
    end loop;
    pinned_now := false;
    for route_index in 1 .. route_count loop
      if not pinned[route_index]
        and budget * p_shares[route_index] < minimum_limit * share_total
      then
        pinned[route_index] := true;
        pinned_now := true;
      end if;
    end loop;
    exit when not pinned_now;
  end loop;
  limits := pg_catalog.array_fill(minimum_limit, array[route_count]);
  remainders := pg_catalog.array_fill(-1::bigint, array[route_count]);
  extra := budget;
  for route_index in 1 .. route_count loop
    if not pinned[route_index] then
      limits[route_index] := (budget * p_shares[route_index] / share_total)::integer;
      remainders[route_index] := budget * p_shares[route_index] % share_total;
      extra := extra - limits[route_index];
    end if;
  end loop;
  for route_index in
    select subscript
    from pg_catalog.generate_subscripts(p_shares, 1) subscript
    where not pinned[subscript]
    order by remainders[subscript] desc, subscript
    limit extra
  loop
    limits[route_index] := limits[route_index] + 1;
  end loop;
  return limits;
end
$function$;

-- The request a route dispatches: its stored request plus the Run's exclusions.
create function private.sourcing_run_route_dispatch_request(
  p_route_request jsonb,
  p_run_request jsonb
)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select p_route_request || case when p_run_request ? 'post_processing'
    then pg_catalog.jsonb_build_object(
      'post_processing', p_run_request -> 'post_processing'
    )
    else '{}'::jsonb end
$function$;

create function private.sourcing_run_route_request_is_valid(p_request jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_request) = 'object'
    and not (p_request ? 'post_processing')
    and pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
    and (p_request ->> 'limit') ~ '^[0-9]{1,3}$'
    and (p_request ->> 'limit')::integer between 25 and 500
    and private.sourcing_request_profile_schema_version(
      p_request || '{"limit":100}'::jsonb
    ) is not null,
    false
  )
$function$;

create table app.sourcing_run_routes (
  sourcing_run_id uuid not null,
  route_ordinal smallint not null,
  child_id text,
  intent text,
  sort text not null,
  share_percent integer not null,
  requested_limit integer not null,
  filter_hash text not null,
  request_json jsonb not null,
  request_hash text not null,
  max_credits_milli bigint not null,
  probe_total_count bigint,
  probe_observed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_routes_pkey primary key (sourcing_run_id, route_ordinal),
  constraint sourcing_run_routes_run_fkey foreign key (sourcing_run_id)
    references app.sourcing_runs(id) on delete restrict,
  constraint sourcing_run_routes_identity_check check (
    route_ordinal between 0 and 3
    and (child_id is null) = (intent is null)
    and (child_id is null or child_id ~ '^[a-z][a-z0-9_]{0,63}$')
    and (intent is null or pg_catalog.char_length(intent) between 1 and 80)
  ),
  constraint sourcing_run_routes_values_check check (
    sort in (
      'provider_id', 'recently_changed_jobs', 'profile_updated',
      'role_started', 'company_tenure'
    )
    and share_percent between 10 and 100
    and requested_limit between 25 and 500
    and max_credits_milli = requested_limit::bigint * 30
    and filter_hash ~ '^[0-9a-f]{64}$'
    and request_hash ~ '^[0-9a-f]{64}$'
    and private.sourcing_run_route_request_is_valid(request_json)
    and (request_json ->> 'limit')::integer = requested_limit
    and request_json -> 'sorts' = private.sourcing_route_sort_wire(sort)
  ),
  constraint sourcing_run_routes_probe_check check (
    (probe_total_count is null) = (probe_observed_at is null)
    and (probe_total_count is null or probe_total_count >= 0)
  )
);

comment on table app.sourcing_run_routes is
  'Immutable per-Run retrieval routes: order, share, limit, stored request without exclusions, dispatched request hash and the pool estimate known at request time.';

create function private.protect_sourcing_run_routes()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode = '55000',
    message = 'Sourcing Run routes are immutable.';
end
$function$;

create trigger sourcing_run_routes_immutable
before update or delete on app.sourcing_run_routes
for each row execute function private.protect_sourcing_run_routes();

alter table app.sourcing_run_routes enable row level security;
revoke all privileges on table app.sourcing_run_routes
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on table app.sourcing_run_routes to provena_backup;
create policy sourcing_run_routes_backup_select
  on app.sourcing_run_routes for select to provena_backup using (true);

alter table app.sourcing_provider_attempts
  add column route_ordinal smallint not null default 0,
  add constraint sourcing_provider_attempts_route_check check (
    route_ordinal between 0 and 3
    and (route_ordinal = 0 or work_kind = 'sourcing_run')
  ),
  drop constraint sourcing_provider_attempts_owner_number_key,
  add constraint sourcing_provider_attempts_owner_number_key unique (
    work_kind, work_id, generation, endpoint, route_ordinal, attempt_number
  );

alter table app.sourcing_search_receipts
  add column route_ordinal smallint not null default 0,
  add constraint sourcing_search_receipts_route_check check (
    route_ordinal between 0 and 3
  );
drop index app.sourcing_search_receipts_selected_run_generation_key;
create unique index sourcing_search_receipts_selected_run_generation_key
  on app.sourcing_search_receipts(sourcing_run_id, generation, route_ordinal)
  where selected_for_ingestion;

-- A person already referenced by another route of the same Run is quarantined
-- as a cross-route duplicate; (run, person) stays unique across routes.
alter table app.sourcing_search_profile_references
  add column route_ordinal smallint not null default 0,
  add constraint sourcing_search_profile_references_route_check check (
    route_ordinal between 0 and 3
  ),
  drop constraint sourcing_search_profile_references_rank_key,
  add constraint sourcing_search_profile_references_rank_key unique (
    sourcing_run_id, route_ordinal, provider_rank
  );

alter table app.sourcing_search_replacement_authorizations
  add column route_ordinal smallint not null default 0,
  add constraint sourcing_search_replacement_authorizations_route_check check (
    route_ordinal between 0 and 3
  ),
  drop constraint sourcing_search_replacement_authorizations_run_key,
  add constraint sourcing_search_replacement_authorizations_run_key unique (
    sourcing_run_id, route_ordinal
  );

alter table app.sourcing_search_receipt_rows
  drop constraint sourcing_search_receipt_rows_state_check,
  add constraint sourcing_search_receipt_rows_state_check check (
    (
      state = 'pending' and quarantine_reason is null
      and shape_evidence_json is null and person_id is null
      and profile_snapshot_id is null and processed_at is null
    ) or (
      state = 'ingested' and quarantine_reason is null
      and shape_evidence_json is null and person_id is not null
      and profile_snapshot_id is not null and processed_at is not null
    ) or (
      state = 'quarantined' and quarantine_reason in (
        'invalid_profile_shape', 'checksum_mismatch', 'missing_identity',
        'identity_conflict', 'duplicate_provider_person_id',
        'duplicate_profile_url', 'duplicate_person', 'duplicate_across_routes'
      ) and shape_evidence_json is not null and person_id is null
      and profile_snapshot_id is null and processed_at is not null
    )
  );

-- One member-authorized replacement per route; together they can at most
-- double the Run's initial Search ceiling.
alter table app.sourcing_run_jobs
  drop constraint sourcing_run_jobs_bounds_check,
  add constraint sourcing_run_jobs_bounds_check check (
    exclusion_count between 0 and 5000
    and provider_exclusion_maximum between exclusion_count and 5000
    and serialized_request_bytes between 1 and 262144
    and initial_search_credit_ceiling_milli > 0
    and authorized_search_credit_ceiling_milli between
      initial_search_credit_ceiling_milli
      and initial_search_credit_ceiling_milli * 2
    and automatic_replacement_requests = 0
    and member_replacement_requests_maximum = 1
    and work_generation = 1
  );

-- Each route reservation counts one execution attempt: four routes of at most
-- two attempts each.
alter table app.job_runs
  drop constraint job_runs_sourcing_run_shape_check,
  add constraint job_runs_sourcing_run_shape_check check (
    job_type <> 'execute-sourcing-run-v1'
    or (
      workload_lane = 'bulk'
      and subject_type = 'sourcing_run'
      and attempt_number = 1
      and trigger_kind = 'sourcing_run_initial'
      and input_json = pg_catalog.jsonb_build_object(
        'companyId', input_json ->> 'companyId',
        'roleId', input_json ->> 'roleId',
        'sourcingRunId', input_json ->> 'sourcingRunId'
      )
      and input_json ->> 'sourcingRunId' = subject_id::text
      and execution_attempt_count between 0 and 8
      and (
        (status = 'processing' and claim_token is not null)
        or (status <> 'processing' and claim_token is null)
      )
      and workflow_outbox_event_id is not null
      and preclaim_recovery_count between 0 and 1
    )
  );

select private.a5_22_patch_function(
  'private.protect_sourcing_run_job()',
  array[$old$  if new.authorized_search_credit_ceiling_milli not in (
      old.authorized_search_credit_ceiling_milli,
      old.initial_search_credit_ceiling_milli*2
    )$old$],
  array[$new$  if new.authorized_search_credit_ceiling_milli
      >old.initial_search_credit_ceiling_milli*2$new$]
);

select private.a5_22_patch_function(
  'private.guard_sourcing_provider_attempt()',
  array[
    'new.idempotency_key,new.request_hash,',
    'old.idempotency_key,old.request_hash,'
  ],
  array[
    'new.route_ordinal,new.idempotency_key,new.request_hash,',
    'old.route_ordinal,old.idempotency_key,old.request_hash,'
  ]
);

-- Derive a Run's routes from the exact whole-Strategy request and its Filters.
-- A named route keeps the compiled root group restricted to its own child,
-- conjoined with every compiled hard constraint. Mirrors
-- compileStrategyCrustdataRoutes and buildStrategyCrustdataRouteRequests.
-- Null means the request does not match the Filters' routes.
create function private.derive_sourcing_run_routes_from_filters(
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
      'ordinal', 0, 'childId', null, 'intent', null, 'sort', default_sort,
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
  ) into shares
  from pg_catalog.jsonb_array_elements(named) with ordinality item(value, ordinality);
  limits := private.allocate_sourcing_route_limits(p_requested_batch_size, shares);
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
    route_request := pg_catalog.jsonb_build_object(
      'fields', p_request -> 'fields', 'filters', route_filter,
      'limit', limits[route_index + 1],
      'sorts', private.sourcing_route_sort_wire(route ->> 'sort')
    );
    routes := routes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'ordinal', route_index, 'childId', route -> 'childId',
      'intent', route -> 'intent', 'sort', route -> 'sort',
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

create function private.derive_sourcing_run_routes(
  p_strategy_version_id uuid,
  p_request jsonb,
  p_requested_batch_size integer,
  p_as_of_date date,
  p_api_version text,
  p_compiler_id text,
  p_mapping_contract_id text
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select private.derive_sourcing_run_routes_from_filters(
    version_row.filters_json, p_request, p_requested_batch_size, p_as_of_date,
    p_api_version, p_compiler_id, p_mapping_contract_id
  )
  from app.strategy_versions version_row
  where version_row.id = p_strategy_version_id
$function$;

-- Freeze derived routes with the latest fresh pool estimate for the exact
-- route filter of the exact Strategy version, when one exists.
create function private.freeze_sourcing_run_routes(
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
      sourcing_run_id, route_ordinal, child_id, intent, sort, share_percent,
      requested_limit, filter_hash, request_json, request_hash,
      max_credits_milli, probe_total_count, probe_observed_at
    ) values (
      p_sourcing_run_id, (route ->> 'ordinal')::smallint,
      route ->> 'childId', route ->> 'intent', route ->> 'sort',
      (route ->> 'share')::integer, (route ->> 'limit')::integer,
      route ->> 'filterHash', route -> 'request', route ->> 'requestHash',
      (route ->> 'limit')::bigint * 30, estimate.total_count,
      estimate.observed_at
    );
  end loop;
end
$function$;

select private.a5_22_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  array[
    '  captured_at timestamptz;',
    '  select run_row.* into prior_run from app.sourcing_runs run_row',
    $old$    p_reserved_search_milli_credits,p_reserved_search_milli_credits,0,1,1
  );$old$
  ],
  array[
    E'  captured_at timestamptz;\n  routes_value jsonb;',
    $new$  routes_value:=private.derive_sourcing_run_routes(
    p_expected_strategy_version_id,p_request_json,p_requested_batch_size,
    p_as_of_date_utc,'2025-11-01','strategy-crustdata-compiler-v3',
    'crust-person-search-2025-11-01.strategy-filters-v3'
  );
  if routes_value is null or exists (
    select 1 from pg_catalog.jsonb_array_elements(routes_value) route_item
    where not private.sourcing_run_route_request_is_valid(route_item->'request')
      or pg_catalog.octet_length(private.strategy_canonical_json(
        private.sourcing_run_route_dispatch_request(
          route_item->'request',p_request_json
        )
      ))>262144
  ) then
    delete from app.idempotency_records where id=claim.id;
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale_request'
    );
  end if;

  select run_row.* into prior_run from app.sourcing_runs run_row$new$,
    $new$    p_reserved_search_milli_credits,p_reserved_search_milli_credits,0,1,1
  );
  perform private.freeze_sourcing_run_routes(
    created_run_id,p_expected_strategy_version_id,routes_value
  );$new$
  ]
);

-- Route-aware Search reservation. A historical Run without route rows reads
-- its single frozen request as route 0.
select private.a5_22_patch_function(
  'private.reserve_sourcing_search_attempt(uuid,bigint,uuid)',
  array[
    'p_expected_generation bigint, p_correlation_id uuid)',
    '  idempotency_value text;',
    $old$    or exclusion_count_value>detail_record.provider_exclusion_maximum
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;$old$,
    '      < detail_record.initial_search_credit_ceiling_milli::numeric/1000',
    $old$      and receipt_row.selected_for_ingestion
  ) then$old$,
    $old$    and attempt_row.endpoint='search'
  order by attempt_row.attempt_number desc limit 1 for update;$old$,
    '    where authorization_row.sourcing_run_id=run_record.id for update;',
    $old$      or replacement_record.maximum_credits_milli
        <>detail_record.initial_search_credit_ceiling_milli$old$,
    '  if retained_credits_milli+detail_record.initial_search_credit_ceiling_milli',
    $old$  idempotency_value:='search:'||run_record.id::text||':'
    ||p_expected_generation::text||':'||attempt_number_value::text;$old$,
    $old$    lease_expires_at
  ) values (
    attempt_id_value,connection_record.id,'crust','search','sourcing_run',
    run_record.id,run_record.id,p_expected_generation,attempt_number_value,
    idempotency_value,detail_record.request_hash,
    run_record.requested_batch_size,
    detail_record.initial_search_credit_ceiling_milli,'reserved',
    claim_token_value,permit_id_value,now_value+interval '2 minutes'
  );$old$,
    $old$    'maxCreditsMilli',detail_record.initial_search_credit_ceiling_milli,
    'request',run_record.provider_query_json,
    'requestHash',detail_record.request_hash$old$
  ],
  array[
    'p_expected_generation bigint, p_route_ordinal integer, p_correlation_id uuid)',
    $new$  idempotency_value text;
  route_count integer;
  route_record app.sourcing_run_routes%rowtype;
  route_request jsonb;
  route_request_hash text;
  route_limit integer;
  route_ceiling_milli bigint;$new$,
    $new$    or exclusion_count_value>detail_record.provider_exclusion_maximum
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select pg_catalog.count(*)::integer into route_count
  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id=run_record.id;
  if p_route_ordinal is null or p_route_ordinal not between 0 and 3
    or (route_count=0 and p_route_ordinal<>0)
    or (route_count>0 and p_route_ordinal>=route_count)
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if route_count=0 then
    route_request:=run_record.provider_query_json;
    route_request_hash:=detail_record.request_hash;
    route_limit:=run_record.requested_batch_size;
    route_ceiling_milli:=detail_record.initial_search_credit_ceiling_milli;
  else
    select route_row.* into route_record from app.sourcing_run_routes route_row
    where route_row.sourcing_run_id=run_record.id
      and route_row.route_ordinal=p_route_ordinal;
    route_request:=private.sourcing_run_route_dispatch_request(
      route_record.request_json,run_record.provider_query_json
    );
    route_request_hash:=route_record.request_hash;
    route_limit:=route_record.requested_limit;
    route_ceiling_milli:=route_record.max_credits_milli;
    if route_record.request_hash<>private.strategy_sha256(
        private.strategy_canonical_json(pg_catalog.jsonb_build_object(
          'apiVersion',detail_record.api_version,
          'compilerId',detail_record.compiler_id,
          'mappingContractId',detail_record.mapping_contract_id,
          'request',route_request
        ))
      )
      or not private.sourcing_run_route_request_is_valid(route_record.request_json)
    then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
    end if;
  end if;$new$,
    '      < route_ceiling_milli::numeric/1000',
    $new$      and receipt_row.route_ordinal=p_route_ordinal
      and receipt_row.selected_for_ingestion
  ) then$new$,
    $new$    and attempt_row.endpoint='search'
    and attempt_row.route_ordinal=p_route_ordinal
  order by attempt_row.attempt_number desc limit 1 for update;$new$,
    $new$    where authorization_row.sourcing_run_id=run_record.id
      and authorization_row.route_ordinal=p_route_ordinal for update;$new$,
    $new$      or replacement_record.maximum_credits_milli
        <>route_ceiling_milli$new$,
    '  if retained_credits_milli+route_ceiling_milli',
    $new$  idempotency_value:='search:'||run_record.id::text||':'
    ||p_expected_generation::text||':'
    ||case when p_route_ordinal=0 then ''
      else 'r'||p_route_ordinal::text||':' end
    ||attempt_number_value::text;$new$,
    $new$    lease_expires_at,route_ordinal
  ) values (
    attempt_id_value,connection_record.id,'crust','search','sourcing_run',
    run_record.id,run_record.id,p_expected_generation,attempt_number_value,
    idempotency_value,route_request_hash,
    route_limit,
    route_ceiling_milli,'reserved',
    claim_token_value,permit_id_value,now_value+interval '2 minutes',
    p_route_ordinal
  );$new$,
    $new$    'maxCreditsMilli',route_ceiling_milli,
    'request',route_request,
    'requestHash',route_request_hash$new$
  ]
);

select private.a5_22_patch_function(
  'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid)',
  array[
    'p_expected_generation bigint, p_claim_token uuid,',
    $old$  if attempt_record.state='calling'
    and attempt_record.work_id=p_sourcing_run_id$old$,
    $old$  if attempt_record.state<>'reserved'
    or attempt_record.work_id<>p_sourcing_run_id$old$
  ],
  array[
    'p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid,',
    $new$  if attempt_record.state='calling'
    and attempt_record.route_ordinal=p_route_ordinal
    and attempt_record.work_id=p_sourcing_run_id$new$,
    $new$  if attempt_record.state<>'reserved'
    or attempt_record.route_ordinal is distinct from p_route_ordinal
    or attempt_record.work_id<>p_sourcing_run_id$new$
  ]
);

-- The Run moves to evaluating once every route has a completed receipt;
-- until then the job waits for the next route's reservation.
create function private.sourcing_run_selected_returned_count(
  p_sourcing_run_id uuid,
  p_generation bigint
)
returns integer
language sql
stable
set search_path = ''
as $function$
  select coalesce(pg_catalog.sum(receipt_row.returned_count), 0)::integer
  from app.sourcing_search_receipts receipt_row
  where receipt_row.sourcing_run_id = p_sourcing_run_id
    and receipt_row.generation = p_generation
    and receipt_row.selected_for_ingestion
$function$;

create function private.settle_sourcing_run_route_retrieval(
  p_sourcing_run_id uuid,
  p_job_run_id uuid,
  p_generation bigint,
  p_now timestamptz
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  route_count integer;
  completed_count integer;
  returned_total integer;
  ingested_total integer;
  quarantined_total integer;
begin
  select greatest(pg_catalog.count(*), 1)::integer into route_count
  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = p_sourcing_run_id;
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(receipt_row.returned_count), 0)::integer,
    coalesce(pg_catalog.sum(receipt_row.ingested_count), 0)::integer,
    coalesce(pg_catalog.sum(receipt_row.quarantined_count), 0)::integer
  into completed_count, returned_total, ingested_total, quarantined_total
  from app.sourcing_search_receipts receipt_row
  where receipt_row.sourcing_run_id = p_sourcing_run_id
    and receipt_row.generation = p_generation
    and receipt_row.selected_for_ingestion
    and receipt_row.ingestion_state = 'completed';
  if completed_count >= route_count then
    update app.job_runs job_row set status = 'succeeded', claim_token = null,
      lease_expires_at = null, heartbeat_at = p_now, completed_at = p_now,
      output_summary_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'returnedCount', returned_total,
        'ingestedCount', ingested_total, 'quarantinedCount', quarantined_total
      ), error_code = null
    where job_row.id = p_job_run_id;
    update app.sourcing_runs run_row set status = 'evaluating',
      returned_count = returned_total
    where run_row.id = p_sourcing_run_id;
  else
    update app.job_runs job_row set status = 'pending', claim_token = null,
      lease_expires_at = null, heartbeat_at = p_now, error_code = null
    where job_row.id = p_job_run_id;
    update app.sourcing_runs run_row set returned_count = returned_total
    where run_row.id = p_sourcing_run_id;
  end if;
end
$function$;

select private.a5_22_patch_function(
  'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,uuid,uuid,uuid,jsonb)',
  array[
    'p_expected_generation bigint, p_claim_token uuid,',
    E'  if attempt_record.id is null or connection_record.id is null\n',
    '        and newer_attempt.attempt_number>attempt_record.attempt_number',
    '        and existing_receipt.selected_for_ingestion',
    $old$      quarantined_count,observed_at,completed_at
    ) values ($old$,
    $old$      case when not receipt_is_selected or accepted_count=0
        then now_value end
    );$old$,
    $old$    update app.job_runs job_row set status='succeeded',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,completed_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'schemaVersion',1,'returnedCount',quarantine_count,
        'ingestedCount',0,'quarantinedCount',quarantine_count
      ),error_code=null
    where job_row.id=p_job_run_id;
    update app.sourcing_runs run_row set status='evaluating',
      returned_count=quarantine_count where run_row.id=p_sourcing_run_id;$old$,
    '    set returned_count=accepted_count+quarantine_count'
  ],
  array[
    'p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid,',
    E'  if attempt_record.id is null or connection_record.id is null\n    or attempt_record.route_ordinal is distinct from p_route_ordinal\n',
    E'        and newer_attempt.route_ordinal=attempt_record.route_ordinal\n        and newer_attempt.attempt_number>attempt_record.attempt_number',
    E'        and existing_receipt.route_ordinal=attempt_record.route_ordinal\n        and existing_receipt.selected_for_ingestion',
    $new$      quarantined_count,observed_at,completed_at,route_ordinal
    ) values ($new$,
    $new$      case when not receipt_is_selected or accepted_count=0
        then now_value end,
      attempt_record.route_ordinal
    );$new$,
    $new$    perform private.settle_sourcing_run_route_retrieval(
      p_sourcing_run_id,p_job_run_id,p_expected_generation,now_value
    );$new$,
    $new$    set returned_count=private.sourcing_run_selected_returned_count(
      p_sourcing_run_id,p_expected_generation
    )$new$
  ]
);

select private.a5_22_patch_function(
  'private.load_sourcing_search_receipt(uuid,bigint,uuid)',
  array[
    'p_expected_generation bigint, p_correlation_id uuid)',
    '    and receipt_row.selected_for_ingestion;'
  ],
  array[
    'p_expected_generation bigint, p_route_ordinal integer, p_correlation_id uuid)',
    E'    and receipt_row.route_ordinal=p_route_ordinal\n    and receipt_row.selected_for_ingestion;'
  ]
);

select private.a5_22_patch_function(
  'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,uuid)',
  array[
    'p_expected_generation bigint, p_maximum_rows integer,',
    '  finished boolean;',
    '    and receipt_row.selected_for_ingestion for update;',
    $old$    ) then
      update app.sourcing_search_receipt_rows candidate
      set state='quarantined',quarantine_reason='duplicate_person',
        shape_evidence_json=pg_catalog.jsonb_build_object(
          'schemaVersion',1,'reason','duplicate_person'
        ),processed_at=now_value$old$,
    $old$      sourcing_run_id,receipt_id,receipt_row_id,provider_rank,
      person_id,profile_snapshot_id
    ) values (
      p_sourcing_run_id,receipt_record.id,row_record.id,
      row_record.provider_ordinal+1,person_id_value,snapshot_id_value
    );$old$,
    $old$  if finished then
    update app.job_runs job_row set status='succeeded',claim_token=null,
      lease_expires_at=null,heartbeat_at=now_value,completed_at=now_value,
      output_summary_json=pg_catalog.jsonb_build_object(
        'schemaVersion',1,'returnedCount',receipt_record.returned_count,
        'ingestedCount',receipt_record.ingested_count,
        'quarantinedCount',receipt_record.quarantined_count
      ),error_code=null
    where job_row.id=job_record.id;
    update app.sourcing_runs run_row set status='evaluating',
      returned_count=receipt_record.returned_count
    where run_row.id=p_sourcing_run_id;
  else$old$
  ],
  array[
    'p_expected_generation bigint, p_route_ordinal integer, p_maximum_rows integer,',
    E'  finished boolean;\n  duplicate_reason text;',
    E'    and receipt_row.route_ordinal=p_route_ordinal\n    and receipt_row.selected_for_ingestion for update;',
    $new$    ) then
      duplicate_reason:=case when exists (
        select 1 from app.sourcing_search_profile_references other_route
        where other_route.sourcing_run_id=p_sourcing_run_id
          and other_route.person_id=person_id_value
          and other_route.route_ordinal<>p_route_ordinal
      ) then 'duplicate_across_routes' else 'duplicate_person' end;
      update app.sourcing_search_receipt_rows candidate
      set state='quarantined',quarantine_reason=duplicate_reason,
        shape_evidence_json=pg_catalog.jsonb_build_object(
          'schemaVersion',1,'reason',duplicate_reason
        ),processed_at=now_value$new$,
    $new$      sourcing_run_id,receipt_id,receipt_row_id,provider_rank,
      person_id,profile_snapshot_id,route_ordinal
    ) values (
      p_sourcing_run_id,receipt_record.id,row_record.id,
      row_record.provider_ordinal+1,person_id_value,snapshot_id_value,
      p_route_ordinal
    );$new$,
    $new$  if finished then
    perform private.settle_sourcing_run_route_retrieval(
      p_sourcing_run_id,job_record.id,p_expected_generation,now_value
    );
  else$new$
  ]
);

-- Historical three- and four-argument callers keep their exact meaning.
create or replace function private.reserve_sourcing_search_attempt(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.reserve_sourcing_search_attempt(
    p_sourcing_run_id, p_expected_generation, 0, p_correlation_id
  )
$function$;

create or replace function private.mark_sourcing_search_attempt_calling(
  p_attempt_id uuid,
  p_job_run_id uuid,
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_claim_token uuid,
  p_permit_id uuid,
  p_correlation_id uuid
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.mark_sourcing_search_attempt_calling(
    p_attempt_id, p_job_run_id, p_sourcing_run_id, p_expected_generation, 0,
    p_claim_token, p_permit_id, p_correlation_id
  )
$function$;

create or replace function private.settle_sourcing_search_attempt(
  p_attempt_id uuid,
  p_job_run_id uuid,
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_claim_token uuid,
  p_permit_id uuid,
  p_correlation_id uuid,
  p_result jsonb
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.settle_sourcing_search_attempt(
    p_attempt_id, p_job_run_id, p_sourcing_run_id, p_expected_generation, 0,
    p_claim_token, p_permit_id, p_correlation_id, p_result
  )
$function$;

create or replace function private.load_sourcing_search_receipt(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select private.load_sourcing_search_receipt(
    p_sourcing_run_id, p_expected_generation, 0, p_correlation_id
  )
$function$;

create or replace function private.ingest_sourcing_search_receipt_chunk(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_maximum_rows integer,
  p_correlation_id uuid
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.ingest_sourcing_search_receipt_chunk(
    p_sourcing_run_id, p_expected_generation, 0, p_maximum_rows,
    p_correlation_id
  )
$function$;

-- A replacement belongs to the refused route: it authorizes that route's
-- ceiling once, and every route together stays within twice the initial one.
select private.a5_22_patch_function(
  'private.authorize_sourcing_search_replacement(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid)',
  array[
    $old$      select 1 from app.sourcing_search_replacement_authorizations
      where sourcing_run_id=p_sourcing_run_id
    )$old$,
    $old$  set authorized_search_credit_ceiling_milli=
    detail_row.initial_search_credit_ceiling_milli*2
  where detail_row.job_run_id=detail_record.job_run_id
    and detail_row.authorized_search_credit_ceiling_milli
      =detail_row.initial_search_credit_ceiling_milli;$old$,
    $old$    normalized_reason,maximum_credits_milli,idempotency_key,correlation_id
  ) values (
    created_id,p_sourcing_run_id,p_expected_generation,
    p_predecessor_attempt_id,p_actor_member_id,normalized_reason,
    detail_record.initial_search_credit_ceiling_milli,
    p_idempotency_key::text,p_correlation_id
  );$old$,
    $old$'maximumCreditsMilli',detail_record.initial_search_credit_ceiling_milli$old$
  ],
  array[
    $new$      select 1 from app.sourcing_search_replacement_authorizations
      where sourcing_run_id=p_sourcing_run_id
        and route_ordinal=prior_attempt.route_ordinal
    )$new$,
    $new$  set authorized_search_credit_ceiling_milli=
    detail_row.authorized_search_credit_ceiling_milli
      +prior_attempt.max_credits_milli
  where detail_row.job_run_id=detail_record.job_run_id
    and detail_row.authorized_search_credit_ceiling_milli
      +prior_attempt.max_credits_milli
      <=detail_row.initial_search_credit_ceiling_milli*2;$new$,
    $new$    normalized_reason,maximum_credits_milli,idempotency_key,correlation_id,
    route_ordinal
  ) values (
    created_id,p_sourcing_run_id,p_expected_generation,
    p_predecessor_attempt_id,p_actor_member_id,normalized_reason,
    prior_attempt.max_credits_milli,
    p_idempotency_key::text,p_correlation_id,prior_attempt.route_ordinal
  );$new$,
    $new$'maximumCreditsMilli',prior_attempt.max_credits_milli$new$
  ],
  array[1, 1, 1, 2]
);

-- Surfacing starts once every selected route receipt is completed and no
-- route Search is still reserved or calling; routes surface in route order.
select private.a5_22_patch_function(
  'private.surface_sourcing_run_results(uuid,bigint,integer,uuid)',
  array[
    $old$    and receipt_row.selected_for_ingestion;
  if receipt_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  if receipt_record.ingestion_state<>'completed' then$old$,
    '    order by reference_row.provider_rank,reference_row.id'
  ],
  array[
    $new$    and receipt_row.selected_for_ingestion
  order by receipt_row.route_ordinal limit 1;
  if receipt_record.id is null then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','stale'
    );
  end if;
  if exists (
      select 1 from app.sourcing_search_receipts pending_receipt
      where pending_receipt.sourcing_run_id=run_record.id
        and pending_receipt.generation=p_expected_generation
        and pending_receipt.selected_for_ingestion
        and pending_receipt.ingestion_state<>'completed'
    ) or exists (
      select 1 from app.sourcing_provider_attempts active_attempt
      where active_attempt.sourcing_run_id=run_record.id
        and active_attempt.endpoint='search'
        and active_attempt.generation=p_expected_generation
        and active_attempt.state in ('reserved','calling')
    ) then$new$,
    '    order by reference_row.route_ordinal,reference_row.provider_rank,reference_row.id'
  ]
);

-- A refused or unknown route beside a succeeded one leaves the Run partially
-- completed; a route without any attempt or receipt is still incomplete.
select private.a5_22_patch_function(
  'private.reconcile_sourcing_run(uuid,uuid)',
  array[
    $old$      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
      )
  ) then 1 else 0 end into search_failure_count;$old$,
    $old$            from app.sourcing_search_replacement_authorizations auth_row
            where auth_row.sourcing_run_id=p_sourcing_run_id
          )
        )
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
  );$old$
  ],
  array[
    $new$      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.route_ordinal=attempt_row.route_ordinal
          and receipt_row.selected_for_ingestion
      )
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
          and auth_row.route_ordinal=attempt_row.route_ordinal
      )
  ) then 1 else 0 end into search_failure_count;$new$,
    $new$            from app.sourcing_search_replacement_authorizations auth_row
            where auth_row.sourcing_run_id=p_sourcing_run_id
              and auth_row.route_ordinal=attempt_row.route_ordinal
          )
        )
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.route_ordinal=attempt_row.route_ordinal
          and receipt_row.selected_for_ingestion
      )
  );
  -- Once retrieval has started, every route must have been attempted or have a
  -- receipt; a Run whose retrieval never started reconciles as before.
  receipt_incomplete:=receipt_incomplete or exists(
    select 1 from app.sourcing_provider_attempts started_attempt
    where started_attempt.sourcing_run_id=p_sourcing_run_id
      and started_attempt.endpoint='search'
      and started_attempt.generation=detail_record.work_generation
  ) and exists(
    select 1 from app.sourcing_run_routes route_row
    where route_row.sourcing_run_id=p_sourcing_run_id
      and not exists(
        select 1 from app.sourcing_provider_attempts route_attempt
        where route_attempt.sourcing_run_id=p_sourcing_run_id
          and route_attempt.endpoint='search'
          and route_attempt.generation=detail_record.work_generation
          and route_attempt.route_ordinal=route_row.route_ordinal
      )
      and not exists(
        select 1 from app.sourcing_search_receipts route_receipt
        where route_receipt.sourcing_run_id=p_sourcing_run_id
          and route_receipt.generation=detail_record.work_generation
          and route_receipt.route_ordinal=route_row.route_ordinal
          and route_receipt.selected_for_ingestion
      )
  );$new$
  ]
);

-- Recovery resumes each route's persisted receipt; it never enters Search.
select private.a5_22_patch_function(
  'private.recover_sourcing_work(integer,integer,uuid)',
  array[
    $old$            and not exists(
              select 1 from app.sourcing_search_receipts receipt_row
              where receipt_row.sourcing_run_id=run_row.id
                and receipt_row.selected_for_ingestion
            )$old$,
    $old$          where detail_row.sourcing_run_id=run_record.id)
      )
    );$old$
  ],
  array[
    $new$            and not exists(
              select 1 from app.sourcing_search_receipts receipt_row
              where receipt_row.sourcing_run_id=run_row.id
                and receipt_row.route_ordinal=attempt_row.route_ordinal
                and receipt_row.selected_for_ingestion
            )$new$,
    $new$          where detail_row.sourcing_run_id=run_record.id),
        'routeOrdinals',(select coalesce(pg_catalog.jsonb_agg(
            receipt_row.route_ordinal order by receipt_row.route_ordinal
          ),'[]'::jsonb)
          from app.sourcing_search_receipts receipt_row
          where receipt_row.sourcing_run_id=run_record.id
            and receipt_row.selected_for_ingestion
            and receipt_row.ingestion_state in ('pending','processing'))
      )
    );$new$
  ]
);

-- Retry missing quotes and authorizes one replacement for every refused or
-- unknown route that has neither a receipt nor an authorization.
select private.a5_22_patch_function(
  'private.load_sourcing_run_retry_quote(uuid,uuid,uuid,uuid,bigint,bigint,text)',
  array[
    $old$  select exists(
    select 1 from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=p_sourcing_run_id
      and attempt_row.endpoint='search'
      and attempt_row.generation=p_expected_generation
      and attempt_row.state in ('refused','unknown')
      and attempt_row.possible_dispatch_at is not null
      and not exists(
        select 1 from app.sourcing_search_replacement_authorizations auth_row
        where auth_row.sourcing_run_id=p_sourcing_run_id
      )
      and not exists(
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id=p_sourcing_run_id
          and receipt_row.selected_for_ingestion
      )
  ) into search_required;$old$,
    $old$  additional_search:=case when search_required
    then detail_record.initial_search_credit_ceiling_milli else 0 end;$old$
  ],
  array[
    $new$  select pg_catalog.count(*)>0,
    coalesce(pg_catalog.sum(attempt_row.max_credits_milli),0)::bigint
  into search_required,additional_search
  from app.sourcing_provider_attempts attempt_row
  where attempt_row.sourcing_run_id=p_sourcing_run_id
    and attempt_row.endpoint='search'
    and attempt_row.generation=p_expected_generation
    and attempt_row.attempt_number=1
    and attempt_row.state in ('refused','unknown')
    and attempt_row.possible_dispatch_at is not null
    and not exists(
      select 1 from app.sourcing_search_replacement_authorizations auth_row
      where auth_row.sourcing_run_id=p_sourcing_run_id
        and auth_row.route_ordinal=attempt_row.route_ordinal
    )
    and not exists(
      select 1 from app.sourcing_search_receipts receipt_row
      where receipt_row.sourcing_run_id=p_sourcing_run_id
        and receipt_row.route_ordinal=attempt_row.route_ordinal
        and receipt_row.selected_for_ingestion
    );$new$,
    '  additional_search:=coalesce(additional_search,0);'
  ]
);

select private.a5_22_patch_function(
  'private.retry_sourcing_run_missing(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid)',
  array[
    $old$    select attempt_row.id into search_predecessor
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id=run_record.id
      and attempt_row.endpoint='search'
      and attempt_row.generation=p_expected_generation
      and attempt_row.state in ('refused','unknown')
    order by attempt_row.attempt_number desc limit 1 for update;
    child_result:=private.authorize_sourcing_search_replacement(
      p_actor_member_id,p_actor_auth_user_id,run_record.id,
      p_expected_generation,search_predecessor,normalized_reason,
      pg_catalog.gen_random_uuid(),p_correlation_id
    );
    if child_result->>'outcome' not in ('authorized','replayed') then
      raise exception using errcode='40001',
        message='Aggregate Search replacement authorization changed.';
    end if;
    search_authorized:=true;$old$
  ],
  array[
    $new$    for search_predecessor in
      select attempt_row.id
      from app.sourcing_provider_attempts attempt_row
      where attempt_row.sourcing_run_id=run_record.id
        and attempt_row.endpoint='search'
        and attempt_row.generation=p_expected_generation
        and attempt_row.attempt_number=1
        and attempt_row.state in ('refused','unknown')
        and attempt_row.possible_dispatch_at is not null
        and not exists(
          select 1 from app.sourcing_search_replacement_authorizations auth_row
          where auth_row.sourcing_run_id=run_record.id
            and auth_row.route_ordinal=attempt_row.route_ordinal
        )
        and not exists(
          select 1 from app.sourcing_search_receipts receipt_row
          where receipt_row.sourcing_run_id=run_record.id
            and receipt_row.route_ordinal=attempt_row.route_ordinal
            and receipt_row.selected_for_ingestion
        )
      order by attempt_row.route_ordinal
      for update of attempt_row
    loop
      child_result:=private.authorize_sourcing_search_replacement(
        p_actor_member_id,p_actor_auth_user_id,run_record.id,
        p_expected_generation,search_predecessor,normalized_reason,
        pg_catalog.gen_random_uuid(),p_correlation_id
      );
      if child_result->>'outcome' not in ('authorized','replayed') then
        raise exception using errcode='40001',
          message='Aggregate Search replacement authorization changed.';
      end if;
      search_authorized:=true;
    end loop;
    if not search_authorized then
      raise exception using errcode='40001',
        message='Aggregate Search replacement authorization changed.';
    end if;$new$
  ]
);

-- A named-route pool estimate is keyed by the route's root child.
select private.a5_22_patch_function(
  'private.admit_strategy_pool_probe(uuid,uuid,uuid,uuid,text,text,text,text,text,text,uuid,uuid)',
  array[
    E'    or p_route_id is not null\n',
    '    or version_record.filters_schema_version is distinct from 3',
    '  where strategy_version_id = p_strategy_version_id and route_id is null',
    '    probe_id_value, p_role_id, p_strategy_version_id, null, p_compiler_id,'
  ],
  array[
    E'    or (p_route_id is not null\n      and p_route_id !~ ''^[a-z][a-z0-9_]{0,63}$'')\n',
    $new$    or version_record.filters_schema_version is distinct from 3
    or (p_route_id is not null and not exists (
      select 1
      from pg_catalog.jsonb_array_elements(
        coalesce(version_record.filters_json -> 'routes', '[]'::jsonb)
      ) route_item
      where route_item ->> 'childId' = p_route_id
    ))$new$,
    '  where strategy_version_id = p_strategy_version_id and route_id is not distinct from p_route_id',
    '    probe_id_value, p_role_id, p_strategy_version_id, p_route_id, p_compiler_id,'
  ]
);

-- After every route has been attempted, a Run with at least one completed
-- route receipt moves to evaluating so its results surface; failed routes
-- stay visible to reconciliation and member-authorized replacement.
create function private.finish_sourcing_run_route_retrieval(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  job_record app.job_runs%rowtype;
  latest_attempt app.sourcing_provider_attempts%rowtype;
  route_count integer;
  route_index integer;
  completed_count integer := 0;
  now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id = p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  perform 1 from app.companies where id = detail_record.company_id for update;
  perform 1 from app.roles where id = detail_record.role_id for update;
  perform 1 from app.company_brains where id = detail_record.company_brain_id for update;
  perform 1 from app.role_brains where id = detail_record.role_brain_id for update;
  perform 1 from app.strategies where id = detail_record.strategy_id for update;
  perform 1 from app.feedback_events
    where role_id = detail_record.role_id order by id for update;
  select run_row.* into run_record from app.sourcing_runs run_row
  where run_row.id = p_sourcing_run_id for update;
  select job_row.* into job_record from app.job_runs job_row
  where job_row.id = detail_record.job_run_id for update;
  if detail_record.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  -- The last route's ingestion may already have finished retrieval; a replay
  -- reports the same route counts as the transition did.
  if run_record.status = 'evaluating' then
    select greatest(pg_catalog.count(*), 1)::integer into route_count
    from app.sourcing_run_routes route_row
    where route_row.sourcing_run_id = p_sourcing_run_id;
    select pg_catalog.count(distinct receipt_row.route_ordinal)::integer
    into completed_count
    from app.sourcing_search_receipts receipt_row
    where receipt_row.sourcing_run_id = p_sourcing_run_id
      and receipt_row.generation = p_expected_generation
      and receipt_row.selected_for_ingestion
      and receipt_row.ingestion_state = 'completed';
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','evaluating',
      'completedRouteCount',completed_count,
      'failedRouteCount',route_count - completed_count
    );
  end if;
  if run_record.status not in ('running', 'partially_completed') then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select greatest(pg_catalog.count(*), 1)::integer into route_count
  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = p_sourcing_run_id;
  for route_index in 0 .. route_count - 1 loop
    if exists (
      select 1 from app.sourcing_search_receipts receipt_row
      where receipt_row.sourcing_run_id = p_sourcing_run_id
        and receipt_row.generation = p_expected_generation
        and receipt_row.route_ordinal = route_index
        and receipt_row.selected_for_ingestion
    ) then
      if exists (
        select 1 from app.sourcing_search_receipts receipt_row
        where receipt_row.sourcing_run_id = p_sourcing_run_id
          and receipt_row.generation = p_expected_generation
          and receipt_row.route_ordinal = route_index
          and receipt_row.selected_for_ingestion
          and receipt_row.ingestion_state <> 'completed'
      ) then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','incomplete');
      end if;
      completed_count := completed_count + 1;
      continue;
    end if;
    select attempt_row.* into latest_attempt
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id = p_sourcing_run_id
      and attempt_row.endpoint = 'search'
      and attempt_row.generation = p_expected_generation
      and attempt_row.route_ordinal = route_index
    order by attempt_row.attempt_number desc
    limit 1;
    if latest_attempt.id is null
      or latest_attempt.state not in ('refused', 'unknown')
      or latest_attempt.possible_dispatch_at is null
      or (
        latest_attempt.attempt_number = 1
        and exists (
          select 1 from app.sourcing_search_replacement_authorizations auth_row
          where auth_row.sourcing_run_id = p_sourcing_run_id
            and auth_row.route_ordinal = route_index
        )
      )
    then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','incomplete');
    end if;
  end loop;
  if completed_count = 0 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','no_receipt');
  end if;
  update app.job_runs job_row set status = 'pending', claim_token = null,
    lease_expires_at = null, heartbeat_at = now_value
  where job_row.id = job_record.id and job_row.status = 'processing';
  update app.sourcing_runs run_row set status = 'evaluating',
    returned_count = private.sourcing_run_selected_returned_count(
      p_sourcing_run_id, p_expected_generation
    )
  where run_row.id = p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','evaluating',
    'completedRouteCount',completed_count,
    'failedRouteCount',route_count - completed_count
  );
end
$function$;

create function private.load_sourcing_run_route_plan(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  detail_record app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  route_count integer;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select detail_row.* into detail_record from app.sourcing_run_jobs detail_row
  where detail_row.sourcing_run_id = p_sourcing_run_id;
  if detail_record.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select job_row.* into job_record from app.job_runs job_row
  where job_row.id = detail_record.job_run_id;
  if detail_record.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select greatest(pg_catalog.count(*), 1)::integer into route_count
  from app.sourcing_run_routes route_row
  where route_row.sourcing_run_id = p_sourcing_run_id;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','routeCount',route_count
  );
end
$function$;

-- Member read of one Run's routes: frozen plan, Search and ingestion state,
-- and the people each route lost to an earlier route's duplicate.
create function private.load_sourcing_run_routes(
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
      'intent', route_row.intent, 'sort', route_row.sort,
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
      'ordinal', 0, 'childId', null, 'intent', null,
      'sort', case run_record.provider_query_json -> 'sorts'
        when private.sourcing_route_sort_wire('provider_id') then 'provider_id'
        else 'profile_updated' end,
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
        'duplicateAcrossRoutesCount', duplicate_count
      )
    );
  end loop;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','available',
    'sourcingRunId',run_record.id,'routes',routes
  );
end
$function$;

drop function private.a5_22_patch_function(
  pg_catalog.regprocedure, text[], text[], integer[]
);

revoke all privileges on function
  private.sourcing_route_sort_wire(text),
  private.allocate_sourcing_route_limits(integer,integer[]),
  private.sourcing_run_route_dispatch_request(jsonb,jsonb),
  private.sourcing_run_route_request_is_valid(jsonb),
  private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text),
  private.derive_sourcing_run_routes(uuid,jsonb,integer,date,text,text,text),
  private.freeze_sourcing_run_routes(uuid,uuid,jsonb),
  private.protect_sourcing_run_routes(),
  private.sourcing_run_selected_returned_count(uuid,bigint),
  private.settle_sourcing_run_route_retrieval(uuid,uuid,bigint,timestamptz),
  private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid),
  private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid),
  private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb),
  private.load_sourcing_search_receipt(uuid,bigint,integer,uuid),
  private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid),
  private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid),
  private.load_sourcing_run_route_plan(uuid,bigint,uuid),
  private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid),
  private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid),
  private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb),
  private.load_sourcing_search_receipt(uuid,bigint,integer,uuid),
  private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid),
  private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid),
  private.load_sourcing_run_route_plan(uuid,bigint,uuid)
to provena_worker;
grant execute on function
  private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)
to provena_web;

reset search_path;
reset role;
commit;
