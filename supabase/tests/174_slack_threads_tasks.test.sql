-- SLK-09 uses real protected Triage and delivery producers for pending-card lineage.
begin;
select plan(124);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('17400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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
-- The merged Sending contract requires a fresh provider account identity
-- observation before any Triage reply, including a client intro, can queue.
set local role provena_worker;
select private.record_sending_inbox_provisioned(inbox_id, mailbox_address) from ts;
set local role provena_migrator;
create temporary table slack_intro_identity_fixture as
 select id, identity_revision, provider_mapping_id, email::text, first_name, last_name
 from app.sending_inboxes where id in (select inbox_id from ts);
grant select on slack_intro_identity_fixture to provena_worker;
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(id, identity_revision,
  provider_mapping_id, email, first_name, last_name, clock_timestamp())
from slack_intro_identity_fixture;
set local role provena_migrator;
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

set local role provena_web;
select pg_temp.submit('sub-1', 'c1', 6101);
select pg_temp.submit('sub-2', 'c2', 6102);
select pg_temp.submit('sub-3', 'c3', 6103);
select pg_temp.submit('sub-4', 'c4', 6104);
select pg_temp.submit('sub-5', 'c5', 6105);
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

select claimed.* from generate_series(1,5) slot
cross join lateral private.claim_submission_delivery(pg_temp.k('sub-'||slot),'worker',pg_temp.tid(8000+slot),300,now(),true) claimed;
select settled.* from generate_series(1,5) slot
cross join lateral private.settle_submission_delivery(pg_temp.k('sub-'||slot),pg_temp.tid(8000+slot),
  'posted','1700000000.'||lpad(slot::text,6,'0'),'C0SYNCH01',null,now(),pg_temp.tid(900)) settled;
set local role provena_migrator;
select pg_temp.keep('nonce-'||slot,(pg_temp.sub('sub-'||slot)).action_reference_nonce,(pg_temp.sub('sub-'||slot)).lock_version)
from generate_series(1,5) slot;
update app.roles set assigned_member_id=pg_temp.tid(11) where id in (select role_id from ts);

create function pg_temp.decide(p_slot integer,p_trigger text,p_decision text,p_codes text[],p_note text)
returns jsonb language sql as $fn$
  select private.record_submission_decision(pg_temp.k('sub-'||p_slot),pg_temp.k('nonce-'||p_slot),
    'C0SYNCH01',p_trigger,'T0CLIENT1','U0CLIENT1','Synthetic client',p_decision,p_codes,p_note,pg_temp.tid(900));
$fn$;
grant execute on function pg_temp.decide(integer,text,text,text[],text) to provena_web,provena_worker;
-- End synthetic fixture lineage.

select ok((select relrowsecurity from pg_class where oid='app.message_revisions'::regclass)
  and not has_table_privilege('provena_web','app.message_revisions','SELECT')
  and has_table_privilege('provena_backup','app.message_revisions','SELECT'),
  'thread revision history is default-deny and backed up');
select ok(has_function_privilege('provena_worker',
  'private.record_slack_thread_message(uuid,text,text,text,text,text,text,text,boolean,text,jsonb,timestamptz,uuid)','EXECUTE')
  and not has_function_privilege('provena_web',
  'private.record_slack_thread_message(uuid,text,text,text,text,text,text,text,boolean,text,jsonb,timestamptz,uuid)','EXECUTE'),
  'only workers ingest Slack thread messages');

set local role provena_worker;
insert into tr values ('message',private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0SYNCH01','1700000000.000001','1700000001.000001','Ev173Message1','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'A synthetic client reply.',
  '[{"name":"sample.txt","mediaType":"text/plain","url":"https://files.slack.com/sample.txt"}]',
  '2026-03-09T15:00:00Z',pg_temp.tid(900)));
select is(pg_temp.dv('message','outcome'),'recorded','a message matches the exact provider/channel/root');
insert into tr values ('message-replay',private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0SYNCH01','1700000000.000001','1700000001.000001','Ev173Message1','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'A synthetic client reply.',
  '[{"name":"sample.txt","mediaType":"text/plain","url":"https://files.slack.com/sample.txt"}]',
  '2026-03-09T15:00:00Z',pg_temp.tid(900)));
select is(pg_temp.dv('message-replay','outcome'),'replayed','duplicate event delivery appends no message');
select is(private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0SYNCH01','1700000000.000001','1700000001.000001','Ev173Catchup','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'A synthetic client reply.',
  '[{"name":"sample.txt","mediaType":"text/plain","url":"https://files.slack.com/sample.txt"}]',
  '2026-03-09T15:00:00Z',pg_temp.tid(900))->>'outcome','replayed','catch-up dedupes the exact message identity');
