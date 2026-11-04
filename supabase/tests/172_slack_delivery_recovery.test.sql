-- SLK-07 recovery uses synthetic persisted Triage fixtures from suite 171.
begin;
select plan(48);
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
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
values (pg_temp.tid(1030), pg_temp.s(1, 'person_id'), 1, 'Delivery person 1',
  'Staff engineer building developer tooling', 'Example Tooling', 'Staff Engineer',
  '{"summary": {"value": "Built a build system at Example Tooling.", "source": "fixture"}, "currentEmployment":[{"companyId":205001,"employerName":"Example Tooling"}]}',
  pg_catalog.repeat('a', 64), now() - interval '1 day', 'https://media.example.invalid/person.jpg');
update app.people set current_profile_snapshot_id=pg_temp.tid(1030) where id=pg_temp.s(1,'person_id');
insert into app.company_facts(provider_company_id,name,logo_url) values('205001','Example Tooling','https://media.example.invalid/company.jpg');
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

set local role provena_web;
select pg_temp.submit('sub-1', 'c1', 6101);
select pg_temp.submit('sub-2', 'c2', 6102);
select pg_temp.submit('sub-3', 'c3', 6103);
set local role provena_worker;
insert into tr select 'probe', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') r;
set local role provena_web;
insert into tr select 'rq', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11),pg_temp.tid(1),
  pg_temp.tid(20),'slack-recovery-original','client@example.test',null,pg_temp.tid(5101),pg_temp.tid(900)) r;
set local role provena_worker;
insert into tr select 'st', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq','request_id'),
  'created','C0SYNCH01','slack-recovery-original','I0INVITE1',null,pg_temp.tid(900)) r;
select * from private.record_slack_channel_observation(pg_temp.du('st','slack_channel_id'),'healthy',null,'["T0CLIENT1"]',pg_temp.tid(900));
set local role provena_migrator;
select is(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'photoUrl', 'https://media.example.invalid/person.jpg',
  'an absent candidacy profile falls back to the person profile');
select is(private.slack_submission_presentation(pg_temp.k('sub-2')),
  '{"version":3,"photoUrl":null,"employerName":null,"employerLogoUrl":null}'::jsonb,
  'a person without a profile has no invented visuals');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1032),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"tooling.example.test"}]}',
  pg_catalog.repeat('c',64),now(),'https://media.example.invalid/scoped.jpg'
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1032) where id=pg_temp.s(1,'candidacy_id');
select is(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'photoUrl','https://media.example.invalid/scoped.jpg',
  'a role-specific profile takes precedence over the person fallback');
select is(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl','https://www.google.com/s2/favicons?domain=tooling.example.test&sz=64',
  'a saved employer domain supplies the same favicon-service URL as the web app when provider facts are absent');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1033),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"localhost/path"}]}',
  pg_catalog.repeat('d',64),now(),'javascript:alert(1)'
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1033) where id=pg_temp.s(1,'candidacy_id');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'photoUrl' is null,
  'unsafe profile photo URLs are omitted');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl' is null,
  'noncanonical employer domains cannot become image URLs');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1034),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"rippling.com"}]}',
  pg_catalog.repeat('e',64),now(),null
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1034) where id=pg_temp.s(1,'candidacy_id');
select is(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl','https://www.google.com/s2/favicons?domain=rippling.com&sz=64',
  'an employer domain with no stored logo gets the favicon-service URL');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1035),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"bit.ly"}]}',
  pg_catalog.repeat('f',64),now(),null
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1035) where id=pg_temp.s(1,'candidacy_id');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl' is null
  and private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerName'='Example Tooling',
  'a link shortener domain has no logo and keeps the employer name');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1036),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"go.bit.ly"}]}',
  pg_catalog.repeat('1',64),now(),null
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1036) where id=pg_temp.s(1,'candidacy_id');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl' is null
  and private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerName'='Example Tooling',
  'a subdomain of a link shortener has no logo and keeps the employer name');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1037),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"careers.linkedin.com"}]}',
  pg_catalog.repeat('2',64),now(),null
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1037) where id=pg_temp.s(1,'candidacy_id');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl' is null
  and private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerName'='Example Tooling',
  'the job-board host has no logo and keeps the employer name');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1038),person_id,profile_schema_version,full_name,
  current_headline,current_company_name,current_title,
  '{"currentEmployment":[{"employerName":"Example Tooling","employerDomain":"www.rippling.com"}]}',
  pg_catalog.repeat('3',64),now(),null
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1038) where id=pg_temp.s(1,'candidacy_id');
select ok(private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerLogoUrl' is null
  and private.slack_submission_presentation(pg_temp.k('sub-1'))->>'employerName'='Example Tooling',
  'a www-prefixed domain has no logo and keeps the employer name');
