begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-349, part 2: the final outcomes after the introduction.
--
-- 1. app.candidate_pipeline_state gains hired, offer_declined and
--    rejected_by_client (decision PRO-342 (d)). The enum is swapped for a new
--    one with the labels appended in order, as 20260917050000 did, instead of
--    altered with ADD VALUE: a label added in a transaction cannot be used
--    until it commits, and this migration's own self-check and the pgTAP suites
--    pin the ordered label list. Everything that names the type is captured,
--    dropped, and restored unchanged; the precondition below fails closed
--    when the dependents are not exactly the known set.
-- 2. private.candidate_transition_is_legal gains six edges: offer to hired,
--    offer_declined or rejected_by_client, and introduced, scheduled or
--    interviewing to rejected_by_client. The three outcomes have no
--    successor. introduced -> rejected_by_client exists because a Role with
--    client review switched off reaches introduced from submitted without any
--    earlier client decision, so the introduction is the client's first look.
-- 3. private.record_candidate_stage accepts the three outcomes as targets and
--    private.load_role_candidate_stages keeps listing a candidacy once an
--    outcome is recorded, so the screen can show it as final. Reasons stay
--    optional for all three outcomes.
-- 4. private.load_roles_dashboard: approved_this_week keeps counting a
--    client approval whose candidate ends in any of the three outcomes. The
--    figure is the client approvals produced this week that still stand; only
--    a correction to client_passed says the approval never happened. A hire, a
--    declined offer or a rejection after the introduction is a later and
--    separate decision, so it must not make a delivered approval disappear
--    from the week retroactively.
--
-- Only the web build reads a terminal row or calls the widened door, so the
-- web runtime minimum moves to this revision. open_candidacy and
-- transition_candidate are recreated with the same signatures and shapes, and
-- no worker reader branches on a pipeline label, so the ledger floor and the
-- worker minimum stay where the previous head left them.
-- ---------------------------------------------------------------------------

do $preconditions$
declare
  state_type constant pg_catalog.oid :=
    'app.candidate_pipeline_state'::pg_catalog.regtype::pg_catalog.oid;
