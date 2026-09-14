begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260914040000','20260908022000',null);

-- First confirmed send for each exact frozen step. Repeated observations or
-- attempts at an earlier step cannot stand in for a missing step.
create function private.sequence_completion_send_time(p_enrollment_id uuid)
returns timestamptz language sql stable security definer set search_path='' as $function$
  select case when count(*)>0 and count(step_send.sent_at)=count(*)
    then max(step_send.sent_at) end
  from app.sequence_enrollments enrollment
  join app.campaign_steps step on step.campaign_version_id=enrollment.campaign_version_id
  left join lateral (
    select min(observation.occurred_at) sent_at
    from app.sequence_step_executions execution
    join app.sending_observations observation
      on observation.sequence_step_execution_id=execution.id
      and observation.sequence_enrollment_id=enrollment.id
      and observation.provider_connection_id=enrollment.provider_connection_id
      and observation.kind='send' and observation.application_state='applied'
      and observation.association_state='attributed'
    where execution.sequence_enrollment_id=enrollment.id
      and execution.campaign_version_id=enrollment.campaign_version_id
      and execution.campaign_step_id=step.id
  ) step_send on true
  where enrollment.id=p_enrollment_id;
$function$;

create function private.complete_sequence_from_send_facts(p_enrollment_id uuid)
returns text language plpgsql security definer set search_path='' as $function$
declare enrollment_row app.sequence_enrollments; completion_time timestamptz;
begin
  -- Match record_reply: membership precedes enrollment. Callers must acquire
  -- this ancestor before taking any enrollment, execution or observation lock.
  perform 1 from app.campaign_memberships member
  join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=member.id
  where enrollment.id=p_enrollment_id for update of member;
  select * into enrollment_row from app.sequence_enrollments
  where id=p_enrollment_id for update;
  if not found then return 'not_found'; end if;
  if enrollment_row.status='completed_no_response' then return 'already_completed'; end if;
  if exists (
    select 1 from app.enrollment_conversations mapping
    join app.messages message on message.conversation_id=mapping.conversation_id
    join app.replies reply on reply.message_id=message.id
    where mapping.sequence_enrollment_id=p_enrollment_id and message.direction='inbound'
  ) then return 'refused_reply_recorded'; end if;
  if enrollment_row.status<>'active' or exists (
    select 1 from app.enrollment_holds hold
    where hold.sequence_enrollment_id=p_enrollment_id and hold.cleared_at is null
  ) then return 'refused_enrollment_not_active'; end if;
  completion_time:=private.sequence_completion_send_time(p_enrollment_id);
  if completion_time is null then return 'refused_final_step_evidence_unsupported'; end if;
  update app.campaign_memberships set status='completed'
  where id=enrollment_row.campaign_membership_id and status in ('email_eligible','enrolled');
  if not found then return 'refused_enrollment_not_active'; end if;
  update app.sequence_enrollments
  set status='completed_no_response',completed_at=completion_time,updated_at=pg_catalog.transaction_timestamp()
  where id=p_enrollment_id;
  return 'completed';
end $function$;

-- Recovery is an explicit bounded worker command, never a migration backfill.
-- Completed rows leave the candidate set; holds, replies and incomplete rows
-- never consume its batch, and another worker's locked row is skipped.
create function private.reconcile_sequence_completions(p_limit integer)
returns integer language plpgsql security definer set search_path='' as $function$
declare candidate record; completed_count integer:=0;
begin
  if p_limit is null or p_limit<1 or p_limit>100 then
    raise exception using errcode='22023',message='Sequence completion recovery limit is invalid.';
  end if;
  for candidate in
    select enrollment.id from app.sequence_enrollments enrollment
    join app.campaign_memberships member on member.id=enrollment.campaign_membership_id
    where enrollment.status='active' and member.status in ('email_eligible','enrolled')
      and private.sequence_completion_send_time(enrollment.id) is not null
      and not exists (
        select 1 from app.enrollment_holds hold
        where hold.sequence_enrollment_id=enrollment.id and hold.cleared_at is null)
      and not exists (
        select 1 from app.enrollment_conversations mapping
        join app.messages message on message.conversation_id=mapping.conversation_id
        join app.replies reply on reply.message_id=message.id
        where mapping.sequence_enrollment_id=enrollment.id and message.direction='inbound')
    order by enrollment.created_at,enrollment.id limit p_limit
    for update of member skip locked
  loop
    -- Never retain an enrollment lock while waiting for its membership, nor
    -- wait behind an older writer that already owns this enrollment.
    perform 1 from app.sequence_enrollments enrollment
    where enrollment.id=candidate.id for update skip locked;
    if not found then continue; end if;
    if private.complete_sequence_from_send_facts(candidate.id)='completed' then
      completed_count:=completed_count+1;
    end if;
  end loop;
  return completed_count;
