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
    or pg_catalog.to_regclass('app.agent_messages') is null
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure('private.settle_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid[])') is null
    or pg_catalog.to_regprocedure('private.close_agent_turn(uuid,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.interrupt_expired_agent_turns(uuid)') is null
    or pg_catalog.to_regprocedure('extensions.digest(bytea,text)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_company_id_id_key'
        and constraint_row.contype = 'u'
    )
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.agent_turns'::pg_catalog.regclass
        and constraint_row.conname = 'agent_turns_id_conversation_key'
        and constraint_row.contype = 'u'
    ) then
    raise exception 'Agent proposed action prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table app.agent_proposed_actions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  turn_id uuid not null,
  tool_call_id uuid not null,
  owner_member_id uuid not null,
  company_id uuid,
  role_id uuid,
  tool_name text not null,
  tool_version integer not null,
  tier text not null,
  payload_json jsonb not null,
  payload_sha256 text not null,
  display_json jsonb not null,
  bindings_json jsonb not null default '[]'::jsonb,
  status text not null default 'pending',
  expires_at timestamptz not null,
  excluded_item_keys text[] not null default '{}'::text[],
  confirm_idempotency_key uuid,
  confirming_lease_expires_at timestamptz,
  confirmed_by_member_id uuid,
  confirmed_at timestamptz,
  outcome_code text,
  result_json jsonb,
  settled_at timestamptz,
  dismissed_at timestamptz,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint agent_proposed_actions_pkey primary key (id),
  constraint agent_proposed_actions_tool_call_key unique (tool_call_id),
  constraint agent_proposed_actions_confirm_key_key unique (confirm_idempotency_key),
  constraint agent_proposed_actions_tool_call_fkey
    foreign key (tool_call_id) references app.agent_tool_calls (id) on delete restrict,
  constraint agent_proposed_actions_turn_fkey
    foreign key (turn_id, conversation_id)
    references app.agent_turns (id, conversation_id) on delete restrict,
  constraint agent_proposed_actions_owner_fkey
    foreign key (owner_member_id) references app.members (id) on delete restrict,
  constraint agent_proposed_actions_confirmed_by_fkey
    foreign key (confirmed_by_member_id) references app.members (id) on delete restrict,
  constraint agent_proposed_actions_company_fkey
    foreign key (company_id) references app.companies (id) on delete restrict,
  constraint agent_proposed_actions_role_fkey
    foreign key (company_id, role_id) references app.roles (company_id, id) on delete restrict,
  constraint agent_proposed_actions_scope_check check (
    role_id is null or company_id is not null
  ),
  constraint agent_proposed_actions_tool_check check (
    tool_name ~ '^[a-z][a-z0-9_]{2,63}$'
    and tool_version > 0
    and tier in ('spend', 'reach_people', 'hard_to_undo', 'candidate_decision')
  ),
  constraint agent_proposed_actions_hash_check check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint agent_proposed_actions_payload_check check (
    pg_catalog.jsonb_typeof(payload_json) = 'object'
    and pg_catalog.octet_length(payload_json::text) <= 65536
    and pg_catalog.jsonb_typeof(display_json) = 'object'
    and pg_catalog.octet_length(display_json::text) <= 16384
    and case
      when pg_catalog.jsonb_typeof(bindings_json) = 'array'
        then pg_catalog.jsonb_array_length(bindings_json) <= 20
      else false
    end
    and (result_json is null or (
      pg_catalog.jsonb_typeof(result_json) = 'object'
      and pg_catalog.octet_length(result_json::text) <= 8192))
  ),
  constraint agent_proposed_actions_status_check check (
    status in (
      'pending', 'confirming', 'executed', 'partially_executed', 'failed',
      'stale', 'expired', 'dismissed', 'cancelled'
    )
  ),
  constraint agent_proposed_actions_excluded_check check (
    pg_catalog.cardinality(excluded_item_keys) <= 100
  ),
  constraint agent_proposed_actions_outcome_code_check check (
    outcome_code is null or outcome_code ~ '^[a-z][a-z0-9_]{0,63}$'
  ),
  constraint agent_proposed_actions_expiry_check check (expires_at > created_at),
  constraint agent_proposed_actions_lock_version_check check (lock_version >= 0),
  constraint agent_proposed_actions_confirming_check check (
    (status = 'confirming') = (confirming_lease_expires_at is not null)
    and (
      status not in ('confirming', 'executed', 'partially_executed', 'failed', 'stale')
      or (
        confirm_idempotency_key is not null
        and confirmed_by_member_id is not null
        and confirmed_at is not null
      )
    )
    and (status <> 'pending' or (
      confirm_idempotency_key is null
      and confirmed_by_member_id is null
      and confirmed_at is null
      and pg_catalog.cardinality(excluded_item_keys) = 0
    ))
  ),
  constraint agent_proposed_actions_settled_check check (
    (status in ('pending', 'confirming')) = (settled_at is null)
    and (status = 'dismissed') = (dismissed_at is not null)
    and (
      status in ('executed', 'partially_executed', 'failed', 'stale', 'cancelled')
    ) = (outcome_code is not null)
    and (
      result_json is null
      or status in ('executed', 'partially_executed', 'failed', 'stale')
    )
  )
);