update app.person_profile_snapshots set profile_json='{"redacted":true}',profile_redacted_at=now() where id=pg_temp.tid(1032);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1032) where id=pg_temp.s(1,'candidacy_id');
select is(private.slack_submission_presentation(pg_temp.k('sub-1')),
  '{"version":3,"photoUrl":null,"employerName":null,"employerLogoUrl":null}'::jsonb,
  'a redacted scoped profile must not fall back to the person or leak denormalized fields');
update app.candidacies set current_profile_snapshot_id=null where id=pg_temp.s(1,'candidacy_id');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261026182753'),
  '20261021042258','reader release preserves the original runtime floor');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261104205550'),
  '20261101021046','version 3 activation keeps the floor, which admits only runtimes built after the reader');
set local role provena_worker;
insert into tr select 'cl-1',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-1'),'worker',pg_temp.tid(8001),300,now(),true) r;
insert into tr select 'load-1',private.load_submission_delivery(pg_temp.k('sub-1'));
set local role provena_migrator;
select ok(pg_temp.dv('cl-1','outcome')='claimed' and pg_temp.dv('load-1','channelExternalId')='C0SYNCH01'
  and pg_temp.d('load-1')->>'channelReady'='true'
  and (select delivery_snapshot_json is not null from app.submissions where id=pg_temp.k('sub-1')),
  'first claim pins channel and freezes content before a possible post');
select is(pg_temp.d('load-1')->'presentation', '{"version":3,"photoUrl":"https://media.example.invalid/person.jpg","employerName":"Example Tooling","employerLogoUrl":"https://media.example.invalid/company.jpg"}'::jsonb,
  'a manual submission freezes the person fallback photo and exact employer logo');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1031), person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, pg_catalog.repeat('b',64), now(), 'https://media.example.invalid/changed.jpg'
from app.person_profile_snapshots where id=pg_temp.tid(1030);
update app.candidacies set current_profile_snapshot_id=pg_temp.tid(1031) where id=pg_temp.s(1,'candidacy_id');
update app.company_facts set logo_url='https://media.example.invalid/changed-company.jpg' where provider_company_id='205001';
select is(private.load_submission_delivery(pg_temp.k('sub-1'))->'presentation',pg_temp.d('load-1')->'presentation',
  'later profile or employer changes cannot rewrite a delivery snapshot');
select throws_ok(format('update app.submissions set delivery_channel_id=null where id=%L',pg_temp.k('sub-1')),
  '23514','Submission delivery identity is immutable.','a pinned channel cannot be removed');
select throws_ok(format('update app.submissions set delivery_snapshot_json=''{}'' where id=%L',pg_temp.k('sub-1')),
  '23514','Submission delivery identity is immutable.','a frozen snapshot cannot be replaced');
update app.people set full_name='Changed after possible post' where id=pg_temp.s(1,'person_id');
update app.submissions set delivery_lease_expires_at=now()-interval '1 second' where id=pg_temp.k('sub-1');
set local role provena_web;
insert into tr select 'replacement',to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11),pg_temp.tid(1),
  pg_temp.tid(20),'slack-recovery-replacement','client@example.test',pg_temp.du('st','slack_channel_id'),pg_temp.tid(5102),pg_temp.tid(900)) r;
set local role provena_worker;
insert into tr select 'new',to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('replacement','request_id'),
  'created','C0SYNCH02','slack-recovery-replacement','I0INVITE2',null,pg_temp.tid(900)) r;
select * from private.record_slack_channel_observation(pg_temp.du('new','slack_channel_id'),'healthy',null,'["T0CLIENT1"]',pg_temp.tid(900));
insert into tr select 'reclaim',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-1'),'worker',pg_temp.tid(8002),300,now(),true) r;
insert into tr select 'load-2',private.load_submission_delivery(pg_temp.k('sub-1'));
set local role provena_migrator;
select ok(pg_temp.dv('reclaim','outcome')='claimed'
  and pg_temp.dv('load-2','channelExternalId')='C0SYNCH01'
  and pg_temp.dv('load-2','candidateName')='Delivery person 1'
  and pg_temp.dv('load-2','channelReady')='false',
  'replacement preserves original content and destination for reconciliation without new-post readiness');
