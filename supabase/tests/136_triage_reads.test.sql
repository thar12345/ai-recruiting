-- TRI-02, migration 1: the four Triage reads.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Threads exist only because Sending's reply producers wrote replies; the web
-- reads are called as provena_web with the active Member pair. Two facts are
-- written directly because migration 1 has no producer for them: a thread's
-- `handled` closing facts (migration 2's decisions) and a sent sequence step's
-- message link (Sending's send confirmation, outside this slice).
begin;
select plan(55);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('13600000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'triage-reader-one@example.test', 'Triage reader'),
  (pg_temp.tid(12), pg_temp.tid(2), 'triage-reader-two@example.test', 'Triage unassigned reader');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'triage-reader-revoked@example.test', 'Triage revoked reader',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Triage Reads Company A', 'triage-reads-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Triage Reads Company B', 'triage-reads-company-b', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, company_id uuid, role_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select on ts to provena_web, provena_worker;
grant select, insert on tm, tr to provena_web, provena_worker;

create function pg_temp.m(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select message_id from tm where label = p_label); end $fn$;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create temporary table tc(label text primary key, conversation_id uuid not null) on commit drop;
grant select on tc to provena_web, provena_worker;
create function pg_temp.conv(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from tc where label = p_label); end $fn$;
-- The conversation ids of an inbox page, in page order.
create function pg_temp.page_ids(p_label text) returns uuid[] language plpgsql stable as $fn$
begin
  return (select coalesce(pg_catalog.array_agg((row_doc ->> 'conversationId')::uuid order by ordinal), '{}')
    from pg_catalog.jsonb_array_elements((select doc -> 'rows' from tr where label = p_label))
      with ordinality as page(row_doc, ordinal));
end $fn$;

create function pg_temp.slot(p_slot integer, p_company uuid, p_assigned uuid) returns void
language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.r' || p_slot || '@example.test';
  local_part text := 'reader' || p_slot;
  domain_name text := 'triage-reads-' || p_slot || '.example.test';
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
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id, assigned_member_id)
    values (rid, p_company, 'Reads fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11), p_assigned);
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (person, 'Reads person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'triage-reads-fixture-' || p_slot,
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
    values (did, p_company, rid, domain_name, pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'triage-reads-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.tid(30), pmid);
  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
      pg_temp.tid(30), p_company, iid, now() - interval '90 minutes',
      'triage-reads-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, p_company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, p_company, rid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

create function pg_temp.reply(
  p_slot integer, p_key text, p_body text, p_unavailable boolean, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'reads-msg-' || p_key,
    p_at, null, pg_temp.sha('reads-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-reads-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'reads-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'reads-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

create function pg_temp.unmatched(p_key text, p_mailbox text, p_sender text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  observation uuid;
  recorded record;
begin
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email',
    'reads-msg-' || p_key, p_at, null, pg_temp.sha('reads-unmatched-' || p_key), null, null,
    pg_temp.tid(900), null, null, p_mailbox, null, null, 'reads-msg-' || p_key,
    'reads-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'reads-msg-' || p_key, 'reads-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, p_at, pg_temp.tid(900));
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture unmatched % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Migrator-owned functions are not executable by PUBLIC.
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

-- Slot 1 and 5: Company A, assigned to the reader. Slot 2: Company A, nobody's.
-- Slot 3: Company B. Slot 4: Company A, assigned, but no reply ever arrives.
select pg_temp.slot(1, pg_temp.tid(20), pg_temp.tid(11));
select pg_temp.slot(2, pg_temp.tid(20), null);
select pg_temp.slot(3, pg_temp.tid(21), null);
select pg_temp.slot(4, pg_temp.tid(20), pg_temp.tid(11));
select pg_temp.slot(5, pg_temp.tid(20), pg_temp.tid(11));
set constraints all immediate;
set constraints all deferred;

set local role provena_worker;
insert into tr select 'ensure4', to_jsonb(made)
from private.ensure_enrollment_conversation((select enrollment_id from ts where slot = 4), pg_temp.tid(900)) as made;
select pg_temp.reply(1, 't1', 'Happy to talk, send times.', false, now() - interval '3 hours');
select pg_temp.reply(2, 't2', 'I am curious about the role and would like to understand the team, the stack, the '
  || 'remote policy and how interviews work before committing. TAIL-MARKER-BEYOND-SNIPPET', false,
  now() - interval '1 hour');
select pg_temp.reply(3, 't3', 'No thanks.', false, now() - interval '4 hours');
select pg_temp.reply(5, 't5', '', true, now() - interval '2 hours');
-- Recipient evidence resolves this one to slot 1's Role; the other resolves nowhere.
select pg_temp.unmatched('u1', (select mailbox_address from ts where slot = 1),
  'stranger-one@example.test', now() - interval '50 minutes');
select pg_temp.unmatched('u2', (select mailbox_address from ts where slot = 2), 'stranger-two@example.test',
  now() - interval '40 minutes');
select pg_temp.unmatched('order-b', (select mailbox_address from ts where slot = 2), 'order-b@example.test',
  now() - interval '20 seconds');
select pg_temp.unmatched('order-a', (select mailbox_address from ts where slot = 2), 'order-a@example.test',
  now() - interval '10 seconds');
select pg_temp.unmatched('pager-' || n, (select mailbox_address from ts where slot = 2),
  'pager-' || n || '@example.test', now() - interval '20 hours' + n * interval '1 minute')
from pg_catalog.generate_series(1, 51) as n;
set local role provena_migrator;

-- Retained legacy rows can lack mailbox linkage; current admission requires a known inbox.
update app.message_participants set sending_inbox_id = null, actor_kind = 'system'
where role = 'to' and message_id in (select message_id from tm
  where label = 'u2' or label like 'order-%' or label like 'pager-%');

insert into tc
select tm.label, message.conversation_id from tm join app.messages as message on message.id = tm.message_id;

-- Triage accepts t1 before any generation was published, so its acknowledgement
-- is stale while the handoff is still pending. The generation comes from the
-- handoff the producer wrote.
create temporary table tgen(message_id uuid primary key, generation integer) on commit drop;
grant select on tgen to provena_worker;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id = pg_temp.m('t1');
set local role provena_worker;
insert into tr select 'accept-t1', to_jsonb(accepted)
from private.accept_reply_handoff(pg_temp.m('t1'), (select generation from tgen),
  false, now(), pg_temp.tid(900)) as accepted;
set local role provena_migrator;

-- These base read fixtures represent recoverable unavailable classification,
-- not replies still waiting for intake/classification. Pending visibility is
-- exercised separately below against the same protected reads.
update app.replies as reply set classification_state = case
  when message.content_availability = 'available' then 'not_enabled'
  else 'awaiting_content' end
from app.messages as message
where message.id = reply.message_id and reply.classification_state = 'not_requested'
  and message.conversation_id in (pg_temp.conv('t1'), pg_temp.conv('t2'),
    pg_temp.conv('t3'), pg_temp.conv('t5'));

-- Migration 1 has no closing command: this is the handled write migration 2 owns.
update app.conversations
set triage_state = 'handled', handled_at = now() - interval '5 minutes',
  handled_by_member_id = pg_temp.tid(11), close_outcome = 'declined'
where id = pg_temp.conv('t3');

-- Sending's send confirmation links the first step's execution to its outbound message.
insert into app.messages(
  id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
  sender_actor_kind, sender_sending_inbox_id, sender_provider_connection_id, subject,
  body_text, provider_connection_id, delivery_status, occurred_at)
select pg_temp.tid(700), pg_temp.conv('t1'), slot.company_id, slot.role_id, slot.candidacy_id,
  slot.person_id, 'email', 'outbound', 'provider', slot.inbox_id, pg_temp.tid(30),
  'Synthetic subject', 'Synthetic outreach body.', pg_temp.tid(30), 'delivered',
  now() - interval '1 day'
from ts as slot where slot.slot = 1;
insert into app.sequence_step_executions(
  sequence_enrollment_id, campaign_version_id, provider_connection_id, channel,
  candidacy_id, campaign_step_id, message_id, status, scheduled_for, sent_at, attempt_number)
select slot.enrollment_id, slot.version_id, pg_temp.tid(30), 'email', slot.candidacy_id,
  step.id, pg_temp.tid(700), 'sent', now() - interval '1 day', now() - interval '1 day', 1
from ts as slot
join app.campaign_steps as step on step.campaign_version_id = slot.version_id and step.position = 1
where slot.slot = 1;

set local role provena_web;
insert into tr select 'open-t2', to_jsonb(opened)
from private.open_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('t2'), pg_temp.tid(900)) as opened;
insert into tr select 'open-order-a', to_jsonb(opened)
from private.open_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('order-a'), pg_temp.tid(900)) as opened;
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values
  ('revoked-inbox', private.load_triage_inbox(pg_temp.tid(13), pg_temp.tid(3), 'all_roles', 'other', null, null, null, false, null, 50)),
  ('revoked-counts', private.load_triage_counts(pg_temp.tid(13), pg_temp.tid(3), 'all_roles', null, null, null)),
  ('revoked-badge', private.load_triage_badge(pg_temp.tid(13), pg_temp.tid(3))),
  ('revoked-thread', private.load_triage_thread(pg_temp.tid(13), pg_temp.tid(3), pg_temp.conv('t1'))),
  ('pair-inbox', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(2), 'all_roles', 'other', null, null, null, false, null, 50)),
  ('bad-scope', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'everyone', 'other', null, null, null, false, null, 50)),
  ('bad-tab', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'closed', null, null, null, false, null, 50)),
  ('bad-limit-0', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, false, null, 0)),
  ('bad-limit-51', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, false, null, 51)),
  ('bad-cursor', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, false,
    '{"conversationId": "13600000-0000-4000-8000-000000000001", "unread": true}'::jsonb, 50)),
  ('bad-search', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null,
    pg_catalog.repeat('x', 201), false, null, 50)),
  ('bad-counts-scope', private.load_triage_counts(pg_temp.tid(11), pg_temp.tid(1), 'everyone', null, null, null));
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from tr
   where label like 'revoked-%' and doc = '{"schemaVersion": 1, "outcome": "actor_forbidden"}'::jsonb),
  4,
  'a revoked Member is refused by all four reads with a content-free document');
