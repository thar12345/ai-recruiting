-- Expose the persisted intake facts needed by the live Role overview. The
-- function remains active-Member-pair checked and returns no setup data for a
-- forbidden actor or a missing Role.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

drop function private.load_role_identity(uuid, uuid, uuid);

create function private.load_role_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  role_title text,
  role_status text,
  company_id uuid,
  company_name text,
  company_slug text,
  hiring_manager_name text,
  hiring_manager_email text,
  scheduling_url text,
  weekly_approval_target smallint,
  slack_channel_configured boolean,
  job_description_version_id uuid,
  job_description_source_kind text,
  job_description_source_url text
)
language sql
stable
security definer
set search_path = ''
as $function$
  with actor as (
    select exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    ) as allowed
  ),
  found as (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      role_row.status::text as role_status,
      company_row.id as company_id,
      company_row.name as company_name,
      company_row.slug::text as company_slug,
      role_row.hiring_manager_name,
      role_row.hiring_manager_email::text,
      role_row.scheduling_url,
      role_row.weekly_approval_target,
      role_row.slack_channel_id is not null as slack_channel_configured,
      jd_row.id as job_description_version_id,
      jd_row.source_kind as job_description_source_kind,
      jd_row.source_url
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    left join app.job_description_versions as jd_row
      on jd_row.id = role_row.current_job_description_id
      and jd_row.role_id = role_row.id
      and jd_row.fetch_status = 'succeeded'::app.work_status
    cross join actor
    where actor.allowed and role_row.id = p_role_id
  )
  select
    case
      when not actor.allowed then 'actor_forbidden'
      when found.role_id is null then 'not_found'
      else 'loaded'
    end,
    found.role_id,
    found.role_title,
    found.role_status,
    found.company_id,
    found.company_name,
    found.company_slug,
    found.hiring_manager_name,
    found.hiring_manager_email,
    found.scheduling_url,
    found.weekly_approval_target,
    found.slack_channel_configured,
    found.job_description_version_id,
    found.job_description_source_kind,
    found.source_url
  from actor
  left join found on actor.allowed;
$function$;

revoke all privileges on function private.load_role_identity(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.load_role_identity(uuid, uuid, uuid)
  to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260906070000', '20260904200000', null);

reset search_path;
reset role;

commit;
