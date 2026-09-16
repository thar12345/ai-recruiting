begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- A blank follow-up wire subject means inheritance, not an empty delivered
-- subject. Preserve the wire serialization. Only an earlier, independently
-- acknowledged actual first send supplies the original thread subject; editing
-- the first step later must never rewrite this evidence. The exact plain/Re:
-- variants are the reviewed provider contract, not general subject stripping.
create function private.sending_outbound_effective_subjects(p_enrollment_id uuid,
  p_occurred_at timestamptz,p_position integer,p_wire_subject text,p_first_name text)
returns table(subject text) language sql stable security definer set search_path='' as $function$
  with first_subjects as (
    select distinct evidence.subject
    from app.sending_observations observation
    join app.message_delivery_events delivery on delivery.sending_observation_id=observation.id
      and delivery.status='sent'
    join app.messages message on message.id=delivery.message_id and message.direction='outbound'
      and message.channel='email' and message.provider_connection_id=observation.provider_connection_id
    join app.sending_outbound_evidence_acknowledgements evidence
      on evidence.provider_connection_id=observation.provider_connection_id
      and evidence.observation_ids=jsonb_build_array(observation.id)
      and evidence.content_redacted_at is null and not evidence.body_unavailable
      and evidence.occurred_at=observation.occurred_at
    where observation.sequence_enrollment_id=p_enrollment_id and observation.kind='send'
      and observation.application_state='applied' and observation.association_state='attributed'
      and observation.occurred_at<=p_occurred_at
      and length(evidence.subject) between 1 and 1000
      and ((evidence.disposition='attributed'
        and evidence.external_message_id=message.external_message_id
        and evidence.subject=message.subject and evidence.body_text=message.body_text and exists(
        select 1 from private.sequence_execution_plan_source(observation.sequence_step_execution_id) source
        where source.provider_position=1))
        or (evidence.disposition='unresolved' and evidence.reason_code='execution_evidence_ambiguous'
          and exists(select 1 from app.sequence_slot_fulfillments fulfillment
            where fulfillment.observation_id=observation.id and fulfillment.provider_position=1)))
  ), original as (select min(subject) subject from first_subjects having count(*)=1)
  select replace(p_wire_subject,'{{firstName}}',coalesce(p_first_name,''))
  where p_wire_subject<>'' or p_position=1
  union
  select variant.subject from original cross join lateral
    (values(original.subject),('Re: '||original.subject)) variant(subject)
  where p_wire_subject='' and p_position>1
$function$;

-- Source candidates are transport history, not the current future plan. A
-- superseded execution can still be the source of delayed provider copy.
create function private.sending_outbound_execution_candidates(p_observation_id uuid)
returns table(sequence_step_execution_id uuid,campaign_version_id uuid,
  provider_position integer,provider_step text,subject text,body_text text,
  message_id uuid,scheduled_for timestamptz)
