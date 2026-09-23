-- SLK-09 uses real protected Triage and delivery producers for pending-card lineage.
begin;
select plan(111);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('17300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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
insert into app.role_brain_items(id,role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id,evidence_exemption_reason)
values(pg_temp.tid(4999),(pg_temp.sub('sub-2')).role_brain_version_id,'synthetic-antipattern','anti_pattern','Synthetic anti-pattern',0,'human_authored',pg_temp.tid(11),'Explicit synthetic test fact.');
-- End synthetic fixture lineage.

select ok(not has_table_privilege('provena_web','app.submission_decisions','INSERT')
  and not has_table_privilege('provena_worker','app.submission_decision_corrections','INSERT'),
  'runtime roles cannot bypass protected decision commands');
select ok((select relrowsecurity from pg_class where oid='app.submission_decision_corrections'::regclass)
  and has_table_privilege('provena_backup','app.submission_decision_corrections','SELECT'),
  'correction history is default-deny with backup visibility');
select ok(has_function_privilege('provena_web',
  'private.record_submission_decision(uuid,uuid,text,text,text,text,text,text,text[],text,uuid)','EXECUTE')
  and not has_function_privilege('provena_worker',
  'private.record_submission_decision(uuid,uuid,text,text,text,text,text,text,text[],text,uuid)','EXECUTE'),
  'only verified ingress web composition can record a client decision');
select ok(not has_function_privilege('provena_web',
  'private.complete_operator_task_for(text,uuid,text,text,uuid)','EXECUTE'),
  'Members cannot directly mark unfinished work completed');
set local role provena_migrator;
insert into tk(label,id) select 'slack-connection',id from app.provider_connections where provider='slack' and scope_type='global';
select ok(has_function_privilege('provena_worker','private.load_slack_thread_context(uuid,text,text,text)','EXECUTE')
  and not has_function_privilege('provena_web','private.load_slack_thread_context(uuid,text,text,text)','EXECUTE'),
  'thread context is granted only to the worker runtime');
set local role provena_worker;
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0SYNCH01','1700000000.000001','U0NEWUSER'),
  jsonb_build_object('schemaVersion',1,'outcome','matched','submissionId',pg_temp.k('sub-1'),
    'installationTeamId','T0SYNTH01','botUserId','U0SYNBOT1','actor',null),
  'an exact card supplies installation identity but does not invent an unknown author');
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0OTHER01','1700000000.000001','U0NEWUSER'),
  '{"schemaVersion":1,"outcome":"unmatched"}'::jsonb,'wrong channel context exposes no identity');
select is(private.load_slack_thread_context(pg_temp.tid(9998),'C0SYNCH01','1700000000.000001','U0NEWUSER'),
  '{"schemaVersion":1,"outcome":"unmatched"}'::jsonb,'wrong connection context exposes no identity');
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0SYNCH01','1999999999.000001','U0NEWUSER'),
  '{"schemaVersion":1,"outcome":"unmatched"}'::jsonb,'unknown root context exposes no identity');
select throws_ok(format('select private.load_slack_thread_context(null,%L,%L,null)','C0SYNCH01','1700000000.000001'),
  '22023',null,'thread context rejects malformed ownership before lookup');
select ok(has_function_privilege('provena_worker','private.load_submission_decision_card(uuid)','EXECUTE')
  and not has_function_privilege('provena_web','private.load_submission_decision_card(uuid)','EXECUTE'),
  'only workers may load the original decision card receipt');
set local role provena_worker;
select is(private.load_submission_decision_card(pg_temp.k('sub-1')),
  '{"schemaVersion":1,"outcome":"not_found"}'::jsonb,'pending submissions expose no decision card facts');