comment on table app.agent_proposed_actions is
  'PRO-576. One action the agent proposed and a Member confirms on a card. The row is bound to the exact content: payload_sha256 is the SHA-256 of payload_json, and a confirmation that names another hash is refused as stale. Written only by the private.*_agent_proposed_action doors, and created only while its turn runs; only the owner can confirm or dismiss, and the model has no door that does. Contains personal data when a payload or display names candidates, so it is redacted with the conversation (PRO-577).';
comment on column app.agent_proposed_actions.tool_call_id is
  'The tool call that proposed it, settled proposed by the runner. One proposal per call.';
comment on column app.agent_proposed_actions.tier is
  'The tool''s confirm tier, copied from the tool call: spend, reach_people, hard_to_undo or candidate_decision.';
comment on column app.agent_proposed_actions.payload_json is
  'What a confirmation executes, at most 64 KiB. A batch carries items, each with a unique key, so the Member can leave items out. The executor re-validates it; nothing outside it is trusted.';
comment on column app.agent_proposed_actions.payload_sha256 is
  'SHA-256 of payload_json::text, computed in SQL (jsonb text is canonical). The card reads it back and sends it with Confirm.';
comment on column app.agent_proposed_actions.display_json is
  'What the card draws for the payload, at most 16 KiB. Never executed.';
comment on column app.agent_proposed_actions.bindings_json is
  'The resources the payload was drawn from, at most 20 entries, so a later reader can name what a confirmation covered without parsing the payload.';
comment on column app.agent_proposed_actions.expires_at is
  'Thirty minutes after creation. A pending proposal past it becomes expired the next time anything reads or confirms it; a confirming proposal can still be taken over and finished.';
comment on column app.agent_proposed_actions.excluded_item_keys is
  'The batch items the owner left out when confirming. Fixed at the first confirm, so a takeover finishes the same content.';
comment on column app.agent_proposed_actions.confirm_idempotency_key is
  'The key of the confirm click that holds or last held the proposal. The same key on a settled proposal replays its result; kept after settling for that.';
comment on column app.agent_proposed_actions.confirming_lease_expires_at is
  'While confirming: until when that click owns the execution. After it passes, another click takes over and runs the executor again; the executor is idempotent by proposal id.';
comment on column app.agent_proposed_actions.confirmed_at is
  'When the first confirm began. A takeover keeps it, so the executor''s clock is the same on every attempt.';
comment on column app.agent_proposed_actions.outcome_code is
  'A lowercase token for how the proposal ended: the executor''s outcome, or the reason a pending proposal was cancelled.';
comment on column app.agent_proposed_actions.result_json is
  'Identifiers and counts the executor returned, at most 8 KiB. Never a message body or a profile.';
comment on column app.agent_proposed_actions.lock_version is
  'Compare-and-set counter for dismiss. Moves on every state change.';

create index agent_proposed_actions_conversation_idx
  on app.agent_proposed_actions (conversation_id, created_at);
create index agent_proposed_actions_owner_pending_idx
  on app.agent_proposed_actions (owner_member_id)
  where status = 'pending';

do $tables$
declare table_name text;
begin
  foreach table_name in array array['agent_proposed_actions'] loop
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

-- The two rows point at each other: the call names the proposal it made and the
-- proposal names its call. The proposal is inserted first and then the call is
-- updated, inside one door.
alter table app.agent_tool_calls
  add column proposed_action_id uuid,
  add constraint agent_tool_calls_proposed_action_fkey
    foreign key (proposed_action_id)
    references app.agent_proposed_actions (id) on delete restrict,
  add constraint agent_tool_calls_proposed_action_key unique (proposed_action_id),
  add constraint agent_tool_calls_proposed_check check (
    status <> 'proposed' or proposed_action_id is not null
  );

comment on column app.agent_tool_calls.proposed_action_id is
  'PRO-576. The proposal this call created. A call settles as proposed only with one attached.';

-- ---------------------------------------------------------------------------
-- Create: the agent's tool proposes, under the turn fence
-- ---------------------------------------------------------------------------