language sql stable security definer set search_path='' as $function$
  select distinct execution.id,execution.campaign_version_id,source.provider_position,
    mapping->>'providerStep',
    effective.subject,
    replace(mapping->>'body','{{firstName}}',replace(replace(replace(
      coalesce(member.frozen_first_name,''),'&','&amp;'),'<','&lt;'),'>','&gt;')),
    delivery.message_id,execution.scheduled_for
  from app.sending_observations observation
  join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    and enrollment.provider_connection_id=observation.provider_connection_id
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    and membership.candidacy_id=enrollment.candidacy_id and membership.person_id=enrollment.person_id
  join app.send_release_batch_members member on member.sequence_enrollment_id=enrollment.id
    and member.release_batch_id=enrollment.release_batch_id
    and member.sending_inbox_id=enrollment.sending_inbox_id
  join app.send_release_batches batch on batch.id=member.release_batch_id
    and batch.campaign_id=membership.campaign_id
    and batch.sending_inbox_id=enrollment.sending_inbox_id
    and batch.campaign_version_id=enrollment.campaign_version_id
  join app.message_delivery_events delivery on delivery.sending_observation_id=observation.id
    and delivery.status='sent'
  join app.messages message on message.id=delivery.message_id
    and message.direction='outbound' and message.channel='email'
    and message.provider_connection_id=observation.provider_connection_id
    and message.sender_sending_inbox_id=enrollment.sending_inbox_id
    and message.person_id=enrollment.person_id and message.candidacy_id=enrollment.candidacy_id
  join app.sequence_step_executions execution on execution.sequence_enrollment_id=enrollment.id
  cross join lateral private.sequence_execution_plan_source(execution.id) source
  join app.provider_campaign_serializations serialization on serialization.id=source.serialization_id
    and serialization.source_version_id=execution.campaign_version_id
    and serialization.provider_campaign_id=batch.provider_campaign_id
    and serialization.campaign_id=membership.campaign_id
  cross join lateral jsonb_array_elements(serialization.step_mapping_json) mapping
  cross join lateral private.sending_outbound_effective_subjects(enrollment.id,observation.occurred_at,
    source.provider_position,mapping->>'subject',member.frozen_first_name) effective
  where observation.id=p_observation_id and observation.kind='send'
    and observation.application_state='applied' and observation.association_state='attributed'
    and member.frozen_first_name is not null
    and mapping ?& array['body','providerStep','sourceStepId','sourcePosition','subject']
    and mapping->>'sourceStepId'=execution.campaign_step_id::text
    and mapping->>'sourcePosition'=source.provider_position::text
    and length(mapping->>'body')<=100000 and length(mapping->>'subject')<=1000
    and length(mapping->>'providerStep') between 1 and 100
$function$;