set local role provena_web;
insert into tr values ('auth',private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0SYNCH01','T0CLIENT1','U0CLIENT1'));
select is(pg_temp.dv('auth','outcome'),'ok','the original client team can act on its pending card');
select ok(pg_temp.d('auth') ?& array['schemaVersion','submissionId','candidateName','roleTitle','cplFirstName','roleBrainVersionId','antiPatterns','externalActorId'],
  'authorization reloads exact card and pinned Brain facts');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.tid(9999),'C0SYNCH01','T0CLIENT1','U0CLIENT1')->>'outcome',
  'stale_reference','a different nonce cannot act');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0OTHER01','T0CLIENT1','U0CLIENT1')->>'outcome',
  'channel_mismatch','a valid nonce is bound to its original channel');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0SYNCH01','T0OTHER01','U0CLIENT1')->>'outcome',
  'channel_mismatch','a foreign team cannot act');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0SYNCH01','T0SYNTH01','U0MEMBER1')->>'outcome',
  'provena_member','Provena workspace users cannot decide for a client');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0SYNCH01','T0SYNTH01','U0MEMBER1'),
  '{"schemaVersion":1,"outcome":"provena_member","companyName":"Delivery Company A"}'::jsonb,
  'a verified Provena press receives only the Company needed by its private explanation');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0OTHER01','T0CLIENT1','U0CLIENT1'),
  '{"schemaVersion":1,"outcome":"channel_mismatch"}'::jsonb,'a wrong-channel press receives no product identity');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.tid(9999),'C0SYNCH01','T0CLIENT1','U0CLIENT1'),
  '{"schemaVersion":1,"outcome":"stale_reference"}'::jsonb,'a stale nonce receives no product identity');
select throws_ok(format('select private.authorize_slack_action(null,%L,%L,%L,%L)',pg_temp.k('nonce-1'),'C0SYNCH01','T0CLIENT1','U0CLIENT1'),
  '22023',null,'malformed authorization fails before storage');
select is(pg_temp.decide(1,'empty-pass','pass','{}','   ')->>'outcome','empty_pass','Pass requires feedback');
select is(pg_temp.decide(1,'unknown-reason','pass',array['invented_reason'],null)->>'outcome','invalid_reason','unknown reasons fail closed');
select is(pg_temp.decide(1,'duplicate-reason','pass',array['location','location'],null)->>'outcome','invalid_reason','duplicate reasons are refused');
select is(pg_temp.decide(1,'foreign-brain','pass',array['brain:'||pg_temp.tid(4999)::text],null)->>'outcome','invalid_reason','another Brain item cannot become feedback');
select is(pg_temp.decide(1,'approve-reason','approve',array['location'],null)->>'outcome','invalid_reason','Approve accepts no Pass reasons');
select throws_ok($$select pg_temp.decide(1,'too-long','pass','{}',repeat('x',4001))$$,
  '22023',null,'oversized notes are rejected without truncation');
set local role provena_migrator;
select is((select count(*)::integer from app.submission_decisions where submission_id in
  (select id from tk where label like 'sub-%')),0,'all refused requests leave no decision');
select is((select status::text from app.submissions where id=pg_temp.k('sub-1')),'pending','refused requests leave the pending card intact');

set local role provena_web;
insert into tr values ('approve',pg_temp.decide(1,'approve-once','approve','{}','Please introduce us.'));
insert into tr values ('approve-replay',pg_temp.decide(1,'approve-once','approve','{}','Please introduce us.'));
insert into tr values ('approve-loser',pg_temp.decide(1,'later-pass','pass',array['location'],null));
select is(pg_temp.dv('approve','outcome'),'recorded','Approve records the first immutable decision');
select is(pg_temp.dv('approve-replay','outcome'),'replayed','identical trigger replay returns the original decision');
select is(pg_temp.d('approve-replay')->'decision',pg_temp.d('approve')->'decision','replay retains original actor and timestamp');
select is(pg_temp.dv('approve-loser','outcome'),'already_decided','another trigger cannot overwrite the winner');
select is(pg_temp.d('approve-loser')#>>'{decision,actorName}','Synthetic client','the losing request names the first decider');
select is(private.authorize_slack_action(pg_temp.k('sub-1'),pg_temp.k('nonce-1'),'C0SYNCH01','T0CLIENT1','U0CLIENT1'),
  jsonb_build_object('schemaVersion',1,'outcome','not_pending','candidateName','Delivery person 1','decision',pg_temp.d('approve')->'decision'),
  'a verified decided-card press receives exact candidate and original decision facts');
select is(pg_temp.decide(1,'approve-once','approve','{}','Changed text')->>'outcome','idempotency_conflict','trigger reuse with changed content is refused');
insert into tr values ('passed',pg_temp.decide(2,'pass-once','pass',array['too_senior','location','brain:'||pg_temp.tid(4999)::text],'Synthetic review note.'));
select is(pg_temp.dv('passed','outcome'),'recorded','Pass records feedback with its decision');
select is(pg_temp.d('passed')#>'{decision,reasonLabels}','["Too senior","Location","Synthetic anti-pattern"]'::jsonb,'fixed reason labels are snapshotted in selection order');
select is((select outcome from private.submit_from_triage(pg_temp.tid(11),pg_temp.tid(1),
  pg_temp.k('c2'),pg_temp.kn('c2'),pg_temp.tid(6102),pg_temp.tid(900),'Synthetic note for sub-2.',null)),
  'submitted','an exact earlier Submit replay still returns its receipt after a client Pass');
select is((select outcome from private.submit_from_triage(pg_temp.tid(11),pg_temp.tid(1),
  pg_temp.k('c2'),pg_temp.kn('c2'),pg_temp.tid(6199),pg_temp.tid(900),'A fresh attempt after Pass.',null)),
  'client_passed_for_role','a new Submit does not bypass the recorded client Pass');
insert into tr values ('known',pg_temp.decide(3,'known-once','pass',array['already_known'],null));
select is(pg_temp.dv('known','outcome'),'recorded','code-only already-known feedback is valid');
select isnt(pg_temp.d('known')->'suppressionId','null'::jsonb,'already-known stores Company suppression atomically');
set local role provena_worker;
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0SYNCH01','1700000000.000001','U0CLIENT1')->'actor',
  jsonb_build_object('teamId','T0CLIENT1','displayName','Synthetic client'),
  'the verified thread returns its already recorded external author');
set local role provena_migrator;
do $body$ begin perform private.upsert_slack_external_actor(pg_temp.k('slack-connection'),'T0OTHERTEAM','U0CLIENT1','Different synthetic identity',now()); end $body$;
set local role provena_worker;
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0SYNCH01','1700000000.000001','U0CLIENT1')->'actor',
  'null'::jsonb,'ambiguous workspace matches never invent an author team');
