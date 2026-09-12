-- A5-24: company-first retrieval routes inside Filters V3. A route of kind
-- company_cohort carries a provider-neutral company query (names, domains,
-- industries and company-level bounds) and the employment variant it
-- retrieves. Provider company identifiers are never Strategy content: they
-- are resolved per Run and frozen with the Run.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912150000', '20260908022000', null);

create function private.a5_24_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text
)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  definition text;
  occurrences integer;
begin
  definition := pg_catalog.pg_get_functiondef(p_function);
  occurrences := (
    pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, p_old, ''))
  ) / pg_catalog.length(p_old);
  if occurrences is distinct from 1 then
    raise exception 'A5-24 could not patch %: matched % time(s), expected 1',
      p_function, occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- Mirrors normalizeBoundedText: NFC, trim-stable, one to p_maximum code points
-- and free of control characters.
create function private.strategy_company_cohort_text_is_canonical(
  p_value jsonb,
  p_maximum integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  value_text text;
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'string' then
    return false;
  end if;
  value_text := p_value #>> '{}';
  return pg_catalog.normalize(value_text, 'NFC') = value_text
    and value_text !~ '^[[:space:]]' and value_text !~ '[[:space:]]$'
    and pg_catalog.char_length(value_text) between 1 and p_maximum
    and value_text !~ '[[:cntrl:]]';
exception when others then
  return false;
end
$function$;

-- A strictly ascending (byte order) array of canonical values.
create function private.strategy_company_cohort_list_is_valid(
  p_values jsonb,
  p_maximum_count integer,
  p_kind text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  item jsonb;
  previous text;
  value_text text;
begin
  if pg_catalog.jsonb_typeof(p_values) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_values) > p_maximum_count
  then
    return false;
  end if;
  for item in select entry.value
    from pg_catalog.jsonb_array_elements(p_values) with ordinality entry(value, position)
    order by entry.position
  loop
    if p_kind = 'domain' then
      if pg_catalog.jsonb_typeof(item) is distinct from 'string' then
        return false;
      end if;
      value_text := item #>> '{}';
      -- Mirrors normalizeDomain: lower-case labels, no leading or trailing
      -- hyphen, a final label that starts with a letter.
      if pg_catalog.octet_length(value_text) > 253
        or value_text !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
      then
        return false;
      end if;
    else
      if not private.strategy_company_cohort_text_is_canonical(
          item, case p_kind when 'name' then 120 else 80 end
        )
      then
        return false;
      end if;
      value_text := item #>> '{}';
      -- A digits-only name could smuggle a provider company identifier.
      if p_kind = 'name' and value_text ~ '^[0-9[:space:].,_-]+$' then
        return false;
      end if;
    end if;
    if previous is not null and not (previous collate "C" < value_text collate "C") then
      return false;
    end if;
    previous := value_text;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;

-- Mirrors normalizeStrategyCompanyCohortQueryV3 over canonical stored JSON.
create function private.strategy_company_cohort_query_v3_is_valid(p_query jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  bounds jsonb;
  growth jsonb;
begin
  if not coalesce(private.strategy_json_has_exact_keys(p_query, array[
      'acquisitionStatus','companyDomains','companyLimit','companyNames',
      'headcountGrowth','headcountTotal','industries','lastFundraiseBeforeMonths'
    ]::text[]), false)
    or not private.strategy_company_cohort_list_is_valid(p_query -> 'companyNames', 10, 'name')
    or not private.strategy_company_cohort_list_is_valid(p_query -> 'companyDomains', 10, 'domain')
    or not private.strategy_company_cohort_list_is_valid(p_query -> 'industries', 5, 'industry')
    or pg_catalog.jsonb_array_length(p_query -> 'companyNames')
      + pg_catalog.jsonb_array_length(p_query -> 'companyDomains')
      + pg_catalog.jsonb_array_length(p_query -> 'industries') = 0
    or pg_catalog.jsonb_typeof(p_query -> 'companyLimit') is distinct from 'number'
    or (p_query ->> 'companyLimit') !~ '^[0-9]{1,2}$'
    or (p_query ->> 'companyLimit')::integer not between 1 and 50
    or (p_query -> 'acquisitionStatus' <> 'null'::jsonb
      and p_query -> 'acquisitionStatus' <> '"acquired"'::jsonb)
    or (p_query -> 'lastFundraiseBeforeMonths' <> 'null'::jsonb and (
      pg_catalog.jsonb_typeof(p_query -> 'lastFundraiseBeforeMonths') <> 'number'
      or (p_query ->> 'lastFundraiseBeforeMonths') !~ '^[0-9]{1,3}$'
      or (p_query ->> 'lastFundraiseBeforeMonths')::integer not between 1 and 240
    ))
  then
    return false;
  end if;
  bounds := p_query -> 'headcountTotal';
  if bounds <> 'null'::jsonb and (
    not coalesce(private.strategy_json_has_exact_keys(
      bounds, array['maximum','minimum']::text[]
    ), false)
    or (bounds -> 'minimum' = 'null'::jsonb and bounds -> 'maximum' = 'null'::jsonb)
    or (bounds -> 'minimum' <> 'null'::jsonb and (
      (bounds ->> 'minimum') !~ '^[0-9]{1,8}$'
      or (bounds ->> 'minimum')::integer not between 1 and 10000000
    ))
    or (bounds -> 'maximum' <> 'null'::jsonb and (
      (bounds ->> 'maximum') !~ '^[0-9]{1,8}$'
      or (bounds ->> 'maximum')::integer not between 1 and 10000000
    ))
    or (bounds -> 'minimum' <> 'null'::jsonb and bounds -> 'maximum' <> 'null'::jsonb
      and (bounds ->> 'minimum')::integer > (bounds ->> 'maximum')::integer)
  ) then
    return false;
  end if;
  growth := p_query -> 'headcountGrowth';
  if growth <> 'null'::jsonb and (
    not coalesce(private.strategy_json_has_exact_keys(
      growth, array['comparison','percent','window']::text[]
    ), false)
    or growth ->> 'comparison' not in ('gte', 'lte')
    or growth ->> 'window' not in ('3m', '6m', '12m')
    or pg_catalog.jsonb_typeof(growth -> 'percent') <> 'number'
    or (growth ->> 'percent') !~ '^-?[0-9]{1,4}$'
    or (growth ->> 'percent')::integer not between -100 and 1000
  ) then
    return false;
  end if;
  return true;
exception when others then
  return false;
end
$function$;

create function private.strategy_company_cohort_route_v3_is_valid(p_route jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  return coalesce(
    private.strategy_json_has_exact_keys(p_route, array[
      'childId','companyQuery','employment','intent','kind','leftWithinMonths',
      'share','sort'
    ]::text[])
    and p_route ->> 'kind' = 'company_cohort'
    and (
      (p_route ->> 'employment' = 'current'
        and p_route -> 'leftWithinMonths' = 'null'::jsonb)
      or (p_route ->> 'employment' = 'recently_left'
        and pg_catalog.jsonb_typeof(p_route -> 'leftWithinMonths') = 'number'
        and (p_route ->> 'leftWithinMonths') ~ '^[0-9]{1,2}$'
        and (p_route ->> 'leftWithinMonths')::integer between 1 and 24)
    )
    and private.strategy_company_cohort_query_v3_is_valid(p_route -> 'companyQuery'),
    false
  );
exception when others then
  return false;
end
$function$;

select private.a5_24_patch_function(
  'private.strategy_filter_routes_v3_are_valid(jsonb)',
  $old$    if not private.strategy_json_has_exact_keys(
        route, array['childId','intent','kind','share','sort']::text[]
      )
      or route ->> 'kind' is distinct from 'filtered'$old$,
  $new$    if not coalesce(
        (route ->> 'kind' = 'filtered'
          and private.strategy_json_has_exact_keys(
            route, array['childId','intent','kind','share','sort']::text[]
          ))
        or private.strategy_company_cohort_route_v3_is_valid(route),
        false
      )$new$
);

-- Byte-identical to renderCompanyCohortRouteV3; empty for a filtered route.
create function private.render_strategy_company_cohort_route_v3(p_route jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  query jsonb := p_route -> 'companyQuery';
  anchors text[] := array[]::text[];
  clauses text[] := array[]::text[];
  cohort text;
  who text;
begin
  if p_route ->> 'kind' is distinct from 'company_cohort' then
    return '';
  end if;
  if pg_catalog.jsonb_array_length(query -> 'companyNames') > 0 then
    anchors := anchors || ('names ' || (
      select pg_catalog.string_agg(
        pg_catalog.to_jsonb(item.value #>> '{}')::text, ', '
        order by item.position
      )
      from pg_catalog.jsonb_array_elements(query -> 'companyNames')
        with ordinality item(value, position)
    ));
  end if;
  if pg_catalog.jsonb_array_length(query -> 'companyDomains') > 0 then
    anchors := anchors || ('domains ' || (
      select pg_catalog.string_agg(item.value #>> '{}', ', ' order by item.position)
      from pg_catalog.jsonb_array_elements(query -> 'companyDomains')
        with ordinality item(value, position)
    ));
  end if;
  if pg_catalog.jsonb_array_length(query -> 'industries') > 0 then
    anchors := anchors || ('industries ' || (
      select pg_catalog.string_agg(
        pg_catalog.to_jsonb(item.value #>> '{}')::text, ', '
        order by item.position
      )
      from pg_catalog.jsonb_array_elements(query -> 'industries')
        with ordinality item(value, position)
    ));
  end if;
  if pg_catalog.jsonb_typeof(query #> '{headcountTotal,minimum}') = 'number' then
    clauses := clauses || ('headcount at least ' || (query #>> '{headcountTotal,minimum}'));
  end if;
  if pg_catalog.jsonb_typeof(query #> '{headcountTotal,maximum}') = 'number' then
    clauses := clauses || ('headcount at most ' || (query #>> '{headcountTotal,maximum}'));
  end if;
  if pg_catalog.jsonb_typeof(query -> 'headcountGrowth') = 'object' then
    clauses := clauses || (
      (query #>> '{headcountGrowth,window}') || ' headcount growth '
      || case query #>> '{headcountGrowth,comparison}'
        when 'gte' then 'at least' else 'at most' end
      || ' ' || (query #>> '{headcountGrowth,percent}') || '%'
    );
  end if;
  if pg_catalog.jsonb_typeof(query -> 'acquisitionStatus') = 'string' then
    clauses := clauses || ('acquisition status ' || (query ->> 'acquisitionStatus'));
  end if;
  if pg_catalog.jsonb_typeof(query -> 'lastFundraiseBeforeMonths') = 'number' then
    clauses := clauses || (
      'last fundraise more than ' || (query ->> 'lastFundraiseBeforeMonths')
      || ' months ago'
    );
  end if;
  cohort := 'one of up to ' || (query ->> 'companyLimit') || ' companies';
  who := case p_route ->> 'employment'
    when 'current' then 'currently at ' || cohort
    else 'who left ' || cohort || ' within '
      || (p_route ->> 'leftWithinMonths') || ' months'
  end;
  return ' from people ' || who || ' with any of '
    || (
      select pg_catalog.string_agg(item.value, '; ' order by item.position)
      from pg_catalog.unnest(anchors) with ordinality item(value, position)
    )
    || case when pg_catalog.cardinality(clauses) = 0 then ''
      else ' and ' || (
        select pg_catalog.string_agg(item.value, '; ' order by item.position)
        from pg_catalog.unnest(clauses) with ordinality item(value, position)
      ) end;
end
$function$;

select private.a5_24_patch_function(
  'private.render_strategy_filters_v1(jsonb)',
  $old$      || ' for ' || (clause ->> 'share') || '% of the batch';$old$,
  $new$      || ' for ' || (clause ->> 'share') || '% of the batch'
      || private.render_strategy_company_cohort_route_v3(clause);$new$
);

drop function private.a5_24_patch_function(pg_catalog.regprocedure, text, text);

revoke all privileges on function
  private.strategy_company_cohort_text_is_canonical(jsonb,integer),
  private.strategy_company_cohort_list_is_valid(jsonb,integer,text),
  private.strategy_company_cohort_query_v3_is_valid(jsonb),
  private.strategy_company_cohort_route_v3_is_valid(jsonb),
  private.render_strategy_company_cohort_route_v3(jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

reset search_path;
reset role;
commit;
