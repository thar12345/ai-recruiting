begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- A sent email resource may be a Member's existing-thread reply. Its exact
-- provider UUID belongs to Triage, not to a campaign sequence execution. While
-- that send has no receipt yet, timing can justify waiting but never attribution.
alter function private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)
  rename to recover_outbound_history_send_pre_triage;
create function private.recover_outbound_history_send(
  p_provider_connection_id uuid,p_provider_resource_id text,p_external_message_id text,
  p_provider_campaign_id text,p_mailbox_address text,p_lead_email text,
  p_occurred_at timestamptz,p_created_at timestamptz,
  p_evidence_sha256 text,p_correlation_id uuid)
returns table(outcome text)
language plpgsql volatile security definer set search_path='' as $function$
declare sent_reply app.triage_reply_sends%rowtype; identity_row record;
begin
  if p_provider_resource_id is null or length(p_provider_resource_id) not between 1 and 255
    or p_occurred_at is null or p_created_at is null
    or p_evidence_sha256 is null or p_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_correlation_id is null then
    raise exception using errcode='22023',message='Outbound history send input is invalid.';
  end if;
  -- Preserve the canonical history reducer's first parent lock. A concurrent
  -- reply receipt is either visible here or its existing claimed/ambiguous
  -- intent below keeps this resource out of sequence accounting until replay.
  perform 1 from app.provider_connections where id=p_provider_connection_id
    and provider='instantly' and revoked_at is null for no key update;
  if not found then
    raise exception using errcode='22023',message='Outbound history connection changed.';
  end if;
  select * into sent_reply from app.triage_reply_sends
    where provider_connection_id=p_provider_connection_id
      and provider_email_id=p_provider_resource_id and status='sent';
  if sent_reply.id is not null then
    if not exists(select 1 from app.sending_inboxes i
      where i.id=sent_reply.sending_inbox_id and i.email::text=private.normalize_email(p_mailbox_address))
      or not exists(select 1 from app.message_participants participant
        where participant.message_id=sent_reply.sent_message_id and participant.role='to'
          and private.normalize_email(participant.address_snapshot)=private.normalize_email(p_lead_email)) then
      raise exception using errcode='22023',message='Outbound Triage reply identity conflicts.';
    end if;
    return query select 'duplicate'::text;
    return;
  end if;
  if exists(select 1 from app.sending_observations o
    join app.message_delivery_events d on d.sending_observation_id=o.id and d.status='sent'
    where o.provider_connection_id=p_provider_connection_id and o.provider_resource_type='email'
      and o.provider_resource_id=p_provider_resource_id and o.kind='send' and o.application_state='applied') then
    return query select * from private.recover_outbound_history_send_pre_triage(
      p_provider_connection_id,p_provider_resource_id,p_external_message_id,p_provider_campaign_id,
      p_mailbox_address,p_lead_email,p_occurred_at,p_created_at,p_evidence_sha256,p_correlation_id);
    return;
  end if;
  select * into identity_row from private.find_enrollment_for_webhook(
    p_provider_connection_id,p_provider_campaign_id,p_lead_email,null);
  if identity_row.outcome='matched' and identity_row.channel='email'
    and private.normalize_email(identity_row.mailbox_address)=private.normalize_email(p_mailbox_address)
    and exists(select 1 from app.triage_reply_sends candidate
      join app.sequence_enrollments enrollment on enrollment.id=identity_row.sequence_enrollment_id
      where candidate.provider_connection_id=p_provider_connection_id
        and candidate.candidacy_id=enrollment.candidacy_id
        and candidate.sending_inbox_id=enrollment.sending_inbox_id
        and candidate.provider_email_id is null and candidate.claim_count>0
        and (candidate.status in ('claimed','ambiguous')
          or (candidate.status='failed' and candidate.error_code='provider_lost_no_evidence'))
        -- Same provider-clock tolerance as Triage's ambiguous-send recorder.
        and p_occurred_at>=candidate.first_claimed_at-interval '5 minutes') then
    -- Not a committed page outcome: the repository refuses the whole page,
    -- preserving its cursor for replay after Triage's own exact reconciliation.
    -- There is no new observation, message, execution or ledger debit here.
    return query select 'deferred'::text;
    return;
  end if;
  return query select * from private.recover_outbound_history_send_pre_triage(
    p_provider_connection_id,p_provider_resource_id,p_external_message_id,
    p_provider_campaign_id,p_mailbox_address,p_lead_email,p_occurred_at,p_created_at,
    p_evidence_sha256,p_correlation_id);
end
$function$;
revoke all on function private.recover_outbound_history_send_pre_triage(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid),
 private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.recover_outbound_history_send(uuid,text,text,text,text,text,timestamptz,timestamptz,text,uuid) to provena_worker;

-- The checked webhook envelope accepts a stable email_id when one is present.
-- Such an ID may name the same Triage reply as polling. Missing-ID deliveries
-- retain the canonical sequence path; timing never claims they are replies.
alter function private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)
 rename to record_send_confirmed_pre_triage;
