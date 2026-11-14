begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- Reliance check: everything below points at objects that must already exist.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.chat_pilot_members') is null
    or pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regprocedure('private.load_chat_pilot_enrollment(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.set_chat_pilot_enrollment(extensions.citext,boolean)') is null then
    raise exception 'Chat rollout prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- The switch to everyone: one row, off until an operator turns it on
-- ---------------------------------------------------------------------------

create table app.chat_rollout_policy (
  singleton boolean not null default true,
  everyone_since timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint chat_rollout_policy_pkey primary key (singleton),
  constraint chat_rollout_policy_singleton_check check (singleton)
);

comment on table app.chat_rollout_policy is
  'PRO-591. The single row that says whether every active Member gets the chat, not only the Members in app.chat_pilot_members. everyone_since is null while the chat is pilot only, and the time an operator turned it on otherwise. Written only by private.set_chat_rollout, which an operator runs as the table owner; the web runtime reads it only inside private.load_chat_pilot_enrollment. Holds a switch and two timestamps, no personal data.';
comment on column app.chat_rollout_policy.singleton is
  'Always true. It keeps the table to one row.';
comment on column app.chat_rollout_policy.everyone_since is
  'When the chat went to every active Member. Null means pilot only, which is also what a missing row means.';
comment on column app.chat_rollout_policy.updated_at is
  'When an operator last changed the switch.';

insert into app.chat_rollout_policy (singleton, everyone_since)
values (true, null);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['chat_rollout_policy'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- Web read of the actor's own enrollment: a pilot row or the switch to everyone
-- ---------------------------------------------------------------------------

create or replace function private.load_chat_pilot_enrollment(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, enrolled boolean)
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
    return query select 'actor_forbidden'::text, null::boolean;
    return;
  end if;

  return query select 'loaded'::text, (
    exists (
      select 1
      from app.chat_pilot_members as pilot_row
      where pilot_row.member_id = p_actor_member_id
    )
    or exists (
      select 1
      from app.chat_rollout_policy as policy_row
      where policy_row.everyone_since is not null
    )
  );
end
$function$;

-- ---------------------------------------------------------------------------
-- Operator switch: everyone or pilot only
-- ---------------------------------------------------------------------------

create function private.set_chat_rollout(p_everyone boolean)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  policy_record app.chat_rollout_policy%rowtype;
begin
  if p_everyone is null then
    return query select 'invalid_request'::text;
    return;
  end if;

  select policy_row.* into policy_record
  from app.chat_rollout_policy as policy_row
  where policy_row.singleton
  for update;
  if not found then
    raise exception using errcode = '55000',
      message = 'The chat rollout policy row is missing.';
  end if;

  if p_everyone and policy_record.everyone_since is not null then
    return query select 'already_everyone'::text;
    return;
  end if;
  if not p_everyone and policy_record.everyone_since is null then
    return query select 'already_pilot_only'::text;
    return;
  end if;

  update app.chat_rollout_policy as policy_row
  set everyone_since = case when p_everyone then now_ts else null end,
      updated_at = now_ts
  where policy_row.singleton;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, after_json, occurred_at
  ) values (
    case when p_everyone then 'chat.rollout_everyone_enabled'
      else 'chat.rollout_everyone_disabled' end,
    'chat_rollout', null, 'system'::app.actor_kind,
    pg_catalog.jsonb_build_object('everyone', p_everyone), now_ts
  );

  return query select
    case when p_everyone then 'everyone_enabled' else 'pilot_only' end::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- The owner's newest chat about a Role
-- ---------------------------------------------------------------------------

create function private.find_agent_conversation_for_role(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, conversation_id uuid)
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
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;

  if p_role_id is null then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;

  return query select 'loaded'::text, (
    select conversation_row.id
    from app.agent_conversations as conversation_row
    where conversation_row.owner_member_id = p_actor_member_id
      and conversation_row.role_id = p_role_id
      and conversation_row.archived_at is null
    order by conversation_row.last_activity_at desc, conversation_row.id desc
    limit 1
  );
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.load_chat_pilot_enrollment(uuid, uuid) is
  'PRO-575, PRO-591. Active-Member read of whether the actor gets the chat: a row in app.chat_pilot_members, or the switch to everyone in app.chat_rollout_policy. The active-Member check comes first, so a revoked Member is forbidden whatever the switch says. A missing policy row means pilot only. Writes nothing. Outcomes: loaded, actor_forbidden. Web only.';
comment on function private.set_chat_rollout(boolean) is
  'PRO-591. Operator switch that turns the chat on for every active Member (p_everyone true) or back to pilot only (false) and audits a real change as a system action. Outcomes: everyone_enabled, already_everyone, pilot_only, already_pilot_only, invalid_request. Granted to no runtime role: it runs only as the table owner over the direct connection, like private.set_chat_pilot_enrollment.';
comment on function private.find_agent_conversation_for_role(uuid, uuid, uuid) is
  'PRO-591. The id of the actor''s own newest chat about a Role: not archived, newest by last_activity_at, null when there is none. Another Member''s chat is never returned, whatever its visibility. The Role must belong to an active, unarchived Company, as for private.load_agent_sourcing_packs. Writes nothing. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request. Web only.';

revoke all privileges on function
  private.load_chat_pilot_enrollment(uuid, uuid),
  private.set_chat_rollout(boolean),
  private.find_agent_conversation_for_role(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_chat_pilot_enrollment(uuid, uuid),
  private.find_agent_conversation_for_role(uuid, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.chat_rollout_policy') is null
    or pg_catalog.to_regprocedure('private.load_chat_pilot_enrollment(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.set_chat_rollout(boolean)') is null
    or pg_catalog.to_regprocedure('private.find_agent_conversation_for_role(uuid,uuid,uuid)') is null
    or (select pg_catalog.count(*) from app.chat_rollout_policy) <> 1 then
    raise exception 'Chat rollout objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: one table, one replaced door with the same signature and
-- columns, and two new doors that no older build calls. The web build calls the
-- find door, so the web minimum moves to this revision; the worker minimum and
-- the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261114101100', '20261101021046', null);

reset search_path;
reset role;

commit;
