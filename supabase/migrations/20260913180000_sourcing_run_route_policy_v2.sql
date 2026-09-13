-- PRO-210: the end-state String AI re-run exposed two route defects.
--
-- A recently-left company cohort resolved six companies and its narrowed
-- person pool counted 0, but nothing said why: the cohort might have no
-- recent leavers, or the template's current-title include might exclude
-- everyone between jobs. A released cohort now spends one more fenced
-- `limit: 1` count on the cohort condition alone and the allocation freezes
-- the closed cause. Under the new route policy a recently-left cohort matches
-- its template's title includes against past roles, never a current title.
--
-- Four routes at the 25-row route minimum filled a 100-row batch, so every
-- route was planned at 25 whatever its share. Capping the route count at
-- batch / minimum cannot help: floor(100 / 25) is already the four-route
-- maximum, and any share under 25 percent is pinned at 25 rows. A route share
-- is at least 10 percent and a batch at least 100 rows, so a 10-row minimum
-- lets every valid share be planned by its share at every batch size.
--
-- These three rules form one immutable route policy row that every Run pins;
-- earlier Runs pin the V1 row and keep the 25-row minimum, the current-title
-- cohort request and no cause count. Nothing here calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260913180000', '20260908022000', null);

-- Reviewed function bodies are patched so every untouched line keeps its
-- reviewed bytes. A patch that does not match its exact expected occurrence
-- count aborts the migration.
create function private.pro_210_replace(
  p_definition text,
  p_old text,
  p_new text,
  p_occurrences integer default 1
)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  occurrences integer;
begin
  occurrences := (
    pg_catalog.length(p_definition)
    - pg_catalog.length(pg_catalog.replace(p_definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from p_occurrences then
    raise exception 'PRO-210 could not patch: matched % time(s), expected %: %',
      occurrences, p_occurrences, pg_catalog.left(p_old, 80);
  end if;
  return pg_catalog.replace(p_definition, p_old, p_new);
end
$function$;

-- Immutable route policies. Exactly one is active; a Run pins the active one.
create table app.sourcing_run_route_policies (
  id text not null,
  schema_version integer not null,
  minimum_route_limit integer not null,
  cohort_probe_milli_credits_per_route bigint not null,
  cohort_only_person_probe boolean not null,
  recently_left_title_scope text not null,
  activated_at timestamptz,
  retired_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_route_policies_pkey primary key (id),
  constraint sourcing_run_route_policies_values_check check ((
    id ~ '^sourcing-run-routes-[0-9]{4}-[0-9]{2}-[0-9]{2}-v[1-9][0-9]{0,2}$'
    and schema_version = 1
    and minimum_route_limit between 1 and 100
    and (
      (cohort_only_person_probe and cohort_probe_milli_credits_per_route = 60)
      or (not cohort_only_person_probe
        and cohort_probe_milli_credits_per_route = 30)
    )
    and recently_left_title_scope in ('current', 'past')
    and (retired_at is null
      or (activated_at is not null and retired_at >= activated_at))
  ) is true)
);
create unique index sourcing_run_route_policies_one_active
  on app.sourcing_run_route_policies ((true))
  where activated_at is not null and retired_at is null;

comment on table app.sourcing_run_route_policies is
  'Immutable Sourcing Run route policies: the per-route row minimum, whether a released company cohort counts its cohort condition alone, and whether a recently-left cohort matches title includes against past roles. Each Run pins one. No Person data.';

create function private.protect_sourcing_run_route_policy()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE'
    or (new.id, new.schema_version, new.minimum_route_limit,
      new.cohort_probe_milli_credits_per_route, new.cohort_only_person_probe,
      new.recently_left_title_scope, new.created_at)
    is distinct from
      (old.id, old.schema_version, old.minimum_route_limit,
      old.cohort_probe_milli_credits_per_route, old.cohort_only_person_probe,
      old.recently_left_title_scope, old.created_at)
    or (old.activated_at is not null
      and new.activated_at is distinct from old.activated_at)
    or (old.retired_at is not null
      and new.retired_at is distinct from old.retired_at)
  then
    raise exception using errcode = '55000',
      message = 'Sourcing Run route policies are immutable.';
  end if;
  return new;
end
$function$;

create trigger sourcing_run_route_policies_immutable
before update or delete on app.sourcing_run_route_policies
for each row execute function private.protect_sourcing_run_route_policy();

alter table app.sourcing_run_route_policies enable row level security;
revoke all privileges on table app.sourcing_run_route_policies
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on table app.sourcing_run_route_policies to provena_backup;
create policy sourcing_run_route_policies_backup_select
  on app.sourcing_run_route_policies for select to provena_backup using (true);

insert into app.sourcing_run_route_policies (
  id, schema_version, minimum_route_limit,
  cohort_probe_milli_credits_per_route, cohort_only_person_probe,
  recently_left_title_scope, activated_at, retired_at
) values
  ('sourcing-run-routes-2026-09-12-v1', 1, 25, 30, false, 'current',
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp()),
  ('sourcing-run-routes-2026-09-13-v2', 1, 10, 60, true, 'past',
    pg_catalog.transaction_timestamp(), null);

-- Every existing Run keeps the V1 rules; new Runs pin the active policy.
alter table app.sourcing_run_jobs
  add column sourcing_run_route_policy_id text not null
    default 'sourcing-run-routes-2026-09-12-v1'
    references app.sourcing_run_route_policies(id) on delete restrict,
  drop constraint sourcing_run_jobs_company_cohort_probe_ceiling_check,
  add constraint sourcing_run_jobs_company_cohort_probe_ceiling_check
    check (company_cohort_probe_maximum_milli_credits between 0 and 240);
create index sourcing_run_jobs_route_policy_idx
  on app.sourcing_run_jobs(sourcing_run_route_policy_id);

do $protect_job$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.protect_sourcing_run_job()'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    'new.enrichment_maximum_milli_credits,new.company_cohort_probe_maximum_milli_credits,',
    'new.enrichment_maximum_milli_credits,new.company_cohort_probe_maximum_milli_credits,new.sourcing_run_route_policy_id,');
  definition := private.pro_210_replace(definition,
    'old.enrichment_maximum_milli_credits,old.company_cohort_probe_maximum_milli_credits,',
    'old.enrichment_maximum_milli_credits,old.company_cohort_probe_maximum_milli_credits,old.sourcing_run_route_policy_id,');
  execute definition;
end
$protect_job$;

-- Route limits under an explicit per-route minimum. The three-argument form
-- keeps its reviewed 25-row minimum for every earlier caller.
do $allocate_limits$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.allocate_sourcing_route_limits(integer,integer[],integer[])'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    'p_maximums integer[])', 'p_maximums integer[], p_minimum_limit integer)');
  definition := private.pro_210_replace(definition,
    'minimum_limit constant integer := 25;',
    'minimum_limit constant integer := p_minimum_limit;');
  definition := private.pro_210_replace(definition,
    E'  if route_count = 0 or p_batch_size is null\n',
    E'  if route_count = 0 or p_batch_size is null\n    or minimum_limit is null or minimum_limit < 1\n');
  execute definition;