begin
  if (select pg_catalog.array_agg(label.enumlabel::text order by label.enumsortorder)
      from pg_catalog.pg_enum as label
      where label.enumtypid = state_type)
    is distinct from array['surfaced', 'cpl_approved', 'cpl_rejected', 'published',
      'in_sequence', 'replied', 'submitted', 'client_approved', 'client_passed',
      'introduced', 'scheduled', 'interviewing', 'offer']
  then
    raise exception using errcode = '55000',
      message = 'app.candidate_pipeline_state has unexpected labels; reconcile before swapping.';
  end if;

  if (select pg_catalog.array_agg(
        class_row.relname::text || '.' || attribute.attname::text || ':' || attribute.atthasdef::text
        order by class_row.relname::text collate pg_catalog."C",
          attribute.attname::text collate pg_catalog."C")
      from pg_catalog.pg_attribute as attribute
      join pg_catalog.pg_class as class_row on class_row.oid = attribute.attrelid
      where attribute.atttypid in (state_type,
          (select array_type.typarray from pg_catalog.pg_type as array_type
           where array_type.oid = state_type))
        and attribute.attnum > 0
        and not attribute.attisdropped
        and class_row.relkind in ('r', 'p', 'v', 'm', 'f', 'c'))
    is distinct from array['candidacies.current_pipeline_state:true',
      'candidate_state_events.from_state:false', 'candidate_state_events.to_state:false']
  then
    raise exception using errcode = '55000',
      message = 'app.candidate_pipeline_state columns are not the known set; reconcile before swapping.';
  end if;

  if (select pg_catalog.array_agg(function_row.oid::pg_catalog.regprocedure::text
        order by function_row.oid::pg_catalog.regprocedure::text collate pg_catalog."C")
      from pg_catalog.pg_proc as function_row
      where function_row.prorettype = state_type
        or state_type = any (function_row.proargtypes::pg_catalog.oid[])
        or state_type = any (coalesce(function_row.proallargtypes, array[]::pg_catalog.oid[])))
    is distinct from array[
      'private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)',
      'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamp with time zone,uuid,jsonb)',
      'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)']
  then
    raise exception using errcode = '55000',
      message = 'app.candidate_pipeline_state function dependents are not the known set; reconcile before swapping.';
  end if;

  if (select pg_catalog.array_agg(constraint_row.conname::text
        order by constraint_row.conname::text collate pg_catalog."C")
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid in ('app.candidacies'::pg_catalog.regclass,
          'app.candidate_state_events'::pg_catalog.regclass)
        and constraint_row.contype = 'c'
        and exists (
          select 1 from pg_catalog.pg_attribute as attribute
          where attribute.attrelid = constraint_row.conrelid
            and attribute.attnum = any (constraint_row.conkey)
            and attribute.atttypid = state_type))
    is distinct from array['candidate_state_events_initial_check',
      'candidate_state_events_reason_check']
  then
    raise exception using errcode = '55000',
      message = 'app.candidate_pipeline_state check dependents are not the known set; reconcile before swapping.';
  end if;

  if (select pg_catalog.array_agg(index_class.relname::text
        order by index_class.relname::text collate pg_catalog."C")
      from pg_catalog.pg_index as index_row
      join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
      where index_row.indrelid in ('app.candidacies'::pg_catalog.regclass,
          'app.candidate_state_events'::pg_catalog.regclass)
        and (pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%pipeline_state%'
          or pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%from_state%'
          or pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid) like '%to_state%'
          or pg_catalog.pg_get_expr(index_row.indexprs, index_row.indrelid) like '%pipeline_state%'
          or pg_catalog.pg_get_expr(index_row.indexprs, index_row.indrelid) like '%from_state%'
          or pg_catalog.pg_get_expr(index_row.indexprs, index_row.indrelid) like '%to_state%'))
    is distinct from array['candidacies_ready_pool_idx']
  then
    raise exception using errcode = '55000',
      message = 'app.candidate_pipeline_state index dependents are not the known set; reconcile before swapping.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_type as domain_type
    where domain_type.typbasetype = state_type)
  then
    raise exception using errcode = '55000',
      message = 'A domain is built on app.candidate_pipeline_state; reconcile before swapping.';
  end if;

  if pg_catalog.to_regprocedure('private.record_candidate_stage(uuid,uuid,uuid,text,bigint,timestamptz,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_stages(uuid,uuid,uuid)') is null
  then
    raise exception using errcode = '55000',
      message = 'The candidate stage doors are missing; apply the previous migration first.';
  end if;
end
$preconditions$;

-- ---------------------------------------------------------------------------
-- Swap the enum. The two functions that return the type are captured and
-- recreated from the catalogue so their bodies stay identical by
-- construction. Their captured text prints app.candidate_pipeline_state, which
-- names the new type once the rename below has run. Nothing is dropped with
-- cascade.
-- ---------------------------------------------------------------------------
do $swap$
declare
  open_candidacy_definition text;
  transition_candidate_definition text;
