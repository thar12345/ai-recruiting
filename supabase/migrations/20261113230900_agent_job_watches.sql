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
    or pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.agent_messages') is null
    or pg_catalog.to_regclass('app.agent_proposed_actions') is null
    or pg_catalog.to_regclass('app.sourcing_runs') is null
    or pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_agent_turn_context(uuid,uuid,uuid,uuid,integer,integer)') is null
    then
    raise exception 'Agent job watch prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table app.agent_job_watches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  tool_call_id uuid not null,
  resource_type text not null,
  resource_id uuid not null,
  state text not null,
  settled_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint agent_job_watches_pkey primary key (id),
  constraint agent_job_watches_conversation_resource_key
    unique (conversation_id, resource_type, resource_id),
  constraint agent_job_watches_conversation_fkey
    foreign key (conversation_id) references app.agent_conversations (id) on delete restrict,
  constraint agent_job_watches_tool_call_fkey
    foreign key (tool_call_id) references app.agent_tool_calls (id) on delete restrict,
  constraint agent_job_watches_resource_type_check check (
    resource_type in ('sourcing_run')
  ),
  constraint agent_job_watches_state_check check (
    state in ('queued', 'searching', 'judging', 'done', 'failed', 'stopped')
  ),
  constraint agent_job_watches_settled_check check (
    (state in ('done', 'failed', 'stopped')) = (settled_at is not null)
  )
);

comment on table app.agent_job_watches is
  'PRO-579. A chat''s watch on a long background job it started: one row per conversation and job, opened when the proposal that requested the job settles and moved by the job''s own status changes. Identifiers, a state token and times only, so it holds no personal data. Written only by private.settle_agent_proposed_action and private.notify_agent_job_watch; read through the load and list doors.';
comment on column app.agent_job_watches.tool_call_id is
  'The tool call whose proposal requested the job, so a settled note can be attached to that turn.';
comment on column app.agent_job_watches.resource_type is
  'The kind of job. Only sourcing_run today. Not a foreign key, because the column is polymorphic: the settle door checks the job before it opens the watch.';
comment on column app.agent_job_watches.resource_id is
  'The job''s id (a sourcing run).';
comment on column app.agent_job_watches.state is
  'Where the job is: queued, searching, judging, done, failed or stopped. Reading profiles is not a state: the card derives it from the run''s scanned count.';
comment on column app.agent_job_watches.settled_at is
  'When the job reached done, failed or stopped. Cleared if a repair moves the job on again.';
comment on column app.agent_job_watches.notified_at is
  'When the job''s last status change reached this watch.';

