begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- SND-15 recovery follows webhook correction 071. SND-16 already owns the
-- numerically earlier 065 position; that branch must compose in timestamp
-- order and is not renumbered by this forward correction.

-- A readback that already proves Paused records a terminal Pause transition
-- without creating provider work. Ordinary pending Pause transitions retain
-- the M620 dispatch behavior.
create or replace function private.enqueue_sending_day_command_event_trigger()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  if tg_op='INSERT' and new.kind in ('pause','resume','resume_sends')
    and new.state='pending' then
    perform private.enqueue_sending_day_command_event(new.id,null);
  elsif tg_op='UPDATE' and new.kind in ('launch','join') and new.state='done'
    and old.state is distinct from new.state then
    perform private.enqueue_sending_day_command_event(new.id,new.outbox_event_id);
  end if;
  return null;
end
$function$;

create function private.list_provider_campaign_recovery_candidates(
  p_limit integer
)
returns table (
  provider_campaign_id uuid,
  provider_connection_id uuid,
  provider_external_id text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Provider campaign recovery limit is invalid.';
  end if;

  return query
  select campaign.id, campaign.provider_connection_id, mapping.external_id
  from app.provider_campaigns as campaign
  join app.provider_object_mappings as mapping
    on mapping.id = campaign.provider_mapping_id
   and mapping.provider_connection_id = campaign.provider_connection_id
   and mapping.object_type = 'campaign'
   and mapping.internal_type = 'provider_campaign'
   and mapping.internal_id = campaign.id
  where campaign.retired_at is null
    and campaign.launch_state not in (
      'queued', 'creating', 'failed', 'stopped', 'missing'
    )
  order by campaign.last_reconciled_at asc nulls first,
    campaign.created_at, campaign.id
  limit p_limit;
end
$function$;

comment on function private.list_provider_campaign_recovery_candidates(integer) is
  'Bounded oldest-observation scan of mapped live provider campaigns. Missing is terminal for automatic recovery and is never returned for recreation.';

create function private.record_provider_campaign_recovery(
  p_provider_campaign_id uuid,
  p_outcome text,
  p_provider_external_id text,
  p_observed_status text,
  p_daily_limit integer,
  p_daily_max_leads integer,
  p_policy_day date,
  p_timezone text,
  p_window_from text,
  p_window_to text,
  p_now timestamptz,
  p_correlation_id uuid
)
returns table (outcome text, transition_id uuid, held_enrollments integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  campaign_row app.provider_campaigns%rowtype;
  mapping_row app.provider_object_mappings%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  drifted boolean := false;
  next_generation bigint;
  new_transition_id uuid;
  held_count integer := 0;
begin
  if p_provider_campaign_id is null
    or p_outcome is null
    or p_outcome not in ('observed', 'missing', 'unavailable')
    or p_provider_external_id is null
    or pg_catalog.btrim(p_provider_external_id) = ''
    or pg_catalog.length(p_provider_external_id) > 200
    or p_now is null
    or p_correlation_id is null
    or (p_outcome = 'observed' and (
      p_observed_status is null
      or p_observed_status not in ('draft', 'active', 'paused', 'completed', 'unknown')
      or (p_daily_limit is not null and p_daily_limit < 0)
      or (p_daily_max_leads is not null and p_daily_max_leads < 0)
      or (p_timezone is not null and pg_catalog.length(p_timezone) > 100)
      or (p_window_from is not null and p_window_from !~ '^[0-2][0-9]:[0-5][0-9]$')
      or (p_window_to is not null and p_window_to !~ '^[0-2][0-9]:[0-5][0-9]$')
    )) then
    raise exception using errcode = '22023',
      message = 'Provider campaign recovery input is invalid.';
  end if;

  select campaign.* into campaign_row
  from app.provider_campaigns as campaign
  where campaign.id = p_provider_campaign_id
  for update;

  if campaign_row.id is null or campaign_row.retired_at is not null then
    return query select 'not_found'::text, null::uuid, 0::integer;
    return;
  end if;

  select mapping.* into mapping_row
  from app.provider_object_mappings as mapping
  where mapping.id = campaign_row.provider_mapping_id;

  if mapping_row.id is null
    or mapping_row.external_id is distinct from p_provider_external_id
    or mapping_row.provider_connection_id <> campaign_row.provider_connection_id
    or mapping_row.internal_id <> campaign_row.id then
    return query select 'stale'::text, null::uuid, 0::integer;
    return;
  end if;

  if p_outcome = 'unavailable' then
    update app.provider_campaigns as campaign
    set last_reconciled_at = p_now, updated_at = p_now
    where campaign.id = campaign_row.id;
    return query select 'deferred'::text, null::uuid, 0::integer;
    return;
  end if;

  if p_outcome = 'missing' then
    if campaign_row.launch_state <> 'missing' then
      update app.provider_campaigns as campaign
      set launch_state = 'missing',
        desired_state = 'paused',
        observed_state = 'missing',
        desired_generation = campaign.desired_generation + 1,
        authorization_state = 'blocked',
        authorization_confirmed_at = null,
        last_reconciled_at = p_now,
        lock_version = campaign.lock_version + 1,
        updated_at = p_now
      where campaign.id = campaign_row.id;

      update app.sequence_enrollments as enrollment
      set status = 'paused'::app.sequence_status,
        paused_at = coalesce(enrollment.paused_at, p_now),
        updated_at = p_now
      from app.campaign_memberships as membership
      where membership.id = enrollment.campaign_membership_id
        and membership.campaign_id = campaign_row.campaign_id
        and enrollment.sending_inbox_id = campaign_row.sending_inbox_id
        and enrollment.status in ('pending', 'active', 'stopping', 'paused');

      insert into app.enrollment_holds (
        sequence_enrollment_id, company_id, campaign_membership_id, cause,
        source_transition_id, applied_at, applied_by_actor_kind
      )
      select enrollment.id, campaign_row.company_id,
        enrollment.campaign_membership_id, 'mailbox_unusable', null, p_now,
        'system'::app.actor_kind
      from app.sequence_enrollments as enrollment
      join app.campaign_memberships as membership
        on membership.id = enrollment.campaign_membership_id
      where membership.campaign_id = campaign_row.campaign_id
        and enrollment.sending_inbox_id = campaign_row.sending_inbox_id
        and enrollment.status = 'paused'
      on conflict do nothing;
      get diagnostics held_count = row_count;
    else
      update app.provider_campaigns as campaign
      set last_reconciled_at = p_now, updated_at = p_now
      where campaign.id = campaign_row.id;
    end if;

    perform private.raise_operator_task(
      'sending_attention',
      'provider_campaign:missing:' || campaign_row.id::text,
      'provider_campaign', campaign_row.id, 'provider_campaign_missing'
    );
    return query select 'missing_held'::text, null::uuid, held_count;
    return;
  end if;

  -- Only a current confirmed authorization defines a limit/window to compare.
  -- Unknown evidence remains unknown; it never becomes permission to release.
  drifted := campaign_row.desired_state = 'paused'
    and p_observed_status = 'active';
  if campaign_row.authorization_state = 'confirmed' then
    select ledger.* into ledger_row
    from app.mailbox_send_ledger as ledger
    where ledger.sending_inbox_id = campaign_row.sending_inbox_id
      and ledger.company_id = campaign_row.company_id
      and ledger.policy_day = campaign_row.authorized_ledger_day;

    drifted := drifted or ledger_row.id is null
      or p_daily_limit is distinct from campaign_row.confirmed_daily_limit
      or p_daily_max_leads is distinct from 30
      or p_policy_day is distinct from campaign_row.authorized_ledger_day
      or p_timezone is distinct from ledger_row.send_time_zone
      or p_window_from is distinct from pg_catalog.to_char(
        campaign_row.confirmed_window_start_at at time zone ledger_row.send_time_zone,
        'HH24:MI'
      )
      or p_window_to is distinct from pg_catalog.to_char(
        campaign_row.confirmed_window_end_at at time zone ledger_row.send_time_zone,
        'HH24:MI'
      );
  end if;

  update app.provider_campaigns as campaign
  set observed_state = case p_observed_status
      when 'draft' then 'inactive'
      when 'active' then 'active'
      when 'paused' then 'paused'
      when 'completed' then 'stopped'
      else campaign.observed_state
    end,
    last_reconciled_at = p_now,
    updated_at = p_now
  where campaign.id = campaign_row.id;

  if not drifted then
    return query select 'observed'::text, null::uuid, 0::integer;
    return;
  end if;

  -- Provider proof that the campaign is already Paused still has to fence any
  -- older Activate/Resume owner. Advance the desired generation under the same
  -- provider row lock, then retain an exact terminal Pause transition as the
  -- ordered reconciliation fact. It emits no command event and performs no
  -- provider effect because the observed state already satisfies the target.
  if p_observed_status = 'paused' then
    next_generation := campaign_row.desired_generation + 1;
    update app.provider_campaigns as campaign
    set desired_state = 'paused', desired_generation = next_generation,
      observed_state = 'paused', observed_generation = next_generation,
      launch_state = 'paused', authorization_state = 'blocked',
      authorization_confirmed_at = null, lock_version = campaign.lock_version + 1,
      updated_at = p_now
    where campaign.id = campaign_row.id;

    insert into app.provider_campaign_transitions (
      provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json,
      settled_at
    ) values (
      campaign_row.id, campaign_row.campaign_id, campaign_row.role_id,
      campaign_row.company_id, 'pause', 'pause', 'done', next_generation,
      pg_catalog.encode(extensions.digest(
        'reconcile-paused|' || campaign_row.id::text || '|'
          || next_generation::text, 'sha256'), 'hex'),
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'targetState', 'paused',
        'desiredGeneration', next_generation,
        'recoveryReason', 'authorization_drift',
        'providerReadback', 'paused'
      ),
      p_now
    ) returning id into new_transition_id;

    perform private.raise_operator_task(
      'sending_attention',
      'provider_campaign:authorization_drift:' || campaign_row.id::text,
      'provider_campaign', campaign_row.id, 'provider_campaign_authorization_drift'
    );
    return query select 'drift_paused'::text, new_transition_id, 0::integer;
    return;
  end if;

  update app.provider_campaigns as campaign
  set authorization_state = 'blocked',
    authorization_confirmed_at = null,
    updated_at = p_now
  where campaign.id = campaign_row.id;

  select transition.id into new_transition_id
  from app.provider_campaign_transitions as transition
  where transition.provider_campaign_id = campaign_row.id
    and transition.kind = 'pause'
    and transition.desired_generation = campaign_row.desired_generation
    and transition.state in ('pending', 'running', 'ambiguous')
    and transition.inputs_json ->> 'recoveryReason' = 'authorization_drift'
  order by transition.created_at desc, transition.id desc
  limit 1;

  -- The exact current Pause already owns reconciliation. Preserve its work and
  -- treat another identical active read as observation, while a terminal or
  -- older-generation Pause still falls through to fresh fenced work.
  if new_transition_id is not null then
    return query select 'observed'::text, null::uuid, 0::integer;
    return;
  end if;

  -- A stale desired_state alone is not proof that the provider was paused. If
  -- readback is still active, a prior terminal Pause must not suppress fresh
  -- ordered work. An open Pause is the replay fence.
  if new_transition_id is null
    and p_observed_status not in ('paused', 'completed') then
    next_generation := campaign_row.desired_generation + 1;
    update app.provider_campaigns as campaign
    set desired_state = 'paused', desired_generation = next_generation,
      lock_version = campaign.lock_version + 1, updated_at = p_now
    where campaign.id = campaign_row.id;

    insert into app.provider_campaign_transitions (
      provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json
    ) values (
      campaign_row.id, campaign_row.campaign_id, campaign_row.role_id,
      campaign_row.company_id, 'pause', 'pause', 'pending', next_generation,
      pg_catalog.encode(extensions.digest(
        'reconcile-drift|' || campaign_row.id::text || '|'
          || next_generation::text, 'sha256'), 'hex'),
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'targetState', 'paused',
        'desiredGeneration', next_generation,
        'recoveryReason', 'authorization_drift'
      )
    ) returning id into new_transition_id;
  end if;

  perform private.raise_operator_task(
    'sending_attention',
    'provider_campaign:authorization_drift:' || campaign_row.id::text,
    'provider_campaign', campaign_row.id, 'provider_campaign_authorization_drift'
  );
  return query select 'drift_paused'::text, new_transition_id, 0::integer;
