begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-326 (T1): many sourcing chat threads per Role.
--
-- A thread is an app.strategies row. The Role-wide one-strategy rule goes, a
-- thread gains a per-Role number, a title, archive state and its creator, and
-- every sourcing door that read "the Role's strategy" is scoped to a thread:
-- chat turns, edits, approval, run requests, results, activation readiness.
-- Candidacies, the Ready pool, review decisions, suppression and the Publish
-- gate stay Role-wide and unchanged, and so does the rule that a Role runs one
-- search at a time (sourcing_runs_one_active_crust_idx), now enforced under a
-- Role row lock with the blocking run's thread named in the refusal.
--
-- Every door keeps its current signature as a thin wrapper that resolves the
-- Role's only open thread and answers thread_required when there are none or
-- several, so existing callers keep working until the web names a thread.
--
-- Existing data moves in this transaction: each Role's strategy becomes thread
-- 1, a Role that has chat turns but no strategy yet gets a bare thread 1,
-- every turn and run is stamped with its thread, and the thread is named from
-- the Role's earliest message through the same function the request door uses.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Pure and internal helpers
-- ---------------------------------------------------------------------------

-- A thread is named once, from its first message: whitespace collapsed,
-- control characters stripped, 60 characters cut at the last word boundary
-- after the 24th (a hard cut when there is none), with an ellipsis when cut.
-- The result always satisfies strategies_title_check.
create function private.derive_sourcing_chat_thread_title(p_message text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  cleaned text;
  cut_at integer;
begin
  if p_message is null then
    return null;
  end if;

  cleaned := pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(p_message, '[[:cntrl:]]', ' ', 'g'),
      '\s+', ' ', 'g'
    )
  );

  if cleaned = '' then
    return null;
  end if;

  if pg_catalog.char_length(cleaned) <= 60 then
    return cleaned;
  end if;

  -- A space as the 61st character means the first sixty end on a word.
  if pg_catalog.substr(cleaned, 61, 1) = ' ' then
    cut_at := 60;
  else
    cut_at := 0;
    for position_index in reverse 60..25 loop
      if pg_catalog.substr(cleaned, position_index, 1) = ' ' then
        cut_at := position_index - 1;
        exit;
      end if;
    end loop;
    if cut_at = 0 then
      cut_at := 60;
    end if;
  end if;

  return pg_catalog.btrim(pg_catalog.left(cleaned, cut_at)) || pg_catalog.chr(8230);
end
$function$;

-- ---------------------------------------------------------------------------
-- Threads on app.strategies
-- ---------------------------------------------------------------------------

alter table app.strategies
  add column thread_number integer,
  add column title text,
  add column created_by_member_id uuid,
  add column archived_at timestamptz,
  add column archived_by_member_id uuid;

-- A Role that has chat turns but never reached a strategy (only clarifying or
-- failed turns) gets a bare thread so its turns can be stamped below.
insert into app.strategies (id, role_id, thread_number)
select pg_catalog.gen_random_uuid(), turn_roles.role_id, 1
from (
  select distinct turn_row.role_id
  from app.sourcing_chat_turns as turn_row
) as turn_roles
where not exists (
  select 1
  from app.strategies as strategy_row
  where strategy_row.role_id = turn_roles.role_id
);

-- Until now a Role had at most one strategy, so each existing row is thread 1.
update app.strategies
set thread_number = 1
where thread_number is null;

update app.strategies as strategy_row
set title = private.derive_sourcing_chat_thread_title(first_turn.member_message)
from (
  select distinct on (turn_row.role_id)
    turn_row.role_id, turn_row.member_message
  from app.sourcing_chat_turns as turn_row
  order by turn_row.role_id, turn_row.created_at, turn_row.id
) as first_turn
where first_turn.role_id = strategy_row.role_id;

-- Existing strategies queue deferred aggregate checks during the backfill.
-- Complete those checks before ALTER TABLE, and keep later turn/run backfills
-- immediate so their following table changes have no pending trigger events.
-- This changes only checking order in this migration transaction.
set constraints all immediate;

alter table app.strategies
  alter column thread_number set not null,
  drop constraint strategies_role_id_key,
  add constraint strategies_role_thread_number_key
    unique (role_id, thread_number),
  add constraint strategies_thread_number_check check (thread_number > 0),
  add constraint strategies_title_check check (
    title is null
    or (
      title = pg_catalog.btrim(title)
      and pg_catalog.char_length(title) between 1 and 80
      and title !~ '[[:cntrl:]]'
    )
  ),
  add constraint strategies_archive_pair_check check (
    (archived_at is null) = (archived_by_member_id is null)
  ),
  add constraint strategies_created_by_member_fkey
    foreign key (created_by_member_id) references app.members (id)
    on delete restrict,
  add constraint strategies_archived_by_member_fkey
    foreign key (archived_by_member_id) references app.members (id)
    on delete restrict;