select is(private.load_submission_decision_card(pg_temp.k('sub-1')),
  jsonb_build_object('schemaVersion',1,'outcome','loaded','submissionId',pg_temp.k('sub-1'),
    'decision',pg_temp.d('approve')->'decision','deciderUserId','U0CLIENT1','cardUpdatedAt',null,'noticeTs',null),
  'worker decision read reloads original history before a provider receipt exists');
select is(private.mark_submission_decision_card_updated(pg_temp.k('sub-1'),
  (pg_temp.d('approve')#>>'{decision,id}')::uuid,'1999999999.000001','1700000002.000001','Synthetic approval notice.',now())->>'outcome',
  'stale','decision receipt cannot replace a different root card');
select is(private.mark_submission_decision_card_updated(pg_temp.k('sub-1'),
  (pg_temp.d('approve')#>>'{decision,id}')::uuid,'1700000000.000001','1700000002.000001','Synthetic approval notice.',now())->>'outcome',
  'recorded','original decision and root pin the card-update receipt');
select is(private.mark_submission_decision_card_updated(pg_temp.k('sub-1'),
  (pg_temp.d('approve')#>>'{decision,id}')::uuid,'1700000000.000001','1700000002.000001','Synthetic approval notice.',now())->>'outcome',
  'replayed','the exact provider receipt replays');
select is(private.mark_submission_decision_card_updated(pg_temp.k('sub-1'),
  (pg_temp.d('approve')#>>'{decision,id}')::uuid,'1700000000.000001','1700000002.000001','Changed notice.',now())->>'outcome',
  'conflict','receipt replay must preserve the original composer text');
select is(private.load_submission_decision_card(pg_temp.k('sub-1')),
  jsonb_build_object('schemaVersion',1,'outcome','loaded','submissionId',pg_temp.k('sub-1'),
    'decision',pg_temp.d('approve')->'decision','deciderUserId','U0CLIENT1','cardUpdatedAt',now(),'noticeTs','1700000002.000001'),
  'worker decision read returns the separately persisted exact provider receipt');
select ok(exists(select 1 from jsonb_array_elements(private.list_slack_submission_threads(100,now())->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-1')::text),'catch-up includes recently decided cards');
insert into tr values ('old-card-recovery',private.list_slack_submission_threads(100,now()+interval '14 days'));
select ok(exists(select 1 from jsonb_array_elements(pg_temp.d('old-card-recovery')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-2')::text),
  'an old decided card without its update receipt remains recoverable');
select ok(not exists(select 1 from jsonb_array_elements(pg_temp.d('old-card-recovery')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-1')::text),
  'an old decided card with its update receipt leaves the seven-day catch-up window');
insert into tr values('poll-first',private.list_slack_submission_threads(1,now()+interval '1 second'));
insert into tr values('poll-second',private.list_slack_submission_threads(1,now()+interval '2 seconds'));
select isnt(pg_temp.d('poll-first')#>>'{rows,0,submissionId}',pg_temp.d('poll-second')#>>'{rows,0,submissionId}',
  'successive bounded polls advance beyond the first thread');
insert into tr values ('old-card-recovery',private.list_slack_submission_threads(100,now()+interval '14 days'));
select ok(exists(select 1 from jsonb_array_elements(pg_temp.d('old-card-recovery')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-2')::text),
  'an old decided card without its update receipt remains recoverable');
select ok(not exists(select 1 from jsonb_array_elements(pg_temp.d('old-card-recovery')->'rows') row
  where row->>'submissionId'=pg_temp.k('sub-1')::text),
  'an old decided card with its update receipt leaves the seven-day catch-up window');
select throws_ok($$select private.list_slack_submission_threads(101,now())$$,'22023',null,'catch-up has a hard database bound');
set local role provena_migrator;
select is((select count(*)::integer from app.submission_decisions where submission_id=pg_temp.k('sub-1')),1,'only one original Approve exists');
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),'client_approved','Approve advances the stored candidate');
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(2,'candidacy_id')),'client_passed','Pass advances the stored candidate');
select ok((select actor_kind='external_user' and actor_member_id is null and external_actor_id is not null
  from app.submission_decisions where submission_id=pg_temp.k('sub-3')),'client decisions never impersonate a Member');
select ok(exists(select 1 from app.feedback_events where id=pg_temp.du('passed','feedbackEventId')),
  'Pass feedback and decision commit together');
select ok(exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='post_approval_intro' and status='open')
  and exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-2') and type='client_passed' and status='open'),
  'Approve and Pass raise their distinct operator tasks');
select ok(not exists(select 1 from app.outbox_events where aggregate_id in (pg_temp.k('sub-1'),pg_temp.k('sub-2'))
  and (payload_json::text like '%Synthetic review note%' or payload_json::text like '%Please introduce us%')),
  'decision events carry no feedback or note content');
select throws_ok(format('update app.submission_decisions set note_text=%L where submission_id=%L','overwrite',pg_temp.k('sub-2')),
  '55000',null,'the original client decision is immutable');
select pg_temp.keep('pass-lock',pg_temp.k('sub-2'),(pg_temp.sub('sub-2')).lock_version);
select pg_temp.keep('approve-lock',pg_temp.k('sub-1'),(pg_temp.sub('sub-1')).lock_version);
select ok((select triage_state='open' from app.conversations where id=pg_temp.k('c1'))
  and (select submitted_from_reply_message_id=pg_temp.m('d1b') from app.submissions where id=pg_temp.k('sub-1'))
  and (select triage_status='open' from app.replies where message_id=pg_temp.m('d1b')),
  'client Approve reopened the submitted Triage thread and reply');

set local role provena_web;
select is(private.record_submission_decision_correction(pg_temp.tid(13),pg_temp.tid(3),pg_temp.k('sub-2'),'approve','Reason',pg_temp.kn('pass-lock'),pg_temp.tid(9100),pg_temp.tid(900))->>'outcome',
  'actor_forbidden','a revoked Member cannot correct a decision');
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),'approve',' ',pg_temp.kn('pass-lock'),pg_temp.tid(9101),pg_temp.tid(900))->>'outcome',
  'note_required','a correction needs its reason');
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),'approve','Correction reason',999,pg_temp.tid(9102),pg_temp.tid(900))->>'outcome',
  'conflict','correction compares the exact lock');
insert into tr values ('correction',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),'approve','Client clarified the decision.',pg_temp.kn('pass-lock'),pg_temp.tid(9103),pg_temp.tid(900)));
insert into tr values ('correction-replay',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2'),'approve','Client clarified the decision.',pg_temp.kn('pass-lock'),pg_temp.tid(9103),pg_temp.tid(900)));
select is(pg_temp.dv('correction','outcome'),'recorded','Pass may be corrected to Approve');
select is(pg_temp.dv('correction-replay','outcome'),'replayed','correction is replay-safe');
select is(pg_temp.d('correction')->'correction',pg_temp.d('correction-replay')->'correction','correction replay preserves its own history row');
insert into tr values ('reverse-correction',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),'pass','Warp changed its mind before an introduction.',pg_temp.kn('approve-lock'),pg_temp.tid(9104),pg_temp.tid(900)));
insert into tr values ('reverse-correction-replay',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),'pass','Warp changed its mind before an introduction.',pg_temp.kn('approve-lock'),pg_temp.tid(9104),pg_temp.tid(900)));
select is(pg_temp.dv('reverse-correction','outcome'),'recorded','Approve may be corrected to Pass before an introduction');
select is(pg_temp.dv('reverse-correction-replay','outcome'),'replayed','reverse correction replays without a second write');
select is(pg_temp.d('reverse-correction')->'correction',pg_temp.d('reverse-correction-replay')->'correction','reverse replay returns its exact correction');
set local role provena_migrator;
select is((select decision from app.submission_decisions where submission_id=pg_temp.k('sub-2')),'pass','correction never rewrites the original Pass');
select is((select count(*)::integer from app.submission_decision_corrections where submission_id=pg_temp.k('sub-2')),1,'replay appends no second correction');
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(2,'candidacy_id')),'client_approved','corrected Approve advances the candidate');
select ok(exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-2') and type='client_passed' and status='completed')
  and exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-2') and type='post_approval_intro' and status='open'),
  'corrected Approve completes Pass attention and raises the intro task');
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),'client_passed','corrected Pass advances the candidate');
select ok(exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='post_approval_intro' and status='completed')
  and exists(select 1 from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='client_passed' and status='open'),
  'corrected Pass completes intro work and raises Pass attention');
