-- TRI-08, migration 2: linking and dismissing an unmatched reply, and the link
-- candidate search.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Every unmatched reply is written by `record_unattributed_inbound`, which also
-- raises Sending's `sending_unattributed_inbound:` operator task; matched
-- replies by `record_reply`; enrollment conversations by
-- `ensure_enrollment_conversation`; a blocked membership by
-- `apply_company_suppression`. Lock versions, generations and conversation ids
-- are read from the rows or results those producers wrote.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Person, contact method, published membership and enrollment (the sourcing
--   and release lanes; copied from suites 49 and 135);
-- - an archived Role or Company (no archive command exists yet);
-- - a second provider connection and an enrollment on it (no producer yet);
-- - an outbox event's publication (the generic dispatcher's write, as suite 135
--   writes it) and the classifier prompt's activation (a later seed, as 135).
--
-- Two Members linking the same reply at the same instant are serialised by
-- `lock_triage_link_scope`; a single-session suite can only show the second
-- arriving after the first. The concurrency verifier covers the race.
begin;
select plan(53);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('14200000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'unmatched-cpl-one@example.test', 'Unmatched synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'unmatched-cpl-two@example.test', 'Unmatched second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'unmatched-cpl-revoked@example.test', 'Unmatched revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Unmatched Company A', 'triage-unmatched-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Unmatched Company B', 'triage-unmatched-company-b', 'UTC', pg_temp.tid(11));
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
create temporary table tsnap(label text primary key, digest text) on commit drop;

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
create function pg_temp.mailbox(p_slot integer) returns text language plpgsql stable as $fn$
begin return (select mailbox_address from ts where slot = p_slot); end $fn$;
create function pg_temp.task(p_message uuid) returns app.operator_tasks language plpgsql stable as $fn$
begin
  return (select task from app.operator_tasks as task
    where task.dedupe_key = 'sending_unattributed_inbound:'
      || (select sending_observation_id from app.replies where message_id = p_message)
    order by task.created_at desc, (task.status = 'open') desc limit 1);
end $fn$;
create function pg_temp.participants(p_message uuid) returns text language plpgsql stable as $fn$
begin
  return (select string_agg(concat_ws(':', role, ordinal, actor_kind, person_id, contact_method_id,
      sending_inbox_id, address_snapshot), ',' order by role, ordinal)
    from app.message_participants where message_id = p_message);
end $fn$;

-- One published candidate per slot (suites 49 and 135). A slot given another
-- slot's Person publishes that Person on a further Role; `p_enrol` false stops
-- at the published membership.
create function pg_temp.slot(p_slot integer, p_company uuid, p_person_slot integer default null,
  p_enrol boolean default true)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.u' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'linker' || p_slot;
  domain_name text := 'triage-unmatched-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(coalesce(p_person_slot, p_slot) * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Unmatched fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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

  if p_person_slot is null then
    insert into app.people(id, full_name) values (person, 'Unmatched person ' || p_slot);
    insert into app.contact_methods(
      id, person_id, classification, value, normalized_value, verification_status,
      verified_at, first_seen_at, last_seen_at)
      values (ctid, person, 'personal', email, private.normalize_email(email),
        'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');
  end if;

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'triage-unmatched-fixture-' || p_slot,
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
      'triage-unmatched-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.tid(30), pmid);
  if p_enrol then
    insert into app.sequence_enrollments(
      id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
      channel, contact_method_id, status, provider_connection_id, company_id,
      sending_inbox_id, enrolled_at, idempotency_key)
      values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
        pg_temp.tid(30), p_company, iid, now() - interval '90 minutes',
        'triage-unmatched-enrollment-' || p_slot);
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(email), person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ts values (p_slot, p_company, rid, cid, vid, mid, candidacy, person,
    case when p_enrol then eid end, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

-- A further published candidate on an existing slot's Role, with no enrollment.
create function pg_temp.extra_candidate(p_slot integer, p_n integer, p_name text, p_email text)
returns uuid language plpgsql as $fn$
declare
  s ts;
  person uuid := pg_temp.tid(8000 + p_n);
  contact uuid := pg_temp.tid(8100 + p_n);
  batch uuid := pg_temp.tid(8200 + p_n);
  membership uuid := pg_temp.tid(8300 + p_n);
  candidacy uuid;
begin
  select * into s from ts where slot = p_slot;
  insert into app.people(id, full_name) values (person, p_name);
  insert into app.contact_methods(id, person_id, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
  values (contact, person, 'work', p_email, private.normalize_email(p_email), 'verified',
    now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');
  select created.candidacy_id into candidacy
  from private.open_candidacy(s.role_id, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
    published_by_member_id, idempotency_key, confirmed_at, request_hash)
  values (batch, s.campaign_id, s.version_id, pg_temp.tid(11), 'triage-unmatched-extra-' || p_n,
    now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
    candidacy_id, role_id, person_id, status, published_at, selected_contact_method_id)
  values (membership, s.campaign_id, s.version_id, batch, candidacy, s.role_id, person,
    'email_eligible', now() - interval '2 hours', contact);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', membership, null, null,
    now(), null, null, null);
  return candidacy;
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
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'unmatched-msg-' || p_key,
    p_at, null, pg_temp.sha('unmatched-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-unmatched-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'unmatched-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'unmatched-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

create function pg_temp.unmatched(p_key text, p_mailbox text, p_sender text)
returns void language plpgsql as $fn$
declare
  observation uuid;
  recorded record;
begin
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email',
    'unmatched-msg-' || p_key, now() - interval '2 hours', null, pg_temp.sha('unmatched-inbound-' || p_key),
    null, null, pg_temp.tid(900), null, null, p_mailbox, null, null, 'unmatched-msg-' || p_key,
    'unmatched-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'unmatched-msg-' || p_key, 'unmatched-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, now() - interval '2 hours', pg_temp.tid(900));
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture unmatched % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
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

-- Slot 1: enrollment with its conversation; slot 2 is slot 1's Person on
-- another Role. Slot 3: enrollment with no conversation yet. Slot 4: published,
-- never enrolled. Slot 5: already replied from the enrolled address. Slot 6:
-- accepted by intake before linking. Slot 7: suppressed. Slot 8: Company B.
-- Slot 9: archived Role.
select pg_temp.slot(1, pg_temp.tid(20));
select pg_temp.slot(2, pg_temp.tid(20), 1);
select pg_temp.slot(3, pg_temp.tid(20));
select pg_temp.slot(4, pg_temp.tid(20), null, false);
select pg_temp.slot(slot, pg_temp.tid(20)) from pg_catalog.generate_series(5, 7) as slot;
select pg_temp.slot(8, pg_temp.tid(21));
select pg_temp.slot(9, pg_temp.tid(20));
select pg_temp.keep('zed', pg_temp.extra_candidate(1, 1, 'Zed extra candidate', 'zed.extra@example.test'), null);
select pg_temp.keep('yan', pg_temp.extra_candidate(1, 2, 'Yan blocked candidate', 'yan.blocked@example.test'), null);
set constraints all immediate;
set constraints all deferred;

set local role provena_web;
insert into tr select 'suppress-7', to_jsonb(r) from private.apply_company_suppression(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'Unmatched person 7', 'manual', 'company_page',
  '[{"kind": "email", "rawValue": "lead.u7@example.test", "normalizedValue": "lead.u7@example.test"}]',
  now(), pg_temp.tid(900)) as r;
insert into tr select 'suppress-yan', to_jsonb(r) from private.apply_company_suppression(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'Yan blocked candidate', 'manual', 'company_page',
  '[{"kind": "email", "rawValue": "yan.blocked@example.test", "normalizedValue": "yan.blocked@example.test"}]',
  now(), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'ensure1', to_jsonb(made)
from private.ensure_enrollment_conversation(pg_temp.s(1, 'enrollment_id'), pg_temp.tid(900)) as made;
insert into tr select 'ensure6', to_jsonb(made)
from private.ensure_enrollment_conversation(pg_temp.s(6, 'enrollment_id'), pg_temp.tid(900)) as made;
select pg_temp.reply(5, 'r5', 'Replying from my enrolled address.', now() - interval '4 hours');
select pg_temp.unmatched('u1', pg_temp.mailbox(1), 'personal.u1@elsewhere.test');
select pg_temp.unmatched('u1z', pg_temp.mailbox(1), 'zed.extra@example.test');
select pg_temp.unmatched('u3', pg_temp.mailbox(3), 'personal.u3@elsewhere.test');
select pg_temp.unmatched('u4', pg_temp.mailbox(4), 'personal.u4@elsewhere.test');
select pg_temp.unmatched('u5', pg_temp.mailbox(5), 'personal.u5@elsewhere.test');
select pg_temp.unmatched('u6', pg_temp.mailbox(6), 'personal.u6@elsewhere.test');
select pg_temp.unmatched('u7', pg_temp.mailbox(7), 'personal.u7@elsewhere.test');
select pg_temp.unmatched('u8', pg_temp.mailbox(8), 'personal.u8@elsewhere.test');
select pg_temp.unmatched('u9', pg_temp.mailbox(9), 'personal.u9@elsewhere.test');
select pg_temp.unmatched('u10', pg_temp.mailbox(1), 'not-a-candidate@elsewhere.test');
select pg_temp.unmatched('unrouted', pg_temp.mailbox(1), 'stray@elsewhere.test');
set local role provena_migrator;

-- Retained legacy rows can lack mailbox linkage; current admission requires a known inbox.
update app.message_participants set sending_inbox_id = null, actor_kind = 'system'
where role = 'to' and message_id = pg_temp.m('unrouted');

-- Intake accepts slot 6's unmatched reply before anyone links it, and slot 5's
-- matched reply (moving that candidacy to replied), at the generations Sending wrote.
create temporary table tgen(message_id uuid primary key, generation integer) on commit drop;
grant select on tgen to provena_worker;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id in (pg_temp.m('u6'), pg_temp.m('r5'));
set local role provena_worker;
insert into tr select 'accept-u6', to_jsonb(a) from private.accept_reply_handoff(pg_temp.m('u6'),
  (select generation from tgen where message_id = pg_temp.m('u6')), false, now(), pg_temp.tid(900)) as a;
insert into tr select 'accept-r5', to_jsonb(a) from private.accept_reply_handoff(pg_temp.m('r5'),
  (select generation from tgen where message_id = pg_temp.m('r5')), false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select pg_temp.keep_thread('c' || label, pg_temp.conv(pg_temp.m(label)))
from pg_catalog.unnest(array['u1', 'u1z', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'u10', 'unrouted', 'r5']) as label;
insert into tsnap values ('participants-u1', pg_temp.participants(pg_temp.m('u1')));

-- The classifier prompt has been active since migration 20260917060000.

select ok(
  pg_temp.dv('suppress-7', 'outcome') = 'created'
  and (select status = 'blocked' from app.campaign_memberships where id = pg_temp.s(7, 'membership_id'))
  and (select status = 'blocked' from app.campaign_memberships where candidacy_id = pg_temp.k('yan'))
  and pg_temp.dv('accept-u6', 'outcome') = 'accepted'
  and (select current_pipeline_state = 'replied' from app.candidacies where id = pg_temp.s(5, 'candidacy_id'))
  and (select triage_state = 'unread' from app.conversations where id = pg_temp.k('cu1')),
  'fixtures: two memberships are blocked by suppression, one unmatched reply was accepted by intake, and the rest are unread');

-- ---------------------------------------------------------------------------
-- Link candidate search (G1, TS45)
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values
  ('search-u1z', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'), null, 20)),
  ('search-query-name', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'), '  ZED ', 20)),
  ('search-query-address', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'), 'lead.u1@', 20)),
  ('search-unrouted', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cunrouted'), null, 20)),
  ('search-matched', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cr5'), null, 20)),
  ('search-limit-0', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'), null, 0)),
  ('search-limit-21', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'), null, 21)),
  ('search-long-query', private.search_unmatched_link_candidates(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1z'),
    pg_catalog.repeat('q', 201), 20)),
  ('search-revoked', private.search_unmatched_link_candidates(pg_temp.tid(13), pg_temp.tid(3), pg_temp.k('cu1z'), null, 20));
set local role provena_migrator;

select ok(
  pg_temp.d('search-u1z') ->> 'outcome' = 'loaded'
  and pg_temp.d('search-u1z') ->> 'roleId' = pg_temp.s(1, 'role_id')::text
  and pg_temp.d('search-u1z') ->> 'roleTitle' = 'Unmatched fixture 1'
  and pg_temp.d('search-u1z') ->> 'companyName' = 'Unmatched Company A'
  and pg_temp.d('search-u1z') ->> 'senderAddress' = 'zed.extra@example.test',
  'the search resolves the Role that owns the receiving mailbox and names the sender');
select is(
  (select pg_catalog.array_agg((row_doc ->> 'candidacyId') || ':' || (row_doc ->> 'sameAddress')
     || ':' || (row_doc ->> 'address') order by ordinal)
   from pg_catalog.jsonb_array_elements(pg_temp.d('search-u1z') -> 'rows') with ordinality as page(row_doc, ordinal)),
  array[pg_temp.k('zed')::text || ':true:zed.extra@example.test',
    pg_temp.s(1, 'candidacy_id')::text || ':false:lead.u1@example.test'],
  'same address first; only eligible memberships on that Role; the blocked candidate and other Roles are absent');
select is(
  (select pg_catalog.array_agg(key order by key)
   from pg_catalog.jsonb_object_keys(pg_temp.d('search-u1z') -> 'rows' -> 0) as key),
  array['address', 'candidacyId', 'currentTitle', 'membershipStatus', 'name', 'personId', 'sameAddress'],
  'each search row has exactly its seven keys');
select ok(
  (select pg_catalog.array_agg(row_doc ->> 'candidacyId')
   from pg_catalog.jsonb_array_elements(pg_temp.d('search-query-name') -> 'rows') as page(row_doc))
    = array[pg_temp.k('zed')::text]
  and (select pg_catalog.array_agg(row_doc ->> 'candidacyId')
       from pg_catalog.jsonb_array_elements(pg_temp.d('search-query-address') -> 'rows') as page(row_doc))
    = array[pg_temp.s(1, 'candidacy_id')::text],
  'the query filters by name case-insensitively after trimming, and by address');
select is(
  (pg_temp.d('search-unrouted') ->> 'outcome') || ',' || (pg_temp.d('search-matched') ->> 'outcome') || ','
    || (pg_temp.d('search-limit-0') ->> 'outcome') || ',' || (pg_temp.d('search-limit-21') ->> 'outcome') || ','
    || (pg_temp.d('search-long-query') ->> 'outcome') || ',' || (pg_temp.d('search-revoked') ->> 'outcome'),
  'role_unresolved,not_found,invalid_request,invalid_request,invalid_request,actor_forbidden',
  'the search refuses an unresolved mailbox, a matched thread, a bad limit, a long query and a revoked Member');

-- ---------------------------------------------------------------------------
-- Link refusals write nothing
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values ('facet-1-before', private.load_member_sending_facets(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.s(1, 'campaign_id'), '{}'::uuid[]));
set local role provena_migrator;

insert into tsnap values ('link-refusals-before', md5(concat_ws('|',
  (select string_agg(t::text, ',' order by t.id) from app.conversations as t),
  (select string_agg(t::text, ',' order by t.message_id) from app.replies as t),
  (select string_agg(t::text, ',' order by t.id) from app.messages as t),
  (select string_agg(t::text, ',' order by t.id) from app.enrollment_control_transitions as t),
  (select string_agg(t::text, ',' order by t.id) from app.candidate_state_events as t),
  (select string_agg(t::text, ',' order by t.id) from app.operator_tasks as t))));
set local role provena_web;
insert into tr select 'ln-null-key', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cu1'), null, pg_temp.tid(900), true) as r;
insert into tr select 'ln-negative-version', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), -1, pg_temp.tid(5001), pg_temp.tid(900), true) as r;
insert into tr select 'ln-unknown', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4242), pg_temp.s(1, 'candidacy_id'), 0, pg_temp.tid(5002), pg_temp.tid(900), true) as r;
insert into tr select 'ln-revoked', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5003), pg_temp.tid(900), true) as r;
insert into tr select 'ln-matched', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('r5'), pg_temp.s(5, 'candidacy_id'), pg_temp.kn('cr5'), pg_temp.tid(5004), pg_temp.tid(900), true) as r;
insert into tr select 'ln-other-role', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(3, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5005), pg_temp.tid(900), true) as r;
insert into tr select 'ln-other-company', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(8, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5006), pg_temp.tid(900), true) as r;
insert into tr select 'ln-unrouted', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('unrouted'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cunrouted'), pg_temp.tid(5007), pg_temp.tid(900), true) as r;
insert into tr select 'ln-blocked', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u7'), pg_temp.s(7, 'candidacy_id'), pg_temp.kn('cu7'), pg_temp.tid(5008), pg_temp.tid(900), true) as r;
insert into tr select 'ln-stale', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u3'), pg_temp.s(3, 'candidacy_id'), pg_temp.kn('cu3') + 1, pg_temp.tid(5009), pg_temp.tid(900), true) as r;
set local role provena_migrator;

select is(pg_temp.dv('ln-null-key', 'outcome') || ',' || pg_temp.dv('ln-negative-version', 'outcome'),
  'invalid_request,invalid_request', 'a missing key or a negative version is an invalid request');
select is(pg_temp.dv('ln-unknown', 'outcome') || ',' || pg_temp.dv('ln-revoked', 'outcome'),
  'not_found,actor_forbidden', 'an unknown reply is not found and a revoked Member is forbidden');
select is(pg_temp.dv('ln-matched', 'outcome'), 'not_unmatched', 'a matched reply cannot be linked');
select is(
  pg_temp.dv('ln-other-role', 'outcome') || ',' || pg_temp.dv('ln-other-company', 'outcome') || ','
    || pg_temp.dv('ln-unrouted', 'outcome'),
  'candidate_not_on_role,candidate_not_on_role,candidate_not_on_role',
  'G2: a candidate of another Role or Company, or a reply whose mailbox resolves to no Role, is refused by name');
select is(pg_temp.dv('ln-blocked', 'outcome'), 'membership_not_eligible',
  'a candidate whose membership is blocked is no longer linkable');
select ok(pg_temp.dv('ln-stale', 'outcome') = 'triage_conflict'
    and (pg_temp.dv('ln-stale', 'triage_lock_version'))::bigint = pg_temp.kn('cu3'),
  'a stale version conflicts and returns the current one');
select is(
  md5(concat_ws('|',
    (select string_agg(t::text, ',' order by t.id) from app.conversations as t),
    (select string_agg(t::text, ',' order by t.message_id) from app.replies as t),
    (select string_agg(t::text, ',' order by t.id) from app.messages as t),
    (select string_agg(t::text, ',' order by t.id) from app.enrollment_control_transitions as t),
    (select string_agg(t::text, ',' order by t.id) from app.candidate_state_events as t),
    (select string_agg(t::text, ',' order by t.id) from app.operator_tasks as t))),
  (select digest from tsnap where label = 'link-refusals-before'),
  'every refused link wrote no conversation, reply, message, transition, state event or task change');

-- ---------------------------------------------------------------------------
-- Link into an enrollment's existing conversation (V1-TRI-36, G3, G4, X1)
-- ---------------------------------------------------------------------------

select pg_temp.keep('observation-u1', (select sending_observation_id from app.replies where message_id = pg_temp.m('u1')), null);
select pg_temp.keep_thread('target-1-before', (pg_temp.d('ensure1') ->> 'conversation_id')::uuid);
insert into tk select 'events-1', null, pg_catalog.count(*) from app.candidate_state_events
where candidacy_id = pg_temp.s(1, 'candidacy_id');
set local role provena_web;
insert into tr select 'ln-1', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5101), pg_temp.tid(900), true) as r;
insert into tr select 'ln-1-replay', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5101), pg_temp.tid(900), true) as r;
insert into tr select 'ln-1-second-member', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u1'), pg_temp.s(1, 'candidacy_id'), pg_temp.kn('cu1'), pg_temp.tid(5102), pg_temp.tid(900), true) as r;
insert into tr select 'ln-1-other-candidacy', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u1'), pg_temp.k('zed'), pg_temp.kn('cu1'), pg_temp.tid(5103), pg_temp.tid(900), true) as r;
insert into tr values ('facet-1-after', private.load_member_sending_facets(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.s(1, 'campaign_id'), '{}'::uuid[]));
set local role provena_migrator;
select pg_temp.keep('target-1', (pg_temp.d('ensure1') ->> 'conversation_id')::uuid, null);

