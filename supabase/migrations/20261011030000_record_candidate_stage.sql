begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-349: a Member records what happens to a candidate after the introduction.
--
-- 1. private.record_candidate_stage moves one candidacy along
--    introduced -> scheduled -> interviewing -> offer through
--    private.transition_candidate, which stays the only writer of
--    app.candidate_state_events and app.candidacies.current_pipeline_state.
--    The legal graph is private.candidate_transition_is_legal; the door adds
--    the Member check, a closed target set, a lock_version compare-and-set, an
--    idempotent replay and an audit row. 'offer' has no successor yet: later
--    outcomes wait for the outcome vocabulary decision.
-- 2. private.load_role_candidate_stages reads the candidacies of one Role that
--    have reached the introduction, with the facts the screen needs to offer
--    the next stage.
--
-- Only the web build calls either door, and no existing function or table
-- changes shape, so the ledger floor stays where the previous head left it
-- and only the web runtime minimum moves.
-- ---------------------------------------------------------------------------

create function private.record_candidate_stage(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_candidacy_id uuid,
  p_to_state text,
  p_expected_lock_version bigint,
  p_occurred_at timestamptz,
  p_reason text,
  p_idempotency_key uuid,
  p_correlation_id uuid)
returns table (
  outcome text, candidacy_id uuid, state_event_id uuid, from_state text,
  to_state text, lock_version bigint, occurred_at timestamptz,
  was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  candidacy_record app.candidacies%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  transition_record record;
  current_event_at timestamptz;
  normalized_reason text;
  target_state app.candidate_pipeline_state;
  effective_at timestamptz;
  command_hash text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;

  normalized_reason := nullif(pg_catalog.btrim(
    pg_catalog.normalize(p_reason, 'NFC'), E' \t\n\r\f\v'), '');
  effective_at := coalesce(p_occurred_at, pg_catalog.transaction_timestamp());
  if p_candidacy_id is null or p_idempotency_key is null
    or p_correlation_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0
    or p_to_state is null
    or p_to_state not in ('scheduled', 'interviewing', 'offer')
    or pg_catalog.char_length(coalesce(normalized_reason, '')) > 1000
    or effective_at > pg_catalog.transaction_timestamp() + interval '5 minutes'
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;
  target_state := p_to_state::app.candidate_pipeline_state;

  -- Role and company first, then the candidacy: the order the review doors lock in.
  select role_row.* into role_record
  from app.roles as role_row
  join app.candidacies as candidacy_row on candidacy_row.role_id = role_row.id
  where candidacy_row.id = p_candidacy_id
  for share of role_row;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  if company_record.status <> 'active'::app.company_status then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;
  select candidacy_row.* into candidacy_record
  from app.candidacies as candidacy_row
  where candidacy_row.id = p_candidacy_id
  for update;
  if candidacy_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;
  if role_record.status = 'archived'::app.role_status then
    return query select 'role_inactive'::text, candidacy_record.id, null::uuid,
      candidacy_record.current_pipeline_state::text, null::text,
      candidacy_record.lock_version, null::timestamptz, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'record_candidate_stage',
      'actorMemberId', p_actor_member_id,
      'candidacyId', p_candidacy_id,
      'toState', p_to_state,
      'expectedLockVersion', p_expected_lock_version::text,
      'occurredAt', pg_catalog.date_part('epoch', p_occurred_at)::text,
      'reason', normalized_reason)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'candidate_stage:' || p_candidacy_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, candidacy_record.id,
        null::uuid, candidacy_record.current_pipeline_state::text, null::text,
        candidacy_record.lock_version, null::timestamptz, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select 'replayed'::text,
        (idempotency_record.response_json ->> 'candidacyId')::uuid,
        (idempotency_record.response_json ->> 'stateEventId')::uuid,
        idempotency_record.response_json ->> 'fromState',
        idempotency_record.response_json ->> 'toState',
        (idempotency_record.response_json ->> 'lockVersion')::bigint,
        (idempotency_record.response_json ->> 'occurredAt')::timestamptz,
        true;
      return;
    end if;
    delete from app.idempotency_records as stale_row
    where stale_row.id = idempotency_record.id;
  end if;

  if candidacy_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, candidacy_record.id, null::uuid,
      candidacy_record.current_pipeline_state::text, null::text,
      candidacy_record.lock_version, null::timestamptz, false;
    return;
  end if;

  if not private.candidate_transition_is_legal(
    candidacy_record.current_pipeline_state, target_state)
  then
    return query select 'illegal_transition'::text, candidacy_record.id,
      null::uuid, candidacy_record.current_pipeline_state::text, p_to_state,
      candidacy_record.lock_version, null::timestamptz, false;
    return;
  end if;

  select event_row.occurred_at into current_event_at
  from app.candidate_state_events as event_row
  where event_row.id = candidacy_record.current_state_event_id;
  if effective_at < current_event_at then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::text, null::text, null::bigint, null::timestamptz, false;
    return;
  end if;

  select * into transition_record
  from private.transition_candidate(
    p_candidacy_id, target_state, 'member'::app.actor_kind, p_actor_member_id,
    null, null, null, 'stage_update', p_idempotency_key, normalized_reason,
    p_expected_lock_version, effective_at, p_correlation_id, null,
    pg_catalog.jsonb_build_object('schemaVersion', 1));
  if transition_record.outcome = 'source_conflict' then
    -- The key already drove this stage on another candidacy.
    return query select 'idempotency_conflict'::text, candidacy_record.id,
      null::uuid, candidacy_record.current_pipeline_state::text, null::text,
      candidacy_record.lock_version, null::timestamptz, false;
    return;
  end if;
  if transition_record.outcome is distinct from 'transitioned' then
    raise exception using errcode = '40001',
      message = 'candidate stage transition failed';
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'candidate.stage_recorded', 'candidacy', p_candidacy_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', role_record.id,
      'companyId', role_record.company_id,
      'candidacyId', p_candidacy_id,
      'stateEventId', transition_record.state_event_id,
      'fromState', transition_record.from_state::text,
      'toState', p_to_state,
      'occurredAt', effective_at,
      'hasReason', normalized_reason is not null,
      'resultingLockVersion', transition_record.lock_version::text),
    pg_catalog.transaction_timestamp());

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'candidate_stage:' || p_candidacy_id::text, p_idempotency_key::text,
    command_hash, 'completed', 'candidate_state_event',
    transition_record.state_event_id,
    pg_catalog.jsonb_build_object(
      'candidacyId', p_candidacy_id,
      'stateEventId', transition_record.state_event_id,
      'fromState', transition_record.from_state::text,
      'toState', p_to_state,
      'lockVersion', transition_record.lock_version,
      'occurredAt', effective_at),
    pg_catalog.transaction_timestamp(), pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours');

  return query select 'recorded'::text, p_candidacy_id,
    transition_record.state_event_id, transition_record.from_state::text,
    p_to_state, transition_record.lock_version, effective_at, false;