do $patch$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.record_sending_observation(uuid,text,text,uuid,text,text,timestamptz,timestamptz,text,uuid,text,uuid,integer,text,text,text,uuid,text,text,text,boolean,text,text,boolean)',
      $old$  if resolved_association = 'attributed' and p_provider_step_ordinal is not null then$old$,
      $new$  -- A callback ordinal is retained as evidence, never proof of which
  -- copy a send used. Older single-version bounce linkage remains compatible;
  -- after any replan, bounce identity is independent of exact copy too.
  if resolved_association = 'attributed' and p_provider_step_ordinal is not null
    and p_kind<>'send'
    and not private.sequence_has_replanned(p_sequence_enrollment_id) then$new$),
    ('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)',
      $old$      select execution.id, execution.campaign_version_id,
        execution.scheduled_for, mapping
      from app.sequence_step_executions as execution
      join app.provider_campaign_serializations as serialization
        on serialization.id = (observation_row ->> 'serialization_id')::uuid
       and serialization.source_version_id = execution.campaign_version_id
      cross join lateral pg_catalog.jsonb_array_elements(serialization.step_mapping_json)
        as mapping
      where execution.sequence_enrollment_id = (observation_row ->> 'enrollment_id')::uuid
        and mapping ?& array['body','providerStep','sourceStepId','sourcePosition','subject']
        and mapping ->> 'sourceStepId' = execution.campaign_step_id::text
        and mapping ->> 'sourcePosition' = (
          select step.position::text from app.campaign_steps as step
          where step.id = execution.campaign_step_id
            and step.campaign_version_id = execution.campaign_version_id)
        and pg_catalog.length(mapping ->> 'body') <= 100000
        and pg_catalog.length(mapping ->> 'subject') <= 1000
        and pg_catalog.length(mapping ->> 'providerStep') between 1 and 100
      order by execution.scheduled_for, execution.id
      limit p_max_attribution_candidates + 1$old$,
      $new$      select candidate.sequence_step_execution_id as id,candidate.campaign_version_id,
        candidate.scheduled_for,jsonb_build_object('body',candidate.body_text,
          'subject',candidate.subject,'providerStep',candidate.provider_step) as mapping
      from private.sending_outbound_execution_candidates((observation_row->>'id')::uuid) candidate
      order by candidate.scheduled_for,candidate.sequence_step_execution_id
      limit p_max_attribution_candidates+1$new$),
    ('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)',
      $old$        'bodyText', pg_catalog.replace(mapping ->> 'body','{{firstName}}',
          pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
            coalesce(observation_row ->> 'frozen_first_name',''),'&','&amp;'),'<','&lt;'),'>','&gt;')),$old$,
      $new$        'bodyText',mapping->>'body',$new$),
    ('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)',
      $old$        'subject', pg_catalog.replace(mapping ->> 'subject','{{firstName}}',
          coalesce(observation_row ->> 'frozen_first_name','')))$old$,
      $new$        'subject',mapping->>'subject')$new$),
    ('private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)',
      $old$  update app.sending_observations as observation
  set sequence_step_execution_id = p_sequence_step_execution_id,$old$,
      $new$  -- A scoped execution alone is a plan, not proof of its sent copy.
  -- Production releases require one actual immutable payload match; identical
  -- versions can fulfill their logical slot separately but remain unattributed.
  if observation_row.kind='send' and exists(
    select 1 from app.sequence_enrollments enrollment
    where enrollment.id=observation_row.sequence_enrollment_id and enrollment.release_batch_id is not null)
    and (p_message_id is null or not exists(
      select 1 from private.sending_outbound_execution_candidates(p_observation_id) candidate
      where candidate.sequence_step_execution_id=p_sequence_step_execution_id
        and candidate.campaign_version_id=p_campaign_version_id and candidate.message_id=p_message_id
        and candidate.subject=p_subject and candidate.body_text=p_sent_body_text
        and (select count(distinct other.sequence_step_execution_id)
          from private.sending_outbound_execution_candidates(p_observation_id) other
          where other.subject=p_subject
            and other.body_text=p_sent_body_text)=1)) then
    return query select 'conflict'::text;
    return;
  end if;
  update app.sending_observations as observation
  set sequence_step_execution_id = p_sequence_step_execution_id,$new$),
    ('private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
      '      and membership.campaign_version_id = execution.campaign_version_id',
      '      and membership.campaign_id = (select version.campaign_id from app.campaign_versions version where version.id=execution.campaign_version_id)'),
    ('private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
      '      and release_batch.campaign_version_id = execution.campaign_version_id',
      '      and release_batch.campaign_version_id = enrollment.campaign_version_id'),
    ('private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
      $old$      and pg_catalog.replace(step_mapping ->> 'subject','{{firstName}}',
        coalesce(release_member.frozen_first_name,'')) = p_subject$old$,
      $new$      and exists(select 1 from private.sending_outbound_execution_candidates(observation.id) candidate
        where candidate.sequence_step_execution_id=execution.id
          and candidate.provider_step=p_provider_step and candidate.subject=p_subject
          and candidate.body_text=p_body_text)$new$),
    ('private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)',
      $old$    inner join app.provider_campaign_serializations as serialization
      on serialization.id = release_batch.serialization_id$old$,
      $new$    cross join lateral private.sequence_execution_plan_source(execution.id) source
    inner join app.provider_campaign_serializations as serialization
      on serialization.id = source.serialization_id$new$)
  ) as patches(signature,old_fragment,new_fragment)
  loop
    definition:=pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Resumed attribution requires one exact boundary in %.',patch.signature;
    end if;
    execute replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end $patch$;

-- Production carries the actual outbound provider coordinate. Legacy callers
-- without it can bind only a globally unique full payload, never choose among
-- equal bodies at different positions.
do $coordinate$
declare definition text; needle text;
begin
  definition:=pg_get_functiondef('private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)'::regprocedure);
  needle:='p_now timestamp with time zone)';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Exact outbound coordinate signature is not unique';
  end if;
  definition:=replace(definition,needle,'p_now timestamp with time zone, p_provider_step text)');
  definition:=replace(definition,
    'candidate.sequence_step_execution_id=p_sequence_step_execution_id',
    'candidate.sequence_step_execution_id=p_sequence_step_execution_id and candidate.provider_step=p_provider_step');
  definition:=replace(definition,'where other.subject=p_subject',
    'where other.provider_step=p_provider_step and other.subject=p_subject');
  execute definition;
