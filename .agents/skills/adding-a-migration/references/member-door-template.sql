-- Source: supabase/migrations/20261002040000_block_resubmission_after_intro.sql
-- (private.submit_from_triage: actor check, validation, lock, idempotency,
-- audit, outcome return), with the row lock from
-- supabase/migrations/20261008000000_sourcing_chat_threads.sql (for no key
-- update of role_row) and the revoke, grant and comment block from
-- supabase/migrations/20261009000000_sourcing_review_facets.sql.
-- Trimmed to the skeleton. Names in angle brackets are placeholders.
--
-- Contents: the door skeleton, the revoke, grant and comment block, then a
-- commented rolling-compatibility wrapper for a changed signature.
--
-- Order inside a Member door:
--   1. verify the (p_actor_member_id, p_actor_auth_user_id) pair is an active Member
--   2. validate every input and return invalid_request
--   3. check the scoped row exists, then lock it (for update, for no key update,
--      or pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(...)))
--   4. look up the idempotency record: same hash replays, different hash conflicts
--   5. check state and the lock_version compare-and-set, one closed outcome each
--   6. write the rows, the audit_events row and any outbox_events row
--   7. store the completed idempotency record, then return the outcome
-- A business refusal returns an outcome. It never raises. Raise only for a
-- broken invariant.

create function private.<door_name>(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_note_text text)
returns table (
  outcome text, lock_version bigint, resource_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  thread_record app.conversations%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_note text;
  command_hash text;
  created_id uuid := pg_catalog.gen_random_uuid();
  next_version bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, null::uuid, false;
    return;
  end if;

  normalized_note := pg_catalog.btrim(pg_catalog.normalize(p_note_text, 'NFC'));
  if p_conversation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null or normalized_note is null
    or pg_catalog.char_length(normalized_note) not between 1 and 4000
  then
    return query select 'invalid_request'::text, null::bigint, null::uuid, false;
    return;
  end if;

  select conversation_row.* into thread_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id
  for update;
  if thread_record.id is null then
    return query select 'not_found'::text, null::bigint, null::uuid, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', '<door_name>',
      'actorMemberId', p_actor_member_id,
      'conversationId', p_conversation_id,
      'noteText', normalized_note,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = '<scope>:' || p_conversation_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, thread_record.triage_lock_version,
        null::uuid, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'lockVersion')::bigint,
        (idempotency_record.response_json ->> 'resourceId')::uuid,
        true;
      return;
    end if;
  end if;

  if thread_record.triage_lock_version <> p_expected_lock_version then
    return query select '<state>_conflict'::text, thread_record.triage_lock_version,
      null::uuid, false;
    return;
  end if;

  -- Door-specific writes go here. Compute next_version from the real update.
  next_version := p_expected_lock_version + 1;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    '<domain>.<event>', 'conversation', p_conversation_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('resourceId', created_id),
    pg_catalog.transaction_timestamp()
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    '<scope>:' || p_conversation_id::text, p_idempotency_key::text,
    command_hash, 'completed', '<resource_type>', created_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'done',
      'lockVersion', next_version,
      'resourceId', created_id),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  );

  return query select 'done'::text, next_version, created_id, false;
end
$function$;

-- Explicit revoke, then grant execute to exactly the runtime that calls it.
revoke all privileges on function private.<door_name>(uuid, uuid, uuid, bigint, uuid, uuid, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.<door_name>(uuid, uuid, uuid, bigint, uuid, uuid, text)
to provena_web;

comment on function private.<door_name>(uuid, uuid, uuid, bigint, uuid, uuid, text) is
  '<ticket>. Say what it does, its closed outcome set, that it is Active-Member-pair checked, and that it is web only.';

-- Return-type or parameter-list change: drop the old signature first, then create.
-- A deployed caller still on the old signature needs a rolling-compatibility
-- wrapper that forwards to the new function with a fixed default:
--
-- create or replace function private.load_sourcing_run_results_filtered_page(
--   p_actor_member_id uuid, ... p_strategy_id uuid)
-- returns table(outcome text, run_json jsonb, ...)
-- language sql stable security definer set search_path = ''
-- as $function$
--   select * from private.load_sourcing_run_results_filtered_page(
--     p_actor_member_id, ..., p_strategy_id, 'all');
-- $function$;
-- comment on function ... is '<ticket>. The old signature, kept for rolling compatibility.';
