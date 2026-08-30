begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- The candidate pipeline is the contract both delivery tracks share, so its
-- legal graph is enforced here as well as in packages/domain. A caller that
-- reaches the database directly still cannot record an impossible history.
create function private.candidate_transition_is_legal(
  p_from app.candidate_pipeline_state,
  p_to app.candidate_pipeline_state
)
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
        -- Roles with client review switched off (V1-CLI-11) record a bypassed
        -- Submission and introduce without any client decision.
        ('submitted', 'introduced'),
        ('client_approved', 'introduced'),
        ('introduced', 'scheduled'),
        ('scheduled', 'interviewing'),
        ('interviewing', 'offer')
    ) as legal (from_state, to_state)
    where legal.from_state::app.candidate_pipeline_state = p_from
      and legal.to_state::app.candidate_pipeline_state = p_to
  )
$function$;

-- Opening a candidacy is a creation, not a transition: it writes the row and
-- its sequence-1 'surfaced' event together so no candidacy can ever exist
-- without the event its current state points at.
create function private.open_candidacy(
  p_role_id uuid,
  p_person_id uuid,
  p_actor_kind app.actor_kind,
  p_actor_member_id uuid,
  p_actor_person_id uuid,
  p_external_actor_id uuid,
  p_actor_provider_connection_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_occurred_at timestamptz,
  p_correlation_id uuid,
  p_metadata_json jsonb
)
returns table (
  outcome text,
  candidacy_id uuid,
  state_event_id uuid,
  pipeline_state app.candidate_pipeline_state,
  sequence_number bigint,
  lock_version bigint,
  occurred_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_company_id uuid;
  existing app.candidacies%rowtype;
  new_candidacy_id uuid := pg_catalog.gen_random_uuid();
  new_event_id uuid := pg_catalog.gen_random_uuid();
  effective_occurred_at timestamptz :=
    coalesce(p_occurred_at, pg_catalog.transaction_timestamp());
begin
  if p_source_type is null or pg_catalog.btrim(p_source_type) = '' then
    return query
    select
      'source_required'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  select role_row.company_id
  into role_company_id
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_company_id is null then
    return query
    select
      'role_not_found'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  select candidacy_row.*
  into existing
  from app.candidacies as candidacy_row
  where candidacy_row.role_id = p_role_id
    and candidacy_row.person_id = p_person_id
  for update;

  if existing.id is not null then
    return query
    select
      'already_open'::text,
      existing.id,
      existing.current_state_event_id,
      existing.current_pipeline_state,
      (
        select event_row.sequence_number
        from app.candidate_state_events as event_row
        where event_row.id = existing.current_state_event_id
      ),
      existing.lock_version,
      existing.surfaced_at;
    return;
  end if;

  insert into app.candidacies (
    id,
    role_id,
    person_id,
    current_pipeline_state,
    current_state_event_id,
    surfaced_at
  )
  values (
    new_candidacy_id,
    p_role_id,
    p_person_id,
    'surfaced'::app.candidate_pipeline_state,
    new_event_id,
    effective_occurred_at
  );

  insert into app.candidate_state_events (
    id,
    candidacy_id,
    sequence_number,
    role_id,
    company_id,
    from_state,
    to_state,
    actor_kind,
    actor_member_id,
    actor_person_id,
    external_actor_id,
    actor_provider_connection_id,
    source_type,
    source_id,
    reason,
    correlation_id,
    occurred_at,
    metadata_json
  )
  values (
    new_event_id,
    new_candidacy_id,
    1,
    p_role_id,
    role_company_id,
    null,
    'surfaced'::app.candidate_pipeline_state,
    p_actor_kind,
    p_actor_member_id,
    p_actor_person_id,
    p_external_actor_id,
    p_actor_provider_connection_id,
    pg_catalog.btrim(p_source_type),
    p_source_id,
    null,
    p_correlation_id,
    effective_occurred_at,
    p_metadata_json
  );

  return query
  select
    'opened'::text,
    new_candidacy_id,
    new_event_id,
    'surfaced'::app.candidate_pipeline_state,
    1::bigint,
    0::bigint,
    effective_occurred_at;
end
$function$;

-- The only door for a state change. It appends the event and moves the
-- candidacy in one transaction, so the log can never disagree with the row.
--
-- p_expected_lock_version is optional. Operator actions pass the version the
-- screen was rendered from and get a conflict when someone else moved first;
-- provider ingestion has no such version and passes null, serializing on the
-- row lock alone.
--
-- Callers that must emit a side effect append their app.outbox_events row in
-- the same transaction as this call. The outbox intent is feature-specific, so
-- it deliberately is not a parameter here.
create function private.transition_candidate(
  p_candidacy_id uuid,
  p_to_state app.candidate_pipeline_state,
  p_actor_kind app.actor_kind,
  p_actor_member_id uuid,
  p_actor_person_id uuid,
  p_external_actor_id uuid,
  p_actor_provider_connection_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_reason text,
  p_expected_lock_version bigint,
  p_occurred_at timestamptz,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_metadata_json jsonb
)
returns table (
  outcome text,
  candidacy_id uuid,
  state_event_id uuid,
  from_state app.candidate_pipeline_state,
  to_state app.candidate_pipeline_state,
  sequence_number bigint,
  lock_version bigint,
  occurred_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target app.candidacies%rowtype;
  replay app.candidate_state_events%rowtype;
  normalized_source_type text;
  normalized_reason text;
  next_sequence bigint;
  new_event_id uuid := pg_catalog.gen_random_uuid();
  effective_occurred_at timestamptz :=
    coalesce(p_occurred_at, pg_catalog.transaction_timestamp());
begin
  normalized_source_type := pg_catalog.btrim(coalesce(p_source_type, ''));
  normalized_reason := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');

  if normalized_source_type = '' then
    return query
    select
      'source_required'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  select candidacy_row.*
  into target
  from app.candidacies as candidacy_row
  where candidacy_row.id = p_candidacy_id
  for update;

  if target.id is null then
    return query
    select
      'not_found'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  -- A retried webhook or replayed job carries the same source. Return the
  -- event it already wrote instead of failing on the unique index, so retries
  -- are safe without the caller tracking what it has already delivered.
  if p_source_id is not null then
    select event_row.*
    into replay
    from app.candidate_state_events as event_row
    where event_row.source_type = normalized_source_type
      and event_row.source_id = p_source_id
      and event_row.to_state = p_to_state;

    if replay.id is not null then
      if replay.candidacy_id <> p_candidacy_id then
        return query
        select
          'source_conflict'::text,
          null::uuid,
          null::uuid,
          null::app.candidate_pipeline_state,
          null::app.candidate_pipeline_state,
          null::bigint,
          null::bigint,
          null::timestamptz;
        return;
      end if;

      return query
      select
        'already_applied'::text,
        target.id,
        replay.id,
        replay.from_state,
        replay.to_state,
        replay.sequence_number,
        target.lock_version,
        replay.occurred_at;
      return;
    end if;
  end if;

  if p_expected_lock_version is not null
    and target.lock_version <> p_expected_lock_version then
    return query
    select
      'conflict'::text,
      null::uuid,
      null::uuid,
      null::app.candidate_pipeline_state,
      null::app.candidate_pipeline_state,
      null::bigint,
      null::bigint,
      null::timestamptz;
    return;
  end if;

  if not private.candidate_transition_is_legal(
    target.current_pipeline_state,
    p_to_state
  ) then
    return query
    select
      'illegal_transition'::text,
      target.id,
      null::uuid,
      target.current_pipeline_state,
      p_to_state,
      null::bigint,
      target.lock_version,
      null::timestamptz;
    return;
  end if;

  if p_to_state in (
    'cpl_rejected'::app.candidate_pipeline_state,
    'client_passed'::app.candidate_pipeline_state
  ) and normalized_reason is null then
    return query
    select
      'reason_required'::text,
      target.id,
      null::uuid,
      target.current_pipeline_state,
      p_to_state,
      null::bigint,
      target.lock_version,
      null::timestamptz;
    return;
  end if;

  select coalesce(pg_catalog.max(event_row.sequence_number), 0) + 1
  into next_sequence
  from app.candidate_state_events as event_row
  where event_row.candidacy_id = p_candidacy_id;

  insert into app.candidate_state_events (
    id,
    candidacy_id,
    sequence_number,
    role_id,
    company_id,
    from_state,
    to_state,
    actor_kind,
    actor_member_id,
    actor_person_id,
    external_actor_id,
    actor_provider_connection_id,
    source_type,
    source_id,
    reason,
    correlation_id,
    causation_id,
    occurred_at,
    metadata_json
  )
  select
    new_event_id,
    target.id,
    next_sequence,
    target.role_id,
    role_row.company_id,
    target.current_pipeline_state,
    p_to_state,
    p_actor_kind,
    p_actor_member_id,
    p_actor_person_id,
    p_external_actor_id,
    p_actor_provider_connection_id,
    normalized_source_type,
    p_source_id,
    normalized_reason,
    p_correlation_id,
    p_causation_id,
    effective_occurred_at,
    p_metadata_json
  from app.roles as role_row
  where role_row.id = target.role_id;

  update app.candidacies as candidacy_row
  set
    current_pipeline_state = p_to_state,
    current_state_event_id = new_event_id,
    lock_version = candidacy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where candidacy_row.id = target.id
  returning candidacy_row.lock_version into target.lock_version;

  return query
  select
    'transitioned'::text,
    target.id,
    new_event_id,
    target.current_pipeline_state,
    p_to_state,
    next_sequence,
    target.lock_version,
    effective_occurred_at;
end
$function$;

revoke all privileges on function
  private.candidate_transition_is_legal(
    app.candidate_pipeline_state,
    app.candidate_pipeline_state
  ),
  private.open_candidacy(
    uuid, uuid, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid,
    timestamptz, uuid, jsonb
  ),
  private.transition_candidate(
    uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid,
    text, uuid, text, bigint, timestamptz, uuid, uuid, jsonb
  )
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

-- Operator actions move candidates from the web app; provider ingestion and
-- scheduled work move them from the workflow app.
grant execute on function
  private.transition_candidate(
    uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid,
    text, uuid, text, bigint, timestamptz, uuid, uuid, jsonb
  )
to provena_web, provena_worker;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260830215826',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
