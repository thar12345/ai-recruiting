-- Interested reply Slack alerts: one notification per conversation, written
-- with the classifier's label, and the worker doors that post it.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends. Every
-- reply is created by Sending's own producers and classified through the
-- real accept, claim and completion doors, so the label rules are the ones
-- production runs. Written directly: an alert's age and next attempt time
-- (time passing), its attempt count (to reach the cap without ten runs), and
-- one reply's step attribution and missing body, which Sending's reducers
-- write at intake.
begin;
select plan(33);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('24400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Revision, table and privileges
-- ---------------------------------------------------------------------------

select ok(exists(select 1 from app.schema_revisions
    where revision = '20261114185836' and minimum_runtime_revision = '20261101021046'),
  'the alert migration records its revision without moving the stored runtime floor');

select ok(
  (select relrowsecurity from pg_catalog.pg_class
   where oid = 'app.interested_reply_notifications'::regclass)
  and exists(select 1 from pg_catalog.pg_policy as policy
    where policy.polrelid = 'app.interested_reply_notifications'::regclass
      and policy.polcmd = 'r'
      and policy.polroles = array['provena_backup'::regrole]::oid[])
  and (select pg_catalog.count(*) from pg_catalog.pg_policy as policy
    where policy.polrelid = 'app.interested_reply_notifications'::regclass) = 1,
  'the notification table has row security and only the backup read policy');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'authenticator', 'supabase_auth_admin', 'provena_web', 'provena_worker',
      'provena_release_operator']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name, 'app.interested_reply_notifications',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
  and pg_catalog.has_table_privilege('provena_backup', 'app.interested_reply_notifications', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.interested_reply_notifications',
    'INSERT,UPDATE,DELETE,TRUNCATE'),
  'no runtime holds a table privilege; the backup role only reads');

create temporary table irn_fn(grantee text not null, signature text primary key) on commit drop;
insert into irn_fn values
  ('provena_worker', 'private.claim_interested_reply_notification(uuid,text,uuid,integer)'),
  ('provena_worker', 'private.settle_interested_reply_notification(uuid,uuid,text,text,text,integer)'),
  ('provena_worker', 'private.dead_letter_interested_reply_notification(uuid)'),
  ('provena_worker', 'private.list_interested_reply_notifications_to_resume(integer)'),
  ('nobody', 'private.request_interested_reply_notification(uuid,uuid,uuid,uuid)');

select is(
  (select pg_catalog.count(*)::integer from irn_fn
   join pg_catalog.pg_proc as function_row
     on function_row.oid = pg_catalog.to_regprocedure(irn_fn.signature)
   where function_row.proowner = 'provena_migrator'::regrole
     and function_row.prosecdef
     and function_row.proconfig = array['search_path=""']::text[]),
  5,
  'all five alert functions exist, migrator-owned, security definer, with an empty search path');

select ok(
  (select pg_catalog.bool_and(pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE'))
   from irn_fn where grantee = 'provena_worker')
  and not exists(
    select 1 from irn_fn
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'authenticator', 'supabase_auth_admin', 'provena_web', 'provena_worker',
      'provena_backup']) as caller(name)
    where caller.name <> irn_fn.grantee
      and pg_catalog.has_function_privilege(caller.name, irn_fn.signature, 'EXECUTE')),
  'only the worker runs the four doors, and nobody calls the request helper');

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)',
    'EXECUTE'),
  'the replaced classification completion keeps its worker-only grant');

select ok(
  exists(select 1 from pg_catalog.pg_constraint
    where conname = 'interested_reply_notifications_conversation_key'
      and contype = 'u'
      and conrelid = 'app.interested_reply_notifications'::regclass),
  'the conversation is unique, so a conversation is alerted at most once');

