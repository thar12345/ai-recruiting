-- SLK-03, part 2: delivering a Triage submission to the Company's Slack
-- channel, as migration 20260923010000 stores it.
--
-- Synthetic fixtures only. Nothing here contacts a provider: the claim, the
-- settlement and the transcript record are what the worker would write
-- after it did. Submissions are made by `submit_from_triage` over the same
-- Sending and Triage fixtures suite 141 builds; the channel is created by
-- the SLK-03 commands suite 170 covers.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Role Brain version and its approval pointer (the generation worker);
-- - a Person, contact method, profile snapshot, published membership and
--   enrollment (the sourcing and release lanes);
-- - a sent sequence step's outbound message with its from-participant
--   (Sending's send confirmation);
-- - an elapsed posting lease (time passing).
begin;
select plan(41);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('17100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'delivery-cpl-one@example.test', 'Delivery synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'delivery-cpl-two@example.test', 'Delivery second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'delivery-cpl-revoked@example.test', 'Delivery revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Delivery Company A', 'slack-delivery-company-a', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, company_id uuid, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
grant select, insert on tm to provena_web, provena_worker;
create temporary table tk(label text primary key, id uuid, n bigint) on commit drop;
grant select, insert, update on tk to provena_web, provena_worker;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;

create function pg_temp.m(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select message_id from tm where label = p_label); end $fn$;
create function pg_temp.k(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select id from tk where label = p_label); end $fn$;
create function pg_temp.kn(p_label text) returns bigint language plpgsql stable as $fn$
begin return (select n from tk where label = p_label); end $fn$;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create function pg_temp.dv(p_label text, p_key text) returns text language plpgsql stable as $fn$
begin return (select doc ->> p_key from tr where label = p_label); end $fn$;
create function pg_temp.du(p_label text, p_key text) returns uuid language plpgsql stable as $fn$
begin return (select (doc ->> p_key)::uuid from tr where label = p_label); end $fn$;
create function pg_temp.keep(p_label text, p_id uuid, p_n bigint) returns void
language plpgsql as $fn$
begin
  insert into tk(label, id, n) values (p_label, p_id, p_n)
  on conflict (label) do update set id = excluded.id, n = excluded.n;
end $fn$;
create function pg_temp.conv(p_message uuid) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from app.messages where id = p_message); end $fn$;
create function pg_temp.keep_thread(p_label text, p_conversation uuid) returns void
language plpgsql as $fn$
begin
  perform pg_temp.keep(p_label, conversation.id, conversation.triage_lock_version)
  from app.conversations as conversation where conversation.id = p_conversation;
end $fn$;
create function pg_temp.s(p_slot integer, p_column text) returns uuid language plpgsql stable as $fn$
declare found_value uuid;
begin
  execute pg_catalog.format('select %I from ts where slot = $1', p_column) into found_value using p_slot;
  return found_value;
end $fn$;
create function pg_temp.sub(p_label text) returns app.submissions language plpgsql stable as $fn$
declare found_row app.submissions;
begin
  select * into found_row from app.submissions where id = pg_temp.k(p_label);
  return found_row;
end $fn$;
create function pg_temp.delivery_events(p_submission uuid) returns integer language plpgsql stable as $fn$
begin
  return (select pg_catalog.count(*)::integer from app.outbox_events
    where event_type = 'provena/submission.delivery.requested.v1' and aggregate_id = p_submission);
end $fn$;

create function pg_temp.slot(p_slot integer)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.d' || p_slot || '@example.test';
  local_part text := 'deliverer' || p_slot;
  domain_name text := 'slack-delivery-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(p_slot * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  brain_id uuid := pg_temp.tid(p_slot * 1000 + 20);
  version_id uuid := pg_temp.tid(p_slot * 1000 + 21);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, company, 'Delivery fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (person, 'Delivery person ' || p_slot);
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, person, 'personal', email, private.normalize_email(email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'slack-delivery-fixture-' || p_slot,
      now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, company, rid, domain_name, pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'slack-delivery-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, company, iid, pg_temp.tid(30), pmid);
  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
      pg_temp.tid(30), company, iid, now() - interval '90 minutes',
      'slack-delivery-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into app.role_brains(id, role_id) values (brain_id, rid);
  insert into app.role_brain_versions(
    id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (version_id, brain_id, 1, 'human_edit', 1, 'delivery-fixture-checksum', '{}', pg_temp.tid(11));
  update app.role_brains set current_version_id = version_id, latest_approved_version_id = version_id
  where id = brain_id;

  insert into ts values (p_slot, company, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

create function pg_temp.reply(p_slot integer, p_key text, p_body text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'delivery-msg-' || p_key,
    p_at, null, pg_temp.sha('delivery-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'slack-delivery-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'delivery-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'delivery-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Triage intake moves the candidacy to replied at the generation Sending wrote.
create function pg_temp.accept(p_key text) returns void language plpgsql as $fn$
declare
  accepted record;
begin
  select * into accepted from private.accept_reply_handoff(pg_temp.m(p_key),
    (select generation from tgen where message_id = pg_temp.m(p_key)),
    false, now(), pg_temp.tid(900));
  if accepted.outcome is distinct from 'accepted' then
    raise exception 'fixture reply % was not accepted: %', p_key, accepted.outcome;
  end if;
end
$fn$;

create function pg_temp.submit(p_label text, p_thread text, p_key integer) returns void
language plpgsql as $fn$
declare
  submitted record;
begin
  select * into submitted from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
    pg_temp.k(p_thread), pg_temp.kn(p_thread), pg_temp.tid(p_key), pg_temp.tid(900),
    'Synthetic note for ' || p_label || '.', null);
  if submitted.outcome is distinct from 'submitted' then
    raise exception 'fixture submission % was refused: %', p_label, submitted.outcome;
  end if;
  perform pg_temp.keep(p_label, submitted.submission_id, null);
end
$fn$;

do $$
declare
  helper regprocedure;
begin
  for helper in
    select function_row.oid::regprocedure from pg_catalog.pg_proc as function_row
    where function_row.pronamespace = pg_catalog.pg_my_temp_schema()
      and function_row.proowner = 'provena_migrator'::regrole
  loop
    execute pg_catalog.format('grant execute on function %s to provena_web, provena_worker', helper);
  end loop;
end
$$;

-- Slot 1: the whole delivery. Slot 2: retries and the attempt cap. Slot 3:
-- withdrawal while waiting, and a second submission after it. Slot 4:
-- withdrawal while the card is going up. Slot 5: lease fencing.
select pg_temp.slot(slot) from pg_catalog.generate_series(1, 5) as slot;
set constraints all immediate;
set constraints all deferred;
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at)
values (pg_temp.tid(1030), pg_temp.s(1, 'person_id'), 1, 'Delivery person 1',
  'Staff engineer building developer tooling', 'Example Tooling', 'Staff Engineer',
  '{"summary": {"value": "Built a build system at Example Tooling.", "source": "fixture"}}',
  pg_catalog.repeat('a', 64), now() - interval '1 day');
insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.s(1, 'person_id'), 'linkedin_url', 'https://www.linkedin.com/in/delivery-one',
  'linkedin.com/in/delivery-one', true, now() - interval '3 hours', now() - interval '3 hours');

set local role provena_worker;
select pg_temp.reply(1, 'd1a', 'I built the build system at Example Tooling and want to talk.', now() - interval '3 hours');
select pg_temp.reply(1, 'd1b', 'Tuesday works for a call.', now() - interval '2 hours');
select pg_temp.reply(slot, 'd' || slot, 'Synthetic reply from slot ' || slot || '.', now() - interval '3 hours')
from pg_catalog.unnest(array[2, 3, 4, 5]) as slot;
set local role provena_migrator;
create temporary table tgen(message_id uuid primary key, generation integer) on commit drop;
grant select on tgen to provena_worker;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id in (select message_id from tm);
set local role provena_worker;
select pg_temp.accept(key) from pg_catalog.unnest(array['d1a', 'd2', 'd3', 'd4', 'd5']) as key;
set local role provena_migrator;

-- Sending's send confirmation: the first step's outbound message on slot 1's
-- thread, with the address it went from.
insert into app.messages(
  id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
  sender_actor_kind, sender_sending_inbox_id, sender_provider_connection_id, subject,
  body_text, provider_connection_id, delivery_status, occurred_at)
select pg_temp.tid(700), pg_temp.conv(pg_temp.m('d1a')), slot.company_id, slot.role_id, slot.candidacy_id,
  slot.person_id, 'email', 'outbound', 'provider', slot.inbox_id, pg_temp.tid(30),
  'Synthetic subject', 'Synthetic outreach body.', pg_temp.tid(30), 'delivered', now() - interval '1 day'
from ts as slot where slot.slot = 1;
insert into app.message_participants(message_id, ordinal, role, actor_kind, sending_inbox_id,
  address_snapshot, display_name_snapshot)
select pg_temp.tid(700), 0, 'from', 'provider', slot.inbox_id, slot.mailbox_address, 'Sender Synthetic'
from ts as slot where slot.slot = 1;

select pg_temp.keep_thread('c1', pg_temp.conv(pg_temp.m('d1a')));
select pg_temp.keep_thread('c' || slot, pg_temp.conv(pg_temp.m('d' || slot)))
from pg_catalog.unnest(array[2, 3, 4, 5]) as slot;

-- ---------------------------------------------------------------------------
-- X1: Submit requests delivery
-- ---------------------------------------------------------------------------

set local role provena_web;
select pg_temp.submit('sub-1', 'c1', 6101);
select pg_temp.submit('sub-2', 'c2', 6102);
select pg_temp.submit('sub-3', 'c3', 6103);
select pg_temp.submit('sub-4', 'c4', 6104);
select pg_temp.submit('sub-5', 'c5', 6105);
insert into tr select 'sb-1-replay', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6101), pg_temp.tid(900), 'Synthetic note for sub-1.', null) as r;
set local role provena_migrator;

select ok(
  (select status = 'awaiting_delivery' and delivery_hold_reason is null and delivery_attempts = 0
     and delivery_request_count = 1 and delivery_claim_token is null and delivery_lease_expires_at is null
     and transcript_posted_at is null and withdrawn_at is null and action_reference_nonce is not null
   from app.submissions where id = pg_temp.k('sub-1'))
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 1
  and pg_temp.dv('sb-1-replay', 'was_replayed') = 'true'
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 1,
  'X1: Submit appends exactly one delivery event, and its replay appends none');
select ok(
  (select event_row.aggregate_type = 'submission'
     and event_row.idempotency_key = 'submission.delivery.requested.v1:' || pg_temp.k('sub-1')::text || ':1'
     and event_row.available_at = pg_catalog.transaction_timestamp()
     and event_row.payload_json = pg_catalog.jsonb_build_object(
       'schemaVersion', 1, 'correlationId', pg_temp.tid(900), 'causationId', null,
       'outboxEventId', event_row.id, 'companyId', pg_temp.tid(20), 'roleId', pg_temp.s(1, 'role_id'),
       'candidacyId', pg_temp.s(1, 'candidacy_id'), 'recordId', pg_temp.k('sub-1'))
   from app.outbox_events as event_row
   where event_row.event_type = 'provena/submission.delivery.requested.v1'
     and event_row.aggregate_id = pg_temp.k('sub-1')),
  'the delivery event carries the three owners and the submission id, keyed on the request count');
select ok(exists(select 1 from app.audit_events
    where action = 'triage.thread_submitted' and after_json ->> 'submissionId' = pg_temp.k('sub-1')::text
      and (after_json ->> 'deliveryEventId')::uuid = (select id from app.outbox_events
        where event_type = 'provena/submission.delivery.requested.v1' and aggregate_id = pg_temp.k('sub-1'))),
  'the Submit audit names the delivery event it appended');

-- ---------------------------------------------------------------------------
-- Holds: the gate, no channel, a channel the client has not joined
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'cl-gate-off', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8001), 300, now(), false) as r;
insert into tr select 'cl-no-channel', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8001), 300, now(), true) as r;
insert into tr select 'cl-unknown', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.tid(999), 'worker-1', pg_temp.tid(8001), 300, now(), true) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.claim_submission_delivery(%L, 'worker-1', %L, 10, now(), true)$$,
    pg_temp.k('sub-1'), pg_temp.tid(8001)),
  '22023', null, 'a lease shorter than thirty seconds is malformed');