create index agent_job_watches_resource_idx
  on app.agent_job_watches (resource_type, resource_id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['agent_job_watches'] loop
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

comment on column app.agent_conversations.attention_at is
  'When a turn last finished without the owner watching (complete, fail or interrupt), or a background job the chat watches settled. Unread means attention_at is after last_viewed_at.';

-- ---------------------------------------------------------------------------
-- Helpers and the trigger: a run's status change reaches its watches
-- ---------------------------------------------------------------------------

create function private.agent_job_state_for_run_status(p_status text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_status
    when 'queued' then 'queued'
    when 'running' then 'searching'
    when 'evaluating' then 'judging'
    when 'completed' then 'done'
    when 'failed' then 'failed'
    when 'cancelled' then 'stopped'
  end;
$function$;

create function private.notify_agent_job_watch(
  p_resource_type text,
  p_resource_id uuid,
  p_state text
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  watch_record app.agent_job_watches%rowtype;
  settled boolean := p_state in ('done', 'failed', 'stopped');
  turn_value uuid;
  new_ordinal integer;
  changed_count integer := 0;
begin
  if p_resource_type is null or p_resource_id is null or p_state is null
    or p_state not in ('queued', 'searching', 'judging', 'done', 'failed', 'stopped')
  then
    raise exception using errcode = '22023',
      message = 'A job watch notification needs a resource and a known state.';
  end if;

  for watch_record in
    select watch_row.*
    from app.agent_job_watches as watch_row
    where watch_row.resource_type = p_resource_type
      and watch_row.resource_id = p_resource_id
    order by watch_row.id
    for update
  loop
    -- A replayed door writes the status again; nothing moved.
    if watch_record.state = p_state then
      continue;
    end if;

    update app.agent_job_watches as watch_row
    set state = p_state,
      settled_at = case when settled then now_ts end,
      notified_at = now_ts,
      updated_at = now_ts
    where watch_row.id = watch_record.id;
    changed_count := changed_count + 1;

    if settled then
      select tool_row.turn_id into turn_value
      from app.agent_tool_calls as tool_row
      where tool_row.id = watch_record.tool_call_id;

      perform 1
      from app.agent_conversations as conversation_row
      where conversation_row.id = watch_record.conversation_id
      for no key update;

      update app.agent_conversations as conversation_row
      set last_ordinal = conversation_row.last_ordinal + 1,
        last_activity_at = now_ts,
        attention_at = greatest(conversation_row.attention_at, now_ts),
        updated_at = now_ts
      where conversation_row.id = watch_record.conversation_id
      returning conversation_row.last_ordinal into new_ordinal;

      -- The next turn's history says the job ended without any of its
      -- content: tokens and an id.
      insert into app.agent_messages (
        conversation_id, turn_id, ordinal, author, text, status
      ) values (
        watch_record.conversation_id, turn_value, new_ordinal, 'system',
        pg_catalog.format('Job %s %s settled: %s.',
          p_resource_type, p_resource_id, p_state),
        'complete'
      );
    end if;
  end loop;

  return changed_count;
end
$function$;

create function private.notify_sourcing_run_job_watch()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  mapped_state text := private.agent_job_state_for_run_status(
    new.status::pg_catalog.text);
begin
  -- partially_completed has no watch state: no door writes it, and the watch
  -- keeps the state it had.
  if mapped_state is not null then
    perform private.notify_agent_job_watch('sourcing_run', new.id, mapped_state);
  end if;
  return null;
end
$function$;

create trigger sourcing_runs_notify_agent_job_watch
  after update of status on app.sourcing_runs
  for each row
  when (old.status is distinct from new.status)
  execute function private.notify_sourcing_run_job_watch();

-- ---------------------------------------------------------------------------
-- Settle: an executed search opens a watch on its run
-- ---------------------------------------------------------------------------

create or replace function private.settle_agent_proposed_action(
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
  run_record app.sourcing_runs%rowtype;
  watch_state text;
  opened_watch_id uuid;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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

  -- An executed search starts a watch on its run, so the run's own status
  -- changes reach this conversation. The run is read under a share lock: a
  -- status write either committed before it, and the watch starts from it, or
  -- waits for this transaction, and its trigger then finds the watch. A run
  -- that is not this Role's search opens no watch, and the proposal still
  -- settles: refusing here would leave it held forever.
  if p_status = 'executed'
    and proposal_record.tool_name = 'sourcing_run_search'
    and pg_catalog.jsonb_typeof(p_result_json -> 'runId') = 'string'
    and (p_result_json ->> 'runId') ~ uuid_pattern
  then
    select run_row.* into run_record
    from app.sourcing_runs as run_row
    where run_row.id = (p_result_json ->> 'runId')::uuid
    for share;

    if run_record.id is not null
      and private.is_search_run_source(run_record.source)
      and run_record.role_id = proposal_record.role_id
    then
      watch_state := coalesce(
        private.agent_job_state_for_run_status(run_record.status::pg_catalog.text),
        'searching');
      -- A run that already settled opens its watch queued and moves it through
      -- the notification helper, so the settle time, the chat's attention and
      -- the system note have one writer and the home and the dot agree.
      insert into app.agent_job_watches (
        conversation_id, tool_call_id, resource_type, resource_id, state
      ) values (
        conversation_value, proposal_record.tool_call_id, 'sourcing_run',
        run_record.id,
        case when watch_state in ('done', 'failed', 'stopped')
          then 'queued' else watch_state end
      )
      on conflict (conversation_id, resource_type, resource_id) do nothing
      returning agent_job_watches.id into opened_watch_id;
      if opened_watch_id is not null
        and watch_state in ('done', 'failed', 'stopped')
      then
        perform private.notify_agent_job_watch(
          'sourcing_run', run_record.id, watch_state);
      end if;
    end if;
  end if;

  return query select 'settled'::text, p_status;
end
$function$;

-- ---------------------------------------------------------------------------
-- Reads: the chat's job watches and the home screen's finished packs
-- ---------------------------------------------------------------------------

create function private.load_agent_job_watches(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conversation_id uuid
)
returns table (outcome text, watches_json jsonb)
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
    pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc),
    '[]'::jsonb)
  into items_json
  from (
    select watch_row.id, watch_row.created_at,
      pg_catalog.jsonb_build_object(
        'watchId', watch_row.id,
        'toolCallId', watch_row.tool_call_id,
        'runId', watch_row.resource_id,
        'runNumber', run_row.run_number,
        'roleId', run_row.role_id,
        'state', watch_row.state,
        'settledAt', watch_row.settled_at,
        'scannedCount', run_row.scanned_count,
        'matchCount', run_row.match_count,
        'nearMissCount', run_row.near_miss_count,
        'costMicroUsd', run_row.cost_micro_usd,
        'costCapMicroUsd', run_row.cost_cap_micro_usd,
        'failureCode', run_row.failure_code) as item
    from app.agent_job_watches as watch_row
    left join app.sourcing_runs as run_row
      on watch_row.resource_type = 'sourcing_run'
      and run_row.id = watch_row.resource_id
    where watch_row.conversation_id = p_conversation_id
    order by watch_row.created_at desc, watch_row.id desc
    limit 20
  ) as page;

  return query select 'loaded'::text, items_json;
end
$function$;

create function private.list_agent_waiting_jobs(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_limit integer
)
returns table (outcome text, items_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  packs_json jsonb;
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

  if p_limit is null or p_limit not between 1 and 20 then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  -- A pack waits until its chat is opened: the owner's own open moves
  -- last_viewed_at past the time it settled.
  select coalesce(
    pg_catalog.jsonb_agg(page.item order by page.settled_at desc, page.id desc),
    '[]'::jsonb)
  into packs_json
  from (
    select watch_row.id, watch_row.settled_at,
      pg_catalog.jsonb_build_object(
        'conversationId', conversation_row.id,
        'conversationTitle', conversation_row.title,
        'roleId', role_row.id,
        'roleTitle', role_row.title,
        'companyName', company_row.name,
        'runNumber', run_row.run_number,
        'matchCount', run_row.match_count,
        'settledAt', watch_row.settled_at,
        'watchId', watch_row.id) as item
    from app.agent_conversations as conversation_row
    join app.agent_job_watches as watch_row
      on watch_row.conversation_id = conversation_row.id
    join app.sourcing_runs as run_row
      on watch_row.resource_type = 'sourcing_run'
      and run_row.id = watch_row.resource_id
    join app.roles as role_row on role_row.id = run_row.role_id
    join app.companies as company_row on company_row.id = role_row.company_id
    where conversation_row.owner_member_id = p_actor_member_id
      and conversation_row.archived_at is null
      and watch_row.state = 'done'
      and watch_row.settled_at > conversation_row.last_viewed_at
      and company_row.status = 'active'::app.company_status
      and role_row.status <> 'archived'::app.role_status
    order by watch_row.settled_at desc, watch_row.id desc
    limit p_limit
  ) as page;

  return query select 'loaded'::text, packs_json;
end
$function$;

-- ---------------------------------------------------------------------------
-- The next turn learns what settled: the context read carries the settle notes
-- ---------------------------------------------------------------------------

create or replace function private.load_agent_turn_context(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_turn_id uuid,
  p_runner_token uuid,
  p_full_turns integer,
  p_max_turns integer
)
returns table (outcome text, context_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  turn_record app.agent_turns%rowtype;
  conversation_record app.agent_conversations%rowtype;
  member_name text;
  company_name text;
  role_title text;
  root_turn_id uuid;
  member_text text;
  history_json jsonb;
  notes_json jsonb;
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

  if p_turn_id is null or p_runner_token is null
    or p_full_turns is null or p_full_turns not between 1 and 10
    or p_max_turns is null or p_max_turns not between 1 and 50
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.requested_by_member_id = p_actor_member_id;
  if turn_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  -- Stop clears the token, so a stopped turn is recognized by its status.
  if turn_record.status = 'cancelled' then
    return query select 'stopped'::text, null::jsonb;
    return;
  end if;
  if turn_record.status <> 'running'
    or turn_record.runner_token is distinct from p_runner_token
    or turn_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::jsonb;
    return;
  end if;

  select conversation_row.* into conversation_record
  from app.agent_conversations as conversation_row
  where conversation_row.id = turn_record.conversation_id
    and conversation_row.owner_member_id = p_actor_member_id;
  if conversation_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  select member_row.display_name into member_name
  from app.members as member_row
  where member_row.id = p_actor_member_id;

  select company_row.name into company_name
  from app.companies as company_row
  where company_row.id = conversation_record.company_id;
  select role_row.title into role_title
  from app.roles as role_row
  where role_row.id = conversation_record.role_id;

  -- A retry holds no Member message of its own: it answers the one in the first
  -- turn of its chain.
  with recursive ancestry(turn_id, retry_of_turn_id) as (
    select turn_row.id, turn_row.retry_of_turn_id
    from app.agent_turns as turn_row
    where turn_row.id = p_turn_id
    union all
    select turn_row.id, turn_row.retry_of_turn_id
    from app.agent_turns as turn_row
    join ancestry on turn_row.id = ancestry.retry_of_turn_id
  )
  select ancestry.turn_id into root_turn_id
  from ancestry
  where ancestry.retry_of_turn_id is null;

  select message_row.text into member_text
  from app.agent_messages as message_row
  where message_row.turn_id = root_turn_id
    and message_row.author = 'member';
  if member_text is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  -- Earlier turns, newest first. A turn that a later turn retried is left out:
  -- the retry carries its Member message, so each message appears once.
  with recursive chain(turn_id, root_id) as (
    select turn_row.id, turn_row.id
    from app.agent_turns as turn_row
    where turn_row.conversation_id = turn_record.conversation_id
      and turn_row.retry_of_turn_id is null
    union all
    select turn_row.id, chain.root_id
    from app.agent_turns as turn_row
    join chain on turn_row.retry_of_turn_id = chain.turn_id
    where turn_row.conversation_id = turn_record.conversation_id
  ), recent as (
    select turn_row.id, turn_row.sequence, turn_row.status, chain.root_id,
      pg_catalog.row_number() over (order by turn_row.sequence desc) <= p_full_turns
        as full_turn
    from app.agent_turns as turn_row
    join chain on chain.turn_id = turn_row.id
    where turn_row.conversation_id = turn_record.conversation_id
      and turn_row.sequence < turn_record.sequence
      and turn_row.status <> 'running'
      and not exists (
        select 1 from app.agent_turns as retry_row
        where retry_row.retry_of_turn_id = turn_row.id)
    order by turn_row.sequence desc
    limit p_max_turns
  )
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'turnId', recent.id,
        'sequence', recent.sequence,
        'status', recent.status,
        'full', recent.full_turn,
        'memberText', (
          select case when recent.full_turn then member_message.text
            else pg_catalog.left(member_message.text, 600) end
          from app.agent_messages as member_message
          where member_message.turn_id = recent.root_id
            and member_message.author = 'member'),
        'items', (
          select coalesce(
            pg_catalog.jsonb_agg(item.value order by item.ordinal),
            '[]'::jsonb)
          from (
            select assistant_message.ordinal,
              pg_catalog.jsonb_build_object(
                'kind', 'message',
                'ordinal', assistant_message.ordinal,
                'author', assistant_message.author,
                'text', case when recent.full_turn then assistant_message.text
                  else pg_catalog.left(assistant_message.text, 600) end,
                'stepIndex', assistant_message.step_index,
                'status', assistant_message.status,
                'providerState', case when recent.full_turn
                  then assistant_message.provider_state_json end) as value
            from app.agent_messages as assistant_message
            where assistant_message.turn_id = recent.id
              and assistant_message.author = 'assistant'
            union all
            select tool_row.ordinal,
              pg_catalog.jsonb_build_object(
                'kind', 'tool_call',
                'ordinal', tool_row.ordinal,
                'providerCallId', tool_row.provider_call_id,
                'toolName', tool_row.tool_name,
                'status', tool_row.status,
                'outcomeReason', tool_row.outcome_reason,
                'resultKind', tool_row.result_kind,
                'input', case when recent.full_turn then tool_row.input_json end,
                'modelResult', case when recent.full_turn
                  then tool_row.model_result_json end) as value
            from app.agent_tool_calls as tool_row
            where tool_row.turn_id = recent.id
          ) as item)
      )
      order by recent.sequence desc),
    '[]'::jsonb)
  into history_json
  from recent;

  -- What settled while the Member was away: the database's own notes of a
  -- proposal or a background job that ended, newest ten, oldest first. The
  -- pattern admits only ids and state words, so a line of any other text a
  -- system author might write later never reaches the model.
  select coalesce(
    pg_catalog.jsonb_agg(note.value order by note.ordinal),
    '[]'::jsonb)
  into notes_json
  from (
    select message_row.ordinal,
      pg_catalog.jsonb_build_object(
        'ordinal', message_row.ordinal,
        'text', message_row.text) as value
    from app.agent_messages as message_row
    where message_row.conversation_id = turn_record.conversation_id
      and message_row.author = 'system'
      and message_row.text ~ '^(Proposed action [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} \([a-z][a-z0-9_]{2,63}\) settled: [a-z_]+\.|Job [a-z_]+ [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} settled: (done|failed|stopped)\.)$'
    order by message_row.ordinal desc
    limit 10
  ) as note;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'conversation', pg_catalog.jsonb_build_object(
      'id', conversation_record.id,
      'companyId', conversation_record.company_id,
      'companyName', company_name,
      'roleId', conversation_record.role_id,
      'roleTitle', role_title),
    'member', pg_catalog.jsonb_build_object('displayName', member_name),
    'systemNotes', notes_json,
    'turn', pg_catalog.jsonb_build_object(
      'id', turn_record.id,
      'sequence', turn_record.sequence,
      'retryOfTurnId', turn_record.retry_of_turn_id,
      'memberText', member_text),
    'history', history_json);
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.agent_job_state_for_run_status(text) is
  'PRO-579. Maps a sourcing run status to a watch state: queued, running (searching), evaluating (judging), completed (done), failed and cancelled (stopped). partially_completed has no state. Pure; no grant.';
