begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Instantly can deliver an `email_sent` webhook minutes after the email left,
-- stamped with the delivery time. Outbound history pairs its row with that
-- webhook only inside a 60 second occurrence window, so a late callback left the
-- history row as `send_callback_unobserved`, the step unattributed and the
-- sequence unable to complete. When both sides carry the same provider email id
-- that identity is exact, so it no longer needs the window. Observations without
-- an email id keep the window. Expand-only: existing doors keep their shapes.

do $patch$
declare definition text; needle text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)'::regprocedure);
  needle := E'        and observation.occurred_at between\n'
    || E'          occurred_at_value - p_occurrence_tolerance_ms * interval ''1 millisecond''\n'
    || E'          and occurred_at_value + p_occurrence_tolerance_ms * interval ''1 millisecond''';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
      / pg_catalog.length(needle) <> 1 then
    raise exception 'Provisional send occurrence window drifted';
  end if;
  execute pg_catalog.replace(definition, needle,
    E'        and ((observation.provider_resource_type = ''email''\n'
    || E'            and observation.provider_resource_id = resource_id)\n'
    || E'          or observation.occurred_at between\n'
    || E'          occurred_at_value - p_occurrence_tolerance_ms * interval ''1 millisecond''\n'
    || E'          and occurred_at_value + p_occurrence_tolerance_ms * interval ''1 millisecond'')');

  definition := pg_catalog.pg_get_functiondef(
    'private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)'::regprocedure);
  needle := E'      and (observation.occurred_at = p_occurred_at\n'
    || E'        or (observation.provider_resource_type = ''email''\n'
    || E'          and observation.provider_resource_id = p_provider_resource_id\n'
    || E'          and observation.occurred_at between p_occurred_at - interval ''60 seconds''\n'
    || E'            and p_occurred_at + interval ''60 seconds''))';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
      / pg_catalog.length(needle) <> 1 then
    raise exception 'Outbound evidence occurrence proof drifted';
  end if;
  execute pg_catalog.replace(definition, needle,
    E'      and (observation.occurred_at = p_occurred_at\n'
    || E'        or (observation.provider_resource_type = ''email''\n'
    || E'          and observation.provider_resource_id = p_provider_resource_id))');

  -- A blank-subject follow-up inherits the first send's subject; that proof
  -- must accept the same exact email identity.
  definition := pg_catalog.pg_get_functiondef(
    'private.sending_outbound_effective_subjects(uuid,timestamptz,integer,text,text)'::regprocedure);
  needle := E'      and (evidence.occurred_at=observation.occurred_at\n'
    || E'        or (observation.provider_resource_type=''email''\n'
    || E'          and observation.provider_resource_id=evidence.provider_resource_id\n'
    || E'          and observation.occurred_at between evidence.occurred_at-interval ''60 seconds''\n'
    || E'            and evidence.occurred_at+interval ''60 seconds''))';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
      / pg_catalog.length(needle) <> 1 then
    raise exception 'Outbound effective subject proof drifted';
  end if;
  execute pg_catalog.replace(definition, needle,
    E'      and (evidence.occurred_at=observation.occurred_at\n'
    || E'        or (observation.provider_resource_type=''email''\n'
    || E'          and observation.provider_resource_id=evidence.provider_resource_id))');
end
$patch$;

-- Unbound applied sends that name this exact provider email for the same
-- campaign, mailbox and recipient. A missed callback names no observation, so
-- these are the only owners it can be retried against. Owners in more than one
-- enrollment are an identity conflict and yield none.
create function private.sending_exact_email_send_observations(
  p_provider_connection_id uuid, p_provider_resource_id text,
  p_provider_campaign_external_id text, p_mailbox_address text, p_recipient_address text)
