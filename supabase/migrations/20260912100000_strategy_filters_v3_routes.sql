-- A5-22: named retrieval routes inside Filters V3. Content without routes
-- keeps its bytes, checksum, rendering and meaning; named routes partition an
-- any root exactly, one route per direct child in root order.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912100000', '20260908022000', null);

-- Reviewed function bodies are patched in place so every untouched line keeps
-- its reviewed bytes. A patch that does not match its exact expected
-- occurrence count aborts the migration.
create function private.a5_22_patch_function(
  p_function pg_catalog.regprocedure,
  p_old text,
  p_new text,
  p_occurrences integer default 1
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
  if occurrences is distinct from p_occurrences then
    raise exception 'A5-22 could not patch %: matched % time(s), expected %',
      p_function, occurrences, p_occurrences;
  end if;
  execute pg_catalog.replace(definition, p_old, p_new);
end
$function$;

-- Mirrors normalizeStrategyRoutesV3 in packages/domain. Routes are stored in
-- root-child order, so each route names exactly the child at its position.
create function private.strategy_filter_routes_v3_are_valid(p_filters jsonb)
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
    if not private.strategy_json_has_exact_keys(
        route, array['childId','intent','kind','share','sort']::text[]
      )
      or route ->> 'kind' is distinct from 'filtered'
      or route ->> 'sort' not in (
        'provider_id', 'recently_changed_jobs', 'profile_updated',
        'role_started', 'company_tenure'
      )
      or pg_catalog.jsonb_typeof(route -> 'childId') <> 'string'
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

select private.a5_22_patch_function(
  'private.strategy_filters_v3_is_valid(jsonb)',
  $old$  if not private.strategy_json_has_exact_keys(
    p_filters, array['schemaVersion','root','hardConstraints']::text[]
  ) or p_filters -> 'schemaVersion' <> '3'::jsonb then$old$,
  $new$  if not private.strategy_json_has_exact_keys(
    p_filters - 'routes', array['schemaVersion','root','hardConstraints']::text[]
  ) or p_filters -> 'schemaVersion' <> '3'::jsonb
    or not private.strategy_filter_routes_v3_are_valid(p_filters) then$new$
);

select private.a5_22_patch_function(
  'private.strategy_filters_v3_is_valid(jsonb)',
  $old$private.strategy_filters_v3_as_v2(p_filters)$old$,
  $new$private.strategy_filters_v3_as_v2(p_filters - 'routes')$new$
);

select private.a5_22_patch_function(
  'private.strategy_criteria_v3_is_valid(jsonb,jsonb)',
  $old$private.strategy_filters_v3_as_v2(p_filters)$old$,
  $new$private.strategy_filters_v3_as_v2(p_filters - 'routes')$new$
);

select private.a5_22_patch_function(
  'private.strategy_grounding_v1_is_valid(jsonb,jsonb,jsonb)',
  $old$private.strategy_filters_v3_as_v2(p_filters)$old$,
  $new$private.strategy_filters_v3_as_v2(p_filters - 'routes')$new$
);

-- Byte-identical to renderStrategyFiltersV3: route lines follow the hard
-- constraints and appear only when routes are named.
select private.a5_22_patch_function(
  'private.render_strategy_filters_v1(jsonb)',
  $old$  return rendered;$old$,
  $new$  for clause in
    select item.value
    from pg_catalog.jsonb_array_elements(
      coalesce(p_filters -> 'routes', '[]'::jsonb)
    ) with ordinality item(value, position)
    order by item.position
  loop
    rendered := rendered || E'\nRoute: '
      || pg_catalog.to_jsonb(clause ->> 'intent')::text
      || ' retrieves ' || (clause ->> 'childId')
      || ' by ' || (clause ->> 'sort')
      || ' for ' || (clause ->> 'share') || '% of the batch';
  end loop;
  return rendered;$new$
);

drop function private.a5_22_patch_function(
  pg_catalog.regprocedure, text, text, integer
);

revoke all privileges on function
  private.strategy_filter_routes_v3_are_valid(jsonb)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

reset search_path;
reset role;
commit;