end
$allocate_limits$;

do $derive_routes$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text)'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    'p_mapping_contract_id text)',
    'p_mapping_contract_id text, p_minimum_route_limit integer)');
  definition := private.pro_210_replace(definition,
    E'p_requested_batch_size, shares, maximums\n',
    E'p_requested_batch_size, shares, maximums, p_minimum_route_limit\n');
  execute definition;
end
$derive_routes$;

create function private.derive_sourcing_run_routes_with_minimum(
  p_minimum_route_limit integer,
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
    p_api_version, p_compiler_id, p_mapping_contract_id, p_minimum_route_limit
  )
  from app.strategy_versions version_row
  where version_row.id = p_strategy_version_id
$function$;

-- A stored route request may now carry as few as ten rows; the pinned policy,
-- not this shape check, decides a Run's minimum.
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
      then private.sourcing_ranked_request_is_valid(p_request, 10)
      else pg_catalog.jsonb_typeof(p_request -> 'limit') = 'number'
        and (p_request ->> 'limit') ~ '^[0-9]{1,3}$'
        and (p_request ->> 'limit')::integer between 10 and 500
        and private.sourcing_request_profile_schema_version(
          p_request || '{"limit":100}'::jsonb
        ) is not null
      end,
    false
  )
$function$;

alter table app.sourcing_run_routes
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
        kind in ('filtered', 'company_cohort')
        and query is null
        and sort in (
          'provider_id', 'recently_changed_jobs', 'profile_updated',
          'role_started', 'company_tenure'
        )
        and requested_limit between 10 and 500
        and request_json -> 'sorts' = private.sourcing_route_sort_wire(sort)
      )
      or (
        kind = 'ranked'
        and sort is null
        and child_id is not null
        and private.strategy_ranked_route_query_is_valid(query)
        and requested_limit between 10 and 100
        and not (request_json ? 'sorts')
        and request_json #>> '{search,query}' = query
      )
    )
  );