select is(private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0SYNCH01','1700000000.000001','1700000001.000002','Ev173Message1','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'Different content.','[]','2026-03-09T15:00:00Z',pg_temp.tid(900))->>'outcome',
  'conflict','event-ID reuse cannot change its message');
select is(private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0SYNCH01','1999999999.000001','1700000001.000003','Ev173Unknown','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'Ordinary channel message.','[]','2026-03-09T15:00:00Z',pg_temp.tid(900))->>'outcome',
  'unmatched','unknown roots create no product conversation');
select is(private.record_slack_thread_message(pg_temp.du('probe','connection_id'),
  'C0OTHER01','1700000000.000001','1700000001.000003','Ev173WrongChannel','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'Wrong channel.','[]','2026-03-09T15:00:00Z',pg_temp.tid(900))->>'outcome',
  'unmatched','thread timestamp alone cannot cross a channel boundary');
select is(private.record_slack_thread_message(pg_temp.tid(30),
  'C0SYNCH01','1700000000.000001','1700000001.000003','Ev173WrongProvider','T0CLIENT1','U0CLIENT1',
  'Synthetic client',false,'Wrong provider.','[]','2026-03-09T15:00:00Z',pg_temp.tid(900))->>'outcome',
  'unmatched','thread identity cannot cross provider connections');
select throws_ok(format($q$select private.record_slack_thread_message(%L,'C0SYNCH01','1700000000.000001',
  '1700000001.000004','Ev173Unsafe','T0CLIENT1','U0CLIENT1','Synthetic client',false,'Unsafe attachment.',
  '[{"name":"sample","mediaType":null,"url":"javascript:alert(1)"}]',now(),%L)$q$,
  pg_temp.du('probe','connection_id'),pg_temp.tid(900)),'22023',null,'unsafe attachment URLs fail before storage');
insert into tr values ('edit',private.record_slack_message_revision(pg_temp.du('probe','connection_id'),'C0SYNCH01',
  '1700000001.000001','Ev173Edit1','edited','Corrected synthetic reply.','[]','2026-03-09T16:00:00Z',pg_temp.tid(900)));
select is(pg_temp.dv('edit','outcome'),'recorded','edit records an immutable revision');
select is(private.record_slack_message_revision(pg_temp.du('probe','connection_id'),'C0SYNCH01',
  '1700000001.000001','Ev173OldEdit','edited','Older edit.','[]','2026-03-09T15:30:00Z',pg_temp.tid(900))->>'outcome',
  'stale','older edit cannot overwrite newer content');
insert into tr values ('delete',private.record_slack_message_revision(pg_temp.du('probe','connection_id'),'C0SYNCH01',
  '1700000001.000001','Ev173Delete','deleted',null,'[]','2026-03-09T17:00:00Z',pg_temp.tid(900)));
select is(pg_temp.dv('delete','outcome'),'recorded','deletion appends a revision');
select is(private.record_slack_message_revision(pg_temp.du('probe','connection_id'),'C0SYNCH01',
  '1700000001.000001','Ev173Delete','deleted',null,'[]','2026-03-09T17:00:00Z',pg_temp.tid(900))->>'outcome',
  'replayed','deletion replay appends nothing');
select is(private.record_slack_message_revision(pg_temp.du('probe','connection_id'),'C0SYNCH01',
  '1700000001.000001','Ev173Resurrect','edited','Late resurrect.','[]','2026-03-09T18:00:00Z',pg_temp.tid(900))->>'outcome',
  'stale','an edit cannot resurrect a deleted message');
set local role provena_migrator;
select is((select count(*)::integer from app.messages where id=pg_temp.du('message','messageId')),1,'duplicate paths store one message');
select ok(exists(select 1 from app.message_revisions where message_id=pg_temp.du('message','messageId')
  and previous_body_text='A synthetic client reply.'),'edit history retains prior text');
select ok((select body_text='Corrected synthetic reply.' and slack_deleted_at is not null
  from app.messages where id=pg_temp.du('message','messageId')),'deleted content remains private history');
select throws_ok(format('delete from app.message_revisions where message_id=%L',pg_temp.du('message','messageId')),
  '55000',null,'revision history is immutable');

update app.submissions set posted_at='2026-03-06T23:00:00-05:00' where id=pg_temp.k('sub-1');
update app.roles set hiring_manager_name='Jane Synthetic' where id=pg_temp.s(1,'role_id');
select is(private.slack_business_days('2026-03-06T23:00:00-05:00','2026-03-09T00:00:00-04:00'),1,
  'Friday to Monday counts one Eastern business day across DST');
select is(private.slack_business_days('2026-03-06T23:00:00-05:00','2026-03-10T00:00:00-04:00'),2,
  'Tuesday counts two business days');
select is(private.slack_business_days('2026-03-06T23:00:00-05:00','2026-03-11T00:00:00-04:00'),3,
  'Wednesday reaches the stored three-day chase threshold');
set local role provena_worker;
select is(private.raise_pending_client_chase_tasks('2026-03-10T23:59:59-04:00',100)->>'raisedCount','0',
  'a pending card is not chased before the third Eastern business date');
select is(private.raise_pending_client_chase_tasks('2026-03-11T00:00:00-04:00',100)->>'raisedCount','1',
  'the chase sweep raises one task after three business days');
select is(private.raise_pending_client_chase_tasks('2026-03-12T00:00:00-04:00',100)->>'raisedCount','0',
  'a second sweep does not duplicate the chase');
select throws_ok($$select private.raise_pending_client_chase_tasks(now(),101)$$,'22023',null,'chase work is bounded');
set local role provena_migrator;
select pg_temp.keep('chase',(select id from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='pending_client_chase'),null);
update app.roles set assigned_member_id=pg_temp.tid(12) where id=pg_temp.s(2,'role_id');
select pg_temp.keep('channel-task',private.raise_slack_operator_task('slack_channel_unhealthy','task-global-channel',
  'slack_channel',pg_temp.du('st','slack_channel_id'),'bot_removed',pg_temp.tid(20),null,null,null),null);
set local role provena_web;
insert into tr values ('pass-task',pg_temp.decide(2,'task-pass','pass',array['location'],null));
insert into tr values ('tasks-one',private.load_operator_tasks(pg_temp.tid(11),pg_temp.tid(1),100));
insert into tr values ('count-one',private.count_open_operator_tasks(pg_temp.tid(11),pg_temp.tid(1)));
select is(pg_temp.dv('tasks-one','outcome'),'loaded','active Members load task projections');
select is((select row->>'hiringManagerName' from jsonb_array_elements(pg_temp.d('tasks-one')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-1')::text),'Jane Synthetic','chase copy receives the stored Role hiring-manager name');
select is((select row->'hiringManagerName' from jsonb_array_elements(pg_temp.d('tasks-one')->'rows') row
  where row->>'id'=pg_temp.k('channel-task')::text),'null'::jsonb,'Company-only tasks invent no hiring-manager identity');
select ok(not exists(select 1 from jsonb_array_elements(pg_temp.d('tasks-one')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-2')::text),'task reads exclude another Member current Role');
select is(pg_temp.dv('count-one','count'),'2','badge counts own chase plus Company-only channel attention');
select is(private.load_operator_tasks(pg_temp.tid(13),pg_temp.tid(3),100)->>'outcome','actor_forbidden','revocation closes task reads');
select is(private.count_open_operator_tasks(pg_temp.tid(13),pg_temp.tid(3))->>'outcome','actor_forbidden','revocation closes task counts');
select is(private.load_operator_tasks(pg_temp.tid(11),pg_temp.tid(2),100)->>'outcome','actor_forbidden','Member and Auth IDs must match');
select is(private.dismiss_operator_task(pg_temp.tid(12),pg_temp.tid(2),pg_temp.k('chase'),pg_temp.tid(9301),pg_temp.tid(900))->>'outcome',
  'not_found','another Member cannot mutate an invisible task');
insert into tr values ('dismiss',private.dismiss_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9302),pg_temp.tid(900)));
select is(pg_temp.dv('dismiss','outcome'),'dismissed','a Member can dismiss their open task');
select is(private.dismiss_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('channel-task'),pg_temp.tid(9302),pg_temp.tid(900))->>'outcome',
  'idempotency_conflict','dismissal key cannot be reused for another task');
select is(private.dismiss_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9302),pg_temp.tid(900))->>'outcome',
  'replayed','dismissal replay changes nothing');
select is(private.count_open_operator_tasks(pg_temp.tid(11),pg_temp.tid(1))->>'count','1','dismissed tasks leave the badge');
select is(private.restore_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9303),pg_temp.tid(900))->>'outcome',
  'restored','dismissed unfinished work can be restored inside seven days');