select ok(
  pg_temp.dv('cl-gate-off', 'outcome') = 'held' and pg_temp.dv('cl-gate-off', 'hold_reason') = 'gate_off'
  and pg_temp.dv('cl-gate-off', 'note_text') is null and pg_temp.dv('cl-gate-off', 'transcript') is null
  and pg_temp.dv('cl-no-channel', 'outcome') = 'held' and pg_temp.dv('cl-no-channel', 'hold_reason') = 'no_channel'
  and pg_temp.dv('cl-unknown', 'outcome') = 'not_found'
  and (select status = 'awaiting_delivery' and delivery_hold_reason = 'no_channel'
         and delivery_claim_token is null
       from app.submissions where id = pg_temp.k('sub-1')),
  'with the gate off or no channel the claim holds the submission by reason and returns no content');

-- The channel, as suite 170 creates it: requested, created, then joined.
set local role provena_worker;
insert into tr select 'probe', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') as r;
set local role provena_web;
insert into tr select 'rq', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'provena-slack-delivery-company-a', 'client@example.test', null, pg_temp.tid(5101), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'st', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq', 'request_id'),
  'created', 'C0SYNCH01', 'provena-slack-delivery-company-a', 'I0INVITE1', null, pg_temp.tid(900)) as r;
insert into tr select 'cl-pending', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8001), 300, now(), true) as r;
set local role provena_migrator;
select pg_temp.keep('channel', pg_temp.du('st', 'slack_channel_id'), null);
select ok(
  (pg_temp.dv('probe', 're_requested_delivery_count'))::integer = 0
  and (pg_temp.dv('st', 're_requested_delivery_count'))::integer = 1
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 2
  and pg_temp.dv('cl-pending', 'outcome') = 'held'
  and pg_temp.dv('cl-pending', 'hold_reason') = 'channel_unhealthy'
  and (select delivery_hold_reason = 'channel_unhealthy' from app.submissions where id = pg_temp.k('sub-1'))
  and (select delivery_hold_reason is null from app.submissions where id = pg_temp.k('sub-2')),
  'a connected probe wakes no submission held for want of a channel; creating the channel re-requests it, and it holds again while the client has not joined');