-- ---------------------------------------------------------------------------
-- Fixtures (the slot and reply producers are suite 135's)
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'alert-cpl@example.test', 'Alert synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Alert Company', 'interested-alert-company', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create temporary table tm(label text primary key, message_id uuid not null) on commit drop;
grant select, insert on tm to provena_web, provena_worker;
create temporary table tr(label text primary key, doc jsonb) on commit drop;
grant select, insert on tr to provena_web, provena_worker;

create function pg_temp.m(p_label text) returns uuid language plpgsql stable as $fn$
begin return (select message_id from tm where label = p_label); end $fn$;
create function pg_temp.d(p_label text) returns jsonb language plpgsql stable as $fn$
begin return (select doc from tr where label = p_label); end $fn$;
create function pg_temp.dv(p_label text, p_key text) returns text language plpgsql stable as $fn$
begin return (select doc ->> p_key from tr where label = p_label); end $fn$;
create function pg_temp.conv(p_message uuid) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from app.messages where id = p_message); end $fn$;
create function pg_temp.alerts(p_conversation uuid) returns integer language plpgsql stable as $fn$
begin
  return (select pg_catalog.count(*)::integer from app.interested_reply_notifications
    where conversation_id = p_conversation);
end $fn$;
create function pg_temp.alert_events(p_conversation uuid) returns integer language plpgsql stable as $fn$
begin
  return (select pg_catalog.count(*)::integer
    from app.outbox_events as event_row
    join app.interested_reply_notifications as alert on alert.id = event_row.aggregate_id
    where alert.conversation_id = p_conversation
      and event_row.event_type = 'provena/interested-reply.notify.requested.v1');
end $fn$;
create function pg_temp.alert_id(p_conversation uuid) returns uuid language plpgsql stable as $fn$
begin
  return (select id from app.interested_reply_notifications where conversation_id = p_conversation);
end $fn$;