select is(private.restore_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9303),pg_temp.tid(900))->>'outcome',
  'replayed','restore replay changes nothing');
select is(private.dismiss_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9304),pg_temp.tid(900))->>'outcome',
  'dismissed','restored work can be dismissed again');
set local role provena_migrator;
update app.operator_tasks set dismissed_at=now()-interval '7 days',completed_at=now()-interval '7 days' where id=pg_temp.k('chase');
set local role provena_web;
select is(private.restore_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9305),pg_temp.tid(900))->>'outcome',
  'restore_expired','the exact seven-day boundary is outside restore eligibility');
set local role provena_worker;
select is(private.raise_pending_client_chase_tasks('2026-03-20T00:00:00-04:00',100)->>'raisedCount','0',
  'dismissed historical chase prevents later duplicate tasks');
set local role provena_migrator;
update app.operator_tasks set dismissed_at=now()-interval '1 day',completed_at=now()-interval '1 day' where id=pg_temp.k('chase');
set local role provena_web;
select is(pg_temp.decide(1,'chase-approved','approve','{}',null)->>'outcome','recorded','a client decision settles the chased card');
select is(private.restore_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('chase'),pg_temp.tid(9306),pg_temp.tid(900))->>'outcome',
  'work_completed','completed chase work cannot be restored even inside seven days');
