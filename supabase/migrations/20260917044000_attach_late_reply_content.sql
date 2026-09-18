begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Additive for the database: record_reply and record_unattributed_inbound keep
-- their signatures and results, so an older worker reads this database
-- unchanged and the stored floor does not move. The worker that calls
-- record_reply_content requires this revision, which is the worker minimum's
-- concern rather than the floor's.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917044000','20260917042941',null);

-- Whether a later observation of one provider email may settle against the
-- inbound message an earlier observation already recorded for it.
--
-- The provider's email id is corroboration, never authority: it may not let a
-- different owner adopt somebody else's reply. So the owner is read from the
-- immutable observation that wrote the existing reply, and compared with the
-- incoming observation's. A matched reply needs the same enrollment. An
-- ownerless one needs the same ownerless identity: no enrollment on either,
-- the same receiving mailbox and the same sender. A matched observation never
-- settles against an unmatched message or the reverse, because that is a
-- disagreement about who the reply belongs to.
--
-- Webhook and poll observations of one email carry different evidence keys
-- (the webhook's `timestamp` and lead step against the email's own
-- `timestamp_email` and step), so the same email routinely arrives twice under
-- two observations. This is what lets the second one settle.
create function private.reply_observation_owns_message(
  p_observation_id uuid,
  p_message_id uuid,
  p_sender_address text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from app.sending_observations as incoming
    join app.messages as message
      on message.id = p_message_id
     and message.provider_connection_id = incoming.provider_connection_id
     and message.channel = 'email'
     and message.direction = 'inbound'
    join app.replies as reply on reply.message_id = message.id
    join app.sending_observations as original
      on original.id = reply.sending_observation_id
     and original.provider_connection_id = incoming.provider_connection_id
     and original.kind = incoming.kind
    where incoming.id = p_observation_id
      and incoming.provider_resource_type = 'email'
      and original.provider_resource_type = 'email'
      and original.provider_resource_id = incoming.provider_resource_id
      and message.external_message_id = incoming.provider_resource_id
      and (
        (incoming.kind = 'reply'
          and incoming.sequence_enrollment_id is not null
          and original.sequence_enrollment_id = incoming.sequence_enrollment_id)
        or (incoming.kind = 'unattributed_inbound'
          and incoming.sequence_enrollment_id is null
          and original.sequence_enrollment_id is null
          and original.observed_mailbox_address
            is not distinct from incoming.observed_mailbox_address
          and (
            select participant.address_snapshot
            from app.message_participants as participant
            where participant.message_id = message.id
              and participant.role = 'from'
            order by participant.ordinal
            limit 1
          ) is not distinct from
            nullif(pg_catalog.lower(pg_catalog.btrim(p_sender_address)), ''))
      )
  )
$function$;

-- A body for an inbound reply that was recorded without one.
--
-- Instantly's observed `reply_received` webhook carries no body; the history
-- poll reads the same email with one. The body lands on the message that
-- already exists, where bodies already live, and nowhere else: subject, thread
-- evidence, the reply, its handoff and its outbox event are untouched, and no
-- observation row is written, because the observation that carried the body is
-- recorded by `record_sending_observation` before this runs, exactly as any
-- other reply observation is.
--
-- The body must be the one that observation recorded. Its content digest is
-- recomputed from the supplied facts, either with this body or — for an
-- observation recorded without a body and redelivered with one under the same
-- evidence key — as the body-less form, so every fact except the body agrees
-- with what was recorded.
--
-- A message only ever gains a body. The same body again is `already_available`;
-- a different one is `content_conflict`: the first body stands, nothing is
-- overwritten, and one body-free audit row per message and observation records
-- the disagreement. A different owner is `owner_conflict`.
--
-- Serialised with record_reply and record_unattributed_inbound on the same
-- external-message advisory key. The observation row is locked first, as both
-- of those do, so the three never take the two locks in opposite orders.
--
-- The caller settles the observation's application marker; this never moves
-- it. It checks no inbound redaction state, because nothing redacts an
-- inbound message's body: the only redaction in this area is the webhook
-- inbox payload, which never reaches here.
create function private.record_reply_content(
  p_observation_id uuid,
  p_provider_connection_id uuid,
  p_external_message_id text,
  p_external_thread_id text,
  p_body_text text,
  p_subject text,
  p_reply_sender_address text,
  p_mailbox_address text,
  p_occurred_at timestamptz,
  p_address_differs boolean,
  p_correlation_id uuid)