begin
  open_candidacy_definition := pg_catalog.pg_get_functiondef(
    'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamp with time zone,uuid,jsonb)'::pg_catalog.regprocedure);
  transition_candidate_definition := pg_catalog.pg_get_functiondef(
    'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)'::pg_catalog.regprocedure);
  if open_candidacy_definition not like '%app.candidate_pipeline_state%'
    or open_candidacy_definition not like '%SECURITY DEFINER%'
    or transition_candidate_definition not like '%app.candidate_pipeline_state%'
    or transition_candidate_definition not like '%SECURITY DEFINER%'
  then
    raise exception using errcode = '55000',
      message = 'The captured candidate transition definitions are not the expected shape.';
  end if;

  drop function private.candidate_transition_is_legal(app.candidate_pipeline_state, app.candidate_pipeline_state);
  drop function private.open_candidacy(uuid, uuid, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, timestamptz, uuid, jsonb);
  drop function private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamptz, uuid, uuid, jsonb);

  alter table app.candidacies alter column current_pipeline_state drop default;
  drop index app.candidacies_ready_pool_idx;
  alter table app.candidate_state_events
    drop constraint candidate_state_events_initial_check,
    drop constraint candidate_state_events_reason_check;

  create type app.candidate_pipeline_state__new as enum (
    'surfaced',
    'cpl_approved',
    'cpl_rejected',
    'published',
    'in_sequence',
    'replied',
    'submitted',
    'client_approved',
    'client_passed',
    'introduced',
    'scheduled',
    'interviewing',
    'offer',
    'hired',
    'offer_declined',
    'rejected_by_client'
  );

  alter table app.candidacies
    alter column current_pipeline_state type app.candidate_pipeline_state__new
      using current_pipeline_state::text::app.candidate_pipeline_state__new;
  alter table app.candidate_state_events
    alter column from_state type app.candidate_pipeline_state__new
      using from_state::text::app.candidate_pipeline_state__new,
    alter column to_state type app.candidate_pipeline_state__new
      using to_state::text::app.candidate_pipeline_state__new;

  drop type app.candidate_pipeline_state;
  alter type app.candidate_pipeline_state__new rename to candidate_pipeline_state;

  revoke all on type app.candidate_pipeline_state
  from public, anon, authenticated, service_role, authenticator;
  grant usage on type app.candidate_pipeline_state
    to provena_web, provena_worker, provena_backup;

  -- Restored unchanged from the baseline.
  alter table app.candidacies
    alter column current_pipeline_state set default 'surfaced';
  create index candidacies_ready_pool_idx
    on app.candidacies (role_id, updated_at)
    where current_pipeline_state = 'cpl_approved';
  alter table app.candidate_state_events
    add constraint candidate_state_events_initial_check check (
      (sequence_number = 1 and from_state is null and to_state = 'surfaced')
      or (sequence_number > 1 and from_state is not null)
    ),
    add constraint candidate_state_events_reason_check check (
      to_state not in ('cpl_rejected', 'client_passed')
      or (reason is not null and pg_catalog.btrim(reason) <> '')
    );

  execute open_candidacy_definition;
  execute transition_candidate_definition;
end
$swap$;

revoke all privileges on function private.open_candidacy(uuid, uuid, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, timestamptz, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
revoke all privileges on function private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamptz, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
-- Operator actions move candidates from the web app; provider ingestion and
-- scheduled work move them from the workflow app.
grant execute on function private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamptz, uuid, uuid, jsonb)
to provena_web, provena_worker;

create function private.candidate_transition_is_legal(p_from app.candidate_pipeline_state, p_to app.candidate_pipeline_state)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select exists (
    select 1
    from (
      values
        ('surfaced', 'cpl_approved'),
        ('surfaced', 'cpl_rejected'),
        ('cpl_approved', 'published'),
        -- LinkedIn-only candidates are published and worked in HeyReach; they
        -- never enter an email sequence, so their reply arrives from published.
        ('published', 'in_sequence'),
        ('published', 'replied'),
        ('in_sequence', 'replied'),
        ('replied', 'submitted'),
        ('submitted', 'client_approved'),
        ('submitted', 'client_passed'),
        ('client_passed', 'client_approved'),
        ('client_approved', 'client_passed'),
        -- Roles with client review switched off (V1-CLI-11) record a bypassed
        -- Submission and introduce without any client decision.
        ('submitted', 'introduced'),
        ('client_approved', 'introduced'),
        ('introduced', 'scheduled'),
        ('scheduled', 'interviewing'),
        ('interviewing', 'offer'),
        -- The client's answer after the introduction. hired, offer_declined
        -- and rejected_by_client have no successor. introduced ->
        -- rejected_by_client covers a Role with client review switched off,
        -- where the introduction is the client's first look.
        ('offer', 'hired'),
        ('offer', 'offer_declined'),
        ('offer', 'rejected_by_client'),
        ('interviewing', 'rejected_by_client'),
        ('scheduled', 'rejected_by_client'),
        ('introduced', 'rejected_by_client')
    ) as legal (from_state, to_state)
    where legal.from_state::app.candidate_pipeline_state = p_from
      and legal.to_state::app.candidate_pipeline_state = p_to
  )
