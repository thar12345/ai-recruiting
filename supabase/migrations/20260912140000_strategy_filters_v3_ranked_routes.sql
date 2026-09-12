-- A5-23: ranked retrieval routes inside Filters V3. A ranked route names one
-- direct root child exactly as a filtered route does, but carries a plain
-- query instead of a sort: the provider ranks that child's exact pool by
-- relevance to the query. Filtered routes and content without routes keep
-- their bytes, checksum, rendering and meaning.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912140000', '20260908022000', null);

-- Mirrors normalizeStrategyRankedRouteQueryV3 in packages/domain for stored,
-- already canonical content: 2 to 24 ASCII words joined by single spaces, at
-- most 200 characters, with no operator, quote or grouping syntax.
create function private.strategy_ranked_route_query_is_valid(p_query text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.char_length(p_query) between 1 and 200
    and p_query ~ '^[A-Za-z0-9][A-Za-z0-9.,''&/+#-]*( [A-Za-z0-9][A-Za-z0-9.,''&/+#-]*){1,23}$',
    false
  )
$function$;

-- Mirrors normalizeStrategyRoutesV3 in packages/domain. Routes are stored in
-- root-child order, so each route names exactly the child at its position;
-- the kind decides whether the route carries a sort or a ranked query.
create or replace function private.strategy_filter_routes_v3_are_valid(p_filters jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  routes jsonb;
  children jsonb;
  route jsonb;
  route_index integer;
  intent text;
  share_total integer := 0;
begin
  if pg_catalog.jsonb_typeof(p_filters) <> 'object' then
    return false;
  end if;
  if not (p_filters ? 'routes') then
    return true;
  end if;
  routes := p_filters -> 'routes';
  children := p_filters #> '{root,children}';
  if pg_catalog.jsonb_typeof(routes) <> 'array'
    or pg_catalog.jsonb_array_length(routes) not between 1 and 4
    or p_filters #>> '{root,kind}' is distinct from 'any'
    or pg_catalog.jsonb_typeof(children) <> 'array'
    or pg_catalog.jsonb_array_length(children)
      <> pg_catalog.jsonb_array_length(routes)
  then
    return false;
  end if;
  for route_index in 0 .. pg_catalog.jsonb_array_length(routes) - 1 loop
    route := routes -> route_index;
    intent := route ->> 'intent';
    if route ->> 'kind' = 'filtered' then
      if not private.strategy_json_has_exact_keys(
          route, array['childId','intent','kind','share','sort']::text[]
        )
        or route ->> 'sort' not in (
          'provider_id', 'recently_changed_jobs', 'profile_updated',
          'role_started', 'company_tenure'
        )
      then
        return false;
      end if;
    elsif route ->> 'kind' = 'ranked' then
      if not private.strategy_json_has_exact_keys(
          route, array['childId','intent','kind','query','share']::text[]
        )
        or pg_catalog.jsonb_typeof(route -> 'query') <> 'string'
        or not private.strategy_ranked_route_query_is_valid(route ->> 'query')
      then
        return false;
      end if;
    else
      return false;
    end if;
    if pg_catalog.jsonb_typeof(route -> 'childId') <> 'string'
      or route ->> 'childId' is distinct from children -> route_index ->> 'id'
      or pg_catalog.jsonb_typeof(route -> 'intent') <> 'string'
      or pg_catalog.normalize(intent, 'NFC') <> intent
      or intent ~ '^[[:space:]]' or intent ~ '[[:space:]]$'
      or pg_catalog.char_length(intent) not between 1 and 80
      or intent ~ '[[:cntrl:]]'
      or pg_catalog.jsonb_typeof(route -> 'share') <> 'number'
      or (route ->> 'share') !~ '^[0-9]{1,3}$'
      or (route ->> 'share')::integer not between 10 and 100
    then
      return false;
    end if;
    share_total := share_total + (route ->> 'share')::integer;
  end loop;
  return share_total = 100;
exception when others then
  return false;
end
$function$;

-- Byte-identical to renderStrategyFiltersV3: a ranked route line names the
-- query it ranks by instead of an order.
do $render_patch$
declare
  definition text;
  marker constant text := $old$    rendered := rendered || E'\nRoute: '
      || pg_catalog.to_jsonb(clause ->> 'intent')::text
      || ' retrieves ' || (clause ->> 'childId')
      || ' by ' || (clause ->> 'sort')
      || ' for ' || (clause ->> 'share') || '% of the batch';$old$;
  replacement constant text := $new$    rendered := rendered || E'\nRoute: '
      || pg_catalog.to_jsonb(clause ->> 'intent')::text
      || case when clause ->> 'kind' = 'ranked'
        then ' ranks ' || (clause ->> 'childId')
          || ' by relevance to '
          || pg_catalog.to_jsonb(clause ->> 'query')::text
        else ' retrieves ' || (clause ->> 'childId')
          || ' by ' || (clause ->> 'sort') end
      || ' for ' || (clause ->> 'share') || '% of the batch';$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.render_strategy_filters_v1(jsonb)'::regprocedure
  );
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'A5-23 could not patch the Filters renderer exactly once';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$render_patch$;

revoke all privileges on function
  private.strategy_ranked_route_query_is_valid(text),
  private.strategy_filter_routes_v3_are_valid(jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

comment on function private.strategy_ranked_route_query_is_valid(text) is
  'Canonical ranked route query: 2 to 24 ASCII words joined by single spaces, at most 200 characters.';

reset search_path;
reset role;
commit;
