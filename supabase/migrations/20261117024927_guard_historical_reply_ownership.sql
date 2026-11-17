begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- Instantly can report a reply to an older campaign under a newer campaign
-- for the same mailbox and recipient. Neither its campaign, thread nor custom
-- enrollment field proves which historical conversation the human answered.
create function private.reply_ownership_candidates(
  p_provider_connection_id uuid,
  p_mailbox_address text,
  p_lead_email text,
  p_reply_sender_address text)
returns table (sequence_enrollment_id uuid)
language sql stable security definer set search_path = '' as $function$
  select ownership.sequence_enrollment_id
  from app.sending_address_ownership as ownership
  join app.sending_inboxes as inbox
    on inbox.id = ownership.sending_inbox_id
   and inbox.company_id = ownership.company_id
   and inbox.provider_connection_id = p_provider_connection_id
  join app.sequence_enrollments as enrollment
    on enrollment.id = ownership.sequence_enrollment_id
   and enrollment.provider_connection_id = p_provider_connection_id
   and enrollment.company_id = ownership.company_id
   and enrollment.sending_inbox_id = inbox.id
   and enrollment.channel = 'email'
  join app.provider_campaigns as campaign
    on campaign.id = ownership.provider_campaign_id
   and campaign.provider_connection_id = p_provider_connection_id
   and campaign.company_id = ownership.company_id
   and campaign.sending_inbox_id = inbox.id
  where private.normalize_email(inbox.email::text) = private.normalize_email(p_mailbox_address)
    and ownership.normalized_email in (private.normalize_email(p_lead_email),
      private.normalize_email(p_reply_sender_address))
    -- Only a settled before-dispatch refusal proves an old claim could not
    -- have sent. Completed, paused, retired and superseded owners still count.
    and not exists (
      select 1 from app.send_release_batch_members as batch_member
      join app.send_release_not_dispatched_settlements as settlement
        on settlement.release_batch_id = batch_member.release_batch_id
      where batch_member.sequence_enrollment_id = ownership.sequence_enrollment_id
        and batch_member.outcome = 'not_dispatched'
        and batch_member.evidence_kind = 'provider_not_dispatched');
$function$;
comment on function private.reply_ownership_candidates(uuid,text,text,text) is
  'Historical mailbox and recipient owners on one provider connection. Retains terminal owners; excludes only proved non-dispatch. Internal read helper, never a runtime door.';
revoke all on function private.reply_ownership_candidates(uuid,text,text,text)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

create function private.find_enrollment_for_reply(
  p_provider_connection_id uuid,
  p_provider_campaign_external_id text,
  p_lead_email text,
  p_provena_enrollment_id uuid,
  p_mailbox_address text,
  p_reply_sender_address text default null)
returns table (
  outcome text, sequence_enrollment_id uuid, campaign_membership_id uuid,
  company_id uuid, person_id uuid, sending_inbox_id uuid,
  provider_campaign_id uuid, channel text, mailbox_address text,
  provider_lead_id text)
language plpgsql stable security definer set search_path = '' as $function$
declare
  matched record;
  candidate_ids uuid[];
begin
  select * into matched from private.find_enrollment_for_webhook(
    p_provider_connection_id, p_provider_campaign_external_id,
    p_lead_email, p_provena_enrollment_id);

  if matched.outcome = 'matched' then
    select pg_catalog.array_agg(candidate.sequence_enrollment_id)
    into candidate_ids
    from (
      select historical.sequence_enrollment_id
      from private.reply_ownership_candidates(
        p_provider_connection_id, p_mailbox_address, p_lead_email,
        p_reply_sender_address) as historical
      limit 2
    ) as candidate;

    if pg_catalog.cardinality(candidate_ids) is distinct from 1
      or candidate_ids[1] is distinct from matched.sequence_enrollment_id
      or private.normalize_email(matched.mailbox_address)
        is distinct from private.normalize_email(p_mailbox_address)
    then
      return query select 'conflict'::text, null::uuid, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
      return;
    end if;
  end if;

  return query select matched.outcome, matched.sequence_enrollment_id,
    matched.campaign_membership_id, matched.company_id, matched.person_id,
    matched.sending_inbox_id, matched.provider_campaign_id, matched.channel,
    matched.mailbox_address, matched.provider_lead_id;