select is((select triage_state::text from app.conversations where id=pg_temp.k('c1')),'handled','corrected Pass closes the original Triage thread');
select is((select triage_status::text from app.replies where message_id=pg_temp.m('d1b')),'handled','corrected Pass closes the submitted reply');
select is((select private.slack_task_document(id)->>'reason' from app.operator_tasks
  where submission_id=pg_temp.k('sub-1') and type='client_passed' and status='open'),
  'Warp changed its mind before an introduction.','Pass task shows the Member correction note, not invented client feedback');
select is((select decision from app.submission_decisions where submission_id=pg_temp.k('sub-1')),'approve','reverse correction preserves the client Approve');
select is((select count(*)::integer from app.feedback_events where submission_id=pg_temp.k('sub-1')),0,'Member correction invents no client feedback');
select is((select count(*)::integer from app.submission_decision_corrections where submission_id=pg_temp.k('sub-1')),1,'reverse replay appends no second correction');
select is((select count(*)::integer from app.audit_events where action='submission.correction_recorded' and resource_id=pg_temp.k('sub-1')),1,'reverse correction has one Member audit');
set local role provena_web;
insert into tr values ('same-pass-correction',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),'pass','Warp clarified why it passed.',(pg_temp.d('reverse-correction')->>'lockVersion')::bigint,pg_temp.tid(9107),pg_temp.tid(900)));
select is(pg_temp.dv('same-pass-correction','outcome'),'recorded','same-direction Pass clarification appends its own correction');
set local role provena_migrator;
select is((select private.slack_task_document(id)->>'reason' from app.operator_tasks
  where submission_id=pg_temp.k('sub-1') and type='client_passed' and status='open'),
  'Warp clarified why it passed.','open Pass task reads the newest same-direction correction note');