set local role provena_migrator;
update app.submissions set status='post_failed',delivery_lease_expires_at=null where id=pg_temp.k('sub-1');
set local role provena_web;
insert into tr select 'retired-retry',to_jsonb(r) from private.retry_submission_delivery(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),pg_temp.tid(7199),pg_temp.tid(900)) r;
set local role provena_migrator;
select ok(pg_temp.dv('retired-retry','outcome')='channel_unhealthy'
  and pg_temp.dv('retired-retry','refusal_reason')='channel_retired',
  'Member retry refuses a retired original channel by name');
update app.submissions set status='posting',delivery_lease_expires_at=now()+interval '300 seconds' where id=pg_temp.k('sub-1');
set local role provena_worker;
insert into tr select 'stale',to_jsonb(r) from private.settle_submission_delivery(pg_temp.k('sub-1'),pg_temp.tid(8001),
  'posted','1700000000.000100','C0SYNCH01',null,now(),pg_temp.tid(900)) r;
insert into tr select 'posted',to_jsonb(r) from private.settle_submission_delivery(pg_temp.k('sub-1'),pg_temp.tid(8002),
  'posted','1700000000.000100','C0SYNCH01',null,now(),pg_temp.tid(900)) r;
insert into tr select 'resume',private.load_submission_delivery(pg_temp.k('sub-1'));
insert into tr select 'recover-list',private.list_submission_deliveries_to_resume(25);
set local role provena_migrator;
select ok(pg_temp.dv('stale','outcome')='claim_lost' and pg_temp.dv('posted','outcome')='posted',
  'only the current token settles the original retired-channel post');
select ok(pg_temp.dv('resume','status')='pending' and pg_temp.dv('resume','claimToken')=pg_temp.tid(8002)::text
  and pg_temp.d('recover-list') ? pg_temp.k('sub-1')::text,
  'pending card survives a crash before transcript and is discovered with its retained token');
select ok(pg_temp.d('resume')->'cardUrl'='null'::jsonb,'a posted card has no invented permalink');
set local role provena_worker;
insert into tr select 'link-stale',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_card_permalink(pg_temp.k('sub-1'),'1700000000.000999','https://synthetic.slack.com/archives/C0SYNCH01/p1700000000000100') r;
insert into tr select 'link',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_card_permalink(pg_temp.k('sub-1'),'1700000000.000100','https://synthetic.slack.com/archives/C0SYNCH01/p1700000000000100') r;
insert into tr select 'link-replay',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_card_permalink(pg_temp.k('sub-1'),'1700000000.000100','https://synthetic.slack.com/archives/C0SYNCH01/p1700000000000100') r;
set local role provena_migrator;
select ok(pg_temp.dv('link-stale','outcome')='stale' and pg_temp.dv('link','outcome')='recorded'
  and pg_temp.dv('link-replay','outcome')='replayed', 'provider permalink receipt binds the exact posted card and replays');
select throws_ok(format('select * from private.record_submission_card_permalink(%L,%L,%L)',pg_temp.k('sub-1'),'1700000000.000100','https://slack.com.evil.invalid/card'),
  '22023','Submission permalink receipt is invalid.','a non-Slack host cannot become a Member card link');
set local role provena_worker;
insert into tr select 'chunk-wrong',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_chunk(pg_temp.k('sub-1'),pg_temp.tid(8001),0,'1700000000.000101','Exact chunk') r;
insert into tr select 'chunk-gap',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_chunk(pg_temp.k('sub-1'),pg_temp.tid(8002),1,'1700000000.000101','Exact chunk') r;
insert into tr select 'chunk',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_chunk(pg_temp.k('sub-1'),pg_temp.tid(8002),0,'1700000000.000101','Exact chunk') r;
insert into tr select 'chunk-replay',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_chunk(pg_temp.k('sub-1'),pg_temp.tid(8002),0,'1700000000.000101','Exact chunk') r;
insert into tr select 'chunk-conflict',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_chunk(pg_temp.k('sub-1'),pg_temp.tid(8002),0,'1700000000.000102','Different') r;
insert into tr select 'chunk-state',private.load_submission_delivery(pg_temp.k('sub-1'));
set local role provena_migrator;
select is(pg_temp.dv('chunk-wrong','outcome'),'claim_lost','chunk record is fenced');
select is(pg_temp.dv('chunk-gap','outcome'),'out_of_order','chunks cannot leave an unrecorded gap');
select ok(pg_temp.dv('chunk','outcome')='recorded' and pg_temp.dv('chunk-replay','outcome')='replayed'
  and pg_temp.dv('chunk-conflict','outcome')='conflict','chunk replay preserves original provider evidence');
