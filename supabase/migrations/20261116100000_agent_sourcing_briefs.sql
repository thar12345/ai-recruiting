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
  if pg_catalog.to_regclass('app.agent_conversations') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.interrupt_expired_agent_turns(uuid)') is null
    or pg_catalog.to_regprocedure('private.stamp_audit_agent_context()') is null
    then
    raise exception 'Agent sourcing brief prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table app.agent_sourcing_briefs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  version_number integer not null,
  brief_json jsonb not null,
  source text not null,
  created_by_member_id uuid not null,
  agent_tool_call_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint agent_sourcing_briefs_pkey primary key (id),
  constraint agent_sourcing_briefs_version_key
    unique (conversation_id, role_id, version_number),
  constraint agent_sourcing_briefs_conversation_fkey
    foreign key (conversation_id) references app.agent_conversations (id) on delete restrict,
  constraint agent_sourcing_briefs_role_fkey
    foreign key (company_id, role_id) references app.roles (company_id, id) on delete restrict,
  constraint agent_sourcing_briefs_member_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint agent_sourcing_briefs_tool_call_fkey
    foreign key (agent_tool_call_id) references app.agent_tool_calls (id) on delete restrict,
  constraint agent_sourcing_briefs_version_check check (version_number > 0),
  constraint agent_sourcing_briefs_source_check check (
    source in ('agent', 'member')
    and ((source = 'agent') = (agent_tool_call_id is not null))
  ),
  constraint agent_sourcing_briefs_json_check check (
    pg_catalog.jsonb_typeof(brief_json) = 'object'
    and brief_json -> 'schemaVersion' = '1'::pg_catalog.jsonb
    and pg_catalog.octet_length(brief_json::text) <= 32768
  )
);

comment on table app.agent_sourcing_briefs is
  'PRO-585. The search brief of one Role in one agent chat, kept as append-only versions: the answers the agent still needs before it may propose a search (target and excluded companies, location, seniority, education, compensation, must-haves) and which question is pending. A version is never a strategy version, because it may be half answered and its Role may have no Role Brain yet. Written only by private.save_agent_sourcing_brief; read through private.load_agent_sourcing_brief. Holds company ids and names the Member chose and free text the Member or the agent wrote about the search, never a candidate.';
comment on column app.agent_sourcing_briefs.company_id is
  'The Company of the Role, so the Role foreign key is the pair and a brief cannot name a Role of another Company.';
comment on column app.agent_sourcing_briefs.version_number is
  'One for the first brief of a conversation and Role, then one more for each change. The writer compares the version it read, so two writers cannot both build on the same one.';
comment on column app.agent_sourcing_briefs.brief_json is
  'The brief as sourcingBriefV1Schema in @provena/contracts validates it: schemaVersion 1, at most 32768 bytes. The door checks the envelope and the grounding of every company id; the application validates the rest before it calls.';
comment on column app.agent_sourcing_briefs.source is
  'agent: written by a running sourcing_update_brief or sourcing_ask_question call, which agent_tool_call_id names. member: written by the Member answering a question card, never while a turn runs.';
comment on column app.agent_sourcing_briefs.agent_tool_call_id is
  'The tool call that wrote the version. Set exactly when source is agent.';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['agent_sourcing_briefs'] loop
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

create function private.protect_agent_sourcing_briefs_history()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Agent sourcing brief versions are append-only.';
end
$function$;

create trigger agent_sourcing_briefs_protect
  before update or delete on app.agent_sourcing_briefs
  for each row execute function private.protect_agent_sourcing_briefs_history();

-- ---------------------------------------------------------------------------
-- The companies a conversation may name: the ones an ok company_lookup call of
-- that conversation returned. Internal; the save door and the read door call it.
-- ---------------------------------------------------------------------------

