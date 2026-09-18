-- SND-T4 / PRO-248: a late reply body lands on the existing message, and a
-- second observation of one provider email settles instead of stalling.
--
-- Instantly's observed `reply_received` webhook carries no body, and its
-- evidence key differs from the history poll's for the same email. Before
-- 20260917044000 the poll's observation was refused as `observation_mismatch`
-- and the body never landed. A different owner is `owner_conflict`, kept apart
-- from a mismatch. Synthetic fixtures only; nothing is sent.
begin;
select plan(71);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.lr(n integer) returns uuid language sql immutable as $fn$
  select ('13900000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.lr(1));
set local role provena_migrator;
set local time zone 'UTC';

insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.lr(11), pg_temp.lr(1), 'late-reply-cpl@example.test', 'Late reply synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
  values (pg_temp.lr(20), 'Late Reply Company', 'late-reply-company', 'UTC', pg_temp.lr(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values (pg_temp.lr(30), 'instantly', 'global', 'global', 'Synthetic sending',
    'connected', now(), '{}', '{}', null, pg_temp.lr(11));

create temporary table lr_slot(
  slot integer primary key, enrollment_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on lr_slot to provena_worker;

-- One published candidate per slot, released into an enrollment through the
-- checked candidacy doors, as suite 49 builds them.
create function pg_temp.lr_slot(
  p_slot integer, p_person uuid, p_email text, p_local text)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.lr(20);
  rid uuid := pg_temp.lr(p_slot * 1000 + 1);
  cid uuid := pg_temp.lr(p_slot * 1000 + 2);
  vid uuid := pg_temp.lr(p_slot * 1000 + 3);
  bid uuid := pg_temp.lr(p_slot * 1000 + 4);
  mid uuid := pg_temp.lr(p_slot * 1000 + 5);
  did uuid := pg_temp.lr(p_slot * 1000 + 6);
  iid uuid := pg_temp.lr(p_slot * 1000 + 7);
  pcid uuid := pg_temp.lr(p_slot * 1000 + 8);
  eid uuid := pg_temp.lr(p_slot * 1000 + 9);
  ctid uuid := pg_temp.lr(p_slot * 1000 + 10);
  pmid uuid := pg_temp.lr(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, company, 'Late reply fixture ' || p_slot, 'active', 'UTC', pg_temp.lr(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, company, rid, pg_temp.lr(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, company, 1, 1, pg_temp.lr(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Late reply person ' || p_slot);
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, p_person, 'personal', p_email, private.normalize_email(p_email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, p_person, 'system', null, null, null, null,
    'late_reply_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.lr(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.lr(11), 'late-reply-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.lr(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, company, rid, 'late-reply-' || p_slot || '.example', pg_temp.lr(11), pg_temp.lr(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, company, p_local, p_local || '@late-reply-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.lr(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.lr(30), 'campaign', 'provider_campaign', pcid,
      'late-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, company, iid, pg_temp.lr(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.lr(30), company, iid, now() - interval '90 minutes',
      'late-reply-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(p_email), p_person, pcid, eid,
      now() - interval '90 minutes');

  insert into lr_slot values (
    p_slot, eid, pcid, private.normalize_email(p_email),
    p_local || '@late-reply-' || p_slot || '.example');
end
$fn$;

select pg_temp.lr_slot(1, pg_temp.lr(9001), 'late.one@example.test', 'alex');
select pg_temp.lr_slot(2, pg_temp.lr(9002), 'late.two@example.test', 'jamie');
select pg_temp.lr_slot(3, pg_temp.lr(9003), 'late.three@example.test', 'robin');
select pg_temp.lr_slot(4, pg_temp.lr(9004), 'late.four@example.test', 'casey');
set constraints all immediate;
set constraints all deferred;

-- Webhook deliveries, so webhook-sourced observations name real inbox rows.
create temporary table lr_inbox(label text primary key, inbox_row uuid) on commit drop;
grant select on lr_inbox to provena_worker;
create function pg_temp.lr_inbox(p_label text, p_n integer) returns void
language plpgsql as $fn$
declare
  key_id uuid;
begin
  insert into app.webhook_dedupe_keys(
    provider_connection_id, event_type, payload_sha256, dedupe_key, expires_at)
  values (pg_temp.lr(30), 'reply_received', pg_temp.sha('payload-' || p_label),
    pg_temp.sha('delivery-' || p_label), now() + interval '7 days')
  returning id into key_id;
  insert into app.webhook_inbox(
    id, provider_connection_id, provider, webhook_dedupe_key_id, event_type,
    payload_json, payload_sha256, signature_verified_at, received_at,
    next_attempt_at, retention_expires_at, correlation_id)
  values (pg_temp.lr(p_n), pg_temp.lr(30), 'instantly', key_id, 'reply_received',
    '{"event_type":"reply_received"}'::jsonb, pg_temp.sha('payload-' || p_label),
    now(), now(), now(), now() + interval '30 days', pg_temp.lr(900));
  insert into lr_inbox values (p_label, pg_temp.lr(p_n));
end
$fn$;
select pg_temp.lr_inbox('webhook-a', 700);
select pg_temp.lr_inbox('webhook-d', 701);
select pg_temp.lr_inbox('webhook-u', 702);

create temporary table lr_at(label text primary key, value timestamptz) on commit drop;
grant select on lr_at to provena_worker;
insert into lr_at values
  ('webhook', date_trunc('second', now()) - interval '10 minutes'),
  ('poll', date_trunc('second', now()) - interval '11 minutes' + interval '5 seconds');

create temporary table lr_result(label text primary key, outcome text,
  observation_id uuid, message_id uuid) on commit drop;
grant select, insert, update on lr_result to provena_worker;
create temporary table lr_baseline(label text primary key, value integer) on commit drop;
insert into lr_baseline
select 'tasks', pg_catalog.count(*)::integer from app.operator_tasks;

-- One reply observation and its reduction, as the worker performs them.
create function pg_temp.lr_reply(
  p_label text, p_slot integer, p_source text, p_inbox text, p_email_id text,
  p_at text, p_evidence text, p_body text, p_step integer)
returns void language plpgsql as $fn$
declare
  slot_row lr_slot;
  observed record;
  reduced record;
  inbox uuid := (select inbox_row from lr_inbox where label = p_inbox);
  occurred timestamptz := (select value from lr_at where label = p_at);
begin
  select * into slot_row from lr_slot where slot = p_slot;
  select * into observed
  from private.record_sending_observation(
    pg_temp.lr(30), 'reply', p_source, inbox, 'email', p_email_id,
    occurred, occurred, pg_temp.sha(p_evidence), slot_row.enrollment_id, null,
    pg_temp.lr(900), p_step, 'late-campaign-' || p_slot, slot_row.mailbox_address,
    slot_row.lead_email, null, p_email_id, 'thread-' || p_email_id,
    coalesce(p_body, ''), p_body is null, 'Re: Synthetic subject',
    slot_row.lead_email, false);
  select * into reduced
  from private.record_reply(
    slot_row.enrollment_id, observed.observation_id, pg_temp.lr(30),
    slot_row.provider_campaign_id, slot_row.lead_email, slot_row.mailbox_address,
    null, p_email_id, 'thread-' || p_email_id, coalesce(p_body, ''),
    p_body is null, 'Re: Synthetic subject', occurred, false, inbox,
    pg_temp.lr(900), slot_row.lead_email);
  insert into lr_result values (
    p_label, reduced.outcome, observed.observation_id, reduced.message_id);
end
$fn$;
grant execute on function pg_temp.lr_reply(text,integer,text,text,text,text,text,text,integer) to provena_worker;

create function pg_temp.lr_content(
  p_observation uuid, p_slot integer, p_email_id text, p_at text, p_body text,
  p_subject text default 'Re: Synthetic subject')
returns table (outcome text, message_id uuid) language plpgsql as $fn$
begin
  -- plpgsql, so the suite still loads, and reports, against a database without
  -- the command.
  return query
  select attached.outcome, attached.message_id
  from lr_slot as slot_row,
    private.record_reply_content(
      p_observation, pg_temp.lr(30), p_email_id, 'thread-' || p_email_id,
      p_body, p_subject, slot_row.lead_email, slot_row.mailbox_address,
      (select value from lr_at where label = p_at), false, pg_temp.lr(900)) as attached
  where slot_row.slot = p_slot;
end
$fn$;
grant execute on function pg_temp.lr_content(uuid,integer,text,text,text,text) to provena_worker;

create function pg_temp.lr_counts(p_email_id text) returns text
language sql as $fn$
  select pg_catalog.concat_ws(':',
    (select pg_catalog.count(*) from app.messages
     where external_message_id = p_email_id and direction = 'inbound'),
    (select pg_catalog.count(*) from app.replies as reply
     join app.messages as message on message.id = reply.message_id
     where message.external_message_id = p_email_id),
    (select pg_catalog.count(*) from app.reply_classification_handoffs as handoff
     join app.messages as message on message.id = handoff.message_id
     where message.external_message_id = p_email_id),
    (select pg_catalog.count(*) from app.outbox_events as event
     join app.messages as message on message.id = event.aggregate_id
     where message.external_message_id = p_email_id
       and event.event_type = 'provena/reply.classify.requested.v1'))
$fn$;
grant execute on function pg_temp.lr_counts(text) to provena_worker;

-- ---------------------------------------------------------------------------
-- PRO-248: the webhook records the reply without a body; the poll reads the
-- same email with one, under a different evidence key.
-- ---------------------------------------------------------------------------

set local role provena_worker;
select pg_temp.lr_reply('webhook-a', 1, 'webhook', 'webhook-a', 'email-late-1',
  'webhook', 'webhook-key-a', null, 1);
set local role provena_migrator;

select is((select outcome from lr_result where label = 'webhook-a'), 'recorded',
  'the body-less webhook reply is recorded');
select is(
  (select body_text || '|' || content_availability from app.messages
   where id = (select message_id from lr_result where label = 'webhook-a')),
  '|unavailable',
  'the webhook reply is stored as unavailable content with no body text');

insert into lr_baseline
select 'audits', pg_catalog.count(*)::integer from app.audit_events
where action = 'sending.reply_content_attached';

set local role provena_worker;
select pg_temp.lr_reply('poll-b', 1, 'reconcile', 'none', 'email-late-1',
  'poll', 'poll-key-b', 'Yes, happy to talk next week.', null);
set local role provena_migrator;

select isnt(
  (select evidence_sha256 from app.sending_observations
   where id = (select observation_id from lr_result where label = 'poll-b')),
  (select evidence_sha256 from app.sending_observations
   where id = (select observation_id from lr_result where label = 'webhook-a')),
  'the poll observation is a second, separately keyed observation of the same email');
select is((select outcome from lr_result where label = 'poll-b'), 'duplicate',
  'the poll observation settles as a duplicate instead of an observation mismatch');
select is(
  (select message_id from lr_result where label = 'poll-b'),
  (select message_id from lr_result where label = 'webhook-a'),
  'the duplicate names the message the webhook recorded');
select is(
  (select body_text from app.messages
   where id = (select message_id from lr_result where label = 'webhook-a')),
  'Yes, happy to talk next week.',
  'the late body lands on the existing message');
select is(
  (select content_availability from app.messages
   where id = (select message_id from lr_result where label = 'webhook-a')),
  'available',
  'the existing message becomes available');
select is(pg_temp.lr_counts('email-late-1'), '1:1:1:1',
  'exactly one message, reply, handoff and classification event exist for the email');
select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from lr_result where label = 'poll-b')),
  'applied',
  'the poll observation is applied, so the history page it came from can commit');
select is(
  (select subject || '|' || coalesce(external_thread_id_evidence, '')
   from app.messages as message
   join app.replies as reply on reply.message_id = message.id
   where message.id = (select message_id from lr_result where label = 'webhook-a')),
  'Re: Synthetic subject|thread-email-late-1',
  'subject and thread evidence are untouched');
select is(
  (select reply.sending_observation_id from app.replies as reply
   where reply.message_id = (select message_id from lr_result where label = 'webhook-a')),
  (select observation_id from lr_result where label = 'webhook-a'),
  'the reply still names the observation that first recorded it');
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
   where action = 'sending.reply_content_attached'
     and resource_id = (select message_id from lr_result where label = 'webhook-a')),
  1,
  'attaching the body writes one audit row');
select is(
  (select after_json from app.audit_events
   where action = 'sending.reply_content_attached'
     and resource_id = (select message_id from lr_result where label = 'webhook-a')),
  pg_catalog.jsonb_build_object(
    'observationId', (select observation_id from lr_result where label = 'poll-b'),
    'observationSource', 'reconcile',
    'bodyCharacters', 29),
  'the audit row names the observation and the body length, never the body');
select is(
  (select actor_kind::text || ':' || actor_provider_connection_id::text
   from app.audit_events
   where action = 'sending.reply_content_attached'
     and resource_id = (select message_id from lr_result where label = 'webhook-a')),
  'provider:' || pg_temp.lr(30)::text,
  'the attachment is attributed to the provider connection');
select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from lr_slot where slot = 1)),
  'replied',
  'the reply''s stop half ran once, from the webhook observation');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from lr_slot where slot = 1)),
  1,
  'the second observation queued no second stop');