create function private.record_send_confirmed(
 p_sequence_enrollment_id uuid,p_observation_id uuid,p_external_message_id text,
 p_sent_body_text text,p_subject text,p_occurred_at timestamptz,
 p_freeze_first_sent_at timestamptz,p_correlation_id uuid)
returns table(outcome text,message_id uuid,sending_day date,ledger_counted boolean,sequence_step_execution_id uuid)
language plpgsql volatile security definer set search_path='' as $function$
declare enrollment_row app.sequence_enrollments%rowtype;observation_row app.sending_observations%rowtype;
 sent_reply app.triage_reply_sends%rowtype;
begin
 -- Identical lock order to the canonical reducer; no new grant/provider locks.
 perform 1 from app.candidacies c join app.sequence_enrollments e on e.candidacy_id=c.id
  where e.id=p_sequence_enrollment_id for key share of c;
 perform 1 from app.campaign_memberships m join app.sequence_enrollments e on e.campaign_membership_id=m.id
  where e.id=p_sequence_enrollment_id for update of m;
 select * into enrollment_row from app.sequence_enrollments where id=p_sequence_enrollment_id for update;
 select * into observation_row from app.sending_observations where id=p_observation_id for update;
 if enrollment_row.id is not null and observation_row.id is not null
  and observation_row.kind='send' and observation_row.provider_resource_type='email'
  and observation_row.provider_resource_id is not null
  and observation_row.sequence_enrollment_id=p_sequence_enrollment_id
  and observation_row.provider_connection_id=enrollment_row.provider_connection_id
  and observation_row.occurred_at=p_occurred_at
  and (p_external_message_id is null or p_external_message_id=observation_row.provider_resource_id)
  and (p_freeze_first_sent_at is null or p_freeze_first_sent_at=p_occurred_at)
  and (observation_row.observed_provena_enrollment_id is null
    or observation_row.observed_provena_enrollment_id=p_sequence_enrollment_id) then
  select * into sent_reply from app.triage_reply_sends t
   where t.provider_connection_id=observation_row.provider_connection_id
    and t.provider_email_id=observation_row.provider_resource_id and t.status='sent';
  if sent_reply.id is not null then
   if sent_reply.candidacy_id<>enrollment_row.candidacy_id
    or sent_reply.sending_inbox_id<>enrollment_row.sending_inbox_id
    or not exists(select 1 from app.sending_inboxes i where i.id=sent_reply.sending_inbox_id
      and i.email::text=observation_row.observed_mailbox_address)
    or not exists(select 1 from app.message_participants participant
      where participant.message_id=sent_reply.sent_message_id and participant.role='to'
       and private.normalize_email(participant.address_snapshot)=observation_row.observed_lead_email)
    or exists(select 1 from app.message_delivery_events d where d.sending_observation_id=p_observation_id)
    or observation_row.sequence_step_execution_id is not null
    or observation_row.campaign_version_id is not null then
    -- An older erroneous sequence fact needs the separate audited repair door.
    return query select 'attribution_conflict'::text,null::uuid,null::date,false,null::uuid;return;
   end if;
   if observation_row.application_state<>'applied' then
    perform private.mark_sending_observation_applied(p_observation_id,clock_timestamp());
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('sending.triage_reply_observation_handled','sending_observation',p_observation_id,'system',p_correlation_id,
     jsonb_build_object('triageReplySendId',sent_reply.id,'messageId',sent_reply.sent_message_id),clock_timestamp());
   end if;
   return query select 'duplicate'::text,sent_reply.sent_message_id,null::date,false,null::uuid;return;
  end if;
  -- An already applied sequence resource remains an ordinary replay even if
  -- newer Triage uncertainty overlaps its timestamp. Do not turn it into a hold.
  if observation_row.application_state<>'applied' and exists(
    select 1 from app.triage_reply_sends t where t.provider_connection_id=enrollment_row.provider_connection_id
     and t.candidacy_id=enrollment_row.candidacy_id and t.sending_inbox_id=enrollment_row.sending_inbox_id
     and t.provider_email_id is null and t.claim_count>0
     and (t.status in ('claimed','ambiguous') or (t.status='failed' and t.error_code='provider_lost_no_evidence'))
     and p_occurred_at>=t.first_claimed_at-interval '5 minutes') then
   return query select 'triage_reply_pending'::text,null::uuid,null::date,false,null::uuid;return;
  end if;
 end if;
 return query select * from private.record_send_confirmed_pre_triage(p_sequence_enrollment_id,p_observation_id,
  p_external_message_id,p_sent_body_text,p_subject,p_occurred_at,p_freeze_first_sent_at,p_correlation_id);
end
$function$;
revoke all on function private.record_send_confirmed_pre_triage(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid),
 private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid) to provena_worker;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
 values('20260921110000','20260921110000',null);
reset role;
commit;
