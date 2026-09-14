begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914050000','20260908022000',null);

-- Polling must reduce stable provider resources, not merely stage facts that
-- the applied-only attribution scanner can never discover. The historical
-- ownership matcher is the same door used by webhook intake. No provider step
-- is trusted here: only the existing immutable-copy attribution reducer binds
-- an execution/version.
create function private.recover_outbound_history_send(
  p_provider_connection_id uuid, p_provider_resource_id text, p_external_message_id text,
  p_provider_campaign_id text, p_mailbox_address text, p_lead_email text,
  p_occurred_at timestamptz, p_created_at timestamptz,
  p_evidence_sha256 text, p_correlation_id uuid)
returns table(outcome text)
language plpgsql security definer set search_path='' as $function$
declare identity_row record; locked_identity record; recorded record; reduced record;
  recorded_row app.sending_observations; matched_enrollment uuid;
begin
  if p_provider_resource_id is null or pg_catalog.length(p_provider_resource_id) not between 1 and 255
    or p_occurred_at is null or p_created_at is null
    or p_evidence_sha256 is null or p_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_correlation_id is null or not exists (
      select 1 from app.provider_connections where id=p_provider_connection_id
        and provider='instantly' and revoked_at is null)
  then raise exception using errcode='22023',message='Outbound history send input is invalid.'; end if;
  -- Reply capture takes this same first parent lock before its Person-wide
  -- cross-Role cascade. Without it, its descendant Stop FK could wait on our
  -- campaign fence while we waited on its descendant membership.
  perform 1 from app.provider_connections where id=p_provider_connection_id
    and provider='instantly' and revoked_at is null for no key update;
  if not found then raise exception using errcode='22023',message='Outbound history connection changed.'; end if;
  select * into identity_row from private.find_enrollment_for_webhook(
    p_provider_connection_id,p_provider_campaign_id,p_lead_email,null);
  if identity_row.outcome='matched' and identity_row.channel='email'
    and private.normalize_email(identity_row.mailbox_address)=private.normalize_email(p_mailbox_address)
  then matched_enrollment:=identity_row.sequence_enrollment_id; end if;
  -- The generic recorder acquires this before inserting the enrollment FK.
  -- Match its order when a webhook also carries the same stable email ID.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-observation:'||p_provider_connection_id::text||':'||p_evidence_sha256,0));
  if matched_enrollment is not null then
    -- New address ownership takes this parent's FK key-share lock. Fence and
    -- re-read the full predicate before freezing contact or counting a send.
    perform 1 from app.provider_campaigns where id=identity_row.provider_campaign_id for update;
    select * into locked_identity from private.find_enrollment_for_webhook(
      p_provider_connection_id,p_provider_campaign_id,p_lead_email,null);
    if locked_identity.outcome is distinct from 'matched'
      or locked_identity.sequence_enrollment_id is distinct from matched_enrollment
      or locked_identity.provider_campaign_id is distinct from identity_row.provider_campaign_id
    then raise exception using errcode='22023',message='Outbound history ownership changed.'; end if;
    perform 1 from app.candidacies candidacy
      join app.sequence_enrollments enrollment on enrollment.candidacy_id=candidacy.id
      where enrollment.id=matched_enrollment for key share of candidacy;
    perform 1 from app.campaign_memberships where id=identity_row.campaign_membership_id for update;
    perform 1 from app.sequence_enrollments where id=matched_enrollment for update;
  end if;
  -- Resource identity is not the RFC Message-ID. Fence its immutable evidence
  -- separately rather than inventing one from the other.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'outbound-history-resource:'||p_provider_connection_id::text||':'||p_provider_resource_id,0));
  if exists (select 1 from app.sending_observations observation
    where observation.provider_connection_id=p_provider_connection_id
      and observation.kind='send' and observation.source='reconcile'
      and observation.provider_resource_type='email' and observation.provider_resource_id=p_provider_resource_id
      and observation.evidence_sha256<>p_evidence_sha256)
  then raise exception using errcode='22023',message='Outbound history resource evidence conflicts.'; end if;
  select * into recorded from private.record_sending_observation(
    p_provider_connection_id,'send','reconcile',null,'email',p_provider_resource_id,
    p_occurred_at,p_created_at,p_evidence_sha256,matched_enrollment,
    case when identity_row.outcome='conflict' or (identity_row.outcome='matched'
      and matched_enrollment is null) then 'sending_identity_conflict' end,
    p_correlation_id,null,p_provider_campaign_id,p_mailbox_address,p_lead_email,null);
  if matched_enrollment is null then return query select recorded.outcome::text; return; end if;
  select * into recorded_row from app.sending_observations where id=recorded.observation_id for update;
  if recorded_row.kind<>'send'
    or recorded_row.provider_resource_type<>'email'
    or recorded_row.provider_resource_id is distinct from p_provider_resource_id
    or recorded_row.observed_provider_campaign_external_id is distinct from p_provider_campaign_id
    or recorded_row.observed_mailbox_address is distinct from private.normalize_email(p_mailbox_address)
    or recorded_row.observed_lead_email is distinct from private.normalize_email(p_lead_email)
    or recorded_row.occurred_at is distinct from p_occurred_at
    or recorded_row.association_state='conflict'
    or (recorded_row.sequence_enrollment_id is not null and recorded_row.sequence_enrollment_id<>matched_enrollment)
  then raise exception using errcode='22023',message='Outbound history send identity conflicts.'; end if;
  -- Repair observations staged by the previous persistence-only page writer.
  update app.sending_observations set association_state='attributed',sequence_enrollment_id=matched_enrollment
  where id=recorded.observation_id and association_state='unresolved';

  -- A previously counted webhook has no stable resource ID until full-copy
  -- attribution. Timing can identify an uncertain association, not prove a
  -- duplicate. Leave this poll pending for the existing whole-page attribution
  -- guard; do not count it a second time or bind an ID by timing alone.
  if exists (
    select 1 from app.sending_observations candidate
    join app.message_delivery_events delivery on delivery.sending_observation_id=candidate.id and delivery.status='sent'
    join app.messages message on message.id=delivery.message_id
    where candidate.sequence_enrollment_id=matched_enrollment
      and candidate.provider_connection_id=p_provider_connection_id
      and candidate.kind='send' and candidate.source='webhook'
      and candidate.application_state='applied' and candidate.association_state='attributed'
      and candidate.observed_provider_campaign_external_id=p_provider_campaign_id
      and candidate.observed_mailbox_address=private.normalize_email(p_mailbox_address)
      and candidate.observed_lead_email=private.normalize_email(p_lead_email)
      and candidate.occurred_at between p_occurred_at-interval '60 seconds' and p_occurred_at+interval '60 seconds'
      and (message.external_message_id is null or p_external_message_id is null
        or message.external_message_id=p_external_message_id)
  ) then return query select recorded.outcome::text; return; end if;

  select * into reduced from private.record_send_confirmed(
    matched_enrollment,recorded.observation_id,null,null,null,
    p_occurred_at,p_occurred_at,p_correlation_id);
  if reduced.outcome not in ('recorded','duplicate') then
    raise exception using errcode='22023',message='Outbound history send reduction was refused.';
  end if;
  return query select recorded.outcome::text;