-- The gate goes off and comes back: the next connected probe asks again.
set local role provena_worker;
insert into tr select 'cl-2-gate', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-2'), 'worker-1', pg_temp.tid(8002), 300, now(), false) as r;
insert into tr select 'probe-again', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') as r;
insert into tr select 'probe-down', to_jsonb(r) from private.record_slack_connection_probe(
  'disconnected', 'token_invalid', null, null, null, null, null) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('cl-2-gate', 'hold_reason') = 'gate_off'
  and (pg_temp.dv('probe-again', 're_requested_delivery_count'))::integer = 1
  and (pg_temp.dv('probe-down', 're_requested_delivery_count'))::integer = 0
  and (select delivery_hold_reason is null and delivery_request_count = 2
       from app.submissions where id = pg_temp.k('sub-2'))
  and (select delivery_hold_reason = 'channel_unhealthy' and delivery_request_count = 2
       from app.submissions where id = pg_temp.k('sub-1')),
  'a connected probe re-requests only the submissions held for the gate, leaving a channel hold to its channel; a disconnected probe wakes nothing');
-- The channel was taken down with the token; observe it healthy again.
set local role provena_worker;
insert into tr select 'probe-up', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') as r;
insert into tr select 'ob-up', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.k('channel'), 'healthy', null, null, pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ob-up', 'transitioned') = 'disconnected->pending'
  and (select delivery_hold_reason = 'channel_unhealthy' from app.submissions where id = pg_temp.k('sub-1')),
  'a channel the token took down comes back pending, and the channel hold still waits on it');

set local role provena_worker;
insert into tr select 'ev-join', to_jsonb(r) from private.record_slack_invite_event(
  'T0SYNTH01', 'C0SYNCH01', 'member_joined', 'U0CLIENT1', 'T0CLIENT1', pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ev-join', 'outcome') = 'recorded'
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 3
  and (select delivery_hold_reason is null and delivery_request_count = 3
       from app.submissions where id = pg_temp.k('sub-1'))
  and (select pg_catalog.count(*) = 3 from app.outbox_events
       where event_type = 'provena/submission.delivery.requested.v1' and aggregate_id = pg_temp.k('sub-1')),
  'the client joining re-requests the held submission again under a third key');

-- HG-2: when bot removal is known before a post attempt, hold the queued card
-- behind the channel task. No Submission delivery has failed yet. Restoring
-- the bot and client-side team wakes that same held Submission automatically.
set local role provena_worker;
insert into tr select 'ob-bot-removed', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.k('channel'), 'not_found', null, null, pg_temp.tid(900)) as r;
insert into tr select 'cl-bot-removed', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8041), 300, now(), true) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ob-bot-removed', 'transitioned') = 'connected->disconnected'
  and pg_temp.dv('cl-bot-removed', 'outcome') = 'held'
  and pg_temp.dv('cl-bot-removed', 'hold_reason') = 'channel_unhealthy'
  and (select status = 'awaiting_delivery' and delivery_hold_reason = 'channel_unhealthy'
       and delivery_attempts = 0 and slack_message_external_id is null
       from app.submissions where id = pg_temp.k('sub-1'))
  and (select pg_catalog.count(*) = 1 from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.k('channel')::text and status = 'open')
  and not exists(select 1 from app.operator_tasks
       where dedupe_key = 'submission_delivery_failed:' || pg_temp.k('sub-1')::text)
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 3,
  'a known bot removal holds the card without a post attempt or Submission failure task');