select is((select count(*)::integer from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='client_passed' and status='open'),1,'same-direction clarification does not duplicate Pass work');
set local role provena_web;
insert into tr values ('later-approve-correction',private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),'approve','Warp corrected the correction before an introduction.',(pg_temp.d('same-pass-correction')->>'lockVersion')::bigint,pg_temp.tid(9106),pg_temp.tid(900)));
select is(pg_temp.dv('later-approve-correction','outcome'),'recorded','a later clarification can restore Approve before introduction');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),'client_approved','later clarification restores the approved candidate state');
select is((select count(*)::integer from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='post_approval_intro' and status='open'),1,'later Approve raises a fresh intro task');
select is((select count(*)::integer from app.operator_tasks where submission_id=pg_temp.k('sub-1') and type='client_passed' and status='completed'),1,'later Approve completes Pass attention');
set local role provena_worker;
select pg_temp.reply(1,'d1c','A later candidate reply still needs attention.',now()-interval '1 hour');
set local role provena_migrator;
update app.replies set triage_status='open' where message_id=pg_temp.m('d1c');
update app.conversations set triage_state='open' where id=pg_temp.k('c1');
select ok(pg_temp.conv(pg_temp.m('d1c'))=pg_temp.k('c1')
  and (select triage_state='open' from app.conversations where id=pg_temp.k('c1')),
  'a later candidate reply is on the reopened submitted Triage thread');
