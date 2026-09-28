begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- Additive command; the prior web and worker runtime contracts remain valid.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260928020000', '20260928010000', null);

create function private.update_role_scheduling_url(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_scheduling_url text,
  p_scheduling_url text,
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

  if p_role_id is null or p_correlation_id is null
    or p_scheduling_url is null
    or pg_catalog.char_length(p_scheduling_url) > 2048
    or p_scheduling_url !~* '^https://([a-z0-9-]+[.])*(cal[.]com|calendly[.]com)/[^/?#]+'
    or p_scheduling_url ~ '[[:space:][:cntrl:]]'
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
  for update;
  if role_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if role_record.scheduling_url is distinct from p_expected_scheduling_url then
    return query select 'conflict'::text;
    return;
  end if;

  if role_record.scheduling_url is distinct from p_scheduling_url then
    update app.roles as role_row
    set scheduling_url = p_scheduling_url,
        lock_version = role_row.lock_version + 1,
        updated_at = pg_catalog.transaction_timestamp()
    where role_row.id = p_role_id;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id,
      correlation_id, before_json, after_json, occurred_at
    ) values (
      'role.scheduling_url_updated', 'role', p_role_id,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
      null, pg_catalog.jsonb_build_object('changedFields', pg_catalog.jsonb_build_array('schedulingUrl')),
      pg_catalog.transaction_timestamp()
    );
  end if;

  return query select 'updated'::text;
end
$function$;

revoke all on function private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)
  to provena_web;

reset search_path;
reset role;
commit;
