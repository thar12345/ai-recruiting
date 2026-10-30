begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

alter table app.sending_outbound_evidence_acknowledgements
  add column attribution_retry_at timestamptz not null default '1970-01-01T00:00:00Z';
comment on column app.sending_outbound_evidence_acknowledgements.attribution_retry_at is
  'Next local attribution retry. Independent of the provider history watermark and evidence retention; unresolved rows rotate fairly without extending content retention.';
create index sending_outbound_evidence_retry_idx
  on app.sending_outbound_evidence_acknowledgements(attribution_retry_at, occurred_at, id)
  where disposition = 'unresolved' and content_redacted_at is null;

create function private.list_retryable_sending_attribution(p_limit integer, p_now timestamptz)
returns table(evidence_id uuid)
language plpgsql security definer set search_path = '' as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 or p_now is null then
    raise exception using errcode = '22023', message = 'Sending attribution retry input is invalid.';
  end if;
  return query select evidence.id
  from app.sending_outbound_evidence_acknowledgements evidence
  join app.provider_connections connection on connection.id=evidence.provider_connection_id
    and connection.provider='instantly' and connection.revoked_at is null
  where evidence.disposition='unresolved' and evidence.content_redacted_at is null
    and not evidence.body_unavailable and evidence.provider_step is not null
    and evidence.reason_code in ('execution_evidence_not_found','execution_evidence_ambiguous')
    and pg_catalog.jsonb_array_length(evidence.observation_ids)=1
    and evidence.attribution_retry_at<=p_now and evidence.retention_expires_at>p_now
    and not exists(select 1 from app.sequence_slot_fulfillments fulfillment
      where evidence.observation_ids=pg_catalog.jsonb_build_array(fulfillment.observation_id))
  order by evidence.attribution_retry_at,evidence.occurred_at,evidence.id limit p_limit;
end $function$;
comment on function private.list_retryable_sending_attribution(integer,timestamptz) is
  'Lists bounded retained send evidence identifiers, oldest retry first. No content leaves PostgreSQL and provider scan cursors are untouched.';

create function private.retry_retained_sending_attribution(p_evidence_id uuid,p_now timestamptz)
returns table(outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  evidence app.sending_outbound_evidence_acknowledgements;
  lookup jsonb;
  target_observation_id uuid;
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
  -- Corrections lock the enrollment before sharing retained evidence. Acquire
  -- those reducer locks before the evidence row to avoid the reverse wait.
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    join app.candidacies candidacy on candidacy.id=enrollment.candidacy_id
    where observation.id::text=evidence.observation_ids->>0
      and observation.provider_connection_id=evidence.provider_connection_id
    for key share of candidacy;
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
    where observation.id::text=evidence.observation_ids->>0
      and observation.provider_connection_id=evidence.provider_connection_id
    for update of membership;
  perform 1 from app.sending_observations observation
    join app.sequence_enrollments enrollment on enrollment.id=observation.sequence_enrollment_id
    where observation.id::text=evidence.observation_ids->>0
      and observation.provider_connection_id=evidence.provider_connection_id
    for update of enrollment;
  select * into evidence from app.sending_outbound_evidence_acknowledgements where id=p_evidence_id for update;
  if evidence.disposition<>'unresolved' or evidence.content_redacted_at is not null
    or evidence.body_unavailable or evidence.provider_step is null
    or evidence.reason_code not in ('execution_evidence_not_found','execution_evidence_ambiguous')
    or pg_catalog.jsonb_array_length(evidence.observation_ids)<>1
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
  if lookup->>'state' is distinct from 'candidate'
    or evidence.observation_ids<>pg_catalog.jsonb_build_array(lookup#>>'{observation,observationId}') then
    return query select 'unresolved'::text; return;
  end if;
  target_observation_id:=(lookup#>>'{observation,observationId}')::uuid;
  select pg_catalog.array_agg(distinct matched.sequence_step_execution_id order by matched.sequence_step_execution_id)
  into candidates from private.sending_outbound_execution_candidates(target_observation_id) matched
  where matched.provider_step=evidence.provider_step and matched.subject=evidence.subject
    and private.sending_bodies_match(matched.body_text,evidence.body_text);
  if coalesce(pg_catalog.cardinality(candidates),0)=0 then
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
comment on function private.retry_retained_sending_attribution(uuid,timestamptz) is
  'Rechecks one retained resource through the existing scope, copy, settlement and acknowledgement doors atomically. Never sends mail or increments the send ledger.';

revoke all on function private.list_retryable_sending_attribution(integer,timestamptz),
  private.retry_retained_sending_attribution(uuid,timestamptz)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.list_retryable_sending_attribution(integer,timestamptz),
  private.retry_retained_sending_attribution(uuid,timestamptz) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.sending_outbound_execution_candidates(uuid)') is null
    or pg_catalog.to_regprocedure('private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)') is null then
    raise exception 'Sending attribution proof functions are missing.';
  end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261023154803','20261021042258',null);
reset search_path;
reset role;
commit;