-- A new Run pins the active route policy, derives its route limits under that
-- policy's minimum and pins one or two cohort counts per cohort route.
do $request_run$
declare
  signature constant pg_catalog.regprocedure :=
    'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)';
  definition text := pg_catalog.pg_get_functiondef(signature);
begin
  definition := private.pro_210_replace(definition,
    E'  routes_value jsonb;\n',
    E'  routes_value jsonb;\n  route_policy app.sourcing_run_route_policies%rowtype;\n');
  definition := private.pro_210_replace(definition,
    'routes_value:=private.derive_sourcing_run_routes(',
    E'select policy_row.* into route_policy\n  from app.sourcing_run_route_policies policy_row\n  where policy_row.activated_at is not null and policy_row.retired_at is null;\n  routes_value:=private.derive_sourcing_run_routes_with_minimum(\n    route_policy.minimum_route_limit,');
  definition := private.pro_210_replace(definition,
    E'company_cohort_maximum_milli_credits,company_cohort_probe_maximum_milli_credits\n  ) values (',
    E'company_cohort_maximum_milli_credits,company_cohort_probe_maximum_milli_credits,\n    sourcing_run_route_policy_id\n  ) values (');
  definition := private.pro_210_replace(definition,
    E'    (select pg_catalog.count(*)*30\n      from pg_catalog.jsonb_array_elements(routes_value) route_item\n      where route_item->>''kind''=''company_cohort'')\n  );',
    E'    (select pg_catalog.count(*)*route_policy.cohort_probe_milli_credits_per_route\n      from pg_catalog.jsonb_array_elements(routes_value) route_item\n      where route_item->>''kind''=''company_cohort''),\n    route_policy.id\n  );');
  execute definition;
end
$request_run$;

-- A Run route probe is either the narrowed person request or, for a released
-- cohort, the cohort condition alone.
alter table app.strategy_pool_probes
  add column sourcing_probe_scope text not null default 'narrowed',
  add constraint strategy_pool_probes_sourcing_scope_check check (
    sourcing_probe_scope in ('narrowed', 'cohort_only')
    and (sourcing_run_id is not null or sourcing_probe_scope = 'narrowed')
  );
drop index app.strategy_pool_probes_sourcing_route_key;
create unique index strategy_pool_probes_sourcing_route_key
  on app.strategy_pool_probes(
    sourcing_run_id, sourcing_run_generation, sourcing_route_ordinal,
    sourcing_probe_scope
  )
  where sourcing_run_id is not null;

create or replace function private.guard_strategy_pool_probe()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' or old.status <> 'calling' or
    (new.id, new.role_id, new.strategy_version_id,
     new.strategy_generation_candidate_id, new.route_id, new.compiler_id,
     new.mapping_contract_id, new.as_of_date, new.filter_hash, new.request_hash,
     new.provider_connection_id, new.requested_by_member_id, new.claim_expires_at,
     new.correlation_id, new.created_at, new.sourcing_run_id,
     new.sourcing_run_generation, new.sourcing_route_ordinal,
     new.sourcing_probe_scope)
    is distinct from
    (old.id, old.role_id, old.strategy_version_id,
     old.strategy_generation_candidate_id, old.route_id, old.compiler_id,
     old.mapping_contract_id, old.as_of_date, old.filter_hash, old.request_hash,
     old.provider_connection_id, old.requested_by_member_id, old.claim_expires_at,
     old.correlation_id, old.created_at, old.sourcing_run_id,
     old.sourcing_run_generation, old.sourcing_route_ordinal,
     old.sourcing_probe_scope)
  then
    raise exception using errcode = '55000',
      message = 'Strategy pool probe history is immutable.';
  end if;
  return new;
end
$function$;