set local role provena_worker;
insert into tr select 'ob-bot-restored', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.k('channel'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ob-bot-restored', 'transitioned') = 'disconnected->connected'
  and (pg_temp.dv('ob-bot-restored', 're_requested_delivery_count'))::integer = 1
  and (select status = 'awaiting_delivery' and delivery_hold_reason is null
       and delivery_attempts = 0 and delivery_request_count = 4
       from app.submissions where id = pg_temp.k('sub-1'))
  and pg_temp.delivery_events(pg_temp.k('sub-1')) = 4
  and (select pg_catalog.count(*) = 1 from app.operator_tasks
       where dedupe_key = 'slack_channel_unhealthy:' || pg_temp.k('channel')::text and status = 'completed')
  and not exists(select 1 from app.operator_tasks
       where dedupe_key = 'submission_delivery_failed:' || pg_temp.k('sub-1')::text),
  'healthy observation closes the channel task and requeues only the held card');

-- ---------------------------------------------------------------------------
-- The claim
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'cl-1', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8001), 300, now(), true) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('cl-1', 'outcome') = 'claimed'
  and pg_temp.dv('cl-1', 'channel_external_id') = 'C0SYNCH01'
  and pg_temp.dv('cl-1', 'installation_team_id') = 'T0SYNTH01'
  and pg_temp.dv('cl-1', 'candidate_name') = 'Delivery person 1'
  and pg_temp.dv('cl-1', 'headline') = 'Staff engineer building developer tooling'
  and pg_temp.dv('cl-1', 'note_text') = 'Synthetic note for sub-1.'
  and pg_temp.dv('cl-1', 'linkedin_url') = 'https://linkedin.com/in/delivery-one'
  and pg_temp.dv('cl-1', 'role_title') = 'Delivery fixture 1'
  and pg_temp.dv('cl-1', 'cpl_first_name') = 'Delivery'
  and pg_temp.du('cl-1', 'action_nonce') = (select action_reference_nonce from app.submissions
    where id = pg_temp.k('sub-1'))
  and (pg_temp.dv('cl-1', 'attempt'))::integer = 1 and pg_temp.dv('cl-1', 'hold_reason') is null,
  'the claim returns everything the card needs: channel, candidate, headline, note, link, Role, CPL first name and nonce');
select is(
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'author', chunk ->> 'author', 'body', chunk ->> 'body', 'direction', chunk ->> 'direction'))
   from pg_catalog.jsonb_array_elements(pg_temp.d('cl-1') -> 'transcript') as chunk),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('author', 'Sender Synthetic', 'body', 'Synthetic outreach body.', 'direction', 'outbound'),
    pg_catalog.jsonb_build_object('author', 'Delivery person 1',
      'body', 'I built the build system at Example Tooling and want to talk.', 'direction', 'inbound'),
    pg_catalog.jsonb_build_object('author', 'Delivery person 1', 'body', 'Tuesday works for a call.', 'direction', 'inbound')),
  'the transcript is the frozen thread in order, each message with its author, body and direction');
select ok(
  (select status = 'posting' and delivery_claim_token = pg_temp.tid(8001)
     and delivery_lease_expires_at = pg_catalog.transaction_timestamp() + interval '300 seconds'
     and delivery_hold_reason is null
   from app.submissions where id = pg_temp.k('sub-1')),
  'a claimed submission is posting under its token and lease');

-- ---------------------------------------------------------------------------
-- Lease fencing (slot 5)
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'cl-5a', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-5'), 'worker-1', pg_temp.tid(8051), 300, now(), true) as r;
insert into tr select 'cl-5b', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-5'), 'worker-2', pg_temp.tid(8052), 300, now(), true) as r;
insert into tr select 'cl-5a-again', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-5'), 'worker-1', pg_temp.tid(8051), 300, now(), true) as r;
set local role provena_migrator;
-- The lease elapses.
update app.submissions set delivery_lease_expires_at = now() - interval '1 second' where id = pg_temp.k('sub-5');
set local role provena_worker;
insert into tr select 'cl-5b-late', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-5'), 'worker-2', pg_temp.tid(8052), 300, now(), true) as r;
insert into tr select 'se-5a-lost', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-5'), pg_temp.tid(8051), 'posted', '1700000000.000500', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('cl-5a', 'outcome') = 'claimed' and pg_temp.dv('cl-5b', 'outcome') = 'already_claimed'
  and pg_temp.dv('cl-5a-again', 'outcome') = 'claimed' and (pg_temp.dv('cl-5a-again', 'attempt'))::integer = 1
  and pg_temp.dv('cl-5b-late', 'outcome') = 'claimed'
  and pg_temp.dv('se-5a-lost', 'outcome') = 'claim_lost'
  and (select delivery_claim_token = pg_temp.tid(8052) and status = 'posting'
       from app.submissions where id = pg_temp.k('sub-5'))
  and not exists(select 1 from app.conversations where submission_id = pg_temp.k('sub-5')),
  'a live lease refuses another token, the holder may renew, an elapsed lease is reclaimable, and the loser''s settle is lost');

-- ---------------------------------------------------------------------------
-- Settling: posted
-- ---------------------------------------------------------------------------

insert into tk select 'events-1', null, pg_catalog.count(*) from app.candidate_state_events
where candidacy_id = pg_temp.s(1, 'candidacy_id');
set local role provena_worker;
insert into tr select 'se-1', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-1'), pg_temp.tid(8001), 'posted', '1700000000.000100', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
insert into tr select 'se-1-replay', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-1'), pg_temp.tid(8001), 'posted', '1700000000.000100', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
insert into tr select 'se-1-other', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-1'), pg_temp.tid(8009), 'posted', '1700000000.000100', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
insert into tr select 'cl-1-after', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-1'), 'worker-1', pg_temp.tid(8001), 300, now(), true) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.settle_submission_delivery(%L, %L, 'posted', 'not-a-ts', 'C0SYNCH01', null, now(), %L)$$,
    pg_temp.k('sub-1'), pg_temp.tid(8001), pg_temp.tid(900)),
  '22023', null, 'a posted settlement needs a Slack message timestamp');
