begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Keep individual reports for provenance. Their timestamps and delivery keys
-- can differ even when they describe the same provider email resource.
do $patch$
declare
  definition text;
  patch record;
begin
  for patch in select * from (values
    ('private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
     '  counted boolean := false;',
     E'  counted boolean := false;\n  canonical_send record;\n  canonical_count integer;'),
    ('private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
     '  -- Replay is keyed on the observation, which is the reduction unit.',
     $new$  -- Older workers passed webhook email_id in this argument. Accept that
  -- rolling-compatible input after its scope check, but never persist a provider
  -- resource ID in the email-server Message-ID field.
  p_external_message_id := null;

  -- Replay is keyed on the observation, which is the reduction unit.$new$),
    ('private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
     '  -- A late ID-less callback near a counted stable-ID poll might be that same',
     $new$  if observation_row.provider_resource_type = 'email'
    and observation_row.provider_resource_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-physical-email:' || observation_row.provider_connection_id::text ||
        ':' || observation_row.provider_resource_id, 0));

    select pg_catalog.count(*) into canonical_count
    from app.sending_observations candidate
    join app.message_delivery_events delivery
      on delivery.sending_observation_id = candidate.id and delivery.status = 'sent'
    where candidate.provider_connection_id = observation_row.provider_connection_id
      and candidate.provider_resource_type = 'email'
      and candidate.provider_resource_id = observation_row.provider_resource_id
      and candidate.kind = 'send' and candidate.application_state = 'applied'
      and candidate.id <> p_observation_id;

    if canonical_count > 1 then
      return query select 'attribution_conflict'::text, null::uuid, null::date, false, null::uuid;
      return;
    end if;
    if canonical_count = 1 then
      select candidate.*, delivery.message_id into canonical_send
      from app.sending_observations candidate
      join app.message_delivery_events delivery
        on delivery.sending_observation_id = candidate.id and delivery.status = 'sent'
      where candidate.provider_connection_id = observation_row.provider_connection_id
        and candidate.provider_resource_type = 'email'
        and candidate.provider_resource_id = observation_row.provider_resource_id
        and candidate.kind = 'send' and candidate.application_state = 'applied'
        and candidate.id <> p_observation_id;

      if canonical_send.sequence_enrollment_id is distinct from p_sequence_enrollment_id
        or canonical_send.association_state <> 'attributed'
        or canonical_send.observed_provider_campaign_external_id is null
        or canonical_send.observed_provider_campaign_external_id
          is distinct from observation_row.observed_provider_campaign_external_id
        or canonical_send.observed_mailbox_address is null
        or canonical_send.observed_mailbox_address
          is distinct from observation_row.observed_mailbox_address
        or canonical_send.observed_lead_email is null
        or canonical_send.observed_lead_email is distinct from observation_row.observed_lead_email then
        return query select 'observation_mismatch'::text, null::uuid, null::date, false, null::uuid;
        return;
      end if;

      perform private.mark_sending_observation_applied(
        p_observation_id, pg_catalog.transaction_timestamp());
      insert into app.audit_events(action, resource_type, resource_id, actor_kind,
        correlation_id, after_json, occurred_at)
      values ('sending.duplicate_send_observed', 'sending_observation', p_observation_id,
        'system', p_correlation_id, pg_catalog.jsonb_build_object(
          'canonicalObservationId', canonical_send.id,
          'messageId', canonical_send.message_id), pg_catalog.transaction_timestamp());
      return query select 'duplicate'::text, canonical_send.message_id, null::date,
        false, canonical_send.sequence_step_execution_id;
      return;
    end if;
  end if;

  -- A late ID-less callback near a counted stable-ID poll might be that same$new$),
    ('private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)',
     'if observation_row.source=''webhook'' and p_external_message_id is null and exists (',
     'if observation_row.source=''webhook'' and observation_row.provider_resource_id is null and exists ('),
    ('private.recover_outbound_history_send_pre_triage(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)',
     'and candidate.kind=''send'' and candidate.source=''webhook''',
     E'and candidate.kind=''send'' and candidate.source=''webhook''\n      and candidate.provider_resource_id is null'),
    ('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)',
     $old$        and (case when message.external_message_id is not null
          then message.external_message_id = evidence_item ->> 'externalMessageId'
          when observation.source = 'reconcile' and observation.provider_resource_type = 'email'
          then observation.provider_resource_id = evidence_item ->> 'providerResourceId' else true end)$old$,
     $new$        and (case when message.external_message_id is not null
          then message.external_message_id = evidence_item ->> 'externalMessageId'
          when observation.provider_resource_type = 'email'
          and observation.provider_resource_id is not null
          then observation.provider_resource_id = evidence_item ->> 'providerResourceId' else true end)$new$)
  ) as patches(signature, old_fragment, new_fragment)
  loop
    definition := pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    if (pg_catalog.length(definition) -
      pg_catalog.length(pg_catalog.replace(definition, patch.old_fragment, '')))
      / pg_catalog.length(patch.old_fragment) <> 1 then
      raise exception 'Physical send identity boundary drifted: %', patch.signature;
    end if;
    execute pg_catalog.replace(definition, patch.old_fragment, patch.new_fragment);
  end loop;
end $patch$;

do $check$
begin
  if pg_catalog.to_regprocedure(
    'private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)') is null
    or pg_catalog.to_regprocedure(
    'private.recover_outbound_history_send_pre_triage(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)') is null then
    raise exception 'Physical send identity prerequisites are missing';
  end if;
end $check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261020145001', '20261019064524', null);
reset search_path;
reset role;
commit;
