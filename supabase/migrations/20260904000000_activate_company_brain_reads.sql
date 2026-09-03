begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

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
  company_status text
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
      null::text, null::text;
    return;
  end if;

  return query
  select 'loaded'::text, company_row.id, company_row.name,
    company_row.slug::text, company_row.status::text
  from app.companies as company_row
  where company_row.slug = p_company_slug
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text,
      null::text, null::text;
  end if;
end
$function$;

create function private.load_company_brain_state(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  company_brain_id uuid,
  lock_version bigint,
  current_version_json jsonb,
  latest_job_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  brain_record app.company_brains%rowtype;
  current_version jsonb;
  latest_job jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::bigint, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::bigint, null::jsonb, null::jsonb;
    return;
  end if;

  select brain_row.* into brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = p_company_id;

  if brain_record.id is null then
    return query select 'loaded'::text, p_company_id, null::uuid,
      null::bigint, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'versionNumber', version_row.version_number,
    'schemaVersion', version_row.schema_version,
    'createdAt', version_row.created_at,
    'coverage', version_row.section_coverage_json,
    'items', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'itemId', item_row.id,
          'section', item_row.section,
          'text', item_row.display_text,
          'ordinal', item_row.ordinal,
          'stableKey', item_row.stable_key,
          'originKind', item_row.origin_kind,
          'sources', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'sourceId', source_row.id,
                'url', source_row.url,
                'title', source_row.title,
                'publisher', source_row.publisher,
                'publishedAt', source_row.published_at,
                'retrievedAt', source_row.retrieved_at
              ) order by source_row.url collate pg_catalog."C", source_row.id
            )
            from app.company_brain_sources as source_row
            where source_row.company_brain_version_id = version_row.id
              and source_row.company_brain_item_id = item_row.id
          ), '[]'::jsonb)
        ) order by item_row.section collate pg_catalog."C",
          item_row.ordinal, item_row.id
      )
      from app.company_brain_items as item_row
      where item_row.company_brain_version_id = version_row.id
    ), '[]'::jsonb)
  ) into current_version
  from app.company_brain_versions as version_row
  where version_row.id = brain_record.current_version_id
    and version_row.company_brain_id = brain_record.id;

  select pg_catalog.jsonb_build_object(
    'jobId', job_row.id,
    'status', job_row.status::text,
    'createdAt', job_row.created_at,
    'startedAt', job_row.started_at,
    'completedAt', job_row.completed_at,
    'heartbeatAt', job_row.heartbeat_at,
    'leaseExpiresAt', job_row.lease_expires_at,
    'executionAttemptCount', job_row.execution_attempt_count,
    'errorCode', job_row.error_code
  ) into latest_job
  from app.job_runs as job_row
  where job_row.job_type = 'generate-company-brain-v1'
    and job_row.subject_type = 'company_brain'
    and job_row.subject_id = brain_record.id
  order by job_row.created_at desc, job_row.id desc
  limit 1;

  return query select 'loaded'::text, p_company_id, brain_record.id,
    brain_record.lock_version, current_version, latest_job;
end
$function$;

create function private.load_company_roles(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  role_id uuid,
  role_title text,
  role_status text,
  role_created_at timestamptz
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
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::text, null::text, null::timestamptz;
    return;
  end if;

  if not exists (
    select 1
    from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::text, null::text, null::timestamptz;
    return;
  end if;

  return query
  select 'loaded'::text, p_company_id, role_row.id, role_row.title,
    role_row.status::text, role_row.created_at
  from app.roles as role_row
  where role_row.company_id = p_company_id
  order by role_row.created_at, role_row.id;

  if not found then
    return query select 'loaded'::text, p_company_id, null::uuid,
      null::text, null::text, null::timestamptz;
  end if;
end
$function$;

revoke all privileges on function
  private.load_company_identity(uuid, uuid, text),
  private.load_company_brain_state(uuid, uuid, uuid),
  private.load_company_roles(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_company_identity(uuid, uuid, text),
  private.load_company_brain_state(uuid, uuid, uuid),
  private.load_company_roles(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260904000000',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
