begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.load_sourcing_card_profiles(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profile boolean
)
returns table (outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_run_id is null
    or p_result_ids is null or p_include_profile is null
    or pg_catalog.cardinality(p_result_ids) > 100
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.sourcing_runs sr
    where sr.id = p_run_id and sr.role_id = p_role_id
      and (private.is_search_run_source(sr.source)
        or sr.source = 'linkedin_url_import'::app.run_source)
  ) then
    return query select 'run_not_found'::text, null::jsonb;
    return;
  end if;

  -- The leading row marks a successful read, so a request that matches no
  -- result is told apart from one the database could not answer.
  return query select 'loaded'::text, null::jsonb;

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'resultId', rr.id,
      'photoUrl', ps.profile_json->>'photoUrl',
      'location', ps.profile_json->>'location')
    || case when p_include_profile then pg_catalog.jsonb_build_object(
        'profileSchemaVersion', ps.profile_schema_version,
        'profile', ps.profile_json) else '{}'::pg_catalog.jsonb end
  from app.sourcing_run_results rr
  join app.person_profile_snapshots ps
    on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
  where rr.sourcing_run_id = p_run_id and rr.role_id = p_role_id
    and rr.id = any (p_result_ids)
  order by rr.match_rank, rr.id;
end
$function$;

revoke all privileges on function private.load_sourcing_card_profiles(uuid, uuid, uuid, uuid, uuid[], boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_card_profiles(uuid, uuid, uuid, uuid, uuid[], boolean)
to provena_web;

comment on function private.load_sourcing_card_profiles(uuid, uuid, uuid, uuid, uuid[], boolean) is
  'PRO-505. The photo and location a Sourcing card face draws, and with p_include_profile the saved profile behind its details, for at most 100 results of one run. Active-Member-pair, active-Company Role and run-source checked like private.load_sourcing_run_review_facets, but it reads no completeness, suppression or review state, so one card''s details cost one snapshot read. The first row is the loaded marker with a null row_json; a result id that is not on the run is simply absent. Web only; reads nothing a Member cannot already open on the review route.';

do $check$
declare
  door constant text := 'private.load_sourcing_card_profiles(uuid,uuid,uuid,uuid,uuid[],boolean)';
begin
  if pg_catalog.to_regprocedure(door) is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
        and a.attname = 'profile_schema_version' and not a.attisdropped)
  then
    raise exception 'PRO-505: an object this migration relies on is missing';
  end if;
  if not pg_catalog.has_function_privilege('provena_web', door, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', door, 'execute')
    or pg_catalog.has_function_privilege('provena_backup', door, 'execute')
  then
    raise exception 'PRO-505: the card profiles door must execute for web only';
  end if;
end
$check$;

-- A web-only read nothing deployed calls: the ledger floor stays where the
-- previous head row put it. The web build that calls the door raises its own
-- minimum in packages/database/src/schema-compatibility.ts.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104233700', '20261101021046', null);

reset search_path;
reset role;

commit;