-- The thread number is the Role's next ordinal. The create door assigns it
-- explicitly under the Role row lock; this keeps a direct insert (fixtures,
-- the owner's repair scripts) from having to know the counter.
create function private.assign_strategy_thread_number()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.thread_number is null then
    select coalesce(pg_catalog.max(strategy_row.thread_number), 0) + 1
    into new.thread_number
    from app.strategies as strategy_row
    where strategy_row.role_id = new.role_id;
  end if;
  return new;
end
$function$;

create trigger strategies_assign_thread_number
before insert on app.strategies
for each row execute function private.assign_strategy_thread_number();

comment on table app.strategies is
  'A sourcing chat thread: one strategy with its own chat turns, versions, approvals and runs. A Role owns up to ten open (unarchived) threads; its Candidacies, Ready pool and review decisions stay Role-wide.';
comment on column app.strategies.thread_number is
  'The thread''s per-Role ordinal, assigned once and never reused, so an archived thread keeps its number.';
comment on column app.strategies.title is
  'Null until the thread''s first message names it (derived once by private.derive_sourcing_chat_thread_title) or a Member renames it; the interface reads null as "New chat". Member text, shown only on the Role''s own tab and never recorded in an audit event or sent to a provider.';
comment on column app.strategies.created_by_member_id is
  'The Member who opened the thread; null for the thread the PRO-326 migration made from a Role''s existing strategy.';
comment on column app.strategies.archived_at is
  'Set with archived_by_member_id when a Member archives the thread; null while it is open. An archived thread accepts no turn, edit, approval or run and does not count toward the open-thread limit.';

-- ---------------------------------------------------------------------------
-- Chat turns: always a thread, one open turn per thread
-- ---------------------------------------------------------------------------

update app.sourcing_chat_turns as turn_row
set strategy_id = strategy_row.id
from app.strategies as strategy_row
where strategy_row.role_id = turn_row.role_id
  and strategy_row.thread_number = 1
  and turn_row.strategy_id is null;

drop index app.sourcing_chat_turns_one_active_key;

alter table app.sourcing_chat_turns
  drop column active_role_id,
  drop constraint sourcing_chat_turns_base_strategy_check;

alter table app.sourcing_chat_turns
  alter column strategy_id set not null;

-- The Prisma-safe one-active-turn shape (PRO-92), now per thread: a partial
-- unique index reads to Prisma as total and infers every composite foreign key
-- naming its column is one-to-one, which is false. Nothing references this
-- column.
alter table app.sourcing_chat_turns
  add column active_strategy_id uuid generated always as (
    case when status in ('pending', 'processing') then strategy_id end
  ) stored;

create unique index sourcing_chat_turns_one_active_key
on app.sourcing_chat_turns (active_strategy_id);

create index sourcing_chat_turns_strategy_created_idx
on app.sourcing_chat_turns (strategy_id, created_at desc, id desc);

comment on column app.sourcing_chat_turns.strategy_id is
  'The thread this turn was requested on, set at request time and never changed. The turn''s base and result versions must belong to it.';
comment on column app.sourcing_chat_turns.active_strategy_id is
  'The thread while the turn is pending or processing, else null. Its unique index is the one-active-turn-per-thread rule; a stored generated column rather than a partial index so the Prisma projection stays correct (PRO-92).';

-- ---------------------------------------------------------------------------
-- Runs: the thread is part of the run's identity
-- ---------------------------------------------------------------------------

alter table app.sourcing_runs
  add column strategy_id uuid;

update app.sourcing_runs as run_row
set strategy_id = version_row.strategy_id
from app.strategy_versions as version_row
where version_row.id = run_row.strategy_version_id;

do $assert$
begin
  if exists (
    select 1 from app.sourcing_chat_turns where strategy_id is null
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing chat thread migration left a turn without a thread.';
  end if;

  if exists (
    select 1
    from app.sourcing_chat_turns as turn_row
    join app.strategies as strategy_row on strategy_row.id = turn_row.strategy_id
    where strategy_row.role_id <> turn_row.role_id
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing chat thread migration found a turn on another Role''s thread.';
  end if;

  if exists (
    select 1 from app.sourcing_runs where strategy_id is null
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing chat thread migration left a run without a thread.';
  end if;

  if exists (
    select 1
    from app.sourcing_runs as run_row
    join app.strategy_versions as version_row
      on version_row.id = run_row.strategy_version_id
    where version_row.strategy_id <> run_row.strategy_id
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing chat thread migration found a run whose thread is not its version''s.';
  end if;

  if exists (
    select 1
    from app.strategies
    group by role_id
    having pg_catalog.count(*) > 1
  ) then
    raise exception using errcode = '55000',
      message = 'Sourcing chat thread migration expected one thread per Role.';
  end if;
end
$assert$;

alter table app.sourcing_runs
  alter column strategy_id set not null,
  drop constraint sourcing_runs_strategy_version_id_fkey,
  add constraint sourcing_runs_strategy_version_fkey
    foreign key (strategy_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id) on delete restrict;

create index sourcing_runs_strategy_run_number_idx
on app.sourcing_runs (strategy_id, run_number desc);

comment on column app.sourcing_runs.strategy_id is
  'The thread this run belongs to, always equal to its strategy version''s thread (the composite foreign key). Run numbers stay Role-wide, so "Run 7" is unambiguous across threads.';

-- ---------------------------------------------------------------------------
-- Internal helpers over the new columns
-- ---------------------------------------------------------------------------

-- The Role's only open thread, or null when it has none or several. The
-- rolling-compatibility wrappers resolve through this and never guess.
create function private.sole_open_sourcing_thread(p_role_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select case when pg_catalog.count(*) = 1
    then (pg_catalog.array_agg(strategy_row.id))[1] end
  from app.strategies as strategy_row
  where strategy_row.role_id = p_role_id
    and strategy_row.archived_at is null;
$function$;

-- Whether a run is genuinely in flight: evaluating, or its job holds a live
-- lease, or it was queued within one lease horizon. An open-status run that is
-- none of those is stale and recoverable, which is the rule the run request
-- door applies; archive and the tuning refusal share it here.
create function private.sourcing_run_in_flight(p_run_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select run_row.status = 'evaluating'::app.run_status
      or (
        job_row.status = 'processing'::app.work_status
        and job_row.lease_expires_at is not null
        and job_row.lease_expires_at > pg_catalog.transaction_timestamp()
      )
      or (
        job_row.status = 'pending'::app.work_status
        and coalesce(job_row.heartbeat_at, job_row.created_at)
          > pg_catalog.transaction_timestamp() - interval '180 seconds'
      )
    from app.sourcing_runs as run_row
    join app.job_runs as job_row on job_row.id = run_row.job_run_id
    where run_row.id = p_run_id
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  ), false);
$function$;

-- Locks the thread's open chat turn, if any, and reports whether it is still
-- in flight. A claimed job is in flight while its lease is live; an unclaimed
-- one for one lease horizon from when it was queued or last released. An open
-- turn that is neither will never make progress on its own, so it is
-- dead-lettered here rather than left to occupy the thread's one slot.
create function private.recover_sourcing_chat_turn_slot(p_strategy_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  active_turn_id uuid;
  active_turn_job_run_id uuid;
  active_turn_ai_run_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
begin
  select turn_row.id, turn_row.job_run_id, turn_row.ai_run_id,
    job_row.status, job_row.lease_expires_at,
    coalesce(job_row.heartbeat_at, job_row.created_at)
  into active_turn_id, active_turn_job_run_id, active_turn_ai_run_id,
    active_job_status, active_job_lease_expires_at, active_job_last_seen_at
  from app.sourcing_chat_turns as turn_row
  join app.job_runs as job_row on job_row.id = turn_row.job_run_id
  where turn_row.strategy_id = p_strategy_id
    and turn_row.status in ('pending', 'processing')
  for update of turn_row, job_row;

  if active_turn_id is null then
    return false;
  end if;

  if (active_job_status = 'processing'::app.work_status
      and active_job_lease_expires_at is not null
      and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
    or (active_job_status = 'pending'::app.work_status
      and active_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds')
  then
    return true;
  end if;

  update app.job_runs as job_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = 'workflow_retries_exhausted',
    claim_token = null,
    lease_expires_at = null
  where job_row.id = active_turn_job_run_id;

  update app.ai_runs as ai_row
  set status = 'dead_lettered'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    error_code = coalesce(ai_row.error_code, 'workflow_retries_exhausted'),
    error_detail = null
  where ai_row.id = active_turn_ai_run_id
    and ai_row.status in (
      'pending'::app.work_status, 'processing'::app.work_status
    );

  update app.sourcing_chat_turns as turn_row
  set status = 'dead_lettered',
    error_code = 'workflow_retries_exhausted',
    completed_at = pg_catalog.transaction_timestamp(),
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = active_turn_id;

  return false;
end
$function$;

-- ---------------------------------------------------------------------------
-- The four thread doors
--
-- All active-Member-pair checked, audited, and refusing role_locked on an
-- archived Role. The audit records that a thread changed and never its title:
-- a title is derived from a client-confidential search request.
-- ---------------------------------------------------------------------------

create function private.create_sourcing_chat_thread(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  thread_number integer,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  open_thread_count integer;
  new_strategy_id uuid := pg_catalog.gen_random_uuid();
  new_thread_number integer;
  request_scope text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      null::bigint, false;
    return;
  end if;

  if p_role_id is null
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      null::bigint, false;
    return;
  end if;

  -- The Role row lock serializes thread creation and restore, which is what
  -- makes the open-thread limit a policy the database can hold.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer,
      null::bigint, false;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::integer,
      null::bigint, false;
    return;
  end if;

  request_scope := 'sourcing_chat_thread.create:' || role_record.id::text;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null
    and idempotency_record.status = 'completed'
  then
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.id = idempotency_record.resource_id;

    return query select 'replayed'::text, strategy_record.id,
      strategy_record.thread_number, strategy_record.lock_version, true;
    return;
  end if;

  select pg_catalog.count(*)::integer into open_thread_count
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.archived_at is null;

  if open_thread_count >= 10 then
    return query select 'thread_limit'::text, null::uuid, null::integer,
      null::bigint, false;
    return;
  end if;

  select coalesce(pg_catalog.max(strategy_row.thread_number), 0) + 1
  into new_thread_number
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id;

  insert into app.strategies (id, role_id, thread_number, created_by_member_id)
  values (new_strategy_id, role_record.id, new_thread_number, p_actor_member_id);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    started_at, completed_at, expires_at
  ) values (
    request_scope,
    p_idempotency_key,
    pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(role_record.id::text, 'UTF8'), 'sha256'
      ),
      'hex'
    ),
    'completed',
    'sourcing_chat_thread',
    new_strategy_id,
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do update
  set request_hash = excluded.request_hash,
    status = 'completed',
    resource_type = excluded.resource_type,
    resource_id = excluded.resource_id,
    completed_at = excluded.completed_at;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_thread_created',
    'sourcing_chat_thread',
    new_strategy_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'threadNumber', new_thread_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, new_strategy_id, new_thread_number,
    0::bigint, false;
end
$function$;

create function private.rename_sourcing_chat_thread(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_expected_lock_version bigint,
  p_title text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  title text,
  lock_version bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  new_title text;
  updated_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::bigint;
    return;
  end if;

  new_title := pg_catalog.btrim(p_title);

  if p_role_id is null
    or p_strategy_id is null
    or p_expected_lock_version is null
    or p_expected_lock_version < 0
    or p_correlation_id is null
    or new_title is null
    or pg_catalog.char_length(new_title) not between 1 and 80
    or new_title ~ '[[:cntrl:]]'
  then
    return query select 'invalid_request'::text, null::uuid, null::text,
      null::bigint;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::text,
      null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::text,
      null::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::text,
      null::bigint;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      strategy_record.title, strategy_record.lock_version;
    return;
  end if;

  if strategy_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, strategy_record.id,
      strategy_record.title, strategy_record.lock_version;
    return;
  end if;

  -- Naming a thread what it is already called changes nothing.
  if strategy_record.title is not distinct from new_title then
    return query select 'renamed'::text, strategy_record.id,
      strategy_record.title, strategy_record.lock_version;
    return;
  end if;

  update app.strategies as strategy_row
  set title = new_title,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_thread_renamed',
    'sourcing_chat_thread',
    strategy_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'threadNumber', strategy_record.thread_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'renamed'::text, strategy_record.id, new_title,
    updated_lock_version;
end
$function$;

create function private.archive_sourcing_chat_thread(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  lock_version bigint,
  archived_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  open_run_id uuid;
  updated_lock_version bigint;
  archived_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  if p_role_id is null or p_strategy_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  -- Shared, so an archive waits for a run request that already holds the Role
  -- and sees the run it created, and a later run request sees this archive.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::bigint,
      null::timestamptz;
    return;
  end if;

  -- Archiving an archived thread changes nothing.
  if strategy_record.archived_at is not null then
    return query select 'archived'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.archived_at;
    return;
  end if;

  -- Never cancelled, only refused: an archive does not interrupt work.
  if private.recover_sourcing_chat_turn_slot(strategy_record.id) then
    return query select 'turn_in_flight'::text, strategy_record.id,
      strategy_record.lock_version, null::timestamptz;
    return;
  end if;

  select run_row.id into open_run_id
  from app.sourcing_runs as run_row
  where run_row.strategy_id = strategy_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
    and private.sourcing_run_in_flight(run_row.id)
  limit 1;

  if open_run_id is not null then
    return query select 'run_active'::text, strategy_record.id,
      strategy_record.lock_version, null::timestamptz;
    return;
  end if;

  update app.strategies as strategy_row
  set archived_at = archived_time,
    archived_by_member_id = p_actor_member_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = archived_time
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_thread_archived',
    'sourcing_chat_thread',
    strategy_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'threadNumber', strategy_record.thread_number
    ),
    archived_time
  );

  return query select 'archived'::text, strategy_record.id,
    updated_lock_version, archived_time;
end
$function$;

create function private.restore_sourcing_chat_thread(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  lock_version bigint
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  open_thread_count integer;
  updated_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint;
    return;
  end if;

  if p_role_id is null or p_strategy_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint;
    return;
  end if;

  -- The same Role lock as creation: restoring reopens a thread, so it counts
  -- against the same limit under the same serialization.
  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id
  for update;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::bigint;
    return;
  end if;

  -- Restoring an open thread changes nothing.
  if strategy_record.archived_at is null then
    return query select 'restored'::text, strategy_record.id,
      strategy_record.lock_version;
    return;
  end if;

  select pg_catalog.count(*)::integer into open_thread_count
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.archived_at is null;

  if open_thread_count >= 10 then
    return query select 'thread_limit'::text, strategy_record.id,
      strategy_record.lock_version;
    return;
  end if;

  update app.strategies as strategy_row
  set archived_at = null,
    archived_by_member_id = null,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_thread_restored',
    'sourcing_chat_thread',
    strategy_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'threadNumber', strategy_record.thread_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'restored'::text, strategy_record.id,
    updated_lock_version;
end
$function$;

CREATE OR REPLACE FUNCTION private.load_sourcing_workspace(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, role_brain_approved boolean, strategy_id uuid, lock_version bigint, current_version_id uuid, latest_approved_version_id uuid, current_version_json jsonb, turns_json jsonb, latest_run_json jsonb, approval_json jsonb, run_active boolean, latest_estimate_json jsonb, threads_json jsonb, active_run_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  brain_approved boolean;
  current_version jsonb;
  turns jsonb;
  approval jsonb;
  active_run boolean;
  latest_run jsonb;
  latest_estimate jsonb;
  threads jsonb;
  active_run_details jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
      null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
      null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
      null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
  );

  -- PRO-326: the thread this read is scoped to. A named thread must be this
  -- Role's; none named reads the Role's open thread with the most recent
  -- activity (newest turn or run), else its highest number, else no thread.
  if p_strategy_id is not null then
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.id = p_strategy_id
      and strategy_row.role_id = p_role_id;

    if strategy_record.id is null then
      return query select 'thread_not_found'::text, null::boolean, null::uuid,
        null::bigint, null::uuid, null::uuid, null::jsonb, null::jsonb,
        null::jsonb, null::jsonb, null::boolean, null::jsonb, null::jsonb,
        null::jsonb;
      return;
    end if;
  else
    select strategy_row.* into strategy_record
    from app.strategies as strategy_row
    where strategy_row.role_id = p_role_id
      and strategy_row.archived_at is null
    order by greatest(
        strategy_row.created_at,
        coalesce((
          select pg_catalog.max(turn_row.created_at)
          from app.sourcing_chat_turns as turn_row
          where turn_row.strategy_id = strategy_row.id
        ), strategy_row.created_at),
        coalesce((
          select pg_catalog.max(run_row.created_at)
          from app.sourcing_runs as run_row
          where run_row.strategy_id = strategy_row.id
        ), strategy_row.created_at)
      ) desc,
      strategy_row.thread_number desc
    limit 1;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', turn_row.id,
        'status', turn_row.status,
        'progressLabel', turn_row.progress_label,
        'progressDetail', turn_row.progress_detail,
        'memberMessage', turn_row.member_message,
        'agentReply', turn_row.agent_reply,
        'assumptions', turn_row.assumptions_json,
        'preview', turn_row.preview_json,
        'webSources', turn_row.web_sources_json,
        'questions', turn_row.questions_json,
        'answers', turn_row.answers_json,
        'estimate', turn_row.estimate_json,
        'errorCode', turn_row.error_code,
        'baseVersionId', turn_row.base_version_id,
        'resultVersionId', turn_row.result_version_id,
        'createdAt', turn_row.created_at,
        'completedAt', turn_row.completed_at
      )
      order by turn_row.created_at, turn_row.id
    ),
    '[]'::jsonb
  ) into turns
  from (
    select newest_turn.*
    from app.sourcing_chat_turns as newest_turn
    where newest_turn.strategy_id = strategy_record.id
    order by newest_turn.created_at desc, newest_turn.id desc
    limit 20
  ) as turn_row;

  -- The Role's one active search, wherever it lives. The Run card of every
  -- thread is blocked by it; only the thread that owns it is busy.
  select pg_catalog.jsonb_build_object(
    'runId', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'strategyId', run_row.strategy_id,
    'threadNumber', owner_row.thread_number,
    'threadTitle', owner_row.title
  ) into active_run_details
  from app.sourcing_runs as run_row
  join app.strategies as owner_row on owner_row.id = run_row.strategy_id
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  order by run_row.run_number desc
  limit 1;

  active_run := active_run_details is not null;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', thread_row.id,
        'threadNumber', thread_row.thread_number,
        'title', thread_row.title,
        'createdAt', thread_row.created_at,
        'archivedAt', thread_row.archived_at,
        'archivedByName', archiver_row.display_name,
        'lockVersion', thread_row.lock_version,
        'approved', thread_row.latest_approved_version_id is not null
          and thread_row.latest_approved_version_id
            = thread_row.current_version_id,
        'hasActiveTurn', exists (
          select 1
          from app.sourcing_chat_turns as open_turn
          where open_turn.strategy_id = thread_row.id
            and open_turn.status in ('pending', 'processing')
        ),
        'lastActivityAt', greatest(
          thread_row.created_at,
          coalesce((
            select pg_catalog.max(turn_row.created_at)
            from app.sourcing_chat_turns as turn_row
            where turn_row.strategy_id = thread_row.id
          ), thread_row.created_at),
          coalesce((
            select pg_catalog.max(run_row.created_at)
            from app.sourcing_runs as run_row
            where run_row.strategy_id = thread_row.id
          ), thread_row.created_at)
        )
      )
      order by thread_row.thread_number
    ),
    '[]'::jsonb
  ) into threads
  from app.strategies as thread_row
  left join app.members as archiver_row
    on archiver_row.id = thread_row.archived_by_member_id
  where thread_row.role_id = p_role_id;

  select pg_catalog.jsonb_build_object(
    'id', run_row.id,
    'runNumber', run_row.run_number,
    'status', run_row.status::text,
    'batchSize', run_row.requested_batch_size,
    'returnedCount', run_row.returned_count,
    'netNewCount', run_row.net_new_count,
    'failureCode', run_row.failure_code,
    'createdAt', run_row.created_at,
    'completedAt', run_row.completed_at,
    'requestedMatchCount', run_row.requested_match_count,
    'scannedCount', run_row.scanned_count,
    'matchCount', run_row.match_count,
    'nearMissCount', run_row.near_miss_count,
    'hiddenCount', run_row.hidden_count,
    'poolTotalCount', run_row.pool_total_count,
    'creditsUsedMilli', run_row.credits_used_milli,
    'companyCreditsUsedMilli', run_row.company_credits_used_milli,
    'creditCapMilli', run_row.credit_cap_milli,
    'creditsKnown', run_row.credits_used_milli is not null,
    'stopReason', run_row.stop_reason,
    'pageCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_pages as page_row
      where page_row.sourcing_run_id = run_row.id
    ),
    'strategyVersionId', run_row.strategy_version_id,
    -- S5a (PRO-303): lineage identity and progress.
    'lineageKind', run_row.lineage_kind,
    'parentRunId', run_row.parent_run_id,
    'lineageScanPoolAsOfDate', run_row.pool_as_of_date,
    'lineageScanVersionId', run_row.strategy_version_id,
    'pendingJudgementCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.eligibility = 'awaiting_judgement'
    ),
    'resultMatchCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'match'
    ),
    'resultNearMissCount', (
      select pg_catalog.count(*)::integer from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id and result_row.band = 'near_miss'
    ),
    'recheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.row_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'notRecheckedCount', case when run_row.lineage_kind = 'rescore' then (
      select pg_catalog.sum(batch_row.not_rechecked_count)::integer
      from app.sourcing_rescore_batches as batch_row
      where batch_row.sourcing_run_id = run_row.id and batch_row.status = 'persisted'
    ) else null end,
    'requirementPassCounts', case
      when run_row.lineage_kind = 'rescore' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_rescore_batches as batch_row,
            pg_catalog.jsonb_array_elements(batch_row.requirement_pass_counts_json) as element
          where batch_row.sourcing_run_id = run_row.id
            and batch_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      when run_row.lineage_kind = 'continuation' then coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select combined.element ->> 'id' as requirement_id,
            pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
          from (
            select pg_catalog.jsonb_array_elements(
              coalesce(run_row.carried_requirement_pass_counts_json, '[]'::jsonb)
            ) as element
            union all
            select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
            from app.sourcing_run_pages as page_row
            where page_row.sourcing_run_id = run_row.id
              and page_row.status = 'persisted'
          ) as combined
          group by combined.element ->> 'id'
        ) as agg
      ), '[]'::jsonb)
      else coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object('id', agg.requirement_id, 'passedCount', agg.total)
        )
        from (
          select (element.value ->> 'id') as requirement_id,
            pg_catalog.sum((element.value ->> 'passedCount')::integer) as total
          from app.sourcing_run_pages as page_row,
            pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
          where page_row.sourcing_run_id = run_row.id
            and page_row.status = 'persisted'
          group by element.value ->> 'id'
        ) as agg
      ), '[]'::jsonb)
    end,
    'findMore', pg_catalog.jsonb_build_object(
      'available', (
        run_row.status = 'completed'::app.run_status
        and run_row.source = 'crust_search'::app.run_source
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'
        and strategy_record.latest_approved_version_id is not null
        and strategy_record.latest_approved_version_id = strategy_record.current_version_id
        and run_row.strategy_version_id = strategy_record.current_version_id
      ),
      'reason', case
        when run_row.status is distinct from 'completed'::app.run_status then 'not_completed'
        when run_row.source is distinct from 'crust_search'::app.run_source then 'no_cursor'
        when run_row.provider_cursor_json ->> 'cursor' is null then 'no_cursor'
        when run_row.provider_cursor_json ->> 'state' is distinct from 'more_available' then 'pool_exhausted'
        when strategy_record.latest_approved_version_id is null
          or strategy_record.latest_approved_version_id is distinct from strategy_record.current_version_id
          then 'not_approved'
        when run_row.strategy_version_id is distinct from strategy_record.current_version_id
          then 'pool_changed_possible'
        else 'none'
      end
    )
  ) into latest_run
  from app.sourcing_runs as run_row
  where run_row.strategy_id = strategy_record.id
    and run_row.source = 'crust_search'::app.run_source
  order by run_row.run_number desc
  limit 1;

  -- S4 (PRO-304): the newest estimate whose turn produced the current
  -- version, or whose unchanged turn was based on it.
  if strategy_record.current_version_id is not null then
    select estimate_row.estimate_json into latest_estimate
    from app.sourcing_chat_turns as estimate_row
    where estimate_row.strategy_id = strategy_record.id
      and estimate_row.estimate_json is not null
      and (
        estimate_row.result_version_id = strategy_record.current_version_id
        or (
          estimate_row.result_version_id is null
          and estimate_row.base_version_id = strategy_record.current_version_id
        )
      )
    order by estimate_row.created_at desc, estimate_row.id desc
    limit 1;
  end if;

  if strategy_record.id is null then
    return query select 'loaded'::text, brain_approved, null::uuid,
      null::bigint, null::uuid, null::uuid, null::jsonb, turns, latest_run,
      null::jsonb, active_run, latest_estimate, threads, active_run_details;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source::text,
    'spec', version_row.filters_json,
    'filtersDisplayText', version_row.filters_display_text,
    'criteriaDisplayText', version_row.criteria_display_text,
    'changeReason', version_row.change_reason,
    'createdAt', version_row.created_at,
    'createdByName', author_row.display_name
  ) into current_version
  from app.strategy_versions as version_row
  left join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = strategy_record.current_version_id
    and version_row.strategy_id = strategy_record.id;

  if strategy_record.latest_approved_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', approved_version_row.id,
      'versionNumber', approved_version_row.version_number,
      'approvedAt', approval_row.approved_at,
      'approvedByName', approver_row.display_name
    ) into approval
    from app.strategy_versions as approved_version_row
    join app.strategy_approvals as approval_row
      on approval_row.strategy_version_id = approved_version_row.id
    left join app.members as approver_row
      on approver_row.id = approval_row.approved_by_member_id
    where approved_version_row.id = strategy_record.latest_approved_version_id
      and approved_version_row.strategy_id = strategy_record.id;
  end if;

  return query select 'loaded'::text, brain_approved, strategy_record.id,
    strategy_record.lock_version, strategy_record.current_version_id,
    strategy_record.latest_approved_version_id, current_version, turns,
    latest_run, approval, active_run, latest_estimate, threads,
    active_run_details;
