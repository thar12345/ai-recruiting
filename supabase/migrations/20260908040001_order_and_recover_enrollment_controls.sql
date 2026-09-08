-- M11 follow-up: put lead controls in M9's ordinal lane, remove the
-- suppression/settlement lock inversion, and make open safety intent recoverable.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

alter table app.enrollment_control_transitions
  drop constraint enrollment_control_transitions_failure_check,
  add column control_request_id uuid
    references app.provider_campaign_control_requests(id) on delete restrict,
  add column owner_claim_generation bigint,
  add column effect_claim_token uuid,
  add column effect_claim_generation bigint,
  add column claim_mode text,
  add constraint enrollment_control_transitions_control_request_key
    unique (control_request_id),
  add constraint enrollment_control_transitions_queue_claim_check check ((
    (claim_token is null and owner_claim_generation is null
      and effect_claim_token is null and effect_claim_generation is null
      and claim_mode is null)
    or (claim_token is not null and owner_claim_generation >= 1
      and effect_claim_token is not null and effect_claim_generation >= 1
      and claim_mode in ('perform', 'reconcile'))
  ) is true),
  add constraint enrollment_control_transitions_failure_check check ((
    (state = 'failed' and failure_code is not null)
    or (state = 'ambiguous'
      and failure_code = 'provider_rejected_permanently')
    or (state not in ('failed', 'ambiguous') and failure_code is null)
    or (state = 'ambiguous' and failure_code is null)
  ) is true);

comment on column app.enrollment_control_transitions.control_request_id is
  'Current M9 ordinal-lane request. A settled or abandoned attempt is replaced under the transition lock; the transition remains the durable safety intent.';
comment on column app.enrollment_control_transitions.claim_mode is
  'M9 effect claim mode. perform permits one provider mutation; reconcile permits readback only.';

-- Suppression supersedes Resume from inside the existing transition update.
-- Do not merely clear the transition token: that strands the M9 request and
-- provider owner ahead of the mandatory Stop. The cascade already holds the
-- enrollment and transition locks, so this trigger continues the single M11
-- order through request then provider. A queued, undispatched Resume is simply
-- abandoned; a claimed Resume is settled as not-dispatched or ambiguous with
-- its exact persisted owner/effect fences.
create or replace function private.guard_enrollment_control_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  settled record;
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Enrollment control transitions are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.sequence_enrollment_id is distinct from old.sequence_enrollment_id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.role_id is distinct from old.role_id
    or new.company_id is distinct from old.company_id
    or new.campaign_membership_id is distinct from old.campaign_membership_id
    or new.person_id is distinct from old.person_id
    or new.contact_method_id is distinct from old.contact_method_id
    or new.kind is distinct from old.kind
    or new.cause is distinct from old.cause
    or new.control_generation is distinct from old.control_generation
    or new.desired_target is distinct from old.desired_target
    or new.request_hash is distinct from old.request_hash
    or new.actor_kind is distinct from old.actor_kind
    or new.actor_member_id is distinct from old.actor_member_id
    or new.actor_provider_connection_id is distinct from old.actor_provider_connection_id
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition inputs are immutable.';
  end if;
  if old.state in ('done', 'failed', 'superseded')
    and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition is already settled.';
  end if;

  if old.kind = 'resume' and old.state not in ('done', 'failed', 'superseded')
    and new.state = 'superseded' and old.control_request_id is not null then
    select request.* into request_row
    from app.provider_campaign_control_requests as request
    where request.id = old.control_request_id for update;

    if request_row.state = 'queued' then
      update app.provider_campaign_control_requests as request
      set state = 'abandoned', updated_at = pg_catalog.transaction_timestamp()
      where request.id = request_row.id;
    elsif request_row.state = 'claimed' then
      if old.claim_token is null
        or request_row.claim_token is distinct from old.claim_token
        or request_row.claim_generation is distinct from old.owner_claim_generation then
        raise exception using errcode = '55000',
          message = 'Claimed Resume queue fence is inconsistent.';
      end if;
      select * into settled from private.settle_provider_campaign_control(
        request_row.id, old.claim_token, old.owner_claim_generation,
        old.effect_claim_token, old.effect_claim_generation,
        case when old.dispatched_at is null then 'not_dispatched' else 'ambiguous' end,
        case when old.dispatched_at is null then 'not_dispatched' else 'provider_unknown' end,
        null
      );
      if settled.outcome <> 'settled' then
        raise exception using errcode = '55000',
          message = 'Claimed Resume could not be fenced before mandatory Stop.';
      end if;
    end if;

    new.claimed_by := null;
    new.claim_token := null;
    new.lease_expires_at := null;
    new.owner_claim_generation := null;
    new.effect_claim_token := null;
    new.effect_claim_generation := null;
    new.claim_mode := null;
  end if;
  return new;