select is(pg_temp.d('pair-inbox') ->> 'outcome', 'actor_forbidden',
  'a Member id paired with another identity is refused');
select is(
  (select pg_catalog.count(*)::integer from tr
   where label like 'bad-%' and doc = '{"schemaVersion": 1, "outcome": "invalid_request"}'::jsonb),
  7,
  'bad scope, tab, limit, cursor keys and an over-long search are invalid requests');

-- ---------------------------------------------------------------------------
-- Scope, filters, search, closed threads
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values
  ('my-other', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'my_roles', 'other', null, null, null, true, null, 50)),
  ('all-other', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, false, null, 50)),
  ('all-other-closed', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, true, null, 50)),
  ('company-b', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', pg_temp.tid(21), null, null, true, null, 50)),
  ('company-a', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', pg_temp.tid(20), null, null, true, null, 50)),
  ('role-2', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null,
    (select role_id from ts where slot = 2), null, true, null, 50)),
  ('search-name', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, '  READS PERSON 2 ', true, null, 50)),
  ('search-lead', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, 'lead.r1@', true, null, 50)),
  ('search-from', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', null, null, 'stranger-two@', true, null, 50)),
  ('my-unmatched', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'my_roles', 'unmatched', null, null, 'stranger', true, null, 50)),
  ('all-unmatched', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', null, null, 'stranger', true, null, 50)),
  ('company-a-unmatched', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', pg_temp.tid(20), null, 'stranger', true, null, 50)),
  ('order', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', null, null, 'order-', false, null, 50)),
  ('page-1', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', null, null, 'pager-', false, null, 50));
insert into tr values
  ('page-2', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'unmatched', null, null, 'pager-', false,
    pg_temp.d('page-1') -> 'nextCursor', 50)),
  ('counts-a', private.load_triage_counts(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', pg_temp.tid(20), null, null)),
  ('counts-b', private.load_triage_counts(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', pg_temp.tid(21), null, null)),
  ('badge-assigned', private.load_triage_badge(pg_temp.tid(11), pg_temp.tid(1))),
  ('badge-unassigned', private.load_triage_badge(pg_temp.tid(12), pg_temp.tid(2))),
  ('thread-t1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('t1'))),
  ('thread-t5', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('t5'))),
  ('thread-u1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('u1'))),
  ('thread-enrollment-only', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
    (pg_temp.d('ensure4') ->> 'conversation_id')::uuid)),
  ('thread-unknown', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(4242)));
set local role provena_migrator;

select ok(
  pg_temp.d('my-other') ->> 'outcome' = 'loaded'
  and pg_temp.page_ids('my-other') @> array[pg_temp.conv('t1'), pg_temp.conv('t5')]
  and not pg_temp.page_ids('my-other') && array[pg_temp.conv('t2'), pg_temp.conv('t3')]
  and (pg_temp.d('my-other') -> 'actorHasAssignedRoles') = 'true'::jsonb,
  'My roles shows only threads on Roles assigned to the reader');
select is(pg_temp.page_ids('all-other'),
  array[pg_temp.conv('t2'), pg_temp.conv('t5'), pg_temp.conv('t1')],
  'C5: All roles orders Role groups by their latest activity, and closed threads are hidden by default');
select ok(pg_temp.conv('t3') = any(pg_temp.page_ids('all-other-closed'))
    and pg_catalog.cardinality(pg_temp.page_ids('all-other-closed')) = 4,
  'closed threads are shown when asked for');
select is(pg_temp.page_ids('company-b'), array[pg_temp.conv('t3')],
  'the Company filter shows only that Company''s threads');
select ok(not pg_temp.conv('t3') = any(pg_temp.page_ids('company-a'))
    and pg_catalog.cardinality(pg_temp.page_ids('company-a')) = 3,
  'another Company''s thread never appears under a Company filter');
select is(pg_temp.page_ids('role-2'), array[pg_temp.conv('t2')], 'the Role filter shows only that Role');
select is(pg_temp.page_ids('search-name'), array[pg_temp.conv('t2')],
  'search matches the candidate''s name, trimmed and case-insensitive');
select is(pg_temp.page_ids('search-lead'), array[pg_temp.conv('t1')],
  'search matches the observed lead address of a matched reply');
select is(pg_temp.page_ids('search-from'), array[pg_temp.conv('u2')],
  'search matches the sender address of an unmatched reply');
select is(pg_temp.page_ids('my-unmatched'), array[pg_temp.conv('u1')],
  'My roles shows an unmatched reply whose mailbox resolves to an assigned Role, and not an unresolved one');
select ok(pg_temp.page_ids('all-unmatched') @> array[pg_temp.conv('u1'), pg_temp.conv('u2')]
    and pg_catalog.cardinality(pg_temp.page_ids('all-unmatched')) = 2,
  'All roles without filters shows the unresolved unmatched reply too');
select is(pg_temp.page_ids('company-a-unmatched'), array[pg_temp.conv('u1')],
  'an unresolved unmatched reply disappears under any Company filter');
select ok(
  (select row_doc ->> 'companyId' = pg_temp.tid(20)::text
     and row_doc ->> 'roleId' = (select role_id from ts where slot = 1)::text
     and row_doc ->> 'receivingMailboxAddress' = (select mailbox_address from ts where slot = 1)
     and row_doc ->> 'senderAddress' = 'stranger-one@example.test'
     and row_doc -> 'candidateName' = 'null'::jsonb
   from pg_catalog.jsonb_array_elements(pg_temp.d('all-unmatched') -> 'rows') as page(row_doc)
   where row_doc ->> 'conversationId' = pg_temp.conv('u1')::text),
  'an unmatched reply is owned through its receiving mailbox''s domain and Role');
select ok(
  (select row_doc -> 'companyId' = 'null'::jsonb and row_doc -> 'roleId' = 'null'::jsonb
   from pg_catalog.jsonb_array_elements(pg_temp.d('all-unmatched') -> 'rows') as page(row_doc)
   where row_doc ->> 'conversationId' = pg_temp.conv('u2')::text),
  'an unmatched reply with no known mailbox has no owner');
select is(pg_temp.page_ids('order'), array[pg_temp.conv('order-b'), pg_temp.conv('order-a')],
  'within a group unread threads come first, even when an open one is newer');

select ok(
  pg_catalog.cardinality(pg_temp.page_ids('page-1')) = 50
  and pg_temp.d('page-1') -> 'nextCursor' <> 'null'::jsonb
  and (select pg_catalog.array_agg(key order by key collate "C")
       from pg_catalog.jsonb_object_keys(pg_temp.d('page-1') -> 'nextCursor') as key)
    = array['companyId', 'conversationId', 'groupLastActivityAt', 'lastInboundAt', 'roleId', 'unread'],
  'fifty-one threads page as fifty with a cursor of exactly six keys');
select ok(
  pg_catalog.cardinality(pg_temp.page_ids('page-2')) = 1
  and pg_temp.d('page-2') -> 'nextCursor' = 'null'::jsonb
  and not pg_temp.page_ids('page-2') && pg_temp.page_ids('page-1')
  and (pg_temp.page_ids('page-2'))[1] = pg_temp.conv('pager-1'),
  'the second page returns the remaining oldest thread with no overlap and no cursor');

select is(pg_temp.d('counts-a') -> 'counts',
  '{"interested": 0, "not_interested": 0, "other": 3, "unmatched": 1}'::jsonb,
  'counts exclude handled threads and count an unmatched reply under the Company it resolves to');
select is(pg_temp.d('counts-b') -> 'counts',
  '{"interested": 0, "not_interested": 0, "other": 0, "unmatched": 0}'::jsonb,
  'C3: a Company whose only thread is handled counts zero, never a closed thread');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('counts-a')) as key),
  array['actorHasAssignedRoles', 'counts', 'generatedAt', 'linkedinReviewCount', 'outcome', 'schemaVersion'],
  'the counts document carries no rows and no messages');

-- Badge: unread matched plus not-handled unmatched, under the default scope.
select is(pg_temp.d('badge-assigned') ->> 'count', '3',
  'C6: under My roles the badge counts the two unread assigned threads and the unmatched reply on an assigned Role');
select is(
  (pg_temp.d('badge-unassigned') ->> 'count')::integer,
  (select pg_catalog.count(*)::integer from app.conversations
   where (status = 'open' and triage_state = 'unread')
      or (status = 'unmatched' and triage_state <> 'handled')),
  'a Member with no assigned Role falls back to All roles for the badge');
select ok(
  (pg_temp.d('badge-unassigned') ->> 'count')::integer = 57,
  'the fallback badge counts two unread matched threads and fifty-five open unmatched ones');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('badge-assigned')) as key),
  array['count', 'generatedAt', 'linkedinReviewCount', 'outcome', 'schemaVersion'],
  'the badge document carries only its counts');