end
$function$;
CREATE OR REPLACE FUNCTION private.claim_sourcing_chat_turn(p_job_id uuid)
 RETURNS TABLE(outcome text, job_id uuid, turn_id uuid, ai_run_id uuid, claim_token uuid, lease_expires_at timestamp with time zone, role_id uuid, company_id uuid, strategy_id uuid, member_message text, base_version_id uuid, base_spec jsonb, role_title text, company_name text, prompt_version_id uuid, provider text, model text, prompt_template text, output_schema_json jsonb, reasoning_effort text, schema_version integer, recent_turns_json jsonb, answers_json jsonb, base_version_estimated boolean, source_kind text, source_ordinal integer, source_section text, source_text text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '180 seconds';
  is_base_estimated boolean;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-sourcing-chat-v1'
    and job_row.subject_type = 'sourcing_chat_turn'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'already_completed'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::timestamptz, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status
    and job_record.lease_expires_at is not null
    and job_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, job_record.lease_expires_at, null::uuid, null::uuid,
      null::uuid, null::text, null::uuid, null::jsonb, null::text, null::text,
      null::uuid, null::text, null::text, null::text, null::jsonb, null::text,
      null::integer, null::jsonb, null::jsonb, null::boolean, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'processing'::app.work_status then
    -- The lease is null or expired: reclaim from a crashed or duplicate
    -- attempt, following `claim_campaign_copy_draft`.
    update app.job_runs as job_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where job_row.id = job_record.id;
    job_record.status := 'pending'::app.work_status;
  end if;

  if job_record.status <> 'pending'::app.work_status then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
    and turn_row.status in ('pending', 'processing')
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = turn_record.ai_run_id
    and ai_row.status = 'pending'::app.work_status
  for update;

  if turn_record.id is null or ai_record.id is null then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::timestamptz, null::uuid, null::uuid, null::uuid,
      null::text, null::uuid, null::jsonb, null::text, null::text, null::uuid,
      null::text, null::text, null::text, null::jsonb, null::text, null::integer,
      null::jsonb, null::jsonb, null::boolean, null::text, null::integer,
      null::text, null::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_row.execution_attempt_count + 1
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(ai_row.started_at, pg_catalog.transaction_timestamp()),
    error_code = null,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'processing',
    progress_label = 'drafting_filters',
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  -- PRO-326: the prior turns and the estimate check read this turn's own thread.
  -- S4 (PRO-304): whether the exact base version this turn now stands on has
  -- already been estimated by an earlier turn -- the estimate tool refuses a
  -- redundant spend on a narrowed spec that deep-equals this same base.
  select exists (
    select 1
    from app.sourcing_chat_turns as estimated_row
    where estimated_row.strategy_id = turn_record.strategy_id
      and estimated_row.estimate_json is not null
      and (
        estimated_row.result_version_id = turn_record.base_version_id
        or (
          estimated_row.result_version_id is null
          and estimated_row.base_version_id = turn_record.base_version_id
        )
      )
  ) into is_base_estimated;

  return query
  select
    'claimed'::text,
    job_record.id,
    turn_record.id,
    ai_record.id,
    new_claim_token,
    new_lease_expires_at,
    turn_record.role_id,
    turn_record.company_id,
    turn_record.strategy_id,
    turn_record.member_message,
    turn_record.base_version_id,
    version_row.filters_json,
    role_row.title,
    company_row.name,
    prompt_row.id,
    prompt_row.provider,
    ai_record.model,
    prompt_row.prompt_template,
    prompt_row.output_schema_json,
    prompt_row.reasoning_effort,
    5,
    recent_turns_row.recent_turns_json,
    turn_record.answers_json,
    is_base_estimated,
    source_row.source_kind,
    source_row.source_ordinal,
    source_row.source_section,
    source_row.source_text
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.ai_prompt_versions as prompt_row
    on prompt_row.id = ai_record.prompt_version_id
  left join app.strategy_versions as version_row
    on version_row.id = turn_record.base_version_id
  cross join lateral (
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'memberMessage', recent_row.member_message,
          'agentReply', recent_row.agent_reply,
          'questions', recent_row.questions_json,
          'answers', recent_row.answers_json
        )
        order by recent_row.created_at, recent_row.id
      ),
      '[]'::jsonb
    ) as recent_turns_json
    from (
      select older_turn.member_message, older_turn.agent_reply,
        older_turn.questions_json, older_turn.answers_json,
        older_turn.created_at, older_turn.id
      from app.sourcing_chat_turns as older_turn
      where older_turn.strategy_id = turn_record.strategy_id
        and older_turn.status = 'succeeded'
        and (older_turn.created_at, older_turn.id)
          < (turn_record.created_at, turn_record.id)
      order by older_turn.created_at desc, older_turn.id desc
      limit 10
    ) as recent_row
  ) as recent_turns_row
  left join lateral (
    select
      'role_brain'::text as source_kind,
      item_row.ordinal as source_ordinal,
      item_row.section as source_section,
      item_row.display_text as source_text
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = turn_record.role_brain_version_id
    union all
    select
      'company_brain'::text,
      item_row.ordinal,
      item_row.section,
      item_row.display_text
    from app.company_brain_items as item_row
    where turn_record.company_brain_version_id is not null
      and item_row.company_brain_version_id = turn_record.company_brain_version_id
  ) as source_row on true
  where role_row.id = turn_record.role_id
    and company_row.id = turn_record.company_id;
end
$function$;

CREATE OR REPLACE FUNCTION private.complete_sourcing_chat_turn(p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_spec jsonb, p_agent_reply text, p_filters_display_text text, p_criteria_display_text text, p_assumptions jsonb, p_output_json jsonb, p_input_token_count integer, p_output_token_count integer, p_cost_minor integer, p_preview jsonb, p_web_sources jsonb, p_questions jsonb, p_estimate jsonb)
 RETURNS TABLE(outcome text, turn_id uuid, strategy_id uuid, result_version_id uuid, version_number integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  strategy_record app.strategies%rowtype;
  base_spec jsonb;
  is_unchanged boolean;
  target_strategy_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
begin
  if p_job_id is null or p_ai_run_id is null
    or (p_spec is not null and pg_catalog.jsonb_typeof(p_spec) <> 'object')
    or p_agent_reply is null or pg_catalog.btrim(p_agent_reply) = ''
    or pg_catalog.length(p_agent_reply) > 4000
    or (p_spec is not null and (
      p_filters_display_text is null
      or pg_catalog.btrim(p_filters_display_text) = ''
      or pg_catalog.length(p_filters_display_text) > 20000
    ))
    or (p_spec is null and p_filters_display_text is not null)
    or (p_spec is not null and (
      p_criteria_display_text is null
      or pg_catalog.btrim(p_criteria_display_text) = ''
      or pg_catalog.length(p_criteria_display_text) > 20000
    ))
    or (p_spec is null and p_criteria_display_text is not null)
    or p_assumptions is null
    or pg_catalog.jsonb_typeof(p_assumptions) <> 'array'
    or pg_catalog.jsonb_array_length(p_assumptions) > 8
    or pg_catalog.jsonb_typeof(p_output_json) <> 'object'
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
    -- F9 (PRO-259): a preview is never persisted for a question-only turn,
    -- and its own shape is the same bound the column check holds.
    or (p_spec is null and p_preview is not null)
    or (p_preview is not null and (
      pg_catalog.jsonb_typeof(p_preview) <> 'object'
      or not (p_preview ? 'samples')
      or pg_catalog.jsonb_typeof(p_preview -> 'samples') <> 'array'
      or pg_catalog.jsonb_array_length(p_preview -> 'samples') > 5
    ))
    -- F12 (PRO-262): every consulted web source is a code-normalized,
    -- already-safe {url, title} pair -- re-checked here rather than trusted
    -- from the worker, exactly like preview_json above.
    or p_web_sources is null
    or pg_catalog.jsonb_typeof(p_web_sources) <> 'array'
    or pg_catalog.jsonb_array_length(p_web_sources) > 10
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_web_sources) as source_row(value)
      where pg_catalog.jsonb_typeof(source_row.value) <> 'object'
        or (select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(source_row.value)) <> 2
        or not (source_row.value ?& array['url', 'title'])
        or pg_catalog.jsonb_typeof(source_row.value -> 'url') <> 'string'
        or not private.company_brain_source_url_is_safe(
          source_row.value ->> 'url'
        )
        or (
          pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'null'
          and (
            pg_catalog.jsonb_typeof(source_row.value -> 'title') <> 'string'
            or pg_catalog.btrim(source_row.value ->> 'title') = ''
            or pg_catalog.length(source_row.value ->> 'title') > 300
          )
        )
    )
    -- S4 (PRO-304): a question bundle is only ever offered on a null-spec
    -- turn, and an estimate is only ever persisted for one that saved a spec.
    or (p_spec is not null and p_questions is not null)
    or (p_questions is not null and (
      pg_catalog.jsonb_typeof(p_questions) <> 'array'
      or pg_catalog.jsonb_array_length(p_questions) < 1
      or pg_catalog.jsonb_array_length(p_questions) > 3
    ))
    or (p_spec is null and p_estimate is not null)
    or (p_estimate is not null and (
      pg_catalog.jsonb_typeof(p_estimate) <> 'object'
      or pg_catalog.octet_length(
        pg_catalog.convert_to(p_estimate::text, 'UTF8')
      ) > 8000
    ))
  then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
  then
    return query select 'stale'::text, null::uuid, null::uuid, null::uuid,
      null::integer;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = p_job_id
  for update;

  -- S4 (PRO-304): a turn already carrying its own answers to an earlier
  -- bundle may not also present a fresh one -- the table's own mutual-
  -- exclusivity check would refuse the write; refused here first as an
  -- ordinary invalid-input failure rather than a raw constraint violation.
  if p_questions is not null and turn_record.answers_json is not null then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn completion input is invalid.';
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'replayed'::text, turn_record.id,
      turn_record.strategy_id, turn_record.result_version_id,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = turn_record.result_version_id);
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  if turn_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or turn_record.status <> 'processing'
  then
    return query select 'not_found'::text, turn_record.id, null::uuid,
      null::uuid, null::integer;
    return;
  end if;

  -- PRO-326: the thread the turn was requested on. Every turn names one at
  -- request time, so nothing here creates a strategy root any more.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = turn_record.strategy_id
  for update;

  if strategy_record.current_version_id
      is distinct from turn_record.base_version_id
  then
    update app.job_runs as job_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', claim_token = null,
      lease_expires_at = null
    where job_row.id = job_record.id;
    update app.ai_runs as ai_row set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'sourcing_chat_base_stale', error_detail = null
    where ai_row.id = p_ai_run_id;
    update app.sourcing_chat_turns as turn_row set status = 'failed',
      error_code = 'sourcing_chat_base_stale',
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;
    return query select 'stale'::text, turn_record.id, strategy_record.id,
      null::uuid, null::integer;
    return;
  end if;

  select version_row.filters_json into base_spec
  from app.strategy_versions as version_row
  where version_row.id = turn_record.base_version_id;

  -- A clarifying question (`p_spec is null`) is a valid answer that changes
  -- nothing, and is valid even with no base version on a blank thread.
  is_unchanged := p_spec is null
    or (turn_record.base_version_id is not null and base_spec = p_spec);

  if is_unchanged then
    update app.ai_runs as ai_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      output_json = p_output_json,
      output_schema_version = 5,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      cost_minor = p_cost_minor
    where ai_row.id = p_ai_run_id;

    update app.job_runs as job_row
    set status = 'succeeded'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null, claim_token = null, lease_expires_at = null
    where job_row.id = job_record.id;

    update app.sourcing_chat_turns as turn_row
    set status = 'succeeded',
      agent_reply = p_agent_reply,
      assumptions_json = p_assumptions,
      preview_json = p_preview,
      web_sources_json = p_web_sources,
      questions_json = p_questions,
      estimate_json = p_estimate,
      completed_at = pg_catalog.transaction_timestamp(),
      lock_version = turn_row.lock_version + 1,
      updated_at = pg_catalog.transaction_timestamp()
    where turn_row.id = turn_record.id;

    return query select 'unchanged'::text, turn_record.id,
      strategy_record.id, null::uuid,
      (select version_row.version_number
        from app.strategy_versions as version_row
        where version_row.id = strategy_record.current_version_id);
    return;
  end if;

  target_strategy_id := strategy_record.id;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = target_strategy_id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    ai_run_id, created_by_member_id
  ) values (
    new_version_id,
    target_strategy_id,
    new_version_number,
    turn_record.base_version_id,
    'prompt_generated'::app.strategy_version_source,
    turn_record.role_brain_version_id,
    turn_record.company_brain_version_id,
    p_spec,
    p_filters_display_text,
    p_criteria_display_text,
    turn_record.member_message,
    p_ai_run_id,
    turn_record.created_by_member_id
  );

  update app.strategies as strategy_row
  set
    current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = target_strategy_id;

  update app.ai_runs as ai_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    output_json = p_output_json,
    output_schema_version = 5,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    cost_minor = p_cost_minor
  where ai_row.id = p_ai_run_id;

  update app.job_runs as job_row
  set status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null, claim_token = null, lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'strategyId', target_strategy_id,
      'versionId', new_version_id,
      'versionNumber', new_version_number
    )
  where job_row.id = job_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = 'succeeded',
    agent_reply = p_agent_reply,
    assumptions_json = p_assumptions,
    preview_json = p_preview,
    web_sources_json = p_web_sources,
    questions_json = p_questions,
    estimate_json = p_estimate,
    result_version_id = new_version_id,
    completed_at = pg_catalog.transaction_timestamp(),
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  -- The spec is client-confidential; the audit records that a version exists
  -- and never what it filters for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_completed',
    'strategy_version',
    new_version_id,
    'system'::app.actor_kind,
    null,
    turn_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', turn_record.base_version_id
    ),
    pg_catalog.jsonb_build_object(
      'turnId', turn_record.id,
      'strategyId', target_strategy_id,
      'versionNumber', new_version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'completed'::text, turn_record.id, target_strategy_id,
    new_version_id, new_version_number;
end
$function$;

CREATE OR REPLACE FUNCTION private.request_sourcing_chat_turn(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_message text, p_idempotency_key text, p_correlation_id uuid, p_question_turn_id uuid, p_answers jsonb, p_strategy_id uuid)
 RETURNS TABLE(outcome text, turn_id uuid, job_id uuid, ai_run_id uuid, outbox_event_id uuid, strategy_id uuid, role_id uuid, company_id uuid, was_replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  role_brain_version_id uuid;
  role_brain_checksum text;
  company_brain_version_id uuid;
  company_brain_checksum text;
  request_hash text;
  new_turn_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_ai_run_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  -- S4 (PRO-304): resolving an answer to a previous question bundle.
  question_turn_record app.sourcing_chat_turns%rowtype;
  newest_turn_id uuid;
  question_count integer;
  resolved_answers jsonb;
  composed_message text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_question_turn_id is null) <> (p_answers is null)
    or (p_message is not null and pg_catalog.length(p_message) > 4000)
    or (
      p_question_turn_id is null
      and (p_message is null or pg_catalog.btrim(p_message) = '')
    )
    or (
      p_answers is not null
      and (
        pg_catalog.jsonb_typeof(p_answers) <> 'array'
        or pg_catalog.jsonb_array_length(p_answers) < 1
        or pg_catalog.jsonb_array_length(p_answers) > 3
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where pg_catalog.jsonb_typeof(answer_row.value) <> 'object'
            or (
              select pg_catalog.count(*)
              from pg_catalog.jsonb_object_keys(answer_row.value)
            ) <> 2
            or not (answer_row.value ?& array['questionId', 'optionId'])
        )
      )
    )
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, role_record.company_id,
      false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  -- PRO-326: a turn belongs to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrappers on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- Re-checked here rather than trusted from the chat's own lock, following
  -- `save_sourcing_strategy_edit`: approval fails closed at the door. The
  -- content checksum travels with the version id so the completed turn's
  -- `ai_run_sources` row records exactly what the agent was asked against.
  select brain_row.current_version_id, version_row.content_checksum
  into role_brain_version_id, role_brain_checksum
  from app.role_brains as brain_row
  join app.role_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.role_id = role_record.id
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share of brain_row, version_row;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  -- Carried when present; a Company still being researched is not a refusal
  -- here the way it is for campaign copy, because neither this door nor the
  -- agent it feeds requires it before answering.
  select brain_row.current_version_id, version_row.content_checksum
  into company_brain_version_id, company_brain_checksum
  from app.company_brains as brain_row
  join app.company_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.company_id = company_record.id;

  -- S4 (PRO-304): an answer to a question bundle must name the thread's exact
  -- newest turn, that turn must have actually asked something and succeeded,
  -- and every one of its questions must be answered exactly once with one of
  -- its own options -- checked before the prompt/idempotency doors below,
  -- since a stale or malformed answer is refused the same way regardless of
  -- prompt availability.
  if p_question_turn_id is not null then
    select turn_row.* into question_turn_record
    from app.sourcing_chat_turns as turn_row
    where turn_row.id = p_question_turn_id
      and turn_row.strategy_id = strategy_record.id
    for share;

    select newest_row.id into newest_turn_id
    from app.sourcing_chat_turns as newest_row
    where newest_row.strategy_id = strategy_record.id
    order by newest_row.created_at desc, newest_row.id desc
    limit 1;

    if question_turn_record.id is null
      or question_turn_record.status <> 'succeeded'
      or question_turn_record.questions_json is null
      or newest_turn_id is distinct from question_turn_record.id
    then
      return query select 'question_turn_stale'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    question_count := pg_catalog.jsonb_array_length(
      question_turn_record.questions_json
    );

    -- Every answer names a real question; every question is named exactly
    -- once; every named option belongs to its own question.
    if pg_catalog.jsonb_array_length(p_answers) <> question_count
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
        )
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(
          question_turn_record.questions_json
        ) as question_row(value)
        where (
          select pg_catalog.count(*)
          from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
          where answer_row.value ->> 'questionId' = question_row.value ->> 'id'
        ) <> 1
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
        where not exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            question_turn_record.questions_json
          ) as question_row(value),
          pg_catalog.jsonb_array_elements(
            question_row.value -> 'options'
          ) as option_row(value)
          where question_row.value ->> 'id' = answer_row.value ->> 'questionId'
            and option_row.value ->> 'id' = answer_row.value ->> 'optionId'
        )
      )
    then
      return query select 'answers_invalid'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
        false;
      return;
    end if;

    select
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'questionId', question_row.value ->> 'id',
          'prompt', question_row.value ->> 'prompt',
          'optionId', answer_row.value ->> 'optionId',
          'label', option_row.value ->> 'label'
        )
        order by question_row.ordinality
      ),
      pg_catalog.string_agg(
        pg_catalog.format(
          '%s: %s', question_row.value ->> 'prompt', option_row.value ->> 'label'
        ),
        E'\n'
        order by question_row.ordinality
      )
    into resolved_answers, composed_message
    from pg_catalog.jsonb_array_elements(question_turn_record.questions_json)
      with ordinality as question_row(value, ordinality)
    join pg_catalog.jsonb_array_elements(p_answers) as answer_row(value)
      on answer_row.value ->> 'questionId' = question_row.value ->> 'id'
    join pg_catalog.jsonb_array_elements(
      question_row.value -> 'options'
    ) as option_row(value)
      on option_row.value ->> 'id' = answer_row.value ->> 'optionId';

    if p_message is null or pg_catalog.btrim(p_message) = '' then
      p_message := composed_message;
    end if;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'sourcing_chat_turn'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;

  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'strategyId', strategy_record.id,
          'message', p_message,
          'roleBrainVersionId', role_brain_version_id,
          'companyBrainVersionId', company_brain_version_id,
          'promptVersionId', prompt_record.id
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_chat_turn:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_chat_turn:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, role_record.id, company_record.id,
      false;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'aiRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      (idempotency_record.response_json ->> 'strategyId')::uuid,
      role_record.id,
      company_record.id,
      true;
    return;
  end if;

  -- The thread's row lock is the one a run request, an edit and an approval
  -- take, so a turn is requested against a settled thread. The archived check
  -- repeats under the lock: an archive that committed while this request
  -- waited has to win.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
  for update;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- One turn per thread at a time. A live claim, or a queued job younger than
  -- one lease horizon, is in flight; an older one is dead-lettered by the
  -- helper so it cannot hold the thread's slot forever.
  if private.recover_sourcing_chat_turn_slot(strategy_record.id) then
    return query select 'turn_in_flight'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, strategy_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json
  ) values (
    new_ai_run_id,
    'sourcing_chat_turn',
    prompt_record.id,
    prompt_record.provider,
    prompt_record.model_default,
    'pending'::app.work_status,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'roleBrainVersionId', role_brain_version_id,
      'companyBrainVersionId', company_brain_version_id,
      'promptVersionId', prompt_record.id,
      'schemaVersion', 5
    )
  );

  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  )
  values (
    new_ai_run_id, 0, 'role_brain_version', role_brain_version_id,
    role_brain_checksum, 'role_brain_version'
  );

  if company_brain_version_id is not null then
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
    ) values (
      new_ai_run_id, 1, 'company_brain_version', company_brain_version_id,
      company_brain_checksum, 'company_brain_version'
    );
  end if;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id,
    'respond-sourcing-chat-v1',
    'interactive',
    'sourcing_chat_turn',
    new_turn_id,
    'pending'::app.work_status,
    1,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'turnId', new_turn_id,
      'aiRunId', new_ai_run_id,
      'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_chat_turns (
    id, role_id, company_id, strategy_id, member_message, status,
    progress_label, base_version_id, ai_run_id, job_run_id,
    role_brain_version_id, company_brain_version_id, correlation_id,
    created_by_member_id, answers_json
  ) values (
    new_turn_id,
    role_record.id,
    company_record.id,
    strategy_record.id,
    p_message,
    'pending',
    'queued',
    strategy_record.current_version_id,
    new_ai_run_id,
    new_job_id,
    role_brain_version_id,
    company_brain_version_id,
    p_correlation_id,
    p_actor_member_id,
    resolved_answers
  );

  -- The first message names a blank thread, once. A renamed thread is never
  -- null again, so a later message cannot overwrite the name. Deliberately no
  -- lock_version bump: no strategy content changed.
  update app.strategies as strategy_row
  set title = private.derive_sourcing_chat_thread_title(p_message),
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
    and strategy_row.title is null;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id,
    'sourcing_chat_turn',
    new_turn_id,
    'provena/sourcing-chat.turn.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-chat.turn.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  -- The message is a client-confidential search request; the audit records
  -- that a turn exists and never the words the Member typed or answered.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_requested',
    'sourcing_chat_turn',
    new_turn_id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set
    status = 'completed',
    resource_type = 'sourcing_chat_turn',
    resource_id = new_turn_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id,
      'aiRunId', new_ai_run_id,
      'outboxEventId', new_outbox_id,
      'strategyId', strategy_record.id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_turn_id, new_job_id, new_ai_run_id,
    new_outbox_id, strategy_record.id, role_record.id, company_record.id,
    false;
