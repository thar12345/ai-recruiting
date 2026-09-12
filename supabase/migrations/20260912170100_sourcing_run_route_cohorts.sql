-- A5-24: a company-first route resolves one bounded company cohort before its
-- person Search. The Company Search request is compiled and frozen with the
-- Run; one fenced call per route freezes the cohort (company identities and
-- company-level match evidence, never reviews or news), and the route's
-- person request then targets current or recently-left employment at exactly
-- those companies. An empty, refused or unknown cohort settles the route as
-- failed: a cohort route never searches people without its cohort.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912170100', '20260908022000', null);

create function private.a5_24_patch_function(
  p_function pg_catalog.regprocedure,
  p_markers text[],
  p_replacements text[]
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
    raise exception 'A5-24 patch of % has unpaired markers', p_function;
  end if;
  definition := pg_catalog.pg_get_functiondef(p_function);
  for marker_index in 1 .. pg_catalog.cardinality(p_markers) loop
    occurrences := (
      pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(
        definition, p_markers[marker_index], ''
      ))
    ) / pg_catalog.length(p_markers[marker_index]);
    if occurrences is distinct from 1 then
      raise exception 'A5-24 could not patch % marker %: matched % time(s)',
        p_function, marker_index, occurrences;
    end if;
    definition := pg_catalog.replace(
      definition, p_markers[marker_index], p_replacements[marker_index]
    );
  end loop;
  execute definition;
end
$function$;

-- Mirrors compileStrategyCompanyCohortSearchRequest: any anchor matches, every
-- company-level bound applies, largest companies first. Null for an invalid
-- query.
create function private.compile_company_cohort_search_request(
  p_query jsonb,
  p_as_of_date date
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
declare
  anchors jsonb := '[]'::jsonb;
  bounds jsonb := '[]'::jsonb;
begin
  if p_as_of_date is null
    or not private.strategy_company_cohort_query_v3_is_valid(p_query)
  then
    return null;
  end if;
  if pg_catalog.jsonb_array_length(p_query -> 'companyNames') > 0 then
    anchors := anchors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'basic_info.name', 'type', 'in', 'value', p_query -> 'companyNames'
    ));
  end if;
  if pg_catalog.jsonb_array_length(p_query -> 'companyDomains') > 0 then
    anchors := anchors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'basic_info.primary_domain', 'type', 'in',
      'value', p_query -> 'companyDomains'
    ));
  end if;
  if pg_catalog.jsonb_array_length(p_query -> 'industries') > 0 then
    anchors := anchors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'taxonomy.professional_network_industry', 'type', 'in',
      'value', p_query -> 'industries'
    ));
  end if;
  if pg_catalog.jsonb_typeof(p_query #> '{headcountTotal,minimum}') = 'number' then
    bounds := bounds || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'headcount.total', 'type', '=>',
      'value', p_query #> '{headcountTotal,minimum}'
    ));
  end if;
  if pg_catalog.jsonb_typeof(p_query #> '{headcountTotal,maximum}') = 'number' then
    bounds := bounds || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'headcount.total', 'type', '=<',
      'value', p_query #> '{headcountTotal,maximum}'
    ));
  end if;
  if pg_catalog.jsonb_typeof(p_query -> 'headcountGrowth') = 'object' then
    bounds := bounds || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'headcount.growth_percent.' || (p_query #>> '{headcountGrowth,window}'),
      'type', case p_query #>> '{headcountGrowth,comparison}'
        when 'gte' then '=>' else '=<' end,
      'value', p_query #> '{headcountGrowth,percent}'
    ));
  end if;
  if pg_catalog.jsonb_typeof(p_query -> 'acquisitionStatus') = 'string' then
    bounds := bounds || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'revenue.acquisition_status', 'type', '=',
      'value', p_query -> 'acquisitionStatus'
    ));
  end if;
  if pg_catalog.jsonb_typeof(p_query -> 'lastFundraiseBeforeMonths') = 'number' then
    bounds := bounds || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field', 'funding.last_fundraise_date', 'type', '=<',
      'value', pg_catalog.to_char(
        p_as_of_date - pg_catalog.make_interval(
          months => (p_query ->> 'lastFundraiseBeforeMonths')::integer
        ),
        'YYYY-MM-DD'
      )
    ));
  end if;
  return pg_catalog.jsonb_build_object(
    'fields', '["crustdata_company_id","basic_info.name","headcount.total","headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date","revenue.acquisition_status"]'::jsonb,
    'filters', pg_catalog.jsonb_build_object(
      'conditions', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'conditions', anchors, 'op', 'or'
      )) || bounds,
      'op', 'and'
    ),
    'limit', p_query -> 'companyLimit',
    'sorts', '[{"field":"headcount.total","order":"desc"},{"field":"crustdata_company_id","order":"asc"}]'::jsonb
  );
end
$function$;

