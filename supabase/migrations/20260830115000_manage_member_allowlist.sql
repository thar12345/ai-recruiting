begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

create function private.list_active_members(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (
  member_id uuid,
  email text,
  display_name text,
  avatar_url text,
  status app.member_status,
  lock_version bigint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    member_row.id as member_id,
    member_row.email::text as email,
    member_row.display_name,
    member_row.avatar_url,
    member_row.status,
    member_row.lock_version
  from app.members as member_row
  where member_row.status = 'active'::app.member_status
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by member_row.email::text collate pg_catalog."C", member_row.id
$function$;

create function private.manage_member_add(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_email extensions.citext
)
returns table (
  outcome text,
  member_id uuid,
  email text,
  display_name text,
  avatar_url text,
  status app.member_status,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  normalized_email text;
  target_member app.members%rowtype;
begin
  lock table app.members in share row exclusive mode;

  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select
      'actor_forbidden'::text,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::app.member_status,
      null::bigint;
    return;
  end if;

  normalized_email := private.normalize_member_email(p_email::text);

  if normalized_email is null then
    return query
    select
      'invalid_email'::text,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::app.member_status,
      null::bigint;
    return;
  end if;

  select member_row.*
  into target_member
  from app.members as member_row
  where member_row.email = normalized_email::extensions.citext
  for update;

  if target_member.id is null then
    insert into app.members as member_row (
      email,
      added_by_member_id
    )
    values (
      normalized_email::extensions.citext,
      p_actor_member_id
    )
    returning member_row.* into target_member;

    insert into app.audit_events (
      action,
      resource_type,
      resource_id,
      actor_kind,
      member_id,
      before_json,
      after_json,
      occurred_at
    )
    values (
      'member.allowlist_created',
      'member',
      target_member.id,
      'member'::app.actor_kind,
      p_actor_member_id,
      null,
      pg_catalog.jsonb_build_object('status', 'active'),
      pg_catalog.transaction_timestamp()
    );

    return query
    select
      'created'::text,
      target_member.id,
      target_member.email::text,
      target_member.display_name,
      target_member.avatar_url,
      target_member.status,
      target_member.lock_version;
    return;
  end if;

  if target_member.status = 'active'::app.member_status then
    return query
    select
      'already_active'::text,
      target_member.id,
      target_member.email::text,
      target_member.display_name,
      target_member.avatar_url,
      target_member.status,
      target_member.lock_version;
    return;
  end if;

  update app.members as member_row
  set
    auth_user_id = null,
    display_name = null,
    avatar_url = null,
    status = 'active'::app.member_status,
    added_by_member_id = p_actor_member_id,
    revoked_by_member_id = null,
    added_at = pg_catalog.transaction_timestamp(),
    revoked_at = null,
    last_authenticated_at = null,
    lock_version = member_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where member_row.id = target_member.id
  returning member_row.* into target_member;

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'member.allowlist_reactivated',
    'member',
    target_member.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    pg_catalog.jsonb_build_object('status', 'revoked'),
    pg_catalog.jsonb_build_object('status', 'active'),
    pg_catalog.transaction_timestamp()
  );

  return query
  select
    'reactivated'::text,
    target_member.id,
    target_member.email::text,
    target_member.display_name,
    target_member.avatar_url,
    target_member.status,
    target_member.lock_version;
end
$function$;

create function private.manage_member_revoke(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_target_member_id uuid,
  p_expected_lock_version bigint
)
returns table (
  outcome text,
  member_id uuid,
  email text,
  display_name text,
  avatar_url text,
  status app.member_status,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  active_member_count bigint;
  target_member app.members%rowtype;
begin
  lock table app.members in share row exclusive mode;

  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select
      'actor_forbidden'::text,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::app.member_status,
      null::bigint;
    return;
  end if;

  select member_row.*
  into target_member
  from app.members as member_row
  where member_row.id = p_target_member_id
  for update;

  if target_member.id is null
    or target_member.status <> 'active'::app.member_status
    or p_expected_lock_version is null
    or target_member.lock_version <> p_expected_lock_version
  then
    return query
    select
      'conflict'::text,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::app.member_status,
      null::bigint;
    return;
  end if;

  select pg_catalog.count(*)
  into active_member_count
  from app.members as member_row
  where member_row.status = 'active'::app.member_status;

  if active_member_count <= 1 then
    return query
    select
      'last_active'::text,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::app.member_status,
      null::bigint;
    return;
  end if;

  update app.members as member_row
  set
    status = 'revoked'::app.member_status,
    revoked_by_member_id = p_actor_member_id,
    revoked_at = pg_catalog.transaction_timestamp(),
    lock_version = member_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where member_row.id = target_member.id
  returning member_row.* into target_member;

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    member_id,
    before_json,
    after_json,
    occurred_at
  )
  values (
    'member.allowlist_revoked',
    'member',
    target_member.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    pg_catalog.jsonb_build_object('status', 'active'),
    pg_catalog.jsonb_build_object('status', 'revoked'),
    pg_catalog.transaction_timestamp()
  );

  return query
  select
    'revoked'::text,
    target_member.id,
    target_member.email::text,
    target_member.display_name,
    target_member.avatar_url,
    target_member.status,
    target_member.lock_version;
end
$function$;

revoke all privileges on function
  private.list_active_members(uuid, uuid),
  private.manage_member_add(uuid, uuid, extensions.citext),
  private.manage_member_revoke(uuid, uuid, uuid, bigint)
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

grant execute on function
  private.list_active_members(uuid, uuid),
  private.manage_member_add(uuid, uuid, extensions.citext),
  private.manage_member_revoke(uuid, uuid, uuid, bigint)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260830115000',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