create function private.create_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_tool_call_id uuid,
  p_tier text,
  p_payload_json jsonb,
  p_display_json jsonb,
  p_bindings_json jsonb
)
returns table (
  outcome text,
  proposal_id uuid,
  proposal_sha256 text,
  proposal_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
  tool_record app.agent_tool_calls%rowtype;
  existing_record app.agent_proposed_actions%rowtype;
  payload_hash text;
  items_json jsonb;
  scope_company uuid;
  scope_role uuid;
  role_company uuid;
  focus_company uuid;
  focus_role uuid;
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_tool_call_id is null
    or p_tier is null
    or p_tier not in ('spend', 'reach_people', 'hard_to_undo', 'candidate_decision')
    or p_payload_json is null or pg_catalog.jsonb_typeof(p_payload_json) <> 'object'
    or pg_catalog.octet_length(p_payload_json::text) > 65536
    or p_display_json is null or pg_catalog.jsonb_typeof(p_display_json) <> 'object'
    or pg_catalog.octet_length(p_display_json::text) > 16384
    or p_bindings_json is null or pg_catalog.jsonb_typeof(p_bindings_json) <> 'array'
    or pg_catalog.jsonb_array_length(p_bindings_json) > 20
    or (p_payload_json ->> 'companyId' is not null
      and p_payload_json ->> 'companyId' !~ uuid_pattern)
    or (p_payload_json ->> 'roleId' is not null
      and p_payload_json ->> 'roleId' !~ uuid_pattern)
  then
    return query select 'invalid_request'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  items_json := p_payload_json -> 'items';
  if items_json is not null and (
    pg_catalog.jsonb_typeof(items_json) <> 'array'
    or pg_catalog.jsonb_array_length(items_json) not between 1 and 100
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(items_json) as item(value)
      where pg_catalog.jsonb_typeof(item.value) <> 'object'
        or pg_catalog.jsonb_typeof(item.value -> 'key') is distinct from 'string'
        or (item.value ->> 'key') !~ '^[a-z0-9_-]{1,64}$'
    )
    or (
      select pg_catalog.count(distinct item.value ->> 'key')
      from pg_catalog.jsonb_array_elements(items_json) as item(value)
    ) <> pg_catalog.jsonb_array_length(items_json)
  ) then
    return query select 'invalid_request'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select tool_row.* into tool_record
  from app.agent_tool_calls as tool_row
  where tool_row.id = p_tool_call_id
    and tool_row.turn_id = p_turn_id
  for update;
  if tool_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  payload_hash := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_payload_json::text, 'UTF8'), 'sha256'),
    'hex');

  select proposal_row.* into existing_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.tool_call_id = p_tool_call_id;
  if existing_record.id is not null then
    if existing_record.payload_sha256 = payload_hash
      and existing_record.tier = p_tier
    then
      return query select 'replayed'::text, existing_record.id,
        existing_record.payload_sha256, existing_record.expires_at;
    else
      return query select 'idempotency_conflict'::text, null::uuid, null::text,
        null::timestamptz;
    end if;
    return;
  end if;

  if tool_record.status <> 'running' or tool_record.tier <> p_tier then
    return query select 'invalid_request'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  scope_company := (p_payload_json ->> 'companyId')::uuid;
  scope_role := (p_payload_json ->> 'roleId')::uuid;
  if scope_role is not null then
    select role_row.company_id into role_company
    from app.roles as role_row
    where role_row.id = scope_role;
    if role_company is null
      or (scope_company is not null and scope_company <> role_company)
    then
      return query select 'invalid_request'::text, null::uuid, null::text,
        null::timestamptz;
      return;
    end if;
    scope_company := role_company;
  elsif scope_company is null then
    select conversation_row.company_id, conversation_row.role_id
    into focus_company, focus_role
    from app.agent_conversations as conversation_row
    where conversation_row.id = conversation_value;
    scope_company := focus_company;
    scope_role := focus_role;
  end if;
  if scope_company is not null and not exists (
    select 1 from app.companies as company_row where company_row.id = scope_company
  ) then
    return query select 'invalid_request'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  insert into app.agent_proposed_actions (
    id, conversation_id, turn_id, tool_call_id, owner_member_id, company_id,
    role_id, tool_name, tool_version, tier, payload_json, payload_sha256,
    display_json, bindings_json, status, expires_at, created_at, updated_at
  ) values (
    new_id, conversation_value, p_turn_id, p_tool_call_id, p_actor_member_id,
    scope_company, scope_role, tool_record.tool_name, tool_record.tool_version,
    p_tier, p_payload_json, payload_hash, p_display_json, p_bindings_json,
    'pending', now_ts + interval '30 minutes', now_ts, now_ts
  );

  update app.agent_tool_calls as tool_row
  set proposed_action_id = new_id
  where tool_row.id = p_tool_call_id;

  return query select 'created'::text, new_id, payload_hash,
    now_ts + interval '30 minutes';
end
$function$;

-- ---------------------------------------------------------------------------
-- Begin: the owner's click takes the proposal, once
-- ---------------------------------------------------------------------------