create function private.agent_conversation_grounded_companies(
  p_conversation_id uuid
)
returns table (provider_company_id text, company_name text, call_ordinal integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (company.value ->> 'providerCompanyId')
    company.value ->> 'providerCompanyId',
    company.value ->> 'name',
    call_row.ordinal
  from app.agent_tool_calls as call_row
  cross join lateral pg_catalog.jsonb_array_elements(
    case
      when pg_catalog.jsonb_typeof(call_row.result_json #> '{data,companies}') = 'array'
        then call_row.result_json #> '{data,companies}'
      else '[]'::pg_catalog.jsonb
    end
  ) as company(value)
  where call_row.conversation_id = p_conversation_id
    and call_row.tool_name = 'company_lookup'
    and call_row.status = 'ok'
    and pg_catalog.jsonb_typeof(company.value) = 'object'
    and pg_catalog.jsonb_typeof(company.value -> 'providerCompanyId') = 'string'
    and pg_catalog.jsonb_typeof(company.value -> 'name') = 'string'
  order by company.value ->> 'providerCompanyId', call_row.ordinal desc
$function$;

-- ---------------------------------------------------------------------------
-- Save
-- ---------------------------------------------------------------------------

create function private.save_agent_sourcing_brief(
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
    or p_brief_json -> 'schemaVersion' is distinct from '1'::pg_catalog.jsonb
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

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

create function private.load_agent_sourcing_brief(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  brief_id uuid,
  version_number integer,
  brief_json jsonb,
  source text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
  brief_record app.agent_sourcing_briefs%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::jsonb, null::text, null::timestamptz;
    return;
  end if;

  if p_conversation_id is null or p_role_id is null then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::jsonb, null::text, null::timestamptz;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = p_conversation_id;
  if conversation_record.id is null
    or (conversation_record.owner_member_id <> p_actor_member_id
      and conversation_record.visibility <> 'link')
  then
    return query select 'not_found'::text, null::uuid, null::integer,
      null::jsonb, null::text, null::timestamptz;
    return;
  end if;

  select brief_row.* into brief_record
  from app.agent_sourcing_briefs as brief_row
  where brief_row.conversation_id = p_conversation_id
    and brief_row.role_id = p_role_id
  order by brief_row.version_number desc
  limit 1;
  if brief_record.id is null then
    return query select 'none'::text, null::uuid, null::integer,
      null::jsonb, null::text, null::timestamptz;
    return;
  end if;

  return query select 'loaded'::text, brief_record.id, brief_record.version_number,
    brief_record.brief_json, brief_record.source, brief_record.created_at;
end
$function$;

create function private.load_agent_conversation_grounded_companies(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid
)
returns table (outcome text, companies_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  conversation_record app.agent_conversations%rowtype;
  items_json jsonb;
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
  where conversation_row.id = p_conversation_id;
  if conversation_record.id is null
    or (conversation_record.owner_member_id <> p_actor_member_id
      and conversation_record.visibility <> 'link')
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(page.item order by page.call_ordinal desc, page.provider_company_id),
    '[]'::pg_catalog.jsonb)
  into items_json
  from (
    select grounded.provider_company_id, grounded.call_ordinal,
      pg_catalog.jsonb_build_object(
        'providerCompanyId', grounded.provider_company_id,
        'name', grounded.company_name) as item
    from private.agent_conversation_grounded_companies(p_conversation_id) as grounded
    order by grounded.call_ordinal desc, grounded.provider_company_id
    limit 500
  ) as page;

  return query select 'loaded'::text, items_json;
end
$function$;

comment on function private.agent_conversation_grounded_companies(uuid) is
  'PRO-585. Internal, no runtime grant. The companies a conversation may name in a search brief: the providerCompanyId and name of every company in the data of an ok company_lookup call of that conversation, once per id with the newest call''s name. Rows without a string id and name are skipped.';
comment on function private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid) is
  'PRO-585. Appends one version of the search brief of the conversation''s Role, with a compare-and-set on the version the writer read (0 for the first). Only the owner writes, only for the Role in focus, never for an archived Role or conversation. An agent write must come from a running sourcing_update_brief or sourcing_ask_question call of a running turn of this conversation; a member write is refused while any turn runs. Every company in the target and excluded answers must come from an ok company_lookup call of this conversation. An identical brief is unchanged. Audited as agent.sourcing_brief_saved with the version and source only. Outcomes: saved, unchanged, conflict, actor_forbidden, not_found (no such conversation, or no running call of this kind), conversation_archived, role_not_in_focus, role_archived, turn_running, company_ungrounded, invalid_request. Web only.';
comment on function private.load_agent_sourcing_brief(uuid, uuid, uuid, uuid) is
  'PRO-585. The newest version of the search brief of one Role in one conversation. The owner reads it, and so does any active Member when the conversation is link; otherwise not_found. Does not move last_viewed_at. Outcomes: loaded, none, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.load_agent_conversation_grounded_companies(uuid, uuid, uuid) is
  'PRO-585. Up to the 500 newest companies the conversation''s company_lookup calls returned, as providerCompanyId and name, so the application can ground a brief before it saves. Same visibility as load_agent_sourcing_brief. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.protect_agent_sourcing_briefs_history() is
  'PRO-585. Trigger body that refuses every update and delete of app.agent_sourcing_briefs. No runtime grant.';

revoke all privileges on function
  private.protect_agent_sourcing_briefs_history(),
  private.agent_conversation_grounded_companies(uuid),
  private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid),
  private.load_agent_sourcing_brief(uuid, uuid, uuid, uuid),
  private.load_agent_conversation_grounded_companies(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.save_agent_sourcing_brief(uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid),
  private.load_agent_sourcing_brief(uuid, uuid, uuid, uuid),
  private.load_agent_conversation_grounded_companies(uuid, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.agent_sourcing_briefs') is null
    or pg_catalog.to_regprocedure('private.protect_agent_sourcing_briefs_history()') is null
    or pg_catalog.to_regprocedure('private.agent_conversation_grounded_companies(uuid)') is null
    or pg_catalog.to_regprocedure('private.save_agent_sourcing_brief(uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_sourcing_brief(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_conversation_grounded_companies(uuid,uuid,uuid)') is null
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
        and trigger_row.tgname = 'agent_sourcing_briefs_protect'
        and not trigger_row.tgisinternal
    )
    or not exists (
      select 1 from pg_catalog.pg_class as class_row
      where class_row.oid = 'app.agent_sourcing_briefs'::pg_catalog.regclass
        and class_row.relrowsecurity
    ) then
    raise exception 'Agent sourcing brief objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: one table and three web doors that no older build calls. The
-- web build calls them, so the head and the web minimum move. The worker minimum
-- and the ledger floor stay put: a worker never reads or writes a brief.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116100000', '20261101021046', null);

reset search_path;
reset role;

commit;