comment on function private.notify_agent_job_watch(text, uuid, text) is
  'PRO-579. Moves every watch on one job to a new state, skipping a watch already in it. A settled state (done, failed, stopped) stamps settled_at, marks the conversation as needing attention, moves its activity and adds a token-only system note under the conversation lock; a state after a settled one clears settled_at. Returns how many watches changed. Internal, called by the run status trigger; no grant.';
comment on function private.notify_sourcing_run_job_watch() is
  'PRO-579. Trigger function of sourcing_runs_notify_agent_job_watch: maps the run''s new status to a watch state and notifies the run''s watches inside the transaction that changed the status. Whichever door writes the status fires it, so the claim, scan, evaluation, rescore, stop and dead-letter doors need no change. Internal; no grant.';
comment on trigger sourcing_runs_notify_agent_job_watch on app.sourcing_runs is
  'PRO-579. Tells the chats watching a run that its status changed, in the same transaction.';
comment on function private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid) is
  'PRO-576, PRO-579. Records how a confirmed proposal ended (executed, partially_executed, failed or stale), fenced on the confirming status and the click''s key so a click that lost the proposal to a takeover cannot overwrite it. Audits ids and tokens only and adds a token-only system note to the conversation. An executed sourcing_run_search whose result names a search run of the proposal''s Role also opens a watch on that run, in its current state, under a share lock on the run; any other result opens none and still settles. Outcomes: settled, stale (the fence was lost), invalid_request, not_found, actor_forbidden. Web only; no tool or route reaches it.';