end $coordinate$;
revoke all on function private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz,text)
to provena_worker;

-- A post-Resume bounce establishes the dead address immediately even if its
-- copy version is unknown. Do not invent an execution merely to satisfy the
-- old Enrichment join: preserve the independently scoped observation/message.
do $bounce$
declare definition text; patch record;
begin
  for patch in select * from (values
    ('private.record_hard_bounce(uuid,uuid)',
      $old$  if target_execution_id is null then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id is null$old$,
      $new$  if target_execution_id is null and not private.sequence_has_replanned(enrollment_row.id) then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id is null$new$),
    ('private.record_hard_bounce(uuid,uuid)',
      $old$  update app.sequence_step_executions as execution
  set message_id = target_message_id
  where execution.id = target_execution_id
    and execution.message_id is null;

  if not found and not exists (
    select 1 from app.sequence_step_executions
    where id = target_execution_id and message_id = target_message_id) then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, enrollment_row.id, observation_row.occurred_at;
    return;
  end if;$old$,
      $new$  if target_execution_id is not null then
    update app.sequence_step_executions as execution
    set message_id=target_message_id where execution.id=target_execution_id and execution.message_id is null;
    if not found and not exists(select 1 from app.sequence_step_executions
      where id=target_execution_id and message_id=target_message_id) then
      return query select 'observation_mismatch'::text,null::uuid,null::uuid,
        null::uuid,enrollment_row.id,observation_row.occurred_at;
      return;
    end if;
  end if;$new$),
    ('private.invalidate_contact_method_for_bounce_before_correctness(uuid,uuid,timestamptz,uuid,uuid)',
      $old$  join app.sequence_step_executions as execution on execution.message_id = message.id
  join app.sequence_enrollments as enrollment on enrollment.id = execution.sequence_enrollment_id$old$,
      $new$  join app.sequence_enrollments enrollment on (
    exists(select 1 from app.sequence_step_executions execution
      where execution.message_id=message.id and execution.sequence_enrollment_id=enrollment.id)
    or (not exists(select 1 from app.sequence_step_executions execution where execution.message_id=message.id)
      and exists(select 1 from app.sending_observations observation
        join app.sending_inboxes inbox on inbox.id=enrollment.sending_inbox_id
        join app.contact_methods observed_contact on observed_contact.id=enrollment.contact_method_id
        where observation.id=delivery.sending_observation_id and observation.kind='hard_bounce'
          and observation.association_state='attributed'
          and observation.sequence_enrollment_id=enrollment.id
          and observation.provider_connection_id=delivery.provider_connection_id
          and observation.occurred_at=delivery.occurred_at
          and observation.observed_lead_email=observed_contact.normalized_value
          and observation.observed_mailbox_address=private.normalize_email(inbox.email::text)
          and (observation.observed_provena_enrollment_id is null
            or observation.observed_provena_enrollment_id=enrollment.id)
          and message.sender_sending_inbox_id=enrollment.sending_inbox_id
          and message.company_id=enrollment.company_id)))$new$)
  ) as patches(signature,old_fragment,new_fragment)
  loop
    definition:=pg_get_functiondef(patch.signature::regprocedure);
    if (length(definition)-length(replace(definition,patch.old_fragment,'')))/length(patch.old_fragment)<>1 then
      raise exception 'Independent bounce evidence requires one exact boundary in %.',patch.signature;
    end if;
    execute replace(definition,patch.old_fragment,patch.new_fragment);
  end loop;
end $bounce$;