end
$function$;
CREATE OR REPLACE FUNCTION private.save_sourcing_strategy_edit(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_expected_lock_version bigint, p_expected_current_version_id uuid, p_spec jsonb, p_filters_display_text text, p_criteria_display_text text, p_change_reason text, p_idempotency_key text, p_correlation_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, strategy_id uuid, version_id uuid, version_number integer, lock_version bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_hash text;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  updated_lock_version bigint;
  role_brain_version uuid;
  company_brain_version uuid;
  filter_count integer;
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

  -- The shape backstop. `sourcingSearchSpecSchema` is the authority on the
  -- spec's content; this refuses a request this door cannot describe before
  -- it is trusted to compute a hash or hold a lock.
  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or p_spec is null
    or pg_catalog.jsonb_typeof(p_spec) <> 'object'
    or pg_catalog.jsonb_typeof(p_spec -> 'filters') <> 'array'
    or pg_catalog.jsonb_typeof(p_spec -> 'ranking') <> 'array'
    or pg_catalog.jsonb_typeof(p_spec -> 'sort') <> 'string'
    or p_filters_display_text is null
    or pg_catalog.btrim(p_filters_display_text) = ''
    or pg_catalog.length(p_filters_display_text) > 20000
    or p_criteria_display_text is null
    or pg_catalog.btrim(p_criteria_display_text) = ''
    or pg_catalog.length(p_criteria_display_text) > 20000
    or p_change_reason is null
    or pg_catalog.btrim(p_change_reason) = ''
    or pg_catalog.length(p_change_reason) > 2000
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- PRO-326: an edit belongs to one thread; a caller that cannot name exactly
  -- one is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint;
    return;
  end if;

  -- Re-checked here rather than trusted from the tab's lock, following
  -- `save_campaign_sequence`: a lock on a tab is a screen, and approval fails
  -- closed at the door.
  select brain_row.current_version_id into role_brain_version
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version
  from app.company_brains as brain_row
  where brain_row.company_id = role_record.company_id;

  request_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        p_role_id::text || ':' || p_strategy_id::text || ':' || p_spec::text,
        'UTF8'
      )
    ),
    'hex'
  );

  -- A retry of an edit that already landed answers with the version it wrote,
  -- following `save_campaign_sequence`'s replay rather than comparing the
  -- request hash: the key is generated fresh per command, never reused for a
  -- different one.
  select existing_record.* into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'sourcing.strategy_edit'
    and existing_record.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null then
    return query
    select
      'replayed'::text,
      (idempotency_record.response_json ->> 'strategyId')::uuid,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      (idempotency_record.response_json ->> 'lockVersion')::bigint;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id
  for update;

  -- Repeated under the lock: an archive that committed while this edit waited
  -- has to win.
  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint;
    return;
  end if;

  -- A human edit needs a base version, so a blank thread has nothing here to
  -- CAS against.
  if strategy_record.current_version_id is null then
    return query select 'conflict'::text, strategy_record.id, null::uuid,
      null::integer, strategy_record.lock_version;
    return;
  end if;

  if strategy_record.current_version_id
      is distinct from p_expected_current_version_id
    or (p_expected_lock_version is not null
      and strategy_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, strategy_record.id, null::uuid,
      null::integer, strategy_record.lock_version;
    return;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.strategy_versions as version_row
  where version_row.strategy_id = strategy_record.id;

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, change_reason,
    created_by_member_id
  )
  values (
    new_version_id,
    strategy_record.id,
    new_version_number,
    strategy_record.current_version_id,
    'human_edit'::app.strategy_version_source,
    role_brain_version,
    company_brain_version,
    p_spec,
    p_filters_display_text,
    p_criteria_display_text,
    p_change_reason,
    p_actor_member_id
  );

  -- Approval withdraws by arithmetic: `latest_approved_version_id` is left
  -- alone, so it stops equalling the new current pointer.
  update app.strategies as strategy_row
  set
    current_version_id = new_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version into updated_lock_version;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  )
  values (
    'sourcing.strategy_edit',
    p_idempotency_key,
    request_hash,
    'completed',
    'strategy_version',
    new_version_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'versionNumber', new_version_number,
      'lockVersion', updated_lock_version
    ),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + '30 days'::interval
  );

  select pg_catalog.jsonb_array_length(p_spec -> 'filters') into filter_count;

  -- The strategy is client-confidential, so the audit records that a version
  -- exists and never what it filters for.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'sourcing.strategy_edited', 'strategy_version', new_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', strategy_record.current_version_id
    ),
    pg_catalog.jsonb_build_object(
      'versionNumber', new_version_number,
      'filterCount', filter_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'saved'::text, strategy_record.id, new_version_id,
    new_version_number, updated_lock_version;
end
$function$;

CREATE OR REPLACE FUNCTION private.save_sourcing_checklist_tuning(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_expected_lock_version bigint, p_expected_current_version_id uuid, p_spec jsonb, p_filters_display_text text, p_criteria_display_text text, p_change_reason text, p_idempotency_key text, p_correlation_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, strategy_id uuid, version_id uuid, version_number integer, lock_version bigint, rescore_run_id uuid, rescore_job_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  blocking_strategy_id uuid;
  would_rescore boolean := false;
  request_hash text;
  active_run_id uuid;
  edit_outcome text;
  edit_strategy_id uuid;
  edit_version_id uuid;
  edit_version_number integer;
  edit_lock_version bigint;
  newest_completed_run app.sourcing_runs%rowtype;
  newest_run_spec_kind text;
  rescore_result record;
  computed_rescore_run_id uuid;
  computed_rescore_job_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  -- PRO-326: the rescore this edit may request is a crust_search run, and
  -- every path that creates one serializes on the Role row.
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      null::uuid, null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', p_role_id,
          'strategyId', p_strategy_id,
          'expectedLockVersion', p_expected_lock_version::text,
          'expectedCurrentVersionId', p_expected_current_version_id,
          'spec', p_spec,
          'changeReason', p_change_reason
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing.checklist_tuning:' || p_role_id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::integer, null::bigint, null::uuid, null::uuid;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select 'replayed'::text, strategy_record.id,
        (idempotency_record.response_json ->> 'versionId')::uuid,
        null::integer, null::bigint,
        (idempotency_record.response_json ->> 'rescoreRunId')::uuid,
        (idempotency_record.response_json ->> 'rescoreJobId')::uuid;
      return;
    end if;
  end if;

  -- Whether the edit would request a rescore: the thread's newest completed
  -- run is a checklist lineage.
  select run_row.* into newest_completed_run
  from app.sourcing_runs as run_row
  where run_row.strategy_id = strategy_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status = 'completed'::app.run_status
  order by run_row.run_number desc
  limit 1;

  if newest_completed_run.id is not null then
    select version_row.filters_json ->> 'kind' into newest_run_spec_kind
    from app.strategy_versions as version_row
    where version_row.id = newest_completed_run.strategy_version_id;
    would_rescore := newest_run_spec_kind = 'checklist';
  end if;

  -- S5a (PRO-303) owner decision 4: refuse run_active before writing
  -- anything -- no version is saved while a search is in flight. PRO-326: the
  -- thread's own search in flight refuses it, and so does any search open on
  -- the Role when the edit would request a rescore, because a rescore is a
  -- crust_search run and the Role holds one active search at a time.
  select run_row.id, run_row.strategy_id
  into active_run_id, blocking_strategy_id
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
    and (
      would_rescore
      or (
        run_row.strategy_id = strategy_record.id
        and private.sourcing_run_in_flight(run_row.id)
      )
    )
  order by run_row.run_number desc
  limit 1
  for share of run_row;

  if active_run_id is not null then
    return query select 'run_active'::text, blocking_strategy_id, null::uuid,
      null::integer, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing.checklist_tuning:' || p_role_id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select * into edit_outcome, edit_strategy_id, edit_version_id,
    edit_version_number, edit_lock_version
  from private.save_sourcing_strategy_edit(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_spec,
    p_filters_display_text, p_criteria_display_text, p_change_reason,
    'sourcing.checklist_tuning:' || p_idempotency_key, p_correlation_id,
    p_strategy_id
  );

  if edit_outcome <> 'saved' then
    delete from app.idempotency_records
    where scope = 'sourcing.checklist_tuning:' || p_role_id::text
      and idempotency_key = p_idempotency_key;
    return query select edit_outcome, edit_strategy_id, edit_version_id,
      edit_version_number, edit_lock_version, null::uuid, null::uuid;
    return;
  end if;

  if would_rescore then
    select * into rescore_result
    from private.request_sourcing_checklist_rescore(
      p_actor_member_id, p_role_id, role_record.company_id,
      newest_completed_run.id, edit_version_id, p_correlation_id
    );
    computed_rescore_run_id := rescore_result.run_id;
    computed_rescore_job_id := rescore_result.job_id;
  end if;

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'strategy_version',
    resource_id = edit_version_id,
    response_json = pg_catalog.jsonb_build_object(
      'versionId', edit_version_id,
      'rescoreRunId', computed_rescore_run_id,
      'rescoreJobId', computed_rescore_job_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.scope = 'sourcing.checklist_tuning:' || p_role_id::text
    and record_row.idempotency_key = p_idempotency_key;

  return query select 'saved'::text, edit_strategy_id, edit_version_id,
    edit_version_number, edit_lock_version, computed_rescore_run_id,
    computed_rescore_job_id;
end
$function$;

CREATE OR REPLACE FUNCTION private.set_sourcing_strategy_approval(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_expected_lock_version bigint, p_expected_current_version_id uuid, p_approved boolean, p_correlation_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, strategy_id uuid, lock_version bigint, latest_approved_version_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  role_brain_version uuid;
  current_filter_count integer;
  updated_lock_version bigint;
  updated_pointer uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  if p_approved is null or p_correlation_id is null
    or p_expected_current_version_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  -- PRO-326: an approval belongs to one thread; a caller that cannot name
  -- exactly one is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::bigint,
      null::uuid;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  -- Re-checked at the door rather than trusted from the tab's lock, following
  -- `save_sourcing_strategy_edit`. Withdraw is the fail-safe direction and is
  -- never gated on the Brain.
  if p_approved then
    select brain_row.current_version_id into role_brain_version
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.current_version_id is not null
      and brain_row.latest_approved_version_id = brain_row.current_version_id
    for share;

    if role_brain_version is null then
      return query select 'role_brain_not_approved'::text, null::uuid,
        null::bigint, null::uuid;
      return;
    end if;
  end if;

  -- Lock order stays role_brains then strategies, matching
  -- `save_sourcing_strategy_edit`.
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = p_role_id
  for update;

  -- Repeated under the lock: an archive that committed while this approval
  -- waited has to win.
  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if strategy_record.current_version_id
      is distinct from p_expected_current_version_id
    or (p_expected_lock_version is not null
      and strategy_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if p_approved then
    select pg_catalog.jsonb_array_length(version_row.filters_json -> 'filters')
    into current_filter_count
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;

    if coalesce(current_filter_count, 0) = 0 then
      return query select 'strategy_empty'::text, strategy_record.id,
        strategy_record.lock_version,
        strategy_record.latest_approved_version_id;
      return;
    end if;
  end if;

  -- Undo is refused while a search runs against this thread. This is the
  -- command's own policy: nothing in the schema prevents it, and the run
  -- request must take this same `app.strategies` row lock to serialize
  -- against it rather than racing this check. PRO-326: another thread's
  -- search does not block it.
  if not p_approved and exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.strategy_id = strategy_record.id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
  ) then
    return query select 'run_active'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  -- Approving a version that is already the approved one, or withdrawing when
  -- the current version is not the approved one, changes nothing: the second
  -- case already reads as withdrawn by arithmetic, so there is no pointer to
  -- clear and no ledger row to write.
  if p_approved
    and strategy_record.latest_approved_version_id
      = strategy_record.current_version_id
  then
    return query select 'approved'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if not p_approved
    and strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'withdrawn'::text, strategy_record.id,
      strategy_record.lock_version, strategy_record.latest_approved_version_id;
    return;
  end if;

  if p_approved then
    -- Re-approving a version already attested (after an intervening withdraw)
    -- keeps the first ledger row rather than writing a second one: the row is
    -- immutable product history, and the pointer -- not the row -- is what
    -- moves.
    insert into app.strategy_approvals (
      id, strategy_version_id, approved_by_member_id, approved_at
    )
    values (
      pg_catalog.gen_random_uuid(), strategy_record.current_version_id,
      p_actor_member_id, pg_catalog.transaction_timestamp()
    )
    on conflict (strategy_version_id) do nothing;
  end if;

  update app.strategies as strategy_row
  set
    latest_approved_version_id = case
      when p_approved then strategy_record.current_version_id
    end,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id
  returning strategy_row.lock_version, strategy_row.latest_approved_version_id
    into updated_lock_version, updated_pointer;

  -- The audit records which version was attested or withdrawn and never the
  -- filters or ranking inside it, which is client-confidential.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    case
      when p_approved then 'sourcing.strategy_approved'
      else 'sourcing.strategy_approval_withdrawn'
    end,
    'strategy_version', strategy_record.current_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'latestApprovedVersionId', strategy_record.latest_approved_version_id
    ),
    pg_catalog.jsonb_build_object('latestApprovedVersionId', updated_pointer),
    pg_catalog.transaction_timestamp()
  );

  return query select
    case when p_approved then 'approved' else 'withdrawn' end::text,
    strategy_record.id, updated_lock_version, updated_pointer;
end
$function$;
CREATE OR REPLACE FUNCTION private.request_sourcing_run_unchecked(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_version_id uuid, p_lock_version bigint, p_batch_size integer, p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid, p_requested_match_count integer, p_credit_cap_milli bigint, p_parent_run_id uuid, p_pool_as_of_date date, p_strategy_id uuid)
 RETURNS TABLE(outcome text, run_id uuid, job_id uuid, run_number integer, role_id uuid, company_id uuid, was_replayed boolean, outbox_event_id uuid, blocking_strategy_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_version_id uuid;
  company_brain_version_id uuid;
  idempotency_record app.idempotency_records%rowtype;
  strategy_record app.strategies%rowtype;
  active_run_id uuid;
  active_run_status app.run_status;
  active_run_job_id uuid;
  active_job_status app.work_status;
  active_job_lease_expires_at timestamptz;
  active_job_last_seen_at timestamptz;
  evaluation_job_id uuid;
  evaluation_job_status app.work_status;
  evaluation_job_last_seen_at timestamptz;
  request_hash text;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  current_version_id_for_kind uuid;
  spec_kind text;
  is_checklist boolean;
  job_type_value text;
  event_type_value text;
  event_key_prefix text;
  newest_crust_run app.sourcing_runs%rowtype;
  paged_ancestor app.sourcing_runs%rowtype;
  stored_pool_as_of_date date;
  stored_lineage_root uuid;
  carried_cursor_json jsonb;
  carried_count_value integer;
  carried_pass_counts_value jsonb;
  active_run_strategy_id uuid;
  violated_constraint text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  if p_role_id is null
    or p_version_id is null
    or p_batch_size is null
    or p_batch_size not in (100, 200, 300, 400, 500)
    or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query) <> 'object')
    or (p_requested_match_count is not null
      and p_requested_match_count not in (25, 50, 100, 200))
    or (p_credit_cap_milli is not null
      and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  -- The freshness window only means anything for a fresh pool: a
  -- continuation always inherits its parent's own pinned date below,
  -- however old that date has become.
  if p_parent_run_id is null
    and p_pool_as_of_date not between (current_date - 1) and (current_date + 1)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
  -- PRO-326: one active search per Role across threads. Every path that
  -- creates a crust_search run takes this lock before it reads the active
  -- run, so two threads' requests serialize here instead of racing the insert.
  for no key update of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::uuid, null::uuid, false, null::uuid, null::uuid;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::integer, role_record.id, role_record.company_id, false,
      null::uuid, null::uuid;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  -- PRO-326: a run belongs to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrappers on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null then
    return query select 'thread_required'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
    and strategy_row.role_id = role_record.id;

  if strategy_record.id is null then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  select brain_row.current_version_id into role_brain_version_id
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
    and brain_row.current_version_id is not null
    and brain_row.latest_approved_version_id = brain_row.current_version_id
  for share;

  if role_brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid, null::uuid;
    return;
  end if;

  select brain_row.current_version_id into company_brain_version_id
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;

  current_version_id_for_kind := strategy_record.current_version_id;

  if current_version_id_for_kind is not null then
    select version_row.filters_json ->> 'kind' into spec_kind
    from app.strategy_versions as version_row
    where version_row.id = current_version_id_for_kind;
  end if;

  is_checklist := spec_kind = 'checklist';

  if p_parent_run_id is not null and not is_checklist then
    return query select 'continuation_unavailable'::text, null::uuid,
      null::uuid, null::integer, role_record.id, company_record.id, false,
      null::uuid, null::uuid;
    return;
  end if;

  if is_checklist
    and (p_requested_match_count is null or p_credit_cap_milli is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if not is_checklist
    and (p_requested_match_count is not null or p_credit_cap_milli is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'strategyId', strategy_record.id,
          'versionId', p_version_id,
          'batchSize', p_batch_size,
          'providerQuery', p_provider_query,
          'requestedMatchCount', p_requested_match_count,
          'creditCapMilli', p_credit_cap_milli,
          'parentRunId', p_parent_run_id,
          'poolAsOfDate', p_pool_as_of_date
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'sourcing_run:' || role_record.id::text,
    p_idempotency_key,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_run:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query
    select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'runNumber')::integer,
      role_record.id,
      company_record.id,
      true,
      null::uuid, null::uuid;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = p_strategy_id
  for update;

  -- Repeated under the lock: an archive that committed while this request
  -- waited has to win.
  if strategy_record.archived_at is not null then
    return query select 'thread_archived'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      null::uuid;
    return;
  end if;

  if strategy_record.latest_approved_version_id is null
    or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
  then
    return query select 'not_approved'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if strategy_record.current_version_id is distinct from p_version_id
    or (p_lock_version is not null
      and strategy_record.lock_version <> p_lock_version)
  then
    return query select 'conflict'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
    return;
  end if;

  if p_parent_run_id is not null then
    select run_row.* into newest_crust_run
    from app.sourcing_runs as run_row
    where run_row.strategy_id = strategy_record.id
      and run_row.source = 'crust_search'::app.run_source
    order by run_row.run_number desc
    limit 1
    for update;

    if newest_crust_run.id is distinct from p_parent_run_id
      or newest_crust_run.status is distinct from 'completed'::app.run_status
      or newest_crust_run.strategy_version_id is distinct from p_version_id
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    select run_row.* into paged_ancestor
    from app.sourcing_runs as run_row
    where coalesce(run_row.lineage_root_run_id, run_row.id)
        = coalesce(newest_crust_run.lineage_root_run_id, newest_crust_run.id)
      and run_row.page_size is not null
    order by run_row.run_number desc
    limit 1;

    if paged_ancestor.id is null
      or paged_ancestor.stop_reason not in ('target_reached', 'credit_cap', 'page_cap')
      or newest_crust_run.provider_cursor_json ->> 'cursor' is null
      or newest_crust_run.provider_cursor_json ->> 'state'
        is distinct from 'more_available'
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    if p_provider_query is distinct from paged_ancestor.provider_query_json then
      return query select 'pool_changed'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, null::uuid;
      return;
    end if;

    stored_pool_as_of_date := coalesce(
      newest_crust_run.pool_as_of_date, p_pool_as_of_date
    );
    stored_lineage_root := coalesce(
      newest_crust_run.lineage_root_run_id, newest_crust_run.id
    );
    carried_cursor_json := newest_crust_run.provider_cursor_json;

    select pg_catalog.count(*)::integer into carried_count_value
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = newest_crust_run.id;

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', merged.requirement_id, 'passedCount', merged.total
        )
      ),
      '[]'::jsonb
    ) into carried_pass_counts_value
    from (
      select combined.element ->> 'id' as requirement_id,
        pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
      from (
        select pg_catalog.jsonb_array_elements(
          coalesce(
            newest_crust_run.carried_requirement_pass_counts_json, '[]'::jsonb
          )
        ) as element
        union all
        select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
        from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = newest_crust_run.id
          and page_row.status = 'persisted'
      ) as combined
      group by combined.element ->> 'id'
    ) as merged;
  else
    stored_pool_as_of_date := p_pool_as_of_date;
    stored_lineage_root := null;
    carried_cursor_json := null;
    carried_count_value := null;
    carried_pass_counts_value := null;
  end if;

  select run_row.id, run_row.status, run_row.job_run_id, job_row.status,
    job_row.lease_expires_at, coalesce(job_row.heartbeat_at, job_row.created_at),
    run_row.strategy_id
  into active_run_id, active_run_status, active_run_job_id, active_job_status,
    active_job_lease_expires_at, active_job_last_seen_at,
    active_run_strategy_id
  from app.sourcing_runs as run_row
  join app.job_runs as job_row on job_row.id = run_row.job_run_id
  where run_row.role_id = role_record.id
    and run_row.source = 'crust_search'::app.run_source
    and run_row.status in (
      'queued'::app.run_status, 'running'::app.run_status,
      'evaluating'::app.run_status, 'partially_completed'::app.run_status
    )
  for update of run_row, job_row;

  if active_run_id is not null and active_run_status = 'evaluating'::app.run_status
  then
    select job_row.id, job_row.status,
      coalesce(job_row.heartbeat_at, job_row.created_at)
    into evaluation_job_id, evaluation_job_status, evaluation_job_last_seen_at
    from app.job_runs as job_row
    where job_row.job_type = 'evaluate-sourcing-run-v1'
      and job_row.subject_id = active_run_id
    order by job_row.attempt_number desc,job_row.created_at desc,job_row.id desc
    limit 1 for update;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
      and evaluation_job_last_seen_at
        > pg_catalog.transaction_timestamp() - interval '180 seconds'
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, active_run_strategy_id;
      return;
    end if;

    if evaluation_job_id is not null
      and evaluation_job_status in (
        'pending'::app.work_status, 'processing'::app.work_status
      )
    then
      perform private.finalize_sourcing_run_evaluation(evaluation_job_id);
    end if;
    if exists (select 1 from app.sourcing_runs live_run where live_run.id=active_run_id
      and live_run.status='evaluating'::app.run_status) then
      return query select 'run_active'::text,null::uuid,null::uuid,
        null::integer,role_record.id,company_record.id,false,null::uuid, active_run_strategy_id;
      return;
    end if;
  elsif active_run_id is not null then
    if (active_job_status = 'processing'::app.work_status
        and active_job_lease_expires_at is not null
        and active_job_lease_expires_at > pg_catalog.transaction_timestamp())
      or (active_job_status = 'pending'::app.work_status
        and active_job_last_seen_at
          > pg_catalog.transaction_timestamp() - interval '180 seconds')
    then
      return query select 'run_active'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid, active_run_strategy_id;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'failed'::app.work_status,
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'workflow_retries_exhausted',
      claim_token = null,
      lease_expires_at = null
    where job_row.id = active_run_job_id;

    update app.sourcing_runs as run_row
    set status = 'failed'::app.run_status,
      completed_at = pg_catalog.transaction_timestamp(),
      failure_code = 'workflow_retries_exhausted'
    where run_row.id = active_run_id;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = role_record.id;

  if is_checklist then
    job_type_value := 'execute-sourcing-scan-v1';
    event_type_value := 'provena/sourcing-scan.requested.v1';
    event_key_prefix := 'sourcing-scan.requested.v1:';
  else
    job_type_value := 'execute-sourcing-run-v1';
    event_type_value := 'provena/sourcing-run.requested.v1';
    event_key_prefix := 'sourcing-run.requested.v1:';
  end if;

  -- The Role lock above makes the one-active-search index unreachable here;
  -- the handler is the backstop for a writer that bypassed the lock, answering
  -- the same closed outcome instead of a raw constraint error.
  begin
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, job_type_value, 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', role_record.id,
      'companyId', company_record.id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, strategy_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, provider_cursor_json, requested_by_member_id,
    job_run_id, correlation_id, requested_match_count, page_size,
    credit_cap_milli, parent_run_id, lineage_kind, lineage_root_run_id,
    pool_as_of_date, carried_result_count, carried_requirement_pass_counts_json
  ) values (
    new_run_id, role_record.id, strategy_record.id, next_run_number,
    'crust_search'::app.run_source,
    p_version_id, role_brain_version_id, company_brain_version_id,
    case when is_checklist then 100 else p_batch_size end,
    'queued'::app.run_status, p_provider_query, carried_cursor_json,
    p_actor_member_id, new_job_id, p_correlation_id,
    p_requested_match_count,
    case when is_checklist then 100 else null end,
    p_credit_cap_milli, p_parent_run_id,
    case when p_parent_run_id is not null then 'continuation' else null end,
    stored_lineage_root, stored_pool_as_of_date, carried_count_value,
    carried_pass_counts_value
  );
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'sourcing_runs_one_active_crust_idx' then
      raise;
    end if;
    select run_row.strategy_id into active_run_strategy_id
    from app.sourcing_runs as run_row
    where run_row.role_id = role_record.id
      and run_row.source = 'crust_search'::app.run_source
      and run_row.status in (
        'queued'::app.run_status, 'running'::app.run_status,
        'evaluating'::app.run_status, 'partially_completed'::app.run_status
      )
    limit 1;
    return query select 'run_active'::text, null::uuid, null::uuid,
      null::integer, role_record.id, company_record.id, false, null::uuid,
      active_run_strategy_id;
    return;
  end;

  if p_parent_run_id is not null then
    insert into app.sourcing_run_results (
      id, sourcing_run_id, role_id, strategy_version_id, person_id,
      candidacy_id, profile_snapshot_id, provider_rank, is_net_new,
      eligibility, exclusion_reason, review_disposition,
      contact_safety_check_id, created_at, match_score,
      match_rank, signal_scores_json, band, carried_from_result_id
    )
    select
      pg_catalog.gen_random_uuid(), new_run_id, parent_row.role_id,
      parent_row.strategy_version_id, parent_row.person_id,
      parent_row.candidacy_id, parent_row.profile_snapshot_id,
      -- Offset out of the child's own page range: persist_sourcing_run_chunk
      -- skips any (sourcing_run_id, provider_rank) that already exists, and a
      -- scan page never ranks past 10 x 100, so an unshifted carried rank
      -- would silently drop the child's first freshly scanned people.
      case when parent_row.provider_rank is null then null
        else parent_row.provider_rank + 1000000 end,
      false, parent_row.eligibility,
      parent_row.exclusion_reason, parent_row.review_disposition,
      parent_row.contact_safety_check_id, pg_catalog.transaction_timestamp(),
      parent_row.match_score,
      case when parent_row.match_rank is null then null
        else parent_row.match_rank + 2000000 end,
      parent_row.signal_scores_json, parent_row.band, parent_row.id
    from app.sourcing_run_results as parent_row
    where parent_row.sourcing_run_id = p_parent_run_id;

    insert into app.candidate_evaluations (
      id, sourcing_run_result_id, role_id, person_id, candidacy_id,
      strategy_version_id, profile_snapshot_id, ai_run_id, score, tier,
      ranking_reason, thresholds_version, evaluation_kind,
      checklist_evidence_json
    )
    select
      pg_catalog.gen_random_uuid(), carried_result.id, carried_result.role_id,
      carried_result.person_id, carried_result.candidacy_id,
      carried_result.strategy_version_id, carried_result.profile_snapshot_id,
      parent_evaluation.ai_run_id, parent_evaluation.score, parent_evaluation.tier,
      parent_evaluation.ranking_reason, parent_evaluation.thresholds_version,
      parent_evaluation.evaluation_kind, parent_evaluation.checklist_evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
    where carried_result.sourcing_run_id = new_run_id
      and parent_evaluation.evaluation_kind = 'checklist';

    insert into app.criterion_evaluations (
      candidate_evaluation_id, strategy_criterion_id, strategy_version_id,
      outcome, score_contribution, explanation, evidence_json
    )
    select new_evaluation.id, parent_criterion.strategy_criterion_id,
      parent_criterion.strategy_version_id, parent_criterion.outcome,
      parent_criterion.score_contribution, parent_criterion.explanation,
      parent_criterion.evidence_json
    from app.sourcing_run_results as carried_result
    join app.candidate_evaluations as parent_evaluation
      on parent_evaluation.sourcing_run_result_id = carried_result.carried_from_result_id
      and parent_evaluation.evaluation_kind = 'checklist'
    join app.candidate_evaluations as new_evaluation
      on new_evaluation.sourcing_run_result_id = carried_result.id
    join app.criterion_evaluations as parent_criterion
      on parent_criterion.candidate_evaluation_id = parent_evaluation.id
    where carried_result.sourcing_run_id = new_run_id;
  end if;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    event_type_value,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    event_key_prefix || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.run_requested', 'sourcing_run', new_run_id, 'member'::app.actor_kind,
    p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id, 'strategyId', strategy_record.id,
      'jobId', new_job_id, 'batchSize', p_batch_size, 'runNumber', next_run_number,
      'requestedMatchCount', p_requested_match_count,
      'creditCapMilli', p_credit_cap_milli,
      'parentRunId', p_parent_run_id, 'poolAsOfDate', stored_pool_as_of_date
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed',
    resource_type = 'sourcing_run',
    resource_id = new_run_id,
    response_json = pg_catalog.jsonb_build_object(
      'jobId', new_job_id, 'runNumber', next_run_number
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, new_run_id, new_job_id, next_run_number,
    role_record.id, company_record.id, false, new_outbox_id, null::uuid;
end
$function$;

CREATE OR REPLACE FUNCTION private.request_sourcing_run(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_version_id uuid, p_lock_version bigint, p_batch_size integer, p_provider_query jsonb, p_idempotency_key text, p_correlation_id uuid, p_requested_match_count integer, p_credit_cap_milli bigint, p_parent_run_id uuid, p_pool_as_of_date date, p_strategy_id uuid)
 RETURNS TABLE(outcome text, run_id uuid, job_id uuid, run_number integer, role_id uuid, company_id uuid, was_replayed boolean, outbox_event_id uuid, blocking_strategy_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare role_record app.roles%rowtype; company_record app.companies%rowtype;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,null::integer,
      null::uuid,null::uuid,false,null::uuid,null::uuid;
    return;
  end if;
  if p_role_id is null or p_version_id is null or p_batch_size is null
    or p_batch_size not in (100,200,300,400,500) or p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key)='' or pg_catalog.length(p_idempotency_key)>200
    or p_correlation_id is null or (p_provider_query is not null
      and pg_catalog.jsonb_typeof(p_provider_query)<>'object')
    or (p_requested_match_count is not null and p_requested_match_count not in (25,50,100,200))
    or (p_credit_cap_milli is not null and p_credit_cap_milli not between 1000 and 1000000)
    or p_pool_as_of_date is null
  then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id);
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is not null then
    select c.* into company_record from app.companies c
      where c.id=role_record.company_id for share;
    -- PRO-326: the lock mode the inner door needs, taken here first so the
    -- share lock is never upgraded under a concurrent request (a deadlock).
    select r.* into role_record from app.roles r
      where r.id=p_role_id and r.company_id=company_record.id
      for no key update;
  end if;
  if company_record.status is distinct from 'active'::app.company_status then
    return query select * from private.request_sourcing_run_unchecked(
      p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
      p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
      p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id);
    return;
  end if;
  if role_record.id is not null and role_record.status is distinct from 'active'::app.role_status then
    return query select 'role_locked'::text,null::uuid,null::uuid,null::integer,
      role_record.id,role_record.company_id,false,null::uuid,null::uuid;
    return;
  end if;
  return query select * from private.request_sourcing_run_unchecked(
    p_actor_member_id,p_actor_auth_user_id,p_role_id,p_version_id,p_lock_version,
    p_batch_size,p_provider_query,p_idempotency_key,p_correlation_id,
    p_requested_match_count,p_credit_cap_milli,p_parent_run_id,p_pool_as_of_date,
      p_strategy_id);