end
$function$;

create function private.ensure_enrollment_control_request(p_transition_id uuid)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  request_row app.provider_campaign_control_requests%rowtype;
  provider_generation bigint;
  request_id uuid;
  enqueue_result record;
begin
  -- M11 lock order: enrollment (when needed), transition, control request,
  -- provider campaign. This helper starts at transition because it never locks
  -- an enrollment. No M11 path holds a later lock while requesting an earlier.
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null then return null; end if;

  if transition_row.control_request_id is not null then
    select request.* into request_row
    from app.provider_campaign_control_requests as request
    where request.id = transition_row.control_request_id;
    if request_row.id is not null
      and request_row.state in ('queued', 'claimed') then
      return request_row.id;
    end if;
  end if;

  select campaign.desired_generation into provider_generation
  from app.provider_campaigns as campaign
  where campaign.id = transition_row.provider_campaign_id;
  if provider_generation is null then return null; end if;

  request_id := pg_catalog.gen_random_uuid();
  select * into enqueue_result
  from private.enqueue_provider_campaign_control(
    request_id, transition_row.provider_campaign_id,
    'enrollment_control_transition', transition_row.id,
    case transition_row.kind when 'stop' then 'lead_stop' else 'lead_resume' end,
    transition_row.request_hash, provider_generation
  );
  if enqueue_result.outcome <> 'enqueued' then return null; end if;

  update app.enrollment_control_transitions as transition
  set control_request_id = request_id
  where transition.id = transition_row.id;
  return request_id;
end
$function$;

create or replace function private.append_enrollment_control_event(
  p_transition_id uuid, p_correlation_id uuid
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  event_id uuid;
  event_name text;
  request_id uuid;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Enrollment control event input is invalid.';
  end if;

  request_id := private.ensure_enrollment_control_request(transition_row.id);
  if request_id is null then
    raise exception using errcode = '55000',
      message = 'Enrollment control request could not be queued.';
  end if;
  if transition_row.outbox_event_id is not null then
    return transition_row.outbox_event_id;
  end if;

  event_id := pg_catalog.gen_random_uuid();
  event_name := case transition_row.kind
    when 'stop' then 'provena/enrollment.stop.requested.v1'
    else 'provena/enrollment.resume.requested.v1'
  end;
  insert into app.outbox_events(
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    event_id, 'enrollment_control_transition', transition_row.id, event_name,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', event_id,
      'companyId', transition_row.company_id, 'roleId', transition_row.role_id,
      'candidacyId', null, 'recordId', transition_row.id
    ), 1, event_name || ':' || transition_row.id::text, p_correlation_id
  );
  update app.enrollment_control_transitions as transition
  set outbox_event_id = event_id where transition.id = transition_row.id;
  return event_id;
end
$function$;

