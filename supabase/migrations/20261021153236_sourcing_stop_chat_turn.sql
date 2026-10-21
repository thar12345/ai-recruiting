begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-454: a Member can stop a sourcing chat turn before it finishes.
--
-- A stopped turn is as if it was never sent. It becomes terminal `cancelled`,
-- applies no filters (only complete_sourcing_chat_turn appends a version, and
-- it fences on the claim token this door clears), is left out of the
-- conversation, and frees the thread's one open-turn slot at once. The
-- Member's words come back to the composer.
--
-- The new web build calls the stop door, so the web runtime's minimum moves
-- here. Nothing a deployed build reads or writes changes shape: the two
-- patched doors keep their signatures and their rows, and an older build never
-- sees a cancelled row because only this door writes one. The ledger floor
-- stays at the previous head row's.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261021153236', '20261021042258', null);

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid,text)') is null
    or pg_catalog.to_regprocedure(
       'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
       'private.derive_sourcing_chat_thread_title(text)') is null
    or pg_catalog.to_regclass('app.sourcing_chat_turns') is null
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: an object the chat turn stop relies on is missing';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. A turn may end cancelled. It carries no error and no result version.
-- ---------------------------------------------------------------------------

alter table app.sourcing_chat_turns
  drop constraint sourcing_chat_turns_status_check,
  drop constraint sourcing_chat_turns_outcome_check,
  add constraint sourcing_chat_turns_status_check check (
    status in (
      'pending', 'processing', 'succeeded', 'failed', 'dead_lettered',
      'cancelled'
    )
  ),
  add constraint sourcing_chat_turns_outcome_check check (
    (status = 'succeeded'
      and agent_reply is not null and error_code is null
      and completed_at is not null)
    or (status in ('failed', 'dead_lettered')
      and error_code is not null and result_version_id is null
      and completed_at is not null)
    or (status = 'cancelled'
      and error_code is null and result_version_id is null
      and completed_at is not null)
    or (status in ('pending', 'processing')
      and completed_at is null)
  );

-- ---------------------------------------------------------------------------
-- 2. Existing reads that must not see a cancelled turn. Each door is
--    re-created from the definition the database holds, and the patch refuses
--    to run unless every marker occurs exactly as often as expected, so a
--    changed definition fails the migration instead of being half-patched.
-- ---------------------------------------------------------------------------