-- The scoped admission is the reviewed narrowed admission with a scope. A
-- cohort-only count is admitted only under a policy that allows it, and only
-- after the narrowed count settled below that policy's route minimum;
-- otherwise it answers `not_required` without a call. It counts the frozen
-- cohort condition alone, so the two totals split an empty narrowed pool into
-- a cohort with too few people and a template that excluded them.
do $admit_scoped$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid)'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    'p_correlation_id uuid)', 'p_correlation_id uuid, p_scope text)');
  definition := private.pro_210_replace(definition,
    E'  probe_record app.strategy_pool_probes%rowtype;\n',
    E'  probe_record app.strategy_pool_probes%rowtype;\n  narrowed_record app.strategy_pool_probes%rowtype;\n  route_policy app.sourcing_run_route_policies%rowtype;\n  cohort_condition jsonb;\n');
  definition := private.pro_210_replace(definition,
    E'    or p_claim_token is null or p_correlation_id is null\n  then',
    E'    or p_claim_token is null or p_correlation_id is null\n    or p_scope is null or p_scope not in (''narrowed'', ''cohort_only'')\n  then');
  definition := private.pro_210_replace(definition,
    E'    return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''not_resolved'');\n  end if;\n',
    E'    return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''not_resolved'');\n  end if;\n  if p_scope = ''cohort_only'' then\n    select policy_row.* into route_policy\n    from app.sourcing_run_route_policies policy_row\n    where policy_row.id = job.sourcing_run_route_policy_id;\n    select narrowed_row.* into narrowed_record\n    from app.strategy_pool_probes narrowed_row\n    where narrowed_row.sourcing_run_id = run_record.id\n      and narrowed_row.sourcing_run_generation = p_expected_generation\n      and narrowed_row.sourcing_route_ordinal = p_route_ordinal\n      and narrowed_row.sourcing_probe_scope = ''narrowed'';\n    if not coalesce(route_policy.cohort_only_person_probe, false)\n      or narrowed_record.status is distinct from ''succeeded''\n      or narrowed_record.total_count >= route_policy.minimum_route_limit\n    then\n      return pg_catalog.jsonb_build_object(''schemaVersion'',1,''outcome'',''not_required'');\n    end if;\n    cohort_condition := (cohort_record.person_request_json #> ''{filters,conditions}'') -> -1;\n  end if;\n');
  definition := private.pro_210_replace(definition,
    E'    and sourcing_route_ordinal = p_route_ordinal\n  for update;',
    E'    and sourcing_route_ordinal = p_route_ordinal\n    and sourcing_probe_scope = p_scope\n  for update;');
  definition := private.pro_210_replace(definition,
    E'    ''filters'', cohort_record.person_request_json -> ''filters'',\n',
    E'    ''filters'', case when p_scope = ''narrowed''\n      then cohort_record.person_request_json -> ''filters''\n      else pg_catalog.jsonb_build_object(''op'', ''and'', ''conditions'',\n        pg_catalog.jsonb_build_array(case when cohort_condition ? ''conditions''\n          then cohort_condition\n          else pg_catalog.jsonb_build_object(''op'', ''and'', ''conditions'',\n            pg_catalog.jsonb_build_array(cohort_condition)) end)) end,\n');
  definition := private.pro_210_replace(definition,
    E'    sourcing_route_ordinal\n  ) values (',
    E'    sourcing_route_ordinal, sourcing_probe_scope\n  ) values (');
  definition := private.pro_210_replace(definition,
    E'    p_expected_generation, p_route_ordinal\n  );',
    E'    p_expected_generation, p_route_ordinal, p_scope\n  );');
  execute definition;
end
$admit_scoped$;