set local role provena_web;
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-1'),'pass','Warp changed its mind again while a newer reply was open.',
  (pg_temp.d('later-approve-correction')->>'lockVersion')::bigint,pg_temp.tid(9108),pg_temp.tid(900))->>'outcome',
  'recorded','a later Pass correction is allowed before intro with a newer candidate reply');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(1,'candidacy_id')),'client_passed',
  'later Pass correction still moves the candidate to Passed');
select is((select triage_state::text from app.conversations where id=pg_temp.k('c1')),'open',
  'later candidate reply keeps its Triage thread open');
select is((select triage_status::text from app.replies where message_id=pg_temp.m('d1c')),'open',
  'later candidate reply remains open for a Member');

update app.slack_channels set status='revoked',retired_at=now() where id=pg_temp.du('st','slack_channel_id');
set local role provena_worker;
select is(private.load_slack_thread_context(pg_temp.k('slack-connection'),'C0SYNCH01','1700000000.000001',null)->>'outcome',
  'matched','retired original cards still have a capture context');
set local role provena_web;
select is(private.authorize_slack_action(pg_temp.k('sub-4'),pg_temp.k('nonce-4'),'C0SYNCH01','T0CLIENT1','U0CLIENT1')->>'outcome',
  'ok','retiring the original channel does not invalidate its existing card');
select is(pg_temp.decide(4,'retired-approve','approve','{}',null)->>'outcome','recorded','existing retired-channel cards remain decidable');
set local role provena_migrator;
select * from private.transition_candidate(pg_temp.s(4,'candidacy_id'),'introduced'::app.candidate_pipeline_state,
  'system'::app.actor_kind,null,null,null,null,'submission',pg_temp.k('sub-4'),null,null,now(),pg_temp.tid(900),null,'{}'::jsonb);
select pg_temp.keep('introduced-lock',pg_temp.k('sub-4'),(pg_temp.sub('sub-4')).lock_version);
set local role provena_web;
select is(private.record_submission_decision_correction(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-4'),'pass','Warp changed its mind after the intro.',pg_temp.kn('introduced-lock'),pg_temp.tid(9105),pg_temp.tid(900))->>'outcome',
  'correction_not_supported','a sent introduction prevents reverse correction');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies where id=pg_temp.s(4,'candidacy_id')),'introduced','refused reverse correction leaves the introduced candidate untouched');
select is((select count(*)::integer from app.submission_decision_corrections where submission_id=pg_temp.k('sub-4')),0,'refused reverse correction appends no history');
select * from private.withdraw_submission(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-5'),pg_temp.kn('nonce-5'),pg_temp.tid(9201),pg_temp.tid(900));
select is(private.authorize_slack_action(pg_temp.k('sub-5'),pg_temp.k('nonce-5'),'C0SYNCH01','T0CLIENT1','U0CLIENT1')->>'outcome',
  'withdrawn','withdrawn authorization is named');
select is(private.authorize_slack_action(pg_temp.k('sub-5'),pg_temp.k('nonce-5'),'C0SYNCH01','T0CLIENT1','U0CLIENT1'),
  '{"schemaVersion":1,"outcome":"withdrawn","candidateName":"Delivery person 5"}'::jsonb,
  'a verified withdrawn-card press receives only the candidate needed by its private explanation');
select is(pg_temp.decide(5,'after-withdraw','approve','{}',null)->>'outcome','withdrawn','a client decision cannot revive a withdrawn card');
select is(private.load_submission_client_state(pg_temp.tid(13),pg_temp.tid(3),pg_temp.k('sub-1'))->>'outcome',
  'actor_forbidden','a revoked actor cannot read decision history');
insert into tr values ('state',private.load_submission_client_state(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('sub-2')));
select ok(pg_temp.d('state')#>>'{state,decision,decision}'='pass'
  and pg_temp.d('state')#>>'{state,correction,decision}'='approve','Member projection distinguishes original and corrected decisions');
select ok(not (pg_temp.d('state')->'state' ?| array['actionNonce','claimToken','deliverySnapshot','emailTranscript']),
  'Member decision read excludes private action and transcript data');

set local role provena_migrator;
select * from finish();
rollback;