select ok(
  pg_temp.dv('ln-1', 'outcome') = 'linked' and pg_temp.dv('ln-1', 'was_replayed') = 'false'
  and pg_temp.du('ln-1', 'conversation_id') = pg_temp.k('target-1')
  and not exists(select 1 from app.conversations where id = pg_temp.k('cu1'))
  and pg_temp.conv(pg_temp.m('u1')) = pg_temp.k('target-1'),
  'C8/C9: the reply moves into the enrollment''s conversation, the emptied one is deleted and the surviving id is returned');
select ok(
  (select message.company_id = pg_temp.tid(20) and message.role_id = pg_temp.s(1, 'role_id')
     and message.candidacy_id = pg_temp.s(1, 'candidacy_id') and message.person_id = pg_temp.s(1, 'person_id')
   from app.messages as message where message.id = pg_temp.m('u1'))
  and pg_temp.participants(pg_temp.m('u1')) = (select digest from tsnap where label = 'participants-u1'),
  'the message takes its owner while its from and to participants stay the evidence they were');
select ok(
  (select reply.match_status = 'manually_matched' and reply.campaign_id = pg_temp.s(1, 'campaign_id')
     and reply.linked_from_address = 'personal.u1@elsewhere.test'
     and reply.triage_accept_actor = 'member' and reply.triage_accepted_by_member_id = pg_temp.tid(11)
     and reply.triage_accepted_at = pg_catalog.transaction_timestamp()
   from app.replies as reply where reply.message_id = pg_temp.m('u1')),
  'the reply is manually matched from its sending address and accepted by the linking Member');