create function pg_temp.slot(p_slot integer)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'alert.lead.s' || p_slot || '@example.test';
  local_part text := 'sender' || p_slot;
  domain_name text := 'alert-' || p_slot || '.example.test';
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
    values (rid, company, 'Alert fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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

  insert into app.people(id, full_name) values (person, 'Alert person ' || p_slot);
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, person, 'personal', email, private.normalize_email(email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'alert_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'alert-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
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
      'alert-provider-campaign-' || p_slot, '{}', now());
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
      'alert-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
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
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'alert-msg-' || p_key,
    p_at, null, pg_temp.sha('alert-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'alert-provider-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'alert-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'alert-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Publish the reply's handoff (the generic dispatcher's write), then accept it
-- as the worker with the classifier on or off, as accept-reply-v1 does. The
-- helper reads as the migrator and calls only the door as the worker.
create function pg_temp.accept(p_key text, p_classifier boolean) returns void
language plpgsql as $fn$
declare
  generation integer;
begin
  update app.outbox_events as event_row
  set status = 'succeeded', published_at = now()
  from app.reply_classification_handoffs as handoff
  where handoff.message_id = pg_temp.m(p_key)
    and event_row.id = handoff.current_outbox_event_id;
  select handoff.dispatch_generation into generation
  from app.reply_classification_handoffs as handoff
  where handoff.message_id = pg_temp.m(p_key);
  perform pg_catalog.set_config('role', 'provena_worker', true);
  perform * from private.accept_reply_handoff(
    pg_temp.m(p_key), generation, p_classifier, now(), pg_temp.tid(900));
  perform pg_catalog.set_config('role', 'provena_migrator', true);
end
$fn$;

-- Claim the live job and complete it with a label as the worker, keeping the
-- completion.
create function pg_temp.classify(p_key text, p_label app.reply_label, p_as text default null)
returns void language plpgsql as $fn$
declare
  job_id uuid;
  claimed record;
  completed record;
begin
  select job.id into job_id from app.reply_classification_jobs as job
  where job.message_id = pg_temp.m(p_key) and job.completed_at is null;
  perform pg_catalog.set_config('role', 'provena_worker', true);
  select * into claimed from private.claim_reply_classification(job_id);
  select * into completed from private.complete_reply_classification(
    job_id, claimed.ai_run_id, claimed.claim_token, p_label, 'Synthetic rationale.', 1, 1, 0);
  perform pg_catalog.set_config('role', 'provena_migrator', true);
  insert into tr values (coalesce(p_as, 'complete-' || p_key), pg_catalog.jsonb_build_object(
    'outcome', completed.outcome, 'label_applied', completed.label_applied,
    'job_id', job_id, 'ai_run_id', claimed.ai_run_id, 'claim_token', claimed.claim_token));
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

select pg_temp.slot(slot) from pg_catalog.generate_series(1, 6) as slot;
set constraints all immediate;
set constraints all deferred;

set local role provena_worker;
select pg_temp.reply(1, 'r1', 'Yes, I would like to talk.', false, now() - interval '3 hours');
select pg_temp.reply(2, 'r2a', 'Who is the client?', false, now() - interval '3 hours');
select pg_temp.reply(3, 'r3', 'Sounds good, tell me more.', false, now() - interval '3 hours');
select pg_temp.reply(4, 'r4', 'Not for me, thanks.', false, now() - interval '3 hours');
select pg_temp.reply(5, 'r5', 'Happy to chat.', false, now() - interval '3 hours');
select pg_temp.reply(6, 'r6', 'Yes please.', false, now() - interval '3 hours');
set local role provena_migrator;
select pg_temp.accept(label, label <> 'r5')
from pg_catalog.unnest(array['r1', 'r2a', 'r3', 'r4', 'r5', 'r6']) as label;

-- ---------------------------------------------------------------------------
-- The first interested label notifies once, and nothing repeats it
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select pg_temp.classify('r1', 'interested');
set local role provena_migrator;

select ok(
  pg_temp.dv('complete-r1', 'outcome') = 'completed'
  and (pg_temp.d('complete-r1') ->> 'label_applied')::boolean
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r1'))) = 1
  and pg_temp.alert_events(pg_temp.conv(pg_temp.m('r1'))) = 1,
  'the classifier applying interested writes one alert and one outbox event with the label');

select ok(
  (select alert.reply_message_id = pg_temp.m('r1')
     and alert.company_id = pg_temp.tid(20)
     and alert.role_id = (select role_id from ts where slot = 1)
     and alert.status = 'pending' and alert.attempt_count = 0
     and alert.ai_run_id = (pg_temp.dv('complete-r1', 'ai_run_id'))::uuid
   from app.interested_reply_notifications as alert
   where alert.conversation_id = pg_temp.conv(pg_temp.m('r1'))),
  'the alert names the reply, the Company, the Role and the classifier run');

select is(
  (select pg_catalog.array_agg(key order by key)
   from app.outbox_events as event_row
   cross join lateral pg_catalog.jsonb_object_keys(event_row.payload_json) as key
   where event_row.aggregate_id = pg_temp.alert_id(pg_temp.conv(pg_temp.m('r1')))),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId',
    'recordId', 'roleId', 'schemaVersion'],
  'the event carries exactly the eight envelope identifiers');

select ok(
  (select event_row.payload_json ->> 'recordId' = pg_temp.alert_id(pg_temp.conv(pg_temp.m('r1')))::text
     and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
     and event_row.payload_json -> 'roleId' = 'null'::jsonb
     and event_row.payload_json -> 'candidacyId' = 'null'::jsonb
     and event_row.payload_json::text not like '%Alert person%'
     and event_row.payload_json::text not like '%would like%'
     and event_row.payload_json::text not like '%@%'
     and event_row.payload_schema_version = 1
     and event_row.idempotency_key = 'interested-reply.notify.requested.v1:'
       || pg_temp.alert_id(pg_temp.conv(pg_temp.m('r1')))::text
   from app.outbox_events as event_row
   where event_row.aggregate_id = pg_temp.alert_id(pg_temp.conv(pg_temp.m('r1')))),
  'the event names its alert and carries no name, reply text or address');

-- A replayed completion is refused before any write.
set local role provena_worker;
insert into tr select 'replay-r1', to_jsonb(c)
from private.complete_reply_classification(
  (pg_temp.dv('complete-r1', 'job_id'))::uuid, (pg_temp.dv('complete-r1', 'ai_run_id'))::uuid,
  (pg_temp.dv('complete-r1', 'claim_token'))::uuid, 'interested', 'Synthetic rationale.', 1, 1, 0) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('replay-r1', 'outcome') = 'replayed'
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r1'))) = 1
  and pg_temp.alert_events(pg_temp.conv(pg_temp.m('r1'))) = 1,
  'a replayed classification adds no alert and no event');

