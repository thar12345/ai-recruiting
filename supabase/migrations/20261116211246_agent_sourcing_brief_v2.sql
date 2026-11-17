begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.agent_sourcing_briefs') is null
    or pg_catalog.to_regprocedure('private.save_agent_sourcing_brief(uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
        and constraint_row.conname = 'agent_sourcing_briefs_json_check'
    ) then
    raise exception 'Agent sourcing brief v2 prerequisites are missing.';
  end if;
end
$check$;

-- Briefs are stored as schemaVersion 2 from now on; the stored version 1 rows
-- stay as they are and are upgraded when they are read. The table is
-- append-only, so the new check is added unvalidated and then validated: the
-- validation reads the rows and rewrites none.
alter table app.agent_sourcing_briefs
  drop constraint agent_sourcing_briefs_json_check;
alter table app.agent_sourcing_briefs
  add constraint agent_sourcing_briefs_json_check check (
    pg_catalog.jsonb_typeof(brief_json) = 'object'
    and brief_json -> 'schemaVersion' in ('1'::pg_catalog.jsonb, '2'::pg_catalog.jsonb)
    and pg_catalog.octet_length(brief_json::text) <= 32768
  ) not valid;
alter table app.agent_sourcing_briefs
  validate constraint agent_sourcing_briefs_json_check;

comment on column app.agent_sourcing_briefs.brief_json is
  'The brief as sourcingBriefStoredSchema in @provena/contracts validates it: schemaVersion 1 (read only, upgraded when read) or 2 (every new version), at most 32768 bytes. The door checks the envelope and the grounding of every company id; the application validates the rest before it calls.';