create function private.begin_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid,
  p_expected_payload_sha256 text,
  p_excluded_item_keys text[],
  p_confirm_key uuid
)
returns table (
  outcome text,
  proposal_status text,
  proposal_tool_name text,
  proposal_tool_version integer,
  confirmed_payload_json jsonb,
  proposal_confirmed_at timestamptz,
  proposal_outcome_code text,
  proposal_result_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  proposal_record app.agent_proposed_actions%rowtype;
  tool_status text;
  archived_value timestamptz;
  excluded text[] := coalesce(p_excluded_item_keys, '{}'::text[]);
  item_keys text[];
  confirmed_value jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  if p_proposal_id is null or p_confirm_key is null
    or p_expected_payload_sha256 is null
    or p_expected_payload_sha256 !~ '^[0-9a-f]{64}$'
    or pg_catalog.cardinality(excluded) > 100
    or exists (
      select 1 from pg_catalog.unnest(excluded) as excluded_key(value)
      where excluded_key.value is null or excluded_key.value !~ '^[a-z0-9_-]{1,64}$'
    )
    or (select pg_catalog.count(distinct excluded_key.value)
      from pg_catalog.unnest(excluded) as excluded_key(value))
      <> pg_catalog.cardinality(excluded)
  then
    return query select 'invalid_request'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  select proposal_row.conversation_id into conversation_value
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;

  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id
  for update;

  if proposal_record.owner_member_id <> p_actor_member_id then
    return query select 'actor_forbidden'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  select tool_row.status into tool_status
  from app.agent_tool_calls as tool_row
  where tool_row.id = proposal_record.tool_call_id;
  if tool_status = 'running' then
    return query select 'not_found'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  -- A settled proposal answers before anything else: the same key is the same
  -- click again.
  if proposal_record.status not in ('pending', 'confirming') then
    return query select
      case
        when proposal_record.status = 'expired' then 'expired'
        when proposal_record.confirm_idempotency_key = p_confirm_key then 'replayed'
        else 'already_settled'
      end,
      proposal_record.status, proposal_record.tool_name, proposal_record.tool_version,
      null::jsonb, proposal_record.confirmed_at, proposal_record.outcome_code,
      proposal_record.result_json;
    return;
  end if;

  if proposal_record.status = 'confirming'
    and proposal_record.confirming_lease_expires_at > now_ts
  then
    return query select 'in_progress'::text, proposal_record.status,
      proposal_record.tool_name, proposal_record.tool_version, null::jsonb,
      proposal_record.confirmed_at, null::text, null::jsonb;
    return;
  end if;

  -- Expiry stops a proposal nobody has taken; a confirming one whose lease ran
  -- out is finished, because the person did confirm in time.
  if proposal_record.status = 'pending' and now_ts >= proposal_record.expires_at then
    update app.agent_proposed_actions as proposal_row
    set status = 'expired', settled_at = now_ts,
      lock_version = proposal_row.lock_version + 1, updated_at = now_ts
    where proposal_row.id = p_proposal_id;
    return query select 'expired'::text, 'expired'::text, proposal_record.tool_name,
      proposal_record.tool_version, null::jsonb, null::timestamptz, null::text,
      null::jsonb;
    return;
  end if;

  if proposal_record.payload_sha256 <> p_expected_payload_sha256 then
    return query select 'stale'::text, proposal_record.status,
      proposal_record.tool_name, proposal_record.tool_version, null::jsonb,
      proposal_record.confirmed_at, null::text, null::jsonb;
    return;
  end if;

  if exists (
    select 1 from app.agent_proposed_actions as other_row
    where other_row.confirm_idempotency_key = p_confirm_key
      and other_row.id <> p_proposal_id
  ) then
    return query select 'invalid_request'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  if proposal_record.payload_json -> 'items' is not null then
    select pg_catalog.array_agg(item.value ->> 'key') into item_keys
    from pg_catalog.jsonb_array_elements(proposal_record.payload_json -> 'items')
      as item(value);
  end if;
  if (item_keys is null and pg_catalog.cardinality(excluded) > 0)
    or (item_keys is not null and (
      exists (
        select 1 from pg_catalog.unnest(excluded) as excluded_key(value)
        where excluded_key.value <> all (item_keys)
      )
      or pg_catalog.cardinality(excluded) >= pg_catalog.cardinality(item_keys)
    ))
    -- A takeover finishes what the first click confirmed, not a changed set.
    or (proposal_record.status = 'confirming'
      and (excluded <@ proposal_record.excluded_item_keys) is not true)
    or (proposal_record.status = 'confirming'
      and (proposal_record.excluded_item_keys <@ excluded) is not true)
  then
    return query select 'invalid_request'::text, null::text, null::text,
      null::integer, null::jsonb, null::timestamptz, null::text, null::jsonb;
    return;
  end if;

  select conversation_row.archived_at into archived_value
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value;
  if archived_value is not null then
    return query select 'conversation_archived'::text, proposal_record.status,
      proposal_record.tool_name, proposal_record.tool_version, null::jsonb,
      proposal_record.confirmed_at, null::text, null::jsonb;
    return;
  end if;

  update app.agent_proposed_actions as proposal_row
  set status = 'confirming',
    confirm_idempotency_key = p_confirm_key,
    confirming_lease_expires_at = now_ts + interval '60 seconds',
    confirmed_by_member_id = p_actor_member_id,
    confirmed_at = coalesce(proposal_row.confirmed_at, now_ts),
    excluded_item_keys = excluded,
    lock_version = proposal_row.lock_version + 1,
    updated_at = now_ts
  where proposal_row.id = p_proposal_id
  returning proposal_row.* into proposal_record;

  confirmed_value := proposal_record.payload_json;
  if item_keys is not null and pg_catalog.cardinality(excluded) > 0 then
    confirmed_value := confirmed_value || pg_catalog.jsonb_build_object(
      'items',
      (select coalesce(
          pg_catalog.jsonb_agg(item.value order by item.item_position),
          '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(proposal_record.payload_json -> 'items')
          with ordinality as item(value, item_position)
        where (item.value ->> 'key') <> all (excluded)));
  end if;

  return query select 'begun'::text, proposal_record.status,
    proposal_record.tool_name, proposal_record.tool_version, confirmed_value,
    proposal_record.confirmed_at, null::text, null::jsonb;
end
$function$;

-- ---------------------------------------------------------------------------
-- Settle: the executor's outcome, fenced on the click that holds the proposal
-- ---------------------------------------------------------------------------

create function private.settle_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid,
  p_confirm_key uuid,
  p_status text,
  p_outcome_code text,
  p_result_json jsonb,
  p_correlation_id uuid
)
returns table (outcome text, proposal_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  proposal_record app.agent_proposed_actions%rowtype;
  new_ordinal integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  if p_proposal_id is null or p_confirm_key is null or p_correlation_id is null
    or p_status is null
    or p_status not in ('executed', 'partially_executed', 'failed', 'stale')
    or p_outcome_code is null or p_outcome_code !~ '^[a-z][a-z0-9_]{0,63}$'
    or (p_result_json is not null and (
      pg_catalog.jsonb_typeof(p_result_json) <> 'object'
      or pg_catalog.octet_length(p_result_json::text) > 8192))
  then
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select proposal_row.conversation_id into conversation_value
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;

  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id
  for update;

  if proposal_record.owner_member_id <> p_actor_member_id then
    return query select 'actor_forbidden'::text, null::text;
    return;
  end if;

  -- Another click took over after the lease, or the proposal already ended:
  -- this writer lost the fence and must not overwrite the winner.
  if proposal_record.status <> 'confirming'
    or proposal_record.confirm_idempotency_key is distinct from p_confirm_key
  then
    return query select 'stale'::text, proposal_record.status;
    return;
  end if;

  update app.agent_proposed_actions as proposal_row
  set status = p_status,
    outcome_code = p_outcome_code,
    result_json = p_result_json,
    confirming_lease_expires_at = null,
    settled_at = now_ts,
    lock_version = proposal_row.lock_version + 1,
    updated_at = now_ts
  where proposal_row.id = p_proposal_id;

  -- Ids and tokens only: no payload, display or result text.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.proposed_action_settled', 'agent_proposed_action', p_proposal_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'toolCallId', proposal_record.tool_call_id,
      'toolName', proposal_record.tool_name,
      'status', p_status,
      'outcomeCode', p_outcome_code),
    now_ts
  );

  -- The next turn's history says how the proposal ended without any of its
  -- content: tokens and an id.
  update app.agent_conversations as conversation_row
  set last_ordinal = conversation_row.last_ordinal + 1,
    last_activity_at = now_ts,
    updated_at = now_ts
  where conversation_row.id = conversation_value
  returning conversation_row.last_ordinal into new_ordinal;

  insert into app.agent_messages (
    conversation_id, turn_id, ordinal, author, text, status
  ) values (
    conversation_value, proposal_record.turn_id, new_ordinal, 'system',
    pg_catalog.format(
      'Proposed action %s (%s) settled: %s.',
      p_proposal_id, proposal_record.tool_name, p_status),
    'complete'
  );

  return query select 'settled'::text, p_status;