returns table (outcome text, message_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  observation_row app.sending_observations;
  message_row app.messages;
  candidate_ids uuid[];
begin
  if p_observation_id is null
    or p_provider_connection_id is null
    or p_correlation_id is null
    or p_occurred_at is null
    or nullif(pg_catalog.btrim(p_external_message_id), '') is null
    or p_body_text is null
    or p_body_text !~ '[^[:space:]]'
    or pg_catalog.length(p_body_text) > 32768 then
    raise exception using errcode = '22023',
      message = 'Reply content input is invalid.';
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if observation_row.kind not in ('reply', 'unattributed_inbound')
    or observation_row.provider_connection_id <> p_provider_connection_id
    or observation_row.provider_resource_type is distinct from 'email'
    or observation_row.provider_resource_id is distinct from p_external_message_id
    or (observation_row.reply_content_sha256 is distinct from
        private.reply_observation_content_sha256(
          p_external_message_id, p_external_thread_id, p_body_text, false,
          p_subject, p_reply_sender_address, p_mailbox_address, p_occurred_at,
          p_address_differs)
      and observation_row.reply_content_sha256 is distinct from
        private.reply_observation_content_sha256(
          p_external_message_id, p_external_thread_id, '', true,
          p_subject, p_reply_sender_address, p_mailbox_address, p_occurred_at,
          p_address_differs)) then
    return query select 'observation_mismatch'::text, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-external-message:' || p_provider_connection_id::text ||
      ':email:' || p_external_message_id,
    0));

  select pg_catalog.array_agg(message.id order by message.id)
  into candidate_ids
  from app.messages as message
  where message.provider_connection_id = p_provider_connection_id
    and message.channel = 'email'
    and message.direction = 'inbound'
    and message.external_message_id = p_external_message_id;

  if candidate_ids is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if pg_catalog.cardinality(candidate_ids) <> 1 then
    return query select 'observation_mismatch'::text, null::uuid;
    return;
  end if;

  if not private.reply_observation_owns_message(
      p_observation_id, candidate_ids[1], p_reply_sender_address) then
    return query select 'owner_conflict'::text, null::uuid;
    return;
  end if;

  select * into message_row
  from app.messages as message
  where message.id = candidate_ids[1]
  -- No key update: a Triage reader holding a key-share lock on the message
  -- must not block, or deadlock with, a reply writer holding Person locks.
  for no key update;

  if message_row.content_availability = 'available' then
    if message_row.body_text = p_body_text then
      return query select 'already_available'::text, message_row.id;
      return;
    end if;
    -- Evidence, not a task. Webhook and poll bodies are normalised from
    -- different provider fields and may differ routinely, and a task would be
    -- raised again after every close by each re-read. One audit row per
    -- message and observation records that they disagreed.
    if not exists (
      select 1 from app.audit_events as audit
      where audit.resource_id = message_row.id
        and audit.action = 'sending.reply_content_conflict'
        and audit.after_json ->> 'observationId' = observation_row.id::text) then
      insert into app.audit_events (
        action, resource_type, resource_id, actor_kind,
        actor_provider_connection_id, correlation_id, after_json, occurred_at)
      values (
        'sending.reply_content_conflict', 'message', message_row.id,
        'provider'::app.actor_kind, p_provider_connection_id, p_correlation_id,
        pg_catalog.jsonb_build_object(
          'observationId', observation_row.id,
          'observationSource', observation_row.source,
          'bodyCharacters', pg_catalog.length(p_body_text)),
        pg_catalog.transaction_timestamp());
    end if;
    return query select 'content_conflict'::text, message_row.id;
    return;
  end if;

  -- Named on the side the check constraint closes: only `unavailable` may gain
  -- a body. An unrecognised future state is refused rather than overwritten.
  if message_row.content_availability is distinct from 'unavailable' then
    return query select 'observation_mismatch'::text, null::uuid;
    return;
  end if;

  update app.messages as message
  set body_text = p_body_text,
      content_availability = 'available'
  where message.id = message_row.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind,
    actor_provider_connection_id, correlation_id, after_json, occurred_at)
  values (
    'sending.reply_content_attached', 'message', message_row.id,
    'provider'::app.actor_kind, p_provider_connection_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'observationId', observation_row.id,
      'observationSource', observation_row.source,
      'bodyCharacters', pg_catalog.length(p_body_text)),
    pg_catalog.transaction_timestamp());

  return query select 'attached'::text, message_row.id;
end
$function$;

revoke all privileges on function
  private.reply_observation_owns_message(uuid,uuid,text),
  private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)
  to provena_worker;