-- The closed Company Search shape a cohort route may send.
create function private.company_cohort_search_request_is_valid(p_request jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  conditions jsonb;
  anchor jsonb;
  condition jsonb;
begin
  if not coalesce(private.strategy_json_has_exact_keys(
      p_request, array['fields','filters','limit','sorts']::text[]
    ), false)
    or p_request -> 'fields' <> '["crustdata_company_id","basic_info.name","headcount.total","headcount.growth_percent","funding.last_round_type","funding.last_fundraise_date","revenue.acquisition_status"]'::jsonb
    or p_request -> 'sorts' <> '[{"field":"headcount.total","order":"desc"},{"field":"crustdata_company_id","order":"asc"}]'::jsonb
    or pg_catalog.jsonb_typeof(p_request -> 'limit') <> 'number'
    or (p_request ->> 'limit') !~ '^[0-9]{1,2}$'
    or (p_request ->> 'limit')::integer not between 1 and 50
    or not coalesce(private.strategy_json_has_exact_keys(
      p_request -> 'filters', array['conditions','op']::text[]
    ), false)
    or p_request #>> '{filters,op}' <> 'and'
    or pg_catalog.jsonb_typeof(p_request #> '{filters,conditions}') <> 'array'
    or pg_catalog.jsonb_array_length(p_request #> '{filters,conditions}') not between 1 and 7
  then
    return false;
  end if;
  conditions := p_request #> '{filters,conditions}';
  if not coalesce(private.strategy_json_has_exact_keys(
      conditions -> 0, array['conditions','op']::text[]
    ), false)
    or conditions #>> '{0,op}' <> 'or'
    or pg_catalog.jsonb_typeof(conditions #> '{0,conditions}') <> 'array'
    or pg_catalog.jsonb_array_length(conditions #> '{0,conditions}') not between 1 and 3
  then
    return false;
  end if;
  for anchor in
    select item.value from pg_catalog.jsonb_array_elements(conditions #> '{0,conditions}') item(value)
  loop
    if not coalesce(private.strategy_json_has_exact_keys(
        anchor, array['field','type','value']::text[]
      ), false)
      or anchor ->> 'type' <> 'in'
      or anchor ->> 'field' not in (
        'basic_info.name', 'basic_info.primary_domain',
        'taxonomy.professional_network_industry'
      )
      or pg_catalog.jsonb_typeof(anchor -> 'value') <> 'array'
      or pg_catalog.jsonb_array_length(anchor -> 'value') not between 1 and 10
    then
      return false;
    end if;
  end loop;
  for condition in
    select item.value
    from pg_catalog.jsonb_array_elements(conditions) with ordinality item(value, position)
    where item.position > 1
  loop
    if not coalesce(private.strategy_json_has_exact_keys(
        condition, array['field','type','value']::text[]
      ), false)
      or not coalesce(
        (condition ->> 'field' in (
            'headcount.total', 'headcount.growth_percent.3m',
            'headcount.growth_percent.6m', 'headcount.growth_percent.12m'
          )
          and condition ->> 'type' in ('=>', '=<')
          and pg_catalog.jsonb_typeof(condition -> 'value') = 'number')
        or (condition ->> 'field' = 'revenue.acquisition_status'
          and condition ->> 'type' = '='
          and condition -> 'value' = '"acquired"'::jsonb)
        or (condition ->> 'field' = 'funding.last_fundraise_date'
          and condition ->> 'type' = '=<'
          and pg_catalog.jsonb_typeof(condition -> 'value') = 'string'
          and (condition ->> 'value') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
        false
      )
    then
      return false;
    end if;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;

-- Mirrors buildStrategyCompanyCohortPersonCondition. Null for an empty or
-- oversized cohort, so no route can search people without its cohort.
create function private.company_cohort_person_condition(
  p_employment text,
  p_left_within_months integer,
  p_provider_company_ids bigint[],
  p_as_of_date date
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $function$
declare
  ids jsonb;
  id_count integer;
begin
  select pg_catalog.jsonb_agg(item.id order by item.id), pg_catalog.count(*)::integer
  into ids, id_count
  from (select distinct identity.value as id
    from pg_catalog.unnest(p_provider_company_ids) identity(value)
    where identity.value is not null) item;
  if id_count is null or id_count not between 1 and 50 or p_as_of_date is null then
    return null;
  end if;
  if p_employment = 'current' and p_left_within_months is null then
    return pg_catalog.jsonb_build_object(
      'field', 'experience.employment_details.current.company_id',
      'type', 'in', 'value', ids
    );
  end if;
  if p_employment = 'recently_left' and p_left_within_months between 1 and 24 then
    return pg_catalog.jsonb_build_object(
      'conditions', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'field', 'experience.employment_details.past.company_id',
          'type', 'in', 'value', ids
        ),
        pg_catalog.jsonb_build_object(
          'field', 'experience.employment_details.end_date', 'type', '=>',
          'value', pg_catalog.to_char(
            p_as_of_date - pg_catalog.make_interval(months => p_left_within_months),
            'YYYY-MM-DD'
          )
        )
      ),
      'op', 'and'
    );
  end if;
  return null;
end
$function$;

alter table app.sourcing_run_routes
  add column cohort_employment text,
  add column cohort_left_within_months integer,
  add column company_query_json jsonb,
  add column company_request_json jsonb,
  add column company_request_hash text,
  add column company_limit integer,
  add column company_max_credits_milli bigint,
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
  ),
  add constraint sourcing_run_routes_kind_check check ((
    (
      kind <> 'company_cohort'
      and cohort_employment is null and cohort_left_within_months is null
      and company_query_json is null and company_request_json is null
      and company_request_hash is null and company_limit is null
      and company_max_credits_milli is null
    ) or (
      kind = 'company_cohort'
      and child_id is not null
      and (
        (cohort_employment = 'current' and cohort_left_within_months is null)
        or (cohort_employment = 'recently_left'
          and cohort_left_within_months between 1 and 24)
      )
      and private.strategy_company_cohort_query_v3_is_valid(company_query_json)
      and private.company_cohort_search_request_is_valid(company_request_json)
      and company_limit between 1 and 50
      and (company_query_json ->> 'companyLimit')::integer = company_limit
      and (company_request_json ->> 'limit')::integer = company_limit
      and company_request_hash ~ '^[0-9a-f]{64}$'
      and company_max_credits_milli = company_limit::bigint * 30
    )
  ) is true);

comment on column app.sourcing_run_routes.company_request_json is
  'The frozen Company Search a company_cohort route sends; its provider-neutral query is company_query_json.';

-- Every cohort route's Company Search at 30 milli-credits per company limit:
-- at most four routes of fifty companies. The ceiling is pinned per Run.
alter table app.sourcing_run_jobs
  add column company_cohort_maximum_milli_credits bigint not null default 0,
  add constraint sourcing_run_jobs_company_cohort_ceiling_check
    check (company_cohort_maximum_milli_credits between 0 and 6000);

do $patch$
declare
  definition text;
  marker text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.protect_sourcing_run_job()'::pg_catalog.regprocedure
  );
  foreach marker in array array[
    'new.member_replacement_requests_maximum,new.work_generation,',
    'old.member_replacement_requests_maximum,old.work_generation,'
  ] loop
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
      <> pg_catalog.length(marker)
    then
      raise exception 'A5-24 Sourcing Run job pin marker mismatch';
    end if;
    definition := pg_catalog.replace(definition, marker,
      marker || pg_catalog.left(marker, 4) || 'company_cohort_maximum_milli_credits,');
  end loop;
  execute definition;
end
$patch$;

-- Company cohort attempts share the company endpoint permit and attempt
-- ledger. Each existing check keeps every earlier lane's clause.
do $constraints$
declare
  constraint_name text;
  addition text;
  definition text;
begin
  for constraint_name, addition in
    select item.name, item.clause from (values
      ('sourcing_provider_attempts_owner_check',
        '(work_kind = ''company_cohort'' and endpoint = ''company'''
        || ' and sourcing_run_id = work_id and import_row_id is null'
        || ' and strategy_pool_probe_id is null'
        || ' and request_cardinality between 1 and 50'
        || ' and max_credits_milli = request_cardinality::bigint * 30'
        || ' and attempt_number between 1 and 2)'),
      ('sourcing_provider_attempts_endpoint_check',
        '(work_kind = ''company_cohort'' and endpoint = ''company'')'),
      ('sourcing_provider_attempts_route_check',
        '(work_kind = ''company_cohort'' and route_ordinal between 0 and 3)')
    ) item(name, clause)
  loop
    select pg_catalog.pg_get_constraintdef(constraint_row.oid) into definition
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.sourcing_provider_attempts'::pg_catalog.regclass
      and constraint_row.conname = constraint_name;
    if definition is null or pg_catalog.left(definition, 7) <> 'CHECK ('
      or pg_catalog.right(definition, 1) <> ')'
    then
      raise exception 'A5-24 attempt constraint % shape changed', constraint_name;
    end if;
    execute pg_catalog.format(
      'alter table app.sourcing_provider_attempts drop constraint %I, '
        || 'add constraint %I check (((%s) or %s) is true)',
      constraint_name, constraint_name,
      pg_catalog.substr(definition, 8, pg_catalog.length(definition) - 8),
      addition
    );
  end loop;
end
$constraints$;

create table app.sourcing_run_route_cohorts (
  sourcing_run_id uuid not null,
  generation bigint not null,
  route_ordinal smallint not null,
  outcome text not null,
  refusal_code text,
  attempt_id uuid,
  company_count integer not null,
  provider_company_ids bigint[] not null,
  companies_json jsonb not null,
  provider_total_count bigint,
  response_checksum text,
  person_request_json jsonb,
  person_request_hash text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_run_route_cohorts_pkey
    primary key (sourcing_run_id, generation, route_ordinal),
  constraint sourcing_run_route_cohorts_route_fkey
    foreign key (sourcing_run_id, route_ordinal)
    references app.sourcing_run_routes(sourcing_run_id, route_ordinal)
    on delete restrict,
  constraint sourcing_run_route_cohorts_attempt_fkey foreign key (attempt_id)
    references app.sourcing_provider_attempts(id) on delete restrict,
  constraint sourcing_run_route_cohorts_attempt_key unique (attempt_id),
  constraint sourcing_run_route_cohorts_values_check check ((
    generation between 1 and 9007199254740991
    and route_ordinal between 0 and 3
    and company_count between 0 and 50
    and pg_catalog.cardinality(provider_company_ids) = company_count
    and pg_catalog.jsonb_typeof(companies_json) = 'array'
    and pg_catalog.jsonb_array_length(companies_json) = company_count
    and (provider_total_count is null or provider_total_count >= 0)
    and (response_checksum is null or response_checksum ~ '^[0-9a-f]{64}$')
    and (
      (outcome = 'resolved' and company_count >= 1 and attempt_id is not null
        and refusal_code is null and response_checksum is not null
        and person_request_json is not null
        and person_request_hash ~ '^[0-9a-f]{64}$')
      or (outcome = 'empty' and company_count = 0 and attempt_id is not null
        and refusal_code is null and response_checksum is not null
        and person_request_json is null and person_request_hash is null)
      or (outcome in ('refused', 'unknown') and company_count = 0
        and refusal_code ~ '^[a-z][a-z0-9_]{0,79}$'
        and response_checksum is null
        and person_request_json is null and person_request_hash is null)
    )
  ) is true)
);

comment on table app.sourcing_run_route_cohorts is
  'Immutable per-route company cohorts: provider company identities and company-level match evidence from one fenced Company Search, and the person request they bound. No reviews, news or people.';

create function private.protect_sourcing_run_route_cohorts()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode = '55000',
    message = 'Sourcing Run route cohorts are immutable.';
end
$function$;

create trigger sourcing_run_route_cohorts_immutable
before update or delete on app.sourcing_run_route_cohorts
for each row execute function private.protect_sourcing_run_route_cohorts();

alter table app.sourcing_run_route_cohorts enable row level security;
revoke all privileges on table app.sourcing_run_route_cohorts
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on table app.sourcing_run_route_cohorts to provena_backup;
create policy sourcing_run_route_cohorts_backup_select
  on app.sourcing_run_route_cohorts for select to provena_backup using (true);

create function private.insert_refused_company_cohort(
  p_sourcing_run_id uuid,
  p_generation bigint,
  p_route_ordinal integer,
  p_outcome text,
  p_refusal_code text,
  p_attempt_id uuid,
  p_correlation_id uuid
)
returns void
language sql
volatile
set search_path = ''
as $function$
  insert into app.sourcing_run_route_cohorts (
    sourcing_run_id, generation, route_ordinal, outcome, refusal_code,
    attempt_id, company_count, provider_company_ids, companies_json,
    correlation_id
  ) values (
    p_sourcing_run_id, p_generation, p_route_ordinal, p_outcome, p_refusal_code,
    p_attempt_id, 0, array[]::bigint[], '[]'::jsonb, p_correlation_id
  )
$function$;

-- Admission reserves and marks one route's Company Search committed before
-- HTTP. It reuses the company endpoint permit, the shared token gate and the
-- company Search admission proof. An expired possible dispatch settles the
-- route as unknown; it is never re-sent.
create function private.admit_company_cohort_call(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_route_ordinal integer,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype;
  company_row app.companies%rowtype;
  route_record app.sourcing_run_routes%rowtype;
  cohort_record app.sourcing_run_route_cohorts%rowtype;
  connection app.provider_connections%rowtype;
  gate app.sourcing_endpoint_call_gates%rowtype;
  stale_attempt app.sourcing_provider_attempts%rowtype;
  live_attempt app.sourcing_provider_attempts%rowtype;
  proof jsonb;
  token_result jsonb;
  effect record;
  now_value timestamptz;
  wait_until timestamptz;
  reserved_total bigint;
  next_attempt integer;
  token_limit numeric;
  attempt_id_value uuid := pg_catalog.gen_random_uuid();
  claim_token_value uuid := pg_catalog.gen_random_uuid();
  permit_id_value uuid := pg_catalog.gen_random_uuid();
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_route_ordinal is null or p_route_ordinal not between 0 and 3
    or p_correlation_id is null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id = p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into company_row from app.companies where id = job.company_id for share;
  select * into role_row from app.roles where id = job.role_id for share;
  select * into run_record from app.sourcing_runs
  where id = p_sourcing_run_id and source = 'crust_search' for update;
  select * into job_record from app.job_runs where id = job.job_run_id;
  if run_record.id is null or job.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
    or run_record.status in ('completed', 'failed', 'cancelled')
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if company_row.status <> 'active' or company_row.archived_at is not null
    or role_row.status <> 'active' or role_row.archived_at is not null
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  select * into route_record from app.sourcing_run_routes
  where sourcing_run_id = run_record.id and route_ordinal = p_route_ordinal;
  if route_record.sourcing_run_id is null
    or route_record.kind <> 'company_cohort'
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_company_cohort');
  end if;

  perform private.lock_sourcing_endpoint_permit('company');
  perform private.admit_crust_token_rate(attempt_id_value, 'company', null, false);
  select * into connection from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global' for update;
  now_value := pg_catalog.clock_timestamp();

  select * into cohort_record from app.sourcing_run_route_cohorts
  where sourcing_run_id = run_record.id and generation = p_expected_generation
    and route_ordinal = p_route_ordinal;
  if cohort_record.sourcing_run_id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
      'cohortOutcome',cohort_record.outcome,'companyCount',cohort_record.company_count);
  end if;

  for stale_attempt in
    select * from app.sourcing_provider_attempts
    where work_kind = 'company_cohort' and work_id = run_record.id
      and generation = p_expected_generation and route_ordinal = p_route_ordinal
      and state = 'calling' and lease_expires_at <= now_value
    order by attempt_number for update
  loop
    update app.sourcing_provider_attempts set state = 'unknown',
      completed_at = now_value, updated_at = now_value, usage_outcome = 'unknown',
      credits_used_milli = null, error_code = 'provider_call_ambiguous'
    where id = stale_attempt.id and state = 'calling';
    perform private.mark_provider_effect_ambiguous('provider_effect:crust',
      'v1|company_cohort|' || stale_attempt.id::text, 'provider_call_ambiguous');
    update app.sourcing_endpoint_call_gates set permit_id = null, attempt_id = null,
      work_id = null, generation = null, claim_token = null, acquired_at = null,
      expires_at = null, last_released_at = now_value
    where endpoint = 'company' and attempt_id = stale_attempt.id
      and permit_id = stale_attempt.permit_id;
    perform private.insert_refused_company_cohort(run_record.id,
      p_expected_generation, p_route_ordinal, 'unknown',
      'provider_call_ambiguous', stale_attempt.id, p_correlation_id);
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
      'cohortOutcome','unknown','companyCount',0);
  end loop;

  select * into live_attempt from app.sourcing_provider_attempts
  where work_kind = 'company_cohort' and work_id = run_record.id
    and generation = p_expected_generation and route_ordinal = p_route_ordinal
    and state in ('reserved', 'calling')
  order by attempt_number desc limit 1;
  if live_attempt.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait',
      'retryAfterMs', least(125000, greatest(1000,
        pg_catalog.ceil(extract(epoch from live_attempt.lease_expires_at - now_value) * 1000)::bigint + 1000)));
  end if;

  select coalesce(pg_catalog.max(attempt_number), 0) + 1 into next_attempt
  from app.sourcing_provider_attempts
  where work_kind = 'company_cohort' and work_id = run_record.id
    and generation = p_expected_generation and route_ordinal = p_route_ordinal;
  select coalesce(pg_catalog.sum(max_credits_milli), 0) into reserved_total
  from app.sourcing_provider_attempts
  where work_kind = 'company_cohort' and work_id = run_record.id
    and generation = p_expected_generation;
  if next_attempt > 2 then
    perform private.insert_refused_company_cohort(run_record.id,
      p_expected_generation, p_route_ordinal, 'refused',
      'company_cohort_attempt_limit', null, p_correlation_id);
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
      'cohortOutcome','refused','companyCount',0);
  end if;
  if reserved_total + route_record.company_max_credits_milli
    > job.company_cohort_maximum_milli_credits
  then
    perform private.insert_refused_company_cohort(run_record.id,
      p_expected_generation, p_route_ordinal, 'refused',
      'company_cohort_budget_exhausted', null, p_correlation_id);
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
      'cohortOutcome','refused','companyCount',0);
  end if;

  proof := private.employer_facts_admission_proof(
    connection.config_json -> 'employerFactsAdmissionV1', 'search', now_value
  );
  if connection.id is null or connection.status = 'revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code = 'provider_discovery_billed'
    or (proof -> 'creditsRemaining' <> 'null'::jsonb
      and (proof ->> 'creditsRemaining')::numeric * 1000
        < route_record.company_max_credits_milli)
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_unavailable');
  end if;
  select * into gate from app.sourcing_endpoint_call_gates where endpoint = 'company';
  wait_until := greatest(gate.next_allowed_at, gate.cooldown_until,
    case when gate.permit_id is not null then gate.expires_at end);
  if gate.permit_id is not null or wait_until > now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait',
      'retryAfterMs', least(125000, greatest(1000,
        pg_catalog.ceil(extract(epoch from wait_until - now_value) * 1000)::bigint)));
  end if;
  token_limit := case when proof -> 'tokenLimitRpm' <> 'null'::jsonb
    then (proof ->> 'tokenLimitRpm')::numeric end;
  token_result := private.admit_crust_token_rate(attempt_id_value, 'company', token_limit, true);
  if token_result ->> 'outcome' <> 'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000);
  end if;

  insert into app.sourcing_provider_attempts (
    id, provider_connection_id, provider, endpoint, work_kind, work_id,
    sourcing_run_id, generation, attempt_number, idempotency_key, request_hash,
    request_cardinality, max_credits_milli, state, claim_token, permit_id,
    lease_expires_at, created_at, updated_at, route_ordinal
  ) values (
    attempt_id_value, connection.id, 'crust', 'company', 'company_cohort',
    run_record.id, run_record.id, p_expected_generation, next_attempt,
    'company-cohort:' || run_record.id::text || ':' || p_expected_generation::text
      || ':r' || p_route_ordinal::text || ':' || next_attempt::text,
    route_record.company_request_hash, route_record.company_limit,
    route_record.company_max_credits_milli, 'reserved', claim_token_value,
    permit_id_value, now_value + interval '2 minutes', now_value, now_value,
    p_route_ordinal
  );
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|company_cohort|' || attempt_id_value::text,
    'v1|company_cohort|' || attempt_id_value::text, 120);
  if effect.outcome <> 'claimed' then
    raise exception using errcode = '55000', message = 'Company cohort effect unavailable.';
  end if;
  update app.sourcing_endpoint_call_gates set permit_id = permit_id_value,
    attempt_id = attempt_id_value, work_id = run_record.id,
    generation = p_expected_generation, claim_token = claim_token_value,
    acquired_at = now_value, expires_at = now_value + interval '60 seconds',
    next_allowed_at = now_value + interval '2 seconds'
  where endpoint = 'company';
  update app.sourcing_provider_attempts set state = 'calling',
    possible_dispatch_at = now_value, updated_at = now_value
  where id = attempt_id_value;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling',
    'attemptId',attempt_id_value,'claimToken',claim_token_value,
    'routeOrdinal',p_route_ordinal,'request',route_record.company_request_json,
    'requestHash',route_record.company_request_hash,
    'maxCreditsMilli',route_record.company_max_credits_milli,
    'leaseExpiresAt',private.enrichment_timestamp(now_value + interval '2 minutes'));