do $patch_existing_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- A pending question bundle is stale only when a later turn that still
      -- counts as conversation exists.
      ('private.request_sourcing_chat_turn(uuid, uuid, uuid, text, text, uuid, uuid, jsonb, uuid, text)',
        $marker$and newest_row.kind = 'message'$marker$,
        $replacement$and newest_row.kind = 'message'
      and newest_row.status <> 'cancelled'$replacement$,
        1),
      -- The Role's default thread is the one with the latest real activity.
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$where turn_row.strategy_id = strategy_row.id$marker$,
        $replacement$where turn_row.strategy_id = strategy_row.id
            and turn_row.status <> 'cancelled'$replacement$,
        1),
      -- The transcript window counts the messages that remain.
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$and message_turn.kind = 'message'$marker$,
        $replacement$and message_turn.kind = 'message'
            and message_turn.status <> 'cancelled'$replacement$,
        1),
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$and analysis_turn.kind = 'analysis'$marker$,
        $replacement$and analysis_turn.kind = 'analysis'
            and analysis_turn.status <> 'cancelled'$replacement$,
        1),
      ('private.load_sourcing_workspace(uuid, uuid, uuid, uuid)',
        $marker$where turn_row.strategy_id = thread_row.id$marker$,
        $replacement$where turn_row.strategy_id = thread_row.id
              and turn_row.status <> 'cancelled'$replacement$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker.',
        patch.signature, occurrences;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_existing_doors$;

comment on function private.load_sourcing_workspace(uuid, uuid, uuid, uuid) is
  'PRO-326. Active-Member read scoped to one thread: its strategy, its twenty newest turns (each with its kind and the number of its base version, and for a succeeded analysis its verdict and suggestions, PRO-467), its newest run (with findMore) and its newest estimate. A null thread reads the Role''s open thread with the most recent activity, else the highest numbered, else none; an id that is not this Role''s is thread_not_found. Also returns threads_json (every open and archived thread: id, number, title, lock version, approved, active-turn flag, last activity) and active_run_json (the Role''s one active search and the thread that owns it), and run_active is Role-wide. PRO-454: a cancelled turn is not part of the transcript, the window or the thread''s last activity.';

-- ---------------------------------------------------------------------------
-- 3. The stop door.
-- ---------------------------------------------------------------------------

create function private.stop_sourcing_chat_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_turn_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  turn_id uuid,
  strategy_id uuid,
  member_message text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  job_record app.job_runs%rowtype;
  stopped_job_id uuid;
  stopped_at timestamptz := pg_catalog.transaction_timestamp();
  draft_message text;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::text;
    return;
  end if;

  if p_role_id is null or p_strategy_id is null or p_turn_id is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::text;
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
      null::text;
    return;
  end if;

  if role_record.status = 'archived'::app.role_status then
    return query select 'role_locked'::text, null::uuid, null::uuid,
      null::text;
    return;
  end if;

  if not exists (
    select 1
    from app.strategies as strategy_row
    where strategy_row.id = p_strategy_id
      and strategy_row.role_id = role_record.id
  ) then
    return query select 'thread_not_found'::text, null::uuid, null::uuid,
      null::text;
    return;
  end if;

  select turn_row.job_run_id into stopped_job_id
  from app.sourcing_chat_turns as turn_row
  where turn_row.id = p_turn_id
    and turn_row.strategy_id = p_strategy_id
    and turn_row.role_id = role_record.id;

  if stopped_job_id is null then
    return query select 'turn_not_found'::text, null::uuid, null::uuid,
      null::text;
    return;
  end if;

  -- The worker's completion doors lock the job, then the turn, then the AI
  -- run. Taking them in that order makes a completion racing this stop settle
  -- on exactly one terminal state: whichever locks the job first wins, and the
  -- other sees its result. The request and archive doors lock the thread row
  -- first, so a stop racing one of them can deadlock; PostgreSQL then aborts
  -- one side with 40P01 (deadlock_detected), and the caller reports the
  -- retryable unavailable state.
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = stopped_job_id
  for update;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.id = p_turn_id
  for update;

  perform ai_row.id
  from app.ai_runs as ai_row
  where ai_row.id = turn_record.ai_run_id
  for update;

  -- An analysis turn carries a fixed server sentence, and an answer to a
  -- question bundle carries text the request door composed from the chosen
  -- options. Neither is the Member's words, so neither is handed back.
  draft_message := case
    when turn_record.kind = 'message' and turn_record.answers_json is null
      then turn_record.member_message
    else null
  end;

  if turn_record.status = 'cancelled' then
    return query select 'already_stopped'::text, turn_record.id,
      turn_record.strategy_id, draft_message;
    return;
  end if;

  if turn_record.status not in ('pending', 'processing') then
    return query select 'already_settled'::text, turn_record.id,
      turn_record.strategy_id, null::text;
    return;
  end if;

  -- Clearing the claim is what stops a worker mid-turn: every worker door
  -- fences on it, so its next tool admission, progress write, failure and
  -- completion answer stale or not_found, no further provider call is made
  -- under it, and no version is appended.
  update app.job_runs as job_row
  set status = 'cancelled'::app.work_status,
    completed_at = stopped_at,
    heartbeat_at = stopped_at,
    error_code = null,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_record.id
    and job_row.status in (
      'pending'::app.work_status, 'processing'::app.work_status
    );

  update app.ai_runs as ai_row
  set status = 'cancelled'::app.work_status,
    completed_at = stopped_at,
    error_code = null,
    error_detail = null
  where ai_row.id = turn_record.ai_run_id
    and ai_row.status in (
      'pending'::app.work_status, 'processing'::app.work_status
    );

  update app.sourcing_chat_turns as turn_row
  set status = 'cancelled',
    error_code = null,
    completed_at = stopped_at,
    lock_version = turn_row.lock_version + 1,
    updated_at = stopped_at
  where turn_row.id = turn_record.id;

  -- The first message named a blank thread. When that message is the only one
  -- the thread has, stopping it unnames the thread so it reads "New chat"
  -- again. A thread renamed by a Member keeps its name.
  if turn_record.kind = 'message' and not exists (
    select 1
    from app.sourcing_chat_turns as other_turn
    where other_turn.strategy_id = turn_record.strategy_id
      and other_turn.kind = 'message'
      and other_turn.id <> turn_record.id
      and other_turn.status <> 'cancelled'
  ) then
    update app.strategies as strategy_row
    set title = null,
      updated_at = stopped_at
    where strategy_row.id = turn_record.strategy_id
      and strategy_row.title is not null
      and strategy_row.title = private.derive_sourcing_chat_thread_title(
        turn_record.member_message
      );
  end if;

  -- The message is a client-confidential search request; the audit records
  -- that a turn was stopped and never the words the Member typed.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'sourcing.chat_turn_stopped',
    'sourcing_chat_turn',
    turn_record.id,
    'member'::app.actor_kind,
    p_actor_member_id,
    p_correlation_id,
    pg_catalog.jsonb_build_object('status', turn_record.status),
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'strategyId', turn_record.strategy_id,
      'jobId', job_record.id,
      'aiRunId', turn_record.ai_run_id,
      'kind', turn_record.kind
    ),
    stopped_at
  );

  return query select 'stopped'::text, turn_record.id,
    turn_record.strategy_id, draft_message;