$function$;

revoke all privileges on function private.candidate_transition_is_legal(app.candidate_pipeline_state, app.candidate_pipeline_state)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create or replace function private.record_candidate_stage(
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
    or p_to_state not in ('scheduled', 'interviewing', 'offer', 'hired',
      'offer_declined', 'rejected_by_client')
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
  'PRO-349. Member door: records scheduled, interviewing, offer, or the final outcome hired, offer_declined or rejected_by_client, for one candidacy through private.transition_candidate (source_type stage_update, source_id the idempotency key). Checks the active Member pair, an unarchived Role in an active Company, the lock_version compare-and-set and the legal edge (hired, offer_declined and rejected_by_client have no successor), then writes the audit row and a 24 hour idempotency record. The note is optional for every target. Outcomes: recorded, replayed, actor_forbidden, invalid_request, not_found, role_inactive, idempotency_conflict, state_conflict, illegal_transition. Web runtime only.';

create or replace function private.load_role_candidate_stages(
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
      'offer'::app.candidate_pipeline_state,
      'hired'::app.candidate_pipeline_state,
      'offer_declined'::app.candidate_pipeline_state,
      'rejected_by_client'::app.candidate_pipeline_state)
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
  'PRO-349. Reads, for one Role in an active Company, every candidacy currently at introduced, scheduled, interviewing, offer, hired, offer_declined or rejected_by_client: id, full name, state, lock_version as text, the current state event id and when that state began. One loaded row with a null row_json when there are none. Outcomes: loaded, actor_forbidden, role_not_found. Active-Member-pair checked; web runtime only.';

-- approved_this_week keeps a client approval whose candidate has since been
-- hired, declined an offer or been rejected by the client. See the header.
do $patch$
declare
  definition text;
  marker text := $old$'interviewing'::app.candidate_pipeline_state,
          'offer'::app.candidate_pipeline_state
        )$old$;
  replacement text := $new$'interviewing'::app.candidate_pipeline_state,
          'offer'::app.candidate_pipeline_state,
          'hired'::app.candidate_pipeline_state,
          'offer_declined'::app.candidate_pipeline_state,
          'rejected_by_client'::app.candidate_pipeline_state
        )$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.load_roles_dashboard(uuid,uuid,text,timestamptz)'::pg_catalog.regprocedure
  ) into strict definition;
  if pg_catalog.length(definition) - pg_catalog.length(
    pg_catalog.replace(definition, marker, '')
  ) <> pg_catalog.length(marker) then
    raise exception 'Unexpected load_roles_dashboard approval projection';
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamptz,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamptz,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.candidate_transition_is_legal(app.candidate_pipeline_state,app.candidate_pipeline_state)') is null
    or pg_catalog.to_regprocedure('private.record_candidate_stage(uuid,uuid,uuid,text,bigint,timestamptz,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_role_candidate_stages(uuid,uuid,uuid)') is null
  then
    raise exception 'PRO-349: a candidate transition function this migration relies on is missing';
  end if;
  if pg_catalog.cardinality(pg_catalog.enum_range(null::app.candidate_pipeline_state)) <> 16
    or not private.candidate_transition_is_legal('offer', 'hired')
    or private.candidate_transition_is_legal('hired', 'offer')
    or private.candidate_transition_is_legal('rejected_by_client', 'offer')
  then
    raise exception 'PRO-349: the candidate pipeline swap did not produce the expected graph';
  end if;
  if pg_catalog.to_regclass('app.candidacies_ready_pool_idx') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid = 'app.candidate_state_events'::pg_catalog.regclass
          and constraint_row.conname in ('candidate_state_events_initial_check',
            'candidate_state_events_reason_check')) <> 2
  then
    raise exception 'PRO-349: a candidate pipeline index or check was not restored';
  end if;
end
$check$;

-- The ledger floor and the worker minimum stay: see the header.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012030000', '20261010000000', null);

reset search_path;
reset role;

commit;