select ok(
  pg_temp.dv('se-1', 'outcome') = 'posted' and pg_temp.dv('se-1', 'candidacy_transitioned') = 'true'
  and pg_temp.dv('se-1-replay', 'outcome') = 'replayed'
  and pg_temp.dv('se-1-other', 'outcome') = 'claim_lost'
  and pg_temp.dv('cl-1-after', 'outcome') = 'not_awaiting'
  and (select submission.status = 'pending' and submission.slack_channel_id = pg_temp.k('channel')
         and submission.slack_message_external_id = '1700000000.000100'
         and submission.posted_at = pg_catalog.transaction_timestamp()
         and submission.delivery_claim_token = pg_temp.tid(8001) and submission.delivery_lease_expires_at is null
         and submission.delivery_attempts = 0 and submission.lock_version = 1
       from app.submissions as submission where submission.id = pg_temp.k('sub-1')),
  'posting settles the submission pending with its card reference, keeps the token and drops the lease');
select ok(
  (select conversation.channel = 'slack' and conversation.external_thread_id = '1700000000.000100'
     and conversation.submission_id = pg_temp.k('sub-1') and conversation.company_id = pg_temp.tid(20)
     and conversation.role_id = pg_temp.s(1, 'role_id') and conversation.candidacy_id = pg_temp.s(1, 'candidacy_id')
     and conversation.provider_connection_id = pg_temp.du('probe', 'connection_id')
     and conversation.subject_snapshot = 'Delivery person 1 for Delivery fixture 1'
     and conversation.status = 'open' and conversation.triage_state is null
   from app.conversations as conversation
   where conversation.id = (select slack_conversation_id from app.submissions where id = pg_temp.k('sub-1'))),
  'the card''s thread is a Slack conversation on the Slack connection, owned by the submission and outside Triage');
select ok(
  (select current_pipeline_state = 'submitted' from app.candidacies where id = pg_temp.s(1, 'candidacy_id'))
  and (select pg_catalog.count(*) from app.candidate_state_events
       where candidacy_id = pg_temp.s(1, 'candidacy_id')) = pg_temp.kn('events-1') + 1
  and exists(select 1 from app.candidate_state_events
       where candidacy_id = pg_temp.s(1, 'candidacy_id') and to_state = 'submitted'
         and source_type = 'submission' and source_id = pg_temp.k('sub-1') and actor_kind = 'system')
  and exists(select 1 from app.audit_events where action = 'submission.posted'
       and resource_id = pg_temp.k('sub-1') and after_json ->> 'candidacyTransition' = 'transitioned'),
  'the card being up is what submits the candidate: one state event sourced on the submission, audited');

-- ---------------------------------------------------------------------------
-- The transcript
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'tp-lost', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.record_submission_transcript_posted(
  pg_temp.k('sub-1'), pg_temp.tid(8009), '[{"ts": "1700000000.000101", "text": "Sender Synthetic: Synthetic outreach body."}]', now()) as r;
insert into tr select 'tp-posting', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.record_submission_transcript_posted(
  pg_temp.k('sub-5'), pg_temp.tid(8052), '[]', now()) as r;
insert into tr select 'tp-1', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.record_submission_transcript_posted(
  pg_temp.k('sub-1'), pg_temp.tid(8001),
  '[{"ts": "1700000000.000101", "text": "Sender Synthetic: Synthetic outreach body."},
    {"ts": "1700000000.000102", "text": "Delivery person 1: I built the build system at Example Tooling and want to talk."}]',
  now()) as r;
insert into tr select 'tp-1-replay', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.record_submission_transcript_posted(
  pg_temp.k('sub-1'), pg_temp.tid(8001), '[{"ts": "1700000000.000101", "text": "again"}]', now()) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.record_submission_transcript_posted(%L, %L, '[{"ts": "x"}]', now())$$,
    pg_temp.k('sub-1'), pg_temp.tid(8001)),
  '22023', null, 'a transcript chunk without a timestamp and text is malformed');
select ok(
  pg_temp.dv('tp-lost', 'outcome') = 'claim_lost' and pg_temp.dv('tp-posting', 'outcome') = 'claim_lost'
  and pg_temp.dv('tp-1', 'outcome') = 'recorded' and pg_temp.dv('tp-1-replay', 'outcome') = 'replayed'
  and (select transcript_posted_at = pg_catalog.transaction_timestamp()
       from app.submissions where id = pg_temp.k('sub-1'))
  and (select pg_catalog.array_agg(message.external_message_id || '|' || message.body_text
         order by message.external_message_id)
       from app.messages as message
       where message.conversation_id = (select slack_conversation_id from app.submissions where id = pg_temp.k('sub-1')))
    = array['1700000000.000101|Sender Synthetic: Synthetic outreach body.',
      '1700000000.000102|Delivery person 1: I built the build system at Example Tooling and want to talk.']
  and (select pg_catalog.bool_and(message.channel = 'slack' and message.direction = 'outbound'
         and message.sender_actor_kind = 'provider'
         and message.sender_provider_connection_id = pg_temp.du('probe', 'connection_id')
         and message.external_parent_message_id = '1700000000.000100'
         and message.person_id = pg_temp.s(1, 'person_id') and message.sent_at is not null)
       from app.messages as message
       where message.conversation_id = (select slack_conversation_id from app.submissions where id = pg_temp.k('sub-1'))),
  'the transcript is recorded once, against the token, as provider-sent Slack replies under the card; a wrong token or a still-posting submission is refused');