-- ---------------------------------------------------------------------------
-- Replay and conflict never overwrite.
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into lr_result
select 'poll-b-replay', reduced.outcome, null, reduced.message_id
from lr_slot as slot_row,
  private.record_reply(
    slot_row.enrollment_id, (select observation_id from lr_result where label = 'poll-b'),
    pg_temp.lr(30), slot_row.provider_campaign_id, slot_row.lead_email,
    slot_row.mailbox_address, null, 'email-late-1', 'thread-email-late-1',
    'Yes, happy to talk next week.', false, 'Re: Synthetic subject',
    (select value from lr_at where label = 'poll'), false, null, pg_temp.lr(900),
    slot_row.lead_email) as reduced
where slot_row.slot = 1;
insert into lr_result
select 'direct-replay', attached.outcome, null, attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'poll-b'),
  1, 'email-late-1', 'poll', 'Yes, happy to talk next week.') as attached;
select pg_temp.lr_reply('poll-c', 1, 'reconcile', 'none', 'email-late-1',
  'poll', 'poll-key-c', 'A different body for the same email.', 2);
insert into lr_result
select 'direct-conflict', attached.outcome,
  (select observation_id from lr_result where label = 'poll-c'), attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'poll-c'),
  1, 'email-late-1', 'poll', 'A different body for the same email.') as attached;