end
$function$;
CREATE OR REPLACE FUNCTION private.load_sourcing_run_results_filtered_page(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_page integer, p_page_size integer, p_company text, p_tier text, p_score text, p_band text, p_strategy_id uuid)
 RETURNS TABLE(outcome text, run_json jsonb, rows_json jsonb, pagination_json jsonb, company_options_json jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  run_record app.sourcing_runs%rowtype;
  version_record app.strategy_versions%rowtype;
  coverage_record record;
  band_record record;
  latest_job_id uuid;
  judgement_count integer;
  pending_judgement_count integer;
  selected_rows jsonb;
  selected_pagination jsonb;
  selected_options jsonb;
begin
  if p_page is null or p_page < 1 or p_page_size not in (25,50,100)
    or p_page_size is null or p_tier is null
    or p_tier not in ('all','1','2','3','not_fully_scored')
    or p_score is null or p_score not in ('all','80_plus','50_to_80','below_50')
    or p_band is null or p_band not in ('all','match','near_miss')
    or (p_band<>'all' and p_tier<>'all')
    or (p_company is not null and p_company <> 'unknown' and (
      pg_catalog.left(p_company,5) <> 'name:'
      or pg_catalog.length(p_company) not between 6 and 305
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) = ''
      or pg_catalog.btrim(pg_catalog.substr(p_company,6)) <> pg_catalog.substr(p_company,6)
      or p_company ~ '[[:cntrl:]]'))
  then raise exception using errcode='22023', message='Invalid sourcing results request.'; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
      and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
      where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;

  -- PRO-326: results belong to one thread. A caller that cannot name exactly
  -- one (the rolling-compatibility wrapper on a Role with none or several
  -- open threads) is refused rather than guessed for.
  if p_strategy_id is null
  then return query select 'thread_required'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;
  if not exists(select 1 from app.strategies st
      where st.id=p_strategy_id and st.role_id=p_role_id)
  then return query select 'thread_not_found'::text,null::jsonb,null::jsonb,null::jsonb,null::jsonb; return; end if;

  if p_run_id is null then
    select sr.* into run_record from app.sourcing_runs sr
      where sr.role_id=p_role_id and sr.strategy_id=p_strategy_id
        and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'))
      order by sr.run_number desc limit 1;
  else
    select sr.* into run_record from app.sourcing_runs sr
      where sr.id=p_run_id and sr.role_id=p_role_id
        and sr.strategy_id=p_strategy_id
        and sr.source='crust_search'::app.run_source
        and (sr.status in ('completed'::app.run_status,'evaluating'::app.run_status)
          or (sr.status='failed'::app.run_status
            and sr.failure_code='sourcing_scoring_incomplete'));
  end if;
  if run_record.id is null then
    return query select case when p_run_id is null then 'no_completed_run' else 'run_not_found' end::text,
      null::jsonb,null::jsonb,null::jsonb,null::jsonb;
    return;
  end if;

  select sv.* into version_record from app.strategy_versions sv
    where sv.id=run_record.strategy_version_id;
  select pg_catalog.count(*) into judgement_count
    from private.sourcing_version_judgement_criteria(version_record.id);
  select * into coverage_record from private.sourcing_run_evaluation_coverage(run_record.id);
  select j.id into latest_job_id from app.job_runs j
    where j.job_type='evaluate-sourcing-run-v1' and j.subject_id=run_record.id
    order by j.attempt_number desc,j.created_at desc,j.id desc limit 1;
  select pg_catalog.count(*)::integer into pending_judgement_count
    from app.sourcing_run_results rr
    where rr.sourcing_run_id=run_record.id and rr.eligibility='awaiting_judgement';

  select
    pg_catalog.count(*) filter (where rr.band='match')::integer as match_count,
    pg_catalog.count(*) filter (where rr.band='near_miss')::integer as near_miss_count,
    pg_catalog.count(*) filter (where rr.band='hidden')::integer as hidden_count,
    coalesce(pg_catalog.bool_or(rr.band is not null),false) as is_checklist
  into band_record
  from app.sourcing_run_results rr
  where rr.sourcing_run_id=run_record.id;

  with base as materialized (
    select rr.id result_id, rr.match_rank, rr.provider_rank, rr.eligibility,
      rr.candidacy_id, rr.match_score, rr.signal_scores_json, rr.band,
      person.full_name, person.current_title, person.current_headline,
      identifier.normalized_value linkedin_url,
      nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') company_name,
      case when nullif(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName'),'') is null
        then 'unknown'
        else 'name:' || pg_catalog.lower(pg_catalog.btrim(snapshot.profile_json->>'currentCompanyName')) end company_token,
      completeness.complete fully_scored,
      case when completeness.complete then evaluation.evaluation_kind else null end evaluation_kind,
      case when completeness.complete then evaluation.score else null end evaluated_score,
      case when completeness.complete then evaluation.tier else null end evaluated_tier,
      case when completeness.complete then evaluation.ranking_reason else null end ranking_reason,
      case when completeness.complete then evaluation.checklist_evidence_json else null end checklist_evidence_json,
      case when rr.eligibility='awaiting_judgement' then 'pending' else null end scoring_state,
      coalesce(completeness.complete
        and evaluation.checklist_evidence_json -> 'judgement' ->> 'state' = 'unavailable',
        false) not_fully_scored
    from app.sourcing_run_results rr
    join app.people person on person.id=rr.person_id
    join app.person_profile_snapshots snapshot
      on snapshot.id=rr.profile_snapshot_id and snapshot.person_id=rr.person_id
    left join lateral (
      select pi.normalized_value from app.person_identifiers pi
      where pi.person_id=rr.person_id and pi.kind='linkedin_url'
        and pi.provider_connection_id is null
      order by pi.id limit 1
    ) identifier on true
    cross join lateral (
      select case when rr.eligibility='eligible'
        then private.sourcing_run_result_evaluation_complete(rr.id)
        else false end complete
    ) completeness
    left join lateral (
      select ce.evaluation_kind,ce.score,ce.tier,ce.ranking_reason,ce.checklist_evidence_json
      from app.candidate_evaluations ce
      where ce.sourcing_run_result_id=rr.id
        and ce.strategy_version_id=rr.strategy_version_id
      order by ce.id limit 1
    ) evaluation on completeness.complete
    where rr.sourcing_run_id=run_record.id
      and rr.eligibility<>'filtered'
  ), company_groups as (
    select company_token value,
      case when company_token='unknown' then 'Company not recorded'
        else pg_catalog.min(company_name collate "C") end label
    from base group by company_token
  ), options as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'value',value,'label',label) order by value),'[]'::jsonb) value
    from company_groups
  ), filtered as materialized (
    select * from base b
    where (p_company is null or b.company_token=p_company)
      and (p_tier='all'
        or (p_tier='not_fully_scored' and b.eligibility='eligible' and not b.fully_scored)
        or (p_tier in ('1','2','3') and b.eligibility='eligible'
          and b.fully_scored and b.evaluated_score is not null
          and b.evaluated_tier=case when p_tier in ('1','2','3') then p_tier::integer end))
      and (p_score='all' or (b.eligibility='eligible' and b.fully_scored
        and b.evaluated_score is not null and (
          (p_score='80_plus' and b.evaluated_score>=80)
          or (p_score='50_to_80' and b.evaluated_score>=50 and b.evaluated_score<80)
          or (p_score='below_50' and b.evaluated_score<50))))
      and (p_band='all' or b.band=p_band)
  ), counts as (
    select pg_catalog.count(*)::integer total_count from filtered
  ), page_meta as (
    select total_count,
      ((total_count+p_page_size-1)/p_page_size)::integer total_pages,
      least(p_page,greatest(1,
        (total_count+p_page_size-1)/p_page_size))::integer page_number
    from counts
  ), numbered as (
    select f.*,row_number() over(order by f.match_rank asc,f.result_id asc) ordinal
    from filtered f
  ), selected as (
    select n.* from numbered n cross join page_meta m
    where n.ordinal > ((m.page_number-1)::bigint*p_page_size)
      and n.ordinal <= (m.page_number::bigint*p_page_size)
  ), row_payload as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'resultId',s.result_id,'fullName',s.full_name,
      'currentTitle',s.current_title,'currentCompanyName',s.company_name,
      'headline',s.current_headline,'linkedinUrl',s.linkedin_url,
      'eligibility',s.eligibility,'candidacyId',s.candidacy_id,
      'providerRank',s.provider_rank,'matchRank',s.match_rank,
      'matchScore',s.match_score,'signalScores',s.signal_scores_json,
      'fullyScored',s.fully_scored,'evaluationKind',s.evaluation_kind,
      'evaluatedScore',s.evaluated_score,'tier',s.evaluated_tier,
      'rankingReason',s.ranking_reason,'band',s.band,
      'checklistEvidence',s.checklist_evidence_json,
      'scoringState',s.scoring_state,'notFullyScored',s.not_fully_scored,
      'displayedScore',case
        when s.band='near_miss' and s.checklist_evidence_json is not null
          then pg_catalog.round(
            (s.match_score * coalesce(
              (s.checklist_evidence_json->>'closeness')::numeric,1))::numeric,4)
        else s.match_score end)
      order by s.match_rank,s.result_id),'[]'::jsonb) value from selected s
  )
  select row_payload.value,
    pg_catalog.jsonb_build_object('page',m.page_number,'pageSize',p_page_size,
      'totalCount',m.total_count,'totalPages',m.total_pages,
      'rangeStart',case when m.total_count=0 then 0 else (m.page_number-1)*p_page_size+1 end,
      'rangeEnd',least(m.page_number*p_page_size,m.total_count),
      'hasPrevious',m.page_number>1,'hasNext',m.page_number<m.total_pages),
    options.value into selected_rows,selected_pagination,selected_options
  from row_payload cross join page_meta m cross join options;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object('id',run_record.id,'runNumber',run_record.run_number,
      'status',run_record.status,'batchSize',run_record.requested_batch_size,
      'returnedCount',run_record.returned_count,'netNewCount',run_record.net_new_count,
      'failureCode',run_record.failure_code,'createdAt',run_record.created_at,
      'completedAt',run_record.completed_at,'eligibleCount',coverage_record.eligible_count,
      'scoredCount',coverage_record.scored_count,'missingCount',coverage_record.missing_count,
      'evaluationJobId',latest_job_id,'judgementCriteriaCount',judgement_count,
      'pendingJudgementCount',pending_judgement_count,
      'kind',case when band_record.is_checklist then 'checklist' else 'legacy' end,
      'matchCount',band_record.match_count,'nearMissCount',band_record.near_miss_count,
      'hiddenCount',band_record.hidden_count),
    selected_rows,selected_pagination,selected_options;
