begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

alter table app.sending_inboxes
  add column halt_rate numeric(12,8),
  add column halt_window_sent_count integer,
  add column halt_resumed_by_member_id uuid references app.members(id)
    on delete restrict,
  add constraint sending_inboxes_halt_measurement_check check ((
    (halt_rate is null and halt_window_sent_count is null)
    or (halted_at is not null and halt_reason in ('bounce_rate','complaint_rate')
      and halt_rate between 0 and 1 and halt_window_sent_count >= 0)
  ) is true);

-- M13's sole Sending member facet. Publish supplies the campaign and page ids
-- from its protected base read on the same repeatable-read handle. This door
-- repeats both actor and campaign scope checks; page ids are never authority.
create function private.load_member_sending_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_page_membership_ids uuid[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  campaign_row app.campaigns%rowtype;
  company_id_value uuid;
  role_id_value uuid;
  observed_at_value timestamptz := pg_catalog.transaction_timestamp();
  members_value jsonb;
  unmatched_count integer;
  pending_attribution_count integer;
  pending_handoff_count integer;
  identity_conflict_count integer;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_campaign_id is null or p_page_membership_ids is null
    or pg_catalog.cardinality(p_page_membership_ids) > 100
    or pg_catalog.cardinality(p_page_membership_ids)
      <> (select pg_catalog.count(distinct value)::integer
          from pg_catalog.unnest(p_page_membership_ids) as value)
    or exists (select 1 from pg_catalog.unnest(p_page_membership_ids) as value
               where value is null) then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;

  if not exists (
    select 1 from app.members as actor
    where actor.id=p_actor_member_id
      and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status
  ) then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;

  select campaign.* into campaign_row from app.campaigns as campaign
  where campaign.id=p_campaign_id;
  if campaign_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','campaign_not_found');
  end if;
  company_id_value:=campaign_row.company_id;
  role_id_value:=campaign_row.role_id;

  if exists (
    select 1 from pg_catalog.unnest(p_page_membership_ids) as requested(id)
    left join app.campaign_memberships as membership
      on membership.id=requested.id and membership.campaign_id=campaign_row.id
    where membership.id is null
  ) then
    return pg_catalog.jsonb_build_object('outcome','membership_not_found');
  end if;

  with scoped_members as (
    select membership.*
    from app.campaign_memberships as membership
    where membership.campaign_id=campaign_row.id
      and membership.id=any(p_page_membership_ids)
  ), projected as (
    select membership.id as membership_id,
      membership.status::text as base_status,
      enrollment.id as enrollment_id,
      enrollment.status::text as enrollment_status,
      enrollment.created_at as enrollment_created_at,
      enrollment.sending_inbox_id,
      inbox.email::text as mailbox_email,
      inbox.first_name as sender_first_name,
      inbox.last_name as sender_last_name,
      enrollment.reassigned_from_enrollment_id,
      successor.id as successor_enrollment_id,
      control.control_json,
      holds.holds_json,
      coalesce(observation.pending_attribution,false) as pending_attribution,
      coalesce(observation.identity_conflict,false) as identity_conflict,
      reply.reply_json
    from scoped_members as membership
    left join lateral (
      select candidate.*
      from app.sequence_enrollments as candidate
      where candidate.campaign_membership_id=membership.id
      order by
        case when candidate.status in ('pending','active','stopping','paused')
          then 0 else 1 end,
        candidate.created_at desc,candidate.id desc
      limit 1
    ) as enrollment on true
    left join app.sending_inboxes as inbox on inbox.id=enrollment.sending_inbox_id
    left join lateral (
      select candidate.id
      from app.sequence_enrollments as candidate
      where candidate.reassigned_from_enrollment_id=enrollment.id
      order by candidate.created_at desc,candidate.id desc limit 1
    ) as successor on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'transitionId',transition.id,'kind',transition.kind,
        'cause',transition.cause,'state',transition.state,
        'failureCode',transition.failure_code,
        'createdAt',transition.created_at
      ) as control_json
      from app.enrollment_control_transitions as transition
      where transition.sequence_enrollment_id=enrollment.id
      order by transition.control_generation desc,transition.id desc limit 1
    ) as control on true
    left join lateral (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'holdId',hold.id,'cause',hold.cause,'appliedAt',hold.applied_at
      ) order by hold.applied_at,hold.id),'[]'::jsonb) as holds_json
      from app.enrollment_holds as hold
      where hold.sequence_enrollment_id=enrollment.id and hold.cleared_at is null
    ) as holds on true
    left join lateral (
      select
        pg_catalog.bool_or(fact.association_state='unresolved'
          or fact.application_state='pending') as pending_attribution,
        pg_catalog.bool_or(fact.association_state='conflict') as identity_conflict
      from app.sending_observations as fact
      where fact.sequence_enrollment_id=enrollment.id
        or fact.observed_provena_enrollment_id=enrollment.id
    ) as observation on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'messageId',reply_row.message_id,
        'matchStatus',reply_row.match_status,
        'triageStatus',reply_row.triage_status,
        'receivedAt',reply_row.received_at,
        'handoffState',handoff.state
      ) as reply_json
      from app.enrollment_conversations as binding
      join app.messages as message on message.conversation_id=binding.conversation_id
      join app.replies as reply_row on reply_row.message_id=message.id
      left join app.reply_classification_handoffs as handoff
        on handoff.message_id=reply_row.message_id
      where binding.sequence_enrollment_id=enrollment.id
      order by reply_row.received_at desc,reply_row.message_id desc limit 1
    ) as reply on true
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'membershipId',projected.membership_id,
    'baseStatus',projected.base_status,
    'summary',case
      when projected.base_status='email_eligible' then
        pg_catalog.jsonb_build_object('baseStatus','email_eligible','bucket','queued')
      when projected.base_status in ('enrolled','completed') then
        case projected.enrollment_status
          when 'replied' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','replied')
          when 'completed_no_response' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','no_response')
          when 'bounced' then null
          when 'suppressed' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','stopped')
          when 'stopped' then pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','stopped')
          when 'failed' then null
          when null then null
          else pg_catalog.jsonb_build_object(
            'baseStatus',projected.base_status,'bucket','in_sequence')
        end
      else null end,
    'enrollment',case when projected.enrollment_id is null then null else
      pg_catalog.jsonb_build_object(
        'enrollmentId',projected.enrollment_id,
        'state',projected.enrollment_status,
        'createdAt',projected.enrollment_created_at,
        'sendingInboxId',projected.sending_inbox_id,
        'mailboxEmail',projected.mailbox_email,
        'senderFirstName',projected.sender_first_name,
        'senderLastName',projected.sender_last_name,
        'reassignedFromEnrollmentId',projected.reassigned_from_enrollment_id,
        'successorEnrollmentId',projected.successor_enrollment_id,
        'activeHolds',coalesce(projected.holds_json,'[]'::jsonb),
        'latestControl',projected.control_json,
        'pendingAttribution',projected.pending_attribution,
        'identityConflict',projected.identity_conflict,
        'reply',projected.reply_json)
      end
  ) order by projected.membership_id),'[]'::jsonb) into members_value
  from projected;

  select pg_catalog.count(*)::integer into unmatched_count
  from app.replies as reply_row
  join app.messages as message on message.id=reply_row.message_id
  where message.role_id=role_id_value and reply_row.match_status='unmatched';
  select pg_catalog.count(*)::integer into pending_attribution_count
  from app.sending_observations as fact
  join app.sequence_enrollments as enrollment
    on enrollment.id=coalesce(fact.sequence_enrollment_id,
      fact.observed_provena_enrollment_id)
  join app.campaign_memberships as membership
    on membership.id=enrollment.campaign_membership_id
  where membership.campaign_id=campaign_row.id
    and (fact.association_state='unresolved' or fact.application_state='pending');
  select pg_catalog.count(*)::integer into identity_conflict_count
  from app.sending_observations as fact
  join app.sequence_enrollments as enrollment
    on enrollment.id=fact.observed_provena_enrollment_id
  join app.campaign_memberships as membership
    on membership.id=enrollment.campaign_membership_id
  where membership.campaign_id=campaign_row.id and fact.association_state='conflict';
  select pg_catalog.count(*)::integer into pending_handoff_count
  from app.reply_classification_handoffs as handoff
  join app.messages as message on message.id=handoff.message_id
  where message.role_id=role_id_value and handoff.state<>'accepted';

  return pg_catalog.jsonb_build_object(
    'outcome','loaded','schemaVersion',1,
    'companyId',company_id_value,'roleId',role_id_value,
    'campaignId',campaign_row.id,'observedAt',observed_at_value,
    'pageMembershipIds',pg_catalog.to_jsonb(p_page_membership_ids),
    'members',members_value,
    'summary',pg_catalog.jsonb_build_object(
      'unmatchedReplyCount',unmatched_count,
      'pendingAttributionCount',pending_attribution_count,
      'pendingHandoffCount',pending_handoff_count,
      'identityConflictCount',identity_conflict_count));