end
$function$;

-- Settlement freezes the cohort and, for a non-empty cohort, the exact person
-- request the route's Search will dispatch with the Run's exclusions.
create function private.settle_company_cohort_call(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_result jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  attempt app.sourcing_provider_attempts%rowtype;
  connection app.provider_connections%rowtype;
  route_record app.sourcing_run_routes%rowtype;
  job app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  now_value timestamptz;
  outcome_value text;
  dispatched boolean;
  error_value text;
  credits bigint;
  retry_ms bigint;
  observation jsonb;
  observed bigint[] := array[]::bigint[];
  observation_valid boolean := true;
  state_value text;
  usage_value text;
  cohort_outcome text;
  refusal_value text;
  person_condition jsonb;
  person_request jsonb;
  person_hash text;
  company_count_value integer := 0;
begin
  if p_attempt_id is null or p_claim_token is null
    or not private.enrichment_json_keys(p_result, array['outcome','dispatched',
      'errorCode','creditsUsedMilli','providerRequestId','retryAfterMs',
      'responseChecksum','totalCount','observations'])
    or p_result ->> 'outcome' not in ('accepted','failed','ambiguous')
    or pg_catalog.jsonb_typeof(p_result -> 'dispatched') <> 'boolean'
    or pg_catalog.jsonb_typeof(p_result -> 'observations') <> 'array'
    or pg_catalog.jsonb_array_length(p_result -> 'observations') > 50
    or not private.employer_fact_integer(p_result -> 'creditsUsedMilli', 0, 9007199254740991)
    or not private.employer_fact_integer(p_result -> 'retryAfterMs', 0, 86400250)
    or not private.employer_fact_integer(p_result -> 'totalCount', 0, 9007199254740991)
    or not (p_result -> 'providerRequestId' = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(p_result -> 'providerRequestId') = 'string'
        and p_result ->> 'providerRequestId' ~ '^[A-Za-z0-9._:-]{1,200}$'))
    or not (p_result -> 'errorCode' = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(p_result -> 'errorCode') = 'string'
        and p_result ->> 'errorCode' ~ '^[a-z][a-z0-9_]{0,79}$'))
    or not (p_result -> 'responseChecksum' = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(p_result -> 'responseChecksum') = 'string'
        and p_result ->> 'responseChecksum' ~ '^[0-9a-f]{64}$'))
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result');
  end if;
  outcome_value := p_result ->> 'outcome';
  dispatched := (p_result -> 'dispatched')::boolean;
  error_value := p_result ->> 'errorCode';
  credits := (p_result ->> 'creditsUsedMilli')::bigint;
  retry_ms := (p_result ->> 'retryAfterMs')::bigint;
  if (outcome_value = 'accepted' and (not dispatched or error_value is not null
      or p_result ->> 'responseChecksum' is null))
    or (outcome_value <> 'accepted' and (error_value is null
      or pg_catalog.jsonb_array_length(p_result -> 'observations') <> 0))
    or (outcome_value = 'ambiguous' and (not dispatched
      or error_value not in ('provider_timeout','provider_unavailable')))
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result');
  end if;

  perform private.lock_sourcing_endpoint_permit('company');
  perform private.admit_crust_token_rate(p_attempt_id, 'company', null, false);
  select * into connection from app.provider_connections
  where provider = 'crust' and scope_type = 'global' and scope_key = 'global' for update;
  select * into attempt from app.sourcing_provider_attempts
  where id = p_attempt_id and work_kind = 'company_cohort' and endpoint = 'company'
  for update;
  if attempt.id is null or attempt.claim_token <> p_claim_token then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if attempt.state <> 'calling' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled');
  end if;
  select * into route_record from app.sourcing_run_routes
  where sourcing_run_id = attempt.sourcing_run_id and route_ordinal = attempt.route_ordinal;
  select * into job from app.sourcing_run_jobs where sourcing_run_id = attempt.sourcing_run_id;
  select * into run_record from app.sourcing_runs where id = attempt.sourcing_run_id;
  now_value := pg_catalog.clock_timestamp();

  if outcome_value = 'accepted' then
    for observation in
      select item.value from pg_catalog.jsonb_array_elements(p_result -> 'observations') item(value)
    loop
      if not private.employer_fact_observation_is_valid('search', observation)
        or (observation ->> 'providerCompanyId')::bigint = any(observed)
      then
        observation_valid := false;
        exit;
      end if;
      observed := observed || (observation ->> 'providerCompanyId')::bigint;
    end loop;
    if not observation_valid
      or pg_catalog.cardinality(observed) > attempt.request_cardinality
    then
      outcome_value := 'failed';
      error_value := 'provider_response_malformed';
    end if;
  end if;

  state_value := case when not dispatched then 'failed_before_dispatch'
    when outcome_value = 'accepted' then 'succeeded'
    when outcome_value = 'ambiguous' then 'unknown' else 'refused' end;
  usage_value := case when state_value = 'failed_before_dispatch' then 'not_dispatched'
    when state_value = 'unknown' or credits is null then 'unknown' else 'known' end;
  update app.sourcing_provider_attempts set state = state_value,
    possible_dispatch_at = case when state_value = 'failed_before_dispatch'
      then null else possible_dispatch_at end,
    completed_at = now_value, updated_at = now_value, usage_outcome = usage_value,
    credits_used_milli = case when usage_value = 'known' then credits end,
    provider_request_id = case when dispatched then p_result ->> 'providerRequestId' end,
    error_code = case when state_value = 'succeeded' then null else error_value end
  where id = attempt.id returning * into attempt;

  if state_value = 'succeeded' then
    company_count_value := pg_catalog.cardinality(observed);
    if company_count_value = 0 then
      cohort_outcome := 'empty';
    else
      person_condition := private.company_cohort_person_condition(
        route_record.cohort_employment, route_record.cohort_left_within_months,
        observed, job.as_of_date_utc
      );
      person_request := case when person_condition is null then null
        else pg_catalog.jsonb_set(route_record.request_json, '{filters,conditions}',
          (route_record.request_json #> '{filters,conditions}')
            || pg_catalog.jsonb_build_array(person_condition)) end;
      if person_request is null
        or not private.sourcing_run_route_request_is_valid(person_request)
      then
        cohort_outcome := 'refused';
        refusal_value := 'company_cohort_request_invalid';
        company_count_value := 0;
      else
        cohort_outcome := 'resolved';
        person_hash := private.strategy_sha256(private.strategy_canonical_json(
          pg_catalog.jsonb_build_object(
            'apiVersion', job.api_version, 'compilerId', job.compiler_id,
            'mappingContractId', job.mapping_contract_id,
            'request', private.sourcing_run_route_dispatch_request(
              person_request, run_record.provider_query_json
            )
          )
        ));
      end if;
    end if;
    if cohort_outcome = 'refused' then
      perform private.insert_refused_company_cohort(attempt.sourcing_run_id,
        attempt.generation, attempt.route_ordinal, 'refused', refusal_value,
        attempt.id,
        (select job_row.correlation_id from app.job_runs job_row where job_row.id = job.job_run_id));
    else
      insert into app.sourcing_run_route_cohorts (
        sourcing_run_id, generation, route_ordinal, outcome, attempt_id,
        company_count, provider_company_ids, companies_json,
        provider_total_count, response_checksum, person_request_json,
        person_request_hash, correlation_id
      ) values (
        attempt.sourcing_run_id, attempt.generation, attempt.route_ordinal,
        cohort_outcome, attempt.id, company_count_value, observed,
        p_result -> 'observations',
        (p_result ->> 'totalCount')::bigint, p_result ->> 'responseChecksum',
        case when cohort_outcome = 'resolved' then person_request end,
        person_hash,
        (select job_row.correlation_id from app.job_runs job_row where job_row.id = job.job_run_id)
      );
    end if;
    perform private.complete_provider_effect('provider_effect:crust',
      'v1|company_cohort|' || attempt.id::text, p_result ->> 'providerRequestId',
      'company_cohort_search');
  elsif state_value = 'unknown' then
    cohort_outcome := 'unknown';
    perform private.insert_refused_company_cohort(attempt.sourcing_run_id,
      attempt.generation, attempt.route_ordinal, 'unknown', error_value,
      attempt.id,
      (select job_row.correlation_id from app.job_runs job_row where job_row.id = job.job_run_id));
    perform private.mark_provider_effect_ambiguous('provider_effect:crust',
      'v1|company_cohort|' || attempt.id::text, 'provider_call_ambiguous');
  else
    cohort_outcome := 'refused';
    perform private.insert_refused_company_cohort(attempt.sourcing_run_id,
      attempt.generation, attempt.route_ordinal, 'refused', error_value,
      attempt.id,
      (select job_row.correlation_id from app.job_runs job_row where job_row.id = job.job_run_id));
    perform private.fail_provider_effect('provider_effect:crust',
      'v1|company_cohort|' || attempt.id::text, error_value);
  end if;

  update app.sourcing_endpoint_call_gates set permit_id = null, attempt_id = null,
    work_id = null, generation = null, claim_token = null, acquired_at = null,
    expires_at = null, last_released_at = now_value,
    cooldown_until = case when retry_ms is null then cooldown_until
      else greatest(cooldown_until, now_value + retry_ms * interval '1 millisecond') end
  where endpoint = 'company' and attempt_id = attempt.id and permit_id = attempt.permit_id;
  if retry_ms is not null then
    update app.crust_token_rate_gate set cooldown_until = greatest(cooldown_until,
      now_value + retry_ms * interval '1 millisecond') where singleton;
  end if;
  if credits is not null and credits > attempt.max_credits_milli and connection.id is not null then
    update app.provider_connections set config_json = (config_json - 'sourcingSearchBillingV1')
      || pg_catalog.jsonb_build_object('sourcingSearchBillingV1', pg_catalog.jsonb_build_object(
        'schemaVersion',1,'attemptId',attempt.id,'maximumCreditsMilli',attempt.max_credits_milli,
        'creditsUsedMilli',credits,'observedAt',private.enrichment_timestamp(now_value))),
      updated_at = now_value
    where id = connection.id;
  end if;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
    'attemptState',state_value,'cohortOutcome',cohort_outcome,
    'companyCount',case when cohort_outcome = 'resolved' then company_count_value else 0 end);