select is(pg_temp.d('chunk-state')->'postedTranscriptChunks',
  '[{"ordinal":0,"ts":"1700000000.000101","text":"Exact chunk"}]'::jsonb,
  'restart reloads exact chunk receipts');
select ok((select count(*)=1 from app.messages where external_message_id='1700000000.000101')
  and (select transcript_posted_at is null from app.submissions where id=pg_temp.k('sub-1')),
  'partial transcript reply is present in unified history before completion');
set local role provena_web;
insert into tr select 'withdraw',to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),1,pg_temp.tid(7101),pg_temp.tid(900)) r;
insert into tr select 'member',private.load_submission_delivery_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'));
insert into tr select 'forbidden',private.load_submission_delivery_state(pg_temp.tid(13),pg_temp.tid(3),pg_temp.k('c1'));
insert into tr select 'facet',private.load_member_sending_facets_with_client_delivery(pg_temp.tid(11),pg_temp.tid(1),pg_temp.s(1,'campaign_id'),array[pg_temp.s(1,'membership_id')]);
set local role provena_migrator;
select ok(pg_temp.d('member')#>>'{delivery,status}'='withdrawn'
  and pg_temp.d('member')#>>'{delivery,companyName}'='Delivery Company A'
  and not (pg_temp.d('member')->'delivery' ? 'actionNonce')
  and not (pg_temp.d('member')->'delivery' ? 'claimToken'),
  'Member projection carries visible delivery state without nonce or claim');
select is(pg_temp.dv('forbidden','outcome'),'actor_forbidden','revoked Member reads no delivery state');
select ok(pg_temp.d('facet')->>'schemaVersion'='2'
  and pg_temp.d('facet')#>>'{members,0,clientDelivery,submissionId}'=pg_temp.k('sub-1')::text
  and pg_temp.d('facet')#>>'{members,0,clientDelivery,conversationId}'=pg_temp.k('c1')::text,
  'additive v2 Sending facet points to the latest Submission and source Triage thread');
set local role provena_worker;
insert into tr select 'after-withdraw',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.record_submission_transcript_posted(pg_temp.k('sub-1'),pg_temp.tid(8002),
  '[{"ts":"1700000000.000101","text":"Exact chunk"}]',now()) r;
insert into tr select 'updated',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.mark_submission_card_updated(pg_temp.k('sub-1'),'1700000000.000100','1700000000.000110',now()) r;
insert into tr select 'updated-replay',pg_catalog.jsonb_build_object('outcome',r.outcome) from private.mark_submission_card_updated(pg_temp.k('sub-1'),'1700000000.000100','1700000000.000110',now()) r;
insert into tr select 'done-list',private.list_submission_deliveries_to_resume(25);
set local role provena_migrator;
select is(pg_temp.dv('after-withdraw','outcome'),'recorded','a withdrawal racing an already posted transcript permits evidence settlement');
select ok(pg_temp.dv('updated','outcome')='recorded' and pg_temp.dv('updated-replay','outcome')='replayed'
  and (select count(*)=1 from app.messages where external_message_id='1700000000.000110'),
  'withdrawn rewrite and notice are recorded exactly once');
select ok(not (pg_temp.d('done-list') ? pg_temp.k('sub-1')::text),'completed withdrawal leaves recovery inventory');
set local role provena_worker;
insert into tr select 'claim-2',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-2'),'worker',pg_temp.tid(8021),300,now(),true) r;
set local role provena_web;
insert into tr select 'withdraw-2',to_jsonb(r) from private.withdraw_submission(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),0,pg_temp.tid(7201),pg_temp.tid(900)) r;
set local role provena_worker;
insert into tr select 'recover-2',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-2'),'worker',pg_temp.tid(8022),300,now(),true) r;
insert into tr select 'recover-state-2',private.load_submission_delivery(pg_temp.k('sub-2'));
insert into tr select 'settle-2',to_jsonb(r) from private.settle_submission_delivery(pg_temp.k('sub-2'),pg_temp.tid(8022),'posted','1700000000.000200','C0SYNCH02',null,now(),pg_temp.tid(900)) r;
set local role provena_migrator;
select ok(pg_temp.dv('recover-2','outcome')='claimed' and pg_temp.dv('recover-state-2','status')='withdrawn'
  and pg_temp.dv('settle-2','outcome')='withdrawn','withdrawal during an unsettled post remains recoverable without resurrection');