end
$function$;

-- B-A1-READ: exports are not contacts. A member becomes contacted only after
-- its first confirmed send; in-sequence means an exact non-terminal enrollment.
create function private.load_role_contact_counts(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare role_row app.roles%rowtype; contacted integer; in_sequence integer;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id
    and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  select * into role_row from app.roles where id=p_role_id;
  if role_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','role_not_found');
  end if;
  select pg_catalog.count(distinct membership.id)::integer into contacted
  from app.campaign_memberships membership
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where campaign.role_id=role_row.id and membership.first_sent_at is not null;
  select pg_catalog.count(distinct membership.id)::integer into in_sequence
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where campaign.role_id=role_row.id
    and enrollment.status in ('pending','active','stopping','paused');
  return pg_catalog.jsonb_build_object('outcome','loaded','roleId',role_row.id,
    'contactedCount',contacted,'inSequenceCount',in_sequence);
end
$function$;

-- A CPL Stop is durable intent, never a provider call in the request. The
-- exact enrollment is locked, an existing Stop replays, and an already-
-- dispatched Resume is not guessed safe to supersede.
create function private.stop_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_enrollment_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  enrollment_row record;
  open_control app.enrollment_control_transitions%rowtype;
  provider_campaign_id_value uuid;
  transition_id_value uuid;
  generation_value bigint;
begin
  if not exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if p_enrollment_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;

  select enrollment.id,enrollment.status,enrollment.sending_inbox_id,
    enrollment.contact_method_id,enrollment.person_id,
    enrollment.campaign_membership_id,membership.campaign_id,campaign.role_id,
    campaign.company_id
  into enrollment_row
  from app.sequence_enrollments enrollment
  join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  join app.campaigns campaign on campaign.id=membership.campaign_id
  where enrollment.id=p_enrollment_id for update of enrollment;
  if enrollment_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if enrollment_row.status not in ('pending','active','stopping','paused')
    or exists(select 1 from app.sequence_enrollments successor
      where successor.reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;

  select transition.* into open_control
  from app.enrollment_control_transitions transition
  where transition.sequence_enrollment_id=enrollment_row.id
    and transition.state not in ('done','failed','superseded') for update;
  if open_control.id is not null and open_control.kind='stop' then
    if open_control.outbox_event_id is null then
      perform private.append_enrollment_control_event(
        open_control.id,p_correlation_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome','stop_requested',
      'enrollmentId',enrollment_row.id,'transitionId',open_control.id);
  end if;
  if open_control.id is not null and open_control.dispatched_at is not null then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;
  if open_control.id is not null then
    update app.enrollment_control_transitions set state='superseded',
      resolution='not_dispatched',settled_at=pg_catalog.transaction_timestamp()
    where id=open_control.id;
  end if;

  select provider_campaign.id into provider_campaign_id_value
  from app.provider_campaigns provider_campaign
  where provider_campaign.campaign_id=enrollment_row.campaign_id
    and provider_campaign.sending_inbox_id=enrollment_row.sending_inbox_id
  order by (provider_campaign.retired_at is null) desc,
    provider_campaign.retired_at desc,provider_campaign.id limit 1;
  if provider_campaign_id_value is null then
    return pg_catalog.jsonb_build_object('outcome','not_stoppable');
  end if;
  select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
  from app.enrollment_control_transitions
  where sequence_enrollment_id=enrollment_row.id;
  insert into app.enrollment_control_transitions(
    sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,
    campaign_membership_id,person_id,contact_method_id,kind,cause,
    control_generation,desired_target,request_hash,actor_kind,actor_member_id)
  values(enrollment_row.id,provider_campaign_id_value,enrollment_row.campaign_id,
    enrollment_row.role_id,enrollment_row.company_id,
    enrollment_row.campaign_membership_id,enrollment_row.person_id,
    enrollment_row.contact_method_id,'stop','manual',generation_value,'stopped',
    pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
      generation_value::text||':stop:manual','sha256'),'hex'),
    'member',p_actor_member_id)
  returning id into transition_id_value;
  insert into app.enrollment_holds(sequence_enrollment_id,company_id,
    campaign_membership_id,cause,source_transition_id,applied_by_actor_kind,
    applied_by_member_id)
  values(enrollment_row.id,enrollment_row.company_id,
    enrollment_row.campaign_membership_id,'manual',transition_id_value,'member',
    p_actor_member_id) on conflict do nothing;
  update app.sequence_enrollments set status='stopping'::app.sequence_status,
    stop_reason='manual',updated_at=pg_catalog.transaction_timestamp()
  where id=enrollment_row.id;
  perform private.append_enrollment_control_event(
    transition_id_value,p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome','stop_requested',
    'enrollmentId',enrollment_row.id,'transitionId',transition_id_value);