set local role provena_migrator;
select is((select status from app.operator_tasks where id=pg_temp.k('chase')),'completed','decision completes a previously dismissed chase');
update app.roles set assigned_member_id=null where id=pg_temp.s(2,'role_id');
set local role provena_web;
select ok(exists(select 1 from jsonb_array_elements(private.load_operator_tasks(pg_temp.tid(11),pg_temp.tid(1),100)->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-2')::text),'unassigned Role tasks are visible to every active Member');
select is(private.load_operator_tasks(pg_temp.tid(11),pg_temp.tid(1),1)->>'truncated','true','task pagination reports omitted rows');
set local role provena_migrator;
update app.operator_tasks set created_at=now()-interval '2 days' where id=pg_temp.k('channel-task');
insert into app.operator_tasks(type,company_id,status,created_at,completed_at,dismissed_at,dismissed_by_member_id,dedupe_key)
select 'slack_channel_unhealthy',pg_temp.tid(20),'dismissed',now()-interval '1 day'+n*interval '1 second',
  now()-interval '1 hour',now()-interval '1 hour',pg_temp.tid(11),'synthetic-dismissed-'||n::text
from pg_catalog.generate_series(1,101) n;
set local role provena_web;
insert into tr values ('priority-tasks',private.load_operator_tasks(pg_temp.tid(11),pg_temp.tid(1),100));
select is(pg_temp.d('priority-tasks')#>>'{rows,0,status}','open','open tasks sort before newer dismissed history');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.d('priority-tasks')->'rows') row
  where row->>'id'=pg_temp.k('channel-task')::text),'an older open task cannot be starved by 101 dismissed tasks');
select is(pg_catalog.jsonb_array_length(pg_temp.d('priority-tasks')->'rows'),100,'the mixed task page stays bounded');
select is(pg_temp.dv('priority-tasks','truncated'),'true','truncation still reports omitted dismissal history');
select is(pg_temp.decide(4,'note-only-pass','pass','{}','The client needs a different profile.')->>'outcome','recorded','note-only client Pass is stored');
set local role provena_migrator;
select is((select private.slack_task_document(id)->>'reason' from app.operator_tasks
  where submission_id=pg_temp.k('sub-4') and type='client_passed' and status='open'),
  'The client needs a different profile.','original note-only client Pass gives its task a truthful reason');
set local role provena_web;
select throws_ok(format('select private.load_operator_tasks(%L,%L,101)',pg_temp.tid(11),pg_temp.tid(1)),
  '22023',null,'Member task reads have a hard bound');
select is(private.load_triage_thread_with_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))->>'schemaVersion','2','X3 is additive schema v2');
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))->>'schemaVersion','1','the old Triage contract remains unchanged');
select is(private.load_member_sending_facets_with_client_decisions(pg_temp.tid(11),pg_temp.tid(1),pg_temp.s(1,'campaign_id'),array[pg_temp.s(1,'membership_id')])->>'schemaVersion',
  '3','X6 decision facets have their own version');
select is(private.load_member_sending_facets_with_client_delivery(pg_temp.tid(11),pg_temp.tid(1),pg_temp.s(1,'campaign_id'),array[pg_temp.s(1,'membership_id')])->>'schemaVersion',
  '2','the earlier delivery facet remains schema v2');