-- ---------------------------------------------------------------------------
-- Withdrawing a posted submission (slot 1)
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'wd-revoked', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('sub-1'), 1, pg_temp.tid(7101), pg_temp.tid(900)) as r;
insert into tr select 'wd-stale', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-1'), 0, pg_temp.tid(7102), pg_temp.tid(900)) as r;
insert into tr select 'wd-unknown', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(999), 0, pg_temp.tid(7103), pg_temp.tid(900)) as r;
insert into tr select 'wd-1', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-1'), 1, pg_temp.tid(7104), pg_temp.tid(900)) as r;
insert into tr select 'wd-1-replay', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-1'), 1, pg_temp.tid(7104), pg_temp.tid(900)) as r;
insert into tr select 'wd-1-conflict', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('sub-1'), 1, pg_temp.tid(7104), pg_temp.tid(900)) as r;
insert into tr select 'wd-1-again', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-1'), 2, pg_temp.tid(7105), pg_temp.tid(900)) as r;
set local role provena_migrator;
select is(
  pg_temp.dv('wd-revoked', 'outcome') || ',' || pg_temp.dv('wd-stale', 'outcome') || ','
    || pg_temp.dv('wd-unknown', 'outcome') || ',' || pg_temp.dv('wd-1-conflict', 'outcome') || ','
    || pg_temp.dv('wd-1-again', 'outcome'),
  'actor_forbidden,conflict,not_found,idempotency_conflict,not_pending',
  'withdrawal refuses a revoked Member, a stale lock version, an unknown submission, another request under the same key and a withdrawn submission');
select ok(
  pg_temp.dv('wd-1', 'outcome') = 'withdrawn' and (pg_temp.dv('wd-1', 'lock_version'))::bigint = 2
  and pg_temp.dv('wd-1-replay', 'was_replayed') = 'true'
  and pg_temp.dv('wd-1-replay', 'outbox_event_id') = pg_temp.dv('wd-1', 'outbox_event_id')
  and (select status = 'withdrawn' and withdrawn_at = pg_catalog.transaction_timestamp()
         and withdrawn_by_member_id = pg_temp.tid(11) and lock_version = 2
         and slack_message_external_id = '1700000000.000100' and transcript_posted_at is not null
       from app.submissions where id = pg_temp.k('sub-1'))
  and (select event_row.event_type = 'provena/submission.card.update.requested.v1'
         and event_row.idempotency_key = 'submission.card.update.requested.v1:' || pg_temp.k('sub-1')::text || ':withdrawn'
         and event_row.payload_json = pg_catalog.jsonb_build_object(
           'schemaVersion', 1, 'correlationId', pg_temp.tid(900), 'causationId', null,
           'outboxEventId', event_row.id, 'companyId', pg_temp.tid(20), 'roleId', pg_temp.s(1, 'role_id'),
           'candidacyId', pg_temp.s(1, 'candidacy_id'), 'recordId', pg_temp.k('sub-1'), 'reason', 'withdrawn')
       from app.outbox_events as event_row where event_row.id = pg_temp.du('wd-1', 'outbox_event_id')),
  'withdrawing a posted submission records who and when and asks for the card to be rewritten as withdrawn');
select ok(
  (select conversation.triage_state = 'open' and conversation.reopened_at = pg_catalog.transaction_timestamp()
     and conversation.reopened_from_outcome = 'submitted' and conversation.close_outcome = 'submitted'
     and conversation.triage_lock_version = pg_temp.kn('c1') + 2
     and conversation.triage_last_actor_member_id = pg_temp.tid(11)
   from app.conversations as conversation where conversation.id = pg_temp.k('c1'))
  and (select reply.triage_status = 'open' and reply.close_outcome is null
       from app.replies as reply where reply.message_id = pg_temp.m('d1b'))
  and exists(select 1 from app.audit_events where action = 'submission.withdrawn'
       and resource_id = pg_temp.k('sub-1') and after_json ->> 'cardPosted' = 'true'
       and after_json ->> 'conversationId' = pg_temp.k('c1')::text),
  'the Triage thread the submission came from opens again for the Member, and the withdrawal is audited');
select ok(
  (select current_pipeline_state = 'submitted' from app.candidacies where id = pg_temp.s(1, 'candidacy_id')),
  'withdrawing moves no candidacy: the pipeline projection is a later concern');
set local role provena_web;
insert into tr select 'thread-1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1'));
set local role provena_migrator;
select ok(
  pg_temp.d('thread-1') #> '{thread,actionRow,submissionInFlight}' = 'false'::jsonb
  and pg_temp.d('thread-1') #>> '{thread,triageState}' = 'open',
  'the reopened thread reads no submission in flight, so Submit is open again');

-- ---------------------------------------------------------------------------
-- Withdrawing while waiting, then submitting again (slot 3)
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'wd-3', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-3'), 0, pg_temp.tid(7301), pg_temp.tid(900)) as r;
set local role provena_migrator;
select pg_temp.keep_thread('c3', pg_temp.k('c3'));
set local role provena_web;
select pg_temp.submit('sub-3b', 'c3', 6106);
set local role provena_worker;
insert into tr select 'cl-3-old', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-3'), 'worker-1', pg_temp.tid(8031), 300, now(), true) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('wd-3', 'outcome') = 'withdrawn' and pg_temp.dv('wd-3', 'outbox_event_id') is null
  and (select status = 'withdrawn' and delivery_hold_reason is null and slack_message_external_id is null
       from app.submissions where id = pg_temp.k('sub-3'))
  and not exists(select 1 from app.outbox_events
       where event_type = 'provena/submission.card.update.requested.v1' and aggregate_id = pg_temp.k('sub-3'))
  and pg_temp.dv('cl-3-old', 'outcome') = 'not_awaiting'
  and (select attempt_number = 2 and status = 'awaiting_delivery'
       from app.submissions where id = pg_temp.k('sub-3b'))
  and pg_temp.delivery_events(pg_temp.k('sub-3b')) = 1,
  'a submission withdrawn while waiting asks for no card update, cannot be claimed, and the reopened thread takes a second submission');