end
$function$;

CREATE OR REPLACE FUNCTION private.load_unfinished_candidate_review_runs(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_before_run_number bigint DEFAULT NULL::bigint, p_limit integer DEFAULT 10)
 RETURNS TABLE(outcome text, row_json jsonb, has_more boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rows_json jsonb[]; fetched integer;
begin
  if p_limit is null or p_limit not between 1 and 25 or p_before_run_number is not null and p_before_run_number < 1
  then return query select 'invalid_request',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found',null::jsonb,null::boolean; return; end if;

  with classified as (
    select sr.id run_id,sr.run_number,sr.completed_at,sr.strategy_id,
      st.title thread_title,st.thread_number,rr.id result_id,rr.match_rank,
      rr.review_disposition,
      coalesce(rr.eligibility='eligible' and rr.review_disposition in ('pending','skipped')
        and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state
        and private.find_person_suppression(r.company_id,rr.person_id) is null,false) actionable
    from app.sourcing_runs sr
    join app.roles r on r.id=sr.role_id
    join app.strategies st on st.id=sr.strategy_id and st.role_id=sr.role_id
    join app.sourcing_run_results rr on rr.sourcing_run_id=sr.id and rr.role_id=sr.role_id
    left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
    where sr.role_id=p_role_id and sr.source='crust_search'::app.run_source
      and sr.status='completed'::app.run_status
      and (p_before_run_number is null or sr.run_number < p_before_run_number)
      -- S5a (PRO-303): a lineage tip only -- a run with a completed
      -- continuation or rescore child is superseded and never listed.
      and not exists (
        select 1 from app.sourcing_runs child
        where child.parent_run_id=sr.id and child.status='completed'::app.run_status
      )
  ), grouped as (
    select run_id,run_number,completed_at,strategy_id,thread_title,thread_number,
      count(*) stored_count,
      count(*) filter(where actionable and review_disposition='pending') pending_count,
      count(*) filter(where actionable and review_disposition='skipped') skipped_count,
      count(*) filter(where review_disposition='approved') approved_count,
      count(*) filter(where review_disposition='rejected') rejected_count,
      count(*) filter(where review_disposition not in ('approved','rejected') and not actionable) unavailable_count,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='pending'))[1] entry_pending,
      (pg_catalog.array_agg(result_id order by match_rank,result_id)
        filter(where actionable and review_disposition='skipped'))[1] entry_skipped
    from classified
    group by run_id,run_number,completed_at,strategy_id,thread_title,thread_number
  ), page as (
    select pg_catalog.jsonb_build_object(
      'runId',run_id,'runNumber',run_number,'completedAt',completed_at,
      'strategyId',strategy_id,'threadTitle',thread_title,'threadNumber',thread_number,
      'storedCount',stored_count,'pendingCount',pending_count,'skippedCount',skipped_count,
      'approvedCount',approved_count,'rejectedCount',rejected_count,'unavailableCount',unavailable_count,
      'entryPass',case when pending_count>0 then 'pending' else 'skipped' end,
      'entryResultId',case when pending_count>0 then entry_pending else entry_skipped end
    ) value,run_number from grouped where pending_count>0 or skipped_count>0
    order by run_number desc limit p_limit+1
  ) select pg_catalog.array_agg(value order by run_number desc),count(*) into rows_json,fetched from page;
  fetched:=coalesce(fetched,0);
  if rows_json is null then return query select 'loaded',null::jsonb,false; return; end if;
  return query select 'loaded',v,fetched>p_limit from pg_catalog.unnest(rows_json[1:p_limit]) v;