select is(private.load_role_submissions(pg_temp.tid(11),pg_temp.tid(1),pg_temp.s(1,'role_id'),100)->>'outcome','loaded','X7 loads submitted Role history');
select ok(exists(select 1 from jsonb_array_elements(private.load_submission_client_state(
  pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'))#>'{state,messages}') row
  where row->>'id'=pg_temp.du('message','messageId')::text and row->>'actorName'='Synthetic client'
    and row->>'bodyText'='Corrected synthetic reply.' and row->>'deletedAt' is not null),
  'Member projection retains original author and marks deleted historical text');

set local role provena_migrator;
update app.slack_client_policy set local_delay_seconds=60 where singleton;
update app.submissions set posted_at=now()-interval '61 seconds' where id=pg_temp.k('sub-3');
set local role provena_worker;
insert into tr values('local-chase',private.raise_pending_client_chase_tasks(now(),100));
set local role provena_migrator;
select ok(pg_temp.dv('local-chase','raisedCount')::integer between 1 and 100
  and exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-3') and type='pending_client_chase' and status='open'),
  'private policy override permits a bounded local chase rehearsal');
set local role provena_web;
select * from private.withdraw_submission(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-3'),pg_temp.kn('nonce-3'),pg_temp.tid(9310),pg_temp.tid(900));
set local role provena_migrator;
select ok(exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-3')
  and type='pending_client_chase' and status='completed'),'withdrawal completes pending chase work');

-- A real failed post creates attention; recovery closes it even if dismissed.
set local role provena_web;
select * from private.withdraw_submission(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-5'),pg_temp.kn('nonce-5'),pg_temp.tid(9320),pg_temp.tid(900));
set local role provena_migrator;
select pg_temp.keep_thread('c5',pg_temp.k('c5'));
set local role provena_web;
select pg_temp.submit('recovery-sub','c5',6205);
set local role provena_worker;
select * from private.claim_submission_delivery(pg_temp.k('recovery-sub'),'worker',pg_temp.tid(8505),300,now(),true);
select * from private.settle_submission_delivery(pg_temp.k('recovery-sub'),pg_temp.tid(8505),'failed',null,null,'transport_failed',now(),pg_temp.tid(900));
set local role provena_migrator;
select pg_temp.keep('delivery-task',(select id from app.operator_tasks where submission_id=pg_temp.k('recovery-sub') and type='submission_delivery_failed'),null);
set local role provena_web;
select is(private.dismiss_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('delivery-task'),pg_temp.tid(9321),pg_temp.tid(900))->>'outcome',
  'dismissed','a failed delivery can be dismissed before recovery');
select * from private.retry_submission_delivery(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('recovery-sub'),pg_temp.tid(9322),pg_temp.tid(900));
set local role provena_worker;
select * from private.claim_submission_delivery(pg_temp.k('recovery-sub'),'worker',pg_temp.tid(8506),300,now(),true);
select * from private.settle_submission_delivery(pg_temp.k('recovery-sub'),pg_temp.tid(8506),'posted','1700000000.000006','C0SYNCH01',null,now(),pg_temp.tid(900));
set local role provena_migrator;
select is((select status from app.operator_tasks where id=pg_temp.k('delivery-task')),'completed',
  'confirmed post recovery completes dismissed delivery attention');
set local role provena_web;
select is(private.restore_operator_task(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('delivery-task'),pg_temp.tid(9323),pg_temp.tid(900))->>'outcome',
  'work_completed','a recovered delivery task cannot be restored');

-- SLK-15: a post-approval intro is still an ordinary fenced reply send until
-- accepted by the provider or proven sent by the ambiguous-history path.
set local role provena_migrator;
select ok(not has_function_privilege('provena_web',
    'private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)','EXECUTE')
  and not has_function_privilege('provena_worker','private.triage_intro_send_eligible(uuid)','EXECUTE'),
  'the internal intro core and eligibility predicate cannot be called directly');
update app.roles set scheduling_url='https://cal.example/intro' where id=pg_temp.s(1,'role_id');
update app.sending_domains set status='warming' where role_id=pg_temp.s(1,'role_id');
set local role provena_web;
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,roleSchedulingUrl}',
  'https://cal.example/intro','protected thread read projects the current Role scheduling link');
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>'{thread,introSentAt}',
  'null'::jsonb,'an approved candidate has no confirmed intro yet');
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,actionRow,introSendEligible}',
  'true','the protected read exposes exact approved intro eligibility separately');
set local role provena_migrator;
update app.conversations set triage_state='handled' where id=pg_temp.k('c1');
set local role provena_web;
select ok((private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{thread,actionRow,replyComposer,answerableReplyMessageId}')::uuid is not null,
  'a handled approved thread still projects the inbound message an intro answers');
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{thread,actionRow,replyComposer,subject}', 'Re: Synthetic subject',
  'a handled approved thread still projects the intro reply subject');
