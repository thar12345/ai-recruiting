-- Triage hardening before staging.
--
-- Seven seam defects found by a fresh-eyes review of the merged Triage
-- feature. Five of them are here:
--
-- - A `claimed` reply send had no age bound. The "refused rather than sent
--   late" rule was written for `queued` alone, so a worker that claimed a send
--   and died before its provider effect existed left a row recovery would
--   re-claim and deliver at any age. The bound now belongs to the send, not to
--   one of its statuses.
-- - Closing a thread left a queued reply to deliver from it. A send is refused
--   `thread_closed` at claim, which is the same door suppression and the
--   mailbox are re-checked behind.
-- - The thread read reported Person suppression while the send command also
--   refuses a suppressed `linked_from_address`, so Reply rendered enabled on a
--   thread the send would bounce. One predicate now answers both.
-- - A late classification relabelled a thread a Member had already closed. The
--   AI entry still lands in the label history; the label the CPL decided under
--   stands.
-- - The sent reply in the history named no recipient: the message projection
--   had no `member` arm for `recipientAddress`, the exact mirror of the sender
--   address revision `20260917100000` fixed one arm above it.
--
-- Additive: one refusal code widens a check constraint, the reply-send facts
-- gain one key, and everything else is behaviour inside existing signatures.
-- The stored floor does not move; the web and worker minimums move with the
-- widened thread document and the new claim refusal.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260918120000','20260917042941',null);

-- A closed thread is the sixth reason a claim refuses a send.
alter table app.triage_reply_sends
  drop constraint triage_reply_sends_error_code_check,
  add constraint triage_reply_sends_error_code_check check (
    (status = 'refused' and error_code in (
      'mailbox_unusable', 'person_suppressed', 'provider_disconnected',
      'recipient_unverified', 'send_expired', 'thread_closed'))
    or (status = 'failed' and error_code in (
      'provider_conflict', 'provider_rate_limited', 'provider_request_invalid',
      'provider_unauthorized', 'provider_lost_no_evidence'))
    or (status not in ('refused', 'failed') and error_code is null));