end
$function$;

CREATE OR REPLACE FUNCTION private.request_sourcing_checklist_rescore(p_actor_member_id uuid, p_role_id uuid, p_company_id uuid, p_parent_run_id uuid, p_version_id uuid, p_correlation_id uuid)
 RETURNS TABLE(outcome text, run_id uuid, job_id uuid, run_number integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  parent_record app.sourcing_runs%rowtype;
  next_run_number integer;
  new_run_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  select run_row.* into parent_record
  from app.sourcing_runs as run_row
  where run_row.id = p_parent_run_id and run_row.role_id = p_role_id
  for share;

  if parent_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::integer;
    return;
  end if;

  select coalesce(pg_catalog.max(run_row.run_number), 0) + 1
  into next_run_number
  from app.sourcing_runs as run_row
  where run_row.role_id = p_role_id;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    new_job_id, 'rescore-sourcing-run-v1', 'bulk', 'sourcing_run', new_run_id,
    'pending'::app.work_status, 1,
    'sourcing.checklist_tuning:' || new_run_id::text,
    pg_catalog.jsonb_build_object(
      'sourcingRunId', new_run_id, 'roleId', p_role_id,
      'companyId', p_company_id
    ),
    p_correlation_id
  );

  insert into app.sourcing_runs (
    id, role_id, strategy_id, run_number, source, strategy_version_id,
    role_brain_version_id, company_brain_version_id, requested_batch_size,
    status, provider_query_json, provider_cursor_json, requested_by_member_id,
    job_run_id, correlation_id, parent_run_id, lineage_kind,
    lineage_root_run_id, pool_as_of_date
  ) values (
    new_run_id, p_role_id, parent_record.strategy_id, next_run_number,
    'crust_search'::app.run_source,
    p_version_id, parent_record.role_brain_version_id,
    parent_record.company_brain_version_id, 100, 'queued'::app.run_status,
    parent_record.provider_query_json, parent_record.provider_cursor_json,
    p_actor_member_id, new_job_id, p_correlation_id, p_parent_run_id,
    'rescore', coalesce(parent_record.lineage_root_run_id, parent_record.id),
    parent_record.pool_as_of_date
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    new_outbox_id, 'sourcing_run', new_run_id,
    'provena/sourcing-run.rescore.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', p_company_id,
      'roleId', p_role_id,
      'candidacyId', null,
      'recordId', new_job_id
    ),
    1,
    'sourcing-run.rescore.requested.v1:' || new_job_id::text,
    p_correlation_id
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.checklist_rescore_requested', 'sourcing_run', new_run_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id, 'jobId', new_job_id, 'runNumber', next_run_number,
      'parentRunId', p_parent_run_id, 'versionId', p_version_id
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, new_run_id, new_job_id, next_run_number;
end
$function$;
CREATE OR REPLACE FUNCTION private.load_role_sourcing_activation(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_strategy_id uuid)
 RETURNS TABLE(outcome text, role_status text, role_lock_version bigint, time_zone text, company_id uuid, role_brain_version_id uuid, company_brain_version_id uuid, strategy_id uuid, strategy_version_id uuid, strategy_lock_version bigint, readiness text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  company_brain_version uuid;
  reason text;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::bigint, null::text;
    return;
  end if;
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::text, null::bigint,
      null::text, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::bigint, null::text;
    return;
  end if;
  -- PRO-326: readiness is the named thread's. A null thread reads as no
  -- strategy at all (a Role with no chat yet); an id that is not this Role's
  -- is refused. An archived thread is never ready.
  if p_strategy_id is not null then
    select s.* into strategy_record from app.strategies s
      where s.id=p_strategy_id and s.role_id=role_record.id;
    if strategy_record.id is null then
      return query select 'thread_not_found'::text, null::text, null::bigint,
        null::text, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::bigint, null::text;
      return;
    end if;
  end if;
  select c.* into company_record from app.companies c where c.id=role_record.company_id;
  select rb.* into brain_record from app.role_brains rb where rb.role_id=role_record.id;
  select cb.current_version_id into company_brain_version
    from app.company_brains cb where cb.company_id=role_record.company_id;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=strategy_record.current_version_id and sv.strategy_id=strategy_record.id;
  reason := case
    when company_record.status is distinct from 'active'::app.company_status then 'company_inactive'
    when role_record.status='active'::app.role_status then 'active'
    when role_record.status is distinct from 'draft'::app.role_status or role_record.archived_at is not null then 'role_inactive'
    when brain_record.current_version_id is null or brain_record.latest_approved_version_id
      is distinct from brain_record.current_version_id then 'role_brain_not_approved'
    when strategy_record.current_version_id is null or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
      or strategy_record.archived_at is not null then 'strategy_not_approved'
    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'filters')
      else 0 end=0 then 'strategy_empty'
    else 'ready' end;
  return query select 'loaded'::text, role_record.status::text, role_record.lock_version,
    role_record.time_zone, role_record.company_id, brain_record.current_version_id,
    company_brain_version, strategy_record.id, strategy_record.current_version_id,
    strategy_record.lock_version, reason;
end
$function$;

CREATE OR REPLACE FUNCTION private.activate_role_for_sourcing(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_expected_role_lock_version bigint, p_reviewed_time_zone text, p_expected_company_id uuid, p_expected_role_brain_version_id uuid, p_expected_company_brain_version_id uuid, p_expected_strategy_id uuid, p_expected_strategy_version_id uuid, p_expected_strategy_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid)
 RETURNS TABLE(outcome text, role_id uuid, role_lock_version bigint, activated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_version uuid;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  claim app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  activated_time timestamptz := pg_catalog.transaction_timestamp();
  refusal text;
begin
  if not exists (select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status for share) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  if p_role_id is null or p_expected_role_lock_version is null or p_expected_role_lock_version<0
    or p_reviewed_time_zone is null or p_expected_company_id is null
    or p_expected_role_brain_version_id is null or p_expected_strategy_id is null
    or p_expected_strategy_version_id is null or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version<0 or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  -- Company -> Role -> Brain roots -> Strategy is the Member command order.
  select r.* into role_record from app.roles r where r.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  select c.* into company_record from app.companies c where c.id=role_record.company_id for update;
  select r.* into role_record from app.roles r
    where r.id=p_role_id and r.company_id=company_record.id for update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  select rb.* into role_brain_record from app.role_brains rb where rb.role_id=p_role_id for update;
  select cb.current_version_id into company_brain_version from app.company_brains cb
    where cb.company_id=company_record.id for update;
  -- PRO-326: the thread the Member activated from. One that is not this
  -- Role's reads as no strategy, which the readiness ladder below refuses.
  select s.* into strategy_record from app.strategies s
    where s.id=p_expected_strategy_id and s.role_id=p_role_id for update;
  select sv.* into version_record from app.strategy_versions sv
    where sv.id=strategy_record.current_version_id and sv.strategy_id=strategy_record.id;

  request_scope := 'role.activate_sourcing:'||p_actor_member_id::text||':'||p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('roleId',p_role_id,'roleLock',p_expected_role_lock_version,
      'timeZone',p_reviewed_time_zone,'companyId',p_expected_company_id,
      'roleBrainVersionId',p_expected_role_brain_version_id,
      'companyBrainVersionId',p_expected_company_brain_version_id,
      'strategyId',p_expected_strategy_id,'strategyVersionId',p_expected_strategy_version_id,
      'strategyLock',p_expected_strategy_lock_version)::text,'UTF8'),'sha256'),'hex');
  select i.* into claim from app.idempotency_records i where i.scope=request_scope
    and i.idempotency_key=p_idempotency_key::text for update;
  if claim.id is not null then
    if claim.request_hash is distinct from request_hash or claim.status<>'completed'
      or claim.resource_type<>'role' or claim.resource_id is distinct from p_role_id then
      return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
      return;
    end if;
    if role_record.status is distinct from 'active'::app.role_status
      or company_record.status is distinct from 'active'::app.company_status then
      return query select 'role_inactive'::text, null::uuid, null::bigint, null::timestamptz;
      return;
    end if;
    return query select 'replayed'::text, p_role_id,
      (claim.response_json->>'roleLockVersion')::bigint,
      (claim.response_json->>'activatedAt')::timestamptz;
    return;
  end if;
  refusal := case
    when company_record.status is distinct from 'active'::app.company_status then 'company_inactive'
    when role_record.status is distinct from 'draft'::app.role_status or role_record.archived_at is not null then 'role_inactive'
    when not exists (select 1 from pg_catalog.pg_timezone_names tz
      where tz.name=p_reviewed_time_zone) then 'time_zone_missing'
    when role_brain_record.current_version_id is null or role_brain_record.latest_approved_version_id
      is distinct from role_brain_record.current_version_id then 'role_brain_not_approved'
    when strategy_record.current_version_id is null or strategy_record.latest_approved_version_id
      is distinct from strategy_record.current_version_id
      or strategy_record.archived_at is not null then 'strategy_not_approved'
    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'filters')
      else 0 end=0 then 'strategy_empty'
    else null end;
  if refusal is not null then
    return query select refusal, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  if role_record.lock_version is distinct from p_expected_role_lock_version
    or role_record.company_id is distinct from p_expected_company_id
    or role_brain_record.current_version_id is distinct from p_expected_role_brain_version_id
    or company_brain_version is distinct from p_expected_company_brain_version_id
    or strategy_record.id is distinct from p_expected_strategy_id
    or strategy_record.current_version_id is distinct from p_expected_strategy_version_id
    or strategy_record.lock_version is distinct from p_expected_strategy_lock_version then
    return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,started_at,expires_at)
  values(request_scope,p_idempotency_key::text,request_hash,'processing',activated_time,
    activated_time+interval '24 hours') on conflict(scope,idempotency_key) do nothing
    returning * into claim;
  if claim.id is null then
    return query select 'conflict'::text, null::uuid, null::bigint, null::timestamptz;
    return;
  end if;
  update app.roles r set status='active'::app.role_status, activated_at=activated_time,
    time_zone=p_reviewed_time_zone,
    lock_version=r.lock_version+1,updated_at=activated_time where r.id=p_role_id;
  update app.idempotency_records i set status='completed',resource_type='role',
    resource_id=p_role_id,completed_at=activated_time,
    response_json=pg_catalog.jsonb_build_object('roleLockVersion',role_record.lock_version+1,
      'activatedAt',activated_time) where i.id=claim.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    request_id,correlation_id,before_json,after_json,occurred_at)
  values('role.activated_for_sourcing','role',p_role_id,'member'::app.actor_kind,
    p_actor_member_id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object('status','draft','lockVersion',role_record.lock_version,
      'timeZone',role_record.time_zone),
    pg_catalog.jsonb_build_object('status','active','lockVersion',role_record.lock_version+1,
      'timeZone',p_reviewed_time_zone),activated_time);
  return query select 'activated'::text,p_role_id,role_record.lock_version+1,activated_time;
