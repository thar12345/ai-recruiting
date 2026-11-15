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
  if pg_catalog.to_regclass('app.strategies') is null
    or pg_catalog.to_regclass('app.strategy_versions') is null
    or pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regclass('app.agent_sourcing_briefs') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.company_brains') is null
    or pg_catalog.to_regprocedure('private.interrupt_expired_agent_turns(uuid)') is null
    or pg_catalog.to_regprocedure('private.agent_conversation_grounded_companies(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_query_plan_is_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)') is null
  then
    raise exception 'Agent sourcing search prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Which thread belongs to which chat, and which brief a version was built from.
-- ---------------------------------------------------------------------------

alter table app.strategies
  add column agent_conversation_id uuid,
  add constraint strategies_agent_conversation_fkey
    foreign key (agent_conversation_id)
    references app.agent_conversations (id) on delete restrict;

-- One open thread per chat and Role. An archived thread leaves the index, so a
-- chat whose thread was archived on the Sourcing tab starts a new one.
create unique index strategies_agent_conversation_role_open_key
  on app.strategies (agent_conversation_id, role_id)
  where agent_conversation_id is not null and archived_at is null;

alter table app.strategy_versions
  add column agent_sourcing_brief_id uuid,
  add constraint strategy_versions_agent_sourcing_brief_fkey
    foreign key (agent_sourcing_brief_id)
    references app.agent_sourcing_briefs (id) on delete restrict;

comment on column app.strategies.agent_conversation_id is
  'PRO-586. The agent chat that opened the thread through private.save_agent_sourcing_search; null for a thread opened on the Sourcing tab. At most one open thread per chat and Role. Only open threads of chats that are not archived count toward the chat search''s ten-thread limit.';
comment on column app.strategy_versions.agent_sourcing_brief_id is
  'PRO-586. The version of the Role''s search brief in an agent chat that this version was compiled from; null for a version written any other way. The brief row is append-only, so the link always names the answers the search was built on.';

-- ---------------------------------------------------------------------------
-- Save a version from a ready brief: the one door of the web that writes a
-- search version for the chat. The version is never approved here.
-- ---------------------------------------------------------------------------

