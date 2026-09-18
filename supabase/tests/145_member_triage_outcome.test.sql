-- SND-T3b: a Members row reads how Triage closed the enrollment's thread (T29).
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Every reply is created by Sending's producers (`record_sending_observation`,
-- `record_reply`), every closing fact by the Triage command that writes it
-- (`decline_triage_thread`, `close_triage_thread_not_interested`,
-- `submit_from_triage`), and the reopen by a later reply through the same
-- producer. Lock versions are read from the conversation row a producer wrote.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Role Brain version, its items and approval pointer (the generation
--   worker; suites 33 and 140 build it the same way);
-- - a Person, contact method, published membership and enrollment (the
--   sourcing and release lanes; copied from suite 140).
--
-- `dismissed` is not asserted: only an unmatched thread is dismissed, and an
-- unmatched thread is bound to no enrollment, so no Members row can carry it.
begin;
select plan(14);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('14500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'outcome-cpl@example.test', 'Outcome synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Outcome Company', 'member-triage-outcome-company', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, role_id uuid, campaign_id uuid, membership_id uuid,
  enrollment_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
grant select, insert on tm to provena_web, provena_worker;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;

create function pg_temp.s(p_slot integer, p_column text) returns uuid language plpgsql stable as $fn$
declare found_value uuid;
begin
  execute pg_catalog.format('select %I from ts where slot = $1', p_column) into found_value using p_slot;
  return found_value;
end $fn$;
-- Threads and their versions are read as the migrator, which owns the tables.
create temporary table tv(slot integer primary key, conversation_id uuid, lock_version bigint)
  on commit drop;
grant select on tv to provena_web, provena_worker;
create function pg_temp.thread(p_slot integer) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from tv where slot = p_slot); end $fn$;
create function pg_temp.version(p_slot integer) returns bigint language plpgsql stable as $fn$
begin return (select lock_version from tv where slot = p_slot); end $fn$;
create function pg_temp.outcome(p_slot integer) returns jsonb language plpgsql stable as $fn$
begin
  return (select doc #> '{members,0,enrollment,triageOutcome}' from tr
    where label = 'facet-' || p_slot);
end $fn$;

-- One published candidate per slot on its own Role, released into an
-- enrollment that owns its lead address (copied from suite 140).
create function pg_temp.slot(p_slot integer) returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.o' || p_slot || '@example.test';
  local_part text := 'outcome' || p_slot;
  domain_name text := 'member-triage-outcome-' || p_slot || '.example.test';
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
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, company, 'Outcome fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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

  insert into app.people(id, full_name) values (person, 'Outcome person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'member-triage-outcome-' || p_slot,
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
      'member-triage-outcome-campaign-' || p_slot, '{}', now());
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
      'member-triage-outcome-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, rid, cid, mid, eid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

-- An approved Role Brain with one anti-pattern, as suite 140 builds one.
create function pg_temp.brain(p_slot integer) returns void language plpgsql as $fn$
declare
  brain_id uuid := pg_temp.tid(p_slot * 1000 + 20);
  version_id uuid := pg_temp.tid(p_slot * 1000 + 21);