end
$function$;

revoke all privileges on function
  private.stop_sourcing_chat_turn(uuid, uuid, uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.stop_sourcing_chat_turn(uuid, uuid, uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.stop_sourcing_chat_turn(uuid, uuid, uuid, uuid, uuid, uuid) is
  'PRO-454. Active-Member door. Stops a pending or processing chat turn of this thread and Role: the turn, its job and its AI run become cancelled and the job''s claim is cleared, so a worker mid-turn is refused at its next door, appends no version and makes no further provider call. The thread''s open-turn slot is free at once, and a thread named only by this turn reads as unnamed again. Returns the Member''s own message of a message turn so the interface can restore the draft, and nothing for an analysis or for the answer to a question bundle, whose text the request door composed. Outcomes: stopped, already_stopped, already_settled (the turn finished first), actor_forbidden, invalid_request, role_not_found, role_locked (archived Role), thread_not_found, turn_not_found (another thread''s or Role''s id). Locks the Role, then the job, turn and AI run in the order the completion doors use; a stop racing a door that locks the thread first can deadlock, and PostgreSQL aborts one side with 40P01. Audited without the message. Web only.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.stop_sourcing_chat_turn(uuid,uuid,uuid,uuid,uuid,uuid)') is null
    or not pg_catalog.has_function_privilege(
      'provena_web',
      'private.stop_sourcing_chat_turn(uuid,uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
    or pg_catalog.has_function_privilege(
      'provena_worker',
      'private.stop_sourcing_chat_turn(uuid,uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: the chat turn stop door is not granted as intended';
  end if;

  if pg_catalog.pg_get_functiondef(
       'private.request_sourcing_chat_turn(uuid,uuid,uuid,text,text,uuid,uuid,jsonb,uuid,text)'::pg_catalog.regprocedure
     ) not like '%newest_row.status <> ''cancelled''%'
    or pg_catalog.pg_get_functiondef(
       'private.load_sourcing_workspace(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
     ) not like '%message_turn.status <> ''cancelled''%'
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: the chat reads still count a cancelled turn';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_chat_turns'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_chat_turns_status_check'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%cancelled%'
  ) then
    raise exception using errcode = '55000',
      message = 'PRO-454: the turn status check does not admit cancelled';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