-- ---------------------------------------------------------------------------
-- Enrollment-only conversations and body isolation
-- ---------------------------------------------------------------------------

select ok(
  not exists(
    select 1 from tr
    cross join pg_catalog.jsonb_array_elements(coalesce(tr.doc -> 'rows', '[]')) as page(row_doc)
    where row_doc ->> 'conversationId' = pg_temp.d('ensure4') ->> 'conversation_id')
  and pg_temp.d('thread-enrollment-only') ->> 'outcome' = 'not_found',
  'R3: a conversation with no reply never appears in the inbox and is not a thread');
select is(pg_temp.d('thread-unknown') ->> 'outcome', 'not_found', 'an unknown thread is not found');

select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('all-other') -> 'rows' -> 0) as key),
  array['candidateName', 'channel', 'companyId', 'companyName', 'conversationId', 'facts', 'lastActivityAt',
    'latestMessageDirection', 'receivingMailboxAddress', 'roleId', 'roleTitle', 'senderAddress',
    'snippet', 'subject', 'unread'],
  'an inbox row has exactly its fifteen keys, and no body');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('all-other') -> 'rows' -> 0 -> 'facts') as key),
  array['classificationJobLive', 'classificationState', 'closeOutcome', 'currentLabel',
    'currentLabelSource', 'edgeTag', 'handledAt', 'latestInboundContentAvailable',
    'latestReplyFromDifferentAddress', 'providerStopPending', 'reopenedAt', 'status', 'triageState'],
  'inbox facts are exactly the thirteen TRI-01 keys');