end
$function$;

create function private.resume_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_enrollment_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare enrollment_row record; inbox_row app.sending_inboxes%rowtype;
  campaign_row app.campaigns%rowtype; provider_row app.provider_campaigns%rowtype;
  policy_row record; hold_row app.enrollment_holds%rowtype;
  transition_id_value uuid; generation_value bigint;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id
    and actor.status='active'::app.member_status)
    or p_enrollment_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select enrollment.*,membership.campaign_id into enrollment_row
  from app.sequence_enrollments enrollment join app.campaign_memberships membership
    on membership.id=enrollment.campaign_membership_id
  where enrollment.id=p_enrollment_id for update of enrollment;
  if enrollment_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if enrollment_row.status<>'paused' or exists(select 1 from app.sequence_enrollments
    where reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_paused');
  end if;
  select * into campaign_row from app.campaigns where id=enrollment_row.campaign_id;
  if campaign_row.status<>'launched' then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select * into hold_row from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id
    and cleared_at is null order by applied_at,id limit 1;
  if hold_row.id is null or hold_row.cause<>'mailbox_unusable'
    or exists(select 1 from app.enrollment_holds where sequence_enrollment_id=enrollment_row.id
      and cleared_at is null and cause<>'mailbox_unusable') then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select * into inbox_row from app.sending_inboxes where id=enrollment_row.sending_inbox_id
    for update;
  select * into policy_row from private.current_sending_policy();
  select * into provider_row from app.provider_campaigns
    where campaign_id=enrollment_row.campaign_id and sending_inbox_id=inbox_row.id
      and retired_at is null order by id limit 1 for update;
  if inbox_row.id is null or inbox_row.retired_at is not null or inbox_row.halted_at is not null
    or not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
    or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
    or provider_row.id is null or provider_row.desired_state<>'active'
    or provider_row.observed_state<>'active' then
    return pg_catalog.jsonb_build_object('outcome','mailbox_not_releasable');
  end if;
  if exists(select 1 from app.enrollment_control_transitions where
    sequence_enrollment_id=enrollment_row.id and state not in ('done','failed','superseded')) then
    return pg_catalog.jsonb_build_object('outcome','held');
  end if;
  select coalesce(pg_catalog.max(control_generation),0)+1 into generation_value
  from app.enrollment_control_transitions where sequence_enrollment_id=enrollment_row.id;
  insert into app.enrollment_control_transitions(sequence_enrollment_id,
    provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
    person_id,contact_method_id,kind,cause,control_generation,desired_target,
    request_hash,actor_kind,actor_member_id)
  values(enrollment_row.id,provider_row.id,campaign_row.id,campaign_row.role_id,
    campaign_row.company_id,enrollment_row.campaign_membership_id,enrollment_row.person_id,
    enrollment_row.contact_method_id,'resume','mailbox_unusable',generation_value,'active',
    pg_catalog.encode(extensions.digest(enrollment_row.id::text||':'||
      generation_value::text||':resume:mailbox_unusable','sha256'),'hex'),
    'member',p_actor_member_id) returning id into transition_id_value;
  update app.enrollment_holds set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id where id=hold_row.id;
  perform private.append_enrollment_control_event(transition_id_value,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    correlation_id,before_json,after_json,occurred_at) values(
    'enrollment.resume_requested','sequence_enrollment',enrollment_row.id,'member',
    p_actor_member_id,p_correlation_id,pg_catalog.jsonb_build_object('status','paused'),
    pg_catalog.jsonb_build_object('transitionId',transition_id_value),
    pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','resume_requested',
    'enrollmentId',enrollment_row.id,'transitionId',transition_id_value);
end
$function$;

-- Capability truth is part of the command contract. The next-unsent-step
-- provider behavior is still unproven, so this protected door validates the
-- exact preconditions but never creates a successor or provider intent.
create function private.reassign_enrollment(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_enrollment_id uuid,
  p_target_inbox_id uuid,p_acknowledged boolean,p_correlation_id uuid
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare enrollment_row app.sequence_enrollments%rowtype;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id and actor.status='active'::app.member_status)
    or p_enrollment_id is null or p_target_inbox_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id;
  if enrollment_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if enrollment_row.status<>'paused' or not exists(select 1 from app.enrollment_holds
    where sequence_enrollment_id=enrollment_row.id and cause='mailbox_unusable'
      and cleared_at is null) or exists(select 1 from app.sequence_enrollments
    where reassigned_from_enrollment_id=enrollment_row.id) then
    return pg_catalog.jsonb_build_object('outcome','not_paused_unusable');
  end if;
  if p_acknowledged is not true then
    return pg_catalog.jsonb_build_object('outcome','acknowledgement_required');
  end if;
  return pg_catalog.jsonb_build_object('outcome','capability_unavailable');
end
$function$;

create function private.resume_mailbox_sends(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_sending_inbox_id uuid,
  p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare inbox_row app.sending_inboxes%rowtype; provider_row app.provider_campaigns%rowtype;
  campaign_row app.campaigns%rowtype; transition_id_value uuid;
  next_generation bigint; waiting_count integer;
begin
  if not exists(select 1 from app.members actor where actor.id=p_actor_member_id
    and actor.auth_user_id=p_actor_auth_user_id and actor.status='active'::app.member_status)
    or p_sending_inbox_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select * into inbox_row from app.sending_inboxes where id=p_sending_inbox_id for update;
  if inbox_row.id is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  if inbox_row.halted_at is null or inbox_row.halt_reason not in ('bounce_rate','complaint_rate') then
    return pg_catalog.jsonb_build_object('outcome','not_halted');
  end if;
  select campaign.* into campaign_row from app.sending_domains domain
  join app.campaigns campaign on campaign.role_id=domain.role_id
  where domain.id=inbox_row.sending_domain_id order by campaign.created_at desc,
    campaign.id desc limit 1;
  if campaign_row.id is not null then
    select * into provider_row from app.provider_campaigns where
      campaign_id=campaign_row.id and sending_inbox_id=inbox_row.id
      and retired_at is null order by created_at desc,id desc limit 1 for update;
  end if;
  if campaign_row.status='launched' and provider_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select pg_catalog.count(*)::integer into waiting_count
  from app.enrollment_holds hold join app.sequence_enrollments enrollment
    on enrollment.id=hold.sequence_enrollment_id
  where enrollment.sending_inbox_id=inbox_row.id and hold.cause='mailbox_health'
    and hold.cleared_at is null;
  update app.enrollment_holds hold set cleared_at=pg_catalog.transaction_timestamp(),
    cleared_by_member_id=p_actor_member_id from app.sequence_enrollments enrollment
  where enrollment.id=hold.sequence_enrollment_id
    and enrollment.sending_inbox_id=inbox_row.id and hold.cause='mailbox_health'
    and hold.cleared_at is null;
  update app.sending_inboxes set halted_at=null,halt_reason=null,halt_rate=null,
    halt_window_sent_count=null,halt_resumed_by_member_id=p_actor_member_id
  where id=inbox_row.id;
  if provider_row.id is not null and campaign_row.status='launched' then
    next_generation:=provider_row.desired_generation+1;
    update app.provider_campaigns set desired_generation=next_generation,
      desired_state='active',lock_version=lock_version+1,
      updated_at=pg_catalog.transaction_timestamp() where id=provider_row.id;
    insert into app.provider_campaign_transitions(provider_campaign_id,campaign_id,
      role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
      created_by_member_id) values(provider_row.id,provider_row.campaign_id,
      provider_row.role_id,provider_row.company_id,'resume_sends','activate','pending',
      next_generation,pg_catalog.encode(extensions.digest('resume_sends|'||
        next_generation::text||'|'||provider_row.id::text,'sha256'),'hex'),
      pg_catalog.jsonb_build_object('schemaVersion',1,'targetState','active',
        'sendingInboxId',inbox_row.id,'desiredGeneration',next_generation),
      p_actor_member_id) returning id into transition_id_value;
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,
    correlation_id,before_json,after_json,occurred_at) values(
    'sending_inbox.resume_requested','sending_inbox',inbox_row.id,'member',
    p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('haltReason',inbox_row.halt_reason,
      'haltRate',inbox_row.halt_rate),
    pg_catalog.jsonb_build_object('waitingCandidates',waiting_count,
      'transitionId',transition_id_value),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','resume_requested',
    'sendingInboxId',inbox_row.id,'transitionId',transition_id_value,
    'waitingCandidateCount',waiting_count);
end
$function$;

-- M13 is the sole widening point for the Settings connection projection. Keep
-- connection probe ownership intact and add only webhook truth and the global
-- unmatched-reply count promised by the architecture.
drop function private.load_sending_connection_summary(uuid,uuid,text);
create function private.load_sending_connection_summary(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_provider text
)
returns table(status text,last_health_check_at timestamptz,last_error_code text,
  mailboxes_not_started integer,mailboxes_warming integer,mailboxes_ready integer,
  mailboxes_paused integer,mailboxes_failed integer,webhook_state text,
  global_unmatched_reply_count integer)
language sql stable security definer set search_path = '' as $function$
  select coalesce(connection.status::text,'pending'),connection.last_health_check_at,
    connection.last_error_code,counted.not_started,counted.warming,counted.ready,
    counted.paused,counted.failed,
    case
      when connection.config_json -> 'webhook' is null then 'missing'
      when connection.config_json #>> '{webhook,lifecycle}' = 'disabled' then 'disabled'
      when connection.config_json #>> '{webhook,lifecycle}' <> 'active' then 'unknown'
      when connection.config_json #>> '{webhook,health,lagging}' = 'true' then 'lagging'
      when connection.config_json #>> '{webhook,health,lagging}' = 'false' then 'healthy'
      else 'unknown'
    end,
    (select pg_catalog.count(*)::integer from app.replies reply
      where reply.match_status='unmatched')
  from (values ('instantly'::text)) tracked(provider)
  left join app.provider_connections connection on connection.provider=tracked.provider
    and connection.scope_type='global' and connection.scope_key='global'
  cross join lateral(select
    pg_catalog.count(*) filter(where inbox.warmup_status='not_started')::integer not_started,
    pg_catalog.count(*) filter(where inbox.warmup_status='warming')::integer warming,
    pg_catalog.count(*) filter(where inbox.warmup_status='ready')::integer ready,
    pg_catalog.count(*) filter(where inbox.warmup_status='paused')::integer paused,
    pg_catalog.count(*) filter(where inbox.warmup_status='failed')::integer failed
    from app.sending_inboxes inbox where inbox.retired_at is null) counted
  where tracked.provider=p_provider and exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status)
