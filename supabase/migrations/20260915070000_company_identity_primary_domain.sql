begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

drop function private.load_company_identity(uuid, uuid, text);

create function private.load_company_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_slug text
)
returns table (
  outcome text,
  company_id uuid,
  company_name text,
  company_slug text,
  company_status text,
  primary_domain text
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
      null::text, null::text, null::text;
    return;
  end if;

  return query
  select 'loaded'::text, company_row.id, company_row.name,
    company_row.slug::text, company_row.status::text,
    company_row.primary_domain::text
  from app.companies as company_row
  where company_row.slug = p_company_slug
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text,
      null::text, null::text, null::text;
  end if;
end
$function$;

revoke all privileges on function private.load_company_identity(uuid, uuid, text)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function private.load_company_identity(uuid, uuid, text)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260915070000', '20260908022000', null);

reset role;

commit;