end $function$;

revoke all on function private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)
to provena_worker;

do $patch$
declare definition text; needle text; replacement text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)'::regprocedure) into definition;
  needle := '  select * into policy_row from private.current_sending_policy();';
  replacement := $replacement$
  -- A late ID-less callback near a counted stable-ID poll might be that same
  -- send. Preserve it pending/conflicting; never certify identity by proximity
  -- or confidently count both. Separate stable provider IDs remain independent.
  if observation_row.source='webhook' and p_external_message_id is null and exists (
    select 1 from app.sending_observations candidate
    join app.message_delivery_events delivery on delivery.sending_observation_id=candidate.id and delivery.status='sent'
    join app.messages message on message.id=delivery.message_id
    where candidate.sequence_enrollment_id=p_sequence_enrollment_id
      and candidate.provider_connection_id=enrollment_row.provider_connection_id
      and candidate.kind='send' and candidate.source='reconcile'
      and candidate.application_state='applied' and candidate.association_state='attributed'
      and candidate.provider_resource_type='email' and candidate.provider_resource_id is not null
      and candidate.observed_provider_campaign_external_id=observation_row.observed_provider_campaign_external_id
      and candidate.observed_mailbox_address=observation_row.observed_mailbox_address
      and candidate.observed_lead_email=observation_row.observed_lead_email
      and candidate.occurred_at between p_occurred_at-interval '60 seconds' and p_occurred_at+interval '60 seconds'
  ) then
    return query select 'attribution_conflict'::text,null::uuid,null::date,false,null::uuid;
    return;
  end if;

  select * into policy_row from private.current_sending_policy();
$replacement$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))
    /pg_catalog.length(needle)<>1 then raise exception 'Send recovery patch target drifted'; end if;
  execute pg_catalog.replace(definition,needle,replacement);

  -- Once a message is resource-identified, another stable ID is not a candidate
  -- merely because its occurrence is close. The unbound-webhook multiplicity
  -- guard and historical-copy comparison remain unchanged.
  select pg_catalog.pg_get_functiondef('private.list_relevant_provisional_sends(uuid,jsonb,integer,integer,bigint)'::regprocedure) into definition;
  needle := '        and observation.application_state = ''applied''';
  replacement := needle || E'\n        and (case when message.external_message_id is not null\n          then message.external_message_id = evidence_item ->> ''externalMessageId''\n          when observation.source = ''reconcile'' and observation.provider_resource_type = ''email''\n          then observation.provider_resource_id = evidence_item ->> ''providerResourceId'' else true end)';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))
    /pg_catalog.length(needle)<>1 then raise exception 'Outbound attribution patch target drifted'; end if;
  execute pg_catalog.replace(definition,needle,replacement);
end $patch$;

reset search_path;
reset role;
commit;
