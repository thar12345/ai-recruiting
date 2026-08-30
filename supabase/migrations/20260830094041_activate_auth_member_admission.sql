begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

create function private.normalize_member_email(p_email text)
returns text
language sql
immutable
returns null on null input
set search_path = ''
as $function$
  with trimmed as (
    select pg_catalog.btrim(p_email, E' \t\n\r\f\x0B') as email
  ),
  normalized as (
    select
      trimmed.email as original_email,
      pg_catalog.lower(trimmed.email) as email
    from trimmed
  )
  select case
    when pg_catalog.char_length(normalized.original_email) between 3 and 320
      and normalized.original_email ~ '^[!-~]+$'
      and normalized.email ~ '^[^@]+@[^@.]+([.][^@.]+)+$'
    then normalized.email
    else null
  end
  from normalized
$function$;

revoke all privileges on function private.normalize_member_email(text)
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

alter table app.members
  add constraint members_email_normalized_check check (
    pg_catalog.char_length(email::text) between 3 and 320
    and email::text ~ '^[!-~]+$'
    and email::text ~ '^[^@]+@[^@.]+([.][^@.]+)+$'
    and email::text = pg_catalog.lower(
      pg_catalog.btrim(email::text, E' \t\n\r\f\x0B')
    )
  );

create function private.before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  normalized_email text;
  metadata_email text;
  event_auth_user_id uuid;