select ok(
  (select status = 'replied' and completed_at is not null
   from app.sequence_enrollments where id = pg_temp.s(1, 'enrollment_id'))
  and (select status = 'completed' from app.campaign_memberships where id = pg_temp.s(1, 'membership_id'))
  and (select pg_catalog.count(*) = 1 from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.s(1, 'enrollment_id') and kind = 'stop' and cause = 'reply'),
  'X1: Sending''s stop helper ends the enrollment and queues its stop, as a matched reply would');
select ok(
  (select status = 'stopping' from app.sequence_enrollments where id = pg_temp.s(2, 'enrollment_id'))
  and exists(select 1 from app.enrollment_holds where sequence_enrollment_id = pg_temp.s(2, 'enrollment_id')
    and cause = 'replied_on_other_role' and cleared_at is null)
  and (select pg_catalog.count(*) = 1 from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.s(2, 'enrollment_id') and cause = 'replied_on_other_role'),
  'X1: the Person''s live enrollment on another Role is held and stopping');
select ok(
  (select pg_catalog.count(*) = pg_temp.kn('events-1') + 1 from app.candidate_state_events
   where candidacy_id = pg_temp.s(1, 'candidacy_id'))
  and (select event.to_state = 'replied' and event.actor_kind = 'member' and event.actor_member_id = pg_temp.tid(11)
         and event.source_type = 'reply' and event.source_id = pg_temp.m('u1')
       from app.candidate_state_events as event
       where event.candidacy_id = pg_temp.s(1, 'candidacy_id') and event.to_state = 'replied'),
  'I3: the candidacy reaches replied as the linking Member''s action, sourced from the reply');