end
$function$;
comment on function private.find_enrollment_for_reply(uuid,text,text,uuid,text,text) is
  'Reply-only match: provider evidence must agree with the sole plausible historical mailbox/recipient owner. Ambiguity remains unattributed for Triage; ordinary send, bounce and stop matching is unchanged.';
revoke all on function private.find_enrollment_for_reply(uuid,text,text,uuid,text,text)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;
grant execute on function private.find_enrollment_for_reply(uuid,text,text,uuid,text,text)
  to provena_worker;

-- Recheck under record_reply's canonical Company/mailbox lock order. A caller
-- cannot bypass historical ownership by supplying an already matched route.
do $patch$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)'::pg_catalog.regprocedure);
  old_fragment text := $old$  from private.find_enrollment_for_webhook(
    p_provider_connection_id, supplied_campaign_scope.provider_campaign_external_id,
    p_lead_email,
    p_provena_enrollment_id);$old$;
  new_fragment text := $new$  from private.find_enrollment_for_reply(
    p_provider_connection_id, supplied_campaign_scope.provider_campaign_external_id,
    p_lead_email,
    p_provena_enrollment_id, p_mailbox_address, p_reply_sender_address);$new$;
begin
  if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, old_fragment, '')))
      / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Reply ownership guard anchor differs';
  end if;
  execute pg_catalog.replace(definition, old_fragment, new_fragment);
end
$patch$;

-- Recover only the derived address-comparison bit. All content and identity
-- operands must still reproduce the immutable digest, including late bodies.
create function private.reply_digest_address_differs(
  p_digest text, p_message text, p_thread text, p_body text,
  p_unavailable boolean, p_subject text, p_sender text, p_mailbox text,
  p_occurred_at timestamptz)
returns boolean language sql immutable set search_path = '' as $function$
  select candidate.value from (values (false), (true)) candidate(value)
  where p_digest = private.reply_observation_content_sha256(
      p_message, p_thread, p_body, p_unavailable, p_subject, p_sender,
      p_mailbox, p_occurred_at, candidate.value)
    or (not coalesce(p_unavailable, true) and coalesce(p_body, '') ~ '[^[:space:]]'
      and p_digest = private.reply_observation_content_sha256(
        p_message, p_thread, '', true, p_subject, p_sender,
        p_mailbox, p_occurred_at, candidate.value))
  limit 1;
$function$;
revoke all on function private.reply_digest_address_differs(text,text,text,text,boolean,text,text,text,timestamptz)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

-- Preserve the established ownerless message writer, including its digest,
-- external-message dedupe and late-content rules, behind a protected wrapper.
do $copy$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)'::pg_catalog.regprocedure);
  old_fragment text := $old$  if not found or observation_row.kind <> 'unattributed_inbound' then$old$;
  new_fragment text := $new$  if not found or not (
    observation_row.kind = 'unattributed_inbound'
    or (observation_row.kind = 'reply'
      and observation_row.association_state = 'conflict'
      and observation_row.conflict_reason = 'reply_historical_ownership_conflict'
      and observation_row.sequence_enrollment_id is null)) then$new$;
begin
  if pg_catalog.strpos(definition, old_fragment) = 0 then
    raise exception 'Unattributed reply guard anchor differs';
  end if;
  execute pg_catalog.replace(pg_catalog.replace(definition,
    'FUNCTION private.record_unattributed_inbound(',
    'FUNCTION private.record_ownerless_reply('), old_fragment, new_fragment);
end
$copy$;
revoke all on function private.record_ownerless_reply(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)
  from public, anon, authenticated, service_role, provena_web, provena_worker, provena_backup;

create or replace function private.record_unattributed_inbound(
  p_observation_id uuid, p_external_message_id text, p_external_thread_id text,
  p_body_text text, p_content_unavailable boolean, p_subject text,
  p_sender_address text, p_mailbox_address text, p_occurred_at timestamptz,
  p_correlation_id uuid, p_address_differs boolean default false)
