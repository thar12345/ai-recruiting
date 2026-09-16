begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914045000','20260908022000',null);

-- A bounce with an exact frozen step can arrive before the corresponding send.
-- Execution identity and message existence are separate facts.
create or replace function private.record_hard_bounce(
  p_observation_id uuid,
  p_correlation_id uuid)
returns table (
  outcome text,
  delivery_event_id uuid,
  contact_method_id uuid,
  campaign_membership_id uuid,
  sequence_enrollment_id uuid,
  observed_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  enrollment_row app.sequence_enrollments;
  successor_row app.sequence_enrollments;
  candidacy_role_id uuid;
  campaign_id uuid;
  resolved_provider_campaign_id uuid;
  sending_domain_id uuid;
  successor_id uuid;
  conversation_result record;
  existing_event app.message_delivery_events;
  adopted_message app.messages;
  candidate_count integer;
  target_message_id uuid;
  target_execution_id uuid;
  new_event_id uuid := pg_catalog.gen_random_uuid();
begin
  -- Discover identifiers without locks, then take every required rank in the
  -- shared order. Predicates are re-read after the complete lock set exists.
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  if observation_row.kind <> 'hard_bounce' then
    return query select 'severity_unestablished'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  -- The enrollment is resolved from the evidence, never from the caller's
  -- claim, and returned so the caller can compare the two. Evidence belonging to
  -- another enrollment would invalidate a third party's address with every layer
  -- agreeing: Enrichment checks that its own join is internally consistent, and
  -- never that it agrees with the enrollment anyone asked about. There is
  -- exactly one place those two facts can be compared, and returning the
  -- resolved value is what puts them there.
  if observation_row.sequence_enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  select enrollment.* into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = observation_row.sequence_enrollment_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy where candidacy.id = enrollment_row.candidacy_id;
  select member.campaign_id into campaign_id
  from app.campaign_memberships as member
  where member.id = enrollment_row.campaign_membership_id;
  select inbox.sending_domain_id into sending_domain_id
  from app.sending_inboxes as inbox where inbox.id = enrollment_row.sending_inbox_id;

  select ownership.provider_campaign_id into resolved_provider_campaign_id
  from app.sending_address_ownership as ownership
  where ownership.sequence_enrollment_id = enrollment_row.id;

  perform 1 from app.companies where id = enrollment_row.company_id for share;
  perform 1 from app.roles where id = candidacy_role_id for key share;
  perform 1 from app.campaigns where id = campaign_id for key share;
  perform 1 from app.provider_campaigns
    where id = resolved_provider_campaign_id for key share;
  perform 1 from app.people where id = enrollment_row.person_id for no key update;
  perform 1 from app.sending_domains where id = sending_domain_id for key share;
  perform 1 from app.sending_inboxes where id = enrollment_row.sending_inbox_id for key share;
  perform 1 from app.candidacies where id = enrollment_row.candidacy_id for key share;
  perform 1 from app.contact_methods where id = enrollment_row.contact_method_id for key share;
  perform 1 from app.campaign_memberships
    where id = enrollment_row.campaign_membership_id for key share;

  -- Shared reassign/bounce serialization point. Discover the live successor only
  -- after it is held, otherwise a successor committed while the predecessor lock
  -- is awaited would be acquired later than messages and delivery rows.
  perform private.lock_sequence_membership_channel(
    enrollment_row.campaign_membership_id, enrollment_row.channel::text);
  select successor.id into successor_id
  from app.sequence_enrollments as successor
  where successor.campaign_membership_id = enrollment_row.campaign_membership_id
    and successor.channel = enrollment_row.channel
    and successor.id <> enrollment_row.id
    and successor.status in ('pending', 'active', 'stopping', 'paused')
    and successor.contact_method_id = enrollment_row.contact_method_id;

  perform 1 from app.sequence_enrollments as locked_enrollment
    where locked_enrollment.id = enrollment_row.id
       or locked_enrollment.id = successor_id
    order by locked_enrollment.id for update;
  perform 1 from app.sequence_step_executions as locked_execution
    where locked_execution.sequence_enrollment_id = enrollment_row.id
       or locked_execution.sequence_enrollment_id = successor_id
    order by locked_execution.id for update;

  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = observation_row.sequence_enrollment_id;
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if observation_row.sequence_enrollment_id is distinct from enrollment_row.id then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  -- Re-prove the complete persisted scope after all earlier-ranked locks. The
  -- observation's enrollment pointer is attribution, not authority: a worker or
  -- reconcile defect must not turn a fact from one connection/campaign/mailbox
  -- into delivery evidence for another address.
  if not exists (
    select 1
    from app.sequence_enrollments as scoped_enrollment
    inner join app.campaign_memberships as scoped_member
      on scoped_member.id = scoped_enrollment.campaign_membership_id
     and scoped_member.candidacy_id = scoped_enrollment.candidacy_id
     and scoped_member.person_id = scoped_enrollment.person_id
    inner join app.candidacies as scoped_candidacy
      on scoped_candidacy.id = scoped_enrollment.candidacy_id
     and scoped_candidacy.person_id = scoped_enrollment.person_id
     and scoped_candidacy.role_id = scoped_member.role_id
    inner join app.campaigns as scoped_campaign
      on scoped_campaign.id = scoped_member.campaign_id
     and scoped_campaign.role_id = scoped_member.role_id
     and scoped_campaign.company_id = scoped_enrollment.company_id
    inner join app.sending_inboxes as scoped_inbox
      on scoped_inbox.id = scoped_enrollment.sending_inbox_id
     and scoped_inbox.company_id = scoped_enrollment.company_id
     and scoped_inbox.provider_connection_id = observation_row.provider_connection_id
    inner join app.sending_domains as scoped_domain
      on scoped_domain.id = scoped_inbox.sending_domain_id
     and scoped_domain.role_id = scoped_member.role_id
     and scoped_domain.company_id = scoped_enrollment.company_id
    inner join app.contact_methods as scoped_contact
      on scoped_contact.id = scoped_enrollment.contact_method_id
     and scoped_contact.person_id = scoped_enrollment.person_id
    inner join app.sending_address_ownership as scoped_ownership
      on scoped_ownership.sequence_enrollment_id = scoped_enrollment.id
     and scoped_ownership.sending_inbox_id = scoped_enrollment.sending_inbox_id
     and scoped_ownership.company_id = scoped_enrollment.company_id
     and scoped_ownership.person_id = scoped_enrollment.person_id
     and scoped_ownership.normalized_email = scoped_contact.normalized_value
    inner join app.provider_campaigns as scoped_provider_campaign
      on scoped_provider_campaign.id = scoped_ownership.provider_campaign_id
     and scoped_provider_campaign.campaign_id = scoped_member.campaign_id
     and scoped_provider_campaign.role_id = scoped_member.role_id
     and scoped_provider_campaign.company_id = scoped_enrollment.company_id
     and scoped_provider_campaign.sending_inbox_id = scoped_enrollment.sending_inbox_id
     and scoped_provider_campaign.provider_connection_id = observation_row.provider_connection_id
    left join app.provider_object_mappings as scoped_campaign_mapping
      on scoped_campaign_mapping.id = scoped_provider_campaign.provider_mapping_id
     and scoped_campaign_mapping.provider_connection_id = observation_row.provider_connection_id
     and scoped_campaign_mapping.object_type = 'campaign'
     and scoped_campaign_mapping.internal_type = 'provider_campaign'
     and scoped_campaign_mapping.internal_id = scoped_provider_campaign.id
    where scoped_enrollment.id = observation_row.sequence_enrollment_id
      and scoped_enrollment.channel = 'email'
      and scoped_enrollment.provider_connection_id = observation_row.provider_connection_id
      and observation_row.association_state = 'attributed'
      and resolved_provider_campaign_id = scoped_provider_campaign.id
      and (observation_row.observed_provider_campaign_external_id is null
        or scoped_campaign_mapping.external_id
          = observation_row.observed_provider_campaign_external_id)
      and (observation_row.observed_mailbox_address is null
        or private.normalize_email(scoped_inbox.email::text)
          = observation_row.observed_mailbox_address)
      and (observation_row.observed_lead_email is null
        or (scoped_ownership.normalized_email = observation_row.observed_lead_email
          and scoped_contact.normalized_value = observation_row.observed_lead_email))
      and (observation_row.observed_provena_enrollment_id is null
        or scoped_enrollment.id = observation_row.observed_provena_enrollment_id)
  ) then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, enrollment_row.id, observation_row.occurred_at;
    return;
  end if;

  -- Replay is the observation, and it is answered from the stored row rather
  -- than re-derived, so a redelivery cannot answer with a different address than
  -- the invalidation it already caused was made against.
  select * into existing_event
  from app.message_delivery_events as delivery
  where delivery.sending_observation_id = p_observation_id;

  if found then
    new_event_id := existing_event.id;
    target_message_id := existing_event.message_id;
    select execution.id into target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id = target_message_id;
    if target_execution_id is null then
      return query select 'observation_mismatch'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  -- Exact settled execution evidence wins and is never replaced by a temporal
  -- guess. A linked message must remain in the observation's recipient scope.
  if observation_row.sequence_step_execution_id is not null then
    select execution.id, execution.message_id
      into target_execution_id, target_message_id
    from app.sequence_step_executions as execution
    where execution.id = observation_row.sequence_step_execution_id
      and execution.sequence_enrollment_id = enrollment_row.id
      and execution.campaign_version_id = observation_row.campaign_version_id;
    if target_execution_id is null then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  if observation_row.provider_resource_type = 'email'
    and observation_row.provider_resource_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || enrollment_row.provider_connection_id::text ||
        ':' || enrollment_row.channel::text || ':' ||
        observation_row.provider_resource_id,
      0));
  end if;

  -- Exact external identity proves the message when the provider supplies it.
  -- Its absence is valid: the observed Instantly payload usually has no email id.
  if observation_row.provider_resource_type = 'email'
    and observation_row.provider_resource_id is not null then
    select message.* into adopted_message
    from app.messages as message
    where message.provider_connection_id = enrollment_row.provider_connection_id
      and message.channel = enrollment_row.channel
      and message.external_message_id = observation_row.provider_resource_id
    for update;
    if adopted_message.id is not null then
      if adopted_message.person_id is distinct from enrollment_row.person_id
        or adopted_message.candidacy_id is distinct from enrollment_row.candidacy_id
        or adopted_message.direction <> 'outbound' then
        return query select 'message_unresolved'::text, null::uuid, null::uuid,
          null::uuid, enrollment_row.id, observation_row.occurred_at;
        return;
      end if;
      if target_message_id is not null
        and target_message_id is distinct from adopted_message.id then
        return query select 'observation_mismatch'::text, null::uuid, null::uuid,
          null::uuid, enrollment_row.id, observation_row.occurred_at;
        return;
      end if;
      target_message_id := adopted_message.id;
    end if;
  end if;

  if target_message_id is not null then
    select message.* into adopted_message
    from app.messages as message
    where message.id = target_message_id
    for update;
    if adopted_message.id is null
      or adopted_message.person_id is distinct from enrollment_row.person_id
      or adopted_message.candidacy_id is distinct from enrollment_row.candidacy_id
      or adopted_message.provider_connection_id
           is distinct from enrollment_row.provider_connection_id
      or adopted_message.channel is distinct from enrollment_row.channel
      or adopted_message.direction <> 'outbound'
      or (observation_row.provider_resource_type = 'email'
        and adopted_message.external_message_id is not null
        and adopted_message.external_message_id
          is distinct from observation_row.provider_resource_id) then
      return query select 'message_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
    if observation_row.provider_resource_type = 'email' then
      update app.messages
      set external_message_id = observation_row.provider_resource_id
      where id = target_message_id and external_message_id is null;
    end if;
  end if;

  -- Without exact identity, adoption is permitted only when there is exactly one
  -- clean sent candidate already linked to this enrollment. Timestamps constrain
  -- eligibility but never choose among multiple candidates.
  if target_message_id is null
    and target_execution_id is null
    and observation_row.provider_resource_type is distinct from 'email' then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(message.id order by message.id))[1],
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_message_id, target_execution_id
    from app.messages as message
    inner join app.sequence_step_executions as execution
      on execution.message_id = message.id
     and execution.sequence_enrollment_id = enrollment_row.id
    where message.person_id = enrollment_row.person_id
      and message.candidacy_id = enrollment_row.candidacy_id
      and message.direction = 'outbound'
      and message.channel = enrollment_row.channel
      and message.provider_connection_id = enrollment_row.provider_connection_id
      and message.occurred_at <= observation_row.occurred_at
      and exists (select 1 from app.message_delivery_events as sent
        where sent.message_id = message.id and sent.status = 'sent')
      and not exists (select 1 from app.message_delivery_events as bounced
        where bounced.message_id = message.id and bounced.status = 'bounced');
    if candidate_count > 1 then
      return query select 'message_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  if target_message_id is not null and target_execution_id is null then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.message_id = target_message_id
      and execution.sequence_enrollment_id = enrollment_row.id;
    if candidate_count > 1 then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  -- The link, and the provisional message when the bounce beat its own send.
  --
  -- It cannot be waited out. A `bounced` execution requires `message_id` by
  -- check constraint, and Enrichment reaches the membership only by joining
  -- message to execution, so a bounce with no linked message never invalidates
  -- the address at all — it would surface as `not_found`, indistinguishable from
  -- a bad fixture. The spike observed the two events six seconds apart, so this
  -- is the ordinary ordering rather than a race.
  --
  -- Exact serialized step evidence may already have settled the execution. If
  -- not, a single eligible execution is safe to link; multiple candidates stay
  -- unresolved rather than inventing sent-history attribution.
  if target_execution_id is null then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id is null
      and (observation_row.sequence_step_execution_id is null
        or execution.id = observation_row.sequence_step_execution_id);

    if candidate_count > 1 then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;

    -- Local release history can be behind the provider, so a bounce for an
    -- enrollment with no execution at all waits rather than refusing: the
    -- pending observation is the reconcile's recovery signal. This is a
    -- different situation from the ordering above and must not collapse into it.
    if target_execution_id is null then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::timestamptz;
      return;
    end if;

  end if;

  -- Exact step attribution does not imply that its outbound message exists.
  -- Allocate and attach for both exact and uniquely discovered executions;
  -- the same branch also preserves replay and send-first message identity.
  if target_message_id is null then
    select * into conversation_result
    from private.ensure_enrollment_conversation(enrollment_row.id, p_correlation_id);
    if conversation_result.outcome = 'not_found' then
      return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
        null::uuid, null::timestamptz;
      return;
    end if;

    -- Every clause of Enrichment's predicate, because a row missing any one of
    -- them is invisible to the join and the address is silently never
    -- invalidated with nothing to show why. `body_text = ''` is permitted only
    -- alongside the observation link: the bounce proves a message was sent,
    -- not what it said.
    target_message_id := pg_catalog.gen_random_uuid();
    insert into app.messages (
      id, conversation_id, company_id, role_id, candidacy_id, person_id,
      channel, direction, sender_actor_kind, sender_sending_inbox_id,
      sender_provider_connection_id, body_text, provider_connection_id,
      webhook_inbox_id, delivery_status, occurred_at)
    values (
      target_message_id, conversation_result.conversation_id,
      enrollment_row.company_id, candidacy_role_id, enrollment_row.candidacy_id,
      enrollment_row.person_id, enrollment_row.channel, 'outbound',
      'provider'::app.actor_kind, enrollment_row.sending_inbox_id,
      enrollment_row.provider_connection_id, '',
      enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
      'bounced', observation_row.occurred_at);

    if observation_row.provider_resource_type = 'email' then
      update app.messages
      set external_message_id = observation_row.provider_resource_id
      where id = target_message_id;
    end if;
  end if;

  update app.sequence_step_executions as execution
  set message_id = target_message_id
  where execution.id = target_execution_id
    and execution.message_id is null;

  if not found and not exists (
    select 1 from app.sequence_step_executions
    where id = target_execution_id and message_id = target_message_id) then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, enrollment_row.id, observation_row.occurred_at;
    return;
  end if;

  if existing_event.id is null then
    insert into app.message_delivery_events (
      id, message_id, status, provider_connection_id, webhook_inbox_id,
      sending_observation_id, failure_code, occurred_at)
    values (
      new_event_id, target_message_id, 'bounced',
      enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
      p_observation_id, 'hard_bounce', observation_row.occurred_at);
  end if;

  -- Stopped by naming the terminal side. An execution state this reducer has
  -- never heard of is stopped rather than silently left to send to a dead
  -- address, which is the direction the unknown value has to land on.
  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = enrollment_row.id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  -- A replied, suppressed or stopped enrollment keeps its own disposition. The
  -- bounce is still persisted and the address is still invalidated; history is
  -- never rewritten to say the member bounced.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'bounced',
        completed_at = observation_row.occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = enrollment_row.id;
  end if;

  -- The reassignment case, which architecture.md states as two rows rather than
  -- one. When the bounce names an old lead, the membership's current enrollment
  -- is stopped only if it still sends to the same address. Collapsing this into
  -- "stop this membership's current enrollment" would end a live sequence to a
  -- working address on the strength of a bounce from a dead one.
  select * into successor_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = successor_id
    and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    and enrollment.contact_method_id = enrollment_row.contact_method_id;

  if found then
    update app.sequence_step_executions as execution
    set status = 'cancelled'
    where execution.sequence_enrollment_id = successor_row.id
      and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

    update app.sequence_enrollments as enrollment
    set status = 'bounced',
        completed_at = observation_row.occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = successor_row.id;
  end if;

  return query select case when existing_event.id is null then 'recorded' else 'duplicate' end,
    new_event_id,
    enrollment_row.contact_method_id, enrollment_row.campaign_membership_id,
    enrollment_row.id, observation_row.occurred_at;
end
$function$;

reset search_path;
reset role;
commit;