-- ---------------------------------------------------------------------------
-- One suppression predicate, two readers
--
-- A reply goes back to whoever wrote, which for a linked reply is the address
-- it came from and not an identifier the Person carries. The claim refused on
-- that address while the thread read asked only about the Person, so Reply was
-- offered on a thread whose send could not go. Both now ask this.
-- ---------------------------------------------------------------------------
create function private.triage_reply_recipient_suppressed(
  p_company_id uuid, p_person_id uuid, p_reply_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.find_person_suppression(p_company_id, p_person_id) is not null
    or exists (
      select 1
      from app.replies as reply_row
      join app.company_suppression_identifiers as identifier
        on identifier.company_id = p_company_id
        and identifier.kind = 'email'
        and reply_row.linked_from_address is not null
        and identifier.normalized_value = private.normalize_email(reply_row.linked_from_address)
      join app.company_suppressions as suppression
        on suppression.id = identifier.suppression_id
        and suppression.company_id = p_company_id
        and suppression.is_active
      where reply_row.message_id = p_reply_message_id);
$function$;

-- Why the reply cannot go to its recipient, or null. A matched reply Sending
-- saw from a different address stores no such address, so nothing can be
-- checked against the real recipient and the reply is refused rather than sent
-- unchecked. Suppression is the predicate above, which the thread read shares.
create or replace function private.triage_reply_recipient_refusal(
  p_company_id uuid, p_person_id uuid, p_reply_message_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when reply_row.message_id is null
      or (reply_row.address_differs and reply_row.linked_from_address is null)
      then 'recipient_unverified'
    when private.triage_reply_recipient_suppressed(
      p_company_id, p_person_id, p_reply_message_id)
      then 'person_suppressed'
  end
  from (select 1) as anchor
  left join app.replies as reply_row on reply_row.message_id = p_reply_message_id;
$function$;

-- ---------------------------------------------------------------------------
-- The age bound belongs to the send, not to `queued`
-- ---------------------------------------------------------------------------

-- Refuses a send unsettled too long. A claimed send is expired only where the
-- caller has established that no provider effect row exists, so the claim it
-- gives up is one that never reached Instantly. The caller holds the thread
-- and the send row.
create or replace function private.expire_triage_reply_send(p_send_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  send_record app.triage_reply_sends%rowtype;
begin
  update app.triage_reply_sends as send_row set
    status = 'refused',
    error_code = 'send_expired',
    claim_token = null,
    lease_expires_at = null,
    completed_at = pg_catalog.transaction_timestamp(),
    updated_at = pg_catalog.transaction_timestamp()
  where send_row.id = p_send_id and send_row.status in ('queued', 'claimed')
  returning send_row.* into send_record;
  if send_record.id is null then
    return;
  end if;
  perform private.complete_triage_reply_send_stuck_task(p_send_id, send_record.correlation_id);
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'triage.reply_send_refused', 'triage_reply_send', p_send_id,
    'system'::app.actor_kind, send_record.correlation_id,
    pg_catalog.jsonb_build_object('errorCode', 'send_expired', 'decidedAt', 'expiry'),
    pg_catalog.transaction_timestamp()
  );
end
$function$;

-- Claims a send for its one provider call. The expiry test sits below the
-- effect-row branches and above the refusals, so it reads every unsettled send
-- that is provably unsent: a `queued` row never has an effect row, and a
-- `claimed` row that still has one has already left as `ambiguous` or been
-- recorded sent. A closed thread is refused here rather than answered.
create or replace function private.claim_triage_reply_send(p_send_id uuid)
returns table (
  outcome text, send_id uuid, company_id uuid, role_id uuid, candidacy_id uuid,
  conversation_id uuid, sending_inbox_id uuid, mailbox_address text,
  reply_to_external_email_id text, subject text, body_text text,
  sender_first_name text, sender_last_name text, sender_title text,
  refusal_code text, claim_token uuid, lease_expires_at timestamptz,
  company_name text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  send_record app.triage_reply_sends%rowtype;
  inbox_record app.sending_inboxes%rowtype;
  effect_record app.idempotency_records%rowtype;
  current_conversation_id uuid;
  current_thread_id text;
  current_triage_state text;
  person_id_value uuid;
  refusal text;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '120 seconds';
begin
  if p_send_id is null then
    raise exception using errcode = '22023',
      message = 'Triage reply send claim input is invalid.';
  end if;

  select send_row.* into send_record
  from app.triage_reply_sends as send_row where send_row.id = p_send_id;
  if send_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::uuid,
      null::timestamptz, null::text;
    return;
  end if;

  -- Thread order first, as every Triage write on one reply takes it.
  select lock_row.conversation_id into current_conversation_id
  from private.lock_triage_reply(send_record.reply_to_message_id, 'key_share') as lock_row;

  select send_row.* into send_record
  from app.triage_reply_sends as send_row where send_row.id = p_send_id
  for update;

  if send_record.status not in ('queued', 'claimed') then
    return query select 'stale'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::uuid,
      null::timestamptz, null::text;
    return;
  end if;

  if send_record.status = 'claimed'
    and send_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::uuid,
      send_record.lease_expires_at, null::text;
    return;
  end if;

  if send_record.status = 'claimed' then
    select effect_row.* into effect_record
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key = send_record.provider_effect_key
    for update;
    select conversation_row.external_thread_id into current_thread_id
    from app.conversations as conversation_row
    where conversation_row.id = current_conversation_id;

    -- The executor already recorded the provider's acceptance before the
    -- worker could: the send happened, so it is recorded, not made ambiguous.
    if effect_record.status = 'completed'
      and nullif(pg_catalog.btrim(effect_record.response_json ->> 'externalId'), '') is not null
      and pg_catalog.char_length(effect_record.response_json ->> 'externalId') <= 200
      and current_thread_id is not null
      and pg_catalog.char_length(current_thread_id) <= 200
    then
      perform private.record_triage_reply_sent_internal(
        send_record.id, current_conversation_id,
        (select private.triage_reply_delivered_text(send_record.body_text,
            inbox_row.first_name, inbox_row.last_name, inbox_row.title, company_row.name)
         from app.sending_inboxes as inbox_row
         join app.companies as company_row on company_row.id = send_record.company_id
         where inbox_row.id = send_record.sending_inbox_id),
        effect_record.response_json ->> 'externalId', current_thread_id,
        effect_record.completed_at, 'provider_effect_completed');
      return query select 'stale'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::uuid,
        null::timestamptz, null::text;
      return;
    end if;

    -- Any other effect row means the call may have reached the provider.
    if effect_record.id is not null then
      update app.triage_reply_sends as send_row set
        status = 'ambiguous',
        ambiguous_at = pg_catalog.transaction_timestamp(),
        ambiguous_code = 'provider_timeout',
        claim_token = null,
        lease_expires_at = null,
        updated_at = pg_catalog.transaction_timestamp()
      where send_row.id = send_record.id;
      perform private.raise_triage_reply_send_task(send_record.id, 'triage_reply_send_ambiguous:');
      perform private.complete_triage_reply_send_stuck_task(send_record.id, send_record.correlation_id);
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind, correlation_id,
        after_json, occurred_at
      ) values (
        'triage.reply_send_ambiguous', 'triage_reply_send', send_record.id,
        'system'::app.actor_kind, send_record.correlation_id,
        pg_catalog.jsonb_build_object(
          'ambiguousCode', 'provider_timeout', 'cause', 'claim_lease_lapsed'),
        pg_catalog.transaction_timestamp()
      );
      return query select 'stale'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, null::uuid,
        null::timestamptz, null::text;
      return;
    end if;
  end if;

  -- A reply nobody delivered in a day answers a conversation that has moved
  -- on. It is refused rather than sent late, and the Member writes it again.
  -- A send still `claimed` reaches here only with no effect row at all, so
  -- giving up on it cannot be giving up on an email that went.
  if send_record.created_at <= pg_catalog.transaction_timestamp() - interval '24 hours'
  then
    perform private.expire_triage_reply_send(send_record.id);
    return query select 'refused'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, 'send_expired'::text, null::uuid,
      null::timestamptz, null::text;
    return;
  end if;

  select candidacy_row.person_id into person_id_value
  from app.candidacies as candidacy_row where candidacy_row.id = send_record.candidacy_id;
  select conversation_row.triage_state into current_triage_state
  from app.conversations as conversation_row
  where conversation_row.id = current_conversation_id;

  -- A Member closed the thread while the send waited. The decision they
  -- recorded is the thread's last word, so the reply is not answered out of it.
  refusal := coalesce(
    case when current_triage_state = 'handled' then 'thread_closed' end,
    private.triage_reply_recipient_refusal(
      send_record.company_id, person_id_value, send_record.reply_to_message_id),
    private.triage_reply_mailbox_refusal(
      send_record.sending_inbox_id, send_record.provider_connection_id));

  if refusal is not null then
    update app.triage_reply_sends as send_row set
      status = 'refused',
      error_code = refusal,
      claim_token = null,
      lease_expires_at = null,
      completed_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where send_row.id = send_record.id;
    perform private.complete_triage_reply_send_stuck_task(send_record.id, send_record.correlation_id);
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id,
      after_json, occurred_at
    ) values (
      'triage.reply_send_refused', 'triage_reply_send', send_record.id,
      'system'::app.actor_kind, send_record.correlation_id,
      pg_catalog.jsonb_build_object('errorCode', refusal, 'decidedAt', 'claim'),
      pg_catalog.transaction_timestamp()
    );
    return query select 'refused'::text, send_record.id, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, refusal, null::uuid,
      null::timestamptz, null::text;
    return;
  end if;

  update app.triage_reply_sends as send_row set
    status = 'claimed',
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    first_claimed_at = coalesce(send_row.first_claimed_at, pg_catalog.transaction_timestamp()),
    claim_count = send_row.claim_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where send_row.id = send_record.id;

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row where inbox_row.id = send_record.sending_inbox_id;

  return query select 'claimed'::text, send_record.id, send_record.company_id,
    send_record.role_id, send_record.candidacy_id, current_conversation_id,
    send_record.sending_inbox_id, pg_catalog.lower(inbox_record.email::text),
    send_record.reply_to_external_email_id, send_record.subject, send_record.body_text,
    inbox_record.first_name, inbox_record.last_name, inbox_record.title,
    null::text, new_claim_token, new_lease_expires_at,
    (select company_row.name from app.companies as company_row
     where company_row.id = send_record.company_id);
end
$function$;

-- Recovery's scan mirrors the claim's bound: a send unsettled for a day with
-- no provider effect row of its own is expired here rather than handed back,
-- because the claim would refuse it anyway. A lapsed `claimed` row that does
-- hold an effect row is still returned, so the claim settles it `ambiguous`.
create or replace function private.list_triage_reply_sends_due(p_limit integer, p_now timestamptz)
returns table (
  send_id uuid, company_id uuid, role_id uuid, candidacy_id uuid, status text,
  created_at timestamptz, lease_expires_at timestamptz, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  due_record record;
  locked_record app.triage_reply_sends%rowtype;
begin
  if p_now is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Due Triage reply send listing input is invalid.';
  end if;

  for due_record in
    select send_row.*
    from app.triage_reply_sends as send_row
    where send_row.completed_at is null
      and ((send_row.status = 'queued'
          and send_row.created_at <= p_now - interval '5 minutes')
        or (send_row.status = 'claimed'
          and send_row.lease_expires_at <= p_now))
    order by send_row.created_at, send_row.id
    limit p_limit
  loop
    if due_record.created_at <= p_now - interval '24 hours' then
      perform 1 from private.lock_triage_reply(due_record.reply_to_message_id, 'key_share');
      select send_row.* into locked_record from app.triage_reply_sends as send_row
      where send_row.id = due_record.id for update;
      if locked_record.status in ('queued', 'claimed')
        and (locked_record.status = 'queued'
          or locked_record.lease_expires_at <= pg_catalog.transaction_timestamp())
        and not exists (
          select 1 from app.idempotency_records as effect_row
          where effect_row.scope = 'provider_effect:instantly'
            and effect_row.idempotency_key = locked_record.provider_effect_key)
      then
        perform private.expire_triage_reply_send(due_record.id);
        continue;
      end if;
    end if;
    if due_record.created_at <= p_now - interval '1 hour' then
      perform private.raise_triage_reply_send_task(due_record.id, 'triage_reply_send_stuck:');
    end if;
    send_id := due_record.id;
    company_id := due_record.company_id;
    role_id := due_record.role_id;
    candidacy_id := due_record.candidacy_id;
    status := due_record.status;
    created_at := due_record.created_at;
    lease_expires_at := due_record.lease_expires_at;
    outbox_event_id := due_record.outbox_event_id;
    return next;
  end loop;
end
$function$;

-- ---------------------------------------------------------------------------
-- The recipient on the sent reply in the history
--
-- A reply is attributed to the Member who sent it, and the message projection
-- had no `member` arm for `recipientAddress`, so every Triage reply the CPL
-- sent read as a reply to nobody -- the exact mirror of the sender address
-- revision `20260917100000` fixed one arm above. The `to` participant's
-- snapshot is the address the provider was given, so it is the one to show.
-- ---------------------------------------------------------------------------
do $patch_message_recipient$
declare
  definition text;
  old_fragment constant text := $old$        'recipientAddress', case sender.kind
          when 'candidate' then observation.observed_mailbox_address
          when 'unmatched_sender' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'to'
            order by participant.ordinal limit 1)
          end,$old$;
  new_fragment constant text := $new$        'recipientAddress', case sender.kind
          when 'candidate' then observation.observed_mailbox_address
          when 'unmatched_sender' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'to'
            order by participant.ordinal limit 1)
          when 'member' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'to'
            order by participant.ordinal limit 1)
          end,$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_triage_thread(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'The sent reply recipient requires one exact message recipient boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch_message_recipient$;

-- ---------------------------------------------------------------------------
-- The thread read's reply-send facts gain the suppression the claim enforces
-- ---------------------------------------------------------------------------
create or replace function private.triage_thread_reply_send_facts(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  thread_record app.conversations%rowtype;
  mailbox_record app.sending_inboxes%rowtype;
  send_record app.triage_reply_sends%rowtype;
  answerable_reply app.replies%rowtype;
  person_id_value uuid;
  mailbox_refusal text;
  send_json jsonb;
begin
  select conversation_row.* into thread_record
  from app.conversations as conversation_row
  where conversation_row.id = p_conversation_id;

  if thread_record.id is null or thread_record.candidacy_id is null then
    return pg_catalog.jsonb_build_object(
      'latestReplySend', null,
      'mailboxUsable', null,
      'providerConnected', null,
      'recipientSuppressed', null,
      'recipientUnverified', null,
      'replyComposer', null,
      'replySendBlockedBySiblingThread', null);
  end if;

  select inbox_row.* into mailbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = private.triage_thread_reply_mailbox(p_conversation_id);
  mailbox_refusal := case when mailbox_record.id is not null then
    private.triage_reply_mailbox_refusal(mailbox_record.id, thread_record.provider_connection_id) end;

  select reply_row.* into answerable_reply
  from app.replies as reply_row
  where reply_row.message_id = private.triage_thread_answerable_reply(p_conversation_id);

  select candidacy_row.person_id into person_id_value
  from app.candidacies as candidacy_row
  where candidacy_row.id = thread_record.candidacy_id;

  select send_row.* into send_record
  from app.triage_reply_sends as send_row
  where send_row.candidacy_id = thread_record.candidacy_id
  -- The live send, when there is one, is the send the thread is waiting on.
  order by send_row.completed_at is null desc, send_row.created_at desc, send_row.id desc
  limit 1;

  if send_record.id is not null then
    send_json := pg_catalog.jsonb_build_object(
      'sendId', send_record.id,
      'status', send_record.status,
      'errorCode', send_record.error_code,
      'live', send_record.completed_at is null,
      'ambiguous', send_record.status = 'ambiguous',
      'onThisThread', exists (
        select 1 from app.messages as message_row
        where message_row.id = send_record.reply_to_message_id
          and message_row.conversation_id = p_conversation_id),
      'createdAt', send_record.created_at,
      'sentAt', send_record.sent_at,
      'sentByMemberDisplayName',
        private.triage_member_display_name(send_record.requested_by_member_id),
      'bodyText', case when send_record.status in ('refused', 'failed')
        then send_record.body_text end);
  end if;

  return pg_catalog.jsonb_build_object(
    'latestReplySend', send_json,
    'mailboxUsable', mailbox_record.id is not null
      and mailbox_refusal is distinct from 'mailbox_unusable',
    'providerConnected', exists (
      select 1 from app.provider_connections as connection_row
      where connection_row.id = thread_record.provider_connection_id
        and connection_row.provider = 'instantly'
        and connection_row.status::text in ('connected', 'degraded')),
    -- The claim's own predicate: the Person, or the address a linked reply
    -- came from, which the Person record may not carry.
    'recipientSuppressed', private.triage_reply_recipient_suppressed(
      thread_record.company_id, person_id_value, answerable_reply.message_id),
    'recipientUnverified', coalesce(
      answerable_reply.address_differs and answerable_reply.linked_from_address is null, false),
    'replyComposer', pg_catalog.jsonb_build_object(
      'answerableReplyMessageId', answerable_reply.message_id,
      'sender', case when mailbox_record.id is not null then pg_catalog.jsonb_build_object(
        'address', mailbox_record.email::text,
        'firstName', mailbox_record.first_name,
        'lastName', mailbox_record.last_name,
        'title', mailbox_record.title) end,
      'subject', private.triage_reply_subject(p_conversation_id, answerable_reply.message_id)),
    'replySendBlockedBySiblingThread', exists (
      select 1
      from app.triage_reply_sends as live_send
      join app.messages as message_row on message_row.id = live_send.reply_to_message_id
      where live_send.active_candidacy_id = thread_record.candidacy_id
        and message_row.conversation_id <> p_conversation_id));
end
$function$;

-- ---------------------------------------------------------------------------
-- A classification that lands after the CPL decided
--
-- Closing writes the closing facts and does not touch `current_label_source`,
-- so a completion arriving after Decline or Not interested relabelled the reply
-- and the thread with a label nobody saw when they decided. The classifier's
-- entry still lands in `reply_label_events`, which is the record that it
-- disagreed.
-- ---------------------------------------------------------------------------
create or replace function private.complete_reply_classification(
  p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_label app.reply_label,
  p_rationale text, p_input_token_count integer, p_output_token_count integer,
  p_cost_minor bigint)
returns table (outcome text, label_applied boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.reply_classification_jobs%rowtype;
  job_run_record app.job_runs%rowtype;
  reply_record app.replies%rowtype;
  message_record app.messages%rowtype;
  conversation_record app.conversations%rowtype;
  applied boolean;
  is_latest boolean;
begin
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or p_label is null or p_rationale is null
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_cost_minor is null or p_cost_minor < 0
    -- The worker normalises whitespace with the domain's rule; this checks the
    -- text as it will be stored, not a second normalisation that could disagree
    -- about which characters are whitespace.
    or p_rationale <> pg_catalog.btrim(p_rationale)
    or pg_catalog.char_length(p_rationale) not between 1 and 200
  then
    raise exception using errcode = '22023',
      message = 'Reply classification completion input is invalid.';
  end if;

  select job_row.* into job_record
  from app.reply_classification_jobs as job_row
  where job_row.id = p_job_id;
  if job_record.id is null or job_record.ai_run_id <> p_ai_run_id then
    return query select 'not_found'::text, null::boolean;
    return;
  end if;

  perform 1 from private.lock_triage_reply(job_record.message_id, 'key_share');

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = job_record.job_run_id
  for update;
  perform 1 from app.ai_runs as ai_run_row
  where ai_run_row.id = p_ai_run_id for update;
  perform 1 from app.reply_classification_jobs as job_row
  where job_row.id = p_job_id for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::boolean;
    return;
  end if;
  if job_run_record.claim_token is distinct from p_claim_token then
    return query select 'stale'::text, null::boolean;
    return;
  end if;
  if job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text, null::boolean;
    return;
  end if;

  update app.ai_runs as ai_run_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    output_json = pg_catalog.jsonb_build_object('label', p_label, 'rationale', p_rationale),
    output_schema_version = 1,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    cost_minor = p_cost_minor
  where ai_run_row.id = p_ai_run_id;

  select reply_row.* into reply_record
  from app.replies as reply_row
  where reply_row.message_id = job_record.message_id;
  select message_row.* into message_record
  from app.messages as message_row
  where message_row.id = job_record.message_id;
  select conversation_row.* into conversation_record
  from app.conversations as conversation_row
  where conversation_row.id = message_record.conversation_id;
  -- A Member's label is final, and so is the decision that closed the thread:
  -- the Inbox row and the header must keep saying what the CPL decided under.
  applied := reply_record.current_label_source is distinct from 'member'
    and conversation_record.triage_state is distinct from 'handled';

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null,
    claim_token = null,
    lease_expires_at = null,
    output_summary_json = pg_catalog.jsonb_build_object(
      'label', p_label, 'labelApplied', applied)
  where job_run_row.id = job_run_record.id;

  update app.reply_classification_jobs as job_row set
    status = 'succeeded'::app.work_status,
    completed_at = pg_catalog.transaction_timestamp()
  where job_row.id = p_job_id;

  update app.replies as reply_row set
    predicted_label = p_label,
    classifier_ai_run_id = p_ai_run_id,
    classification_state = 'labelled',
    classification_error_code = null,
    classification_rationale = p_rationale,
    current_label = case when applied then p_label else reply_row.current_label end,
    current_label_source = case when applied then 'ai' else reply_row.current_label_source end
  where reply_row.message_id = job_record.message_id;

  -- Always recorded, even when a Member's label or decision is kept.
  insert into app.reply_label_events (
    reply_message_id, from_label, to_label, source, ai_run_id, occurred_at
  ) values (
    job_record.message_id, reply_record.current_label, p_label, 'ai', p_ai_run_id,
    pg_catalog.transaction_timestamp()
  );

  if applied then
    is_latest := not exists (
      select 1
      from app.replies as other_reply
      join app.messages as other_message on other_message.id = other_reply.message_id
      where other_message.conversation_id = conversation_record.id
        and (other_reply.received_at, other_reply.message_id)
          > (reply_record.received_at, reply_record.message_id)
    );
    -- No version bump: a classification never conflicts with a Member.
    if is_latest and conversation_record.status <> 'unmatched'
      and conversation_record.triage_state is not null
    then
      update app.conversations as conversation set
        current_label = p_label,
        updated_at = pg_catalog.transaction_timestamp()
      where conversation.id = conversation_record.id;
    end if;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id,
    after_json, occurred_at
  ) values (
    'triage.reply_classified', 'reply', job_record.message_id,
    'system'::app.actor_kind, job_run_record.correlation_id,
    pg_catalog.jsonb_build_object(
      'jobId', p_job_id,
      'attemptNumber', job_record.attempt_number,
      'label', p_label,
      'labelApplied', applied),
    pg_catalog.transaction_timestamp()
  );

  return query select 'completed'::text, applied;
end
$function$;

-- ---------------------------------------------------------------------------
-- Privileges. Replaced functions keep their grants; the new predicate is a
-- helper no runtime role may call.
-- ---------------------------------------------------------------------------
revoke all privileges on function
  private.triage_reply_recipient_suppressed(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

reset search_path;
reset role;
commit;
