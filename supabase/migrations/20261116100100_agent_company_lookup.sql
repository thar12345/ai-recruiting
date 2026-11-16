-- Locking: the two column adds and the two checks hold ACCESS EXCLUSIVE on
-- app.agent_tool_calls until commit, and the checks read every existing row. The
-- table is the chat's tool call log, so agent turns that write a call wait behind
-- the migration for that span. lock_timeout bounds the wait to start,
-- statement_timeout bounds the statement, and either one aborts the migration
-- cleanly.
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
  if pg_catalog.to_regclass('app.agent_tool_calls') is null
    or pg_catalog.to_regclass('app.agent_turns') is null
    or pg_catalog.to_regclass('app.members') is null
    then
    raise exception 'Agent company lookup prerequisites are missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- A company_lookup call records that it reached the provider and what the
-- provider charged. Both are nullable: every other call, and a lookup that never
-- got that far, keeps them null.
-- ---------------------------------------------------------------------------

alter table app.agent_tool_calls
  add column provider_dispatched_at timestamptz,
  add column provider_cost_micro_usd bigint,
  add constraint agent_tool_calls_provider_dispatch_check check (
    provider_dispatched_at is null or tool_name = 'company_lookup'
  ),
  add constraint agent_tool_calls_provider_cost_check check (
    provider_cost_micro_usd is null
    or (
      provider_dispatched_at is not null
      and provider_cost_micro_usd between 0 and 1000000000
    )
  );

comment on column app.agent_tool_calls.provider_dispatched_at is
  'PRO-585. When a company_lookup call was admitted to reach the search provider: set by private.begin_agent_company_lookup in the same statement that counts the turn''s lookups, before the provider is called, and never cleared. A call that has it is never dispatched again, because the provider has no idempotency key. Only a company_lookup call can have it.';
comment on column app.agent_tool_calls.provider_cost_micro_usd is
  'PRO-585. What the search provider charged for that call, in millionths of a dollar, recorded once by private.record_agent_company_lookup_cost. Null until recorded or when the provider reported no cost. The turn''s own AI cost does not include it.';

-- ---------------------------------------------------------------------------
-- Begin: the one door between the gate and the provider. It takes the turn lock
-- so two lookups of one turn cannot both pass the cap.
-- ---------------------------------------------------------------------------

create function private.begin_agent_company_lookup(
  p_turn_id uuid,
  p_tool_call_id uuid
)
returns table (outcome text, dispatched_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  turn_record app.agent_turns%rowtype;
  call_record app.agent_tool_calls%rowtype;
  dispatched_value integer;
  lookup_cap constant integer := 10;
begin
  if p_turn_id is null or p_tool_call_id is null then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;

  select turn_row.* into turn_record
  from app.agent_turns as turn_row
  where turn_row.id = p_turn_id
  for update;
  if turn_record.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;

  select call_row.* into call_record
  from app.agent_tool_calls as call_row
  where call_row.id = p_tool_call_id
    and call_row.turn_id = p_turn_id
    and call_row.tool_name = 'company_lookup';
  if call_record.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;

  -- A stopped, finished, expired or taken-over turn, a settled call and a
  -- Member who is no longer active all end the lookup before it is paid for.
  if turn_record.status <> 'running'
    or turn_record.runner_token is null
    or turn_record.lease_expires_at is null
    or turn_record.lease_expires_at <= now_ts
    or call_record.status <> 'running'
    or not exists (
      select 1
      from app.members as member_row
      where member_row.id = turn_record.requested_by_member_id
        and member_row.status = 'active'::app.member_status
    )
  then
    return query select 'stale'::text, null::integer;
    return;
  end if;

  select pg_catalog.count(*)::integer into dispatched_value
  from app.agent_tool_calls as call_row
  where call_row.turn_id = p_turn_id
    and call_row.provider_dispatched_at is not null;

  if call_record.provider_dispatched_at is not null then
    return query select 'already_dispatched'::text, dispatched_value;
    return;
  end if;
  if dispatched_value >= lookup_cap then
    return query select 'cap_reached'::text, dispatched_value;
    return;
  end if;

  update app.agent_tool_calls as call_row
  set provider_dispatched_at = now_ts
  where call_row.id = p_tool_call_id;

  return query select 'admitted'::text, dispatched_value + 1;
end
$function$;

-- ---------------------------------------------------------------------------
-- Cost: the provider was paid whether or not the turn is still running, so this
-- door checks no fence.
-- ---------------------------------------------------------------------------

create function private.record_agent_company_lookup_cost(
  p_tool_call_id uuid,
  p_cost_micro_usd bigint
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  recorded_id uuid;
begin
  if p_tool_call_id is null or p_cost_micro_usd is null
    or p_cost_micro_usd not between 0 and 1000000000
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  update app.agent_tool_calls as call_row
  set provider_cost_micro_usd = p_cost_micro_usd
  where call_row.id = p_tool_call_id
    and call_row.tool_name = 'company_lookup'
    and call_row.provider_dispatched_at is not null
    and call_row.provider_cost_micro_usd is null
  returning call_row.id into recorded_id;
  if recorded_id is not null then
    return query select 'recorded'::text;
    return;
  end if;

  if exists (
    select 1
    from app.agent_tool_calls as call_row
    where call_row.id = p_tool_call_id
      and call_row.tool_name = 'company_lookup'
      and call_row.provider_dispatched_at is not null
  ) then
    return query select 'unchanged'::text;
    return;
  end if;
  return query select 'not_found'::text;
end
$function$;

comment on function private.begin_agent_company_lookup(uuid, uuid) is
  'PRO-585. Worker-only admission of one company_lookup call to the search provider, called after the shared Exa gate admitted it and before the provider is called. Locks the turn. Needs a running turn with a runner token and an unexpired lease, a running company_lookup call of that turn that has not been dispatched, and an active requesting Member. Refuses when ten lookups of the turn are already dispatched. Sets provider_dispatched_at, so the call is never dispatched twice. Outcomes: admitted, already_dispatched, cap_reached, stale, not_found, invalid_request. Returns the turn''s dispatched count.';
comment on function private.record_agent_company_lookup_cost(uuid, bigint) is
  'PRO-585. Worker-only record of what the provider charged for one dispatched company_lookup call, once. Not fenced on the turn: the provider was paid either way. Outcomes: recorded, unchanged (a cost is already recorded), not_found (no such dispatched lookup), invalid_request (a cost outside 0 to 1,000,000,000).';

revoke all privileges on function
  private.begin_agent_company_lookup(uuid, uuid),
  private.record_agent_company_lookup_cost(uuid, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.begin_agent_company_lookup(uuid, uuid),
  private.record_agent_company_lookup_cost(uuid, bigint)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.begin_agent_company_lookup(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.record_agent_company_lookup_cost(uuid,bigint)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.agent_tool_calls'::pg_catalog.regclass
        and attribute_row.attname in ('provider_dispatched_at', 'provider_cost_micro_usd')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 2
    ) then
    raise exception 'Agent company lookup objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: two nullable columns, two checks and two worker doors. The
-- workflows build calls the doors, so the head and the worker minimum move to
-- this revision. The web minimum and the ledger floor stay put: the web build
-- reaches the doors only through the workflows route, and an older web build
-- never calls it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261116100100', '20261101021046', null);

reset search_path;
reset role;

commit;