select ok(
  (select pg_catalog.char_length(row_doc ->> 'snippet') <= 120
     and row_doc ->> 'snippet' like 'I am curious about the role%'
   from pg_catalog.jsonb_array_elements(pg_temp.d('all-other') -> 'rows') as page(row_doc)
   where row_doc ->> 'conversationId' = pg_temp.conv('t2')::text)
  and not exists(select 1 from tr where label not like 'thread-%' and doc::text like '%TAIL-MARKER%'),
  'the snippet is a bounded preview, and the full body appears in no read but the thread');
select ok(
  (select row_doc -> 'snippet' = 'null'::jsonb
     and row_doc -> 'facts' -> 'latestInboundContentAvailable' = 'false'::jsonb
   from pg_catalog.jsonb_array_elements(pg_temp.d('all-other') -> 'rows') as page(row_doc)
   where row_doc ->> 'conversationId' = pg_temp.conv('t5')::text),
  'a reply with no body has no snippet and says so in its facts');

-- ---------------------------------------------------------------------------
-- The thread read
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('thread-t1') -> 'thread') as key),
  array['acknowledgement', 'actionRow', 'availability', 'candidacyId', 'candidate', 'channel', 'classification',
    'closing', 'companyId', 'companyName', 'companySlug', 'conversationId', 'declineAntiPatterns',
    'edgeTag', 'facts', 'introSentAt', 'label',
    'latestReplyMessageId', 'messages', 'operatorTasks', 'personId', 'receivingMailboxAddress',
    'roleId', 'roleSchedulingUrl', 'roleTitle', 'sequence', 'status', 'subject', 'triageLockVersion', 'triageState'],
  'the thread document has its fixed shape');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('thread-t1') -> 'thread' -> 'facts') as key),
  array['classificationJobLive', 'classificationState', 'closeOutcome', 'currentLabel',
    'currentLabelSource', 'edgeTag', 'handledAt', 'latestInboundContentAvailable',
    'latestReplyFromDifferentAddress', 'providerStopPending', 'reopenedAt', 'status', 'triageState'],
  'thread facts are exactly the thirteen TRI-01 keys');