end
$function$;

-- The worker records a refusal without a provider call when the gated route
-- capability is off or the company admission proof is unavailable.
create function private.refuse_company_cohort_route(
  p_sourcing_run_id uuid,
  p_expected_generation bigint,
  p_route_ordinal integer,
  p_refusal_code text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job app.sourcing_run_jobs%rowtype;
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  route_record app.sourcing_run_routes%rowtype;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_route_ordinal is null or p_route_ordinal not between 0 and 3
    or p_correlation_id is null
    or p_refusal_code is null
    or p_refusal_code not in ('capability_disabled', 'capability_unavailable')
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id = p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into run_record from app.sourcing_runs
  where id = p_sourcing_run_id and source = 'crust_search' for update;
  select * into job_record from app.job_runs where id = job.job_run_id;
  if run_record.id is null or job.work_generation <> p_expected_generation
    or job_record.correlation_id <> p_correlation_id
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into route_record from app.sourcing_run_routes
  where sourcing_run_id = run_record.id and route_ordinal = p_route_ordinal;
  if route_record.sourcing_run_id is null
    or route_record.kind <> 'company_cohort'
  then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_company_cohort');
  end if;
  perform private.lock_sourcing_endpoint_permit('company');
  if exists (
    select 1 from app.sourcing_run_route_cohorts cohort_row
    where cohort_row.sourcing_run_id = run_record.id
      and cohort_row.generation = p_expected_generation
      and cohort_row.route_ordinal = p_route_ordinal
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled');
  end if;
  if exists (
    select 1 from app.sourcing_provider_attempts attempt_row
    where attempt_row.work_kind = 'company_cohort'
      and attempt_row.work_id = run_record.id
      and attempt_row.generation = p_expected_generation
      and attempt_row.route_ordinal = p_route_ordinal
      and attempt_row.state in ('reserved', 'calling')
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  perform private.insert_refused_company_cohort(run_record.id,
    p_expected_generation, p_route_ordinal, 'refused', p_refusal_code, null,
    p_correlation_id);
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','refused');
end
$function$;

-- A cohort route carries its frozen company query and compiled Company
-- Search beside the same template request a filtered route stores.
select private.a5_24_patch_function(
  'private.derive_sourcing_run_routes_from_filters(jsonb,jsonb,integer,date,text,text,text)',
  array[$old$      'query', coalesce(route -> 'query', 'null'::jsonb),$old$],
  array[$new$      'query', coalesce(route -> 'query', 'null'::jsonb),
      'cohort', case when route ->> 'kind' = 'company_cohort' then
        pg_catalog.jsonb_build_object(
          'employment', route -> 'employment',
          'leftWithinMonths', route -> 'leftWithinMonths',
          'companyQuery', route -> 'companyQuery',
          'companyRequest', private.compile_company_cohort_search_request(
            route -> 'companyQuery', p_as_of_date
          ),
          'companyRequestHash', private.strategy_sha256(
            private.strategy_canonical_json(pg_catalog.jsonb_build_object(
              'apiVersion', p_api_version,
              'request', private.compile_company_cohort_search_request(
                route -> 'companyQuery', p_as_of_date
              )
            ))
          )
        ) end,$new$]
);

select private.a5_24_patch_function(
  'private.freeze_sourcing_run_routes(uuid,uuid,jsonb)',
  array[
    $old$      max_credits_milli, probe_total_count, probe_observed_at
    ) values ($old$,
    $old$      estimate.total_count, estimate.observed_at
    );$old$
  ],
  array[
    $new$      max_credits_milli, probe_total_count, probe_observed_at,
      cohort_employment, cohort_left_within_months,
      company_query_json, company_request_json, company_request_hash,
      company_limit, company_max_credits_milli
    ) values ($new$,
    $new$      estimate.total_count, estimate.observed_at,
      route #>> '{cohort,employment}',
      (route #>> '{cohort,leftWithinMonths}')::integer,
      route #> '{cohort,companyQuery}', route #> '{cohort,companyRequest}',
      route #>> '{cohort,companyRequestHash}',
      (route #>> '{cohort,companyQuery,companyLimit}')::integer,
      (route #>> '{cohort,companyQuery,companyLimit}')::bigint * 30
    );$new$
  ]
);

-- The Run refuses a cohort route whose Company Search does not compile and
-- pins the sum of every cohort route's Company Search ceiling.
select private.a5_24_patch_function(
  'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
  array[
    $old$    where not private.sourcing_run_route_request_is_valid(route_item->'request')$old$,
    $old$    member_replacement_requests_maximum,work_generation
  ) values ($old$,
    $old$    p_reserved_search_milli_credits,p_reserved_search_milli_credits,0,1,1
  );$old$
  ],
  array[
    $new$    where not private.sourcing_run_route_request_is_valid(route_item->'request')
      or (route_item->>'kind'='company_cohort'
        and not coalesce(private.company_cohort_search_request_is_valid(
          route_item#>'{cohort,companyRequest}'
        ),false))$new$,
    $new$    member_replacement_requests_maximum,work_generation,
    company_cohort_maximum_milli_credits
  ) values ($new$,
    $new$    p_reserved_search_milli_credits,p_reserved_search_milli_credits,0,1,1,
    (select coalesce(pg_catalog.sum(
        (route_item#>>'{cohort,companyQuery,companyLimit}')::bigint*30
      ),0)
      from pg_catalog.jsonb_array_elements(routes_value) route_item
      where route_item->>'kind'='company_cohort')
  );$new$
  ]
);

-- A cohort route's person Search dispatches only the request its resolved
-- cohort froze; without a resolved cohort the door is stale.
select private.a5_24_patch_function(
  'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
  array[
    '  route_ceiling_milli bigint;',
    $old$    route_request_hash:=route_record.request_hash;
    route_limit:=route_record.requested_limit;
    route_ceiling_milli:=route_record.max_credits_milli;
    if route_record.request_hash<>private.strategy_sha256($old$
  ],
  array[
    E'  route_ceiling_milli bigint;\n  cohort_record app.sourcing_run_route_cohorts%rowtype;',
    $new$    route_request_hash:=route_record.request_hash;
    if route_record.kind='company_cohort' then
      select cohort_row.* into cohort_record
      from app.sourcing_run_route_cohorts cohort_row
      where cohort_row.sourcing_run_id=run_record.id
        and cohort_row.generation=p_expected_generation
        and cohort_row.route_ordinal=p_route_ordinal;
      if cohort_record.outcome is distinct from 'resolved' then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
      end if;
      route_request:=private.sourcing_run_route_dispatch_request(
        cohort_record.person_request_json,run_record.provider_query_json
      );
      route_request_hash:=cohort_record.person_request_hash;
    end if;
    route_limit:=route_record.requested_limit;
    route_ceiling_milli:=route_record.max_credits_milli;
    if route_request_hash<>private.strategy_sha256($new$
  ]
);

-- A route whose cohort did not resolve is settled as failed.
select private.a5_24_patch_function(
  'private.finish_sourcing_run_route_retrieval(uuid,bigint,uuid)',
  array[$old$    select attempt_row.* into latest_attempt
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id = p_sourcing_run_id$old$],
  array[$new$    if exists (
      select 1 from app.sourcing_run_route_cohorts cohort_row
      where cohort_row.sourcing_run_id = p_sourcing_run_id
        and cohort_row.generation = p_expected_generation
        and cohort_row.route_ordinal = route_index
        and cohort_row.outcome <> 'resolved'
    ) then
      continue;
    end if;
    select attempt_row.* into latest_attempt
    from app.sourcing_provider_attempts attempt_row
    where attempt_row.sourcing_run_id = p_sourcing_run_id$new$]
);

-- A failed cohort is a route failure; a started cohort starts retrieval.
select private.a5_24_patch_function(
  'private.reconcile_sourcing_run(uuid,uuid)',
  array[
    '  ) then 1 else 0 end into search_failure_count;',
    $old$  receipt_incomplete:=receipt_incomplete or exists(
    select 1 from app.sourcing_provider_attempts started_attempt
    where started_attempt.sourcing_run_id=p_sourcing_run_id
      and started_attempt.endpoint='search'
      and started_attempt.generation=detail_record.work_generation
  ) and exists($old$,
    $old$          and route_receipt.selected_for_ingestion
      )
  );$old$
  ],
  array[
    $new$  ) then 1 else 0 end into search_failure_count;
  if exists(
    select 1 from app.sourcing_run_route_cohorts cohort_row
    where cohort_row.sourcing_run_id=p_sourcing_run_id
      and cohort_row.generation=detail_record.work_generation
      and cohort_row.outcome<>'resolved'
  ) then
    search_failure_count:=1;
  end if;$new$,
    $new$  receipt_incomplete:=receipt_incomplete or (exists(
    select 1 from app.sourcing_provider_attempts started_attempt
    where started_attempt.sourcing_run_id=p_sourcing_run_id
      and (started_attempt.endpoint='search'
        or started_attempt.work_kind='company_cohort')
      and started_attempt.generation=detail_record.work_generation
  ) or exists(
    select 1 from app.sourcing_run_route_cohorts started_cohort
    where started_cohort.sourcing_run_id=p_sourcing_run_id
      and started_cohort.generation=detail_record.work_generation
  )) and exists($new$,
    $new$          and route_receipt.selected_for_ingestion
      )
      and not exists(
        select 1 from app.sourcing_run_route_cohorts failed_cohort
        where failed_cohort.sourcing_run_id=p_sourcing_run_id
          and failed_cohort.generation=detail_record.work_generation
          and failed_cohort.route_ordinal=route_row.route_ordinal
          and failed_cohort.outcome<>'resolved'
      )
  );$new$
  ]
);

select private.a5_24_patch_function(
  'private.load_sourcing_run_route_plan(uuid,bigint,uuid)',
  array[$old$    'schemaVersion',1,'outcome','ready','routeCount',route_count
  );$old$],
  array[$new$    'schemaVersion',1,'outcome','ready','routeCount',route_count,
    'cohortRouteOrdinals',(
      select coalesce(pg_catalog.jsonb_agg(
        route_row.route_ordinal order by route_row.route_ordinal
      ), '[]'::jsonb)
      from app.sourcing_run_routes route_row
      where route_row.sourcing_run_id = p_sourcing_run_id
        and route_row.kind = 'company_cohort'
    )
  );$new$]
);