-- A later interested reply in the same conversation.
set local role provena_worker;
select pg_temp.reply(1, 'r1b', 'Also, Tuesday works.', false, now() - interval '1 hour');
set local role provena_migrator;
select pg_temp.accept('r1b', true);
select pg_temp.classify('r1b', 'interested');
set local role provena_migrator;

select ok(
  pg_temp.conv(pg_temp.m('r1b')) = pg_temp.conv(pg_temp.m('r1'))
  and (pg_temp.d('complete-r1b') ->> 'label_applied')::boolean
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r1'))) = 1
  and pg_temp.alert_events(pg_temp.conv(pg_temp.m('r1'))) = 1
  and (select reply_message_id from app.interested_reply_notifications
       where conversation_id = pg_temp.conv(pg_temp.m('r1'))) = pg_temp.m('r1'),
  'a later interested reply in an alerted conversation does not alert again');

-- ---------------------------------------------------------------------------
-- other, then interested, alerts once
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select pg_temp.classify('r2a', 'other');
set local role provena_migrator;

select is(pg_temp.alerts(pg_temp.conv(pg_temp.m('r2a'))), 0,
  'a conversation labelled other has no alert');

set local role provena_worker;
select pg_temp.reply(2, 'r2b', 'Actually yes, I am interested.', false, now() - interval '1 hour');
set local role provena_migrator;
select pg_temp.accept('r2b', true);
select pg_temp.classify('r2b', 'interested');
set local role provena_migrator;

select ok(
  pg_temp.conv(pg_temp.m('r2b')) = pg_temp.conv(pg_temp.m('r2a'))
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r2a'))) = 1
  and (select reply_message_id from app.interested_reply_notifications
       where conversation_id = pg_temp.conv(pg_temp.m('r2a'))) = pg_temp.m('r2b'),
  'a first reply labelled other and a later one labelled interested alerts once, for the later reply');

-- ---------------------------------------------------------------------------
-- Only the classifier's applied label alerts
-- ---------------------------------------------------------------------------

-- A Member labels the thread interested before the classifier completes.
select id as conv_r3, triage_lock_version as lock_r3
from app.conversations where id = pg_temp.conv(pg_temp.m('r3'))
\gset
set local role provena_web;
insert into tr select 'relabel-r3', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), :'conv_r3'::uuid,
  :'lock_r3'::bigint, pg_temp.tid(5001), pg_temp.tid(900), 'interested') as r;
set local role provena_migrator;

select ok(
  (select current_label = 'interested' from app.conversations where id = pg_temp.conv(pg_temp.m('r3')))
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r3'))) = 0,
  'a Member relabelling a thread interested does not alert');

set local role provena_migrator;
select pg_temp.classify('r3', 'interested');
set local role provena_migrator;

select ok(
  pg_temp.dv('complete-r3', 'outcome') = 'completed'
  and not (pg_temp.d('complete-r3') ->> 'label_applied')::boolean
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r3'))) = 0,
  'a classifier interested that keeps the Member''s label (labelApplied false) does not alert');

set local role provena_migrator;
select pg_temp.classify('r4', 'not_interested');
set local role provena_migrator;

select is(pg_temp.alerts(pg_temp.conv(pg_temp.m('r4'))), 0,
  'a not_interested label does not alert');

select ok(
  (select classification_state = 'not_enabled' from app.replies where message_id = pg_temp.m('r5'))
  and pg_temp.alerts(pg_temp.conv(pg_temp.m('r5'))) = 0
  and not exists(select 1 from app.reply_classification_jobs where message_id = pg_temp.m('r5')),
  'with the classifier off there is no label and no alert');

select ok(
  (select pg_catalog.count(*) from app.interested_reply_notifications) = 2
  and (select pg_catalog.count(*) from app.outbox_events
       where event_type = 'provena/interested-reply.notify.requested.v1') = 2,
  'across every rule only the two first classifier-interested conversations alerted');