select is(pg_temp.d('thread-t1') -> 'thread' -> 'availability',
  '{"closingDetails": true, "submission": true, "replySend": true, "unmatchedLinking": true}'::jsonb,
  'R6: the phase-two groups and reply sending are available');
select ok(
  (pg_temp.d('thread-t1') -> 'thread' -> 'acknowledgement' ->> 'refused') = 'false'
  and (pg_temp.d('thread-t1') -> 'thread' -> 'acknowledgement' ->> 'handoffState') = 'pending'
  and (pg_temp.d('thread-t1') -> 'thread' -> 'acknowledgement' ->> 'outcome') = 'stale_generation',
  'a fresh reply whose handoff is still pending is not refused, though its acknowledgement was stale');
select ok(
  (pg_temp.d('thread-t1') -> 'thread' -> 'triageLockVersion') =
    to_jsonb((select triage_lock_version from app.conversations where id = pg_temp.conv('t1')))
  and pg_temp.d('thread-t1') -> 'thread' ->> 'latestReplyMessageId' = pg_temp.m('t1')::text,
  'the thread read carries the lock version a command must present and names its latest reply');
select is(
  (select pg_catalog.array_agg(key order by key collate "C")
   from pg_catalog.jsonb_object_keys(pg_temp.d('thread-t1') -> 'thread' -> 'messages' -> 0) as key),
  array['addressDiffers', 'body', 'contentAvailable', 'direction', 'isReply', 'messageId',
    'occurredAt', 'recipientAddress', 'senderAddress', 'senderDisplayName', 'senderKind',
    'stepCount', 'stepPosition', 'subject'],
  'each thread message has its fourteen keys');