end
$function$;

-- ---------------------------------------------------------------------------
-- Dismiss
-- ---------------------------------------------------------------------------

create function private.dismiss_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (outcome text, proposal_status text, proposal_lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  proposal_record app.agent_proposed_actions%rowtype;
  next_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text, null::bigint;
    return;
  end if;

  if p_proposal_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::text, null::bigint;
    return;
  end if;

  select proposal_row.conversation_id into conversation_value
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::text, null::bigint;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;

  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id
  for update;

  if proposal_record.owner_member_id <> p_actor_member_id then
    return query select 'actor_forbidden'::text, null::text, null::bigint;
    return;
  end if;

  if proposal_record.status = 'expired' then
    return query select 'expired'::text, proposal_record.status,
      proposal_record.lock_version;
    return;
  end if;
  if proposal_record.status = 'confirming' then
    return query select 'in_progress'::text, proposal_record.status,
      proposal_record.lock_version;
    return;
  end if;
  if proposal_record.status <> 'pending' then
    return query select 'already_settled'::text, proposal_record.status,
      proposal_record.lock_version;
    return;
  end if;
  if now_ts >= proposal_record.expires_at then
    update app.agent_proposed_actions as proposal_row
    set status = 'expired', settled_at = now_ts,
      lock_version = proposal_row.lock_version + 1, updated_at = now_ts
    where proposal_row.id = p_proposal_id
    returning proposal_row.lock_version into next_version;
    return query select 'expired'::text, 'expired'::text, next_version;
    return;
  end if;
  if proposal_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, proposal_record.status,
      proposal_record.lock_version;
    return;
  end if;

  next_version := proposal_record.lock_version + 1;
  update app.agent_proposed_actions as proposal_row
  set status = 'dismissed', dismissed_at = now_ts, settled_at = now_ts,
    lock_version = next_version, updated_at = now_ts
  where proposal_row.id = p_proposal_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'agent.proposed_action_dismissed', 'agent_proposed_action', p_proposal_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'conversationId', conversation_value,
      'toolCallId', proposal_record.tool_call_id,
      'toolName', proposal_record.tool_name),
    now_ts
  );

  return query select 'dismissed'::text, 'dismissed'::text, next_version;
end
$function$;

-- ---------------------------------------------------------------------------
-- Load: the card's live state
-- ---------------------------------------------------------------------------