set local role provena_migrator;

select is((select outcome from lr_result where label = 'poll-b-replay'), 'duplicate',
  'replaying the poll observation is still a duplicate');
select is((select outcome from lr_result where label = 'direct-replay'), 'already_available',
  'the same body again is already available');
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
   where action = 'sending.reply_content_attached') -
    (select value from lr_baseline where label = 'audits'),
  1,
  'no replay writes a second audit row');
select is((select outcome from lr_result where label = 'poll-c'), 'duplicate',
  'a third observation with a different body still settles against the same message');
select is((select outcome from lr_result where label = 'direct-conflict'), 'content_conflict',
  'a different body for an available message is a content conflict');
select is(
  (select body_text from app.messages
   where id = (select message_id from lr_result where label = 'webhook-a')),
  'Yes, happy to talk next week.',
  'a conflicting body never overwrites the one already stored');
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
   where action = 'sending.reply_content_conflict'
     and resource_id = (select message_id from lr_result where label = 'webhook-a')),
  1,
  'the conflict is recorded once per observation as a body-free audit row, not a task');
select is(pg_temp.lr_counts('email-late-1'), '1:1:1:1',
  'replay and conflict leave exactly one message, reply, handoff and event');

-- ---------------------------------------------------------------------------
-- The same delivery redelivered with a body under its own evidence key.
-- ---------------------------------------------------------------------------