-- ---------------------------------------------------------------------------
-- Withdrawing while the card is going up (slot 4)
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'cl-4', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-4'), 'worker-1', pg_temp.tid(8041), 300, now(), true) as r;
set local role provena_web;
insert into tr select 'wd-4', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-4'), 0, pg_temp.tid(7401), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'se-4', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-4'), pg_temp.tid(8041), 'posted', '1700000000.000400', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
insert into tr select 'se-4-again', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-4'), pg_temp.tid(8041), 'posted', '1700000000.000400', 'C0SYNCH01', null, now(), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('cl-4', 'outcome') = 'claimed' and pg_temp.dv('wd-4', 'outcome') = 'withdrawn'
  and pg_temp.dv('wd-4', 'outbox_event_id') is null
  and pg_temp.dv('se-4', 'outcome') = 'withdrawn' and pg_temp.dv('se-4', 'candidacy_transitioned') = 'false'
  and (select status = 'withdrawn' and slack_message_external_id = '1700000000.000400'
         and posted_at is not null and delivery_lease_expires_at is null and delivery_claim_token = pg_temp.tid(8041)
       from app.submissions where id = pg_temp.k('sub-4'))
  and (select current_pipeline_state = 'replied' from app.candidacies where id = pg_temp.s(4, 'candidacy_id'))
  and (select pg_catalog.count(*) = 1 from app.outbox_events
       where event_type = 'provena/submission.card.update.requested.v1' and aggregate_id = pg_temp.k('sub-4')
         and payload_json ->> 'reason' = 'withdrawn')
  and pg_temp.dv('se-4-again', 'outcome') = 'withdrawn'
  and (select pg_catalog.count(*) = 1 from app.conversations where submission_id = pg_temp.k('sub-4')),
  'a card posted after its submission was withdrawn is recorded, the candidate is not submitted, the card is asked to be rewritten, and a retried settle writes nothing');

-- ---------------------------------------------------------------------------
-- Retries and the attempt cap (slot 2)
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rt-not-failed', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-2'), pg_temp.tid(7201), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'cl-2a', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-2'), 'worker-1', pg_temp.tid(8021), 300, now(), true) as r;
insert into tr select 'se-2a', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-2'), pg_temp.tid(8021), 'retry', null, null, 'slack_rate_limited', now(), pg_temp.tid(900)) as r;
insert into tr select 'se-2a-again', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-2'), pg_temp.tid(8021), 'retry', null, null, 'slack_rate_limited', now(), pg_temp.tid(900)) as r;
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$select * from private.settle_submission_delivery(%L, %L, 'retry', null, null, null, now(), %L)$$,
    pg_temp.k('sub-2'), pg_temp.tid(8021), pg_temp.tid(900)),
  '22023', null, 'a retry or failure settlement needs an error code');
select ok(
  pg_temp.dv('rt-not-failed', 'outcome') = 'not_failed'
  and pg_temp.dv('se-2a', 'outcome') = 'retry_requested' and pg_temp.dv('se-2a-again', 'outcome') = 'claim_lost'
  and (select status = 'awaiting_delivery' and delivery_attempts = 1 and delivery_last_error = 'slack_rate_limited'
         and delivery_claim_token is null and delivery_lease_expires_at is null and delivery_request_count = 3
       from app.submissions where id = pg_temp.k('sub-2'))
  and (select event_row.available_at = pg_catalog.transaction_timestamp() + interval '1 minute'
         and event_row.idempotency_key = 'submission.delivery.requested.v1:' || pg_temp.k('sub-2')::text || ':3'
       from app.outbox_events as event_row
       where event_row.aggregate_id = pg_temp.k('sub-2')
         and event_row.event_type = 'provena/submission.delivery.requested.v1'
       order by event_row.created_at desc, event_row.available_at desc limit 1),
  'a retry counts the attempt, records the error, releases the claim and re-requests a minute later under a new key');

-- Three more retries reach the cap on the fifth failure.
do $$
declare
  claimed record;
  settled record;
  attempt integer;
begin
  for attempt in 2..5 loop
    set local role provena_worker;
    select * into claimed from private.claim_submission_delivery(
      pg_temp.k('sub-2'), 'worker-1', pg_temp.tid(8020 + attempt), 300, now(), true);
    if claimed.outcome <> 'claimed' or claimed.attempt <> attempt then
      raise exception 'attempt % claim was %/%', attempt, claimed.outcome, claimed.attempt;
    end if;
    select * into settled from private.settle_submission_delivery(
      pg_temp.k('sub-2'), pg_temp.tid(8020 + attempt), 'retry', null, null, 'slack_rate_limited', now(), pg_temp.tid(900));
    insert into tr values ('se-2-attempt-' || attempt, to_jsonb(settled));
    set local role provena_migrator;
  end loop;
end $$;
select ok(
  pg_temp.dv('se-2-attempt-2', 'outcome') = 'retry_requested'
  and pg_temp.dv('se-2-attempt-4', 'outcome') = 'retry_requested'
  and pg_temp.dv('se-2-attempt-5', 'outcome') = 'failed'
  and (select status = 'post_failed' and delivery_attempts = 5 and delivery_last_error = 'slack_rate_limited'
         and delivery_claim_token is null and delivery_request_count = 6
       from app.submissions where id = pg_temp.k('sub-2'))
  and (select pg_catalog.count(*) = 1 from app.operator_tasks
       where type = 'submission_delivery_failed' and status = 'open'
         and dedupe_key = 'submission_delivery_failed:' || pg_temp.k('sub-2')::text
         and company_id = pg_temp.tid(20) and role_id = pg_temp.s(2, 'role_id')
         and candidacy_id = pg_temp.s(2, 'candidacy_id') and submission_id = pg_temp.k('sub-2'))
  and exists(select 1 from app.audit_events where action = 'submission.delivery_failed'
       and resource_id = pg_temp.k('sub-2') and after_json ->> 'attemptsExhausted' = 'true'),
  'the fifth failed attempt is final: post_failed with one open task naming every owner, and no further event');