-- Resolve a physical message to a logical position separately from its exact
-- copy version. Identical historical payloads may prove one position without
-- proving one version; neither fact is manufactured from callback ordinals.
create function private.fulfill_sequence_slot_from_outbound_evidence(
  p_provider_connection_id uuid,p_provider_resource_id text,p_observation_id uuid)
returns text language plpgsql security definer set search_path='' as $function$
declare evidence app.sending_outbound_evidence_acknowledgements;
  lookup jsonb; candidates uuid[]; positions integer[]; candidate_count integer;
begin
  select * into evidence from app.sending_outbound_evidence_acknowledgements
  where provider_connection_id=p_provider_connection_id and provider_resource_id=p_provider_resource_id;
  if evidence.id is null or evidence.content_redacted_at is not null
    or evidence.body_unavailable or evidence.provider_step is null
    or evidence.observation_ids<>jsonb_build_array(p_observation_id)
    or (evidence.disposition='unresolved' and evidence.reason_code<>'execution_evidence_ambiguous') then
    return 'unresolved';
  end if;
  select value into lookup from private.list_relevant_provisional_sends(
    p_provider_connection_id,jsonb_build_array(jsonb_build_object(
      'providerResourceId',evidence.provider_resource_id,'externalMessageId',evidence.external_message_id,
      'providerCampaignId',evidence.provider_campaign_external_id,'mailboxAddress',evidence.mailbox_address,
      'recipientAddress',evidence.recipient_address,'providerStep',evidence.provider_step,
      'subject',evidence.subject,'bodyText',evidence.body_text,
      'occurredAt',evidence.occurred_at,'createdAt',evidence.resource_created_at)),8,50,60000);
  if not ((lookup->>'state'='candidate' and lookup#>>'{observation,observationId}'=p_observation_id::text)
    or (lookup->>'state'='already_consumed' and lookup->>'observationId'=p_observation_id::text)) then
    return 'unresolved';
  end if;
  select count(*) into candidate_count from (
    select 1 from private.sending_outbound_execution_candidates(p_observation_id) limit 51) bounded;
  if candidate_count>50 then return 'unresolved'; end if;
  select array_agg(distinct candidate.sequence_step_execution_id order by candidate.sequence_step_execution_id),
    array_agg(distinct candidate.provider_position order by candidate.provider_position)
  into candidates,positions from private.sending_outbound_execution_candidates(p_observation_id) candidate
  where candidate.provider_step=evidence.provider_step and candidate.subject=evidence.subject
    and candidate.body_text=evidence.body_text;
  if coalesce(cardinality(candidates),0)=0 or cardinality(positions)<>1 then return 'unresolved'; end if;
  return private.record_sequence_slot_fulfillment(p_observation_id,positions[1],candidates);
end $function$;

alter function private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,
  timestamptz,timestamptz,text,uuid[],text,timestamptz) rename to acknowledge_sending_outbound_evidence_before_replanning;
create function private.acknowledge_sending_outbound_evidence(
  p_provider_connection_id uuid,p_provider_resource_id text,p_external_message_id text,
  p_provider_campaign_external_id text,p_mailbox_address text,p_recipient_address text,
  p_provider_step text,p_subject text,p_body_text text,p_occurred_at timestamptz,
  p_resource_created_at timestamptz,p_disposition text,p_observation_ids uuid[],
  p_reason_code text,p_acknowledged_at timestamptz)
returns table(outcome text) language plpgsql security definer set search_path='' as $function$
declare result text; lookup jsonb; previous app.sending_outbound_evidence_acknowledgements;
  matched_observation uuid; incoming_digest text;