$function$;

-- Role mailbox observability uses calendar days, not the last seven rows. A
-- missing day or null denominator makes the window unknown. Complaints remain
-- explicitly unavailable until a reviewed provider signal exists.
create function private.load_mailbox_sending_block(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_now timestamptz default pg_catalog.transaction_timestamp()
)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare result_value jsonb; policy_row app.sending_policy%rowtype;
begin
  if p_role_id is null or p_now is null or not exists(select 1 from app.members actor
    where actor.id=p_actor_member_id and actor.auth_user_id=p_actor_auth_user_id
      and actor.status='active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  if not exists(select 1 from app.roles role where role.id=p_role_id) then
    return pg_catalog.jsonb_build_object('outcome','unavailable');
  end if;
  select * into policy_row from app.sending_policy order by effective_at desc,id desc limit 1;
  select pg_catalog.jsonb_build_object('outcome','loaded','roleId',p_role_id,
    'generatedAt',p_now,'mailboxes',coalesce(pg_catalog.jsonb_agg(projected.value
      order by projected.email) filter(where projected.value is not null),'[]'::jsonb))
  into result_value
  from app.sending_domains domain
  left join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
    and inbox.retired_at is null
  left join lateral (
    select inbox.email::text email,pg_catalog.jsonb_build_object(
      'sendingInboxId',inbox.id,'email',inbox.email::text,
      'today',case when today.id is null or today.released_count is null
          or today.sent_count is null or today.carried_over_count is null
        then pg_catalog.jsonb_build_object('kind','unknown')
        else pg_catalog.jsonb_build_object('kind','measured','policyDay',today.policy_day,
          'allowance',today.total_allowance,'rampDay',today.ramp_day,
          'released',today.released_count,'sent',today.sent_count,
          'carriedOver',today.carried_over_count,'over',today.over_allowance) end,
      'sevenDay',case when seven.days=7 and seven.complete_days=7
        then pg_catalog.jsonb_build_object('kind','measured','sent',seven.sent,
          'bounced',seven.bounced,'bounceRate',case when seven.sent=0 then 0
            else seven.bounced::numeric/seven.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'allTime',case when lifetime.days>0 and lifetime.days=lifetime.complete_days
        then pg_catalog.jsonb_build_object('kind','measured','sent',lifetime.sent,
          'bounced',lifetime.bounced,'bounceRate',case when lifetime.sent=0 then 0
            else lifetime.bounced::numeric/lifetime.sent end)
        else pg_catalog.jsonb_build_object('kind','unknown') end,
      'complaints',pg_catalog.jsonb_build_object('kind','unavailable',
        'reason','capability_unavailable'),
      'halt',case when inbox.halted_at is null then pg_catalog.jsonb_build_object('kind','none')
        else pg_catalog.jsonb_build_object('kind','halted','reason',inbox.halt_reason,
          'rate',inbox.halt_rate,'windowSent',inbox.halt_window_sent_count,
          'haltedAt',inbox.halted_at) end,
      'waitingCandidateCount',(select pg_catalog.count(*)::integer
        from app.enrollment_holds hold join app.sequence_enrollments enrollment
          on enrollment.id=hold.sequence_enrollment_id
        where enrollment.sending_inbox_id=inbox.id and hold.cause='mailbox_health'
          and hold.cleared_at is null),
      'bounceRateThreshold',policy_row.bounce_rate_halt,
      'minimumWindowSends',policy_row.rate_minimum_sends) value
    from lateral(select ledger.* from app.mailbox_send_ledger ledger
      where ledger.sending_inbox_id=inbox.id and ledger.policy_day=
        (p_now at time zone policy_row.send_time_zone)::date) today
    right join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id
        and ledger.policy_day between
          (p_now at time zone policy_row.send_time_zone)::date-6
          and (p_now at time zone policy_row.send_time_zone)::date) seven on true
    cross join lateral(select pg_catalog.count(*)::integer days,
        pg_catalog.count(*) filter(where ledger.sent_count is not null
          and ledger.bounced_count is not null)::integer complete_days,
        coalesce(pg_catalog.sum(ledger.sent_count),0)::integer sent,
        coalesce(pg_catalog.sum(ledger.bounced_count),0)::integer bounced
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=inbox.id) lifetime
    where inbox.id is not null
  ) projected on true
  where domain.role_id=p_role_id and domain.retired_at is null;
  return coalesce(result_value,pg_catalog.jsonb_build_object('outcome','loaded',
    'roleId',p_role_id,'generatedAt',p_now,'mailboxes','[]'::jsonb));
end
$function$;

revoke all privileges on function
  private.load_member_sending_facets(uuid,uuid,uuid,uuid[]),
  private.load_role_contact_counts(uuid,uuid,uuid),
  private.stop_enrollment(uuid,uuid,uuid,uuid),
  private.resume_enrollment(uuid,uuid,uuid,uuid),
  private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid),
  private.resume_mailbox_sends(uuid,uuid,uuid,uuid),
  private.load_sending_connection_summary(uuid,uuid,text),
  private.load_mailbox_sending_block(uuid,uuid,uuid,timestamptz)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function
  private.load_member_sending_facets(uuid,uuid,uuid,uuid[]),
  private.load_role_contact_counts(uuid,uuid,uuid),
  private.stop_enrollment(uuid,uuid,uuid,uuid),
  private.resume_enrollment(uuid,uuid,uuid,uuid),
  private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid),
  private.resume_mailbox_sends(uuid,uuid,uuid,uuid),
  private.load_sending_connection_summary(uuid,uuid,text),
  private.load_mailbox_sending_block(uuid,uuid,uuid,timestamptz)
to provena_web;

-- M13 raises the web deployment floor through the checked WEB_MIN constant.
-- The database compatibility floor records the oldest still-supported runtime,
-- so it deliberately stays at M9's 022000 value; M12's worker floor is tracked
-- independently by WORKER_MIN and must not leak into this global row.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908065000','20260908022000',null);

reset search_path;
reset role;
commit;