create or replace function private.save_agent_sourcing_brief(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_role_id uuid,
  p_expected_version integer,
  p_brief_json jsonb,
  p_source text,
  p_tool_call_id uuid,
  p_correlation_id uuid
)
returns table (outcome text, brief_id uuid, version_number integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_record app.agent_conversations%rowtype;
  latest_record app.agent_sourcing_briefs%rowtype;
  latest_version integer;
  new_brief_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer;
    return;
  end if;

  if p_conversation_id is null or p_role_id is null or p_correlation_id is null
    or p_expected_version is null or p_expected_version < 0
    or p_brief_json is null
    or pg_catalog.jsonb_typeof(p_brief_json) <> 'object'
    or coalesce(
      p_brief_json -> 'schemaVersion' not in ('1'::pg_catalog.jsonb, '2'::pg_catalog.jsonb),
      true)
    or pg_catalog.octet_length(p_brief_json::text) > 32768
    or p_source is null or p_source not in ('agent', 'member')
    or ((p_source = 'agent') <> (p_tool_call_id is not null))
  then
    return query select 'invalid_request'::text, null::uuid, null::integer;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id
    and conversation_row.owner_member_id = p_actor_member_id
  for no key update;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::uuid, null::integer;
    return;
  end if;

  if conversation_record.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::integer;
    return;
  end if;

  -- Only the Role in focus has a brief, and an archived Role has none.
  if conversation_record.role_id is distinct from p_role_id then
    return query select 'role_not_in_focus'::text, null::uuid, null::integer;
    return;
  end if;
  if exists (
    select 1
    from app.roles as role_row
    where role_row.id = p_role_id
      and role_row.company_id = conversation_record.company_id
      and role_row.status = 'archived'::app.role_status
  ) then
    return query select 'role_archived'::text, null::uuid, null::integer;
    return;
  end if;

  perform private.interrupt_expired_agent_turns(p_conversation_id);

  if p_source = 'member' then
    -- A card answer must not race the agent's own writes, so it waits for the turn.
    if exists (
      select 1
      from app.agent_turns as turn_row
      where turn_row.conversation_id = p_conversation_id
        and turn_row.status = 'running'
    ) then
      return query select 'turn_running'::text, null::uuid, null::integer;
      return;
    end if;
  elsif not exists (
    select 1
    from app.agent_tool_calls as call_row
    join app.agent_turns as turn_row
      on turn_row.id = call_row.turn_id
      and turn_row.conversation_id = call_row.conversation_id
    where call_row.id = p_tool_call_id
      and call_row.conversation_id = p_conversation_id
      and call_row.status = 'running'
      and call_row.tool_name in ('sourcing_update_brief', 'sourcing_ask_question')
      and turn_row.status = 'running'
      and turn_row.requested_by_member_id = p_actor_member_id
  ) then
    return query select 'not_found'::text, null::uuid, null::integer;
    return;
  end if;

  select brief_row.* into latest_record
  from app.agent_sourcing_briefs as brief_row
  where brief_row.conversation_id = p_conversation_id
    and brief_row.role_id = p_role_id
  order by brief_row.version_number desc
  limit 1;
  latest_version := coalesce(latest_record.version_number, 0);

  if latest_record.id is not null and latest_record.brief_json = p_brief_json then
    return query select 'unchanged'::text, latest_record.id, latest_version;
    return;
  end if;
  if latest_version <> p_expected_version then
    return query select 'conflict'::text, latest_record.id, latest_version;
    return;
  end if;

  -- Every company must be one a lookup in this conversation returned: the
  -- application checks it too, and this keeps a client that skips it honest.
  if exists (
    select 1
    from pg_catalog.unnest(array['target_companies', 'excluded_companies']) as item_key(key)
    cross join lateral pg_catalog.jsonb_array_elements(
      case
        when pg_catalog.jsonb_typeof(p_brief_json #> array['items', item_key.key, 'answer', 'companies']) = 'array'
          then p_brief_json #> array['items', item_key.key, 'answer', 'companies']
        else '[]'::pg_catalog.jsonb
      end
    ) as company(value)
    where pg_catalog.jsonb_typeof(company.value -> 'providerCompanyId') is distinct from 'string'
      or not exists (
        select 1
        from private.agent_conversation_grounded_companies(p_conversation_id) as grounded
        where grounded.provider_company_id = company.value ->> 'providerCompanyId'
      )
  ) then
    return query select 'company_ungrounded'::text, null::uuid, latest_version;
    return;
  end if;

  insert into app.agent_sourcing_briefs (
    conversation_id, company_id, role_id, version_number, brief_json, source,
    created_by_member_id, agent_tool_call_id, created_at
  ) values (
    p_conversation_id, conversation_record.company_id, p_role_id,
    latest_version + 1, p_brief_json, p_source, p_actor_member_id,
    p_tool_call_id, now_ts
  )
  returning id into new_brief_id;

  -- The version and the source only: no brief text.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.sourcing_brief_saved', 'agent_sourcing_brief', new_brief_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'versionNumber', latest_version + 1, 'source', p_source),
    now_ts
  );

  return query select 'saved'::text, new_brief_id, latest_version + 1;
end
$function$;

comment on function private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid) is
  'PRO-585, PRO-603. Appends one version of the search brief of the conversation''s Role, with a compare-and-set on the version the writer read (0 for the first). The brief is schemaVersion 1 or 2; the application writes 2. Only the owner writes, only for the Role in focus, never for an archived Role or conversation. An agent write must come from a running sourcing_update_brief or sourcing_ask_question call of a running turn of this conversation; a member write is refused while any turn runs. Every company in the target and excluded answers must come from an ok company_lookup call of this conversation. An identical brief is unchanged. Audited as agent.sourcing_brief_saved with the version and source only. Outcomes: saved, unchanged, conflict, actor_forbidden, not_found (no such conversation, or no running call of this kind), conversation_archived, role_not_in_focus, role_archived, turn_running, company_ungrounded, invalid_request. Web only.';

revoke all privileges on function
  private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid)
to provena_web;

do $check$
begin
  if not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
        and constraint_row.conname = 'agent_sourcing_briefs_json_check'
        and constraint_row.convalidated
    )
    or pg_catalog.to_regprocedure('private.save_agent_sourcing_brief(uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)') is null
    then
    raise exception 'Agent sourcing brief v2 objects are incomplete.';
  end if;
end
$check$;

-- The save door now accepts a brief that an older web build would read as
-- unreadable, so the head and the web minimum move. The worker never reads a
-- brief, and a replaced function with the same signature keeps the ledger floor.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116211246', '20261101021046', null);

reset search_path;
reset role;

commit;
