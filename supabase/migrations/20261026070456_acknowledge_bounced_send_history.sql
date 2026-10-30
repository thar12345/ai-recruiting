begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- A bounce may bind an empty message to the execution before exact send copy
-- arrives. Settlement deliberately preserves that link for bounce replay. The
-- separate sent delivery still proves the physical send; acknowledge it only
-- when the other linked message is the scoped, applied bounce placeholder.
do $patch$
declare
  definition text;
  signature text := 'private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)';
  old_fragment text := '      and execution.message_id = message.id';
  new_fragment text := $replacement$      and (execution.message_id = message.id or (
        not exists(select 1 from app.sequence_step_executions holder
          where holder.message_id=message.id and holder.id<>execution.id)
        and exists(
          select 1 from app.messages bounce_message
          join app.message_delivery_events bounce_delivery
            on bounce_delivery.message_id=bounce_message.id and bounce_delivery.status='bounced'
          join app.sending_observations bounce_observation
            on bounce_observation.id=bounce_delivery.sending_observation_id
          where bounce_message.id=execution.message_id
            and bounce_message.direction='outbound' and bounce_message.channel='email'
            and bounce_message.company_id=message.company_id
            and bounce_message.person_id=message.person_id
            and bounce_message.candidacy_id=message.candidacy_id
            and bounce_message.sender_sending_inbox_id=message.sender_sending_inbox_id
            and bounce_message.provider_connection_id=p_provider_connection_id
            and bounce_message.body_text=''
            and (bounce_message.external_message_id is null
              or bounce_message.external_message_id=p_external_message_id)
            and not exists(select 1 from app.message_delivery_events sent
              where sent.message_id=bounce_message.id and sent.status='sent')
            and bounce_delivery.provider_connection_id=p_provider_connection_id
            and bounce_observation.provider_connection_id=p_provider_connection_id
            and bounce_observation.kind='hard_bounce'
            and bounce_observation.association_state='attributed'
            and bounce_observation.application_state='applied'
            and bounce_observation.sequence_enrollment_id=observation.sequence_enrollment_id
            and bounce_observation.sequence_step_execution_id=execution.id
            and bounce_observation.campaign_version_id=execution.campaign_version_id
            and bounce_observation.observed_provider_campaign_external_id=normalized_campaign
            and bounce_observation.observed_mailbox_address=normalized_mailbox
            and bounce_observation.observed_lead_email=normalized_recipient
            and bounce_observation.occurred_at>=observation.occurred_at)))$replacement$;
begin
  definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
      / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Outbound acknowledgement message proof boundary drifted.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.record_hard_bounce(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.sending_outbound_execution_candidates(uuid)') is null then
    raise exception 'Outbound acknowledgement proof functions are missing.';
  end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261026070456','20261021042258',null);
reset search_path;
reset role;
commit;