select ok(
  (select message ->> 'senderKind' = 'mailbox' and message ->> 'senderDisplayName' = 'Sender Synthetic'
     and message ->> 'stepPosition' = '1' and message ->> 'stepCount' = '2'
     and message ->> 'isReply' = 'false' and message ->> 'direction' = 'outbound'
   from pg_catalog.jsonb_array_elements(pg_temp.d('thread-t1') -> 'thread' -> 'messages') as page(message)
   where message ->> 'messageId' = pg_temp.tid(700)::text),
  'the outbound step names its mailbox sender and its step position within the sequence');
select ok(
  (select message ->> 'senderKind' = 'candidate' and message ->> 'body' = 'Happy to talk, send times.'
     and message ->> 'senderAddress' = 'lead.r1@example.test' and message ->> 'isReply' = 'true'
     and message -> 'stepPosition' = 'null'::jsonb and message -> 'stepCount' = 'null'::jsonb
   from pg_catalog.jsonb_array_elements(pg_temp.d('thread-t1') -> 'thread' -> 'messages') as page(message)
   where message ->> 'messageId' = pg_temp.m('t1')::text),
  'the reply is the candidate''s, with its body and observed address');
select ok(
  (select message -> 'body' = 'null'::jsonb and message ->> 'contentAvailable' = 'false'
   from pg_catalog.jsonb_array_elements(pg_temp.d('thread-t5') -> 'thread' -> 'messages') as page(message)
   where message ->> 'messageId' = pg_temp.m('t5')::text),
  'a message whose content never arrived has a null body in the thread read');