returns uuid[]
language sql stable security definer set search_path = '' as $function$
  select case when pg_catalog.count(distinct owner.sequence_enrollment_id) = 1
    then pg_catalog.array_agg(owner.id order by owner.id) else '{}'::uuid[] end
  from app.sending_observations as owner
  where owner.provider_connection_id = p_provider_connection_id
    and owner.provider_resource_type = 'email'
    and owner.provider_resource_id = p_provider_resource_id
    and owner.kind = 'send'
    and owner.association_state = 'attributed'
    and owner.application_state = 'applied'
    and owner.sequence_step_execution_id is null
    and owner.observed_provider_campaign_external_id
      = pg_catalog.lower(pg_catalog.btrim(p_provider_campaign_external_id))
    and owner.observed_mailbox_address = private.normalize_email(p_mailbox_address)
    and owner.observed_lead_email = private.normalize_email(p_recipient_address)
    and not exists (select 1 from app.sending_history_corrections as correction
      where correction.observation_id = owner.id)
    and not exists (select 1 from app.triage_reply_send_history_corrections as correction
      where correction.observation_id = owner.id)
$function$;
comment on function private.sending_exact_email_send_observations(uuid,text,text,text,text) is
  'Unbound applied sends in one enrollment that carry this exact provider email id and history identity. Identifiers only.';

-- The worker reads the provisional observation's email id to decide whether the
-- occurrence window applies. The original door keeps its exact shape for
-- runtimes that predate this revision.
create function private.list_relevant_provisional_sends_with_resource(
  p_provider_connection_id uuid,
  p_evidence jsonb,
  p_max_candidates_per_evidence integer,
  p_max_attribution_candidates integer,
  p_occurrence_tolerance_ms bigint)