returns table (outcome text, message_id uuid, handoff_state text,
  outbox_event_id uuid, operator_task_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  scoped_inbox app.sending_inboxes;
  prior_enrollment_id uuid;
  candidate_ids uuid[];
  reduced record;
  recovered boolean := false;
begin
  select * into observation_row from app.sending_observations
  where id = p_observation_id;
  if observation_row.kind = 'reply' then
    if observation_row.sequence_enrollment_id is not null then
      -- Discover first; lock only in the parent-to-observation order shared
      -- with record_reply and release. The Company lock serializes ownership
      -- claims; NO KEY UPDATE preserves ownerless writers' participant FKs.
      select inbox.* into scoped_inbox
      from app.sequence_enrollments as enrollment
      join app.sending_inboxes as inbox on inbox.id = enrollment.sending_inbox_id
        and inbox.company_id = enrollment.company_id
        and inbox.provider_connection_id = enrollment.provider_connection_id
      where enrollment.id = observation_row.sequence_enrollment_id
        and enrollment.provider_connection_id = observation_row.provider_connection_id
        and private.normalize_email(inbox.email::text) = observation_row.observed_mailbox_address;
      if not found then
        return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, null::uuid;
        return;
      end if;
      perform 1 from app.provider_connections where id = scoped_inbox.provider_connection_id for no key update;
      perform 1 from app.companies where id = scoped_inbox.company_id for no key update;
      perform 1 from app.sending_inboxes where id = scoped_inbox.id for no key update;
    end if;
    select * into observation_row from app.sending_observations
    where id = p_observation_id for update;

    p_address_differs := private.reply_digest_address_differs(
      observation_row.reply_content_sha256, p_external_message_id,
      p_external_thread_id, p_body_text, p_content_unavailable, p_subject,
      p_sender_address, p_mailbox_address, p_occurred_at);
    if p_address_differs is null
      or observation_row.occurred_at is distinct from p_occurred_at
      or observation_row.observed_mailbox_address is distinct from private.normalize_email(p_mailbox_address)
      or p_external_message_id is distinct from (case when observation_row.provider_resource_type = 'email'
        then observation_row.provider_resource_id else null end) then
      return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, null::uuid;
      return;
    end if;

    if observation_row.sequence_enrollment_id is not null then
      if observation_row.application_state <> 'pending'
        or observation_row.association_state <> 'attributed'
        or exists (select 1 from app.replies where sending_observation_id = p_observation_id)
        or not exists (
          select 1 from app.sending_address_ownership as ownership
          join app.provider_campaigns as campaign on campaign.id = ownership.provider_campaign_id
          join app.provider_object_mappings as mapping on mapping.id = campaign.provider_mapping_id
            and mapping.provider_connection_id = observation_row.provider_connection_id
            and mapping.internal_id = campaign.id and mapping.object_type = 'campaign'
            and mapping.internal_type = 'provider_campaign'
          where ownership.sequence_enrollment_id = observation_row.sequence_enrollment_id
            and ownership.sending_inbox_id = scoped_inbox.id
            and ownership.company_id = scoped_inbox.company_id
            and campaign.provider_connection_id = observation_row.provider_connection_id
            and campaign.sending_inbox_id = scoped_inbox.id
            and campaign.company_id = scoped_inbox.company_id
            and ownership.normalized_email = observation_row.observed_lead_email
            and mapping.external_id = observation_row.observed_provider_campaign_external_id
            and (observation_row.observed_provena_enrollment_id is null
              or observation_row.observed_provena_enrollment_id = ownership.sequence_enrollment_id)) then
        return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, null::uuid;
        return;
      end if;
      select pg_catalog.array_agg(candidate.sequence_enrollment_id) into candidate_ids
      from (select historical.sequence_enrollment_id from private.reply_ownership_candidates(
        observation_row.provider_connection_id, p_mailbox_address,
        observation_row.observed_lead_email, p_sender_address) as historical limit 2) candidate;
      if coalesce(pg_catalog.cardinality(candidate_ids), 0) < 2 then
        return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, null::uuid;
        return;
      end if;
      prior_enrollment_id := observation_row.sequence_enrollment_id;
      update app.sending_observations set sequence_enrollment_id = null,
        campaign_version_id = null, sequence_step_execution_id = null,
        association_state = 'conflict', conflict_reason = 'reply_historical_ownership_conflict'
      where id = p_observation_id;
      recovered := true;
    elsif observation_row.association_state <> 'conflict'
      or observation_row.conflict_reason is distinct from 'reply_historical_ownership_conflict' then
      return query select 'observation_mismatch'::text, null::uuid, null::text, null::uuid, null::uuid;
      return;
    end if;
  end if;

  -- Refusal restores the prior attribution before this transaction commits.
  -- Exceptions roll the entire recovery back, including the ownerless write.
  select * into reduced from private.record_ownerless_reply(
    p_observation_id, p_external_message_id, p_external_thread_id, p_body_text,
    p_content_unavailable, p_subject, p_sender_address, p_mailbox_address,
    p_occurred_at, p_correlation_id, p_address_differs);
  if recovered and reduced.outcome not in ('recorded', 'duplicate') then
    update app.sending_observations set sequence_enrollment_id = prior_enrollment_id,
      campaign_version_id = observation_row.campaign_version_id,
      sequence_step_execution_id = observation_row.sequence_step_execution_id,
      association_state = observation_row.association_state,
      conflict_reason = observation_row.conflict_reason
    where id = p_observation_id;
  elsif recovered then
    insert into app.audit_events(action, resource_type, resource_id, actor_kind,
      correlation_id, before_json, after_json, occurred_at)
    values ('sending.reply_ownership_conflict', 'sending_observation', p_observation_id,
      'system', p_correlation_id,
      pg_catalog.jsonb_build_object('sequenceEnrollmentId', prior_enrollment_id),
      pg_catalog.jsonb_build_object('associationState', 'conflict'), pg_catalog.transaction_timestamp());
  end if;
  return query select reduced.outcome, reduced.message_id, reduced.handoff_state,
    reduced.outbox_event_id, reduced.operator_task_id;
end
$function$;

-- Recovered and originally-unattributed observations describe the same
-- ownerless identity. A matched owner can still never adopt either one.
create or replace function private.reply_observation_owns_message(
  p_observation_id uuid, p_message_id uuid, p_sender_address text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from app.sending_observations as incoming
    join app.messages as message on message.id = p_message_id
      and message.provider_connection_id = incoming.provider_connection_id
      and message.channel = 'email' and message.direction = 'inbound'
    join app.replies as reply on reply.message_id = message.id
    join app.sending_observations as original on original.id = reply.sending_observation_id
      and original.provider_connection_id = incoming.provider_connection_id
    where incoming.id = p_observation_id
      and incoming.provider_resource_type = 'email' and original.provider_resource_type = 'email'
      and original.provider_resource_id = incoming.provider_resource_id
      and message.external_message_id = incoming.provider_resource_id
      and ((incoming.kind = 'reply' and original.kind = 'reply'
          and incoming.sequence_enrollment_id is not null
          and original.sequence_enrollment_id = incoming.sequence_enrollment_id)
        or (incoming.sequence_enrollment_id is null and original.sequence_enrollment_id is null
          and (incoming.kind = 'unattributed_inbound' or (incoming.kind = 'reply'
            and incoming.association_state = 'conflict'
            and incoming.conflict_reason = 'reply_historical_ownership_conflict'))
          and (original.kind = 'unattributed_inbound' or (original.kind = 'reply'
            and original.association_state = 'conflict'
            and original.conflict_reason = 'reply_historical_ownership_conflict'))
          and original.observed_mailbox_address is not distinct from incoming.observed_mailbox_address
          and (select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message.id and participant.role = 'from'
            order by participant.ordinal limit 1) is not distinct from
              nullif(pg_catalog.lower(pg_catalog.btrim(p_sender_address)), '')))
  );
$function$;

do $content$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)'::pg_catalog.regprocedure);
  anchor text := $old$  if observation_row.kind not in ('reply', 'unattributed_inbound')$old$;
begin
  if pg_catalog.strpos(definition, anchor) = 0 then
    raise exception 'Reply content guard anchor differs';
  end if;
  execute pg_catalog.replace(definition, anchor, $new$  if observation_row.kind = 'reply'
    and observation_row.sequence_enrollment_id is null
    and observation_row.association_state = 'conflict'
    and observation_row.conflict_reason = 'reply_historical_ownership_conflict' then
    p_address_differs := private.reply_digest_address_differs(
      observation_row.reply_content_sha256, p_external_message_id,
      p_external_thread_id, p_body_text, false, p_subject, p_reply_sender_address,
      p_mailbox_address, p_occurred_at);
    if p_address_differs is null then
      return query select 'observation_mismatch'::text, null::uuid;
      return;
    end if;
  end if;

$new$ || anchor);
end
$content$;

-- The worker calls the new reply door; older builds can still read this
-- database and record_reply itself enforces the guard for every caller.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261117024927', '20261101021046', null);
reset search_path;
reset role;
commit;