end
$function$;

comment on function private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid) is
  'Records one exact mapped campaign read. Confirmed limit/window drift blocks release and appends at most one ordered pause intent; definite provider absence adds mailbox-unusable holds and operator work without creating a campaign.';

-- M11 suppression ultimately inserts an enrollment control transition whose
-- scoped foreign key takes KEY SHARE on its provider campaign. Its original
-- bodies reach that insert only after locking memberships and enrollments,
-- while this recovery slice must lock the provider campaign before those
-- descendants. That combination admits a real cycle. Preserve both reviewed
-- M11 bodies behind wrappers which enter every provider-campaign lane for the
-- Company before M11 can acquire Person/safety/descendant locks. KEY SHARE is
-- enough: suppression does not mutate the campaign, it conflicts with
-- recovery's FOR UPDATE, and it satisfies the later transition FK check.
alter function private.apply_company_suppression(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) rename to apply_company_suppression_pre_snd15_recovery;

create function private.apply_company_suppression(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_display_name text, p_reason text, p_source_type text, p_identifiers jsonb,
  p_occurred_at timestamptz, p_correlation_id uuid
)
returns table (
  outcome text, suppression_id uuid,
  stopped_sequence_member_count integer, queued_provider_stop_count integer
)
language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if exists (
    select 1 from app.members as actor
    where actor.id = p_actor_member_id
      and actor.auth_user_id = p_actor_auth_user_id
      and actor.status = 'active'::app.member_status
  ) then
    perform 1 from app.companies as company
    where company.id = p_company_id for no key update;
    if found then
      perform 1 from app.provider_campaigns as provider_campaign
      where provider_campaign.company_id = p_company_id
      order by provider_campaign.id for key share;
    end if;
  end if;

  return query
  select applied.outcome, applied.suppression_id,
    applied.stopped_sequence_member_count, applied.queued_provider_stop_count
  from private.apply_company_suppression_pre_snd15_recovery(
    p_actor_member_id, p_actor_auth_user_id, p_company_id, p_display_name,
    p_reason, p_source_type, p_identifiers, p_occurred_at, p_correlation_id
  ) as applied;