comment on function private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid) is
  'Worker-only. Attaches the body a verified reply observation carried to the one inbound message already recorded for that provider email under the same owner, only while that message is unavailable. Same body replays as already_available; a different body is content_conflict, keeps the first body and writes one body-free conflict audit row per message and observation; a different owner is owner_conflict. Writes body_text, content_availability and one body-free audit row; never the subject, thread, reply, handoff, outbox or application marker.';

-- Both reply writers, in four places each.
--
-- 1. A body-less observation redelivered with a body under the same evidence
--    key (a poll that recorded the email before its body, then crashed or ran
--    out of time before reducing it) is reduced as recorded and then gains the
--    body, instead of being refused as a mismatch and the reply lost.
-- 2 and 4. That body is attached after the reply is written, or on replay of
--    the observation's own reply.
-- 3. The external-message fence. A second observation of an email already
--    recorded for the same owner settles as a duplicate of that message,
--    bringing its body if the message had none. It used to be refused as a
--    mismatch and stay pending forever, which on the history poll held the
--    whole page, so the inbound cursor never advanced. A different owner is
--    `owner_conflict`: distinct from `observation_mismatch`, because only a
--    contradiction about ownership is permanent, and only that may be settled
--    without reduction.
do $patch$
declare
  definition text;
  current_signature text;
  change record;
begin
  for change in select * from (values
    ($frag$private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)$frag$, 0, $frag$  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
$frag$,
     $frag$  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  late_body text;
begin
  -- A body-less observation whose same delivery now carries a body. The
  -- evidence key has no body, so the redelivery is this pending observation,
  -- and its recorded digest is the body-less form. Reduce it as recorded, then
  -- attach the body, instead of refusing the whole reply as a mismatch. The
  -- digest column is immutable, so reading it before any lock is safe.
  if p_external_message_id is not null
    and not coalesce(p_content_unavailable, true)
    and coalesce(p_body_text, '') ~ '[^[:space:]]'
    and exists (
      select 1 from app.sending_observations as observation
      where observation.id = p_observation_id
        and observation.reply_content_sha256 =
          private.reply_observation_content_sha256(
            p_external_message_id, p_external_thread_id, '', true, p_subject,
            p_reply_sender_address, p_mailbox_address, p_occurred_at,
            p_address_differs)) then
    late_body := p_body_text;
    p_body_text := '';
    p_content_unavailable := true;
  end if;
$frag$),
    ($frag$private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)$frag$, 1, $frag$  if existing_message_id is not null then
    return query
    select 'duplicate'::text,$frag$,
     $frag$  if existing_message_id is not null then
    if late_body is not null then
      perform 1 from private.record_reply_content(
        p_observation_id, enrollment_row.provider_connection_id,
        p_external_message_id, p_external_thread_id, late_body, p_subject,
        p_reply_sender_address, p_mailbox_address, p_occurred_at,
        p_address_differs, p_correlation_id);
    end if;
    return query
    select 'duplicate'::text,$frag$),
    ($frag$private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)$frag$, 2, $frag$    if existing_message_id is not null then
      return query select 'observation_mismatch'::text, null::uuid, null::text,
        null::uuid, null::integer, null::integer;
      return;
    end if;$frag$,
     $frag$    if existing_message_id is not null then
      if not private.reply_observation_owns_message(
          p_observation_id, existing_message_id, p_reply_sender_address) then
        return query select 'owner_conflict'::text, null::uuid, null::text,
          null::uuid, null::integer, null::integer;
        return;
      end if;
      -- The same email under a second evidence key, for the same owner. Its
      -- content was verified against its own observation above.
      if late_body is not null or (not coalesce(p_content_unavailable, true)
        and coalesce(p_body_text, '') ~ '[^[:space:]]') then
        perform 1 from private.record_reply_content(
          p_observation_id, enrollment_row.provider_connection_id,
          p_external_message_id, p_external_thread_id,
          coalesce(late_body, p_body_text), p_subject,
          p_reply_sender_address, p_mailbox_address, p_occurred_at,
          p_address_differs, p_correlation_id);
      end if;
      perform private.mark_sending_observation_applied(
        p_observation_id, pg_catalog.transaction_timestamp());
      return query select 'duplicate'::text, existing_message_id,
        (select handoff.state from app.reply_classification_handoffs as handoff
         where handoff.message_id = existing_message_id),
        null::uuid, null::integer, null::integer;
      return;
    end if;$frag$),
    ($frag$private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)$frag$, 3, $frag$  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, queued_count, held_count;$frag$,
     $frag$  if late_body is not null then
    perform 1 from private.record_reply_content(
      p_observation_id, enrollment_row.provider_connection_id,
      p_external_message_id, p_external_thread_id, late_body, p_subject,
      p_reply_sender_address, p_mailbox_address, p_occurred_at,
      p_address_differs, p_correlation_id);
  end if;
  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, queued_count, held_count;$frag$),
    ($frag$private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)$frag$, 0, $frag$  task_id uuid;