set local role provena_worker;
select * from private.claim_submission_delivery(pg_temp.k('sub-3'),'worker',pg_temp.tid(8031),300,now(),true);
select * from private.settle_submission_delivery(pg_temp.k('sub-3'),pg_temp.tid(8031),'retry',null,null,'rate_limited',now(),pg_temp.tid(900),600);
set local role provena_migrator;
select ok(exists(select 1 from app.outbox_events where event_type='provena/submission.delivery.requested.v1'
  and aggregate_id=pg_temp.k('sub-3') and available_at=now()+interval '600 seconds'),
  'durable retry waits at least the provider Retry-After');
set local role provena_worker;
insert into tr select 'rate-claim',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-3'),'worker',pg_temp.tid(8031),300,now(),true) r;
set local role provena_migrator;
select is(pg_temp.dv('rate-claim','outcome'),'already_claimed','a duplicate event cannot claim before durable Retry-After');
update app.submissions set delivery_resume_after=now()-interval '1 second' where id=pg_temp.k('sub-3');
set local role provena_worker;
select * from private.claim_submission_delivery(pg_temp.k('sub-3'),'worker',pg_temp.tid(8031),300,now(),true);
select * from private.settle_submission_delivery(pg_temp.k('sub-3'),pg_temp.tid(8031),'failed',null,null,'transport_failed',now(),pg_temp.tid(900));
insert into tr select 'ambiguous-list',private.list_submission_deliveries_to_resume(25);
insert into tr select 'recover-3',to_jsonb(r) from private.claim_submission_delivery(pg_temp.k('sub-3'),'worker',pg_temp.tid(8032),300,now(),true) r;
insert into tr select 'settle-3',to_jsonb(r) from private.settle_submission_delivery(pg_temp.k('sub-3'),pg_temp.tid(8032),'posted','1700000000.000300','C0SYNCH02',null,now(),pg_temp.tid(900)) r;
set local role provena_migrator;
select ok(pg_temp.d('ambiguous-list') ? pg_temp.k('sub-3')::text and pg_temp.dv('recover-3','outcome')='claimed',
  'ambiguous post failure is discoverable for read-only effect reconciliation');
select ok((select status='completed' from app.operator_tasks where dedupe_key='submission_delivery_failed:'||pg_temp.k('sub-3')::text),
  'delivery success closes the failure task');
select ok(not has_table_privilege('provena_worker','app.submission_slack_transcript_chunks','SELECT')
  and has_table_privilege('provena_backup','app.submission_slack_transcript_chunks','SELECT'),
  'chunk receipts retain default-deny runtime access and classified backup reads');
select ok(has_function_privilege('provena_worker','private.load_submission_delivery(uuid)','EXECUTE')
  and not has_function_privilege('provena_web','private.load_submission_delivery(uuid)','EXECUTE')
  and not has_function_privilege('provena_worker','private.submission_delivery_member_document(uuid)','EXECUTE'),
  'sensitive reads and internal helpers preserve lane grants');
select throws_ok(format('update app.submission_slack_transcript_chunks set body_text=''edited'' where submission_id=%L',pg_temp.k('sub-1')),
  '55000','immutable product history rows cannot be updated or deleted','posted chunk receipts are immutable');
select ok((select delivery_channel_id=pg_temp.du('new','slack_channel_id') from app.submissions where id=pg_temp.k('sub-2')),
  'a new Submission pins the replacement instead of the earlier Submission channel');
select throws_ok('select private.list_submission_deliveries_to_resume(101)','22023',null,'recovery inventory is bounded');
set local role provena_worker;
select * from private.defer_submission_delivery(pg_temp.k('sub-3'),600,now());
select * from private.defer_submission_delivery(pg_temp.k('sub-3'),60,now());
insert into tr select 'deferred-list',private.list_submission_deliveries_to_resume(25);
set local role provena_migrator;
select ok(not (pg_temp.d('deferred-list') ? pg_temp.k('sub-3')::text)
  and (select delivery_resume_after=now()+interval '600 seconds' from app.submissions where id=pg_temp.k('sub-3')),
  'partial transcript deferral fences cron and a shorter delay never overrides it');
select * from finish();
rollback;
