begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The Company register read gains one trailing column, so it is dropped and
-- recreated. A deployed web build selects the read's columns by name and never
-- the new one, so it keeps reading the register unchanged and the ledger floor
-- stays. A web build that selects the new column refuses an older database at
-- readiness through its own minimum.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261209223436', '20261130133859', null);

drop function private.load_company_sending_infrastructure(uuid, uuid, uuid);

create function private.load_company_sending_infrastructure(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  domain_id uuid,
  domain_name text,
  domain_status text,
  domain_ordered_at timestamptz,
  domain_failure_code text,
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_first_name text,
  inbox_last_name text,
  inbox_warmup_status text,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_safe_to_send_at timestamptz,
  holding_role_id uuid,
  holding_role_title text,
  inbox_released_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.ordered_at,
    domain_row.failure_code,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.warmup_status::text,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.safe_to_send_at,
    holder.id,
    holder.title,
    inbox_row.released_at
  from app.sending_domains as domain_row
  -- The holder is the Role that owns the domain. Every mailbox on it belongs to
  -- that Role, so there is no per-mailbox holder to resolve.
  join app.roles as holder on holder.id = domain_row.role_id
  -- A released mailbox stays listed: its row survives the archive, and a
  -- mailbox whose order was placed still exists and costs money with the
  -- provider, so the register shows it as released rather than hiding it.
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  where domain_row.company_id = p_company_id
    and domain_row.retired_at is null
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by domain_row.created_at, inbox_row.local_part collate pg_catalog."C"
$function$;

revoke all privileges on function
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_release_operator,
  provena_backup;
grant execute on function
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
to provena_web;

comment on function private.load_company_sending_infrastructure(uuid, uuid, uuid) is
  'Active-Member read of a Company''s sending register: each live domain with the Role that holds it, and each live mailbox on it with when archiving that Role released it, null while the Role still holds it. Web only.';

do $check$
begin
  if pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.load_company_sending_infrastructure(uuid, uuid, uuid)'::pg_catalog.regprocedure),
    'holding_role_title text, inbox_released_at timestamp with time zone)') = 0
  then
    raise exception 'The Company register read does not end with the release time.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc as function_row
    where function_row.oid = 'private.load_company_sending_infrastructure(uuid, uuid, uuid)'::pg_catalog.regprocedure
      and function_row.prosecdef
  ) then
    raise exception 'The Company register read must be a security definer function.';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