set local role provena_worker;
select pg_temp.lr_reply('webhook-d', 2, 'webhook', 'webhook-d', 'email-late-2',
  'webhook', 'webhook-key-d', null, 1);
insert into lr_result
select 'redelivery-wrong-subject', attached.outcome, null, attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'webhook-d'),
  2, 'email-late-2', 'webhook', 'Sounds good.', 'Re: A different subject') as attached;
insert into lr_result
select 'redelivery-wrong-time', attached.outcome, null, attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'webhook-d'),
  2, 'email-late-2', 'poll', 'Sounds good.') as attached;
set local role provena_migrator;

select is((select outcome from lr_result where label = 'redelivery-wrong-subject'),
  'observation_mismatch',
  'a redelivery whose facts other than the body disagree with the observation is refused');
select is((select outcome from lr_result where label = 'redelivery-wrong-time'),
  'observation_mismatch',
  'a redelivery with a different occurrence time is refused');
select is(
  (select content_availability from app.messages
   where id = (select message_id from lr_result where label = 'webhook-d')),
  'unavailable',
  'a refused redelivery writes nothing');

set local role provena_worker;
insert into lr_result
select 'redelivery', attached.outcome, null, attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'webhook-d'),
  2, 'email-late-2', 'webhook', 'Sounds good.') as attached;