comment on function private.load_agent_turn_context(uuid, uuid, uuid, uuid, integer, integer) is
  'PRO-573, PRO-579. The runner''s fenced, read-only load of what the model replays: the conversation focus, the Member''s display name, the turn with the Member''s words (a retry returns the words of the first turn in its chain) and up to p_max_turns earlier turns, newest first, leaving out a turn that a later turn retried. The newest p_full_turns turns carry provider state, tool input and the model projection; older turns carry text cut to 600 characters and no payloads. It also returns the newest ten system notes of the conversation, oldest first, that a proposal or a background job settled wrote: only lines of ids and state words match, so no other system text is returned. Never returns a tool call''s full result_json. Outcomes: loaded, stopped (the turn was cancelled), stale (wrong or cleared token, expired lease, settled), invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.load_agent_job_watches(uuid, uuid, uuid) is
  'PRO-579. The chat card''s live state: up to the 20 newest watches of one conversation with the run''s scan and match counts, spend and failure code. Ids, tokens and counts only. The owner reads it, and so does any active Member when the conversation is link; otherwise not_found. Does not move last_viewed_at. Outcomes: loaded, invalid_request, not_found, actor_forbidden. Web only.';
comment on function private.list_agent_waiting_jobs(uuid, uuid, integer) is
  'PRO-579. The home screen''s finished packs: the caller''s done watches that settled after their chat was last opened, on chats that are not archived and Roles and Companies that are not, newest first, 1 to 20. Outcomes: loaded, invalid_request, actor_forbidden. Web only.';