set local role provena_web;
insert into tr select 'wd-2-failed', to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-2'), 1, pg_temp.tid(7202), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'ob-unhealthy', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.k('channel'), 'unhealthy', 'bot_removed', null, pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'rt-unhealthy', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-2'), pg_temp.tid(7203), pg_temp.tid(900)) as r;
insert into tr select 'rt-revoked', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('sub-2'), pg_temp.tid(7204), pg_temp.tid(900)) as r;
insert into tr select 'rt-unknown', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(999), pg_temp.tid(7205), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'ob-healthy', to_jsonb(r) from private.record_slack_channel_observation(
  pg_temp.k('channel'), 'healthy', null, '["T0CLIENT1"]'::jsonb, pg_temp.tid(900)) as r;
set local role provena_web;
insert into tr select 'rt-2', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-2'), pg_temp.tid(7206), pg_temp.tid(900)) as r;
insert into tr select 'rt-2-replay', to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('sub-2'), pg_temp.tid(7206), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('wd-2-failed', 'outcome') = 'not_pending'
  and pg_temp.dv('rt-unhealthy', 'outcome') = 'channel_unhealthy'
  and pg_temp.dv('rt-unhealthy', 'refusal_reason') = 'bot_removed'
  and pg_temp.dv('rt-revoked', 'outcome') = 'actor_forbidden' and pg_temp.dv('rt-unknown', 'outcome') = 'not_found',
  'a failed submission cannot be withdrawn, and a retry into an unhealthy channel is refused by its reason');
select ok(
  (pg_temp.dv('ob-healthy', 're_requested_delivery_count'))::integer = 0
  and pg_temp.dv('rt-2', 'outcome') = 'requested' and pg_temp.dv('rt-2-replay', 'was_replayed') = 'true'
  and pg_temp.dv('rt-2-replay', 'outbox_event_id') = pg_temp.dv('rt-2', 'outbox_event_id')
  and (select status = 'awaiting_delivery' and delivery_attempts = 0 and delivery_last_error is null
         and delivery_request_count = 7 and lock_version = 2
       from app.submissions where id = pg_temp.k('sub-2'))
  and (select idempotency_key = 'submission.delivery.requested.v1:' || pg_temp.k('sub-2')::text || ':7'
       from app.outbox_events where id = pg_temp.du('rt-2', 'outbox_event_id'))
  and (select status = 'open' from app.operator_tasks
       where dedupe_key = 'submission_delivery_failed:' || pg_temp.k('sub-2')::text)
  and exists(select 1 from app.audit_events where action = 'submission.delivery_retried'
       and resource_id = pg_temp.k('sub-2') and after_json ->> 'previousAttempts' = '5'),
  'once the channel is healthy a retry resets the attempts, requests a seventh delivery under a new key and keeps its task open until delivery succeeds');

set local role provena_worker;
insert into tr select 'cl-2f', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.k('sub-2'), 'worker-1', pg_temp.tid(8029), 300, now(), true) as r;
insert into tr select 'se-2f', to_jsonb(r) from private.settle_submission_delivery(
  pg_temp.k('sub-2'), pg_temp.tid(8029), 'failed', null, null, 'slack_channel_not_found', now(), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('cl-2f', 'outcome') = 'claimed' and (pg_temp.dv('cl-2f', 'attempt'))::integer = 1
  and pg_temp.dv('se-2f', 'outcome') = 'failed'
  and (select status = 'post_failed' and delivery_attempts = 1 and delivery_last_error = 'slack_channel_not_found'
       from app.submissions where id = pg_temp.k('sub-2'))
  and (select pg_catalog.count(*) filter (where status = 'open') = 1
         and pg_catalog.count(*) filter (where status = 'completed') = 0
       from app.operator_tasks where dedupe_key = 'submission_delivery_failed:' || pg_temp.k('sub-2')::text),
  'a definite failure is final on the first attempt and retains the same open task');

-- ---------------------------------------------------------------------------
-- Schema rules the commands rely on
-- ---------------------------------------------------------------------------

select throws_ok(
  pg_catalog.format($$update app.submissions set delivery_hold_reason = 'no_channel' where id = %L$$, pg_temp.k('sub-1')),
  '23514', null, 'a hold reason is refused off awaiting_delivery');
select throws_ok(
  pg_catalog.format($$update app.submissions set withdrawn_at = null where id = %L$$, pg_temp.k('sub-1')),
  '23514', null, 'a withdrawn submission carries when and by whom');
select throws_ok(
  pg_catalog.format($$update app.submissions set delivery_lease_expires_at = now() where id = %L$$, pg_temp.k('sub-2')),
  '23514', null, 'a lease exists only while posting');
select throws_ok(
  pg_catalog.format($$update app.submissions set delivery_last_error = 'Bad Code' where id = %L$$, pg_temp.k('sub-2')),
  '23514', null, 'the last error is a label');
select throws_ok(
  pg_catalog.format($$insert into app.submissions(candidacy_id, attempt_number, role_id, company_id, review_mode,
    role_brain_version_id, status, note_text, submitted_by_member_id, post_requested_at, submitted_from_reply_message_id)
    select candidacy_id, 9, role_id, company_id, review_mode, role_brain_version_id, 'awaiting_delivery', note_text,
      submitted_by_member_id, now(), submitted_from_reply_message_id
    from app.submissions where id = %L$$, pg_temp.k('sub-3b')),
  '23505', null, 'one live submission per candidacy still holds with withdrawn among the settled statuses');
select throws_ok(
  pg_catalog.format($$select private.request_submission_delivery_internal(%L, %L, null, null)$$,
    pg_temp.k('sub-1'), pg_temp.tid(900)),
  '22023', null, 'only a submission awaiting delivery can be requested for delivery');
select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.request_submission_delivery_internal(uuid,uuid,uuid,timestamptz)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.request_submission_delivery_internal(uuid,uuid,uuid,timestamptz)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.request_submission_delivery_for_company(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.request_submission_delivery_for_company(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.withdraw_submission_internal(uuid,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.withdraw_submission_internal(uuid,uuid,uuid)', 'EXECUTE'),
  'the delivery request and withdrawal bodies are callable by no runtime');

select * from finish();
rollback;