select ok(
  (select job.trigger_kind = 'intake' and job.requested_by_member_id is null and job.completed_at is null
   from app.reply_classification_jobs as job where job.message_id = pg_temp.m('u1'))
  and (select classification_state = 'requested' from app.replies where message_id = pg_temp.m('u1')),
  'a linked reply is queued for classification at intake, spending no Member retry');
select ok(
  (select task.status = 'completed' and task.completed_at is not null from pg_temp.task(pg_temp.m('u1')) as task)
  and exists(select 1 from app.audit_events where action = 'operator_task.completed'
    and after_json ->> 'resolutionCode' = 'reply_linked'),
  'G4: Sending''s unattributed-inbound task is completed as linked');
select ok(
  (select conversation.triage_lock_version = (pg_temp.dv('ln-1', 'triage_lock_version'))::bigint
     and conversation.triage_lock_version > pg_temp.kn('target-1-before')
     and conversation.triage_last_actor_member_id = pg_temp.tid(11)
     and conversation.triage_state = 'unread' and conversation.status = 'open'
   from app.conversations as conversation where conversation.id = pg_temp.k('target-1')),
  'the surviving thread is unread, names the linking Member and carries the returned version');
select ok(exists(select 1 from app.audit_events
    where action = 'triage.unmatched_reply_linked' and member_id = pg_temp.tid(11)
      and resource_type = 'reply' and resource_id = pg_temp.m('u1')
      and after_json ->> 'sourceConversationId' = pg_temp.k('cu1')::text
      and after_json ->> 'targetConversationId' = pg_temp.k('target-1')::text
      and after_json ->> 'enrollmentId' = pg_temp.s(1, 'enrollment_id')::text
      and after_json ->> 'transitionOutcome' is not null
      and after_json::text not like '%elsewhere.test%'),
  'the link is audited with both conversations and the enrollment, and without any address');
select ok(
  pg_temp.dv('ln-1-replay', 'outcome') = 'linked' and pg_temp.dv('ln-1-replay', 'was_replayed') = 'true'
  and pg_temp.dv('ln-1-replay', 'conversation_id') = pg_temp.dv('ln-1', 'conversation_id'),
  'C9: a lost-response retry replays even though the conversation it started from is gone');