-- ---------------------------------------------------------------------------
-- Worker doors
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select pg_temp.classify('r6', 'interested');
set local role provena_migrator;
select pg_temp.alert_id(pg_temp.conv(pg_temp.m('r1'))) as alert_r1,
  pg_temp.alert_id(pg_temp.conv(pg_temp.m('r2a'))) as alert_r2,
  pg_temp.alert_id(pg_temp.conv(pg_temp.m('r6'))) as alert_r6
\gset

-- A client channel in app.slack_channels.
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(31), 'slack', 'global', 'global', 'Synthetic Slack',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));
insert into app.slack_installations(
  id, provider_connection_id, provider, installation_type, app_id, team_id,
  bot_user_id, granted_scopes_json, status, installed_at)
values (pg_temp.tid(32), pg_temp.tid(31), 'slack', 'provena_workspace', 'A0SYNTHETIC',
  'T0SYNTHETIC', 'U0SYNTHBOT', '[]', 'connected', now());
insert into app.slack_channels(id, company_id, slack_installation_id, channel_id,
  remote_team_ids_json, status)
values (pg_temp.tid(33), pg_temp.tid(20), pg_temp.tid(32), 'C0CLIENT01', '[]', 'connected');

set local role provena_worker;
insert into tr select 'claim-client', private.claim_interested_reply_notification(
  :'alert_r1'::uuid, 'C0CLIENT01', pg_temp.tid(7001), 120);
insert into tr select 'claim-unset', private.claim_interested_reply_notification(
  :'alert_r2'::uuid, null, pg_temp.tid(7002), 120);
insert into tr select 'claim-ok', private.claim_interested_reply_notification(
  :'alert_r6'::uuid, 'C0INTERNAL1', pg_temp.tid(7003), 120);
insert into tr select 'claim-busy', private.claim_interested_reply_notification(
  :'alert_r6'::uuid, 'C0INTERNAL1', pg_temp.tid(7004), 120);
insert into tr select 'claim-unknown', private.claim_interested_reply_notification(
  pg_temp.tid(4242), 'C0INTERNAL1', pg_temp.tid(7005), 120);
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-client', 'outcome') = 'refused'
  and pg_temp.dv('claim-client', 'reasonCode') = 'client_channel_refused'
  and not pg_temp.d('claim-client') ? 'notification'
  and (select status = 'refused' and settled_at is not null and attempt_count = 0
         and claim_token is null
       from app.interested_reply_notifications
       where id = :'alert_r1'::uuid),
  'a configured id that is a client channel is refused, settled, and returns no content');

select ok(
  pg_temp.dv('claim-unset', 'outcome') = 'skipped'
  and pg_temp.dv('claim-unset', 'reasonCode') = 'channel_not_configured'
  and not pg_temp.d('claim-unset') ? 'notification'
  and (select status = 'skipped' and last_error_code = 'channel_not_configured'
       from app.interested_reply_notifications
       where id = :'alert_r2'::uuid),
  'with no channel configured the alert is skipped and returns no content');

select is(
  pg_temp.d('claim-ok') -> 'notification',
  pg_catalog.jsonb_build_object(
    'conversationId', pg_temp.conv(pg_temp.m('r6')),
    'candidateName', 'Alert person 6',
    'linkedinUrl', null,
    'companyName', 'Alert Company',
    'roleTitle', 'Alert fixture 6',
    'stepPosition', null,
    'stepCount', null,
    'replyBody', 'Yes please.'),
  'the claim returns the name, Company, Role and reply, and no step Sending did not attribute');

select ok(
  pg_temp.dv('claim-ok', 'outcome') = 'claimed'
  and (pg_temp.dv('claim-ok', 'attemptNumber'))::integer = 1
  and (pg_temp.dv('claim-ok', 'leaseExpiresAt'))::timestamptz
    = pg_catalog.transaction_timestamp() + interval '120 seconds'
  and pg_temp.dv('claim-busy', 'outcome') = 'busy'
  and pg_temp.dv('claim-busy', 'retryAt') = pg_temp.dv('claim-ok', 'leaseExpiresAt')
  and pg_temp.dv('claim-unknown', 'outcome') = 'not_found',
  'the claim leases on the database clock, a second claim is busy, and an unknown id is not found');