set local role provena_migrator;

select is((select outcome from lr_result where label = 'redelivery'), 'attached',
  'the same observation redelivered with a body attaches it');
select is(
  (select body_text || '|' || content_availability from app.messages
   where id = (select message_id from lr_result where label = 'webhook-d')),
  'Sounds good.|available',
  'the redelivered body lands on the existing message');
select is(
  (select message_id from lr_result where label = 'redelivery'),
  (select message_id from lr_result where label = 'webhook-d'),
  'and names that message');

-- ---------------------------------------------------------------------------
-- A different owner is an owner conflict.
-- ---------------------------------------------------------------------------

set local role provena_worker;
select pg_temp.lr_reply('other-enrollment', 3, 'reconcile', 'none', 'email-late-2',
  'poll', 'other-enrollment-key', 'Not for this enrollment.', null);
insert into lr_result
select 'other-enrollment-direct', attached.outcome, null, attached.message_id
from pg_temp.lr_content((select observation_id from lr_result where label = 'other-enrollment'),
  3, 'email-late-2', 'poll', 'Not for this enrollment.') as attached;
set local role provena_migrator;

select is((select outcome from lr_result where label = 'other-enrollment'),
  'owner_conflict',
  'an observation for a different enrollment cannot adopt another enrollment''s message');
select is((select outcome from lr_result where label = 'other-enrollment-direct'),
  'owner_conflict',
  'nor can it attach a body to that message directly');
select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from lr_result where label = 'other-enrollment')),
  'pending',
  'the mismatched observation is not applied');
select is(
  (select body_text from app.messages
   where id = (select message_id from lr_result where label = 'webhook-d')),
  'Sounds good.',
  'the other enrollment''s body was not written');
select is(pg_temp.lr_counts('email-late-2'), '1:1:1:1',
  'the mismatch wrote no second message, reply, handoff or event');
select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from lr_slot where slot = 3)),
  'active',
  'the mismatched enrollment was not stopped');

-- ---------------------------------------------------------------------------
-- The ownerless path.
-- ---------------------------------------------------------------------------

create function pg_temp.lr_unmatched(
  p_label text, p_source text, p_inbox text, p_at text, p_evidence text,
  p_body text, p_sender text, p_email_id text default 'email-late-u')
returns void language plpgsql as $fn$
declare
  observed record;
  reduced record;
  occurred timestamptz := (select value from lr_at where label = p_at);