select ok(
  pg_temp.dv('ln-1-second-member', 'outcome') = 'already_linked'
  and pg_temp.du('ln-1-second-member', 'conversation_id') = pg_temp.k('target-1')
  and pg_temp.dv('ln-1-second-member', 'triage_lock_version') = pg_temp.dv('ln-1', 'triage_lock_version')
  and pg_temp.dv('ln-1-other-candidacy', 'outcome') = 'not_unmatched',
  'a second Member linking the same candidate converges on the surviving thread; another candidate is refused');
select ok(
  (select pg_catalog.count(*) = 1 from app.candidate_state_events
   where candidacy_id = pg_temp.s(1, 'candidacy_id') and to_state = 'replied')
  and (select pg_catalog.count(*) = 1 from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.s(2, 'enrollment_id')),
  'the replay and the converging link wrote no second transition');
select is(
  (pg_temp.d('facet-1-after') #>> '{summary,unmatchedReplyCount}')::integer,
  (pg_temp.d('facet-1-before') #>> '{summary,unmatchedReplyCount}')::integer - 1,
  'the Role''s unmatched reply count drops by the linked reply');

set local role provena_web;
insert into tr values ('thread-target-1', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('target-1')));
set local role provena_migrator;
select ok(
  (select message ->> 'senderKind' = 'candidate' and message ->> 'senderDisplayName' = 'Unmatched person 1'
     and message ->> 'senderAddress' = 'personal.u1@elsewhere.test'
   from pg_catalog.jsonb_array_elements(pg_temp.d('thread-target-1') #> '{thread,messages}') as page(message)
   where message ->> 'messageId' = pg_temp.m('u1')::text)
  and pg_temp.d('thread-target-1') #>> '{thread,latestReplyMessageId}' = pg_temp.m('u1')::text
  and pg_temp.d('thread-target-1') #>> '{thread,candidacyId}' = pg_temp.s(1, 'candidacy_id')::text,
  'the thread read shows the linked reply as the candidate''s, from the address it came from');

-- Intake reaches the reply after the link, once its generation is published.
update app.outbox_events as event_row set status = 'succeeded', published_at = now()
from app.reply_classification_handoffs as handoff
where handoff.message_id = pg_temp.m('u1') and event_row.id = handoff.current_outbox_event_id;
delete from tgen;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id = pg_temp.m('u1');
set local role provena_worker;
insert into tr select 'accept-u1-after-link', to_jsonb(a) from private.accept_reply_handoff(pg_temp.m('u1'),
  (select generation from tgen), true, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;
select ok(
  pg_temp.dv('accept-u1-after-link', 'outcome') = 'already_accepted'
  and pg_temp.dv('accept-u1-after-link', 'acknowledgement') = 'accepted'
  and (select triage_accept_actor = 'member' from app.replies where message_id = pg_temp.m('u1')),
  'intake arriving after a link finds the reply accepted, acknowledges Sending and keeps the Member acceptance');

-- #496: a late body for the linked email still settles against its original owner.
set local role provena_worker;
insert into tr select 'late-unattributed-u1', to_jsonb(c) from (
  select attached.* from private.record_sending_observation(
    pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email',
    'unmatched-msg-u1', now() - interval '2 hours', null, pg_temp.sha('unmatched-late-u1'),
    null, null, pg_temp.tid(900), null, null, pg_temp.mailbox(1), null, null, 'unmatched-msg-u1',
    'unmatched-thread-u1', 'Who is this?', false, 'Who is this?', 'personal.u1@elsewhere.test', false) as observed
  cross join lateral private.record_reply_content(observed.observation_id, pg_temp.tid(30), 'unmatched-msg-u1',
    'unmatched-thread-u1', 'Who is this?', 'Who is this?', 'personal.u1@elsewhere.test', pg_temp.mailbox(1),
    now() - interval '2 hours', false, pg_temp.tid(900)) as attached) as c;
insert into tr select 'late-reply-kind-u1', to_jsonb(c) from (
  select attached.* from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email',
    'unmatched-msg-u1', now() - interval '2 hours', null, pg_temp.sha('unmatched-late-reply-u1'),
    pg_temp.s(1, 'enrollment_id'), null, pg_temp.tid(900), null, 'triage-unmatched-campaign-1', pg_temp.mailbox(1),
    'lead.u1@example.test', null, 'unmatched-msg-u1',
    'unmatched-thread-u1', 'Who is this?', false, 'Who is this?', 'personal.u1@elsewhere.test', false) as observed
  cross join lateral private.record_reply_content(observed.observation_id, pg_temp.tid(30), 'unmatched-msg-u1',
    'unmatched-thread-u1', 'Who is this?', 'Who is this?', 'personal.u1@elsewhere.test', pg_temp.mailbox(1),
    now() - interval '2 hours', false, pg_temp.tid(900)) as attached) as c;
set local role provena_migrator;
select ok(
  pg_temp.dv('late-unattributed-u1', 'outcome') = 'already_available'
  and pg_temp.du('late-unattributed-u1', 'message_id') = pg_temp.m('u1')
  and pg_temp.dv('late-reply-kind-u1', 'outcome') = 'owner_conflict',
  'a later unattributed observation of the linked email settles; a matched-reply observation of it is an owner conflict');

-- ---------------------------------------------------------------------------
-- Link variants
-- ---------------------------------------------------------------------------

insert into tk select 'transitions-5', null, pg_catalog.count(*) from app.enrollment_control_transitions
where sequence_enrollment_id = pg_temp.s(5, 'enrollment_id');
set local role provena_web;
insert into tr select 'ln-3', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u3'), pg_temp.s(3, 'candidacy_id'), pg_temp.kn('cu3'), pg_temp.tid(5201), pg_temp.tid(900), false) as r;
insert into tr select 'ln-4', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u4'), pg_temp.s(4, 'candidacy_id'), pg_temp.kn('cu4'), pg_temp.tid(5202), pg_temp.tid(900), false) as r;
insert into tr select 'ln-5', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u5'), pg_temp.s(5, 'candidacy_id'), pg_temp.kn('cu5'), pg_temp.tid(5203), pg_temp.tid(900), false) as r;
insert into tr select 'ln-6', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u6'), pg_temp.s(6, 'candidacy_id'), pg_temp.kn('cu6'), pg_temp.tid(5204), pg_temp.tid(900), false) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('ln-3', 'outcome') = 'linked'
  and pg_temp.du('ln-3', 'conversation_id') = (select conversation_id from app.enrollment_conversations
    where sequence_enrollment_id = pg_temp.s(3, 'enrollment_id'))
  and pg_temp.du('ln-3', 'conversation_id') <> pg_temp.k('cu3')
  and not exists(select 1 from app.conversations where id = pg_temp.k('cu3'))
  and pg_temp.conv(pg_temp.m('u3')) = pg_temp.du('ln-3', 'conversation_id'),
  'an enrollment with no conversation yet gets one from Sending''s own producer, and the reply moves into it');
select ok(
  pg_temp.dv('ln-4', 'outcome') = 'linked' and pg_temp.du('ln-4', 'conversation_id') = pg_temp.k('cu4')
  and (select conversation.status = 'open' and conversation.company_id = pg_temp.tid(20)
         and conversation.role_id = pg_temp.s(4, 'role_id')
         and conversation.candidacy_id = pg_temp.s(4, 'candidacy_id')
         and conversation.campaign_id = pg_temp.s(4, 'campaign_id')
       from app.conversations as conversation where conversation.id = pg_temp.k('cu4'))
  and (select status = 'email_eligible' from app.campaign_memberships where id = pg_temp.s(4, 'membership_id')),
  'a candidate never enrolled keeps the unmatched conversation, converted in place, and no stop runs');
select ok(
  pg_temp.dv('ln-5', 'outcome') = 'linked'
  and pg_temp.du('ln-5', 'conversation_id') = pg_temp.k('cr5')
  and not exists(select 1 from app.conversations where id = pg_temp.k('cu5'))
  and (select pg_catalog.count(*) from app.enrollment_control_transitions
       where sequence_enrollment_id = pg_temp.s(5, 'enrollment_id')) = pg_temp.kn('transitions-5')
  and exists(select 1 from app.audit_events where action = 'triage.unmatched_reply_linked'
    and resource_id = pg_temp.m('u5')
    and after_json ->> 'transitionOutcome' = 'illegal_transition'),
  'an enrollment that already replied folds the reply into its thread, runs no second stop and records the refused transition');
select ok(
  pg_temp.dv('ln-6', 'outcome') = 'linked'
  and (select reply.triage_accept_actor = 'system' and reply.triage_accepted_by_member_id is null
         and reply.match_status = 'manually_matched'
       from app.replies as reply where reply.message_id = pg_temp.m('u6'))
  and (select classification_state = 'not_enabled' from app.replies where message_id = pg_temp.m('u6')),
  'a reply intake already accepted keeps its system acceptance; the classifier gate the web passed is honoured');
select throws_ok(
  pg_catalog.format($sql$update app.replies set triage_accept_actor = 'member', triage_accepted_by_member_id = null
    where message_id = %L$sql$, pg_temp.m('u6')),
  '23514', null,
  'a Member acceptance must name the Member');

-- ---------------------------------------------------------------------------
-- Link from an unmatched conversation holding several replies
-- ---------------------------------------------------------------------------

-- Sending's thread binding merges unmatched conversations that share a
-- provider thread, whoever sent each reply. Two candidates on slot 4's Role,
-- never enrolled: Xia's reply shares a thread with a stranger's, and Wen's
-- two replies share one.
select pg_temp.keep('xia', pg_temp.extra_candidate(4, 3, 'Xia split candidate', 'xia.split@example.test'), null);
select pg_temp.keep('wen', pg_temp.extra_candidate(4, 4, 'Wen same candidate', 'wen.same@example.test'), null);
set local role provena_worker;
select pg_temp.unmatched('u12a', pg_temp.mailbox(4), 'xia.split@example.test');
select pg_temp.unmatched('u12b', pg_temp.mailbox(4), 'stranger.split@elsewhere.test');
select pg_temp.unmatched('u13a', pg_temp.mailbox(4), 'wen.same@example.test');
select pg_temp.unmatched('u13b', pg_temp.mailbox(4), 'WEN.SAME@example.test');
set local role provena_migrator;
select pg_temp.keep('conv-' || label, pg_temp.conv(pg_temp.m(label)), null)
from pg_catalog.unnest(array['u12a', 'u12b', 'u13a', 'u13b']) as label;
set local role provena_worker;
insert into tr select 'bind-' || label, to_jsonb(b)
from pg_catalog.unnest(array['u12a', 'u12b', 'u13a', 'u13b']) with ordinality as page(label, ordinal)
cross join lateral private.bind_sending_conversation_thread(pg_temp.k('conv-' || label),
  'triage-shared-thread-' || pg_catalog.left(label, 3), pg_temp.tid(30)) as b
order by page.ordinal;
set local role provena_migrator;
select pg_temp.keep_thread('c12', pg_temp.conv(pg_temp.m('u12a')));
select pg_temp.keep_thread('c13', pg_temp.conv(pg_temp.m('u13a')));

set local role provena_web;
insert into tr select 'ln-12', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u12a'), pg_temp.k('xia'), pg_temp.kn('c12'), pg_temp.tid(5251), pg_temp.tid(900), false) as r;
insert into tr select 'ln-13', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u13a'), pg_temp.k('wen'), pg_temp.kn('c13'), pg_temp.tid(5252), pg_temp.tid(900), false) as r;
set local role provena_migrator;

select ok(
  pg_temp.d('bind-u12b') #>> '{}' = 'merged' and pg_temp.d('bind-u13b') #>> '{}' = 'merged'
  and pg_temp.conv(pg_temp.m('u12b')) = pg_temp.k('c12')
  and pg_temp.dv('ln-12', 'outcome') = 'linked'
  and pg_temp.du('ln-12', 'conversation_id') <> pg_temp.k('c12')
  and pg_temp.conv(pg_temp.m('u12a')) = pg_temp.du('ln-12', 'conversation_id')
  and (select conversation.status = 'open' and conversation.candidacy_id = pg_temp.k('xia')
         and conversation.role_id = pg_temp.s(4, 'role_id') and conversation.campaign_id = pg_temp.s(4, 'campaign_id')
         and conversation.external_thread_id is null and conversation.triage_state is not null
         and conversation.last_inbound_at = (select received_at from app.replies where message_id = pg_temp.m('u12a'))
         and conversation.triage_lock_version = (pg_temp.dv('ln-12', 'triage_lock_version'))::bigint
       from app.conversations as conversation where conversation.id = pg_temp.du('ln-12', 'conversation_id')),
  'a reply sharing an unmatched conversation with another sender moves alone into a new conversation on the candidacy');
select ok(
  (select conversation.status = 'unmatched' and conversation.candidacy_id is null
     and conversation.external_thread_id = 'triage-shared-thread-u12'
     and conversation.triage_lock_version > pg_temp.kn('c12')
   from app.conversations as conversation where conversation.id = pg_temp.k('c12'))
  and (select pg_catalog.array_agg(message.id) from app.messages as message
       where message.conversation_id = pg_temp.k('c12')) = array[pg_temp.m('u12b')]
  and (select match_status = 'unmatched' and linked_from_address is null
       from app.replies where message_id = pg_temp.m('u12b'))
  and (select match_status = 'manually_matched' and linked_from_address = 'xia.split@example.test'
       from app.replies where message_id = pg_temp.m('u12a')),
  'the stranger''s reply stays unmatched in the original conversation, whose version moves');
select ok(
  pg_temp.dv('ln-13', 'outcome') = 'linked'
  and pg_temp.du('ln-13', 'conversation_id') = pg_temp.k('c13')
  and pg_temp.conv(pg_temp.m('u13b')) = pg_temp.k('c13')
  and (select status = 'open' and candidacy_id = pg_temp.k('wen') from app.conversations where id = pg_temp.k('c13')),
  'a conversation whose other replies all came from the same address is converted in place');

-- A second provider connection has no producer yet: the enrollment's
-- connection is written directly to reach the guard.
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(31), 'instantly', 'company', pg_temp.tid(20)::text, 'Synthetic second sending',
  'connected', now(), '{}', '{}', pg_temp.tid(20), pg_temp.tid(11));