end
$function$;

comment on function private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid) is
  'Active-Member Company suppression. Enters Company then every scoped provider-campaign lane before the canonical M11 Person/safety/descendant cascade, preventing its transition FK from inverting suppressed-lead recovery.';

alter function private.apply_triggered_company_suppression(
  uuid, uuid, uuid, uuid, text, text, uuid, timestamptz, uuid
) rename to apply_triggered_company_suppression_pre_snd15_recovery;

create function private.apply_triggered_company_suppression(
  p_provider_connection_id uuid, p_company_id uuid, p_person_id uuid,
  p_contact_method_id uuid, p_reason text, p_source_type text, p_source_id uuid,
  p_occurred_at timestamptz, p_correlation_id uuid
)
returns table (
  outcome text, suppression_id uuid,
  stopping_enrollment_count integer, queued_provider_stop_count integer
)
language plpgsql volatile security definer set search_path = ''
as $function$
begin
  -- The delegated body repeats authorization under SHARE after the provider
  -- lane is held, preserving provider-campaign -> connection ordering.
  if exists (
    select 1 from app.provider_connections as connection
    where connection.id = p_provider_connection_id
      and connection.provider = 'instantly'
      and connection.status <> 'revoked'
  ) then
    perform 1 from app.companies as company
    where company.id = p_company_id for no key update;
    if found then
      perform 1 from app.provider_campaigns as provider_campaign
      where provider_campaign.company_id = p_company_id
      order by provider_campaign.id for key share;
    end if;
  end if;

  return query
  select applied.outcome, applied.suppression_id,
    applied.stopping_enrollment_count, applied.queued_provider_stop_count
  from private.apply_triggered_company_suppression_pre_snd15_recovery(
    p_provider_connection_id, p_company_id, p_person_id, p_contact_method_id,
    p_reason, p_source_type, p_source_id, p_occurred_at, p_correlation_id
  ) as applied;
