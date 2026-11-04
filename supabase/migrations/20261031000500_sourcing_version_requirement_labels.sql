-- PRO-489. A card names each requirement by the label in the spec its run was
-- pinned to. A refinement keeps a requirement's id and can change what it
-- asks, so a run found under an earlier version of a persona must be labelled
-- from that version and never from the chat's current one. This is the web's
-- only read of a non-current version's requirements: the labels, and nothing
-- else the spec holds.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.load_sourcing_version_requirement_labels(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_ids uuid[])
returns table (outcome text, versions_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if p_version_ids is null
    or pg_catalog.cardinality(p_version_ids) not between 1 and 25
    or pg_catalog.array_position(p_version_ids, null::uuid) is not null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text,
    coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'versionId', version_row.id,
          'requirements', (
            select coalesce(
              pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'id', requirement.item ->> 'id',
                  'label', requirement.item ->> 'label')
                order by requirement.position),
              '[]'::jsonb)
            from pg_catalog.jsonb_array_elements(
              version_row.filters_json -> 'requirements')
              with ordinality as requirement(item, position)
            where pg_catalog.jsonb_typeof(requirement.item) = 'object')
        )
        order by version_row.id),
      '[]'::jsonb)
  from app.strategy_versions as version_row
  join app.strategies as strategy_row on strategy_row.id = version_row.strategy_id
  where strategy_row.role_id = p_role_id
    and version_row.id = any(p_version_ids)
    and version_row.filters_json ->> 'kind' = 'checklist'
    and version_row.filters_json ->> 'schemaVersion' in ('1', '2')
    and pg_catalog.jsonb_typeof(version_row.filters_json -> 'requirements') = 'array';
end
$function$;

revoke all privileges on function private.load_sourcing_version_requirement_labels(uuid, uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_version_requirement_labels(uuid, uuid, uuid, uuid[])
to provena_web;

comment on function private.load_sourcing_version_requirement_labels(uuid, uuid, uuid, uuid[]) is
  'PRO-489. The requirement labels of up to 25 strategy versions of one Role, as versions_json [{versionId, requirements: [{id, label}]}] in version id order, for the checklist v1 and v2 specs among them. A version of another Role, a version that is not a checklist and an unknown id are left out. Nothing else of a spec comes back: no query plan, ranking, definitions, notes or prompt text. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request. Active-Member-pair checked and the Role''s Company must be active; web runtime only.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_sourcing_version_requirement_labels(uuid,uuid,uuid,uuid[])') is null
    or not exists (
      select 1
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.strategy_versions'::pg_catalog.regclass
        and attribute_row.attname = 'filters_json'
        and not attribute_row.attisdropped)
  then
    raise exception 'PRO-489: the version labels read was not created over strategy_versions.filters_json';
  end if;
end
$check$;

-- Only the web reads this door. The ledger floor stays: an older worker never
-- calls it, and the web floor is raised in the build that does.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261031000500', '20261031000300', null);

reset search_path;
reset role;

commit;