begin
  -- Serialize discovery promotion with the existing acknowledgement writer.
  -- Taking its advisory lock before touching the row avoids an update-row ->
  -- advisory inversion against concurrent identical history replay.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-outbound-evidence:'||p_provider_connection_id::text||':'||p_provider_resource_id,0));
  -- An initially missing callback can later acquire one exact applied send.
  -- Promote only that evidence-identical discovery; never rewrite content or
  -- replace a previously identified observation with another one.
  if p_disposition='unresolved' and p_reason_code in ('execution_evidence_ambiguous','execution_evidence_not_found')
    and cardinality(p_observation_ids)=1 and p_body_text is not null then
    select * into previous from app.sending_outbound_evidence_acknowledgements
    where provider_connection_id=p_provider_connection_id and provider_resource_id=p_provider_resource_id;
    incoming_digest:=private.sending_outbound_evidence_sha256(p_provider_resource_id,p_external_message_id,
      lower(btrim(p_provider_campaign_external_id)),private.normalize_email(p_mailbox_address),
      private.normalize_email(p_recipient_address),p_provider_step,p_subject,p_body_text,
      p_occurred_at,p_resource_created_at);
    if previous.disposition='unresolved' and previous.evidence_sha256=incoming_digest
      and ((previous.observation_ids='[]'::jsonb and previous.reason_code='send_callback_unobserved')
        or (previous.observation_ids=jsonb_build_array(p_observation_ids[1])
          and previous.reason_code='execution_evidence_not_found'
          and p_reason_code='execution_evidence_ambiguous')) then
      select value into lookup from private.list_relevant_provisional_sends(p_provider_connection_id,
        jsonb_build_array(jsonb_build_object('providerResourceId',p_provider_resource_id,
          'externalMessageId',p_external_message_id,'providerCampaignId',p_provider_campaign_external_id,
          'mailboxAddress',p_mailbox_address,'recipientAddress',p_recipient_address,
          'providerStep',p_provider_step,'subject',p_subject,'bodyText',p_body_text,
          'occurredAt',p_occurred_at,'createdAt',p_resource_created_at)),8,50,60000);
      if lookup->>'state'='candidate'
        and lookup#>>'{observation,observationId}'=p_observation_ids[1]::text
        and (p_reason_code<>'execution_evidence_ambiguous' or (
          select count(distinct candidate.sequence_step_execution_id)>1
          from private.sending_outbound_execution_candidates(p_observation_ids[1]) candidate
          where candidate.provider_step=p_provider_step and candidate.subject=p_subject
            and candidate.body_text=p_body_text)) then
        update app.sending_outbound_evidence_acknowledgements
        set observation_ids=jsonb_build_array(p_observation_ids[1]),reason_code=p_reason_code
        where id=previous.id and disposition='unresolved' and observation_ids=previous.observation_ids
          and evidence_sha256=incoming_digest;
      end if;
    end if;
  end if;
  select recorded.outcome into result from private.acknowledge_sending_outbound_evidence_before_replanning(
    p_provider_connection_id,p_provider_resource_id,p_external_message_id,p_provider_campaign_external_id,
    p_mailbox_address,p_recipient_address,p_provider_step,p_subject,p_body_text,p_occurred_at,
    p_resource_created_at,p_disposition,p_observation_ids,p_reason_code,p_acknowledged_at) recorded;
  if result in ('acknowledged','already_acknowledged') and cardinality(p_observation_ids)=1 then
    matched_observation:=p_observation_ids[1];
    perform private.fulfill_sequence_slot_from_outbound_evidence(
      p_provider_connection_id,p_provider_resource_id,matched_observation);
  end if;
  return query select result;
end $function$;

revoke all on function private.sending_outbound_execution_candidates(uuid),
  private.sending_outbound_effective_subjects(uuid,timestamptz,integer,text,text)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
revoke all on function private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid),
  private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,
    timestamptz,timestamptz,text,uuid[],text,timestamptz),
  private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,
    timestamptz,timestamptz,text,uuid[],text,timestamptz)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,
  timestamptz,timestamptz,text,uuid[],text,timestamptz) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260915060000','20260908022000',null);
reset search_path;
reset role;
commit;