select throws_ok(
  $$select private.claim_interested_reply_notification(
    '24400000-0000-4000-8000-000000000001', '#prov-interested', '24400000-0000-4000-8000-000000000002', 120)$$,
  '22023', null,
  'a channel that is not a Slack channel id is refused as invalid input');

set local role provena_worker;
insert into tr select 'settle-stale', private.settle_interested_reply_notification(
  :'alert_r6'::uuid, pg_temp.tid(7999), 'posted', null,
  '1700000000.000100', null);
insert into tr select 'settle-retry', private.settle_interested_reply_notification(
  :'alert_r6'::uuid, pg_temp.tid(7003), 'retry', 'ratelimited',
  null, 30);
set local role provena_migrator;

select ok(
  pg_temp.dv('settle-stale', 'outcome') = 'stale'
  and pg_temp.dv('settle-retry', 'outcome') = 'settled'
  and (select status = 'pending' and claim_token is null and settled_at is null
         and last_error_code = 'ratelimited'
         and next_attempt_at = pg_catalog.transaction_timestamp() + interval '30 seconds'
       from app.interested_reply_notifications
       where id = :'alert_r6'::uuid),
  'a settlement under another token is stale; a retry releases the lease and waits');

select throws_ok(
  pg_catalog.format($$select private.settle_interested_reply_notification(%L, %L, 'retry',
    'Slack said Alert person 6', null, null)$$,
    :'alert_r6'::uuid, pg_temp.tid(7003)),
  '22023', null,
  'a failure reason must be a code, never provider or candidate text');

-- The recovery sweep sees the alert only after its event path had five minutes.
set local role provena_worker;
insert into tr select 'resume-fresh', private.list_interested_reply_notifications_to_resume(25);
set local role provena_migrator;
update app.interested_reply_notifications
set created_at = now() - interval '10 minutes', next_attempt_at = now() - interval '1 second'
where id = :'alert_r6'::uuid;
set local role provena_worker;
insert into tr select 'resume-due', private.list_interested_reply_notifications_to_resume(25);
insert into tr select 'claim-again', private.claim_interested_reply_notification(
  :'alert_r6'::uuid, 'C0INTERNAL1', pg_temp.tid(7006), 120);
insert into tr select 'dead-busy', private.dead_letter_interested_reply_notification(
  :'alert_r6'::uuid);
insert into tr select 'settle-posted', private.settle_interested_reply_notification(
  :'alert_r6'::uuid, pg_temp.tid(7006), 'posted', null,
  '1700000000.000100', null);
insert into tr select 'claim-after-post', private.claim_interested_reply_notification(
  :'alert_r6'::uuid, 'C0INTERNAL1', pg_temp.tid(7007), 120);
insert into tr select 'dead-after-post', private.dead_letter_interested_reply_notification(
  :'alert_r6'::uuid);
insert into tr select 'resume-after-post', private.list_interested_reply_notifications_to_resume(25);
set local role provena_migrator;

select ok(
  pg_temp.d('resume-fresh') = '[]'::jsonb
  and pg_temp.d('resume-due') = pg_catalog.jsonb_build_array(:'alert_r6'::uuid)
  and pg_temp.d('resume-after-post') = '[]'::jsonb,
  'the sweep lists a pending alert once its event path had its turn, and never a posted one');

select ok(
  pg_temp.dv('claim-again', 'outcome') = 'claimed'
  and (pg_temp.dv('claim-again', 'attemptNumber'))::integer = 2
  and pg_temp.dv('dead-busy', 'outcome') = 'busy',
  'a released alert is claimed again and counted, and dead-lettering waits out the live lease');