-- Members see each cohort's outcome, company count and company names with
-- headcount; provider company identities never leave the database.
select private.a5_24_patch_function(
  'private.load_sourcing_run_routes(uuid,uuid,uuid,uuid)',
  array[
    $old$      'probeObservedAt', private.enrichment_timestamp(route_row.probe_observed_at)
    ) order by route_row.route_ordinal), '[]'::jsonb)$old$,
    $old$      'probeTotalCount', null, 'probeObservedAt', null
    ));$old$,
    $old$        'searchState', coalesce(latest_attempt.state, 'not_started'),$old$,
    $old$        'retrievalFitCounts', fit_counts
      )$old$
  ],
  array[
    $new$      'probeObservedAt', private.enrichment_timestamp(route_row.probe_observed_at),
      'cohortPlan', case when route_row.kind = 'company_cohort' then
        pg_catalog.jsonb_build_object(
          'employment', route_row.cohort_employment,
          'leftWithinMonths', route_row.cohort_left_within_months,
          'companyLimit', route_row.company_limit
        ) end
    ) order by route_row.route_ordinal), '[]'::jsonb)$new$,
    $new$      'probeTotalCount', null, 'probeObservedAt', null,
      'cohortPlan', null
    ));$new$,
    $new$        'searchState', coalesce(latest_attempt.state, (
          select case cohort_row.outcome
            when 'resolved' then null when 'unknown' then 'unknown'
            else 'refused' end
          from app.sourcing_run_route_cohorts cohort_row
          where cohort_row.sourcing_run_id = run_record.id
            and cohort_row.generation = detail_record.work_generation
            and cohort_row.route_ordinal = route_ordinal_value
        ), 'not_started'),$new$,
    $new$        'retrievalFitCounts', fit_counts,
        'cohort', (
          select pg_catalog.jsonb_build_object(
            'outcome', cohort_row.outcome,
            'companyCount', cohort_row.company_count,
            'providerTotalCount', cohort_row.provider_total_count,
            'refusalCode', cohort_row.refusal_code,
            'companies', coalesce((
              select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'companyName', company.value -> 'companyName',
                'headcountTotal', company.value -> 'headcountTotal'
              ) order by company.position)
              from pg_catalog.jsonb_array_elements(cohort_row.companies_json)
                with ordinality company(value, position)
            ), '[]'::jsonb)
          )
          from app.sourcing_run_route_cohorts cohort_row
          where cohort_row.sourcing_run_id = run_record.id
            and cohort_row.generation = detail_record.work_generation
            and cohort_row.route_ordinal = route_ordinal_value
        )
      )$new$
  ]
);

drop function private.a5_24_patch_function(pg_catalog.regprocedure, text[], text[]);

revoke all privileges on function
  private.compile_company_cohort_search_request(jsonb,date),
  private.company_cohort_search_request_is_valid(jsonb),
  private.company_cohort_person_condition(text,integer,bigint[],date),
  private.protect_sourcing_run_route_cohorts(),
  private.insert_refused_company_cohort(uuid,bigint,integer,text,text,uuid,uuid),
  private.admit_company_cohort_call(uuid,bigint,integer,uuid),
  private.settle_company_cohort_call(uuid,uuid,jsonb),
  private.refuse_company_cohort_route(uuid,bigint,integer,text,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.admit_company_cohort_call(uuid,bigint,integer,uuid),
  private.settle_company_cohort_call(uuid,uuid,jsonb),
  private.refuse_company_cohort_route(uuid,bigint,integer,text,uuid)
to provena_worker;

reset search_path;
reset role;
commit;