select pg_temp.slot(10, pg_temp.tid(20));
set constraints all immediate;
set constraints all deferred;
update app.sequence_enrollments set provider_connection_id = pg_temp.tid(31)
where id = pg_temp.s(10, 'enrollment_id');
set local role provena_worker;
select pg_temp.unmatched('u14', pg_temp.mailbox(10), 'personal.u14@elsewhere.test');
set local role provena_migrator;
select pg_temp.keep_thread('cu14', pg_temp.conv(pg_temp.m('u14')));
insert into tk select 'conversations-before-14', null, pg_catalog.count(*) from app.conversations;
set local role provena_web;
insert into tr select 'ln-14', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u14'), pg_temp.s(10, 'candidacy_id'), pg_temp.kn('cu14'), pg_temp.tid(5253), pg_temp.tid(900), false) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ln-14', 'outcome') = 'provider_connection_mismatch'
  and (select pg_catalog.count(*) from app.conversations) = pg_temp.kn('conversations-before-14')
  and not exists(select 1 from app.enrollment_conversations where sequence_enrollment_id = pg_temp.s(10, 'enrollment_id'))
  and (select match_status = 'unmatched' from app.replies where message_id = pg_temp.m('u14'))
  and (select triage_lock_version = pg_temp.kn('cu14') from app.conversations where id = pg_temp.k('cu14')),
  'an enrollment on another provider connection is refused by name before any conversation is written');