create function private.load_agent_proposed_action(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_proposal_id uuid
)
returns table (outcome text, proposal_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  proposal_record app.agent_proposed_actions%rowtype;
  conversation_record app.agent_conversations%rowtype;
  is_owner boolean;
  can_confirm boolean;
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

  if p_proposal_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select proposal_row.* into proposal_record
  from app.agent_proposed_actions as proposal_row
  where proposal_row.id = p_proposal_id;
  if proposal_record.id is not null then
    select conversation_row.* into conversation_record
    from app.agent_conversations as conversation_row
    where conversation_row.id = proposal_record.conversation_id;
  end if;
  if proposal_record.id is null
    or (conversation_record.owner_member_id <> p_actor_member_id
      and conversation_record.visibility <> 'link')
  then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  is_owner := conversation_record.owner_member_id = p_actor_member_id;

  -- A pending proposal past its time ends here, whoever looks first.
  if proposal_record.status = 'pending' and now_ts >= proposal_record.expires_at then
    perform 1
    from app.agent_conversations as conversation_row
    where conversation_row.id = proposal_record.conversation_id
    for no key update;
    update app.agent_proposed_actions as proposal_row
    set status = 'expired', settled_at = now_ts,
      lock_version = proposal_row.lock_version + 1, updated_at = now_ts
    where proposal_row.id = p_proposal_id and proposal_row.status = 'pending'
    returning proposal_row.* into proposal_record;
    if proposal_record.id is null then
      select proposal_row.* into proposal_record
      from app.agent_proposed_actions as proposal_row
      where proposal_row.id = p_proposal_id;
    end if;
  end if;

  can_confirm := is_owner
    and conversation_record.archived_at is null
    and (
      proposal_record.status = 'pending'
      or (proposal_record.status = 'confirming'
        and proposal_record.confirming_lease_expires_at <= now_ts)
    );

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'proposalId', proposal_record.id,
    'conversationId', proposal_record.conversation_id,
    'toolName', proposal_record.tool_name,
    'toolVersion', proposal_record.tool_version,
    'tier', proposal_record.tier,
    'status', proposal_record.status,
    'expiresAt', proposal_record.expires_at,
    'serverNow', now_ts,
    'payloadSha256', proposal_record.payload_sha256,
    'items', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('key', item.value ->> 'key')
        order by item.item_position)
      from pg_catalog.jsonb_array_elements(
        case when pg_catalog.jsonb_typeof(proposal_record.payload_json -> 'items') = 'array'
          then proposal_record.payload_json -> 'items' else '[]'::jsonb end)
        with ordinality as item(value, item_position)), '[]'::jsonb),
    'excludedItemKeys', pg_catalog.to_jsonb(proposal_record.excluded_item_keys),
    'outcomeCode', proposal_record.outcome_code,
    'result', proposal_record.result_json,
    'lockVersion', proposal_record.lock_version::text,
    'canConfirm', can_confirm);
end
$function$;

-- ---------------------------------------------------------------------------
-- Recreated: a proposed call needs its proposal, and a closed turn withdraws one
-- ---------------------------------------------------------------------------