end
$function$;

comment on function private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid) is
  'Provider-attributable complaint suppression. Enters Company then every scoped provider-campaign lane before the canonical M11 Person/safety/descendant cascade; the delegated body rechecks provider authorization under lock.';

revoke all privileges on function
  private.apply_company_suppression_pre_snd15_recovery(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid),
  private.apply_triggered_company_suppression_pre_snd15_recovery(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid),
  private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid),
  private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function
  private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)
to provena_web;
grant execute on function
  private.apply_triggered_company_suppression(uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,uuid)
to provena_worker;

create function private.list_suppressed_lead_recovery_candidates(
  p_limit integer
)
returns table (
  sequence_enrollment_id uuid,
  provider_campaign_id uuid,
  provider_connection_id uuid,
  provider_external_id text,
  lead_email text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception using errcode = '22023',
      message = 'Suppressed lead recovery limit is invalid.';
  end if;
  return query
  select enrollment.id, provider_campaign.id,
    provider_campaign.provider_connection_id, mapping.external_id,
    contact.normalized_value::text
  from app.sequence_enrollments as enrollment
  join app.enrollment_holds as hold
    on hold.sequence_enrollment_id = enrollment.id
   and hold.cause = 'suppression'
   and hold.cleared_at is null
  join app.contact_methods as contact
    on contact.id = enrollment.contact_method_id
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.provider_campaigns as provider_campaign
    on provider_campaign.campaign_id = membership.campaign_id
   and provider_campaign.sending_inbox_id = enrollment.sending_inbox_id
   and provider_campaign.retired_at is null
  join app.provider_object_mappings as mapping
    on mapping.id = provider_campaign.provider_mapping_id
   and mapping.provider_connection_id = provider_campaign.provider_connection_id
   and mapping.object_type = 'campaign'
   and mapping.internal_type = 'provider_campaign'
   and mapping.internal_id = provider_campaign.id
  where enrollment.channel = 'email'
    and enrollment.status in (
      'pending', 'active', 'stopping', 'paused', 'suppressed'
    )
    and provider_campaign.launch_state <> 'missing'
  order by enrollment.last_reconciled_at asc nulls first,
    enrollment.created_at, enrollment.id
  limit p_limit;
end
$function$;

create function private.record_suppressed_lead_recovery(
  p_sequence_enrollment_id uuid,
  p_provider_campaign_id uuid,
  p_provider_lead_id text,
  p_observed_state text,
  p_now timestamptz,
  p_correlation_id uuid
)
returns table (outcome text, transition_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  enrollment_row app.sequence_enrollments%rowtype;
  membership_row app.campaign_memberships%rowtype;
  campaign_row app.provider_campaigns%rowtype;
  transition_row app.enrollment_control_transitions%rowtype;
  enrollment_membership_id uuid;
  next_generation bigint;
begin
  if p_sequence_enrollment_id is null or p_provider_campaign_id is null
    or p_observed_state is null
    or p_observed_state not in (
      'active', 'paused', 'completed', 'bounced', 'unsubscribed', 'unknown',
      'absent', 'unavailable'
    )
    or (p_provider_lead_id is not null and (
      pg_catalog.btrim(p_provider_lead_id) = ''
      or pg_catalog.length(p_provider_lead_id) > 200
    ))
    or (p_observed_state = 'active' and p_provider_lead_id is null)
    or p_now is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Suppressed lead recovery input is invalid.';
  end if;

  -- Discover only immutable identifiers before taking locks. Provider campaign
  -- ownership is the outer mutation lane across campaign and lead controls, so
  -- never hold an enrollment while waiting to enter that lane.
  select enrollment.campaign_membership_id into enrollment_membership_id
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id;
  if enrollment_membership_id is null then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select campaign.* into campaign_row
  from app.provider_campaigns as campaign
  where campaign.id = p_provider_campaign_id
  for update;
  select enrollment.* into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;
  select membership.* into membership_row
  from app.campaign_memberships as membership
  where membership.id = enrollment_membership_id
  for update;

  if enrollment_row.id is null or campaign_row.id is null
    or membership_row.id is null
    or enrollment_row.campaign_membership_id <> enrollment_membership_id
    or campaign_row.retired_at is not null
    or campaign_row.launch_state = 'missing'
    or enrollment_row.channel <> 'email'
    or enrollment_row.status not in (
      'pending', 'active', 'stopping', 'paused', 'suppressed'
    )
    or campaign_row.campaign_id <> membership_row.campaign_id
    or campaign_row.sending_inbox_id <> enrollment_row.sending_inbox_id
    or (enrollment_row.provider_lead_id is not null
      and p_provider_lead_id is not null
      and enrollment_row.provider_lead_id <> p_provider_lead_id)
    or not exists (
      select 1 from app.enrollment_holds as hold
      where hold.sequence_enrollment_id = enrollment_row.id
        and hold.cause = 'suppression' and hold.cleared_at is null
    )
    or exists (
      select 1 from app.sequence_enrollments as successor
      where successor.campaign_membership_id = enrollment_row.campaign_membership_id
        and successor.channel = enrollment_row.channel
        and successor.id <> enrollment_row.id
        and (successor.created_at, successor.id)
          > (enrollment_row.created_at, enrollment_row.id)
    ) then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  update app.sequence_enrollments as enrollment
  set last_reconciled_at = p_now,
    provider_lead_id = coalesce(enrollment.provider_lead_id, p_provider_lead_id),
    updated_at = p_now
  where enrollment.id = enrollment_row.id;

  if p_observed_state = 'unavailable' then
    return query select 'deferred'::text, null::uuid;
    return;
  end if;

  if p_observed_state <> 'active' then
    return query select 'observed_safe'::text, null::uuid;
    return;
  end if;

  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.sequence_enrollment_id = enrollment_row.id
    and transition.state in ('pending', 'running', 'ambiguous')
  order by transition.control_generation desc
  limit 1
  for update;

  if transition_row.id is not null and (
    transition_row.kind = 'resume'
    or transition_row.provider_campaign_id <> campaign_row.id
  ) then
    update app.enrollment_control_transitions as transition
    set state = 'superseded',
      resolution = case when transition.dispatched_at is null
        then 'not_dispatched' else 'unconfirmed' end,
      claim_token = null, claimed_by = null, lease_expires_at = null,
      owner_claim_generation = null, effect_claim_token = null,
      effect_claim_generation = null, claim_mode = null,
      settled_at = p_now
    where transition.id = transition_row.id;
    transition_row := null;
  end if;

  if transition_row.id is null then
    select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
    into next_generation
    from app.enrollment_control_transitions as transition
    where transition.sequence_enrollment_id = enrollment_row.id;

    insert into app.enrollment_control_transitions (
      sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
      company_id, campaign_membership_id, person_id, contact_method_id,
      kind, cause, control_generation, desired_target, request_hash,
      actor_kind, actor_provider_connection_id
    ) values (
      enrollment_row.id, campaign_row.id, membership_row.campaign_id,
      campaign_row.role_id, campaign_row.company_id,
      enrollment_row.campaign_membership_id, enrollment_row.person_id,
      enrollment_row.contact_method_id, 'stop', 'suppression',
      next_generation, 'stopped',
      pg_catalog.encode(extensions.digest(
        enrollment_row.id::text || ':' || next_generation::text
          || ':stop:suppression', 'sha256'), 'hex'),
      'provider'::app.actor_kind, campaign_row.provider_connection_id
    ) returning * into transition_row;

    perform private.append_enrollment_control_event(
      transition_row.id, p_correlation_id
    );
  elsif transition_row.kind = 'stop' and transition_row.outbox_event_id is null then
    perform private.append_enrollment_control_event(
      transition_row.id, p_correlation_id
    );
  end if;

  update app.sequence_enrollments as enrollment
  set status = case when enrollment.status = 'suppressed'
      then 'suppressed'::app.sequence_status
      else 'stopping'::app.sequence_status
    end,
    stop_reason = 'suppressed', updated_at = p_now
  where enrollment.id = enrollment_row.id;

  return query select 'stop_queued'::text, transition_row.id;
end
$function$;

comment on function private.record_suppressed_lead_recovery(uuid,uuid,text,text,timestamptz,uuid) is
  'Consumes a current scoped lead readback. An active lead under a durable suppression hold receives a fresh fenced Stop intent after any prior terminal control, including a late accepted add.';

revoke all privileges on function
  private.list_provider_campaign_recovery_candidates(integer),
  private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid),
  private.list_suppressed_lead_recovery_candidates(integer),
  private.record_suppressed_lead_recovery(uuid,uuid,text,text,timestamptz,uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.list_provider_campaign_recovery_candidates(integer),
  private.record_provider_campaign_recovery(uuid,text,text,text,integer,integer,date,text,text,text,timestamptz,uuid),
  private.list_suppressed_lead_recovery_candidates(integer),
  private.record_suppressed_lead_recovery(uuid,uuid,text,text,timestamptz,uuid)
to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908072000', '20260908022000', null);

reset search_path;
reset role;
commit;