-- ---------------------------------------------------------------------------
-- Dismiss (G3, G4) and the operator reopen
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('cr5-now', pg_temp.k('cr5'));
set local role provena_web;
insert into tr select 'ds-stale', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu10'), pg_temp.kn('cu10') + 1, pg_temp.tid(5301), pg_temp.tid(900), null) as r;
insert into tr select 'ds-matched', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cr5'), pg_temp.kn('cr5-now'),
  pg_temp.tid(5302), pg_temp.tid(900), null) as r;
insert into tr select 'ds-too-long', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu10'), pg_temp.kn('cu10'), pg_temp.tid(5303), pg_temp.tid(900), pg_catalog.repeat('n', 2001)) as r;
insert into tr select 'ds-revoked', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('cu10'), pg_temp.kn('cu10'), pg_temp.tid(5304), pg_temp.tid(900), null) as r;
insert into tr select 'ds-10', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu10'), pg_temp.kn('cu10'), pg_temp.tid(5310), pg_temp.tid(900), '  A recruiter from another agency.  ') as r;
insert into tr select 'ds-10-replay', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu10'), pg_temp.kn('cu10'), pg_temp.tid(5310), pg_temp.tid(900), '  A recruiter from another agency.  ') as r;
insert into tr select 'ds-10-again', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('cu10'), (pg_temp.dv('ds-10', 'triage_lock_version'))::bigint, pg_temp.tid(5311), pg_temp.tid(900), null) as r;
insert into tr select 'ln-dismissed', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.m('u10'), pg_temp.k('zed'), (pg_temp.dv('ds-10', 'triage_lock_version'))::bigint, pg_temp.tid(5312),
  pg_temp.tid(900), true) as r;