select pg_temp.keep('intro-lock',pg_temp.k('c1'),
  (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,triageLockVersion}')::bigint);
select is((select outcome from private.request_triage_reply_send(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  pg_temp.kn('intro-lock'),pg_temp.tid(9400),pg_temp.tid(900),'Ordinary reply',null,true)),
  'thread_closed','ordinary Reply remains blocked on a handled submission thread');
insert into tr select 'intro-request',to_jsonb(r) from private.request_triage_reply_send(
  pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  pg_temp.kn('intro-lock'),
  pg_temp.tid(9401),pg_temp.tid(900),'Looking forward to it, Synthetic',null,true,true) r;
select is(pg_temp.dv('intro-request','outcome'),'queued','approved thread queues an intro send');
set local role provena_migrator;
select ok((select is_intro and intro_submission_id=pg_temp.k('sub-1')
    from app.triage_reply_sends where id=pg_temp.du('intro-request','send_id')),
  'the intro intent pins its approved submission');
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),
  'client_approved','queuing does not introduce the candidate');
select pg_temp.keep('intro-sub-lock',pg_temp.k('sub-1'),
  (select lock_version from app.submissions where id=pg_temp.k('sub-1')));
set local role provena_web;
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),
  'pass','Synthetic Pass while intro is live',pg_temp.kn('intro-sub-lock'),pg_temp.tid(9404),pg_temp.tid(900))->>'outcome',
  'correction_not_supported','a queued intro fences a racing correction to Pass');
select is((select outcome from private.request_triage_reply_send(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  pg_temp.kn('intro-lock'),
  pg_temp.tid(9401),pg_temp.tid(900),'Looking forward to it, Synthetic',null,true,true)),
  'replayed','the exact intro request replays after the lock version advances');
select is((select outcome from private.request_triage_reply_send(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  pg_temp.kn('intro-lock'),
  pg_temp.tid(9401),pg_temp.tid(900),'Looking forward to it, Synthetic',null,true,false)),
  'idempotency_conflict','the same key cannot replay an intro as an ordinary reply');
set local role provena_worker;
insert into tr select 'intro-claim',to_jsonb(r) from private.claim_triage_reply_send(
  pg_temp.du('intro-request','send_id')) r;
select is(pg_temp.dv('intro-claim','outcome'),'claimed','worker claims the frozen intro send');
select ok(private.triage_reply_send_is_intro(pg_temp.du('intro-request','send_id')),
  'worker-only claim fact identifies the intro without changing the old claim signature');
set local role provena_migrator;
select throws_ok(pg_catalog.format('update app.roles set status=''archived'',archived_at=now() where id=%L::uuid',
    pg_temp.s(1,'role_id')),
  '23514',null,'Role archive refuses a claimed intro before its provider outcome is known');
select is((select status::text from app.roles where id=pg_temp.s(1,'role_id')),
  'active','refused archive leaves the Role active');
set local role provena_worker;
select is((select outcome from private.settle_triage_reply_send(pg_temp.du('intro-request','send_id'),
    pg_temp.du('intro-claim','claim_token'),'failed','provider_rate_limited')),
  'settled','a provider failure settles the intro without claiming delivery');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),
  'client_approved','a failed intro leaves the candidate approved');
select is((select status from app.operator_tasks where submission_id=pg_temp.k('sub-1')
    and type='post_approval_intro' order by created_at desc limit 1),'open',
  'a failed intro keeps the work open');
savepoint failed_intro_archive_probe;
update app.roles set status='archived',archived_at=now() where id=pg_temp.s(1,'role_id');
select is((select status::text from app.roles where id=pg_temp.s(1,'role_id')),
  'archived','Role archive is allowed after a definite intro failure');
set local role provena_web;
select is(private.load_triage_thread_with_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{triage,thread,availability,submission}',
  'false','archived Role no longer advertises Submit in the protected Triage read');
set local role provena_migrator;
rollback to savepoint failed_intro_archive_probe;
set local role provena_web;
select is(private.load_triage_thread_with_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{triage,thread,availability,submission}',
  'true','active Role keeps Submit available after the archive probe rolls back');
set local role provena_migrator;
savepoint inactive_company_probe;
update app.companies set status='archived',archived_at=now() where id=pg_temp.tid(20);
set local role provena_web;
select is(private.load_triage_thread_with_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{triage,thread,availability,submission}',
  'false','inactive Company also removes the protected Triage action offer');
set local role provena_migrator;
rollback to savepoint inactive_company_probe;
set local role provena_web;
select is(private.load_triage_thread_with_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))
    #>>'{triage,thread,availability,submission}',
  'true','active Company restores Triage availability after the archive probe rolls back');
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,actionRow,latestReplySend,bodyText}',
  'Looking forward to it, Synthetic','a failed intro retains its body for an edited retry');