begin
  insert into app.role_brains(id, role_id) values (brain_id, pg_temp.s(p_slot, 'role_id'));
  insert into app.role_brain_versions(
    id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (version_id, brain_id, 1, 'human_edit', 1, 'outcome-fixture-checksum', '{}',
    pg_temp.tid(11));
  update app.role_brains set current_version_id = version_id, latest_approved_version_id = version_id
  where id = brain_id;
  insert into app.role_brain_items(id, role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind)
  values (pg_temp.tid(p_slot * 1000 + 22), version_id, 'anti-pattern-1', 'anti_pattern',
    'Agency-only background', 0, 'ai_extracted');
end
$fn$;

create function pg_temp.reply(p_slot integer, p_key text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'outcome-msg-' || p_key,
    p_at, null, pg_temp.sha('outcome-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'member-triage-outcome-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'outcome-msg-' || p_key, null, 'Synthetic reply.', false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'outcome-msg-' || p_key, null, 'Synthetic reply.', false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

create function pg_temp.facet(p_slot integer) returns void language plpgsql as $fn$
begin
  insert into tr values ('facet-' || p_slot, private.load_member_sending_facets(
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.s(p_slot, 'campaign_id'),
    array[pg_temp.s(p_slot, 'membership_id')]));
end
$fn$;
create function pg_temp.facet_again(p_label text, p_slot integer) returns void language plpgsql as $fn$
begin
  insert into tr values (p_label, private.load_member_sending_facets(
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.s(p_slot, 'campaign_id'),
    array[pg_temp.s(p_slot, 'membership_id')]));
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

-- Slot 1: declined by a standard chip, later reopened by another reply.
-- Slot 2: declined by a Role Brain anti-pattern. Slot 3: declined by text.
-- Slot 4: submitted. Slot 5: not interested. Slot 6: replied and still open.
-- Slot 7: no reply yet.
select pg_temp.slot(slot) from pg_catalog.generate_series(1, 7) as slot;
select pg_temp.brain(2);
select pg_temp.brain(4);
set constraints all immediate;
set constraints all deferred;

set local role provena_worker;
select pg_temp.reply(slot, 'r' || slot, now() - interval '3 hours')
from pg_catalog.generate_series(1, 6) as slot;
set local role provena_migrator;
insert into tv
select slot, binding.conversation_id, conversation.triage_lock_version
from ts
join app.enrollment_conversations as binding on binding.sequence_enrollment_id = ts.enrollment_id
join app.conversations as conversation on conversation.id = binding.conversation_id;
set local role provena_web;
insert into tr select 'decline-chip', to_jsonb(r) from private.decline_triage_thread(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.thread(1), pg_temp.version(1),
  pg_temp.tid(5001), pg_temp.tid(900), '["too_senior", "too_junior"]', 'Synthetic note.') as r;
insert into tr select 'decline-brain', to_jsonb(r) from private.decline_triage_thread(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.thread(2), pg_temp.version(2),
  pg_temp.tid(5002), pg_temp.tid(900),
  pg_catalog.jsonb_build_array(pg_temp.tid(2022)), null) as r;
insert into tr select 'decline-text', to_jsonb(r) from private.decline_triage_thread(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.thread(3), pg_temp.version(3),
  pg_temp.tid(5003), pg_temp.tid(900), '[]', '  Happy where they are.  ') as r;
insert into tr select 'submit', to_jsonb(r) from private.submit_from_triage(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.thread(4), pg_temp.version(4),
  pg_temp.tid(5004), pg_temp.tid(900), 'Synthetic submission note.', null) as r;
insert into tr select 'not-interested', to_jsonb(r) from private.close_triage_thread_not_interested(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.thread(5), pg_temp.version(5),
  pg_temp.tid(5005), pg_temp.tid(900), '["not_looking"]', null) as r;
select pg_temp.facet(slot) from pg_catalog.generate_series(1, 7) as slot;
set local role provena_migrator;

select is(
  (select pg_catalog.array_agg(doc ->> 'outcome' order by label) from tr
   where label in ('decline-chip', 'decline-brain', 'decline-text', 'submit', 'not-interested')),
  array['declined', 'declined', 'declined', 'closed_not_interested', 'submitted'],
  'every closing fact was written by its Triage command');

select is(pg_temp.outcome(1),
  pg_catalog.jsonb_build_object('outcome', 'declined',
    'handledAt', (select handled_at from app.conversations where id = pg_temp.thread(1)),
    'reasonSummary', 'too_senior', 'reasonSource', 'chip'),
  'a Decline by chips projects its outcome, time and first chip code');
select is(pg_temp.outcome(2) - 'handledAt',
  '{"outcome": "declined", "reasonSummary": "Agency-only background", "reasonSource": "brain_item"}'::jsonb,
  'a Decline by an anti-pattern projects the item''s text as its reason');
select is(pg_temp.outcome(3) - 'handledAt',
  '{"outcome": "declined", "reasonSummary": "Happy where they are.", "reasonSource": "text"}'::jsonb,
  'a Decline by text projects the trimmed text as its reason');
select is(pg_temp.outcome(4) - 'handledAt',
  '{"outcome": "submitted", "reasonSummary": null, "reasonSource": null}'::jsonb,
  'a Submit projects its outcome with no reason');
select ok(
  (select (pg_temp.outcome(4) ->> 'handledAt')::timestamptz = handled_at
   from app.conversations where id = pg_temp.thread(4)),
  'the projected time is the thread''s handled time');
select is(pg_temp.outcome(5) ->> 'outcome', 'not_interested',
  'Not interested is projected too; the reader decides it produces no line');
select ok(exists(
    select 1 from app.company_suppressions as suppression
    where suppression.company_id = pg_temp.tid(20) and suppression.person_id = pg_temp.tid(9005)
      and suppression.reason = 'not_interested' and suppression.is_active),
  'Not interested reaches Sending through the Company suppression, not through this projection');
select is(
  (select pg_catalog.array_agg(doc #>> '{members,0,enrollment,state}' order by label) from tr
   where label in ('facet-1', 'facet-4')),
  array['replied', 'replied'],
  'Decline and Submit leave the enrollment replied, so the badge stays Replied');
select is(
  (select doc #> '{members,0,enrollment,triageOutcome}' from tr where label = 'facet-6'),
  'null'::jsonb,
  'a replied thread no one has closed projects no outcome');
select ok(
  (select doc #> '{members,0,enrollment}' ? 'triageOutcome'
     and doc #> '{members,0,enrollment,triageOutcome}' = 'null'::jsonb
   from tr where label = 'facet-7'),
  'an enrollment with no reply carries the key with no outcome');

-- A later reply reopens the declined thread; its closing facts stay.
set local role provena_worker;
select pg_temp.reply(1, 'r1-again', now() - interval '1 hour');
set local role provena_web;
select pg_temp.facet_again('facet-1-reopened', 1);
set local role provena_migrator;
select ok(
  (select conversation.triage_state = 'unread' and conversation.reopened_from_outcome = 'declined'
   from app.conversations as conversation where conversation.id = pg_temp.thread(1)),
  'the later reply reopened the declined thread');
select is(
  (select doc #> '{members,0,enrollment,triageOutcome}' from tr where label = 'facet-1-reopened'),
  pg_temp.outcome(1),
  'the outcome outlives a reopen, as the thread''s closing facts do');

select ok(
  exists(select 1 from app.schema_revisions
    where revision = '20260917080000' and minimum_runtime_revision = '20260917042941')
  and pg_catalog.has_function_privilege('provena_web',
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])', 'EXECUTE')
  and (select prosecdef and proconfig = array['search_path=""']
    from pg_catalog.pg_proc
    where oid = 'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::regprocedure),
  'the projection keeps the stored floor, the facet''s privileges and its security definer shape');

select * from finish();
rollback;