begin
  if pg_catalog.jsonb_typeof(event) is distinct from 'object'
    or pg_catalog.jsonb_typeof(event -> 'user') is distinct from 'object'
    or event #>> '{user,app_metadata,provider}' is distinct from 'google'
    or pg_catalog.jsonb_typeof(
      event #> '{user,app_metadata,providers}'
    ) is distinct from 'array'
    or pg_catalog.jsonb_array_length(
      event #> '{user,app_metadata,providers}'
    ) <> 1
    or event #>> '{user,app_metadata,providers,0}' is distinct from 'google'
    or event #> '{user,user_metadata,email_verified}' is distinct from 'true'::jsonb
  then
    return pg_catalog.jsonb_build_object(
      'error',
      pg_catalog.jsonb_build_object(
        'http_code',
        403,
        'message',
        'Not authorized.'
      )
    );
  end if;

  normalized_email := private.normalize_member_email(
    event #>> '{user,email}'
  );
  metadata_email := private.normalize_member_email(
    event #>> '{user,user_metadata,email}'
  );
  event_auth_user_id := (event #>> '{user,id}')::uuid;

  if event_auth_user_id is null
    or normalized_email is null
    or metadata_email is distinct from normalized_email
    or not exists (
      select 1
      from app.members as member_row
      where member_row.email = normalized_email::extensions.citext
        and member_row.status = 'active'::app.member_status
        and (
          member_row.auth_user_id is null
          or member_row.auth_user_id = event_auth_user_id
        )
    )
  then
    return pg_catalog.jsonb_build_object(
      'error',
      pg_catalog.jsonb_build_object(
        'http_code',
        403,
        'message',
        'Not authorized.'
      )
    );
  end if;

  return '{}'::jsonb;
exception
  when others then
    return pg_catalog.jsonb_build_object(
      'error',
      pg_catalog.jsonb_build_object(
        'http_code',
        403,
        'message',
        'Not authorized.'
      )
    );
end
$function$;

create function private.find_active_member(
  p_auth_user_id uuid,
  p_email extensions.citext
)
returns table (
  member_id uuid,
  auth_user_id uuid,
  email text,
  display_name text,
  avatar_url text,
  lock_version bigint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    member_row.id as member_id,
    member_row.auth_user_id,
    member_row.email::text as email,
    member_row.display_name,
    member_row.avatar_url,
    member_row.lock_version
  from app.members as member_row
  where p_auth_user_id is not null
    and private.normalize_member_email(p_email::text) is not null
    and member_row.auth_user_id = p_auth_user_id
    and member_row.email = private.normalize_member_email(
      p_email::text
    )::extensions.citext
    and member_row.status = 'active'::app.member_status
$function$;

create function private.bind_authenticated_member(
  p_auth_user_id uuid,
  p_email extensions.citext,
  p_display_name text,
  p_avatar_url text
)
returns table (
  member_id uuid,
  auth_user_id uuid,
  email text,
  display_name text,
  avatar_url text,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  normalized_email text;
begin
  normalized_email := private.normalize_member_email(p_email::text);

  if p_auth_user_id is null
    or normalized_email is null
    or (
      p_display_name is not null
      and (
        pg_catalog.char_length(p_display_name) > 200
        or p_display_name ~ '[[:cntrl:]]'
      )
    )
    or (
      p_avatar_url is not null
      and (
        pg_catalog.char_length(p_avatar_url) > 2048
        or p_avatar_url ~ '[[:cntrl:]]'
      )
    )
  then
    return;
  end if;

  begin
    return query
    update app.members as member_row
    set
      auth_user_id = p_auth_user_id,
      display_name = coalesce(
        nullif(
          pg_catalog.btrim(p_display_name, E' \t\n\r\f\x0B'),
          ''
        ),
        member_row.display_name
      ),
      avatar_url = coalesce(
        nullif(
          pg_catalog.btrim(p_avatar_url, E' \t\n\r\f\x0B'),
          ''
        ),
        member_row.avatar_url
      ),
      last_authenticated_at = pg_catalog.transaction_timestamp(),
      lock_version = member_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where member_row.email = normalized_email::extensions.citext
      and member_row.status = 'active'::app.member_status
      and (
        member_row.auth_user_id is null
        or member_row.auth_user_id = p_auth_user_id
      )
      and not exists (
        select 1
        from app.members as other_member
        where other_member.auth_user_id = p_auth_user_id
          and other_member.id <> member_row.id
      )
    returning
      member_row.id,
      member_row.auth_user_id,
      member_row.email::text,
      member_row.display_name,
      member_row.avatar_url,
      member_row.lock_version;
  exception
    when unique_violation then
      return;
  end;
end
$function$;

create function private.bootstrap_member(p_email extensions.citext)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  normalized_email text;
  member_id uuid;
  previous_status app.member_status;
  active_member_count bigint;
  audit_action text;
  audit_before jsonb;
begin
  normalized_email := private.normalize_member_email(p_email::text);

  if normalized_email is null then
    raise exception using
      errcode = '22023',
      message = 'member email is invalid';
  end if;

  lock table app.members in share row exclusive mode;

  select member_row.id, member_row.status
  into member_id, previous_status
  from app.members as member_row
  where member_row.email = normalized_email::extensions.citext
  for update;

  select pg_catalog.count(*)
  into active_member_count
  from app.members as member_row
  where member_row.status = 'active'::app.member_status;

  if active_member_count = 1
    and previous_status = 'active'::app.member_status
  then
    audit_action := 'member.bootstrap_confirmed';
    audit_before := pg_catalog.jsonb_build_object('status', 'active');
  elsif active_member_count = 0 and member_id is null then
    insert into app.members (email)
    values (normalized_email::extensions.citext)
    returning id into member_id;

    audit_action := 'member.bootstrap_created';
    audit_before := null;
  elsif active_member_count = 0
    and previous_status = 'revoked'::app.member_status
  then
    update app.members as member_row
    set
      auth_user_id = null,
      display_name = null,
      avatar_url = null,
      status = 'active'::app.member_status,
      added_by_member_id = null,
      revoked_by_member_id = null,
      added_at = pg_catalog.transaction_timestamp(),
      revoked_at = null,
      last_authenticated_at = null,
      lock_version = member_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where member_row.id = member_id;

    audit_action := 'member.bootstrap_reactivated';
    audit_before := pg_catalog.jsonb_build_object('status', 'revoked');
  else
    raise exception using
      errcode = '55000',
      message = 'member bootstrap is not permitted';
  end if;

  insert into app.audit_events (
    action,
    resource_type,
    resource_id,
    actor_kind,
    before_json,
    after_json,
    occurred_at
  )
  values (
    audit_action,
    'member',
    member_id,
    'system'::app.actor_kind,
    audit_before,
    pg_catalog.jsonb_build_object('status', 'active'),
    pg_catalog.transaction_timestamp()
  );

  return member_id;
end
$function$;

revoke all privileges on function
  private.before_user_created(jsonb),
  private.find_active_member(uuid, extensions.citext),
  private.bind_authenticated_member(uuid, extensions.citext, text, text),
  private.bootstrap_member(extensions.citext)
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

revoke all privileges on schema app, private from supabase_auth_admin;
revoke all privileges on table app.members from supabase_auth_admin;

grant usage on schema private to supabase_auth_admin;
grant execute on function private.before_user_created(jsonb)
to supabase_auth_admin;

grant execute on function
  private.find_active_member(uuid, extensions.citext),
  private.bind_authenticated_member(uuid, extensions.citext, text, text)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260830094041',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