insert into tr select 'intro-retry',to_jsonb(r) from private.request_triage_reply_send(
  pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,triageLockVersion}')::bigint,
  pg_temp.tid(9405),pg_temp.tid(900),'Looking forward to it, Synthetic',null,true,true) r;
select is(pg_temp.dv('intro-retry','outcome'),'queued','a failed intro permits a new exact send intent');
set local role provena_worker;
insert into tr select 'intro-retry-claim',to_jsonb(r) from private.claim_triage_reply_send(
  pg_temp.du('intro-retry','send_id')) r;
select is(pg_temp.dv('intro-retry-claim','outcome'),'claimed','worker claims the retried intro');
select is((select outcome from private.settle_triage_reply_send(pg_temp.du('intro-retry','send_id'),
    pg_temp.du('intro-retry-claim','claim_token'),'ambiguous','provider_timeout')),
  'settled','an uncertain provider answer remains ambiguous');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),
  'client_approved','ambiguous is not a confirmed intro');
select is((select status from app.operator_tasks where submission_id=pg_temp.k('sub-1')
    and type='post_approval_intro' order by created_at desc limit 1),'open',
  'the intro task stays open while send outcome is ambiguous');
select throws_ok(pg_catalog.format('update app.roles set status=''archived'',archived_at=now() where id=%L::uuid',
    pg_temp.s(1,'role_id')),
  '23514',null,'Role archive refuses an ambiguous intro until definite settlement');
select is((select status::text from app.roles where id=pg_temp.s(1,'role_id')),
  'active','ambiguous-send archive refusal leaves the Role active');
set local role provena_worker;
select is((select outcome from private.record_ambiguous_triage_reply_sent(
  pg_temp.du('intro-retry','send_id'),'Looking forward to it, Synthetic',
  'intro-email-one','intro-thread-one',now())),'recorded',
  'a matched ambiguous email confirms the intro through the shared sent path');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),
  'introduced','only the confirmed intro moves the candidate to Introduced');
select is((select status from app.operator_tasks where submission_id=pg_temp.k('sub-1')
    and type='post_approval_intro' order by created_at desc limit 1),'completed',
  'the same send-record transaction completes the intro task');
-- Bypass only the immutable-intent trigger inside this rolled-back test so the
-- database index itself proves a second confirmed intro cannot be stored.
alter table app.triage_reply_sends disable trigger triage_reply_sends_protected;
select throws_ok('update app.triage_reply_sends failed
    set status = ''sent'', error_code = null,
      provider_email_id = sent.provider_email_id,
      provider_thread_id = sent.provider_thread_id,
      sent_message_id = sent.sent_message_id,
      sent_at = sent.sent_at
    from app.triage_reply_sends sent
    where failed.is_intro and failed.status = ''failed''
      and sent.is_intro and sent.status = ''sent''
      and failed.candidacy_id = sent.candidacy_id',
  '23505', null, 'a second sent intro for the same candidacy violates the durable unique index');
alter table app.triage_reply_sends enable trigger triage_reply_sends_protected;
select ok((select intro_sent_at is not null from (select
    (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,introSentAt}')::timestamptz intro_sent_at) x),
  'thread read retains a durable confirmed intro timestamp');
set local role provena_web;
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,actionRow,introSendEligible}',
  'false','a confirmed intro closes the protected intro eligibility fact');
select is((select outcome from private.request_triage_reply_send(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,triageLockVersion}')::bigint,
  pg_temp.tid(9402),pg_temp.tid(900),'A duplicate intro',null,true,true)),
  'intro_already_sent','a fresh request cannot send a second confirmed intro');
set local role provena_migrator;
update app.conversations set triage_state='unread' where id=pg_temp.k('c1');
select pg_temp.keep('after-intro-sub-count',null::uuid,
  (select pg_catalog.count(*) from app.submissions where candidacy_id=pg_temp.s(1,'candidacy_id')));
select pg_temp.keep('after-intro-outbox-count',null::uuid,
  (select pg_catalog.count(*) from app.outbox_events));
select pg_temp.keep('after-intro-idempotency-count',null::uuid,
  (select pg_catalog.count(*) from app.idempotency_records));
set local role provena_web;
select is((select outcome from private.submit_from_triage(
  pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
  (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>>'{thread,triageLockVersion}')::bigint,
  pg_temp.tid(9406),pg_temp.tid(900),'Another synthetic client note',null)),
  'intro_already_sent','a reopened thread cannot submit after a confirmed intro');
select ok((select outcome='submitted' and was_replayed and submission_id=pg_temp.k('sub-1')
  from private.submit_from_triage(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),
    pg_temp.kn('c1'),pg_temp.tid(6101),pg_temp.tid(900),
    'Synthetic note for sub-1.',null)),
  'the original completed Submit still replays after the intro');