create or replace function private.admit_company_cohort_person_probe(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_route_ordinal integer,
  p_claim_token uuid,
  p_correlation_id uuid
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $function$
  select private.admit_company_cohort_person_probe(
    p_sourcing_run_id, p_expected_generation, p_route_ordinal, p_claim_token,
    p_correlation_id, 'narrowed'
  )
$function$;

-- Allocation rows record the minimum they applied and, for a released cohort
-- whose cohort-only count settled, that count and its closed cause.
alter table app.sourcing_run_route_allocations
  add column minimum_limit integer not null default 25,
  add column cohort_pool_total bigint,
  add column cohort_pool_probe_id uuid
    references app.strategy_pool_probes(id) on delete restrict,
  add column empty_pool_cause text,
  drop constraint sourcing_run_route_allocations_values_check,
  add constraint sourcing_run_route_allocations_values_check check ((
    generation between 1 and 9007199254740991
    and route_ordinal between 0 and 3
    and minimum_limit between 1 and 100
    and planned_limit between minimum_limit and 500
    and (effective_limit = 0 or effective_limit between minimum_limit and 500)
    and (person_pool_total is null
      or person_pool_total between 0 and 9007199254740991)
    and (strategy_pool_probe_id is null) = (person_pool_total is null)
    and (cohort_pool_total is null
      or cohort_pool_total between 0 and 9007199254740991)
    and (cohort_pool_probe_id is null) = (cohort_pool_total is null)
    and (cohort_pool_total is null) = (empty_pool_cause is null)
    and (empty_pool_cause is null or (
      reason = 'released_empty_pool'
      and empty_pool_cause = case when cohort_pool_total < minimum_limit
        then 'cohort_pool_below_minimum' else 'template_excludes_cohort' end
    ))
    and (
      (reason = 'unchanged' and effective_limit = planned_limit)
      or (reason = 'received_share' and effective_limit > planned_limit)
      or (reason = 'released_empty_cohort' and effective_limit = 0
        and person_pool_total is null)
      or (reason = 'released_empty_pool' and effective_limit = 0
        and person_pool_total < minimum_limit)
      or (reason = 'trimmed_to_pool' and effective_limit = person_pool_total
        and effective_limit < planned_limit)
    )
  ) is true);
create index sourcing_run_route_allocations_cohort_probe_idx
  on app.sourcing_run_route_allocations(cohort_pool_probe_id)
  where cohort_pool_probe_id is not null;

do $allocate_routes$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.allocate_sourcing_run_routes(uuid,bigint,uuid)'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    E'  counted app.strategy_pool_probes%rowtype;\n',
    E'  counted app.strategy_pool_probes%rowtype;\n  cohort_counted app.strategy_pool_probes%rowtype;\n  route_policy app.sourcing_run_route_policies%rowtype;\n  cohort_totals bigint[] := array[]::bigint[];\n  cohort_probe_ids uuid[] := array[]::uuid[];\n  causes text[] := array[]::text[];\n');
  definition := private.pro_210_replace(definition,
    E'    select pg_catalog.count(*)::integer into route_count\n',
    E'    select policy_row.* into route_policy\n    from app.sourcing_run_route_policies policy_row\n    where policy_row.id = job.sourcing_run_route_policy_id;\n    select pg_catalog.count(*)::integer into route_count\n');
  definition := private.pro_210_replace(definition,
    E'      probe_ids := probe_ids || null::uuid;\n',
    E'      probe_ids := probe_ids || null::uuid;\n      cohort_totals := cohort_totals || null::bigint;\n      cohort_probe_ids := cohort_probe_ids || null::uuid;\n      causes := causes || null::text;\n');
  definition := private.pro_210_replace(definition,
    E'          and sourcing_route_ordinal = route_row.route_ordinal\n          and status = ''succeeded'';\n',
    E'          and sourcing_route_ordinal = route_row.route_ordinal\n          and sourcing_probe_scope = ''narrowed''\n          and status = ''succeeded'';\n');
  definition := private.pro_210_replace(definition,
    E'          if counted.total_count < 25 then\n            effective[route_index] := 0;\n            reasons[route_index] := ''released_empty_pool'';\n',
    E'          if counted.total_count < route_policy.minimum_route_limit then\n            effective[route_index] := 0;\n            reasons[route_index] := ''released_empty_pool'';\n            cohort_counted := null;\n            select * into cohort_counted from app.strategy_pool_probes\n            where sourcing_run_id = run_record.id\n              and sourcing_run_generation = p_expected_generation\n              and sourcing_route_ordinal = route_row.route_ordinal\n              and sourcing_probe_scope = ''cohort_only''\n              and status = ''succeeded'';\n            if cohort_counted.id is not null then\n              cohort_totals[route_index] := cohort_counted.total_count;\n              cohort_probe_ids[route_index] := cohort_counted.id;\n              causes[route_index] := case\n                when cohort_counted.total_count < route_policy.minimum_route_limit\n                  then ''cohort_pool_below_minimum''\n                else ''template_excludes_cohort'' end;\n            end if;\n');
  definition := private.pro_210_replace(definition,
    E'        effective_limit, reason, person_pool_total, strategy_pool_probe_id,\n        correlation_id\n      ) values (',
    E'        effective_limit, reason, person_pool_total, strategy_pool_probe_id,\n        minimum_limit, cohort_pool_total, cohort_pool_probe_id, empty_pool_cause,\n        correlation_id\n      ) values (');
  definition := private.pro_210_replace(definition,
    E'        pool_totals[route_index], probe_ids[route_index], p_correlation_id\n      );',
    E'        pool_totals[route_index], probe_ids[route_index],\n        route_policy.minimum_route_limit, cohort_totals[route_index],\n        cohort_probe_ids[route_index], causes[route_index], p_correlation_id\n      );');
  execute definition;
