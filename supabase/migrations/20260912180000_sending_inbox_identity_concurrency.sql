-- Refuse a mailbox identity edit made from a stale projection. Provider health
-- reconciliation also updates sending_inboxes, so the concurrency operand is
-- deliberately the three operator-owned identity fields rather than updated_at.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260912180000', '20260908022000', null);

drop function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, uuid
);

create function private.update_sending_inbox_identity(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid,
  p_expected_first_name text,
  p_expected_last_name text,
  p_expected_title text,
  p_first_name text,
  p_last_name text,
  p_title text,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  next_first_name text;
  next_last_name text;
  next_title text;
  changed_fields text[] := array[]::text[];
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  next_first_name := pg_catalog.btrim(coalesce(p_first_name, ''));
  next_last_name := pg_catalog.btrim(coalesce(p_last_name, ''));
  next_title := pg_catalog.btrim(coalesce(p_title, ''));

  if p_sending_inbox_id is null
    or p_correlation_id is null
    or p_expected_first_name is null
    or pg_catalog.btrim(p_expected_first_name) = ''
    or pg_catalog.char_length(p_expected_first_name) > 60
    or p_expected_last_name is null
    or pg_catalog.btrim(p_expected_last_name) = ''
    or pg_catalog.char_length(p_expected_last_name) > 60
    or p_expected_title is null
    or pg_catalog.btrim(p_expected_title) = ''
    or pg_catalog.char_length(p_expected_title) > 60
    or next_first_name = ''
    or pg_catalog.char_length(next_first_name) > 60
    or next_last_name = ''
    or pg_catalog.char_length(next_last_name) > 60
    or next_title = ''
    or pg_catalog.char_length(next_title) > 60
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  join app.roles as role_row
    on role_row.id = domain_row.role_id
  where inbox_row.id = p_sending_inbox_id
    and inbox_row.retired_at is null
    and role_row.status <> 'archived'::app.role_status
  for update of inbox_row;

  if inbox_record.id is null then
    return query select 'inbox_not_found'::text;
    return;
  end if;

  if exists (
    select 1
    from app.messages as message_row
    where message_row.sender_sending_inbox_id = inbox_record.id
  ) then
    return query select 'already_sent'::text;
    return;
  end if;

  if inbox_record.first_name is distinct from p_expected_first_name
    or inbox_record.last_name is distinct from p_expected_last_name
    or inbox_record.title is distinct from p_expected_title
  then
    return query select 'identity_conflict'::text;
    return;
  end if;

  if next_first_name <> inbox_record.first_name then
    changed_fields := pg_catalog.array_append(changed_fields, 'firstName');
  end if;
  if next_last_name <> inbox_record.last_name then
    changed_fields := pg_catalog.array_append(changed_fields, 'lastName');
  end if;
  if next_title <> inbox_record.title then
    changed_fields := pg_catalog.array_append(changed_fields, 'title');
  end if;

  if pg_catalog.array_length(changed_fields, 1) is null then
    return query select 'updated'::text;
    return;
  end if;

  update app.sending_inboxes as inbox_row
  set first_name = next_first_name,
      last_name = next_last_name,
      title = next_title,
      updated_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = inbox_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'role_sending.identity_updated',
    'sending_inbox',
    inbox_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'sendingDomainId', inbox_record.sending_domain_id,
      'changedFields', pg_catalog.to_jsonb(changed_fields)
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'updated'::text;
end
$function$;

comment on function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, text, text, text, uuid
) is
  'Corrects an unsent mailbox identity only when its three expected identity fields still match, preventing concurrent CPL edits from silently overwriting one another.';

revoke all on function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, text, text, text, uuid
) from public, anon, authenticated, service_role;
grant execute on function private.update_sending_inbox_identity(
  uuid, uuid, uuid, text, text, text, text, text, text, uuid
) to provena_web;

reset search_path;
reset role;
commit;
