begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.load_company_identity(uuid,uuid,text)') is null
    or pg_catalog.to_regclass('app.company_logos') is null
    or pg_catalog.to_regclass('app.members') is null then
    raise exception 'The agent tool read doors need the Company identity door, Company logos and Members.';
  end if;
end
$check$;

create function private.load_company_identity_by_id(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  company_name text,
  company_slug text,
  company_status text,
  primary_domain text,
  logo_version bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::text, null::text, null::text, null::bigint;
    return;
  end if;

  return query
  select 'loaded'::text, company_row.id, company_row.name,
    company_row.slug::text, company_row.status::text,
    company_row.primary_domain::text, logo_row.lock_version
  from app.companies as company_row
  left join app.company_logos as logo_row
    on logo_row.company_id = company_row.id
  where company_row.id = p_company_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text,
      null::text, null::text, null::text, null::bigint;
  end if;
end
$function$;

revoke all privileges on function private.load_company_identity_by_id(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_identity_by_id(uuid, uuid, uuid)
to provena_web;

comment on function private.load_company_identity_by_id(uuid, uuid, uuid) is
  'PRO-571. Active-Member-pair checked read of one active Company by id, with its primary domain and the version of its uploaded logo (null when none). Same shape as load_company_identity. Outcomes: loaded, actor_forbidden, not_found. Web only.';

create function private.load_acting_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (
  outcome text,
  member_id uuid,
  display_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return query
  select 'loaded'::text, actor_member.id,
    nullif(pg_catalog.btrim(actor_member.display_name), '')
  from app.members as actor_member
  where actor_member.id = p_actor_member_id
    and actor_member.auth_user_id = p_actor_auth_user_id
    and actor_member.status = 'active'::app.member_status;

  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::text;
  end if;
end
$function$;

revoke all privileges on function private.load_acting_member(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_acting_member(uuid, uuid)
to provena_web;

comment on function private.load_acting_member(uuid, uuid) is
  'PRO-571. Active-Member-pair checked read of the acting Member''s id and trimmed display name (null when blank). Outcomes: loaded, actor_forbidden. Web only.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113110000', '20261101021046', null);

reset search_path;
reset role;

commit;