returns table (value jsonb)
language sql stable security definer set search_path = '' as $function$
  select case when lookup.value ->> 'state' = 'candidate' then
      pg_catalog.jsonb_set(lookup.value, '{observation,providerResourceId}',
        coalesce((
          select pg_catalog.to_jsonb(observation.provider_resource_id)
          from app.sending_observations as observation
          where observation.id = (lookup.value #>> '{observation,observationId}')::uuid
            and observation.provider_connection_id = p_provider_connection_id
            and observation.provider_resource_type = 'email'
            and observation.provider_resource_id is not null), 'null'::jsonb))
    else lookup.value end
  from private.list_relevant_provisional_sends(p_provider_connection_id, p_evidence,
    p_max_candidates_per_evidence, p_max_attribution_candidates, p_occurrence_tolerance_ms)
    with ordinality as lookup(value, ordinal)
  order by lookup.ordinal
$function$;
comment on function private.list_relevant_provisional_sends_with_resource(uuid,jsonb,integer,integer,bigint) is
  'The provisional send lookup plus each candidate observation''s provider email id, for the worker''s exact identity check.';

create or replace function private.list_retryable_sending_attribution(p_limit integer, p_now timestamptz)
returns table(evidence_id uuid)
language plpgsql security definer set search_path = '' as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 or p_now is null then
    raise exception using errcode = '22023', message = 'Sending attribution retry input is invalid.';
  end if;
  -- A runtime older than this revision refuses an exact late callback by time
  -- and retains it as `evidence_not_found`; that row is repairable here too.
  return query select evidence.id
  from app.sending_outbound_evidence_acknowledgements evidence
  join app.provider_connections connection on connection.id=evidence.provider_connection_id
    and connection.provider='instantly' and connection.revoked_at is null
  cross join lateral (select private.sending_exact_email_send_observations(
    evidence.provider_connection_id,evidence.provider_resource_id,
    evidence.provider_campaign_external_id,evidence.mailbox_address,
    evidence.recipient_address) as ids) exact_owner
  where evidence.disposition='unresolved' and evidence.content_redacted_at is null
    and not evidence.body_unavailable and evidence.provider_step is not null
    and ((evidence.reason_code in ('execution_evidence_not_found','execution_evidence_ambiguous')
        and pg_catalog.jsonb_array_length(evidence.observation_ids)=1)
      or (evidence.reason_code='send_callback_unobserved'
        and evidence.observation_ids='[]'::jsonb
        and pg_catalog.cardinality(exact_owner.ids)>0)
      or (evidence.reason_code='evidence_not_found'
        and pg_catalog.jsonb_array_length(evidence.observation_ids)=1
        and (evidence.observation_ids->>0)::uuid=any(exact_owner.ids)))
    and evidence.attribution_retry_at<=p_now and evidence.retention_expires_at>p_now
    and not exists(select 1 from app.sequence_slot_fulfillments fulfillment
      where evidence.observation_ids=pg_catalog.jsonb_build_array(fulfillment.observation_id))
  order by evidence.attribution_retry_at,evidence.occurred_at,evidence.id limit p_limit;
end $function$;

create or replace function private.retry_retained_sending_attribution(p_evidence_id uuid,p_now timestamptz)
returns table(outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  evidence app.sending_outbound_evidence_acknowledgements;
  lookup jsonb;
  target_observation_id uuid;
  exact_owner_ids uuid[];
  owner_observation_ids uuid[];
  candidates uuid[];
  candidate record;
  settled text;
  acknowledged text;
begin
  if p_evidence_id is null or p_now is null then
    raise exception using errcode = '22023', message = 'Sending attribution retry input is invalid.';
  end if;
  select * into evidence from app.sending_outbound_evidence_acknowledgements where id=p_evidence_id;
  if evidence.id is null then return query select 'ineligible'::text; return; end if;
  -- Match the acknowledgement writer's lock order. Each call repairs only one
  -- resource so it cannot hold an enrollment lock while waiting on another resource.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-outbound-evidence:'||evidence.provider_connection_id::text||':'||evidence.provider_resource_id,0));
  -- A missed callback names no observation; its owners are the unbound sends in
  -- one enrollment that carry the same provider email id and history identity.
  exact_owner_ids:=private.sending_exact_email_send_observations(
    evidence.provider_connection_id,evidence.provider_resource_id,
    evidence.provider_campaign_external_id,evidence.mailbox_address,evidence.recipient_address);
  owner_observation_ids:=case when pg_catalog.jsonb_array_length(evidence.observation_ids)=1
    then array[(evidence.observation_ids->>0)::uuid] else exact_owner_ids end;
  -- Corrections lock the enrollment before sharing retained evidence. Acquire
  -- those reducer locks before the evidence row to avoid the reverse wait.
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    join app.candidacies candidacy on candidacy.id=enrollment.candidacy_id
    where observation.id=any(owner_observation_ids)
      and observation.provider_connection_id=evidence.provider_connection_id
    for key share of candidacy;
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    where observation.id=any(owner_observation_ids)
      and observation.provider_connection_id=evidence.provider_connection_id
    for update of membership;
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    where observation.id=any(owner_observation_ids)
      and observation.provider_connection_id=evidence.provider_connection_id
    for update of enrollment;
  select * into evidence from app.sending_outbound_evidence_acknowledgements where id=p_evidence_id for update;
  if evidence.disposition<>'unresolved' or evidence.content_redacted_at is not null
    or evidence.body_unavailable or evidence.provider_step is null
    or not ((evidence.reason_code in ('execution_evidence_not_found','execution_evidence_ambiguous')
        and pg_catalog.jsonb_array_length(evidence.observation_ids)=1)
      or (evidence.reason_code='send_callback_unobserved'
        and evidence.observation_ids='[]'::jsonb
        and pg_catalog.cardinality(owner_observation_ids)>0)
      or (evidence.reason_code='evidence_not_found'
        and pg_catalog.jsonb_array_length(evidence.observation_ids)=1
        and (evidence.observation_ids->>0)::uuid=any(exact_owner_ids)))
    or evidence.attribution_retry_at>p_now or evidence.retention_expires_at<=p_now
    or not exists(select 1 from app.provider_connections connection
      where connection.id=evidence.provider_connection_id and connection.provider='instantly'
        and connection.revoked_at is null) then
    return query select 'ineligible'::text; return;
  end if;
  update app.sending_outbound_evidence_acknowledgements
  set attribution_retry_at=p_now+interval '5 minutes' where id=evidence.id;
  select value into lookup from private.list_relevant_provisional_sends(evidence.provider_connection_id,
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'providerResourceId',evidence.provider_resource_id,'externalMessageId',evidence.external_message_id,
      'providerCampaignId',evidence.provider_campaign_external_id,'mailboxAddress',evidence.mailbox_address,
      'recipientAddress',evidence.recipient_address,'providerStep',evidence.provider_step,
      'subject',evidence.subject,'bodyText',evidence.body_text,
      'occurredAt',evidence.occurred_at,'createdAt',evidence.resource_created_at)),8,50,60000);
  if lookup->>'state' is distinct from 'candidate' then
    return query select 'unresolved'::text; return;
  end if;
  target_observation_id:=(lookup#>>'{observation,observationId}')::uuid;
  if not (target_observation_id=any(owner_observation_ids)) then
    return query select 'unresolved'::text; return;
  end if;
  select pg_catalog.array_agg(distinct matched.sequence_step_execution_id order by matched.sequence_step_execution_id)
  into candidates from private.sending_outbound_execution_candidates(target_observation_id) matched
  where matched.provider_step=evidence.provider_step and matched.subject=evidence.subject
    and private.sending_bodies_match(matched.body_text,evidence.body_text);
  if coalesce(pg_catalog.cardinality(candidates),0)=0 then
    return query select 'unresolved'::text; return;
  end if;
  -- The acknowledgement door cannot move a time refusal to copy ambiguity.
  if evidence.reason_code='evidence_not_found' and pg_catalog.cardinality(candidates)<>1 then
    return query select 'unresolved'::text; return;
  end if;
  if pg_catalog.cardinality(candidates)=1 then
    select * into candidate from private.sending_outbound_execution_candidates(target_observation_id) matched
    where matched.sequence_step_execution_id=candidates[1] and matched.provider_step=evidence.provider_step
      and matched.subject=evidence.subject and private.sending_bodies_match(matched.body_text,evidence.body_text)
    limit 1;
    select result.outcome into settled from private.settle_sending_observation_attribution(
      target_observation_id,candidate.sequence_step_execution_id,candidate.campaign_version_id,candidate.message_id,
      evidence.external_message_id,evidence.body_text,evidence.subject,p_now,evidence.provider_step) result;
    if settled not in ('settled','already_settled') then
      return query select 'unresolved'::text; return;
    end if;
  end if;
  -- Exact copy ambiguity remains unresolved. The existing acknowledgement door
  -- can independently prove a physical slot, but never selects a copy by ordinal.
  select result.outcome into acknowledged from private.acknowledge_sending_outbound_evidence(
    evidence.provider_connection_id,evidence.provider_resource_id,evidence.external_message_id,
    evidence.provider_campaign_external_id,evidence.mailbox_address,evidence.recipient_address,
    evidence.provider_step,evidence.subject,evidence.body_text,evidence.occurred_at,evidence.resource_created_at,
    case when pg_catalog.cardinality(candidates)=1 then 'attributed' else 'unresolved' end,
    array[target_observation_id],case when pg_catalog.cardinality(candidates)=1 then null else 'execution_evidence_ambiguous' end,
    p_now) result;
  if acknowledged not in ('acknowledged','already_acknowledged') then
    raise exception 'Sending attribution retry acknowledgement failed.';
  end if;
  return query select case when pg_catalog.cardinality(candidates)=1 then 'attributed'
    when exists(select 1 from app.sequence_slot_fulfillments fulfillment
      where fulfillment.observation_id=target_observation_id) then 'fulfilled' else 'unresolved' end;
end $function$;

-- The worker raises `sending_completion_evidence_stalled:<inbox id>` once a
-- completion has waited a day for send evidence. Finalizing that delivery means
-- the completion applied, so the task closes with it.
do $patch$
declare definition text; needle text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.finalize_webhook_delivery(uuid,uuid,text,timestamptz)'::regprocedure);
  needle := E'  get diagnostics updated_count = row_count;\n';
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
      / pg_catalog.length(needle) <> 1 then
    raise exception 'Webhook delivery finalization drifted';
  end if;
  execute pg_catalog.replace(definition, needle, needle
    || E'  if updated_count = 1 then\n'
    || E'    update app.operator_tasks set status = ''completed'', completed_at = p_now\n'
    || E'    where status = ''open'' and type = ''sending_attention''\n'
    || E'      and dedupe_key = ''sending_completion_evidence_stalled:'' || p_webhook_inbox_id::text;\n'
    || E'  end if;\n');
end
$patch$;

revoke all on function private.sending_exact_email_send_observations(uuid,text,text,text,text),
  private.list_relevant_provisional_sends_with_resource(uuid,jsonb,integer,integer,bigint)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function
  private.list_relevant_provisional_sends_with_resource(uuid,jsonb,integer,integer,bigint)
to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261118221512','20261117030958',null);

reset search_path;
reset role;
commit;