begin
  select * into observed
  from private.record_sending_observation(
    pg_temp.lr(30), 'unattributed_inbound', p_source,
    (select inbox_row from lr_inbox where label = p_inbox), 'email', p_email_id,
    occurred, occurred, pg_temp.sha(p_evidence), null, null, pg_temp.lr(900),
    null, null, 'robin@late-reply-3.example', null, null,
    p_email_id, 'thread-' || p_email_id, coalesce(p_body, ''), p_body is null,
    'Re: unknown', p_sender, false);
  select * into reduced
  from private.record_unattributed_inbound(
    observed.observation_id, p_email_id, 'thread-' || p_email_id,
    coalesce(p_body, ''), p_body is null, 'Re: unknown', p_sender,
    'robin@late-reply-3.example', occurred, pg_temp.lr(900), false);
  insert into lr_result values (
    p_label, reduced.outcome, observed.observation_id, reduced.message_id);
end
$fn$;
grant execute on function pg_temp.lr_unmatched(text,text,text,text,text,text,text,text) to provena_worker;

set local role provena_worker;
select pg_temp.lr_unmatched('unmatched-webhook', 'webhook', 'webhook-u', 'webhook',
  'unmatched-webhook-key', null, 'stranger@example.test');
set local role provena_migrator;
insert into lr_baseline
select 'unmatched-tasks', pg_catalog.count(*)::integer from app.operator_tasks
where dedupe_key like 'sending_unattributed_inbound:%';
set local role provena_worker;
select pg_temp.lr_unmatched('unmatched-poll', 'reconcile', 'none', 'poll',
  'unmatched-poll-key', 'Who is this, and how did you find me?', 'Stranger@Example.test');
select pg_temp.lr_unmatched('unmatched-other-sender', 'reconcile', 'none', 'poll',
  'unmatched-other-sender-key', 'Who is this, and how did you find me?',
  'someone.else@example.test');
select pg_temp.lr_unmatched('unmatched-on-matched', 'reconcile', 'none', 'poll',
  'unmatched-on-matched-key', 'Not ownerless.', 'late.one@example.test', 'email-late-1');
set local role provena_migrator;

select is((select outcome from lr_result where label = 'unmatched-webhook'), 'recorded',
  'the body-less ownerless reply is recorded');
select is((select outcome from lr_result where label = 'unmatched-poll'), 'duplicate',
  'the ownerless poll observation of the same email settles as a duplicate');
select is(
  (select body_text || '|' || content_availability from app.messages
   where id = (select message_id from lr_result where label = 'unmatched-webhook')),
  'Who is this, and how did you find me?|available',
  'the late body lands on the ownerless message');
select is(pg_temp.lr_counts('email-late-u'), '1:1:1:1',
  'exactly one ownerless message, reply, handoff and event exist for the email');
select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from lr_result where label = 'unmatched-poll')),
  'applied',
  'the ownerless poll observation is applied');
select is(
  (select pg_catalog.count(*)::integer from app.operator_tasks
   where dedupe_key like 'sending_unattributed_inbound:%') -
    (select value from lr_baseline where label = 'unmatched-tasks'),
  0,
  'settling the second observation raises no second unattributed-inbound task');
select is((select outcome from lr_result where label = 'unmatched-other-sender'),
  'owner_conflict',
  'a different sender is a different ownerless identity and is still a mismatch');
select is((select outcome from lr_result where label = 'unmatched-on-matched'),
  'owner_conflict',
  'an ownerless observation cannot settle against a matched reply');
select is(pg_temp.lr_counts('email-late-1'), '1:1:1:1',
  'and it writes nothing onto the matched email');

-- ---------------------------------------------------------------------------
-- A poll recorded the email without its body and stopped before reducing it;
-- the next read carries the body under the same evidence key.
-- ---------------------------------------------------------------------------

create function pg_temp.lr_bodyless(
  p_kind text, p_slot integer, p_email_id text, p_evidence text, p_sender text)
returns uuid language plpgsql as $fn$
declare
  slot_row lr_slot;
  observed record;
