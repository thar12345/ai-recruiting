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
    or pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.normalize_member_email(text)') is null then
    raise exception 'Chat pilot enrollment prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Pilot enrollment: one row per Member who sees the chat shell
-- ---------------------------------------------------------------------------

create table app.chat_pilot_members (
  member_id uuid not null,
  enrolled_at timestamptz not null default pg_catalog.transaction_timestamp(),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint chat_pilot_members_pkey primary key (member_id),
  constraint chat_pilot_members_member_fkey
    foreign key (member_id) references app.members (id) on delete restrict
);

comment on table app.chat_pilot_members is
  'PRO-575. The Members enrolled in the chat pilot. An enrolled Member lands on /chat after sign-in and may use the chat routes; everyone else keeps today''s pages. Written only by private.set_chat_pilot_enrollment, which an operator runs as the table owner; the web runtime reads it only through private.load_chat_pilot_enrollment. Holds a Member id and two timestamps, no personal data.';
comment on column app.chat_pilot_members.member_id is
  'The enrolled Member. Withdrawing deletes the row.';
comment on column app.chat_pilot_members.enrolled_at is
  'When the operator enrolled the Member.';
comment on column app.chat_pilot_members.created_at is
  'Row creation time; equal to enrolled_at, kept for the table convention.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['chat_pilot_members'] loop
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
-- Web read of the actor's own enrollment
-- ---------------------------------------------------------------------------

create function private.load_chat_pilot_enrollment(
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

  return query select 'loaded'::text, exists (
    select 1
    from app.chat_pilot_members as pilot_row
    where pilot_row.member_id = p_actor_member_id
  );
end
$function$;

-- ---------------------------------------------------------------------------
-- Operator switch: enroll or withdraw one Member by email
-- ---------------------------------------------------------------------------

create function private.set_chat_pilot_enrollment(
  p_email extensions.citext,
  p_enrolled boolean
)
returns table (outcome text, member_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  normalized_email text;
  target_member app.members%rowtype;
  inserted_count integer;
  deleted_count integer;
begin
  normalized_email := private.normalize_member_email(p_email::text);
  if p_enrolled is null or normalized_email is null then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select member_row.* into target_member
  from app.members as member_row
  where member_row.email = normalized_email::extensions.citext
  for key share;
  if target_member.id is null then
    return query select 'member_not_found'::text, null::uuid;
    return;
  end if;

  if p_enrolled then
    if target_member.status <> 'active'::app.member_status then
      return query select 'member_inactive'::text, target_member.id;
      return;
    end if;
    insert into app.chat_pilot_members (member_id, enrolled_at, created_at)
    values (target_member.id, now_ts, now_ts)
    on conflict on constraint chat_pilot_members_pkey do nothing;
    get diagnostics inserted_count = row_count;
    if inserted_count = 0 then
      return query select 'already_enrolled'::text, target_member.id;
      return;
    end if;
  else
    delete from app.chat_pilot_members as pilot_row
    where pilot_row.member_id = target_member.id;
    get diagnostics deleted_count = row_count;
    if deleted_count = 0 then
      return query select 'not_enrolled'::text, target_member.id;
      return;
    end if;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, after_json, occurred_at
  ) values (
    case when p_enrolled then 'member.chat_pilot_enrolled'
      else 'member.chat_pilot_withdrawn' end,
    'member', target_member.id, 'system'::app.actor_kind,
    pg_catalog.jsonb_build_object('chatPilot', p_enrolled), now_ts
  );

  return query select
    case when p_enrolled then 'enrolled' else 'withdrawn' end::text,
    target_member.id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Side-effect-free conversation head for the agent tools
-- ---------------------------------------------------------------------------

create function private.load_agent_conversation_head(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid
)
returns table (outcome text, conversation_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'id', conversation_record.id,
    'lockVersion', conversation_record.lock_version::text,
    'companyId', conversation_record.company_id,
    'roleId', conversation_record.role_id,
    'focusSource', conversation_record.focus_source,
    'title', conversation_record.title,
    'titleSource', conversation_record.title_source,
    'archivedAt', conversation_record.archived_at,
    'visibility', conversation_record.visibility);
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.load_chat_pilot_enrollment(uuid, uuid) is
  'PRO-575. Active-Member read of whether the actor is enrolled in the chat pilot. Writes nothing. Outcomes: loaded, actor_forbidden. Web only.';
comment on function private.set_chat_pilot_enrollment(extensions.citext, boolean) is
  'PRO-575. Operator switch that enrolls (p_enrolled true) or withdraws one Member by email and audits the change as a system action without the email. Enrolling a revoked Member is refused. Outcomes: enrolled, already_enrolled, withdrawn, not_enrolled, member_not_found, member_inactive, invalid_request. Granted to no runtime role: it runs only as the table owner over the direct connection, like private.bootstrap_member.';
comment on function private.load_agent_conversation_head(uuid, uuid, uuid) is
  'PRO-575. The owner''s own conversation id, lock_version, focus, title, archive state and visibility, with no write and no turn or message data, for the agent tools that need the lock_version for a compare-and-set. Unlike private.load_agent_conversation it does not advance last_viewed_at. A non-owner gets not_found even when the conversation is shared by link. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';

revoke all privileges on function
  private.load_chat_pilot_enrollment(uuid, uuid),
  private.set_chat_pilot_enrollment(extensions.citext, boolean),
  private.load_agent_conversation_head(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_chat_pilot_enrollment(uuid, uuid),
  private.load_agent_conversation_head(uuid, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.chat_pilot_members') is null
    or pg_catalog.to_regprocedure('private.load_chat_pilot_enrollment(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.set_chat_pilot_enrollment(extensions.citext,boolean)') is null
    or pg_catalog.to_regprocedure('private.load_agent_conversation_head(uuid,uuid,uuid)') is null then
    raise exception 'Chat pilot enrollment objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: one table and three doors, none of them reached by an older
-- build. The web build calls the two read doors, so only the head and the web
-- minimum move; the worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113140000', '20261101021046', null);

reset search_path;
reset role;

commit;