select ok(
  (pg_temp.d('thread-u1') -> 'thread' -> 'operatorTasks' ->> 'unattributedInboundOpen') = 'true'
  and (pg_temp.d('thread-u1') -> 'thread' -> 'candidate') = 'null'::jsonb
  and (pg_temp.d('thread-u1') -> 'thread' -> 'facts' ->> 'status') = 'unmatched',
  'an unmatched thread shows Sending''s open unattributed-inbound task and no candidate');

-- ---------------------------------------------------------------------------
-- Tabs follow the label
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'relabel-t1', to_jsonb(relabelled)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.conv('t1'),
  (pg_temp.d('thread-t1') -> 'thread' ->> 'triageLockVersion')::bigint, pg_temp.tid(5001),
  pg_temp.tid(900), 'interested') as relabelled;
insert into tr values
  ('after-other', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'other', null, null, null, false, null, 50)),
  ('after-interested', private.load_triage_inbox(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', 'interested', null, null, null, false, null, 50)),
  ('after-counts', private.load_triage_counts(pg_temp.tid(11), pg_temp.tid(1), 'all_roles', pg_temp.tid(20), null, null));
set local role provena_migrator;

select ok(
  pg_temp.d('relabel-t1') ->> 'outcome' = 'relabelled'
  and not pg_temp.conv('t1') = any(pg_temp.page_ids('after-other'))
  and pg_temp.page_ids('after-interested') = array[pg_temp.conv('t1')],
  'an unlabelled matched thread sits in Other until relabelled, then moves tab');
select is(pg_temp.d('after-counts') -> 'counts',
  '{"interested": 1, "not_interested": 0, "other": 2, "unmatched": 1}'::jsonb,
  'counts follow the relabel');

-- A matched reply is not a temporary Other item while its classification is
-- pending. Exercise list, count, nav badge and the visible recovery path together.
set local role provena_migrator;
update app.conversations set triage_state='unread' where id=pg_temp.conv('t2');
update app.replies set classification_state='not_requested',classification_error_code=null
where message_id=pg_temp.m('t2');
select ok(not exists(select 1 from app.reply_classification_jobs where message_id=pg_temp.m('t2')),
  'pending fixture is hidden before any classification job exists');

create function pg_temp.capture_visibility(p_key text) returns void language plpgsql as $fn$
begin
  insert into tr values
    (p_key || '-list', private.load_triage_inbox(pg_temp.tid(12), pg_temp.tid(2),
      'all_roles','other',null,(select role_id from ts where slot=2),null,false,null,50)),
    (p_key || '-counts', private.load_triage_counts(pg_temp.tid(12), pg_temp.tid(2),
      'all_roles',null,(select role_id from ts where slot=2),null)),
    (p_key || '-badge', private.load_triage_badge(pg_temp.tid(12), pg_temp.tid(2))),
    (p_key || '-thread', private.load_triage_thread(pg_temp.tid(12),pg_temp.tid(2),pg_temp.conv('t2')));
end $fn$;
grant execute on function pg_temp.capture_visibility(text) to provena_web;
set local role provena_web;
select pg_temp.capture_visibility('pending-intake');
set local role provena_migrator;
select ok(pg_temp.page_ids('pending-intake-list')='{}'::uuid[]
  and pg_temp.d('pending-intake-counts')->'counts'->>'other'='0',
  'pre-intake unlabelled reply is absent from list and category counts');
update app.replies set classification_state='requested' where message_id=pg_temp.m('t2');
set local role provena_web;
select pg_temp.capture_visibility('pending-job');
set local role provena_migrator;
select ok(pg_temp.page_ids('pending-job-list')='{}'::uuid[]
  and pg_temp.d('pending-job-counts')->'counts'->>'other'='0'
  and pg_temp.d('pending-job-badge')->>'count'=pg_temp.d('pending-intake-badge')->>'count',
  'requested classification stays hidden from rows, counts and nav badge');
update app.replies set classification_state='failed',classification_error_code='provider_timeout'
where message_id=pg_temp.m('t2');
set local role provena_web;
select pg_temp.capture_visibility('failed-job');
set local role provena_migrator;
select ok(pg_temp.page_ids('failed-job-list')=array[pg_temp.conv('t2')]
  and pg_temp.d('failed-job-counts')->'counts'->>'other'='1'
  and (pg_temp.d('failed-job-badge')->>'count')::integer=(pg_temp.d('pending-intake-badge')->>'count')::integer+1,
  'controlled failure becomes visible in Other and contributes to the nav badge');
select is(pg_temp.d('failed-job-thread')->'thread'->'classification'->>'state','failed',
  'visible failed thread retains its classification recovery projection');
update app.replies set classification_state='not_enabled',classification_error_code=null
where message_id=pg_temp.m('t2');
set local role provena_web;
select pg_temp.capture_visibility('disabled-job');
set local role provena_migrator;
select ok(pg_temp.page_ids('disabled-job-list')=array[pg_temp.conv('t2')]
  and pg_temp.d('disabled-job-counts')->'counts'->>'other'='1',
  'disabled classifier remains visible for manual labeling');
update app.replies set classification_state='awaiting_content' where message_id=pg_temp.m('t2');
set local role provena_web;
select pg_temp.capture_visibility('awaiting-body');
set local role provena_migrator;
select ok(pg_temp.page_ids('awaiting-body-list')=array[pg_temp.conv('t2')],
  'controlled missing-content state remains visible instead of disappearing forever');
update app.replies set classification_state='not_enabled' where message_id=pg_temp.m('t2');
set local role provena_web;
insert into tr select 'manual-pending-label',to_jsonb(result)
from private.relabel_triage_thread(pg_temp.tid(12),pg_temp.tid(2),pg_temp.conv('t2'),
  (pg_temp.d('awaiting-body-thread')->'thread'->>'triageLockVersion')::bigint,
  pg_temp.tid(5002),pg_temp.tid(900),'other') result;
set local role provena_migrator;
update app.replies set classification_state='requested' where message_id=pg_temp.m('t2');
set local role provena_web;
select pg_temp.capture_visibility('manual-label');
set local role provena_migrator;
select ok(pg_temp.d('manual-pending-label')->>'outcome'='relabelled'
  and pg_temp.page_ids('manual-label-list')=array[pg_temp.conv('t2')]
  and pg_temp.d('manual-label-counts')->'counts'->>'other'='1',
  'an existing manual label remains visible even while classifier state is requested');
set local role provena_worker;
select pg_temp.reply(2,'t2-new','A later synthetic reply.',false,now());
set local role provena_web;
select pg_temp.capture_visibility('latest-pending');
set local role provena_migrator;
select ok(pg_temp.page_ids('latest-pending-list')='{}'::uuid[]
  and pg_temp.d('latest-pending-counts')->'counts'->>'other'='0',
  'visibility uses the latest reply rather than a prior reply label');
select ok(not has_function_privilege('provena_web','private.triage_conversation_is_visible(uuid)','EXECUTE')
  and not has_function_privilege('provena_worker','private.triage_conversation_is_visible(uuid)','EXECUTE'),
  'shared visibility helper remains internal to the protected reads');

select * from finish();
rollback;
