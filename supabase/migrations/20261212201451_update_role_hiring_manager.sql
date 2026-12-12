begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regprocedure('private.normalize_member_email(text)') is null then
    raise exception 'update_role_hiring_manager: private.normalize_member_email(text) is missing';
  end if;
  if pg_catalog.to_regclass('app.booking_connect_invitations') is null then
    raise exception 'update_role_hiring_manager: app.booking_connect_invitations is missing';
  end if;
end
$check$;

-- Additive web-only door; no deployed build calls anything it changes.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212201451', '20261130133859', null);

create function private.update_role_hiring_manager(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_hiring_manager_name text,
  p_expected_hiring_manager_email text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_correlation_id uuid
)
returns table(outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_id_value uuid;
  name_value text;
  email_value text;
  changed_fields jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  -- The same rules as Role intake (private.normalize_inline_company_role_intent):
  -- both fields are optional, a blank value clears the field.
  name_value := nullif(
    pg_catalog.btrim(p_hiring_manager_name, E' \t\n\r\f\x0B'),
    ''
  );
  if p_hiring_manager_email is null
    or pg_catalog.btrim(p_hiring_manager_email, E' \t\n\r\f\x0B') = ''
  then
    email_value := null;
  else
    email_value := private.normalize_member_email(p_hiring_manager_email);
  end if;

  if p_role_id is null or p_correlation_id is null
    or (
      name_value is not null
      and (
        pg_catalog.char_length(name_value) > 200
        or name_value ~ '[[:cntrl:]]'
      )
    )
    or (
      p_hiring_manager_email is not null
      and pg_catalog.btrim(p_hiring_manager_email, E' \t\n\r\f\x0B') <> ''
      and email_value is null
    )
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  -- Company, then Role, as Member commands and the sourcing workers lock. No
  -- key update still waits for private.create_booking_connect_invitation's
  -- Company lock, under which it looks for a live Role naming the address, and
  -- for a second edit, so neither can race the revocation below; it leaves the
  -- key-share lock a foreign-key check takes free.
  select role_row.company_id into company_id_value
  from app.roles as role_row
  where role_row.id = p_role_id;
  if company_id_value is null then
    return query select 'not_found'::text;
    return;
  end if;
  perform 1 from app.companies as company_row
  where company_row.id = company_id_value
  for no key update;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
    and role_row.company_id = company_id_value
    and role_row.status <> 'archived'::app.role_status
  for no key update;
  if role_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  -- A repeated save of the value already stored is a replay, not a conflict.
  if role_record.hiring_manager_name is not distinct from name_value
    and role_record.hiring_manager_email::text is not distinct from email_value
  then
    return query select 'updated'::text;
    return;
  end if;

  if role_record.hiring_manager_name is distinct from p_expected_hiring_manager_name
    or role_record.hiring_manager_email::text
      is distinct from p_expected_hiring_manager_email
  then
    return query select 'conflict'::text;
    return;
  end if;

  if role_record.hiring_manager_name is distinct from name_value then
    changed_fields := changed_fields || '["hiringManagerName"]'::jsonb;
  end if;
  if role_record.hiring_manager_email::text is distinct from email_value then
    changed_fields := changed_fields || '["hiringManagerEmail"]'::jsonb;
  end if;

  -- A booking connect link may be created only for a live Role's hiring
  -- manager, so a replaced address loses every link that could still start a
  -- connection unless another live Role at the Company still names it. A link
  -- names no provider until it is used (the hiring manager picks one on its
  -- page), so this covers every provider. A `connecting` link's setup still
  -- settles its connection, but the link can no longer be reused if it fails.
  if role_record.hiring_manager_email is not null
    and pg_catalog.lower(role_record.hiring_manager_email::text)
      is distinct from email_value
    and not exists (
      select 1 from app.roles as other_role
      where other_role.company_id = role_record.company_id
        and other_role.id <> role_record.id
        and other_role.status <> 'archived'::app.role_status
        and pg_catalog.lower(other_role.hiring_manager_email::text)
          = pg_catalog.lower(role_record.hiring_manager_email::text)
    )
  then
    update app.booking_connect_invitations as invitation
    set status = 'revoked',
        revoked_at = pg_catalog.transaction_timestamp()
    where invitation.company_id = role_record.company_id
      and invitation.email = pg_catalog.lower(role_record.hiring_manager_email::text)
      and invitation.status in ('pending', 'failed', 'connecting');
  end if;

  update app.roles as role_row
  set hiring_manager_name = name_value,
      hiring_manager_email = email_value::extensions.citext,
      lock_version = role_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
  where role_row.id = p_role_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role.hiring_manager_updated', 'role', p_role_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    null, pg_catalog.jsonb_build_object('changedFields', changed_fields),
    pg_catalog.transaction_timestamp()
  );

  return query select 'updated'::text;
end
$function$;

comment on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid) is
  'Active-Member edit of a live Role''s optional hiring manager name and email, compare-and-set on the stored pair. A replaced email loses the booking connect links that could still start a connection at the Company unless another live Role there names it; the Company is locked before the Role so link creation cannot race it. The audit row names the changed fields, never the values. Web only.';

revoke all on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
    provena_web, provena_worker, provena_backup;
grant execute on function private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid)
  to provena_web;

reset search_path;
reset role;
commit;