begin
  select * into slot_row from lr_slot where slot = p_slot;
  select * into observed
  from private.record_sending_observation(
    pg_temp.lr(30), p_kind, 'reconcile', null, 'email', p_email_id,
    (select value from lr_at where label = 'poll'),
    (select value from lr_at where label = 'poll'),
    pg_temp.sha(p_evidence),
    case when p_kind = 'reply' then slot_row.enrollment_id end, null,
    pg_temp.lr(900), null,
    case when p_kind = 'reply' then 'late-campaign-' || p_slot end,
    case when p_kind = 'reply' then slot_row.mailbox_address
      else 'robin@late-reply-3.example' end,
    case when p_kind = 'reply' then slot_row.lead_email end, null,
    p_email_id, 'thread-' || p_email_id, '', true,
    case when p_kind = 'reply' then 'Re: Synthetic subject' else 'Re: unknown' end,
    p_sender, false);
  return observed.observation_id;
end
$fn$;
grant execute on function pg_temp.lr_bodyless(text,integer,text,text,text) to provena_worker;

set local role provena_worker;
insert into lr_result
select 'pending-bodyless', 'observed',
  pg_temp.lr_bodyless('reply', 4, 'email-late-4', 'pending-key', 'late.four@example.test'), null;
select pg_temp.lr_reply('pending-with-body', 4, 'reconcile', 'none', 'email-late-4',
  'poll', 'pending-key', 'Count me in.', null);
insert into lr_result
select 'pending-wrong-subject', reduced.outcome, null, reduced.message_id
from lr_slot as slot_row,
  private.record_reply(
    slot_row.enrollment_id,
    pg_temp.lr_bodyless('reply', 4, 'email-late-5', 'pending-subject-key', 'late.four@example.test'),
    pg_temp.lr(30), slot_row.provider_campaign_id, slot_row.lead_email,
    slot_row.mailbox_address, null, 'email-late-5', 'thread-email-late-5',
    'A body.', false, 'Re: A different subject',
    (select value from lr_at where label = 'poll'), false, null, pg_temp.lr(900),
    slot_row.lead_email) as reduced
where slot_row.slot = 4;
select pg_temp.lr_bodyless('unattributed_inbound', 3, 'email-late-u2',
  'pending-unmatched-key', 'pending.stranger@example.test');
select pg_temp.lr_unmatched('pending-unmatched', 'reconcile', 'none', 'poll',
  'pending-unmatched-key', 'Who gave you my address?', 'pending.stranger@example.test',
  'email-late-u2');
set local role provena_migrator;

select is((select outcome from lr_result where label = 'pending-with-body'), 'recorded',
  'the pending observation redelivered with a body is recorded, not refused');
select is(
  (select observation_id from lr_result where label = 'pending-with-body'),
  (select observation_id from lr_result where label = 'pending-bodyless'),
  'it is the same observation, deduplicated on its evidence key');
select is(
  (select body_text || '|' || content_availability from app.messages
   where id = (select message_id from lr_result where label = 'pending-with-body')),
  'Count me in.|available',
  'the reply is stored with the body the redelivery carried');
select is(pg_temp.lr_counts('email-late-4'), '1:1:1:1',
  'exactly one message, reply, handoff and classification event exist');
select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from lr_slot where slot = 4)),
  'replied',
  'the reply''s stop half ran');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from lr_slot where slot = 4)),
  1,
  'and queued exactly one stop');
select is(
  (select pg_catalog.count(*)::integer from app.audit_events
   where action = 'sending.reply_content_attached'
     and resource_id = (select message_id from lr_result where label = 'pending-with-body')),
  1,
  'the body is attached through the audited command');
select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from lr_result where label = 'pending-with-body')),
  'applied',
  'the observation is applied');
select is((select outcome from lr_result where label = 'pending-wrong-subject'),
  'observation_mismatch',
  'a redelivery whose facts other than the body differ is still a mismatch');
select is((select outcome from lr_result where label = 'pending-unmatched'), 'recorded',
  'a pending ownerless observation redelivered with a body is recorded');