select ok(
  pg_temp.dv('settle-posted', 'outcome') = 'settled'
  and (select status = 'posted' and slack_message_ts = '1700000000.000100'
         and settled_at is not null and claim_token is null and last_error_code is null
       from app.interested_reply_notifications
       where id = :'alert_r6'::uuid)
  and pg_temp.dv('claim-after-post', 'outcome') = 'settled'
  and pg_temp.dv('dead-after-post', 'outcome') = 'already_settled',
  'a posted alert records its message and is never claimed or dead-lettered again');

-- Retries exhausted, and the attempt cap shared by both paths.
set local role provena_worker;
select pg_temp.reply(4, 'r4b', 'On second thought, yes.', false, now() - interval '30 minutes');
set local role provena_migrator;
select pg_temp.accept('r4b', true);
select pg_temp.classify('r4b', 'interested');
select pg_temp.alert_id(pg_temp.conv(pg_temp.m('r4'))) as alert_r4
\gset
set local role provena_worker;
insert into tr select 'dead-pending', private.dead_letter_interested_reply_notification(
  :'alert_r4'::uuid);
set local role provena_migrator;

select ok(
  pg_temp.dv('dead-pending', 'outcome') = 'dead_lettered'
  and (select status = 'dead_lettered' and last_error_code = 'workflow_retries_exhausted'
         and settled_at is not null
       from app.interested_reply_notifications
       where id = :'alert_r4'::uuid),
  'a pending alert whose retries are spent is dead-lettered visibly');

set local role provena_worker;
select pg_temp.reply(5, 'r5b', 'Yes, interested.', false, now() - interval '30 minutes');
set local role provena_migrator;
select pg_temp.accept('r5b', true);
select pg_temp.classify('r5b', 'interested');
select pg_temp.alert_id(pg_temp.conv(pg_temp.m('r5'))) as alert_r5
\gset
update app.interested_reply_notifications set attempt_count = 10
where id = :'alert_r5'::uuid;
set local role provena_worker;
insert into tr select 'claim-capped', private.claim_interested_reply_notification(
  :'alert_r5'::uuid, 'C0INTERNAL1', pg_temp.tid(7008), 120);
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-capped', 'outcome') = 'dead_lettered'
  and pg_temp.dv('claim-capped', 'reasonCode') = 'attempts_exhausted'
  and not pg_temp.d('claim-capped') ? 'notification',
  'after ten attempts the claim dead-letters instead of posting');

-- ---------------------------------------------------------------------------
-- Attributed step and unavailable body, read inside the claim
-- ---------------------------------------------------------------------------

-- Attribute r1b to step 2 the way Sending's reducer does, and drop its body.
update app.messages set content_availability = 'unavailable', body_text = ''
where id = pg_temp.m('r1b');
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id, channel,
  candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.tid(8001), s.enrollment_id, s.version_id, pg_temp.tid(30), 'email',
  s.candidacy_id, step.id, 'scheduled', now() - interval '1 day', 1
from ts as s
join app.campaign_steps as step on step.campaign_version_id = s.version_id and step.position = 2
where s.slot = 1;
update app.sending_observations as observation
set campaign_version_id = (select version_id from ts where slot = 1),
  sequence_step_execution_id = pg_temp.tid(8001)
from app.replies as reply_row
where reply_row.message_id = pg_temp.m('r1b')
  and observation.id = reply_row.sending_observation_id;
update app.interested_reply_notifications
set reply_message_id = pg_temp.m('r1b'), status = 'pending', settled_at = null,
  last_error_code = null
where id = :'alert_r1'::uuid;

set local role provena_worker;
insert into tr select 'claim-step', private.claim_interested_reply_notification(
  :'alert_r1'::uuid, 'C0INTERNAL1', pg_temp.tid(7009), 120);
set local role provena_migrator;

select ok(
  (pg_temp.d('claim-step') -> 'notification' ->> 'stepPosition')::integer = 2
  and (pg_temp.d('claim-step') -> 'notification' ->> 'stepCount')::integer = 2
  and pg_temp.d('claim-step') -> 'notification' -> 'replyBody' = 'null'::jsonb,
  'an attributed step is read as position of count, and an unavailable body is null, not empty text');

select * from finish();
rollback;