create function private.save_agent_sourcing_search(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_tool_call_id uuid,
  p_role_id uuid,
  p_brief_id uuid,
  p_brief_version_number integer,
  p_spec jsonb,
  p_prompt_text text,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brief_record app.agent_sourcing_briefs%rowtype;
  latest_brief_id uuid;
  replay_record app.strategy_versions%rowtype;
  role_brain_version uuid;
  company_brain_version uuid;
  open_chat_thread_count integer;
  new_thread_number integer;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  new_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if p_conversation_id is null or p_tool_call_id is null or p_role_id is null
    or p_brief_id is null or p_brief_version_number is null
    or p_brief_version_number < 1 or p_correlation_id is null
    or p_spec is null or pg_catalog.jsonb_typeof(p_spec) <> 'object'
    or pg_catalog.octet_length(p_spec::text) > 200000
    or p_spec ->> 'kind' is distinct from 'checklist'
    or p_spec -> 'schemaVersion' is distinct from '2'::pg_catalog.jsonb
    or not private.sourcing_query_plan_is_valid(p_spec -> 'queryPlan')
    or p_prompt_text is null or pg_catalog.btrim(p_prompt_text) = ''
    or pg_catalog.char_length(p_prompt_text) > 1500
    or p_filters_display_text is null or pg_catalog.btrim(p_filters_display_text) = ''
    or pg_catalog.char_length(p_filters_display_text) > 20000
    or p_criteria_display_text is null or pg_catalog.btrim(p_criteria_display_text) = ''
    or pg_catalog.char_length(p_criteria_display_text) > 20000
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- Lock order: the conversation, then the Role, then the thread.
  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if conversation_record.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if conversation_record.role_id is distinct from p_role_id then
    return query select 'role_not_in_focus'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- The Role row lock is the one every search run request takes, so a run
  -- cannot start between the active-run check below and the write.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.company_id = conversation_record.company_id
    and company_row.status = 'active'::app.company_status
  for no key update of role_row;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  perform private.interrupt_expired_agent_turns(p_conversation_id);

  if not exists (
    select 1
    from app.agent_tool_calls as call_row
    join app.agent_turns as turn_row
      on turn_row.id = call_row.turn_id
      and turn_row.conversation_id = call_row.conversation_id
    where call_row.id = p_tool_call_id
      and call_row.conversation_id = p_conversation_id
      and call_row.status = 'running'
      and call_row.tool_name = 'sourcing_propose_search'
      and turn_row.status = 'running'
      and turn_row.requested_by_member_id = p_actor_member_id
  ) then
    return query select 'stale'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.agent_conversation_id = p_conversation_id
    and strategy_row.role_id = p_role_id
    and strategy_row.archived_at is null
  for update;

  -- The same call again, after a crash, answers with the version it wrote.
  if strategy_record.id is not null then
    select version_row.* into replay_record
    from app.strategy_versions as version_row
    join app.audit_events as audit_row
      on audit_row.resource_type = 'strategy_version'
      and audit_row.resource_id = version_row.id
    where version_row.strategy_id = strategy_record.id
      and audit_row.action = 'agent.sourcing_search_saved'
      and audit_row.after_json ->> 'toolCallId' = p_tool_call_id::text
    order by version_row.version_number desc
    limit 1;
    if replay_record.id is not null then
      return query select 'replayed'::text, strategy_record.id,
        replay_record.id, replay_record.version_number,
        strategy_record.lock_version;
      return;
    end if;
  end if;

  if role_record.status <> 'active'::app.role_status then
    return query select 'role_not_active'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select brief_row.* into brief_record
  from app.agent_sourcing_briefs as brief_row
  where brief_row.id = p_brief_id
    and brief_row.conversation_id = p_conversation_id
    and brief_row.role_id = p_role_id;
  if brief_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select brief_row.id into latest_brief_id
  from app.agent_sourcing_briefs as brief_row
  where brief_row.conversation_id = p_conversation_id
    and brief_row.role_id = p_role_id
  order by brief_row.version_number desc
  limit 1;
  if latest_brief_id is distinct from brief_record.id
    or brief_record.version_number <> p_brief_version_number
  then
    return query select 'brief_changed'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- Every company the spec names must come from a lookup of this conversation.
  -- A criterion that names none holds a JSON null, which is not an id (a lax
  -- `[*]` would wrap it as one); a value that is neither null nor an array, and
  -- an element that is not a grounded string, are refused.
  if exists (
    select 1
    from pg_catalog.jsonb_path_query(p_spec, 'lax $.**.companyIds') as ids(value)
    left join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(ids.value) = 'array'
        then ids.value else '[]'::pg_catalog.jsonb end
    ) as company(value) on true
    where pg_catalog.jsonb_typeof(ids.value) not in ('null', 'array')
      or (
        company.value is not null
        and (
          pg_catalog.jsonb_typeof(company.value) is distinct from 'string'
          or not exists (
            select 1
            from private.agent_conversation_grounded_companies(p_conversation_id) as grounded
            where grounded.provider_company_id = company.value #>> '{}'
          )
        )
      )
  ) then
    return query select 'company_ungrounded'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select role_brain_row.current_version_id into role_brain_version
  from app.role_brains as role_brain_row
  where role_brain_row.role_id = p_role_id
    and role_brain_row.current_version_id is not null
    and role_brain_row.latest_approved_version_id = role_brain_row.current_version_id
  for share;
  if role_brain_version is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select company_brain_row.current_version_id into company_brain_version
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;

  if exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status)
  ) then
    return query select 'run_active'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if strategy_record.id is null then
    -- Only threads of live chats count: the Sourcing tab's own threads have
    -- their own limit and do not hold a chat search back, and archiving a chat
    -- frees its thread's place (the thread stays open and counts again if the
    -- chat is restored).
    select pg_catalog.count(*)::integer into open_chat_thread_count
    from app.strategies as thread_row
    join app.agent_conversations as thread_conversation
      on thread_conversation.id = thread_row.agent_conversation_id
    where thread_row.role_id = p_role_id
      and thread_row.archived_at is null
      and thread_conversation.archived_at is null;
    if open_chat_thread_count >= 10 then
      return query select 'thread_limit'::text, null::uuid, null::uuid,
        null::integer, null::bigint;
      return;
    end if;

    select coalesce(pg_catalog.max(thread_row.thread_number), 0) + 1
    into new_thread_number
    from app.strategies as thread_row
    where thread_row.role_id = p_role_id;

    insert into app.strategies (
      role_id, thread_number, created_by_member_id, agent_conversation_id
    ) values (
      p_role_id, new_thread_number, p_actor_member_id, p_conversation_id
    )
    returning * into strategy_record;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = strategy_record.id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    created_by_member_id, prompt_text, query_plan_json, agent_sourcing_brief_id
  ) values (
    new_version_id, strategy_record.id, new_version_number,
    strategy_record.current_version_id,
    'prompt_generated'::app.strategy_version_source,
    role_brain_version, company_brain_version, p_spec,
    p_filters_display_text, p_criteria_display_text, p_prompt_text,
    p_actor_member_id, p_prompt_text, p_spec -> 'queryPlan', p_brief_id
  );

  update app.strategies as strategy_row
  set current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = now_ts
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into new_lock_version;

  -- Ids and counts only: the spec is client-confidential.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.sourcing_search_saved', 'strategy_version', new_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'conversationId', p_conversation_id,
      'toolCallId', p_tool_call_id,
      'strategyId', strategy_record.id,
      'versionNumber', new_version_number,
      'briefVersionNumber', p_brief_version_number,
      'variantCount', pg_catalog.jsonb_array_length(p_spec -> 'queryPlan' -> 'variants')),
    now_ts
  );

  return query select 'saved'::text, strategy_record.id, new_version_id,
    new_version_number, new_lock_version;