end
$allocate_routes$;

create or replace function private.sourcing_run_route_allocation_json(
  p_sourcing_run_id uuid,
  p_generation bigint,
  p_route_ordinal integer
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'routeOrdinal', allocation_row.route_ordinal,
    'plannedLimit', allocation_row.planned_limit,
    'effectiveLimit', allocation_row.effective_limit,
    'reason', allocation_row.reason,
    'personPoolTotal', allocation_row.person_pool_total,
    'minimumLimit', allocation_row.minimum_limit,
    'cohortPoolTotal', allocation_row.cohort_pool_total,
    'emptyPoolCause', allocation_row.empty_pool_cause
  )
  from app.sourcing_run_route_allocations allocation_row
  where allocation_row.sourcing_run_id = p_sourcing_run_id
    and allocation_row.generation = p_generation
    and allocation_row.route_ordinal = p_route_ordinal
$function$;

-- Under a past-role policy a recently-left cohort's person template matches
-- every title include (phrase, all words or set) against past roles, so a
-- person between jobs is not excluded by a current-title requirement. Title
-- exclusions and every other condition keep their fields.
create function private.company_cohort_past_role_filter(p_node jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
begin
  if pg_catalog.jsonb_typeof(p_node) = 'object'
    and pg_catalog.jsonb_typeof(p_node -> 'conditions') = 'array'
  then
    return pg_catalog.jsonb_set(p_node, '{conditions}', coalesce((
      select pg_catalog.jsonb_agg(
        private.company_cohort_past_role_filter(item.value)
        order by item.ordinality
      )
      from pg_catalog.jsonb_array_elements(p_node -> 'conditions')
        with ordinality item(value, ordinality)
    ), '[]'::jsonb));
  end if;
  if pg_catalog.jsonb_typeof(p_node) = 'object'
    and p_node ->> 'field' = 'experience.employment_details.current.title'
    and p_node ->> 'type' in ('[.]', '(.)', 'in')
  then
    return pg_catalog.jsonb_set(p_node, '{field}',
      '"experience.employment_details.past.title"'::jsonb);
  end if;
  return p_node;
end
$function$;

create function private.company_cohort_person_template(
  p_route_request jsonb,
  p_employment text,
  p_route_policy_id text
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select case
    when p_employment = 'recently_left' and exists (
      select 1 from app.sourcing_run_route_policies policy_row
      where policy_row.id = p_route_policy_id
        and policy_row.recently_left_title_scope = 'past'
    )
    then pg_catalog.jsonb_set(p_route_request, '{filters}',
      private.company_cohort_past_role_filter(p_route_request -> 'filters'))
    else p_route_request
  end
$function$;

do $settle_cohort$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.settle_company_cohort_call(uuid,uuid,jsonb)'::regprocedure
  );
begin
  definition := private.pro_210_replace(definition,
    E'  person_request jsonb;\n',
    E'  person_request jsonb;\n  person_template jsonb;\n');
  definition := private.pro_210_replace(definition,
    E'      person_request := case when person_condition is null then null\n        else pg_catalog.jsonb_set(route_record.request_json, ''{filters,conditions}'',\n          (route_record.request_json #> ''{filters,conditions}'')\n            || pg_catalog.jsonb_build_array(person_condition)) end;',
    E'      person_template := private.company_cohort_person_template(\n        route_record.request_json, route_record.cohort_employment,\n        job.sourcing_run_route_policy_id\n      );\n      person_request := case when person_condition is null then null\n        else pg_catalog.jsonb_set(person_template, ''{filters,conditions}'',\n          (person_template #> ''{filters,conditions}'')\n            || pg_catalog.jsonb_build_array(person_condition)) end;');
  execute definition;
end
$settle_cohort$;

drop function private.pro_210_replace(text, text, text, integer);

revoke all privileges on function
  private.protect_sourcing_run_route_policy(),
  private.allocate_sourcing_route_limits(integer,integer[],integer[],integer),
  private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text,integer),
  private.derive_sourcing_run_routes_with_minimum(integer,uuid,jsonb,integer,date,text,text,text),
  private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid,text),
  private.company_cohort_past_role_filter(jsonb),
  private.company_cohort_person_template(jsonb,text,text)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.admit_company_cohort_person_probe(uuid,bigint,integer,uuid,uuid,text)
to provena_worker;

reset search_path;
reset role;
commit;