create or replace function private.close_agent_turn(
  p_turn_id uuid, p_status text, p_error_code text, p_run_error_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  turn_record app.agent_turns%rowtype;
  closed_at timestamptz := pg_catalog.transaction_timestamp();
begin
  update app.agent_turns as turn_row
  set status = p_status,
    runner_token = null,
    lease_expires_at = null,
    completed_at = closed_at,
    error_code = p_error_code,
    stop_requested_at = case when p_status = 'cancelled' then closed_at end
  where turn_row.id = p_turn_id
  returning turn_row.* into turn_record;

  update app.agent_messages as message_row
  set status = case when p_status = 'succeeded' then 'complete' else 'cancelled' end,
    updated_at = closed_at
  where message_row.turn_id = p_turn_id
    and message_row.status = 'streaming';

  -- A proposal made by a call that never settled has no card to confirm.
  update app.agent_proposed_actions as proposal_row
  set status = 'cancelled',
    outcome_code = case p_status
      when 'cancelled' then 'turn_stopped'
      when 'interrupted' then 'turn_interrupted'
      else 'turn_failed'
    end,
    settled_at = closed_at,
    lock_version = proposal_row.lock_version + 1,
    updated_at = closed_at
  where proposal_row.turn_id = p_turn_id
    and proposal_row.status = 'pending'
    and proposal_row.tool_call_id in (
      select running_call.id
      from app.agent_tool_calls as running_call
      where running_call.turn_id = p_turn_id
        and running_call.status = 'running');

  update app.agent_tool_calls as tool_row
  set status = 'cancelled',
    outcome_reason = case p_status
      when 'cancelled' then 'turn_stopped'
      when 'interrupted' then 'turn_interrupted'
      else 'turn_failed'
    end,
    completed_at = closed_at
  where tool_row.turn_id = p_turn_id
    and tool_row.status = 'running';

  update app.ai_runs as run_row
  set status = case p_status
      when 'succeeded' then 'succeeded'
      when 'cancelled' then 'cancelled'
      else 'failed'
    end::app.work_status,
    error_code = case when p_status in ('failed', 'interrupted') then p_run_error_code end,
    input_token_count = turn_record.input_tokens,
    output_token_count = turn_record.output_tokens,
    total_token_count = turn_record.input_tokens + turn_record.output_tokens,
    cost_minor = case
      when turn_record.cost_micro_usd is null then 0
      else pg_catalog.ceil(turn_record.cost_micro_usd::numeric / 10000)::bigint
    end,
    cost_calculation_status = case
      when turn_record.cost_micro_usd is null then 'unknown' else 'calculated'
    end,
    usage_measurement_status = case
      when turn_record.step_count = 0 then 'unknown' else 'reported'
    end,
    tool_call_count = turn_record.tool_call_count,
    completed_at = closed_at
  where run_row.id = turn_record.ai_run_id;

  update app.agent_conversations as conversation_row
  set last_activity_at = closed_at,
    attention_at = case when p_status = 'cancelled' then conversation_row.attention_at else closed_at end,
    updated_at = closed_at
  where conversation_row.id = turn_record.conversation_id;
end
$function$;

create or replace function private.settle_agent_tool_call(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_tool_call_id uuid,
  p_status text,
  p_outcome_reason text,
  p_result_kind text,
  p_result_json jsonb,
  p_model_result_json jsonb,
  p_subject_person_ids uuid[]
)
returns table (outcome text, tool_call_id uuid, tool_call_status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  conversation_value uuid;
  turn_record app.agent_turns%rowtype;
  tool_record app.agent_tool_calls%rowtype;
  subjects uuid[] := coalesce(p_subject_person_ids, '{}'::uuid[]);
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text;
    return;
  end if;

  if p_turn_id is null or p_runner_token is null or p_tool_call_id is null
    or p_status is null
    or p_status not in ('ok', 'proposed', 'conflict', 'refused', 'unavailable', 'cancelled')
    or (p_outcome_reason is not null
      and p_outcome_reason !~ '^[a-z][a-z0-9_]{0,63}$')
    or (p_result_kind is not null
      and p_result_kind !~ '^[a-z][a-z0-9_]{2,63}$')
    or (p_result_json is not null
      and pg_catalog.octet_length(p_result_json::text) > 262144)
    or (p_model_result_json is not null
      and pg_catalog.octet_length(p_model_result_json::text) > 4096)
    or (p_status in ('ok', 'proposed')
      and (p_result_kind is null or p_result_json is null
        or p_model_result_json is null))
    or pg_catalog.cardinality(subjects) > 500
    or exists (select 1 from pg_catalog.unnest(subjects) as subject(person_id)
      where subject.person_id is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;

  select turn_row.conversation_id into conversation_value
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if conversation_value is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;

  perform 1
  from app.agent_conversations as conversation_row
  where conversation_row.id = conversation_value
  for no key update;
  perform private.interrupt_expired_agent_turns(conversation_value);

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
  then
    return query select 'stale'::text, null::uuid, null::text;
    return;
  end if;

  select tool_row.* into tool_record
  from app.agent_tool_calls as tool_row
  where tool_row.id = p_tool_call_id
    and tool_row.turn_id = p_turn_id
  for update;
  if tool_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  if tool_record.status <> 'running' then
    return query select 'already_settled'::text, tool_record.id, tool_record.status;
    return;
  end if;

  -- A call settles as proposed only with the proposal it created, named by the
  -- result the screen renders; any other end of a call withdraws that proposal.
  if p_status = 'proposed' and not exists (
    select 1
    from app.agent_proposed_actions as proposal_row
    where proposal_row.id = tool_record.proposed_action_id
      and proposal_row.tool_call_id = p_tool_call_id
      and proposal_row.status = 'pending'
      and proposal_row.id::text = p_result_json ->> 'proposalId'
  ) then
    return query select 'invalid_request'::text, null::uuid, null::text;
    return;
  end if;
  if p_status <> 'proposed' then
    update app.agent_proposed_actions as proposal_row
    set status = 'cancelled',
      outcome_code = 'tool_not_proposed',
      settled_at = now_ts,
      lock_version = proposal_row.lock_version + 1,
      updated_at = now_ts
    where proposal_row.tool_call_id = p_tool_call_id
      and proposal_row.status = 'pending';
  end if;

  update app.agent_tool_calls as tool_row
  set status = p_status,
    outcome_reason = p_outcome_reason,
    result_kind = p_result_kind,
    result_json = p_result_json,
    model_result_json = p_model_result_json,
    subject_person_ids = subjects,
    completed_at = now_ts
  where tool_row.id = p_tool_call_id;

  return query select 'settled'::text, p_tool_call_id, p_status;
end
$function$;


-- ---------------------------------------------------------------------------
-- Find: the search a confirmation already requested
-- ---------------------------------------------------------------------------

-- A takeover finishes a confirmation whose first click may already have started
-- the paid search. The request door refuses a repeat before it reaches its own
-- idempotency answer when the world moved on (an archived thread, a Role Brain
-- that is no longer approved, a pool date outside its window, a key older than
-- its 24 hours), so the takeover asks here first: a run requested under this key
-- by this Member for this Role and thread is the run to report, whatever the
-- request door would say now.
create function private.find_requested_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_idempotency_key text
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  found_run_id uuid;
  found_job_id uuid;
  found_run_number integer;
  found_company_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_role_id is null or p_strategy_id is null or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid;
    return;
  end if;

  select run_row.id, job_row.id, run_row.run_number, role_row.company_id
  into found_run_id, found_job_id, found_run_number, found_company_id
  from app.job_runs as job_row
  join app.sourcing_runs as run_row on run_row.job_run_id = job_row.id
  join app.roles as role_row on role_row.id = run_row.role_id
  where job_row.job_type = 'execute-sourcing-scan-v1'
    and job_row.idempotency_key = p_idempotency_key
    and run_row.role_id = p_role_id
    and run_row.strategy_id = p_strategy_id
    and run_row.requested_by_member_id = p_actor_member_id
    and run_row.source = 'exa_search'::app.run_source
  order by job_row.attempt_number
  limit 1;

  if found_run_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid;
    return;
  end if;

  return query select 'found'::text, found_run_id, found_job_id,
    found_run_number, p_role_id, found_company_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.create_agent_proposed_action(uuid, uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb) is
  'PRO-576. The tool host''s write of one proposal for a running spend, reach_people, hard_to_undo or candidate_decision tool call, fenced on the turn''s runner token. Hashes the payload in SQL, expires it after 30 minutes, derives the Company and Role from the payload or the conversation focus and attaches the proposal to the call, which the runner then settles as proposed. A batch payload carries items with unique keys. The same call and payload replays; another payload is refused. Outcomes: created, replayed, idempotency_conflict, stale, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.begin_agent_proposed_action(uuid, uuid, uuid, text, text[], uuid) is
  'PRO-576. The owner''s confirm click takes the proposal once. Order: not the owner, a settled proposal (the same key replays it), a click that still holds a live 60 second lease, expiry of a pending proposal, a payload hash that is not the one the card showed, invalid excluded items, an archived conversation. A confirming proposal whose lease passed is taken over by the new key, keeping the first confirmation time and excluded items. Returns the payload without the excluded items to execute. Outcomes: begun, replayed, already_settled, in_progress, expired, stale, invalid_request, conversation_archived, not_found, actor_forbidden. Web only; no tool or route reaches it.';
comment on function private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid) is
  'PRO-576. Records how a confirmed proposal ended (executed, partially_executed, failed or stale), fenced on the confirming status and the click''s key so a click that lost the proposal to a takeover cannot overwrite it. Audits ids and tokens only and adds a token-only system note to the conversation. Outcomes: settled, stale (the fence was lost), invalid_request, not_found, actor_forbidden. Web only; no tool or route reaches it.';
comment on function private.dismiss_agent_proposed_action(uuid, uuid, uuid, bigint, uuid) is
  'PRO-576. The owner''s Dismiss of a pending proposal with a lock_version compare-and-set. Outcomes: dismissed, conflict, in_progress, already_settled, expired, invalid_request, not_found, actor_forbidden. Audited; web only.';
comment on function private.load_agent_proposed_action(uuid, uuid, uuid) is
  'PRO-576. The card''s live state: status, expiry with the database clock, the payload hash to confirm against, item keys, excluded keys, how it ended and whether the caller can confirm. Ends a pending proposal past its time. The owner reads it, and so does any active Member when the conversation is link, without being able to confirm; otherwise not_found. Never returns the payload or display. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.find_requested_sourcing_run(uuid, uuid, uuid, uuid, text) is
  'PRO-576. Reads the Exa search a Member already requested for a Role and thread under an idempotency key, from the job and the run the request door wrote, without the request door''s checks of the present world. A confirmation taken over after a crash asks here first, so a search its first attempt started is reported and never settled as refused. Only the requesting Member finds it. Outcomes: found, not_found, invalid_request, actor_forbidden. Web only.';
comment on function private.close_agent_turn(uuid, text, text, text) is
  'Internal: settles a running turn in one place for complete, fail, stop and interrupt. Sets the status, clears the runner fence, closes streaming messages and running tool calls with the proposals those calls created, finishes the ai_runs row with the turn''s usage and moves the conversation''s activity and attention. The caller holds the conversation and turn locks. No grant.';
comment on function private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[]) is
  'PRO-570, PRO-576. Runner settlement of a running tool call with its status, result and the people it concerns, fenced on the runner token. A proposed call needs the pending proposal it created, named by the result''s proposalId; any other status withdraws that proposal. Outcomes: settled, already_settled, stale, invalid_request, not_found, actor_forbidden. Web only.';

revoke all privileges on function
  private.create_agent_proposed_action(uuid, uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb),
  private.begin_agent_proposed_action(uuid, uuid, uuid, text, text[], uuid),
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid),
  private.dismiss_agent_proposed_action(uuid, uuid, uuid, bigint, uuid),
  private.load_agent_proposed_action(uuid, uuid, uuid),
  private.find_requested_sourcing_run(uuid, uuid, uuid, uuid, text),
  private.close_agent_turn(uuid, text, text, text),
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.create_agent_proposed_action(uuid, uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb),
  private.begin_agent_proposed_action(uuid, uuid, uuid, text, text[], uuid),
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid),
  private.dismiss_agent_proposed_action(uuid, uuid, uuid, bigint, uuid),
  private.load_agent_proposed_action(uuid, uuid, uuid),
  private.find_requested_sourcing_run(uuid, uuid, uuid, uuid, text),
  private.settle_agent_tool_call(uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, uuid[])
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.agent_proposed_actions') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
        and attribute_row.attname = 'proposed_action_id'
        and not attribute_row.attisdropped
    )
    or pg_catalog.to_regprocedure('private.create_agent_proposed_action(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb)') is null
    or pg_catalog.to_regprocedure('private.begin_agent_proposed_action(uuid,uuid,uuid,text,text[],uuid)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.dismiss_agent_proposed_action(uuid,uuid,uuid,bigint,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_proposed_action(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.find_requested_sourcing_run(uuid,uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.close_agent_turn(uuid,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_tool_call(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid[])') is null then
    raise exception 'Agent proposed action objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: one table, one nullable column and six doors an older build
-- never calls; the recreated settle door differs only for a proposed call, which
-- no tool produced before. The web build calls the doors, so only the head and
-- the web minimum move; the worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113150000', '20261101021046', null);

reset search_path;
reset role;

commit;