end
$function$;

comment on function private.save_agent_sourcing_search(uuid, uuid, uuid, uuid, uuid, uuid, integer, jsonb, text, text, text, uuid) is
  'PRO-586. Saves one unapproved version of the Role''s search for an agent chat, compiled from the chat''s newest search brief (p_brief_id, which must be the newest version of that conversation and Role and is kept on the version). Finds or opens the one open thread of this chat and Role (strategies.agent_conversation_id; at most ten open threads of unarchived chats per Role count toward thread_limit, Sourcing-tab threads and threads of archived chats do not), appends a prompt_generated version with the spec, its query plan and the persona text under the Role''s approved Role Brain, and moves the thread''s current version and lock version. It never approves and never starts a run. The owner only, for the Role in focus, an active Role, from a running sourcing_propose_search call of a running turn; every company id in the spec must come from an ok company_lookup call of this conversation. A repeat of the same tool call answers replayed with the version it wrote. Audited as agent.sourcing_search_saved with ids and counts only. Outcomes: saved, replayed, actor_forbidden, invalid_request, not_found, conversation_archived, role_not_in_focus, role_locked, role_not_active, stale, brief_changed, company_ungrounded, role_brain_not_approved, run_active, thread_limit. Web only.';

revoke all privileges on function
  private.save_agent_sourcing_search(uuid, uuid, uuid, uuid, uuid, uuid, integer, jsonb, text, text, text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.save_agent_sourcing_search(uuid, uuid, uuid, uuid, uuid, uuid, integer, jsonb, text, text, text, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- The live status card follows the new tool too. The settle door opens a watch
-- on the run of an executed search by the tool's name; the old name keeps
-- working for a proposal stored before the tool was replaced.
-- ---------------------------------------------------------------------------

do $patch_settle$
declare
  definition text;
  marker constant text := $marker$    and proposal_record.tool_name = 'sourcing_run_search'$marker$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of settle_agent_proposed_action: found % occurrences of the watch marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(
    definition,
    marker,
    $replacement$    and proposal_record.tool_name in ('sourcing_run_search', 'sourcing_propose_search')$replacement$
  );
end
$patch_settle$;

comment on function private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid) is
  'PRO-576, PRO-579, PRO-580, PRO-586. Records how a confirmed proposal ended (executed, partially_executed, failed or stale), fenced on the confirming status and the click''s key so a click that lost the proposal to a takeover cannot overwrite it. Audits ids and tokens only, stamped with the proposal, and adds a token-only system note to the conversation. An executed sourcing_propose_search (or a sourcing_run_search stored before it) whose result names a search run of the proposal''s Role also opens a watch on that run, in its current state, under a share lock on the run; any other result opens none and still settles. Outcomes: settled, stale (the fence was lost), invalid_request, not_found, actor_forbidden. Web only; no tool or route reaches it.';

revoke all privileges on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- Restoring an archived chat thread must not clash with the one open thread per
-- chat and Role: when the same chat opened a newer thread after this one was
-- archived, the restore is refused by name instead of failing on the index.
-- ---------------------------------------------------------------------------

do $patch_restore$
declare
  definition text;
  marker constant text := $marker$  select pg_catalog.count(*)::integer into open_thread_count$marker$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of restore_sourcing_chat_thread: found % occurrences of the thread count marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(
    definition,
    marker,
    $replacement$  -- One open thread per chat and Role (strategies_agent_conversation_role_open_key):
  -- the Role lock above serializes this with the chat opening a thread, so the
  -- check cannot be overtaken by it.
  if strategy_record.agent_conversation_id is not null and exists (
    select 1
    from app.strategies as open_thread
    where open_thread.agent_conversation_id = strategy_record.agent_conversation_id
      and open_thread.role_id = strategy_record.role_id
      and open_thread.archived_at is null
      and open_thread.id <> strategy_record.id
  ) then
    return query select 'conversation_thread_open'::text, strategy_record.id,
      strategy_record.lock_version;
    return;
  end if;

  select pg_catalog.count(*)::integer into open_thread_count$replacement$
  );
end
$patch_restore$;

comment on function private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid) is
  'PRO-326, PRO-586. Active-Member door. Reopens an archived thread under the same Role lock as creation, refusing thread_limit above ten open threads, and conversation_thread_open when the thread belongs to an agent chat that has since opened another open thread for the same Role (one open thread per chat and Role). Restoring an open thread changes nothing.';

revoke all privileges on function
  private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure('private.save_agent_sourcing_search(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,text,text,uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.strategies'::pg_catalog.regclass
        and column_row.attname = 'agent_conversation_id'
        and not column_row.attisdropped
    )
    or not exists (
      select 1 from pg_catalog.pg_attribute as column_row
      where column_row.attrelid = 'app.strategy_versions'::pg_catalog.regclass
        and column_row.attname = 'agent_sourcing_brief_id'
        and not column_row.attisdropped
    )
    or pg_catalog.to_regclass('app.strategies_agent_conversation_role_open_key') is null
    or pg_catalog.pg_get_functiondef(
      'private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)'::pg_catalog.regprocedure
    ) not like '%sourcing_propose_search%'
    or pg_catalog.pg_get_functiondef(
      'private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure
    ) not like '%conversation_thread_open%'
  then
    raise exception 'Agent sourcing search objects are incomplete.';
  end if;
end
$check$;

-- Additive: two nullable columns, one door and a widened name check. The web
-- build calls the new door, so the web minimum moves. The worker minimum and
-- the ledger floor stay put: a worker never reads or writes either column.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261114100400', '20261101021046', null);

reset search_path;
reset role;

commit;