insert into tr values ('thread-10', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu10')));
set local role provena_migrator;

select is(
  pg_temp.dv('ds-stale', 'outcome') || ',' || pg_temp.dv('ds-matched', 'outcome') || ','
    || pg_temp.dv('ds-too-long', 'outcome') || ',' || pg_temp.dv('ds-revoked', 'outcome'),
  'triage_conflict,not_unmatched,invalid_request,actor_forbidden',
  'Dismiss refuses a stale version, a matched thread, an over-long note and a revoked Member');
select ok(
  pg_temp.dv('ds-10', 'outcome') = 'dismissed'
  and (select edge.type = 'not_a_candidate' and edge.status = 'resolved' and edge.resolved_at is not null
         and edge.candidacy_id is null and edge.reply_message_id = pg_temp.m('u10')
         and edge.assigned_member_id = pg_temp.tid(11)
         and edge.details_json ->> 'detail' = 'A recruiter from another agency.'
       from app.triage_edge_cases as edge where edge.id = pg_temp.du('ds-10', 'edge_case_id')),
  'C6: the dismissal is a resolved not_a_candidate record with the trimmed note');
select ok(
  (select conversation.triage_state = 'handled' and conversation.close_outcome = 'dismissed'
     and conversation.status = 'unmatched'
     and conversation.close_reason_summary = 'A recruiter from another agency.'
     and conversation.close_reason_source = 'text'
   from app.conversations as conversation where conversation.id = pg_temp.k('cu10'))
  and (select close_outcome = 'dismissed' and triage_status = 'handled' from app.replies where message_id = pg_temp.m('u10'))
  and (select task.status = 'dismissed' from pg_temp.task(pg_temp.m('u10')) as task),
  'G4: the thread and reply close as dismissed and Sending''s task is dismissed');
select ok(
  pg_temp.d('thread-10') #> '{thread,edgeTag}' = 'null'::jsonb
  and pg_temp.d('thread-10') #> '{thread,facts,edgeTag}' = 'null'::jsonb
  and pg_temp.d('thread-10') #>> '{thread,closing,text}' = 'A recruiter from another agency.'
  and pg_temp.d('thread-10') #>> '{thread,closing,closeOutcome}' = 'dismissed',
  'the dismissal never reads as a tag, and the closing text is its note');
select ok(
  pg_temp.dv('ds-10-replay', 'was_replayed') = 'true'
  and pg_temp.dv('ds-10-replay', 'edge_case_id') = pg_temp.dv('ds-10', 'edge_case_id')
  and pg_temp.dv('ds-10-again', 'outcome') = 'already_dismissed'
  and pg_temp.dv('ln-dismissed', 'outcome') = 'membership_not_eligible'
  and (select pg_catalog.count(*) = 1 from app.triage_edge_cases where reply_message_id = pg_temp.m('u10')),
  'a replay returns the same record, a second Dismiss finds it dismissed, and a dismissed reply cannot be linked');
select ok(exists(select 1 from app.audit_events
    where action = 'triage.unmatched_reply_dismissed' and member_id = pg_temp.tid(11)
      and after_json ->> 'edgeCaseId' = pg_temp.dv('ds-10', 'edge_case_id')
      and after_json ->> 'hasNote' = 'true' and after_json::text not like '%another agency%'),
  'the dismissal is audited without its note');

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.reopen_dismissed_unmatched_reply(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.reopen_dismissed_unmatched_reply(uuid,uuid)', 'EXECUTE'),
  'neither runtime can reopen a dismissal: the operator runbook runs it as an administrator');
select pg_temp.keep_thread('cu10-dismissed', pg_temp.k('cu10'));
-- The runbook's administrator session.
insert into tr select 'reopen-10', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.reopen_dismissed_unmatched_reply(pg_temp.k('cu10'), pg_temp.tid(900)) as r;
insert into tr select 'reopen-10-again', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.reopen_dismissed_unmatched_reply(pg_temp.k('cu10'), pg_temp.tid(900)) as r;
insert into tr select 'reopen-unknown', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.reopen_dismissed_unmatched_reply(pg_temp.tid(4242), pg_temp.tid(900)) as r;

select ok(
  pg_temp.dv('reopen-10', 'outcome') = 'reopened'
  and (select conversation.triage_state = 'unread' and conversation.reopened_from_outcome = 'dismissed'
         and conversation.reopened_at is not null
         and conversation.triage_lock_version = pg_temp.kn('cu10-dismissed') + 1
         and conversation.triage_last_actor_member_id is null
       from app.conversations as conversation where conversation.id = pg_temp.k('cu10'))
  and (select triage_status = 'open' and close_outcome is null from app.replies where message_id = pg_temp.m('u10')),
  'the runbook reopen returns the thread to unread with a new version and reopens its reply');
select ok(
  exists(select 1 from app.operator_tasks as task
    where task.dedupe_key = 'sending_unattributed_inbound:'
      || (select sending_observation_id from app.replies where message_id = pg_temp.m('u10'))
      and task.status = 'open')
  and exists(select 1 from app.audit_events where action = 'triage.unmatched_reply_reopened'
    and actor_kind = 'system'),
  'the reopen raises Sending''s task again and is audited as a system action');
select is(pg_temp.dv('reopen-10-again', 'outcome') || ',' || pg_temp.dv('reopen-unknown', 'outcome'),
  'not_dismissed,not_found', 'reopening twice finds nothing dismissed, and an unknown thread is not found');
select throws_ok(
  'select * from private.reopen_dismissed_unmatched_reply(null, ''14200000-0000-4000-8000-000000000900'')',
  '22023', null, 'the operator reopen refuses a missing thread id as invalid input');

savepoint operator_relink_test;
select pg_temp.keep_thread('cu10-reopened', pg_temp.k('cu10'));
set local role provena_web;
insert into tr select 'ln-after-operator-reopen', to_jsonb(r) from private.link_unmatched_reply(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('u10'), pg_temp.s(1, 'candidacy_id'),
  pg_temp.kn('cu10-reopened'), pg_temp.tid(5313), pg_temp.tid(900), false) as r;
set local role provena_migrator;
select ok(pg_temp.dv('ln-after-operator-reopen', 'outcome') = 'linked'
  and exists(select 1 from app.triage_edge_cases where reply_message_id = pg_temp.m('u10')
    and type = 'not_a_candidate' and status = 'resolved'),
  'an explicit operator reopen restores link eligibility while retaining the dismissal audit record');
rollback to savepoint operator_relink_test;
release savepoint operator_relink_test;

-- ---------------------------------------------------------------------------
-- Not interested on a linked thread
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('target-1-ni', pg_temp.k('target-1'));
set local role provena_web;
insert into tr select 'ni-1', to_jsonb(r) from private.close_triage_thread_not_interested(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('target-1'), pg_temp.kn('target-1-ni'), pg_temp.tid(5501), pg_temp.tid(900), '["not_looking"]', null) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('ni-1', 'outcome') = 'closed_not_interested'
  and (select pg_catalog.array_agg(identifier.kind || '=' || identifier.normalized_value
         order by identifier.kind, identifier.normalized_value)
       from app.company_suppression_identifiers as identifier
       where identifier.suppression_id = pg_temp.du('ni-1', 'suppression_id'))
    = array['email=lead.u1@example.test', 'email=personal.u1@elsewhere.test'],
  'Not interested on a linked thread also suppresses the address the linked reply came from');

-- ---------------------------------------------------------------------------
-- Archived owners refuse
-- ---------------------------------------------------------------------------

update app.roles set status = 'archived', archived_at = now() where id = pg_temp.s(9, 'role_id');
update app.companies set status = 'archived', archived_at = now() where id = pg_temp.tid(21);
set local role provena_web;
insert into tr select 'ln-9-archived', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u9'), pg_temp.s(9, 'candidacy_id'), pg_temp.kn('cu9'), pg_temp.tid(5401), pg_temp.tid(900), true) as r;
insert into tr select 'ds-9-archived', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu9'), pg_temp.kn('cu9'), pg_temp.tid(5402), pg_temp.tid(900), null) as r;
insert into tr select 'ln-8-company-archived', to_jsonb(r) from private.link_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.m('u8'), pg_temp.s(8, 'candidacy_id'), pg_temp.kn('cu8'), pg_temp.tid(5403), pg_temp.tid(900), true) as r;
insert into tr select 'ds-8-company-archived', to_jsonb(r) from private.dismiss_unmatched_reply(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu8'), pg_temp.kn('cu8'), pg_temp.tid(5404), pg_temp.tid(900), null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('ln-9-archived', 'outcome') = 'not_found' and pg_temp.dv('ds-9-archived', 'outcome') = 'not_found'
  and pg_temp.dv('ln-8-company-archived', 'outcome') = 'not_found'
  and pg_temp.dv('ds-8-company-archived', 'outcome') = 'not_found'
  and (select match_status = 'unmatched' from app.replies where message_id = pg_temp.m('u9'))
  and (select triage_state = 'unread' from app.conversations where id = pg_temp.k('cu8')),
  'link and Dismiss refuse a reply whose mailbox belongs to an archived Role or Company, and write nothing');

select * from finish();
rollback;