set local role provena_migrator;
select is((select pg_catalog.count(*) from app.submissions where candidacy_id=pg_temp.s(1,'candidacy_id')),
  pg_temp.kn('after-intro-sub-count'),'a refused post-intro submit adds no submission');
select is((select pg_catalog.count(*) from app.outbox_events),
  pg_temp.kn('after-intro-outbox-count'),'a refused post-intro submit adds no outbox event');
select is((select pg_catalog.count(*) from app.idempotency_records),
  pg_temp.kn('after-intro-idempotency-count'),'a refused post-intro submit adds no idempotency row');
select pg_temp.keep('sub2-lock',pg_temp.k('sub-2'),(select lock_version from app.submissions where id=pg_temp.k('sub-2')));
set local role provena_web;
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),
  'approve','Synthetic correction to Approve',pg_temp.kn('sub2-lock'),
  pg_temp.tid(9403),pg_temp.tid(900))->>'outcome','recorded',
  'a Member can correct an original client Pass to Approve');
set local role provena_migrator;
select is((select status::text from app.submissions where id=pg_temp.k('sub-2')),
  'passed','the original client Pass status remains immutable history');
select ok((select current_pipeline_state='client_approved' from app.candidacies where id=pg_temp.s(2,'candidacy_id'))
  and exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-2')
    and type='post_approval_intro' and status='open'),
  'corrected Approve moves the candidate and opens the intro task');
set local role provena_web;
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c2'))#>>'{thread,actionRow,introSendEligible}',
  'true','effective corrected Approve opens intro eligibility despite historical submission status Passed');
set local role provena_migrator;
update app.sending_domains set status='warming' where role_id=pg_temp.s(2,'role_id');
insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,
  sender_actor_kind,sender_sending_inbox_id,sender_provider_connection_id,subject,body_text,
  provider_connection_id,delivery_status,occurred_at)
select pg_temp.tid(702),pg_temp.k('c2'),slot.company_id,slot.role_id,slot.candidacy_id,
  slot.person_id,'email','outbound','provider',slot.inbox_id,pg_temp.tid(30),
  'Synthetic subject','Synthetic outreach body.',pg_temp.tid(30),'delivered',now()-interval '1 day'
from ts slot where slot.slot=2;
insert into app.message_participants(message_id,ordinal,role,actor_kind,sending_inbox_id,address_snapshot,display_name_snapshot)
select pg_temp.tid(702),0,'from','provider',slot.inbox_id,slot.mailbox_address,'Sender Synthetic'
from ts slot where slot.slot=2;
set local role provena_web;
insert into tr select 'archived-intro',to_jsonb(r) from private.request_triage_reply_send(
  pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c2'),
  (private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c2'))#>>'{thread,triageLockVersion}')::bigint,
  pg_temp.tid(9407),pg_temp.tid(900),'Synthetic corrected intro',null,true,true) r;
select is(pg_temp.dv('archived-intro','outcome'),'queued',
  'effective corrected Approve can queue the exact intro send');
set local role provena_migrator;
update app.roles set status='archived',archived_at=now() where id=pg_temp.s(2,'role_id');
select is((select status from app.operator_tasks where submission_id=pg_temp.k('sub-2')
    and type='post_approval_intro' order by created_at desc limit 1),'completed',
  'Role archive retires outstanding intro work on the historical approved card');
set local role provena_web;
select is(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c2'))#>>'{thread,actionRow,introSendEligible}',
  'false','archive closes the intro composer eligibility before delivery');
set local role provena_worker;
insert into tr select 'archived-intro-claim',to_jsonb(r) from private.claim_triage_reply_send(
  pg_temp.du('archived-intro','send_id')) r;
select is(pg_temp.dv('archived-intro-claim','outcome'),'refused',
  'worker refuses a queued intro after its Role is archived');
select is(pg_temp.dv('archived-intro-claim','refusal_code'),'thread_closed',
  'archive claim refusal is a terminal send state with no provider call');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(2,'candidacy_id')),
  'client_approved','refused archived intro does not introduce the candidate');
update app.roles set status='archived',archived_at=now() where id=pg_temp.s(5,'role_id');
select is((select status::text from app.submissions where id=pg_temp.k('recovery-sub')),
  'withdrawn','archiving a Role withdraws its still-pending client card');
select ok(exists(select 1 from app.outbox_events where aggregate_id=pg_temp.k('recovery-sub')
    and event_type='provena/submission.card.update.requested.v1'
    and payload_json->>'reason'='withdrawn'),
  'archive withdrawal asks the card updater to reflect withdrawal');

set local role provena_migrator;
select * from finish();
rollback;