create function private.claim_enrollment_control_request(
  p_transition_id uuid, p_worker_id text, p_owner_token uuid,
  p_effect_token uuid, p_lease_seconds integer
)
returns table(
  outcome text, transition_id uuid, kind text, cause text,
  control_generation bigint, control_request_id uuid,
  owner_generation bigint, effect_claim_token uuid,
  effect_generation bigint, claim_mode text,
  provider_connection_id uuid, provider_campaign_id uuid,
  provider_campaign_external_id text, lead_email text, correlation_id uuid
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  queue_claim record;
  request_id uuid;
  external_campaign text;
  address_value text;
  event_correlation uuid;
begin
  if p_transition_id is null or p_owner_token is null or p_effect_token is null
    or nullif(pg_catalog.btrim(p_worker_id), '') is null
    or p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 300 then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text,
      null::bigint, null::uuid, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;

  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text,
      null::bigint, null::uuid, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.failure_code = 'provider_rejected_permanently' then
    return query select 'operator_required'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.claim_token is not null
    and transition_row.lease_expires_at > pg_catalog.clock_timestamp() then
    return query select 'in_flight'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    return query select 'ineligible'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  request_id := private.ensure_enrollment_control_request(transition_row.id);
  if request_id is null then
    return query select 'scope_unavailable'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      null::uuid, null::bigint, null::uuid, null::bigint, null::text,
      null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  -- Reload scope before acquiring either queue fence. A malformed transition
  -- must not strand the ordinal lane or a provider effect claim.
  select mapping.external_id, contact.normalized_value, event.correlation_id
  into external_campaign, address_value, event_correlation
  from app.provider_campaigns as campaign
  join app.provider_object_mappings as mapping
    on mapping.id = campaign.provider_mapping_id
    and mapping.provider_connection_id = campaign.provider_connection_id
    and mapping.object_type = 'campaign'
  join app.contact_methods as contact
    on contact.id = transition_row.contact_method_id
    and contact.person_id = transition_row.person_id
  left join app.outbox_events as event on event.id = transition_row.outbox_event_id
  where campaign.id = transition_row.provider_campaign_id;
  if external_campaign is null or address_value is null then
    return query select 'scope_unavailable'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      request_id, null::bigint, null::uuid, null::bigint, null::text,
      null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;

  select * into queue_claim from private.claim_provider_campaign_control(
    request_id, p_owner_token, p_effect_token, p_lease_seconds
  );
  if queue_claim.outcome <> 'claimed' then
    return query select
      case queue_claim.outcome
        when 'predecessor_unresolved' then 'predecessor_unresolved'
        when 'in_flight' then 'in_flight'
        when 'stale' then 'retry'
        else 'scope_unavailable'
      end,
      transition_row.id, transition_row.kind, transition_row.cause,
      transition_row.control_generation, request_id, null::bigint, null::uuid,
      null::bigint, null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  update app.enrollment_control_transitions as transition
  set state = 'running', claimed_by = pg_catalog.btrim(p_worker_id),
    claim_token = p_owner_token, lease_expires_at = queue_claim.expires_at,
    owner_claim_generation = queue_claim.owner_generation,
    effect_claim_token = p_effect_token,
    effect_claim_generation = queue_claim.effect_generation,
    claim_mode = queue_claim.mode
  where transition.id = transition_row.id;

  return query select 'claimed'::text, transition_row.id,
    transition_row.kind, transition_row.cause, transition_row.control_generation,
    request_id, queue_claim.owner_generation, p_effect_token,
    queue_claim.effect_generation, queue_claim.mode,
    (select campaign.provider_connection_id from app.provider_campaigns as campaign
      where campaign.id = transition_row.provider_campaign_id),
    transition_row.provider_campaign_id, external_campaign, address_value,
    event_correlation;
end
$function$;

create function private.mark_enrollment_control_request_dispatched(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then return 'stale_claim'; end if;

  -- Suppression and settlement both lock enrollment before transition. The
  -- eligibility recheck therefore cannot deadlock with a suppression cascade.
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;

  if transition_row.kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    return 'ineligible';
  end if;
  if not exists (
    select 1 from app.provider_campaign_control_requests as request
    where request.id = transition_row.control_request_id
      and request.state = 'claimed'
      and request.claim_token = p_claim_token
      and request.claim_generation = transition_row.owner_claim_generation
      and request.lease_expires_at > pg_catalog.clock_timestamp()
  ) then return 'stale_claim'; end if;

  update app.enrollment_control_transitions as transition
  set dispatched_at = pg_catalog.clock_timestamp()
  where transition.id = transition_row.id
    and transition.state = 'running'
    and transition.claim_token = p_claim_token
    and transition.claim_mode = 'perform'
    and transition.lease_expires_at > pg_catalog.clock_timestamp();
  if found then return 'dispatched'; end if;
  return 'stale_claim';
end
$function$;

create function private.release_enrollment_control_request(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  request_row app.provider_campaign_control_requests%rowtype;
  effect_name text;
  effect_key text;
  released boolean;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null
    or transition_row.claim_token is distinct from p_claim_token then
    return 'stale_claim';
  end if;
  select request.* into request_row
  from app.provider_campaign_control_requests as request
  where request.id = transition_row.control_request_id for update;
  if request_row.state <> 'claimed'
    or request_row.claim_token is distinct from p_claim_token
    or request_row.claim_generation is distinct from transition_row.owner_claim_generation then
    return 'stale_claim';
  end if;

  effect_name := case request_row.operation
    when 'lead_stop' then 'instantly_lead_stop' else 'instantly_lead_resume' end;
  effect_key := 'v1|' || effect_name || '|' || transition_row.id::text;
  select private.release_provider_effect_fenced(
    'provider_effect:instantly', effect_key, transition_row.effect_claim_token,
    transition_row.effect_claim_generation
  ) into released;
  if not released then return 'stale_claim'; end if;

  update app.provider_campaign_control_requests as request
  set state = 'queued', claim_token = null, claim_generation = null,
    lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where request.id = request_row.id;
  update app.provider_campaigns as campaign
  set owner_claim_token = null, owner_claim_generation = null,
    owner_lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where campaign.id = transition_row.provider_campaign_id
    and campaign.owner_claim_token = p_claim_token;
  update app.enrollment_control_transitions as transition
  set state = case when transition.dispatched_at is null then 'pending' else 'ambiguous' end,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null
  where transition.id = transition_row.id;
  return 'released';
end
$function$;

create function private.enrollment_control_queue_is_current(
  p_transition_id uuid, p_claim_token uuid
)
returns boolean
language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1
    from app.enrollment_control_transitions as transition
    join app.provider_campaign_control_requests as request
      on request.id = transition.control_request_id
    where transition.id = p_transition_id
      and transition.claim_token = p_claim_token
      and transition.lease_expires_at > pg_catalog.clock_timestamp()
      and request.state = 'claimed'
      and request.claim_token = transition.claim_token
      and request.claim_generation = transition.owner_claim_generation
      and request.lease_expires_at > pg_catalog.clock_timestamp()
  );
$function$;

create function private.settle_enrollment_control_queue(
  p_transition_id uuid, p_claim_token uuid,
  p_resolution text, p_reason text, p_external_id text
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  settled record;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null
    or not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return 'stale_claim';
  end if;
  select * into settled from private.settle_provider_campaign_control(
    transition_row.control_request_id, p_claim_token,
    transition_row.owner_claim_generation, transition_row.effect_claim_token,
    transition_row.effect_claim_generation, p_resolution, p_reason, p_external_id
  );
  if settled.outcome <> 'settled' then return 'stale_claim'; end if;
  return settled.projection;
end
$function$;

create function private.record_enrollment_control_failure(
  p_transition_id uuid, p_claim_token uuid, p_error_code text,
  p_permanent boolean
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  projection text;
begin
  if p_error_code is null or p_error_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'
    or p_permanent is null then return 'invalid_request'; end if;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then return 'not_found'; end if;
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return 'stale_claim';
  end if;

  projection := private.settle_enrollment_control_queue(
    p_transition_id, p_claim_token,
    case when p_permanent then 'rejected_permanently' else 'ambiguous' end,
    case when p_permanent then 'definite_rejection' else 'provider_unknown' end,
    null
  );
  if projection = 'stale_claim' then return projection; end if;

  update app.enrollment_control_transitions as transition
  set state = case when transition.kind = 'resume' and p_permanent
      then 'failed' else 'ambiguous' end,
    resolution = case when transition.kind = 'resume' and p_permanent
      then 'unconfirmed' else transition.resolution end,
    failure_code = case when p_permanent
      then 'provider_rejected_permanently' else null end,
    settled_at = case when transition.kind = 'resume' and p_permanent
      then pg_catalog.transaction_timestamp() else null end,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null
  where transition.id = transition_row.id;

  if p_permanent then
    perform private.raise_operator_task(
      'sending_attention',
      'enrollment_control_permanent:' || p_transition_id::text,
      'sequence_enrollment', transition_row.sequence_enrollment_id,
      'provider_rejected_permanently'
    );
  end if;
  return case when p_permanent then 'operator_required' else 'retry' end;
end
$function$;

create function private.record_enrollment_control_readback(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb, p_expected_kind text
)
returns table(outcome text, unconfirmed_attempts integer)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  readback_campaign uuid;
  readback_scope text;
  readback_state text;
  readback_interest integer;
  readback_observed_at timestamptz;
  confirmed boolean := false;
  attempts integer;
  queue_projection text;
begin
  if p_expected_kind not in ('stop', 'resume') then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;

  -- The common suppression/settlement order is enrollment then transition.
  -- Queue settlement follows those locks and cannot request either in reverse.
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;

  if transition_row.kind <> p_expected_kind then
    return query select ('not_a_' || p_expected_kind)::text, null::integer;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if transition_row.control_generation is distinct from p_control_generation then
    return query select 'stale_generation'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if p_scoped_readback is null
    or pg_catalog.jsonb_typeof(p_scoped_readback) <> 'object'
    or p_scoped_readback ->> 'providerCampaignId' is null
    or p_scoped_readback ->> 'scope' is null
    or p_scoped_readback ->> 'observedAt' is null then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  begin
    readback_campaign := (p_scoped_readback ->> 'providerCampaignId')::uuid;
    readback_scope := p_scoped_readback ->> 'scope';
    readback_state := p_scoped_readback ->> 'leadState';
    readback_interest := (p_scoped_readback ->> 'leadInterestStatus')::integer;
    readback_observed_at := (p_scoped_readback ->> 'observedAt')::timestamptz;
  exception when invalid_text_representation or datetime_field_overflow then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end;
  if readback_scope <> 'lead' then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if readback_campaign is distinct from transition_row.provider_campaign_id then
    return query select 'scope_mismatch'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if p_expected_kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    perform private.record_enrollment_control_failure(
      p_transition_id, p_claim_token, 'resume_ineligible_after_dispatch', false
    );
    return query select 'ineligible'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if p_expected_kind = 'stop' and exists (
    select 1 from app.send_release_batch_members as member
    where member.sequence_enrollment_id = transition_row.sequence_enrollment_id
      and member.outcome = 'not_observed'
  ) then
    -- Corrected M10 is the explicit fan-in for reservation cancellation: it
    -- must cancel the accepted/day-zero reservation when this Stop confirms.
    -- Until that shape lands, an unresolved add keeps M11 Stop liability open;
    -- M11 does not guess at the old settlement contract.
    perform private.record_enrollment_control_failure(
      p_transition_id, p_claim_token, 'pending_add_unresolved', false
    );
    return query select 'pending_add_unresolved'::text,
      transition_row.unconfirmed_attempts;
    return;
  end if;

  confirmed := transition_row.dispatched_at is not null
    and readback_observed_at >= transition_row.dispatched_at
    and (
      (p_expected_kind = 'stop'
        and (readback_interest = -1 or readback_state in ('stopped', 'completed')))
      or (p_expected_kind = 'resume'
        and readback_state = 'active' and readback_interest is null)
    );

  if confirmed then
    queue_projection := private.settle_enrollment_control_queue(
      p_transition_id, p_claim_token, 'confirmed', 'readback', null
    );
    if queue_projection = 'stale_claim' then
      return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
      return;
    end if;
    if queue_projection <> 'current' then
      update app.enrollment_control_transitions as transition
      set state = 'ambiguous', claimed_by = null, claim_token = null,
        lease_expires_at = null, owner_claim_generation = null,
        effect_claim_token = null, effect_claim_generation = null,
        claim_mode = null
      where transition.id = transition_row.id;
      return query select 'stale_generation'::text,
        transition_row.unconfirmed_attempts;
      return;
    end if;

    update app.enrollment_control_transitions as transition
    set state = 'done', resolution = 'confirmed', failure_code = null,
      observed_interest_status = readback_interest,
      observed_lead_state = readback_state, observed_scope = readback_scope,
      readback_at = readback_observed_at, claimed_by = null,
      claim_token = null, lease_expires_at = null,
      owner_claim_generation = null, effect_claim_token = null,
      effect_claim_generation = null, claim_mode = null,
      settled_at = pg_catalog.transaction_timestamp()
    where transition.id = transition_row.id;

    if p_expected_kind = 'resume' then
      -- This projects lead-level Resume only. Corrected M10 remains the explicit
      -- fan-in that requires fresh current-day campaign authorization before a
      -- paused campaign itself may activate; no old authorization is reused here.
      update app.sequence_enrollments as enrollment
      set status = 'active'::app.sequence_status,
        resumed_at = pg_catalog.transaction_timestamp(),
        updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = transition_row.sequence_enrollment_id
        and enrollment.status = 'paused';
      return query select 'resumed'::text, transition_row.unconfirmed_attempts;
      return;
    end if;

    update app.sequence_enrollments as enrollment
    set status = case
        when exists (
          select 1 from app.enrollment_holds as hold
          where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
            and hold.cause = 'suppression' and hold.cleared_at is null
        ) then 'suppressed'::app.sequence_status
        when transition_row.cause in ('manual', 'archive', 'reply')
          then 'stopped'::app.sequence_status
        else 'paused'::app.sequence_status
      end,
      completed_at = case
        when transition_row.cause in ('suppression', 'manual', 'archive', 'reply')
          or exists (
            select 1 from app.enrollment_holds as hold
            where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
              and hold.cause = 'suppression' and hold.cleared_at is null
          ) then pg_catalog.transaction_timestamp()
        else enrollment.completed_at end,
      paused_at = case when transition_row.cause in (
          'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
        ) then pg_catalog.transaction_timestamp() else enrollment.paused_at end,
      updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = transition_row.sequence_enrollment_id
      and enrollment.status = 'stopping';
    return query select 'stopped'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  queue_projection := private.settle_enrollment_control_queue(
    p_transition_id, p_claim_token, 'ambiguous', 'readback_mismatch', null
  );
  if queue_projection = 'stale_claim' then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  update app.enrollment_control_transitions as transition
  set state = 'ambiguous', observed_interest_status = readback_interest,
    observed_lead_state = readback_state, observed_scope = readback_scope,
    readback_at = readback_observed_at,
    unconfirmed_attempts = transition.unconfirmed_attempts + 1,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null
  where transition.id = transition_row.id
  returning transition.unconfirmed_attempts into attempts;
  if p_expected_kind = 'stop' and attempts >= 2 then
    perform private.raise_operator_task(
      'sending_attention', 'enrollment_stop_unconfirmed:' || p_transition_id::text,
      'sequence_enrollment', transition_row.sequence_enrollment_id,
      'stop_unconfirmed'
    );
  end if;
  return query select 'unconfirmed'::text, attempts;
end
$function$;

create or replace function private.record_enrollment_stopped(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table(outcome text, unconfirmed_attempts integer)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id, p_claim_token, p_control_generation, p_scoped_readback, 'stop'
  );
$function$;

create or replace function private.record_enrollment_resumed(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table(outcome text, unconfirmed_attempts integer)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id, p_claim_token, p_control_generation, p_scoped_readback, 'resume'
  );
$function$;

-- Recovery includes initial queued work, expired claims, and intent whose last
-- queue attempt settled or was abandoned. A permanent Stop remains open and is
-- returned as operator_required; it is never silently marked done or retried.
drop function private.list_enrollment_control_recovery(integer);
create function private.list_enrollment_control_recovery(p_limit integer)
returns table(
  transition_id uuid, recovery_kind text
)
language sql stable security definer set search_path = ''
as $function$
  select transition.id,
    case when transition.failure_code = 'provider_rejected_permanently'
      then 'operator_required' else 'process' end
  from app.enrollment_control_transitions as transition
  left join app.provider_campaign_control_requests as request
    on request.id = transition.control_request_id
  where transition.state not in ('done', 'failed', 'superseded')
    and (
      transition.failure_code = 'provider_rejected_permanently'
      or request.id is null
      or request.state in ('queued', 'settled', 'abandoned')
      or (request.state = 'claimed'
        and request.lease_expires_at <= pg_catalog.clock_timestamp())
    )
  order by transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_recovery(integer) is
  'Scheduled recovery inventory for every open transition not held by a live queue claim. Permanent mandatory Stops remain visible as operator_required instead of being abandoned.';

revoke all privileges on function
  private.claim_enrollment_control_transition(uuid, text, uuid, integer),
  private.mark_enrollment_control_dispatched(uuid, uuid),
  private.release_enrollment_control_claim(uuid, uuid),
  private.ensure_enrollment_control_request(uuid),
  private.claim_enrollment_control_request(uuid, text, uuid, uuid, integer),
  private.mark_enrollment_control_request_dispatched(uuid, uuid),
  private.release_enrollment_control_request(uuid, uuid),
  private.enrollment_control_queue_is_current(uuid, uuid),
  private.settle_enrollment_control_queue(uuid, uuid, text, text, text),
  private.record_enrollment_control_failure(uuid, uuid, text, boolean),
  private.record_enrollment_control_readback(uuid, uuid, bigint, jsonb, text),
  private.list_enrollment_control_recovery(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.claim_enrollment_control_request(uuid, text, uuid, uuid, integer),
  private.mark_enrollment_control_request_dispatched(uuid, uuid),
  private.release_enrollment_control_request(uuid, uuid),
  private.record_enrollment_control_failure(uuid, uuid, text, boolean),
  private.list_enrollment_control_recovery(integer)
to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908040001', '20260908022000', null);

reset search_path;
reset role;

commit;