revoke all privileges on function
  private.agent_job_state_for_run_status(text),
  private.notify_agent_job_watch(text, uuid, text),
  private.notify_sourcing_run_job_watch(),
  private.load_agent_job_watches(uuid, uuid, uuid),
  private.list_agent_waiting_jobs(uuid, uuid, integer),
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_agent_job_watches(uuid, uuid, uuid),
  private.list_agent_waiting_jobs(uuid, uuid, integer),
  private.settle_agent_proposed_action(uuid, uuid, uuid, uuid, text, text, jsonb, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.agent_job_watches') is null
    or pg_catalog.to_regprocedure('private.agent_job_state_for_run_status(text)') is null
    or pg_catalog.to_regprocedure('private.notify_agent_job_watch(text,uuid,text)') is null
    or pg_catalog.to_regprocedure('private.notify_sourcing_run_job_watch()') is null
    or pg_catalog.to_regprocedure('private.load_agent_job_watches(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.list_agent_waiting_jobs(uuid,uuid,integer)') is null
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.sourcing_runs'::pg_catalog.regclass
        and trigger_row.tgname = 'sourcing_runs_notify_agent_job_watch'
        and not trigger_row.tgisinternal
    )
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.settle_agent_proposed_action(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)'::pg_catalog.regprocedure),
      'agent_job_watches') = 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.load_agent_turn_context(uuid,uuid,uuid,uuid,integer,integer)'::pg_catalog.regprocedure),
      'systemNotes') = 0 then
    raise exception 'Agent job watch objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: one table, one trigger and two web reads an older build never
-- calls, a settle door that differs only for an executed search and a context
-- read that adds one key. The web build calls the reads, so the head and the web
-- minimum move. The worker minimum and the ledger floor stay put: an older worker
-- writes run statuses as before and the trigger notifies whichever build wrote
-- them.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113230900', '20261101021046', null);

reset search_path;
reset role;

commit;