end $function$;

revoke all on function private.sequence_completion_send_time(uuid),
  private.complete_sequence_from_send_facts(uuid),private.reconcile_sequence_completions(integer)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function private.reconcile_sequence_completions(integer) to provena_worker;

create or replace function private.settle_sending_observation_attribution(
  p_observation_id uuid,
  p_sequence_step_execution_id uuid,
  p_campaign_version_id uuid,
  p_message_id uuid,
  p_external_message_id text,
  p_sent_body_text text,
  p_subject text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  execution_row app.sequence_step_executions;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  select * into execution_row
  from app.sequence_step_executions as execution
  where execution.id = p_sequence_step_execution_id;

  if execution_row.id is not null then
    perform 1 from app.campaign_memberships member
      join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=member.id
      where enrollment.id=execution_row.sequence_enrollment_id for update of member;
    perform 1 from app.sequence_enrollments
      where id = execution_row.sequence_enrollment_id for update;
    perform 1 from app.sequence_step_executions
      where id = p_sequence_step_execution_id for update;
  end if;
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  -- Stated by the command rather than left to the execution-link check
  -- constraint, so the caller gets a named outcome instead of an error whose
  -- message is a constraint name.
  if observation_row.association_state <> 'attributed' then
    return query select 'not_attributed'::text;
    return;
  end if;

  if observation_row.sequence_step_execution_id is not null
    or observation_row.campaign_version_id is not null then
    return query select case
      when observation_row.sequence_step_execution_id
             is not distinct from p_sequence_step_execution_id
        and observation_row.campaign_version_id
             is not distinct from p_campaign_version_id
        and (p_message_id is null or exists (
          select 1
          from app.message_delivery_events as delivery
          inner join app.messages as message on message.id = delivery.message_id
          where delivery.sending_observation_id = p_observation_id
            and delivery.status = 'sent'
            and message.id = p_message_id
            and message.external_message_id = p_external_message_id
            and message.subject is not distinct from p_subject
            and message.body_text = p_sent_body_text))
      then 'already_settled' else 'conflict' end;
    return;
  end if;

  select * into execution_row
  from app.sequence_step_executions as execution
  where execution.id = p_sequence_step_execution_id;

  -- The execution has to belong to the enrollment the fact is attributed to and
  -- to the version being bound. An execution from another enrollment would
  -- attach this send to someone else's sequence.
  if not found
    or execution_row.sequence_enrollment_id
         is distinct from observation_row.sequence_enrollment_id
    or execution_row.campaign_version_id is distinct from p_campaign_version_id then
    return query select 'conflict'::text;
    return;
  end if;

  -- A message another execution already holds is never repointed, and this is
  -- refused before anything is written rather than skipped by a `coalesce`.
  --
  -- The reason is `record_hard_bounce`'s: Enrichment runs its evidence join —
  -- delivery to message to execution to enrollment to membership — *before* it
  -- reads its replay receipt, so moving the link under an applied bounce turns
  -- the replay of that bounce into `not_found`. An invalidation that happened
  -- would stop being able to prove it happened. A later attribution disagreeing
  -- with the link a bounce already hangs from is operator evidence, not a
  -- correction to apply, so the caller gets a named outcome and the rows stand.
  if p_message_id is not null and exists (
    select 1 from app.sequence_step_executions as holder
    where holder.message_id = p_message_id
      and holder.id <> p_sequence_step_execution_id)
  then
    return query select 'conflict'::text;
    return;
  end if;

  if p_message_id is not null and (
    p_external_message_id is null
    or pg_catalog.btrim(p_external_message_id) = ''
    or p_external_message_id <> pg_catalog.btrim(p_external_message_id)
    or p_sent_body_text is null
    or p_subject is null
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  -- The external-message unique index is the final invariant, but letting two
  -- observations race into it would leak a 23505 instead of a domain outcome.
  -- Serialize only this provider/channel/message identity; after the winner
  -- commits, the holder check below makes every loser converge to `conflict`.
  if p_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || observation_row.provider_connection_id::text
        || ':email:' || p_external_message_id,
      0));
  end if;

  -- The message is not caller-selected metadata. It must be the provisional
  -- outbound row this exact observation created, and any value already known
  -- on it must agree with the provider evidence being used to settle it.
  if p_message_id is not null and not exists (
    select 1
    from app.message_delivery_events as delivery
    inner join app.messages as message on message.id = delivery.message_id
    where delivery.sending_observation_id = p_observation_id
      and delivery.status = 'sent'
      and message.id = p_message_id
      and (message.external_message_id is null
        or message.external_message_id = p_external_message_id)
      and (message.subject is null or message.subject = p_subject)
      and (message.body_text = '' or message.body_text = p_sent_body_text)
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  if p_message_id is not null and exists (
    select 1
    from app.messages as target
    inner join app.messages as holder
      on holder.provider_connection_id = target.provider_connection_id
     and holder.channel = target.channel
     and holder.external_message_id = p_external_message_id
     and holder.id <> target.id
    where target.id = p_message_id
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  update app.sending_observations as observation
  set sequence_step_execution_id = p_sequence_step_execution_id,
      campaign_version_id = p_campaign_version_id
  where observation.id = p_observation_id;

  if p_message_id is not null then
    update app.messages as message
    set external_message_id = coalesce(message.external_message_id, p_external_message_id),
        subject = coalesce(message.subject, p_subject),
        body_text = case when message.body_text = '' then p_sent_body_text
          else message.body_text end
    where message.id = p_message_id
      and (message.external_message_id is null
        or message.external_message_id = p_external_message_id)
      and (message.subject is null or message.subject = p_subject)
      and (message.body_text = '' or message.body_text = p_sent_body_text);

    update app.sequence_step_executions as execution
    set status = 'sent',
        sent_at = coalesce(execution.sent_at, observation_row.occurred_at),
        message_id = coalesce(execution.message_id, p_message_id)
    where execution.id = p_sequence_step_execution_id;
  end if;

  if observation_row.kind = 'send' then
    perform private.complete_sequence_from_send_facts(observation_row.sequence_enrollment_id);
  end if;
  return query select 'settled'::text;
end
$function$;

create or replace function private.record_send_confirmed(
  p_sequence_enrollment_id uuid,
  p_observation_id uuid,
  p_external_message_id text,
  p_sent_body_text text,
  p_subject text,
  p_occurred_at timestamptz,
  p_freeze_first_sent_at timestamptz,
  p_correlation_id uuid)
returns table (
  outcome text,
  message_id uuid,
  sending_day date,
  ledger_counted boolean,
  sequence_step_execution_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  policy_row record;
  conversation_result record;
  candidacy_role_id uuid;
  resolved_day date;
  adopted_message app.messages;
  existing_message_id uuid;
  linked_execution_id uuid;
  new_message_id uuid := pg_catalog.gen_random_uuid();
  counted boolean := false;
begin
  -- Every writer on this row takes the same lock: the observed six seconds
  -- between `email_sent` and `email_bounced` means the send and bounce writers
  -- race routinely rather than exceptionally.
  -- New conversation/message foreign keys need candidacy KEY SHARE. Acquire
  -- it before membership/enrollment so record_reply's earlier candidacy UPDATE
  -- lock cannot deadlock with a final send halfway through writing its message.
  perform 1 from app.candidacies candidacy
    join app.sequence_enrollments enrollment on enrollment.candidacy_id=candidacy.id
    where enrollment.id=p_sequence_enrollment_id for key share of candidacy;
  perform 1 from app.campaign_memberships member
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=member.id
    where enrollment.id=p_sequence_enrollment_id for update of member;
  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;

  if not found then
    return query select 'not_found'::text, null::uuid, null::date, false, null::uuid;
    return;
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  -- The caller's pairing is checked rather than trusted: an observation that
  -- names a different enrollment, or is not a send, cannot reduce here.
  if not found
    or observation_row.kind <> 'send'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id is distinct from enrollment_row.provider_connection_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or (observation_row.observed_provena_enrollment_id is not null
      and observation_row.observed_provena_enrollment_id is distinct from p_sequence_enrollment_id)
    or (p_external_message_id is not null
      and p_external_message_id is distinct from (case
        when observation_row.provider_resource_type = 'email'
        then observation_row.provider_resource_id else null end))
    or (p_freeze_first_sent_at is not null
      and p_freeze_first_sent_at is distinct from observation_row.occurred_at) then
    return query select 'observation_mismatch'::text, null::uuid, null::date, false, null::uuid;
    return;
  end if;

  -- Replay is keyed on the observation, which is the reduction unit. A second
  -- delivery of the same send returns the message already written and counts
  -- nothing again.
  if observation_row.application_state = 'applied' then
    select delivery.message_id into existing_message_id
    from app.message_delivery_events as delivery
    where delivery.sending_observation_id = p_observation_id
      and delivery.status = 'sent'
    limit 1;
    perform private.complete_sequence_from_send_facts(p_sequence_enrollment_id);
    return query select 'duplicate'::text, existing_message_id, null::date, false,
      observation_row.sequence_step_execution_id;
    return;
  end if;

  select * into policy_row from private.current_sending_policy();
  resolved_day := (p_occurred_at at time zone policy_row.send_time_zone)::date;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy
  where candidacy.id = enrollment_row.candidacy_id;

  if p_external_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || enrollment_row.provider_connection_id::text ||
        ':' || enrollment_row.channel::text || ':' || p_external_message_id,
      0));
  end if;

  -- One physical send, one outbound row — adopted rather than deduplicated.
  --
  -- `record_hard_bounce` creates the outbound message itself when a bounce
  -- beats its own send, because a `bounced` execution requires `message_id` by
  -- check constraint and Enrichment reaches the address only through that link.
  -- The spike observed `email_bounced` six seconds after `email_sent` and the
  -- ordering is not guaranteed, so both writers race for the same row and
  -- whichever loses must attach rather than write a second one.
  --
  -- The key is NOT the execution. That would need both writers to resolve the
  -- same execution, and this command resolves none; "create only when the
  -- execution has none" is then satisfied by any execution that has none, which
  -- is every one of them. Nor can the key be a provider identifier: neither
  -- `email_sent` nor `email_bounced` carries one, so one physical send has no
  -- provider-side identity at all.
  --
  -- What is left is the shape only the bounce writer produces: an outbound
  -- message of this enrollment's person carrying a `bounced` delivery event and
  -- no `sent` one. A hard bounce moves the enrollment terminal and cancels its
  -- remaining executions, so there is at most one such row per enrollment.
  --
  -- The case this cannot distinguish, stated rather than assumed away: if an
  -- older step's `email_sent` were still undelivered when a later step bounced,
  -- this adopts the later step's row. Steps are at least a day apart and a
  -- failed webhook delivery was observed retrying an hour later, so it needs a
  -- multi-day delivery outage; the damage is then confined to sent history,
  -- which is already unresolved here, because the address is invalidated and
  -- the enrollment terminated by the bounce either way.
  select message.* into adopted_message
  from app.messages as message
  where message.person_id = enrollment_row.person_id
    and message.candidacy_id = enrollment_row.candidacy_id
    and message.direction = 'outbound'
    and message.channel = enrollment_row.channel
    and message.provider_connection_id = enrollment_row.provider_connection_id
    and exists (
      select 1 from app.message_delivery_events as bounced
      where bounced.message_id = message.id and bounced.status = 'bounced')
    and not exists (
      select 1 from app.message_delivery_events as sent
      where sent.message_id = message.id and sent.status = 'sent')
  order by message.occurred_at, message.id
  limit 1
  for update;

  if found then
    -- Upgraded in place with what the bounce writer could not know, and only
    -- where it knew nothing: the send is the authority on its own subject,
    -- body, provider identifier and send time, and on nothing already recorded.
    -- `delivery_status` is deliberately not among them — a send arriving after
    -- its bounce does not un-bounce the message.
    update app.messages as message
    set subject = coalesce(message.subject, p_subject),
        body_text = case
          when message.body_text = '' and p_sent_body_text is not null
          then p_sent_body_text else message.body_text end,
        external_message_id =
          coalesce(message.external_message_id, p_external_message_id),
        sent_at = coalesce(message.sent_at, p_occurred_at)
    where message.id = adopted_message.id;

    new_message_id := adopted_message.id;

    select execution.id into linked_execution_id
    from app.sequence_step_executions as execution
    where execution.message_id = adopted_message.id
      and execution.sequence_enrollment_id = p_sequence_enrollment_id
    limit 1;
  else
    select * into conversation_result
    from private.ensure_enrollment_conversation(p_sequence_enrollment_id, p_correlation_id);
    if conversation_result.outcome = 'not_found' then
      return query select 'not_found'::text, null::uuid, null::date, false, null::uuid;
      return;
    end if;

    -- `body_text` is not null, so an unavailable body is stored as the empty
    -- string. `webhook_inbox_id` is what lets a reader tell that apart from a
    -- message that genuinely said nothing: it resolves to the observation, which
    -- states whether content was ever available. Without the link the rule in
    -- architecture.md degrades into "empty means whatever the reader assumes".
    insert into app.messages (
      id, conversation_id, company_id, role_id, candidacy_id, person_id,
      channel, direction, sender_actor_kind, sender_sending_inbox_id,
      sender_provider_connection_id, subject, body_text, external_message_id,
      provider_connection_id, webhook_inbox_id, delivery_status, sent_at, occurred_at)
    values (
      new_message_id, conversation_result.conversation_id, enrollment_row.company_id,
      candidacy_role_id, enrollment_row.candidacy_id, enrollment_row.person_id,
      enrollment_row.channel, 'outbound', 'provider'::app.actor_kind,
      enrollment_row.sending_inbox_id, enrollment_row.provider_connection_id,
      p_subject, coalesce(p_sent_body_text, ''), p_external_message_id,
      enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
      'sent', p_occurred_at, p_occurred_at);
  end if;

  -- The shape M7's invalidation reads, and the twin of the bounce writer's row.
  insert into app.message_delivery_events (
    message_id, status, provider_connection_id, webhook_inbox_id,
    sending_observation_id, occurred_at)
  values (
    new_message_id, 'sent', enrollment_row.provider_connection_id,
    observation_row.webhook_inbox_id, p_observation_id, p_occurred_at);

  -- The observation carries the link the adopted row already had. This command
  -- creates no link of its own, so this can only ever repeat what the bounce
  -- writer established.
  if linked_execution_id is not null then
    update app.sending_observations as observation
    set sequence_step_execution_id = linked_execution_id
    where observation.id = p_observation_id;
  end if;

  -- Frozen once, in the predicate rather than in a branch, so two deliveries
  -- racing cannot both win.
  if p_freeze_first_sent_at is not null then
    update app.campaign_memberships as member
    set first_sent_at = p_freeze_first_sent_at
    where member.id = enrollment_row.campaign_membership_id
      and member.first_sent_at is null;
  end if;

  -- Counted only against a ledger row that exists. This function never creates
  -- one: the table requires a policy snapshot, a matching time zone, an
  -- allowance and a ramp day, and a reducer inventing those would be
  -- fabricating the allowance the send was supposedly made under. A send for a
  -- day nothing authorized is recorded as a fact and counted against nothing,
  -- which is visible rather than quietly wrong.
  update app.mailbox_send_ledger as ledger
  set sent_count = coalesce(ledger.sent_count, 0) + 1,
      last_run_at = p_occurred_at,
      updated_at = pg_catalog.transaction_timestamp()
  where ledger.sending_inbox_id = enrollment_row.sending_inbox_id
    and ledger.policy_day = resolved_day;
  counted := found;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  perform private.complete_sequence_from_send_facts(p_sequence_enrollment_id);
  return query select 'recorded'::text, new_message_id, resolved_day, counted,
    linked_execution_id;
end
$function$;

create or replace function private.record_sequence_completed(
  p_sequence_enrollment_id uuid,
  p_observation_id uuid,
  p_occurred_at timestamptz,
  p_correlation_id uuid)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  completion_outcome text;
begin
  perform 1 from app.campaign_memberships member
    join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=member.id
    where enrollment.id=p_sequence_enrollment_id for update of member;
  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found
    or observation_row.kind <> 'sequence_completed'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id is distinct from enrollment_row.provider_connection_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or (observation_row.observed_provena_enrollment_id is not null
      and observation_row.observed_provena_enrollment_id is distinct from p_sequence_enrollment_id) then
    return query select 'observation_mismatch'::text;
    return;
  end if;

  -- Refusal order is load-bearing, not incidental. A replied enrollment is also
  -- not active, so checking activity first would answer every replied member
  -- with the generic refusal and lose the reason. Replay comes before both, so
  -- a redelivery of a completion already applied is never re-decided against
  -- operands that have moved since.
  if enrollment_row.status = 'completed_no_response' then
    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());
    return query select 'already_completed'::text;
    return;
  end if;

  -- The reply is read as a recorded reply rather than as the `replied` status,
  -- so the two are independent: a reply recorded without its status move, or a
  -- status moved by something else, are different situations and this must not
  -- collapse them. `record_reply` writes `app.replies` in the same transaction
  -- as the inbound message, so the row is the fact.
  if exists (
    select 1
    from app.replies as reply
    inner join app.messages as message on message.id = reply.message_id
    inner join app.enrollment_conversations as mapping
      on mapping.conversation_id = message.conversation_id
    where mapping.sequence_enrollment_id = p_sequence_enrollment_id
      and message.direction = 'inbound')
  then
    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());
    return query select 'refused_reply_recorded'::text;
    return;
  end if;

  if enrollment_row.status <> 'active' then
    if enrollment_row.status in (
      'bounced', 'failed', 'replied', 'stopped', 'suppressed'
    ) then
      perform private.mark_sending_observation_applied(
        p_observation_id, pg_catalog.transaction_timestamp());
    end if;
    return query select 'refused_enrollment_not_active'::text;
    return;
  end if;

  completion_outcome := private.complete_sequence_from_send_facts(p_sequence_enrollment_id);
  if completion_outcome in ('completed', 'already_completed') then
    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());
  end if;
  return query select completion_outcome;
  return;
end;
$function$;

create or replace function private.load_sequence_completion_snapshot(
  p_sequence_enrollment_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'status', enrollment.status::text,
    'hasRecordedReply', exists (
      select 1
      from app.replies as reply
      inner join app.messages as message on message.id = reply.message_id
      inner join app.enrollment_conversations as mapping
        on mapping.conversation_id = message.conversation_id
      where mapping.sequence_enrollment_id = enrollment.id
        and message.direction = 'inbound'),
    'allStepsSent', private.sequence_completion_send_time(enrollment.id) is not null)
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
$function$;

reset search_path;
reset role;
commit;