select is(
  (select body_text || '|' || content_availability from app.messages
   where id = (select message_id from lr_result where label = 'pending-unmatched')),
  'Who gave you my address?|available',
  'with its body');
select is(pg_temp.lr_counts('email-late-u2'), '1:1:1:1',
  'and exactly one ownerless message, reply, handoff and event');

-- ---------------------------------------------------------------------------
-- Refusals and scope.
-- ---------------------------------------------------------------------------

set local role provena_worker;
select throws_ok(
  pg_catalog.format(
    'select * from private.record_reply_content(%L, %L, %L, null, %L, null, null, null, now(), false, %L)',
    (select observation_id from lr_result where label = 'webhook-d'), pg_temp.lr(30),
    'email-late-2', '', pg_temp.lr(900)),
  '22023', 'Reply content input is invalid.',
  'an empty body is refused');
select throws_ok(
  pg_catalog.format(
    'select * from private.record_reply_content(%L, %L, %L, null, %L, null, null, null, now(), false, %L)',
    (select observation_id from lr_result where label = 'webhook-d'), pg_temp.lr(30),
    'email-late-2', E' \n\t ', pg_temp.lr(900)),
  '22023', 'Reply content input is invalid.',
  'a whitespace-only body is refused');
select throws_ok(
  pg_catalog.format(
    'select * from private.record_reply_content(%L, %L, null, null, %L, null, null, null, now(), false, %L)',
    (select observation_id from lr_result where label = 'webhook-d'), pg_temp.lr(30),
    'A body', pg_temp.lr(900)),
  '22023', 'Reply content input is invalid.',
  'a body with no provider email id is refused');
select throws_ok(
  pg_catalog.format(
    'select * from private.record_reply_content(%L, %L, %L, null, %L, null, null, null, now(), false, %L)',
    (select observation_id from lr_result where label = 'webhook-d'), pg_temp.lr(30),
    'email-late-2', pg_catalog.repeat('x', 32769), pg_temp.lr(900)),
  '22023', 'Reply content input is invalid.',
  'a body longer than the normalized maximum is refused');
select is(
  (select outcome from private.record_reply_content(
    pg_temp.lr(999), pg_temp.lr(30), 'email-late-2', null, 'A body', null, null,
    null, now(), false, pg_temp.lr(900))),
  'not_found',
  'an unknown observation is not found');
select is(
  (select outcome from private.record_reply_content(
    (select observation_id from lr_result where label = 'webhook-d'), pg_temp.lr(31),
    'email-late-2', 'thread-email-late-2', 'Sounds good.', 'Re: Synthetic subject',
    'late.two@example.test', 'jamie@late-reply-2.example',
    (select value from lr_at where label = 'webhook'), false, pg_temp.lr(900))),
  'observation_mismatch',
  'another connection cannot name the observation');
select is(
  (select outcome from pg_temp.lr_content(
    (select observation_id from lr_result where label = 'poll-b'),
    1, 'email-late-1', 'poll', 'Yes, happy to talk next week.')),
  'already_available',
  'the direct command stays idempotent for an already available message');
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.operator_tasks) -
    (select value from lr_baseline where label = 'tasks'),
  2,
  'only the two ownerless replies raised operator tasks; a content conflict raises none');

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)',
    'execute'),
  'the worker may attach reply content');
select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)',
    'execute'),
  'the web role may not attach reply content');
select ok(
  not pg_catalog.has_function_privilege('anon',
    'private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)',
    'execute'),
  'anon may not attach reply content');
select ok(
  not pg_catalog.has_function_privilege('authenticated',
    'private.record_reply_content(uuid,uuid,text,text,text,text,text,text,timestamptz,boolean,uuid)',
    'execute'),
  'authenticated may not attach reply content');
select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.reply_observation_owns_message(uuid,uuid,text)', 'execute'),
  'the ownership predicate is internal to the reply writers');
select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.reply_observation_owns_message(uuid,uuid,text)', 'execute'),
  'and no web caller reaches it');

select * from finish();
rollback;