begin
$frag$,
     $frag$  task_id uuid;
  late_body text;
begin
  -- A body-less observation whose same delivery now carries a body. The
  -- evidence key has no body, so the redelivery is this pending observation,
  -- and its recorded digest is the body-less form. Reduce it as recorded, then
  -- attach the body, instead of refusing the whole reply as a mismatch. The
  -- digest column is immutable, so reading it before any lock is safe.
  if p_external_message_id is not null
    and not coalesce(p_content_unavailable, true)
    and coalesce(p_body_text, '') ~ '[^[:space:]]'
    and exists (
      select 1 from app.sending_observations as observation
      where observation.id = p_observation_id
        and observation.reply_content_sha256 =
          private.reply_observation_content_sha256(
            p_external_message_id, p_external_thread_id, '', true, p_subject,
            p_sender_address, p_mailbox_address, p_occurred_at,
            p_address_differs)) then
    late_body := p_body_text;
    p_body_text := '';
    p_content_unavailable := true;
  end if;
$frag$),
    ($frag$private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)$frag$, 1, $frag$  if existing_message_id is not null then
    return query select 'duplicate'::text, existing_message_id, handoff.state,$frag$,
     $frag$  if existing_message_id is not null then
    if late_body is not null then
      perform 1 from private.record_reply_content(
        p_observation_id, observation_row.provider_connection_id,
        p_external_message_id, p_external_thread_id, late_body, p_subject,
        p_sender_address, p_mailbox_address, p_occurred_at,
        p_address_differs, p_correlation_id);
    end if;
    return query select 'duplicate'::text, existing_message_id, handoff.state,$frag$),
    ($frag$private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)$frag$, 2, $frag$    if existing_message_id is not null then
      return query select 'observation_mismatch'::text, null::uuid, null::text,
        null::uuid, null::uuid;
      return;
    end if;$frag$,
     $frag$    if existing_message_id is not null then
      if not private.reply_observation_owns_message(
          p_observation_id, existing_message_id, p_sender_address) then
        return query select 'owner_conflict'::text, null::uuid, null::text,
          null::uuid, null::uuid;
        return;
      end if;
      -- The same email under a second evidence key, for the same owner. Its
      -- content was verified against its own observation above.
      if late_body is not null or (not coalesce(p_content_unavailable, true)
        and coalesce(p_body_text, '') ~ '[^[:space:]]') then
        perform 1 from private.record_reply_content(
          p_observation_id, observation_row.provider_connection_id,
          p_external_message_id, p_external_thread_id,
          coalesce(late_body, p_body_text), p_subject,
          p_sender_address, p_mailbox_address, p_occurred_at,
          p_address_differs, p_correlation_id);
      end if;
      perform private.mark_sending_observation_applied(
        p_observation_id, pg_catalog.transaction_timestamp());
      return query select 'duplicate'::text, existing_message_id,
        (select handoff.state from app.reply_classification_handoffs as handoff
         where handoff.message_id = existing_message_id),
        null::uuid, null::uuid;
      return;
    end if;$frag$),
    ($frag$private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)$frag$, 3, $frag$  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, task_id;$frag$,
     $frag$  if late_body is not null then
    perform 1 from private.record_reply_content(
      p_observation_id, observation_row.provider_connection_id,
      p_external_message_id, p_external_thread_id, late_body, p_subject,
      p_sender_address, p_mailbox_address, p_occurred_at,
      p_address_differs, p_correlation_id);
  end if;
  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, task_id;$frag$)
  ) as changes(signature, ordinal, old_fragment, new_fragment)
  order by signature, ordinal
  loop
    if current_signature is distinct from change.signature then
      if definition is not null then
        execute definition;
      end if;
      current_signature := change.signature;
      definition := pg_catalog.pg_get_functiondef(
        change.signature::pg_catalog.regprocedure);
    end if;
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, change.old_fragment, '')))
      / pg_catalog.length(change.old_fragment) <> 1 then
      raise exception 'reply writer fragment % is not unique in %',
        change.ordinal, change.signature;
    end if;
    definition := pg_catalog.replace(definition, change.old_fragment, change.new_fragment);
  end loop;
  execute definition;
end
$patch$;

reset search_path;
reset role;
commit;