end
$function$;

revoke all privileges on function private.record_candidate_stage(uuid, uuid, uuid, text, bigint, timestamptz, text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.record_candidate_stage(uuid, uuid, uuid, text, bigint, timestamptz, text, uuid, uuid)
to provena_web;

comment on function private.record_candidate_stage(uuid, uuid, uuid, text, bigint, timestamptz, text, uuid, uuid) is
  'PRO-349. Member door: records scheduled, interviewing or offer for one candidacy through private.transition_candidate (source_type stage_update, source_id the idempotency key). Checks the active Member pair, an unarchived Role in an active Company, the lock_version compare-and-set and the legal edge, then writes the audit row and a 24 hour idempotency record. Outcomes: recorded, replayed, actor_forbidden, invalid_request, not_found, role_inactive, idempotency_conflict, state_conflict, illegal_transition. Web runtime only.';

create function private.load_role_candidate_stages(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid)
returns table (outcome text, row_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'candidacyId', candidacy_row.id,
      'fullName', person_row.full_name,
      'currentState', candidacy_row.current_pipeline_state::text,
      'lockVersion', candidacy_row.lock_version::text,
      'stateEventId', event_row.id,
      'stateSince', event_row.occurred_at)
  from app.candidacies as candidacy_row
  join app.people as person_row on person_row.id = candidacy_row.person_id
  join app.candidate_state_events as event_row
    on event_row.id = candidacy_row.current_state_event_id
  where candidacy_row.role_id = p_role_id
    and candidacy_row.current_pipeline_state in (
      'introduced'::app.candidate_pipeline_state,
      'scheduled'::app.candidate_pipeline_state,
      'interviewing'::app.candidate_pipeline_state,
      'offer'::app.candidate_pipeline_state)
  order by event_row.occurred_at desc, candidacy_row.id;
  if not found then
    return query select 'loaded'::text, null::jsonb;
  end if;
end
$function$;

revoke all privileges on function private.load_role_candidate_stages(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_role_candidate_stages(uuid, uuid, uuid)
to provena_web;

comment on function private.load_role_candidate_stages(uuid, uuid, uuid) is
  'PRO-349. Reads, for one Role in an active Company, every candidacy currently at introduced, scheduled, interviewing or offer: id, full name, state, lock_version as text, the current state event id and when that state began. One loaded row with a null row_json when there are none. Outcomes: loaded, actor_forbidden, role_not_found. Active-Member-pair checked; web runtime only.';

do $check$
begin
  if pg_catalog.to_regprocedure(
       'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure(
       'private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)') is null
  then
    raise exception 'PRO-349: a candidate transition function this migration relies on is missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261011030000', '20261010000000', null);

reset search_path;
reset role;

commit;
