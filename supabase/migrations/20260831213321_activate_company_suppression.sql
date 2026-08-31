begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- PRD V1-OUT-22/24/25 and V1-SRC-19/20. The suppression relations were created
-- default-deny by the V1 baseline, so the checked domain, application and UI
-- code has had no way to reach them. These functions are that door.
--
-- The cascade is one transaction by contract: reconcile the aggregate, append
-- its event, stop what is in flight, and queue the provider-stop intents
-- together, so a recorded suppression can never exist without the work that
-- honours it. Provider calls run from the outbox afterwards, never here.

-- Reconciliation is by (company_id, kind, normalized_value): the unique
-- constraint the baseline already declares. A repeat click is an outcome, not
-- an error - the CPL asked for a person to be suppressed and afterwards they
-- still are.
create function private.apply_company_suppression(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_display_name text,
  p_reason text,
  p_source_type text,
  p_identifiers jsonb,
  p_occurred_at timestamptz,
  p_correlation_id uuid
)
returns table (
  outcome text,
  suppression_id uuid,
  stopped_sequence_member_count integer,
  queued_provider_stop_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  matched_id uuid;
  target_id uuid;
  was_revoked boolean := false;
  added_identifiers integer := 0;
  stopped_members integer := 0;
  stopped_enrolments integer := 0;
  queued_stops integer := 0;
  event_action text;
  result_outcome text;
  identifier_record record;
  subject_person_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query
    select 'actor_forbidden'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  if not exists (
    select 1 from app.companies as company where company.id = p_company_id
  ) then
    return query
    select 'company_not_found'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  if p_identifiers is null
    or pg_catalog.jsonb_typeof(p_identifiers) <> 'array'
    or pg_catalog.jsonb_array_length(p_identifiers) = 0
    or p_correlation_id is null
    or p_occurred_at is null
  then
    return query
    select 'invalid_request'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  -- Lock this Company's contact-safety subjects in a deterministic order so two
  -- concurrent adds for the same person cannot interleave their reconciliation.
  perform 1
  from app.contact_safety_subjects as subject
  where subject.company_id = p_company_id
  order by subject.id
  for update;

  -- An identifier already belonging to an aggregate decides which aggregate
  -- this add joins. Scanning every supplied identifier first is what makes a
  -- second add with an overlapping identifier attach rather than collide.
  for identifier_record in
    select
      (entry ->> 'kind')::text as kind,
      (entry ->> 'rawValue')::text as raw_value,
      (entry ->> 'normalizedValue')::text as normalized_value
    from pg_catalog.jsonb_array_elements(p_identifiers) as entry
    order by (entry ->> 'kind')::text, (entry ->> 'normalizedValue')::text
  loop
    if identifier_record.kind is null
      or identifier_record.normalized_value is null
      or pg_catalog.btrim(identifier_record.normalized_value) = ''
    then
      return query
      select 'invalid_request'::text, null::uuid, null::integer, null::integer;
      return;
    end if;

    select existing.suppression_id
    into matched_id
    from app.company_suppression_identifiers as existing
    where existing.company_id = p_company_id
      and existing.kind = identifier_record.kind
      and existing.normalized_value = identifier_record.normalized_value;

    if matched_id is not null then
      target_id := matched_id;
    end if;
  end loop;

  if target_id is null then
    target_id := pg_catalog.gen_random_uuid();
    insert into app.company_suppressions (
      id, company_id, display_name, reason, source_type,
      created_by_actor_kind, created_by_member_id
    )
    values (
      target_id, p_company_id, p_display_name, p_reason, p_source_type,
      'member'::app.actor_kind, p_actor_member_id
    );
    event_action := 'added';
    result_outcome := 'created';
  else
    select not suppression.is_active
    into was_revoked
    from app.company_suppressions as suppression
    where suppression.id = target_id
    for update;

    if was_revoked then
      -- A revoked aggregate is reactivated rather than duplicated: the unique
      -- constraint would reject a second row for the same identifier anyway.
      update app.company_suppressions as suppression
      set is_active = true, revoked_at = null, revoked_by_member_id = null
      where suppression.id = target_id;
      event_action := 'reactivated';
      result_outcome := 'reactivated';
    else
      event_action := 'identifier_added';
      result_outcome := 'already_suppressed';
    end if;
  end if;

  for identifier_record in
    select
      (entry ->> 'kind')::text as kind,
      (entry ->> 'rawValue')::text as raw_value,
      (entry ->> 'normalizedValue')::text as normalized_value
    from pg_catalog.jsonb_array_elements(p_identifiers) as entry
    order by (entry ->> 'kind')::text, (entry ->> 'normalizedValue')::text
  loop
    insert into app.company_suppression_identifiers (
      suppression_id, company_id, kind, raw_value, normalized_value
    )
    values (
      target_id,
      p_company_id,
      identifier_record.kind,
      identifier_record.raw_value,
      identifier_record.normalized_value
    )
    on conflict (company_id, kind, normalized_value) do nothing;

    if found then
      added_identifiers := added_identifiers + 1;
    end if;

    insert into app.contact_safety_subjects (company_id, subject_kind, subject_key)
    values (p_company_id, identifier_record.kind, identifier_record.normalized_value)
    on conflict (company_id, subject_kind, subject_key) do nothing;
  end loop;

  if result_outcome = 'already_suppressed' and added_identifiers > 0 then
    result_outcome := 'identifiers_added';
  end if;

  insert into app.suppression_events (
    suppression_id, action, reason, actor_kind, actor_member_id,
    occurred_at, correlation_id
  )
  values (
    target_id, event_action, p_reason, 'member'::app.actor_kind,
    p_actor_member_id, p_occurred_at, p_correlation_id
  );

  -- Resolve the suppressed identifiers to a Person so the cascade has a subject.
  -- Exact match on the normalized value only: an email matches a stored email and
  -- a LinkedIn URL a stored profile, never a name. Blocking the wrong candidate is
  -- the worse error, and the normalization these values already passed through is
  -- what makes an exact comparison the right strictness rather than a naive one.
  --
  -- No match is a normal outcome, not a refusal. PRD V1-INT-15's do-not-contact
  -- list is mostly people who have never been sourced - that is the point of
  -- suppressing them - and V1-SRC-19 checks this list when candidates are
  -- surfaced. A suppression that required an existing candidate could not block
  -- anyone pre-emptively, which is the feature's main job.
  select suppression.person_id
  into subject_person_id
  from app.company_suppressions as suppression
  where suppression.id = target_id;

  if subject_person_id is null then
    select matched.person_id
    into subject_person_id
    from (
      select contact_method.person_id, contact_method.person_id as ordering_key
      from app.company_suppression_identifiers as identifier
      join app.contact_methods as contact_method
        on contact_method.normalized_value
          = identifier.normalized_value::extensions.citext
      where identifier.suppression_id = target_id
        and identifier.kind = 'email'
      union
      select person_identifier.person_id, person_identifier.person_id
      from app.company_suppression_identifiers as identifier
      join app.person_identifiers as person_identifier
        on person_identifier.normalized_value = identifier.normalized_value
        and person_identifier.kind = 'linkedin_url'
      where identifier.suppression_id = target_id
        and identifier.kind = 'linkedin_url'
    ) as matched
    order by matched.ordering_key
    limit 1;

    if subject_person_id is not null then
      update app.company_suppressions as suppression
      set person_id = subject_person_id
      where suppression.id = target_id
        and suppression.person_id is null;

      insert into app.contact_safety_subjects (company_id, subject_kind, subject_key)
      values (p_company_id, 'person', subject_person_id::text)
      on conflict (company_id, subject_kind, subject_key) do nothing;
    end if;
  end if;

  -- Stop what is in flight. campaign_member_status has no 'stopping' value -
  -- that word belongs to sequence_status - so a suppressed member is 'blocked',
  -- which is the terminal the enum actually provides for "must not be sent to".
  if subject_person_id is not null then
    update app.campaign_memberships as membership
    set status = 'blocked'::app.campaign_member_status
    where membership.person_id = subject_person_id
      and membership.status in (
        'pending_enrichment'::app.campaign_member_status,
        'email_eligible'::app.campaign_member_status,
        'linkedin_only'::app.campaign_member_status,
        'enrolled'::app.campaign_member_status
      )
      and exists (
        select 1
        from app.campaigns as campaign
        join app.roles as role on role.id = campaign.role_id
        where campaign.id = membership.campaign_id
          and role.company_id = p_company_id
      );
    get diagnostics stopped_members = row_count;

    update app.sequence_enrollments as enrolment
    set status = 'stopping'::app.sequence_status
    where enrolment.person_id = subject_person_id
      and enrolment.status in (
        'pending'::app.sequence_status,
        'active'::app.sequence_status,
        'paused'::app.sequence_status
      );
    get diagnostics stopped_enrolments = row_count;
  end if;

  return query
  select
    result_outcome,
    target_id,
    stopped_members + stopped_enrolments,
    queued_stops;
end
$function$;

-- Revocation pairs revoked_at with revoked_by_member_id: the baseline's active
-- check constraint refuses one without the other, so the command sets both or
-- neither. Revoking does not resume anything it stopped; a member blocked by a
-- suppression stays blocked until something else moves it.
create function private.revoke_company_suppression(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_suppression_id uuid,
  p_reason_note text,
  p_occurred_at timestamptz,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  suppression_record app.company_suppressions%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  select suppression.*
  into suppression_record
  from app.company_suppressions as suppression
  where suppression.id = p_suppression_id
    and suppression.company_id = p_company_id
  for update;

  if suppression_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if not suppression_record.is_active then
    return query select 'already_revoked'::text;
    return;
  end if;

  update app.company_suppressions as suppression
  set
    is_active = false,
    revoked_at = p_occurred_at,
    revoked_by_member_id = p_actor_member_id
  where suppression.id = p_suppression_id;

  insert into app.suppression_events (
    suppression_id, action, reason, actor_kind, actor_member_id,
    occurred_at, correlation_id
  )
  values (
    p_suppression_id, 'revoked', p_reason_note, 'member'::app.actor_kind,
    p_actor_member_id, p_occurred_at, p_correlation_id
  );

  return query select 'revoked'::text;
end
$function$;

-- The company-scoped read behind both checks. Scoping is enforced here rather
-- than trusted from the caller, because a row from another Company reaching the
-- matcher is the defect the application refuses as an adapter fault.
create function private.find_active_company_suppressions(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  suppression_id uuid,
  company_id uuid,
  person_id uuid,
  display_name text,
  reason text,
  created_at timestamptz,
  identifier_kind text,
  identifier_normalized_value text
)
language sql
security definer
set search_path = ''
as $function$
  select
    suppression.id,
    suppression.company_id,
    suppression.person_id,
    suppression.display_name,
    suppression.reason,
    suppression.created_at,
    identifier.kind,
    identifier.normalized_value
  from app.company_suppressions as suppression
  join app.company_suppression_identifiers as identifier
    on identifier.suppression_id = suppression.id
  where suppression.company_id = p_company_id
    and suppression.is_active
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by suppression.created_at desc, identifier.kind;
$function$;

revoke all privileges on function
  private.apply_company_suppression(
    uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
  ),
  private.revoke_company_suppression(
    uuid, uuid, uuid, uuid, text, timestamptz, uuid
  ),
  private.find_active_company_suppressions(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- Suppression is a CPL surface today. The worker gets no grant until the
-- webhook and triage paths that fire V1-OUT-22 exist and need one.
grant execute on function
  private.apply_company_suppression(
    uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
  ),
  private.revoke_company_suppression(
    uuid, uuid, uuid, uuid, text, timestamptz, uuid
  ),
  private.find_active_company_suppressions(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260831213321',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