end
$function$;
-- ---------------------------------------------------------------------------
-- Rolling-compatibility wrappers
--
-- Each pre-existing signature now resolves the Role's only open thread and
-- delegates to the thread door. A Role with none, or with several, is refused
-- thread_required (read doors answer it too): the wrapper never guesses.
-- ---------------------------------------------------------------------------

create or replace function private.request_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_message text,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_question_turn_id uuid,
  p_answers jsonb
)
returns table (
  outcome text,
  turn_id uuid,
  job_id uuid,
  ai_run_id uuid,
  outbox_event_id uuid,
  strategy_id uuid,
  role_id uuid,
  company_id uuid,
  was_replayed boolean
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.request_sourcing_chat_turn(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_message,
    p_idempotency_key, p_correlation_id, p_question_turn_id, p_answers,
    private.sole_open_sourcing_thread(p_role_id)
  );
$function$;

create or replace function private.save_sourcing_strategy_edit(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_spec jsonb,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_change_reason text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.save_sourcing_strategy_edit(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_spec,
    p_filters_display_text, p_criteria_display_text, p_change_reason,
    p_idempotency_key, p_correlation_id,
    private.sole_open_sourcing_thread(p_role_id)
  );
$function$;

create or replace function private.save_sourcing_checklist_tuning(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_spec jsonb,
  p_filters_display_text text,
  p_criteria_display_text text,
  p_change_reason text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint,
  rescore_run_id uuid,
  rescore_job_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.save_sourcing_checklist_tuning(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_spec,
    p_filters_display_text, p_criteria_display_text, p_change_reason,
    p_idempotency_key, p_correlation_id,
    private.sole_open_sourcing_thread(p_role_id)
  );
$function$;

create or replace function private.set_sourcing_strategy_approval(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_approved boolean,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  lock_version bigint,
  latest_approved_version_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select * from private.set_sourcing_strategy_approval(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    p_expected_lock_version, p_expected_current_version_id, p_approved,
    p_correlation_id, private.sole_open_sourcing_thread(p_role_id)
  );
$function$;

create or replace function private.request_sourcing_run_unchecked(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select unchecked.outcome, unchecked.run_id, unchecked.job_id,
    unchecked.run_number, unchecked.role_id, unchecked.company_id,
    unchecked.was_replayed, unchecked.outbox_event_id
  from private.request_sourcing_run_unchecked(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    p_parent_run_id, p_pool_as_of_date,
    private.sole_open_sourcing_thread(p_role_id)
  ) as unchecked;
$function$;

create or replace function private.request_sourcing_run(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_version_id uuid,
  p_lock_version bigint,
  p_batch_size integer,
  p_provider_query jsonb,
  p_idempotency_key text,
  p_correlation_id uuid,
  p_requested_match_count integer,
  p_credit_cap_milli bigint,
  p_parent_run_id uuid,
  p_pool_as_of_date date
)
returns table (
  outcome text,
  run_id uuid,
  job_id uuid,
  run_number integer,
  role_id uuid,
  company_id uuid,
  was_replayed boolean,
  outbox_event_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $function$
  select requested.outcome, requested.run_id, requested.job_id,
    requested.run_number, requested.role_id, requested.company_id,
    requested.was_replayed, requested.outbox_event_id
  from private.request_sourcing_run(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_version_id,
    p_lock_version, p_batch_size, p_provider_query, p_idempotency_key,
    p_correlation_id, p_requested_match_count, p_credit_cap_milli,
    p_parent_run_id, p_pool_as_of_date,
    private.sole_open_sourcing_thread(p_role_id)
  ) as requested;
$function$;

create or replace function private.load_sourcing_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_brain_approved boolean,
  strategy_id uuid,
  lock_version bigint,
  current_version_id uuid,
  latest_approved_version_id uuid,
  current_version_json jsonb,
  turns_json jsonb,
  latest_run_json jsonb,
  approval_json jsonb,
  run_active boolean,
  latest_estimate_json jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  -- The nil uuid is no thread's id: with none or several open threads the
  -- thread door answers thread_not_found, which is thread_required here.
  select
    case when loaded.outcome = 'thread_not_found'
      then 'thread_required' else loaded.outcome end,
    loaded.role_brain_approved, loaded.strategy_id, loaded.lock_version,
    loaded.current_version_id, loaded.latest_approved_version_id,
    loaded.current_version_json, loaded.turns_json, loaded.latest_run_json,
    loaded.approval_json, loaded.run_active, loaded.latest_estimate_json
  from private.load_sourcing_workspace(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    coalesce(
      private.sole_open_sourcing_thread(p_role_id),
      '00000000-0000-0000-0000-000000000000'::uuid
    )
  ) as loaded;
$function$;

create or replace function private.load_role_sourcing_activation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_status text,
  role_lock_version bigint,
  time_zone text,
  company_id uuid,
  role_brain_version_id uuid,
  company_brain_version_id uuid,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_lock_version bigint,
  readiness text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    case when loaded.outcome = 'thread_not_found'
      then 'thread_required' else loaded.outcome end,
    loaded.role_status, loaded.role_lock_version, loaded.time_zone,
    loaded.company_id, loaded.role_brain_version_id,
    loaded.company_brain_version_id, loaded.strategy_id,
    loaded.strategy_version_id, loaded.strategy_lock_version, loaded.readiness
  from private.load_role_sourcing_activation(
    p_actor_member_id, p_actor_auth_user_id, p_role_id,
    coalesce(
      private.sole_open_sourcing_thread(p_role_id),
      '00000000-0000-0000-0000-000000000000'::uuid
    )
  ) as loaded;
$function$;

create or replace function private.load_sourcing_run_results_filtered_page(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_page integer,
  p_page_size integer,
  p_company text,
  p_tier text,
  p_score text,
  p_band text
)
returns table (
  outcome text,
  run_json jsonb,
  rows_json jsonb,
  pagination_json jsonb,
  company_options_json jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  select * from private.load_sourcing_run_results_filtered_page(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_run_id, p_page,
    p_page_size, p_company, p_tier, p_score, p_band,
    private.sole_open_sourcing_thread(p_role_id)
  );
$function$;

-- ---------------------------------------------------------------------------
-- Grants
--
-- The new Member doors go to the web role only. Everything an internal helper
-- or the unchecked run door does is granted to no runtime role. The wrappers
-- were replaced in place, so their grants stand.
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.derive_sourcing_chat_thread_title(text),
  private.sole_open_sourcing_thread(uuid),
  private.sourcing_run_in_flight(uuid),
  private.recover_sourcing_chat_turn_slot(uuid),
  private.assign_strategy_thread_number(),
  private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.create_sourcing_chat_thread(uuid, uuid, uuid, text, uuid),
  private.rename_sourcing_chat_thread(uuid, uuid, uuid, uuid, bigint, text, uuid),
  private.archive_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid),
  private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid),
  private.load_sourcing_workspace(uuid, uuid, uuid, uuid),
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid),
  private.save_sourcing_strategy_edit(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid),
  private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid),
  private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid),
  private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid),
  private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid),
  private.load_role_sourcing_activation(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.create_sourcing_chat_thread(uuid, uuid, uuid, text, uuid),
  private.rename_sourcing_chat_thread(uuid, uuid, uuid, uuid, bigint, text, uuid),
  private.archive_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid),
  private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid),
  private.load_sourcing_workspace(uuid, uuid, uuid, uuid),
  private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid),
  private.save_sourcing_strategy_edit(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid),
  private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid),
  private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid),
  private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid),
  private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid),
  private.load_role_sourcing_activation(uuid, uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- Comments
-- ---------------------------------------------------------------------------

comment on function private.derive_sourcing_chat_thread_title(text) is
  'PRO-326. Internal, no runtime grant. The one place a thread is named from its first message: whitespace collapsed, control characters stripped, sixty characters cut at the last word boundary after the twenty-fourth (a hard cut when there is none), an ellipsis when cut; null for a message with no text. Used by the migration backfill and request_sourcing_chat_turn, so there is no second implementation to drift.';
comment on function private.sole_open_sourcing_thread(uuid) is
  'PRO-326. Internal, no runtime grant. The Role''s only open (unarchived) thread, or null when it has none or several. The rolling-compatibility wrappers resolve through it and answer thread_required rather than guess.';
comment on function private.sourcing_run_in_flight(uuid) is
  'PRO-326. Internal, no runtime grant. Whether an open-status run is genuinely in flight: evaluating, or its job holds a live lease, or it was queued within one lease horizon. Archive and the tuning refusal share the rule the run request door applies.';
comment on function private.recover_sourcing_chat_turn_slot(uuid) is
  'PRO-326. Internal, no runtime grant. Locks the thread''s open chat turn and reports whether it is still in flight (a live lease, or queued within one lease horizon); an older one is dead-lettered so it cannot hold the thread''s slot forever. Shared by the turn request door and archive.';
comment on function private.assign_strategy_thread_number() is
  'PRO-326. Trigger function, no runtime grant. Gives a direct insert into app.strategies the Role''s next thread number when none is supplied; the create door assigns it explicitly under the Role lock.';

comment on function private.create_sourcing_chat_thread(uuid, uuid, uuid, text, uuid) is
  'PRO-326. Active-Member door. Writes a bare thread (null title, no versions) numbered after the Role''s highest, under a Role row lock that also serializes restore; refuses thread_limit at ten open threads (archived ones do not count) and role_locked on an archived Role. Idempotency-keyed: a replay answers with the thread it made. Audited without the title. Appends no outbox row and contacts no provider.';
comment on function private.rename_sourcing_chat_thread(uuid, uuid, uuid, uuid, bigint, text, uuid) is
  'PRO-326. Active-Member door. Renames an open thread to a trimmed title of one to eighty characters with no control characters, on its lock_version (conflict when stale), and bumps the lock. An archived thread is thread_archived. Audited without the title.';
comment on function private.archive_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member door. Archives an open thread, refusing turn_in_flight while its turn holds a live lease (a stale open turn is dead-lettered first) and run_active while one of its runs is in flight. Never cancels work. Archiving the last open thread is allowed; archiving an archived thread changes nothing. Audited without the title.';
comment on function private.restore_sourcing_chat_thread(uuid, uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member door. Reopens an archived thread under the same Role lock as creation, refusing thread_limit above ten open threads. Restoring an open thread changes nothing.';

comment on function private.load_sourcing_workspace(uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member read scoped to one thread: its strategy, its twenty newest turns, its newest run (with findMore) and its newest estimate. A null thread reads the Role''s open thread with the most recent activity, else the highest numbered, else none; an id that is not this Role''s is thread_not_found. Also returns threads_json (every open and archived thread: id, number, title, lock version, approved, active-turn flag, last activity) and active_run_json (the Role''s one active search and the thread that owns it), and run_active is Role-wide.';
comment on function private.load_sourcing_workspace(uuid, uuid, uuid) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required when it has none or several. Returns the pre-thread columns.';
comment on function private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid) is
  'PRO-326. Writes a chat turn, its AI run, its job and one identifiers-only outbox row for one thread. Answers resolve against the thread''s newest turn; one open turn per thread (turn_in_flight), so threads of a Role chat concurrently; an archived thread is thread_archived; a null thread is thread_required. The first message names a blank thread through derive_sourcing_chat_thread_title. S4 (PRO-304): an answer to the previous question bundle may stand in for a message.';
comment on function private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.claim_sourcing_chat_turn(uuid) is
  'Worker-only. Leases a chat turn''s job for 180 seconds under an exact claim token and returns the Role and Company Brain lines, the base spec and up to ten earlier succeeded turns of the turn''s own thread (PRO-326; the Role''s before) as the agent''s only memory.';
comment on function private.complete_sourcing_chat_turn(uuid, uuid, uuid, jsonb, text, text, text, jsonb, jsonb, integer, integer, integer, jsonb, jsonb, jsonb, jsonb) is
  'Worker-only. Completes a leased chat turn against the thread it was requested on (PRO-326): locks that thread''s row, fails as sourcing_chat_base_stale when its current pointer moved since the turn''s base, appends at most one prompt_generated version, and creates no strategy root -- a thread exists before its first turn.';
comment on function private.save_sourcing_strategy_edit(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid) is
  'PRO-326. Appends one human_edit version to one thread under compare-and-swap on the thread''s lock and current version. Refuses thread_required, thread_not_found, thread_archived, and conflict on a blank thread (a human edit needs a base version).';
comment on function private.save_sourcing_strategy_edit(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid, uuid) is
  'S5a (PRO-303), thread-scoped by PRO-326. Saves a tuning edit through save_sourcing_strategy_edit and, when the thread''s newest completed run is a checklist lineage, requests a zero-cost rescore of that run. Takes the Role lock first. Refuses run_active, naming the blocking thread in strategy_id, when the thread''s own search is in flight, or when any search is open on the Role and a rescore would be requested -- a rescore is a crust_search run and the Role holds one active search at a time.';
comment on function private.save_sourcing_checklist_tuning(uuid, uuid, uuid, bigint, uuid, jsonb, text, text, text, text, uuid) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid) is
  'PRO-326. Approves or withdraws approval of one thread''s current version by pointing latest_approved_version_id at it. Withdrawal is refused run_active only while that thread''s own search is open; another thread''s search does not block it. thread_archived on an archived thread.';
comment on function private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid) is
  'PRO-326. Internal body of request_sourcing_run, granted to no runtime role. Locks the Role row (for no key update) before it reads the active run, so run requests of different threads serialize per Role; a unique violation on the one-active-search index is answered run_active as a backstop. run_active returns the blocking run''s thread as blocking_strategy_id. The version must be the thread''s current approved one and a continuation parent is the thread''s newest crust_search run. Writes sourcing_runs.strategy_id.';
comment on function private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid) is
  'PRO-326. The Member run door: takes the Company share lock and the Role no-key-update lock in the order the inner door needs, then delegates. See request_sourcing_run_unchecked.';
comment on function private.request_sourcing_run(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required. The 9- and 11-argument forms reach it.';
comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid) is
  'PRO-326. Reads one thread''s run: its newest completed, evaluating or scoring-incomplete run by default, or the named run when it belongs to the thread (run_not_found otherwise). A null thread is thread_required; an id that is not this Role''s is thread_not_found.';
comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required. The 9-argument form reaches it.';
comment on function private.load_role_sourcing_activation(uuid, uuid, uuid, uuid) is
  'PRO-326. Reads the activation operands with readiness computed for the named thread''s strategy. A null thread reads as a Role with no strategy; an archived thread is never ready (strategy_not_approved); an id that is not this Role''s is thread_not_found.';
comment on function private.load_role_sourcing_activation(uuid, uuid, uuid) is
  'Rolling-compatibility wrapper (PRO-326): the Role''s only open thread, or thread_required.';
comment on function private.activate_role_for_sourcing(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'Activates a Draft Role from the thread named by p_expected_strategy_id (PRO-326; the Role''s only strategy before): that thread must be one of this Role''s, open, approved and current, and its lock must match. Any other id reads as no strategy.';
comment on function private.load_unfinished_candidate_review_runs(uuid, uuid, uuid, bigint, integer) is
  'Role-wide list of unfinished completed lineage tips, newest first. PRO-326: each row also carries the owning thread''s strategyId, threadTitle and threadNumber.';
comment on function private.request_sourcing_checklist_rescore(uuid, uuid, uuid, uuid, uuid, uuid) is
  'S5a (PRO-303). Internal only, no runtime grant -- called exclusively from save_sourcing_checklist_tuning''s own transaction. Writes the rescore child run (a copy of the parent''s cursor, pool_as_of_date and, PRO-326, thread), its rescore-sourcing-run-v1 job and one IDs-only provena/sourcing-run.rescore.requested.v1 outbox row. Never checks strategy approval: a rescore pins the new, unapproved version and is reviewable immediately (owner decision 3).';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261008000000', '20261008000000', null);

reset search_path;
reset role;

commit;
