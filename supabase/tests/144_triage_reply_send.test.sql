-- TRI-14, migration 3: Triage reply sends and reply drafting.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Replies are created by Sending's producers, reply drafts by the drafting job
-- commands, sends by `request_triage_reply_send` and settled by the worker and
-- reconciliation commands. Claim tokens and lock versions are read from the
-- command or row that produced them.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Role Brain version with items, its approval pointer, and a Company Brain
--   version (the generation workers; suites 33 and 140 build them the same
--   way);
-- - a Person, contact method, published membership and enrollment, and a ready
--   sending domain (the sourcing, release and provisioning lanes; suites 135
--   and 141);
-- - a sent sequence step's outbound message (Sending's send confirmation;
--   suites 136 and 141 write it the same way);
-- - the provider effect row the executor claims before its call (the TRI-15
--   worker, through the existing `claim_provider_effect` door);
-- - a reply linked from an address the Person record does not carry (the
--   unmatched link command; suite 142 exercises it end to end), and a matched
--   reply Sending observed from a different address (`record_reply`'s
--   address comparison);
-- - a completed provider effect and the thread's provider identifier (the
--   TRI-15 executor; Sending's thread binding);
-- - a retired mailbox, a mailbox halt, a disconnected connection, and an
--   inbound reply without a provider identifier (provider and health
--   observations);
-- - a second thread on one candidacy (a provider race; suite 141 builds it the
--   same way);
-- - an elapsed lease and a send queued a day ago (time passing).
begin;
select plan(191);
grant provena_web, provena_worker, provena_release_operator to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('14300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- The reviewed reply draft prompt is active after migrations
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000003'
     and capability = 'triage_reply_draft' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and activated_at is not null and retired_at is null),
  1,
  'triage_reply_draft v1 is active exactly once after migrations');
select is(
  (select output_schema_json from app.ai_prompt_versions
   where capability = 'triage_reply_draft' and version_number = 1),
  '{"type":"object","additionalProperties":false,"required":["text"],"properties":{"text":{"type":"string","minLength":1,"maxLength":4000}}}'::jsonb,
  'the seeded output schema is the TRI-01 message draft schema exactly');
select ok(
  (select pg_catalog.char_length(prompt_template) between 1 and 64000
     and prompt_template !~ '^[[:space:]]' and prompt_template !~ '[[:space:]]$'
     and prompt_template is not distinct from normalize(prompt_template, NFC)
     and prompt_template !~ '\{[a-z_]+\}'
     and schema_hash = pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
   from app.ai_prompt_versions
   where capability = 'triage_reply_draft' and version_number = 1),
  'the seeded template is trimmed, NFC, inside the loader bound, has no variables and its schema hash matches');

-- ---------------------------------------------------------------------------
-- Schema rules and privileges
-- ---------------------------------------------------------------------------

select ok(
  (select indisunique and indpred is null from pg_catalog.pg_index
   where indexrelid = 'app.triage_reply_sends_one_live_key'::regclass)
  and (select attgenerated = 's' from pg_catalog.pg_attribute
       where attrelid = 'app.triage_reply_sends'::regclass and attname = 'active_candidacy_id')
  and (select pg_catalog.pg_get_expr(adbin, adrelid) ~ 'completed_at IS NULL'
       from pg_catalog.pg_attrdef
       where adrelid = 'app.triage_reply_sends'::regclass
         and adnum = (select attnum from pg_catalog.pg_attribute
           where attrelid = 'app.triage_reply_sends'::regclass and attname = 'active_candidacy_id')),
  'one live send per candidacy is a total unique key over a generated column that names only completion');
select ok(
  exists(select 1 from pg_catalog.pg_trigger
    where tgrelid = 'app.triage_reply_sends'::regclass and tgname = 'triage_reply_sends_protected')
  and (select relrowsecurity from pg_catalog.pg_class where oid = 'app.triage_reply_sends'::regclass),
  'the send table is protected by its lifecycle trigger and row-level security');
select ok(
  not has_table_privilege('provena_web', 'app.triage_reply_sends', 'select')
  and not has_table_privilege('provena_worker', 'app.triage_reply_sends', 'select')
  and not has_table_privilege('provena_worker', 'app.triage_reply_sends', 'update')
  and has_table_privilege('provena_backup', 'app.triage_reply_sends', 'select'),
  'no runtime role reads or writes the send table directly; backup reads it');
select ok(
  has_function_privilege('provena_web',
    'private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)', 'execute')
  and not has_function_privilege('provena_worker',
    'private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)', 'execute')
  and not has_function_privilege('provena_web', 'private.claim_triage_reply_send(uuid)', 'execute')
  and has_function_privilege('provena_worker', 'private.claim_triage_reply_send(uuid)', 'execute')
  and has_function_privilege('provena_worker',
    'private.record_triage_reply_sent(uuid,uuid,text,text,text,timestamptz)', 'execute')
  and has_function_privilege('provena_worker', 'private.settle_triage_reply_send(uuid,uuid,text,text)', 'execute')
  and has_function_privilege('provena_worker',
    'private.record_ambiguous_triage_reply_sent(uuid,text,text,text,timestamptz)', 'execute')
  and has_function_privilege('provena_worker',
    'private.settle_unmatched_ambiguous_triage_reply_send(uuid,uuid,timestamptz)', 'execute')
  and has_function_privilege('provena_worker',
    'private.list_ambiguous_triage_reply_sends_due(timestamptz,integer)', 'execute')
  and has_function_privilege('provena_worker',
    'private.list_triage_reply_sends_due(integer,timestamptz)', 'execute')
  and not has_function_privilege('provena_web',
    'private.list_triage_reply_sends_due(integer,timestamptz)', 'execute')
  and not has_function_privilege('provena_web',
    'private.settle_unmatched_ambiguous_triage_reply_send(uuid,uuid,timestamptz)', 'execute')
  and has_function_privilege('provena_worker',
    'private.sweep_stuck_triage_reply_sends(integer,timestamptz)', 'execute')
  and not has_function_privilege('provena_web',
    'private.sweep_stuck_triage_reply_sends(integer,timestamptz)', 'execute'),
  'the web requests a send; only the worker claims, records, settles, reconciles, lists and sweeps');
select ok(
  not exists (
    select 1 from pg_catalog.unnest(array[
      'private.protect_triage_reply_send()',
      'private.triage_reply_body_is_valid(text)',
      'private.triage_thread_reply_mailbox(uuid)',
      'private.triage_reply_mailbox_refusal(uuid,uuid)',
      'private.triage_reply_recipient_refusal(uuid,uuid,uuid)',
      'private.complete_triage_reply_send_stuck_task(uuid,uuid)',
      'private.record_ambiguous_triage_reply_sent_internal(uuid,uuid,text,text,text,timestamptz,text)',
      'private.raise_triage_reply_send_task(uuid,text)',
      'private.record_triage_reply_sent_internal(uuid,uuid,text,text,text,timestamptz,text)',
      'private.triage_reply_recipient_suppressed(uuid,uuid,uuid)',
      'private.maintain_stuck_triage_reply_send(uuid,timestamptz)'
    ]) as helper(signature)
    cross join pg_catalog.unnest(array['provena_web', 'provena_worker', 'provena_backup']) as runtime(role_name)
    where has_function_privilege(runtime.role_name, helper.signature, 'execute')),
  'no runtime role may call the send helpers');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'reply-cpl-one@example.test', 'Reply synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'reply-cpl-two@example.test', 'Reply second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'reply-cpl-revoked@example.test', 'Reply revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id, primary_domain) values
  (pg_temp.tid(20), 'Reply Company A', 'triage-reply-company-a', 'UTC', pg_temp.tid(11), 'reply-company.example');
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
create function pg_temp.send(p_slot integer) returns app.triage_reply_sends language plpgsql stable as $fn$
begin
  return (select send_row from app.triage_reply_sends as send_row
    where send_row.candidacy_id = pg_temp.s(p_slot, 'candidacy_id')
    order by send_row.created_at desc, send_row.id desc limit 1);
end $fn$;
-- The thread read's action row as the web reads it.
create function pg_temp.action_row(p_label text, p_conversation uuid) returns void
language plpgsql as $fn$
begin
  insert into tr values (p_label,
    private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), p_conversation) #> '{thread,actionRow}');
end $fn$;
-- Time passing: a send was queued a day ago. The lifecycle trigger freezes
-- `created_at`, so it is set around it.
create function pg_temp.age_send_by(p_send uuid, p_age interval) returns void language plpgsql as $fn$
begin
  alter table app.triage_reply_sends disable trigger triage_reply_sends_protected;
  update app.triage_reply_sends set created_at = now() - p_age where id = p_send;
  alter table app.triage_reply_sends enable trigger triage_reply_sends_protected;
end $fn$;
create function pg_temp.age_send(p_send uuid) returns void language plpgsql as $fn$
begin
  perform pg_temp.age_send_by(p_send, interval '25 hours');
end $fn$;
-- Time passing: a send has been ambiguous a while. The protected trigger allows
-- an ambiguous row to stay ambiguous, and `ambiguous_at` is not frozen intent.
create function pg_temp.age_ambiguity(p_send uuid, p_age interval) returns void language plpgsql as $fn$
begin
  update app.triage_reply_sends set ambiguous_at = now() - p_age where id = p_send;
end $fn$;
-- Time passing: a send's lease elapses.
create function pg_temp.expire_send_lease(p_send uuid) returns void language plpgsql as $fn$
begin
  update app.triage_reply_sends set lease_expires_at = now() - interval '1 second'
  where id = p_send;
end $fn$;

create function pg_temp.slot(p_slot integer,p_origin text default 'provisioned') returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.r' || p_slot || '@example.test';
  local_part text := 'replier' || p_slot;
  domain_name text := 'triage-reply-' || p_slot || '.example.test';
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
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id, scheduling_url)
    values (rid, company, 'Reply fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11),
      'https://calendar.example/reply-' || p_slot);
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

  insert into app.people(id, full_name) values (person, 'Reply person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'triage-reply-fixture-' || p_slot,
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
    id, company_id, role_id, domain_name, status, created_by_member_id, provider_connection_id)
    values (did, company, rid, domain_name, 'ready', pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id,origin,warmup_status,warmup_enabled,health_status,last_health_sync_at,
    slow_ramp_enabled,provider_reported_daily_cap,client_connection_status)
    values (iid,case when p_origin='client_connected' then null else did end, company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic' || p_slot, 'Head of Talent', pg_temp.tid(30),p_origin,
      case when p_origin='client_connected' then 'ready'::app.inbox_warmup_status else 'not_started'::app.inbox_warmup_status end,
      p_origin<>'client_connected','healthy',now(),false,150,
      case when p_origin='client_connected' then 'connected' end);
  if p_origin='client_connected' then
    insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
    values(iid,company,rid,pg_temp.tid(11));
  end if;
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'triage-reply-campaign-' || p_slot, '{}', now());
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
      'triage-reply-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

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
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'reply-msg-' || p_key,
    p_at, null, pg_temp.sha('reply-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-reply-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'reply-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'reply-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Sending's send confirmation: the first step's outbound message on the thread.
create function pg_temp.outbound(p_slot integer, p_label text) returns void language plpgsql as $fn$
begin
  insert into app.messages(
    id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
    sender_actor_kind, sender_sending_inbox_id, sender_provider_connection_id, subject,
    body_text, provider_connection_id, delivery_status, occurred_at)
  select pg_temp.tid(700 + p_slot), pg_temp.conv(pg_temp.m(p_label)), slot.company_id, slot.role_id,
    slot.candidacy_id, slot.person_id, 'email', 'outbound', 'provider', slot.inbox_id, pg_temp.tid(30),
    'Synthetic subject', 'Synthetic outreach body.', pg_temp.tid(30), 'delivered', now() - interval '1 day'
  from ts as slot where slot.slot = p_slot;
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
    'reply-msg-' || p_key, p_at, null, pg_temp.sha('reply-unmatched-' || p_key), null, null,
    pg_temp.tid(900), null, null, p_mailbox, null, null, 'reply-msg-' || p_key,
    'reply-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'reply-msg-' || p_key, 'reply-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, p_at, pg_temp.tid(900));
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

-- Slot 1: drafting and the sent path. Slot 2: rejection, ambiguity and two
-- reconciliation passes. Slot 3: no mailbox carried the thread. Slot 4:
-- ambiguity found in history. Slot 5: a lapsed claim. Slot 6: suppression at
-- claim. Slot 7: a mailbox retired after the request. Slot 8: a health halt,
-- then a disconnected provider. Slot 9: an operator halt. Slot 10: a declined
-- thread. Slot 11: a reply without a provider identifier. Slot 12: a reply
-- linked from an address that is suppressed on its own. Slot 13: a reply from
-- an address nobody stored. Slot 14: that address noticed after the request.
-- Slot 15: a linked reply answered at its own address. Slot 16: a takeover
-- racing an accepted send. Slot 17: a takeover over a completed effect.
-- Slots 18 and 19: sends stuck queued and claimed, and slot 19's second
-- thread. Slot 20: an acceptance recorded after a takeover claimed again.
-- Slots 21 and 22: sends queued a day ago. Slot 23: a thread closed while its
-- reply waited. Slot 24: a send claimed by a worker that never called. Slot 25:
-- the same, found by recovery. Slot 26: the same with a provider effect row, so
-- it is ambiguous rather than expired. Slot 27: a sent reply in the history.
-- Slots 28 and 29: sends the gate-free sweep expires and raises a task for.
select pg_temp.slot(slot) from pg_catalog.generate_series(1, 29) as slot;

-- Provider-free account snapshots pass through the production identity recorder.
set local role provena_worker;
select private.record_sending_inbox_provisioned(inbox_id,mailbox_address) from ts;
set local role provena_migrator;
create temporary table triage_identity_fixture as
 select id,identity_revision,provider_mapping_id,email::text,first_name,last_name
 from app.sending_inboxes where id in (select inbox_id from ts);
grant select on triage_identity_fixture to provena_worker;
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(id,identity_revision,provider_mapping_id,
 email,first_name,last_name,clock_timestamp()) from triage_identity_fixture;
set local role provena_migrator;

-- The correction fixture needs an earlier send in the reply's policy day;
-- subtracting a fixed minute crosses that boundary just after midnight.
create function pg_temp.policy_day_prior_send(p_at timestamptz,p_zone text)
returns timestamptz language sql as $fn$
 select day_start+(p_at-day_start)/2
 from (select date_trunc('day',p_at at time zone p_zone) at time zone p_zone as day_start) bounds;
$fn$;
create temporary table tr_history_clock as
 select pg_temp.policy_day_prior_send(now(),policy.send_time_zone) as prior_at
 from private.current_sending_policy() policy;
grant select on tr_history_clock to provena_worker;
select ok((select bool_and(prior_at<at_time
 and (prior_at at time zone zone_name)::date=(at_time at time zone zone_name)::date)
 from (values
  ('2026-10-31T05:00:36Z'::timestamptz,'America/Chicago'),
  ('2026-10-31T00:00:36Z'::timestamptz,'UTC'),
  ('2026-10-31T23:59:59Z'::timestamptz,'UTC')) samples(at_time,zone_name)
 cross join lateral (select pg_temp.policy_day_prior_send(at_time,zone_name) as prior_at) earlier),
 'the sequence fixture stays earlier within the reply policy day, including just after midnight');

create function pg_temp.outbound_history(p_slot integer,p_resource text,p_at timestamptz default now())
returns text language sql as $fn$
 select outcome from ts slot cross join lateral private.recover_outbound_history_send(
   pg_temp.tid(30),p_resource,'distinct-rfc-id','triage-reply-campaign-'||p_slot,
   slot.mailbox_address,slot.lead_email,p_at,p_at,pg_temp.sha('triage-history-'||p_resource),pg_temp.tid(900))
 where slot.slot=p_slot;
$fn$;
grant execute on function pg_temp.outbound_history(integer,text,timestamptz) to provena_worker;
create function pg_temp.stable_send_webhook(p_slot integer,p_resource text)
returns text language plpgsql security definer as $fn$
declare slot ts;observation_id_value uuid;inbox_id uuid;dedupe_id uuid;result_value text;
begin
 select * into slot from ts where ts.slot=p_slot;
 select id into observation_id_value from app.sending_observations
  where provider_connection_id=pg_temp.tid(30) and provider_resource_id=p_resource and source='webhook';
 if observation_id_value is null then
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.tid(30),'email_sent',pg_temp.sha('webhook-'||p_resource),'webhook-'||p_resource,now()+interval '7 days')
  returning id into dedupe_id;
  insert into app.webhook_inbox(provider_connection_id,provider,webhook_dedupe_key_id,event_type,payload_json,
   payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(pg_temp.tid(30),'instantly',dedupe_id,'email_sent','{}',pg_temp.sha('webhook-'||p_resource),
   now(),now(),now(),now()+interval '30 days',pg_temp.tid(900)) returning id into inbox_id;
  select observation_id into observation_id_value from private.record_sending_observation(
   pg_temp.tid(30),'send','webhook',inbox_id,'email',p_resource,now(),now(),pg_temp.sha('webhook-'||p_resource),
   slot.enrollment_id,null,pg_temp.tid(900),null,'triage-reply-campaign-'||p_slot,slot.mailbox_address,slot.lead_email,null);
 end if;
 select outcome into result_value from private.record_send_confirmed(slot.enrollment_id,observation_id_value,
  p_resource,null,null,now(),now(),pg_temp.tid(900));
 return result_value;
end
$fn$;
grant execute on function pg_temp.stable_send_webhook(integer,text) to provena_worker;



insert into app.role_brains(id, role_id) values (pg_temp.tid(1020), pg_temp.s(1, 'role_id'));
insert into app.role_brain_versions(
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.tid(1021), pg_temp.tid(1020), 1, 'human_edit', 1, 'reply-fixture-checksum', '{}',
  pg_temp.tid(11));
update app.role_brains set current_version_id = pg_temp.tid(1021),
  latest_approved_version_id = pg_temp.tid(1021)
where id = pg_temp.tid(1020);
insert into app.role_brain_items(id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind)
values
  (pg_temp.tid(1022), pg_temp.tid(1021), 'selling-2', 'selling_point', 'Series B with eighteen months of runway', 1, 'ai_extracted'),
  (pg_temp.tid(1023), pg_temp.tid(1021), 'selling-1', 'selling_point', 'Remote-first engineering team', 0, 'ai_extracted'),
  (pg_temp.tid(1024), pg_temp.tid(1021), 'anti-pattern-1', 'anti_pattern', 'Agency-only background', 0, 'ai_extracted'),
  (pg_temp.tid(1025), pg_temp.tid(1021), 'must-have-1', 'must_have', 'Owns a build system end to end', 0, 'ai_extracted');
insert into app.company_brains(id, company_id) values (pg_temp.tid(25), pg_temp.tid(20));
insert into app.company_brain_versions(
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.tid(26), pg_temp.tid(25), 1, 'human_edit', 1, 'reply-company-checksum', '{}', pg_temp.tid(11));
insert into app.company_brain_items(id, company_brain_version_id, section, display_text, ordinal)
values (pg_temp.tid(27), pg_temp.tid(26), 'what_they_do', 'Builds developer tooling.', 0),
  (pg_temp.tid(28), pg_temp.tid(26), 'competitor', 'Example Rival', 0);
update app.company_brains set current_version_id = pg_temp.tid(26) where id = pg_temp.tid(25);
set constraints all immediate;
set constraints all deferred;

set local role provena_worker;
select pg_temp.reply(slot, 'r' || slot, 'Synthetic reply from slot ' || slot || '. What is the team like?',
  now() - interval '3 hours')
from pg_catalog.generate_series(1, 29) as slot;
select pg_temp.unmatched('u1', (select mailbox_address from ts where slot = 1), 'stranger@example.test',
  now() - interval '2 hours');
set local role provena_migrator;

select pg_temp.outbound(slot, 'r' || slot)
from pg_catalog.unnest(array[1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
  23, 24, 25, 26, 27, 28, 29]) as slot;
update app.messages set external_message_id = null where id = pg_temp.m('r11');
update app.replies set match_status = 'manually_matched', linked_from_address = 'alias.r12@example.test'
where message_id = pg_temp.m('r12');
update app.replies set address_differs = true where message_id = pg_temp.m('r13');
update app.replies set match_status = 'manually_matched', address_differs = true,
  linked_from_address = 'alias.r15@example.test'
where message_id = pg_temp.m('r15');

select pg_temp.keep_thread('c' || slot, pg_temp.conv(pg_temp.m('r' || slot)))
from pg_catalog.generate_series(1, 29) as slot;
select pg_temp.keep_thread('cu1', pg_temp.conv(pg_temp.m('u1')));

-- ---------------------------------------------------------------------------
-- Reply drafting
-- ---------------------------------------------------------------------------

savepoint unavailable_reply_prompt;
update app.ai_prompt_versions set retired_at = now()
where capability = 'triage_reply_draft' and version_number = 1;

set local role provena_web;
insert into tr select 'dr-inactive', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5001), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('dr-inactive', 'outcome') = 'prompt_unavailable'
  and not exists(select 1 from app.message_draft_jobs where kind = 'candidate_reply'),
  'without an active reply prompt a reply draft is refused and writes no job');

rollback to savepoint unavailable_reply_prompt;

set local role provena_web;
insert into tr select 'dr-1', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5002), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
insert into tr select 'dr-no-mailbox', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c3'), pg_temp.tid(5003), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
set local role provena_migrator;
select pg_temp.keep('djob-1', pg_temp.du('dr-1', 'job_id'), null);
select pg_temp.keep('dai-1', pg_temp.du('dr-1', 'ai_run_id'), null);

select ok(
  pg_temp.dv('dr-1', 'outcome') = 'created'
  and (select job.kind = 'candidate_reply' and job.trigger_kind = 'first_draft'
         and job.source_reply_message_id = pg_temp.m('r1')
       from app.message_draft_jobs as job where job.id = pg_temp.k('djob-1'))
  and (select run.capability = 'triage_reply_draft'
         and run.prompt_version_id = 'b7000000-0000-4000-8000-000000000003'
         and run.input_manifest_json ->> 'sendingInboxId' = pg_temp.s(1, 'inbox_id')::text
         and run.input_manifest_json::text not like '%What is the team like%'
       from app.ai_runs as run where run.id = pg_temp.k('dai-1')),
  'a reply draft request creates a candidate_reply job pinned to the reply prompt, with no body in its manifest');
select is(
  (select pg_catalog.array_agg(source.source_type || ':' || source.source_label || ':' || source.source_id::text
     order by source.ordinal)
   from app.ai_run_sources as source where source.ai_run_id = pg_temp.k('dai-1')),
  array['message:thread:' || pg_temp.tid(701)::text, 'message:thread:' || pg_temp.m('r1')::text,
    'role_brain_version:role_brain:' || pg_temp.tid(1021)::text,
    'company_brain_version:company_brain:' || pg_temp.tid(26)::text,
    'sending_inbox:mailbox:' || pg_temp.s(1, 'inbox_id')::text],
  'reply sources are both sides of the thread oldest first, the approved Role Brain, the Company Brain and the mailbox');
select is(pg_temp.dv('dr-no-mailbox', 'outcome'), 'not_found',
  'a thread no mailbox carried has no sender to draft a reply as');

set local role provena_worker;
insert into tr select 'dclaim-1', to_jsonb(c) from private.claim_message_draft(pg_temp.k('djob-1')) as c;
set local role provena_migrator;

select is(
  (select pg_catalog.array_agg(key order by key)
   from pg_catalog.jsonb_object_keys(pg_temp.d('dclaim-1') -> 'input_json') as key),
  array['companyBrainSummary', 'companyDomain', 'companyName', 'draftKind', 'messages', 'regeneration',
    'roleBrainSellingPoints', 'roleTitle', 'schedulingUrl', 'sender'],
  'the reply drafting input carries exactly the CandidateReplyDraftInput keys');
select ok(
  pg_temp.dv('dclaim-1', 'outcome') = 'claimed'
  and pg_temp.dv('dclaim-1', 'draft_kind') = 'candidate_reply'
  and pg_temp.d('dclaim-1') #> '{input_json,roleBrainSellingPoints}'
    = '["Remote-first engineering team", "Series B with eighteen months of runway"]'::jsonb
  and pg_temp.d('dclaim-1') #>> '{input_json,companyBrainSummary}' = 'Builds developer tooling.'
  and pg_temp.d('dclaim-1') #>> '{input_json,companyDomain}' = 'reply-company.example'
  and pg_temp.d('dclaim-1') #>> '{input_json,schedulingUrl}' = 'https://calendar.example/reply-1'
  and pg_temp.d('dclaim-1') #> '{input_json,sender}'
    = '{"firstName": "Sender", "lastName": "Synthetic1", "title": "Head of Talent"}'::jsonb
  and pg_temp.d('dclaim-1') -> 'anti_patterns' = '["Agency-only background"]'::jsonb,
  'the claim hands over ordered selling points, the Company summary, the mailbox person and the anti-patterns');
select ok(
  (select pg_catalog.jsonb_agg(message ->> 'direction' || ':' || (message ->> 'senderKind') || ':'
      || (message ->> 'isLatestReply') order by ordinality)
   from pg_catalog.jsonb_array_elements(pg_temp.d('dclaim-1') #> '{input_json,messages}')
     with ordinality as entry(message, ordinality))
    = '["outbound:mailbox:false", "inbound:candidate:true"]'::jsonb
  and pg_temp.d('dclaim-1') #>> '{input_json,messages,1,body}' = 'Synthetic reply from slot 1. What is the team like?',
  'the thread is both sides oldest first, the candidate''s newest reply marked');

set local role provena_worker;
select throws_ok(
  pg_catalog.format($$select * from private.complete_message_draft(%L, %L, %L, %L, '[]', 1, 1, 0)$$,
    pg_temp.k('djob-1'), pg_temp.k('dai-1'), pg_temp.du('dclaim-1', 'claim_token'), 'Hi <b>there</b>.'),
  '22023', null,
  'a drafted reply with markup is refused by the send door''s backstop');
insert into tr select 'dcomplete-1', to_jsonb(c) from private.complete_message_draft(pg_temp.k('djob-1'),
  pg_temp.k('dai-1'), pg_temp.du('dclaim-1', 'claim_token'),
  'Thanks for asking. The team is remote-first and builds developer tooling.', '[]', 50, 20, 2) as c;
set local role provena_migrator;
select pg_temp.keep('rdraft-1', pg_temp.du('dcomplete-1', 'draft_id'), null);

select is(
  (select pg_catalog.array_agg(source.source_type || ':' || source.display_label order by source.ordinal)
   from app.message_draft_sources as source where source.message_draft_id = pg_temp.k('rdraft-1')),
  array['message:thread', 'message:thread', 'role_brain_version:role_brain',
    'company_brain_version:company_brain'],
  'a completed reply draft keeps its thread and Brain sources; the mailbox stays on the AI run');

set local role provena_web;
insert into tr select 'dr-regen-note-chip', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5004), pg_temp.tid(900), 'candidate_reply', pg_temp.k('rdraft-1'),
  '["too_generic"]', null, null) as r;
insert into tr select 'dr-regen', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5005), pg_temp.tid(900), 'candidate_reply', pg_temp.k('rdraft-1'),
  '["wrong_tone"]', 'Too formal.', 'Warmer') as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('dr-regen-note-chip', 'outcome') = 'invalid_request'
  and pg_temp.dv('dr-regen', 'outcome') = 'created'
  and (select feedback.kind = 'draft_regenerate' and feedback.reason_code = 'wrong_tone'
         and feedback.structured_feedback_json ->> 'draftKind' = 'candidate_reply'
       from app.feedback_events as feedback where feedback.id = pg_temp.du('dr-regen', 'feedback_event_id')),
  'a reply regeneration takes the reply chips only and records its complaint as draft_regenerate');

set local role provena_web;
insert into tr select 'draft-state-1', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), 'candidate_reply');
set local role provena_migrator;
select ok(
  pg_temp.d('draft-state-1') #>> '{job,sourceReplyMessageId}' = pg_temp.m('r1')::text
  and pg_temp.d('draft-state-1') #>> '{draft,sourceReplyMessageId}' = pg_temp.m('r1')::text
  and pg_temp.d('draft-state-1') #>> '{draft,draftId}' = pg_temp.k('rdraft-1')::text,
  'the draft state names the reply its job and its draft answer');

-- A draft on slot 4 to throw away.
set local role provena_web;
insert into tr select 'dr-4', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c4'), pg_temp.tid(5040), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
set local role provena_worker;
insert into tr select 'dclaim-4', to_jsonb(c) from private.claim_message_draft(pg_temp.du('dr-4', 'job_id')) as c;
insert into tr select 'dcomplete-4', to_jsonb(c) from private.complete_message_draft(pg_temp.du('dr-4', 'job_id'),
  pg_temp.du('dr-4', 'ai_run_id'), pg_temp.du('dclaim-4', 'claim_token'), 'Happy to tell you more.', '[]', 1, 1, 0) as c;
set local role provena_migrator;
select pg_temp.keep('rdraft-4', pg_temp.du('dcomplete-4', 'draft_id'), null);
set local role provena_web;
insert into tr select 'discard-revoked', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('rdraft-4'), pg_temp.tid(5041), pg_temp.tid(900)) as r;
insert into tr select 'discard-unknown', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4848), pg_temp.tid(5042), pg_temp.tid(900)) as r;
insert into tr select 'discard-4', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('rdraft-4'), pg_temp.tid(5043), pg_temp.tid(900)) as r;
insert into tr select 'discard-4-replay', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('rdraft-4'), pg_temp.tid(5043), pg_temp.tid(900)) as r;
insert into tr select 'discard-4-other-member', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('rdraft-4'), pg_temp.tid(5043), pg_temp.tid(900)) as r;
insert into tr select 'discard-4-again', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('rdraft-4'), pg_temp.tid(5044), pg_temp.tid(900)) as r;
insert into tr select 'draft-state-4', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c4'), 'candidate_reply');
set local role provena_migrator;

select ok(
  pg_temp.dv('discard-revoked', 'outcome') = 'actor_forbidden'
  and pg_temp.dv('discard-unknown', 'outcome') = 'not_found'
  and pg_temp.dv('discard-4', 'outcome') = 'discarded' and pg_temp.dv('discard-4', 'was_replayed') = 'false'
  and (select status = 'discarded' from app.message_drafts where id = pg_temp.k('rdraft-4'))
  and pg_temp.d('draft-state-4') -> 'draft' = 'null'::jsonb,
  'a Member discards a suggested draft, which the draft state no longer reads; a revoked Member and an unknown draft are refused');
select ok(
  pg_temp.dv('discard-4-replay', 'outcome') = 'discarded' and pg_temp.dv('discard-4-replay', 'was_replayed') = 'true'
  and pg_temp.dv('discard-4-other-member', 'outcome') = 'triage_conflict'
  and pg_temp.dv('discard-4-again', 'outcome') = 'already_discarded'
  and (select pg_catalog.count(*) = 1 from app.audit_events
       where action = 'triage.message_draft_discarded' and resource_id = pg_temp.k('rdraft-4')
         and after_json::text not like '%tell you more%'),
  'a replay repeats the outcome, another Member''s key conflicts, a second discard is already_discarded, and one audit row carries no body');

-- ---------------------------------------------------------------------------
-- Send request refusals
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-gate-off', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6001), pg_temp.tid(900), 'Happy to share more.', null, false) as r;
insert into tr select 'rs-markup', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6002), pg_temp.tid(900), 'Hello <a href="x">there</a>', null, true) as r;
insert into tr select 'rs-entity', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6003), pg_temp.tid(900), 'Salt &amp; pepper', null, true) as r;
insert into tr select 'rs-variable', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6004), pg_temp.tid(900), 'Hi {first_name}', null, true) as r;
insert into tr select 'rs-untrimmed', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6005), pg_temp.tid(900), ' Hi', null, true) as r;
insert into tr select 'rs-too-long', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6006), pg_temp.tid(900), pg_catalog.repeat('a', 4001), null, true) as r;
insert into tr select 'rs-revoked', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6007), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'rs-unknown', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4242), 0, pg_temp.tid(6008), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'rs-stale-version', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1') + 7, pg_temp.tid(6009), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'rs-wrong-draft', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6010), pg_temp.tid(900), 'Happy to share more.', pg_temp.tid(4343), true) as r;
insert into tr select 'rs-no-mailbox', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c3'), pg_temp.kn('c3'), pg_temp.tid(6011), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'rs-unmatched', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu1'), pg_temp.kn('cu1'), pg_temp.tid(6012), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'rs-no-inbound', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c11'), pg_temp.kn('c11'), pg_temp.tid(6013), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
insert into tr select 'dc-10', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c10'), pg_temp.kn('c10'), pg_temp.tid(6014), pg_temp.tid(900), '["too_senior"]', null) as r;
set local role provena_migrator;
select pg_temp.keep_thread('c10', pg_temp.k('c10'));
set local role provena_web;
insert into tr select 'rs-closed', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c10'), pg_temp.kn('c10'), pg_temp.tid(6015), pg_temp.tid(900), 'Happy to share more.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rs-gate-off', 'outcome') = 'reply_send_disabled' and pg_temp.dv('rs-gate-off', 'send_id') is null,
  'I14: with the gate off a reply is refused, not queued');
select is(
  pg_temp.dv('rs-markup', 'outcome') || ',' || pg_temp.dv('rs-entity', 'outcome') || ','
    || pg_temp.dv('rs-variable', 'outcome') || ',' || pg_temp.dv('rs-untrimmed', 'outcome') || ','
    || pg_temp.dv('rs-too-long', 'outcome'),
  'invalid_body,invalid_body,invalid_body,invalid_body,invalid_body',
  'the body backstop refuses markup, an entity, a variable, untrimmed text and more than 4,000 characters');
select is(pg_temp.dv('rs-revoked', 'outcome') || ',' || pg_temp.dv('rs-unknown', 'outcome'),
  'actor_forbidden,not_found', 'a revoked Member is forbidden and an unknown thread is not found');
select is(pg_temp.dv('rs-stale-version', 'outcome'), 'lock_conflict',
  'a reply composed against an older thread version conflicts');
select is(pg_temp.dv('rs-wrong-draft', 'outcome'), 'not_found',
  'a draft that is not this candidacy''s reply draft is not found');
select is(pg_temp.dv('rs-no-mailbox', 'outcome'), 'mailbox_unusable',
  'I13: a thread no mailbox carried cannot be answered from any other mailbox');
select is(pg_temp.dv('rs-unmatched', 'outcome') || ',' || pg_temp.dv('rs-closed', 'outcome'),
  'thread_unmatched,thread_closed', 'an unmatched or closed thread refuses a reply');
select is(pg_temp.dv('rs-no-inbound', 'outcome'), 'no_inbound_to_answer',
  'a thread whose replies carry no provider identifier has nothing to answer');
select ok(
  not exists(select 1 from app.triage_reply_sends)
  and not exists(select 1 from app.outbox_events where event_type = 'provena/triage-reply.send.requested.v1')
  and (select triage_lock_version from app.conversations where id = pg_temp.k('c1')) = pg_temp.kn('c1'),
  'every refusal writes no send, no event and leaves the thread version alone');

-- ---------------------------------------------------------------------------
-- The queued send (I10)
-- ---------------------------------------------------------------------------

set local role provena_web;
select pg_temp.action_row('ar-1-before', pg_temp.k('c1'));
select pg_temp.action_row('ar-unmatched', pg_temp.k('cu1'));
set local role provena_migrator;

select is(
  pg_temp.d('ar-1-before'),
  pg_catalog.jsonb_build_object(
    'latestReplySend', null,
    'introSendEligible', false,
    'mailboxUsable', true,
    'providerConnected', true,
    'recipientSuppressed', false,
    'recipientUnverified', false,
    'replyComposer', pg_catalog.jsonb_build_object(
      'answerableReplyMessageId', pg_temp.m('r1'),
      'sender', '{"address": "replier1@triage-reply-1.example.test", "firstName": "Sender",
        "lastName": "Synthetic1", "title": "Head of Talent"}'::jsonb,
      'subject', 'Re: Synthetic subject'),
    'replySendBlockedBySiblingThread', false,
    'submissionInFlight', false),
  'the thread read offers Reply: a usable mailbox, a connected provider, the composer''s sender with the address it replies from, its subject, and no send yet');
select ok(
  (private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1')) #> '{thread,availability,replySend}')
    = 'true'::jsonb
  and pg_temp.d('ar-unmatched') = '{"latestReplySend": null, "introSendEligible": false, "mailboxUsable": null, "providerConnected": null,
    "recipientSuppressed": null, "recipientUnverified": null, "replyComposer": null,
    "replySendBlockedBySiblingThread": null, "submissionInFlight": null}'::jsonb,
  'reply sending is available, and an unmatched thread has no reply-send facts');

savepoint blank_reply_subject;
update app.messages set subject='' where conversation_id=pg_temp.k('c1');
update app.conversations set subject_snapshot='' where id=pg_temp.k('c1');
select is(private.triage_reply_subject(pg_temp.k('c1'),pg_temp.m('r1')), '', 'known empty thread subject remains empty for a reply');
set local role provena_web;
insert into tr select 'rs-blank', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6190), pg_temp.tid(900),
  'Thanks for asking.', null, true) as r;
set local role provena_migrator;
select is(pg_temp.dv('rs-blank','outcome'),'queued','an authorized reply can be queued on a subjectless thread');
select is((select subject from app.triage_reply_sends where id=pg_temp.du('rs-blank','send_id')),'','the frozen reply intent preserves the empty subject');
set local role provena_worker;
select is((select subject from private.claim_triage_reply_send(pg_temp.du('rs-blank','send_id'))),'','the claimed reply carries the same empty subject');
set local role provena_migrator;
rollback to savepoint blank_reply_subject;
savepoint missing_reply_subject;
update app.messages set subject=null where conversation_id=pg_temp.k('c1');
update app.conversations set subject_snapshot=null where id=pg_temp.k('c1');
select is(private.triage_reply_subject(pg_temp.k('c1'),pg_temp.m('r1')), null::text, 'unknown subject evidence still fails closed');
rollback to savepoint missing_reply_subject;

set local role provena_web;
insert into tr select 'rs-1', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6100), pg_temp.tid(900),
  'Thanks for asking. The team is remote-first.', pg_temp.k('rdraft-1'), true) as r;
insert into tr select 'rs-1-replay', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6100), pg_temp.tid(900),
  'Thanks for asking. The team is remote-first.', pg_temp.k('rdraft-1'), true) as r;
insert into tr select 'rs-1-other-body', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6100), pg_temp.tid(900),
  'A different reply.', null, true) as r;
insert into tr select 'rs-1-in-flight', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.kn('c1') + 1, pg_temp.tid(6101), pg_temp.tid(900),
  'A second reply.', null, true) as r;
insert into tr select 'rs-1-old-version', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6102), pg_temp.tid(900),
  'A second reply.', null, true) as r;
set local role provena_migrator;
select pg_temp.keep('send-1', pg_temp.du('rs-1', 'send_id'), null);
set local role provena_web;
select pg_temp.action_row('ar-1-queued', pg_temp.k('c1'));
set local role provena_migrator;
select ok(
  pg_temp.d('ar-1-queued') -> 'latestReplySend' = pg_catalog.jsonb_build_object(
    'sendId', pg_temp.k('send-1'), 'status', 'queued', 'errorCode', null, 'live', true,
    'ambiguous', false, 'onThisThread', true, 'isIntro', false,
    'createdAt', (select created_at from app.triage_reply_sends where id = pg_temp.k('send-1')),
    'sentAt', null, 'sentByMemberDisplayName', 'Reply synthetic CPL', 'bodyText', null),
  'a queued send reads live on its thread with its requester and no body');

select ok(
  pg_temp.dv('rs-1', 'outcome') = 'queued'
  and (select send_row.status = 'queued' and send_row.body_text = 'Thanks for asking. The team is remote-first.'
         and send_row.sending_inbox_id = pg_temp.s(1, 'inbox_id')
         and send_row.provider_connection_id = pg_temp.tid(30)
         and send_row.reply_to_message_id = pg_temp.m('r1')
         and send_row.reply_to_external_email_id = 'reply-msg-r1'
         and send_row.subject = 'Re: Synthetic subject'
         and send_row.draft_id = pg_temp.k('rdraft-1')
         and send_row.requested_by_member_id = pg_temp.tid(11)
         and send_row.active_candidacy_id = pg_temp.s(1, 'candidacy_id')
         and send_row.provider_effect_key = 'v1|instantly_email_reply|' || send_row.id::text
         and send_row.claim_token is null and send_row.claim_count = 0
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-1')),
  'I10/I13: the intent freezes the exact body, the thread''s mailbox, the answered provider email and the effect key');
select ok(
  (select event_row.event_type = 'provena/triage-reply.send.requested.v1'
     and event_row.aggregate_type = 'triage_reply_send' and event_row.aggregate_id = pg_temp.k('send-1')
     and event_row.payload_json ->> 'recordId' = pg_temp.k('send-1')::text
     and event_row.payload_json::text not like '%remote-first%'
     and send_row.outbox_event_id = event_row.id
   from app.outbox_events as event_row
   join app.triage_reply_sends as send_row on send_row.id = pg_temp.k('send-1')
   where event_row.id = pg_temp.du('rs-1', 'outbox_event_id')),
  'the send event names the send as its record and carries no body');
select is(
  (select pg_catalog.array_agg(key order by key)
   from app.outbox_events as event_row
   cross join lateral pg_catalog.jsonb_object_keys(event_row.payload_json) as key
   where event_row.id = pg_temp.du('rs-1', 'outbox_event_id')),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId',
    'recordId', 'roleId', 'schemaVersion'],
  'the send event carries exactly the eight envelope identifiers');
select ok(
  (select conversation.triage_lock_version = pg_temp.kn('c1') + 1
     and conversation.triage_last_actor_member_id = pg_temp.tid(11)
   from app.conversations as conversation where conversation.id = pg_temp.k('c1'))
  and exists(select 1 from app.audit_events where action = 'triage.reply_send_requested'
    and resource_id = pg_temp.k('send-1') and after_json::text not like '%remote-first%'),
  'the send moves the thread version, names the Member, and is audited without its body');
select ok(
  pg_temp.dv('rs-1-replay', 'outcome') = 'replayed' and pg_temp.dv('rs-1-replay', 'was_replayed') = 'true'
  and pg_temp.du('rs-1-replay', 'send_id') = pg_temp.k('send-1')
  and pg_temp.dv('rs-1-other-body', 'outcome') = 'idempotency_conflict',
  'a lost-response retry replays the send; the same key with other text conflicts');
select ok(
  pg_temp.dv('rs-1-in-flight', 'outcome') = 'send_in_flight'
  and pg_temp.dv('rs-1-old-version', 'outcome') = 'lock_conflict'
  and (select pg_catalog.count(*) = 1 from app.triage_reply_sends),
  'one live send per candidacy: a second send is refused, and one composed before the first conflicts');

-- ---------------------------------------------------------------------------
-- Claim, record sent and fencing
-- ---------------------------------------------------------------------------

set local role provena_worker;
select is(pg_temp.outbound_history(1,'sequence-before-reply',
 (select prior_at from tr_history_clock)),'recorded',
 'an ordinary sequence resource is recorded before the queued reply dispatch');
insert into tr select 'claim-1', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.k('send-1')) as c;
insert into tr select 'claim-1-busy', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.k('send-1')) as c;
select is(pg_temp.outbound_history(1,'sequence-before-reply',
 (select prior_at from tr_history_clock)),'duplicate',
 'later uncertain reply cannot hold an already accounted sequence resource replay');
select is(pg_temp.outbound_history(1,'provider-email-1'),'deferred',
 'poll before reply receipt defers without treating a Member reply as a sequence send');
select throws_ok($$select 1/case when pg_temp.outbound_history(1,'provider-email-1') in
 ('recorded','attribution_pending','conflict','duplicate') then 1 else 0 end$$,
 '22012',null,'the real page outcome guard refuses deferred history so its cursor cannot advance');
set local role provena_migrator;
select ok(not exists(select 1 from app.sending_observations where provider_resource_id='provider-email-1')
 and not exists(select 1 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s(1,'inbox_id')),
 'deferred reply history creates neither sequence observation nor sending-day debit');
set local role provena_worker;
select is(pg_temp.stable_send_webhook(1,'provider-email-1'),'triage_reply_pending',
 'stable-ID webhook before reply receipt stays pending for exact Triage reconciliation');

insert into tr select 'claim-unknown', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.tid(4444)) as c;
insert into tr select 'record-wrong-token', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.k('send-1'),
  pg_temp.tid(4545), 'Delivered.', 'provider-email-1', 'provider-thread-1', now()) as r;
insert into tr select 'settle-wrong-token', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.k('send-1'),
  pg_temp.tid(4545), 'failed', 'provider_conflict') as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-1', 'outcome') = 'claimed'
  and pg_temp.dv('claim-1', 'claim_token') is not null
  and (pg_temp.dv('claim-1', 'lease_expires_at'))::timestamptz = pg_catalog.transaction_timestamp() + interval '120 seconds'
  and pg_temp.du('claim-1', 'conversation_id') = pg_temp.k('c1')
  and pg_temp.dv('claim-1', 'mailbox_address') = (select mailbox_address from ts where slot = 1)
  and pg_temp.dv('claim-1', 'reply_to_external_email_id') = 'reply-msg-r1'
  and pg_temp.dv('claim-1', 'body_text') = 'Thanks for asking. The team is remote-first.'
  and pg_temp.dv('claim-1', 'subject') = 'Re: Synthetic subject'
  and pg_temp.dv('claim-1', 'sender_first_name') = 'Sender'
  and pg_temp.dv('claim-1', 'sender_last_name') = 'Synthetic1'
  and pg_temp.dv('claim-1', 'sender_title') = 'Head of Talent'
  and pg_temp.dv('claim-1', 'company_name') = 'Reply Company A'
  and pg_temp.dv('claim-1-busy', 'company_name') is null,
  'the claim returns a token, a lease on the database clock, the frozen inputs and the mailbox person');
select ok(
  pg_temp.dv('claim-1-busy', 'outcome') = 'busy'
  and pg_temp.dv('claim-1-busy', 'lease_expires_at') = pg_temp.dv('claim-1', 'lease_expires_at')
  and pg_temp.dv('claim-unknown', 'outcome') = 'not_found',
  'a second claim inside the lease is busy; an unknown send is not found');
select ok(
  pg_temp.dv('record-wrong-token', 'outcome') = 'stale'
  and pg_temp.dv('settle-wrong-token', 'outcome') = 'stale'
  and (select status from app.triage_reply_sends where id = pg_temp.k('send-1')) = 'claimed',
  'another token can neither record nor settle the send');

set local role provena_worker;
insert into tr select 'record-1', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.k('send-1'),
  pg_temp.du('claim-1', 'claim_token'),
  'Thanks for asking. The team is remote-first.' || chr(10) || chr(10) || 'Sender Synthetic1' || chr(10) || 'Head of Talent @ Reply Company A',
  'provider-email-1', 'provider-thread-1', now()) as r;
select is(pg_temp.outbound_history(1,'provider-email-1'),'duplicate',
 'receipt-first and deferred-poll replay both recognize the exact Triage provider resource');
select is(pg_temp.stable_send_webhook(1,'provider-email-1'),'duplicate',
 'shared webhook reducer recognizes the canonical Member reply without a sequence message');
select is(pg_temp.stable_send_webhook(1,'provider-email-1'),'duplicate',
 'known reply webhook replay remains harmless');
select is(pg_temp.outbound_history(1,'provider-email-1'),'duplicate',
 'repeated outbound polling does not create another message or receipt');
select throws_ok($$select pg_temp.outbound_history(2,'provider-email-1')$$,'22023',
 'Outbound Triage reply identity conflicts.','known reply ID from another mailbox is refused');
set local role provena_migrator;
select ok((select count(*) from app.messages where external_message_id='provider-email-1')=1
 and exists(select 1 from app.sending_observations o where o.provider_resource_id='provider-email-1'
   and o.source='webhook' and o.kind='send' and o.application_state='applied'
   and not exists(select 1 from app.message_delivery_events d where d.sending_observation_id=o.id)
   and (select count(*) from app.audit_events a where a.resource_id=o.id
     and a.action='sending.triage_reply_observation_handled')=1)
 and not exists(select 1 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s(1,'inbox_id')),
 'the Member-authored message remains singular and replies spend no sequence allowance');
set local role provena_worker;

-- SQL12: reproduce the former polling bug through the retained canonical
-- reducer, then use only the audited operator correction. The ordinary earlier
-- sequence resource above is a real send fact and remains counted throughout.
set local role provena_migrator;
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,
 send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,sent_count)
select pg_temp.s(1,'company_id'),pg_temp.s(1,'inbox_id'),(now() at time zone p.send_time_zone)::date,
 jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5,6,7],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb,
 '{dayPolicy,timeZone}',to_jsonb(p.send_time_zone)),p.send_time_zone,
 ((now() at time zone p.send_time_zone)::date::timestamp at time zone p.send_time_zone),
 (((now() at time zone p.send_time_zone)::date::timestamp+interval '23 hours 59 minutes') at time zone p.send_time_zone),10,1,1
from private.current_sending_policy() p;
select observation_id into temporary table tr_history_observation from private.record_sending_observation(
 pg_temp.tid(30),'send','reconcile',null,'email','provider-email-1',now(),now(),pg_temp.sha('old-poll-reply-1'),
 pg_temp.s(1,'enrollment_id'),null,pg_temp.tid(900),null,'triage-reply-campaign-1',
 (select mailbox_address from ts where slot=1),(select lead_email from ts where slot=1),null);
select * into temporary table tr_history_duplicate from private.record_send_confirmed_pre_triage(
 pg_temp.s(1,'enrollment_id'),(select observation_id from tr_history_observation),null,null,null,now(),now(),pg_temp.tid(900));
select is((select outcome from tr_history_duplicate),'recorded','fixture reproduces old poll-created duplicate through original reducer');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s(1,'inbox_id')),2,
 'old reducer debit is visible beside the legitimate earlier sequence send');
create temporary table tr_history_repair_args as select
 (select observation_id from tr_history_observation) as observation_id,
 (select message_id from tr_history_duplicate) as duplicate_id,
 pg_temp.k('send-1') as triage_send_id,pg_temp.du('record-1','message_id') as canonical_id,
 (select id from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s(1,'inbox_id')) as ledger_id;
create temporary table tr_history_original as select
 (select to_jsonb(o) from app.sending_observations o where id=a.observation_id) observation,
 (select to_jsonb(m) from app.messages m where id=a.duplicate_id) message,
 (select to_jsonb(d) from app.message_delivery_events d where sending_observation_id=a.observation_id) delivery
 from tr_history_repair_args a;
create temporary table tr_history_corrections(label text,result jsonb);
grant select on tr_history_repair_args to provena_release_operator;
grant select on tr_history_observation,tr_history_duplicate to provena_worker;
grant select,insert on tr_history_corrections to provena_release_operator;
select ok(not has_function_privilege('provena_worker',
 'private.correct_triage_reply_send_history(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE')
 and has_function_privilege('provena_release_operator',
 'private.correct_triage_reply_send_history(uuid,uuid,uuid,uuid,uuid,uuid,integer,uuid)','EXECUTE'),
 'only the operator repair door can debit an existing duplicate');
-- These synthetic subtransactions model an old duplicate that also acquired
-- downstream state. Rolling them back preserves the exact repairable fixture.
create function pg_temp.repair_with_dependency(p_kind text) returns text language plpgsql as $fn$
declare result_value jsonb;a tr_history_repair_args;
begin
 select * into a from tr_history_repair_args;
 begin
  if p_kind='first_contact' then
   update app.campaign_memberships set first_sent_at=now() where id=pg_temp.s(1,'membership_id');
  else
   insert into app.sequence_step_executions(sequence_enrollment_id,campaign_version_id,provider_connection_id,
    channel,candidacy_id,campaign_step_id,message_id,status,scheduled_for,sent_at,attempt_number)
   values(pg_temp.s(1,'enrollment_id'),pg_temp.s(1,'version_id'),pg_temp.tid(30),'email',pg_temp.s(1,'candidacy_id'),
    (select id from app.campaign_steps where campaign_version_id=pg_temp.s(1,'version_id') and position=1),
    a.duplicate_id,'sent',now(),now(),1);
  end if;
  result_value:=private.correct_triage_reply_send_history(pg_temp.tid(11),pg_temp.tid(1),a.observation_id,
    a.duplicate_id,a.triage_send_id,a.ledger_id,2,pg_temp.tid(900));
  raise exception using errcode='P9999',message='Rollback dependency fixture';
 exception when sqlstate 'P9999' then null;
 end;
 return result_value->>'outcome';
end
$fn$;
select is(pg_temp.repair_with_dependency('first_contact'),'refused',
 'repair refuses to reverse a send that froze first contact');
select is(pg_temp.repair_with_dependency('execution'),'refused',
 'repair refuses a duplicate already bound to sequence execution');

set local role provena_release_operator;
insert into tr_history_corrections select 'actor',private.correct_triage_reply_send_history(
 '14300000-0000-4000-8000-000000000013','14300000-0000-4000-8000-000000000003',
 a.observation_id,a.duplicate_id,a.triage_send_id,a.ledger_id,2,'14300000-0000-4000-8000-000000000900') from tr_history_repair_args a;
insert into tr_history_corrections select 'cas',private.correct_triage_reply_send_history(
 '14300000-0000-4000-8000-000000000011','14300000-0000-4000-8000-000000000001',
 a.observation_id,a.duplicate_id,a.triage_send_id,a.ledger_id,3,'14300000-0000-4000-8000-000000000900') from tr_history_repair_args a;
insert into tr_history_corrections select 'identity',private.correct_triage_reply_send_history(
 '14300000-0000-4000-8000-000000000011','14300000-0000-4000-8000-000000000001',
 a.observation_id,a.canonical_id,a.triage_send_id,a.ledger_id,2,'14300000-0000-4000-8000-000000000900') from tr_history_repair_args a;
set local role provena_migrator;
select is(private.correct_triage_reply_send_history(pg_temp.tid(11),pg_temp.tid(1),
 (select id from app.sending_observations where provider_resource_id='sequence-before-reply'),
 (select duplicate_id from tr_history_repair_args),(select triage_send_id from tr_history_repair_args),
 (select ledger_id from tr_history_repair_args),2,pg_temp.tid(900))->>'outcome','refused',
 'a real sequence resource cannot be relabelled as this Triage reply');
set local role provena_release_operator;
insert into tr_history_corrections select 'correct',private.correct_triage_reply_send_history(
 '14300000-0000-4000-8000-000000000011','14300000-0000-4000-8000-000000000001',
 a.observation_id,a.duplicate_id,a.triage_send_id,a.ledger_id,2,'14300000-0000-4000-8000-000000000900') from tr_history_repair_args a;
insert into tr_history_corrections select 'replay',private.correct_triage_reply_send_history(
 '14300000-0000-4000-8000-000000000011','14300000-0000-4000-8000-000000000001',
 a.observation_id,a.duplicate_id,a.triage_send_id,a.ledger_id,2,'14300000-0000-4000-8000-000000000900') from tr_history_repair_args a;
set local role provena_migrator;
select ok((select bool_and(result->>'outcome'='refused') from tr_history_corrections where label in ('actor','cas','identity')),
 'inactive actor, wrong exact message and stale debit CAS all refuse');
select is((select result->>'outcome' from tr_history_corrections where label='correct'),'corrected',
 'exact old duplicate receives one audited correction');
select is((select result->>'outcome' from tr_history_corrections where label='replay'),'replayed',
 'exact original repair request replays despite the already-decremented current count');
select is((select sent_count from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s(1,'inbox_id')),1,
 'correction reverses exactly the duplicate debit, preserving the real sequence send');
select ok((select observation from tr_history_original)=(select to_jsonb(o) from app.sending_observations o where id=(select observation_id from tr_history_repair_args))
 and (select message from tr_history_original)=(select to_jsonb(m) from app.messages m where id=(select duplicate_id from tr_history_repair_args))
 and (select delivery from tr_history_original)=(select to_jsonb(d) from app.message_delivery_events d where sending_observation_id=(select observation_id from tr_history_repair_args)),
 'original observation, duplicate message and delivery evidence remain byte-for-byte intact');
select is((select count(*) from app.triage_reply_send_history_corrections where observation_id=(select observation_id from tr_history_repair_args)),1::bigint,
 'one immutable correction receipt binds the retained history');
select throws_ok($$delete from app.triage_reply_send_history_corrections$$,'23514',null,
 'correction evidence cannot be deleted');
select ok(not exists(select 1 from jsonb_array_elements(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>'{thread,messages}') m
 where m->>'messageId'=(select duplicate_id::text from tr_history_repair_args))
 and exists(select 1 from jsonb_array_elements(private.load_triage_thread(pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'))#>'{thread,messages}') m
 where m->>'messageId'=(select canonical_id::text from tr_history_repair_args)),
 'normal thread read hides only the corrected duplicate and retains the canonical Member reply');
set local role provena_worker;
select is((select outcome from private.settle_sending_observation_attribution(
 (select observation_id from tr_history_observation),'14300000-0000-4000-8000-000000099999',
 pg_temp.s(1,'version_id'),(select message_id from tr_history_duplicate),'provider-email-1','Synthetic body','Synthetic subject',now())),
 'conflict','a worker cannot attach late sequence attribution to a corrected reply observation');


set local role provena_worker;
insert into tr select 'record-1-replay', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.k('send-1'),
  pg_temp.du('claim-1', 'claim_token'), 'Anything.', 'provider-email-1', 'provider-thread-1', now()) as r;
insert into tr select 'claim-1-after', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.k('send-1')) as c;
insert into tr select 'settle-1-after', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.k('send-1'),
  pg_temp.du('claim-1', 'claim_token'), 'ambiguous', 'provider_timeout') as r;
set local role provena_migrator;
select pg_temp.keep('msg-1', pg_temp.du('record-1', 'message_id'), null);
set local role provena_web;
select pg_temp.action_row('ar-1-sent', pg_temp.k('c1'));
set local role provena_migrator;
select ok(
  pg_temp.d('ar-1-sent') #>> '{latestReplySend,status}' = 'sent'
  and pg_temp.d('ar-1-sent') #> '{latestReplySend,live}' = 'false'::jsonb
  and pg_temp.d('ar-1-sent') #> '{latestReplySend,sentAt}' <> 'null'::jsonb
  and pg_temp.d('ar-1-sent') #> '{latestReplySend,bodyText}' = 'null'::jsonb,
  'a sent send reads settled with its sent time and no kept body');

select ok(
  pg_temp.dv('record-1', 'outcome') = 'recorded'
  and (select send_row.status = 'sent' and send_row.provider_email_id = 'provider-email-1'
         and send_row.provider_thread_id = 'provider-thread-1' and send_row.sent_message_id = pg_temp.k('msg-1')
         and send_row.completed_at is not null and send_row.active_candidacy_id is null
         and send_row.claim_token is null and send_row.lease_expires_at is null
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-1')),
  'recording settles the send sent with the provider identifiers and frees the live slot');
select ok(
  (select message.direction = 'outbound' and message.channel = 'email'
     and message.sender_actor_kind = 'member' and message.sender_member_id = pg_temp.tid(11)
     and message.sender_sending_inbox_id is null
     and message.conversation_id = pg_temp.k('c1')
     and message.external_message_id = 'provider-email-1'
     and message.external_parent_message_id = 'reply-msg-r1'
     and message.subject = 'Re: Synthetic subject'
     and message.body_text like 'Thanks for asking. The team is remote-first.%Head of Talent @ Reply Company A'
     and message.delivery_status = 'sent'
   from app.messages as message where message.id = pg_temp.k('msg-1')),
  'the outbound message is the delivered text, attributed to the Member, with no mailbox on the message');
select is(
  (select pg_catalog.array_agg(participant.role || ':' || participant.actor_kind::text || ':'
      || coalesce(participant.sending_inbox_id::text, participant.person_id::text) || ':'
      || coalesce(participant.address_snapshot, '') order by participant.role)
   from app.message_participants as participant where participant.message_id = pg_temp.k('msg-1')),
  array['from:provider:' || pg_temp.s(1, 'inbox_id')::text || ':' || (select mailbox_address from ts where slot = 1),
    'to:person:' || pg_temp.s(1, 'person_id')::text || ':lead.r1@example.test'],
  'AD9: the mailbox is on the from participant and the candidate on to');
select ok(
  (select draft.status = 'sent' and draft.sent_message_id = pg_temp.k('msg-1')
   from app.message_drafts as draft where draft.id = pg_temp.k('rdraft-1'))
  and (select last_message_at >= now() from app.conversations where id = pg_temp.k('c1'))
  and exists(select 1 from app.audit_events where action = 'triage.reply_send_sent'
    and resource_id = pg_temp.k('send-1') and after_json::text not like '%remote-first%'),
  'the draft it was written from is sent, the thread''s last message moves and the send is audited without text');
set local role provena_web;
insert into tr select 'thread-1-sent',
  private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1')) #> '{thread,messages}';
set local role provena_migrator;
select is(
  (select pg_catalog.jsonb_build_object(
     'senderKind', message ->> 'senderKind',
     'senderDisplayName', message ->> 'senderDisplayName',
     'senderAddress', message ->> 'senderAddress')
   from pg_catalog.jsonb_array_elements(pg_temp.d('thread-1-sent')) as message
   where message ->> 'messageId' = pg_temp.k('msg-1')::text),
  pg_catalog.jsonb_build_object('senderKind', 'member', 'senderDisplayName', 'Reply synthetic CPL',
    'senderAddress', (select mailbox_address from ts where slot = 1)),
  'the sent reply names the Member who sent it and the mailbox address it left from');
select ok(
  pg_temp.dv('record-1-replay', 'outcome') = 'replayed'
  and pg_temp.du('record-1-replay', 'message_id') = pg_temp.k('msg-1')
  and pg_temp.dv('claim-1-after', 'outcome') = 'stale'
  and pg_temp.dv('settle-1-after', 'outcome') = 'stale'
  and (select pg_catalog.count(*) = 1 from app.messages where external_message_id = 'provider-email-1'),
  'a repeated record replays without a second message; a sent send cannot be claimed or settled again');

set local role provena_web;
insert into tr select 'discard-sent', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('rdraft-1'), pg_temp.tid(5045), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('discard-sent', 'outcome') = 'triage_conflict'
  and (select status = 'sent' from app.message_drafts where id = pg_temp.k('rdraft-1')),
  'a draft that was sent cannot be discarded');
select throws_ok(
  pg_catalog.format($$update app.triage_reply_sends set body_text = 'Changed.' where id = %L$$, pg_temp.k('send-1')),
  '55000', null, 'a settled send cannot change');
select throws_ok(
  pg_catalog.format($$delete from app.triage_reply_sends where id = %L$$, pg_temp.k('send-1')),
  '55000', null, 'a send cannot be deleted');

-- ---------------------------------------------------------------------------
-- Rejection keeps the text; ambiguity is never resent; two passes fail it
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-2a', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6200), pg_temp.tid(900), 'First try at slot two.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-2a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-2a', 'send_id')) as c;
insert into tr select 'settle-2a', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.du('rs-2a', 'send_id'),
  pg_temp.du('claim-2a', 'claim_token'), 'failed', 'provider_rate_limited') as r;
insert into tr select 'settle-2a-replay', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.du('rs-2a', 'send_id'),
  pg_temp.du('claim-2a', 'claim_token'), 'failed', 'provider_rate_limited') as r;
set local role provena_migrator;
select pg_temp.keep_thread('c2', pg_temp.k('c2'));
set local role provena_web;
select pg_temp.action_row('ar-2-failed', pg_temp.k('c2'));
set local role provena_migrator;

select ok(
  pg_temp.d('ar-2-failed') #>> '{latestReplySend,status}' = 'failed'
  and pg_temp.d('ar-2-failed') #>> '{latestReplySend,errorCode}' = 'provider_rate_limited'
  and pg_temp.d('ar-2-failed') #>> '{latestReplySend,bodyText}' = 'First try at slot two.',
  'TS58: a failed send reads with its code and the Member''s kept text for the composer');

select ok(
  pg_temp.dv('settle-2a', 'outcome') = 'settled' and pg_temp.dv('settle-2a-replay', 'outcome') = 'replayed'
  and (select send_row.status = 'failed' and send_row.error_code = 'provider_rate_limited'
         and send_row.body_text = 'First try at slot two.' and send_row.active_candidacy_id is null
         and send_row.claim_token is null
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-2a', 'send_id')),
  'a provider rejection fails the send with its code, keeps the Member''s text and frees the slot');
select throws_ok(
  pg_catalog.format($$select * from private.settle_triage_reply_send(%L, %L, 'failed', 'provider_lost_no_evidence')$$,
    pg_temp.du('rs-2a', 'send_id'), pg_temp.du('claim-2a', 'claim_token')),
  '22023', null, 'the worker cannot settle a send lost to reconciliation''s own code');

set local role provena_web;
insert into tr select 'rs-2b', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6201), pg_temp.tid(900), 'Second try at slot two.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-2b', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-2b', 'send_id')) as c;
insert into tr select 'settle-2b', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.du('rs-2b', 'send_id'),
  pg_temp.du('claim-2b', 'claim_token'), 'ambiguous', 'provider_timeout') as r;
select is(pg_temp.outbound_history(2,'provider-email-2b'),'deferred',
 'lost reply response remains Triage reconciliation work, never a sequence send');
insert into tr select 'claim-2b-again', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-2b', 'send_id')) as c;
insert into tr select 'record-2b-worker', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-2b', 'send_id'),
  pg_temp.du('claim-2b', 'claim_token'), 'Second try.', 'provider-email-2b', 'provider-thread-2b', now()) as r;
insert into tr select 'due-now', pg_catalog.jsonb_build_object('rows', coalesce(pg_catalog.jsonb_agg(to_jsonb(l)), '[]'))
  from private.list_ambiguous_triage_reply_sends_due(now(), 50) as l;
insert into tr select 'due-later', pg_catalog.jsonb_build_object('rows', coalesce(pg_catalog.jsonb_agg(to_jsonb(l)), '[]'))
  from private.list_ambiguous_triage_reply_sends_due(now() + interval '10 minutes', 50) as l;
set local role provena_migrator;
select pg_temp.keep('send-2b', pg_temp.du('rs-2b', 'send_id'), null);
set local role provena_web;
select pg_temp.action_row('ar-2-ambiguous', pg_temp.k('c2'));
set local role provena_migrator;
select ok(
  pg_temp.d('ar-2-ambiguous') #>> '{latestReplySend,status}' = 'ambiguous'
  and pg_temp.d('ar-2-ambiguous') #> '{latestReplySend,ambiguous}' = 'true'::jsonb
  and pg_temp.d('ar-2-ambiguous') #> '{latestReplySend,live}' = 'true'::jsonb
  and pg_temp.d('ar-2-ambiguous') #> '{latestReplySend,bodyText}' = 'null'::jsonb,
  'TS29: an ambiguous send reads live and ambiguous, keeping Reply off');
select pg_temp.keep_thread('c2', pg_temp.k('c2'));
set local role provena_web;
insert into tr select 'rs-2c-in-flight', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6202), pg_temp.tid(900), 'Third try at slot two.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('settle-2b', 'outcome') = 'settled'
  and (select send_row.status = 'ambiguous' and send_row.ambiguous_code = 'provider_timeout'
         and send_row.ambiguous_at is not null and send_row.error_code is null
         and send_row.claim_token is null and send_row.active_candidacy_id = pg_temp.s(2, 'candidacy_id')
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-2b'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.k('send-2b')::text
      and type = 'provider_failure' and status = 'open'
      and candidacy_id = pg_temp.s(2, 'candidacy_id')),
  'an ambiguous answer marks the send, keeps Reply off and raises its operator task in the same transaction');
select ok(
  pg_temp.dv('claim-2b-again', 'outcome') = 'stale'
  and pg_temp.dv('record-2b-worker', 'outcome') = 'stale'
  and pg_temp.dv('rs-2c-in-flight', 'outcome') = 'send_in_flight'
  and (select claim_count from app.triage_reply_sends where id = pg_temp.k('send-2b')) = 1,
  'I12: an ambiguous send is never claimed again, the worker cannot record it, and no second send is queued');
select throws_ok(
  pg_catalog.format($$update app.triage_reply_sends set status = 'claimed', claim_token = %L,
      lease_expires_at = now() + interval '1 minute', ambiguous_at = null, ambiguous_code = null where id = %L$$,
    pg_temp.tid(4646), pg_temp.k('send-2b')),
  '55000', null, 'even a direct write cannot move an ambiguous send back to claimed');
select ok(
  pg_temp.d('due-now') -> 'rows' = '[]'::jsonb
  and pg_catalog.jsonb_array_length(pg_temp.d('due-later') -> 'rows') = 1
  and pg_temp.d('due-later') #>> '{rows,0,send_id}' = pg_temp.k('send-2b')::text
  and pg_temp.d('due-later') #>> '{rows,0,mailbox_address}' = (select mailbox_address from ts where slot = 2)
  and pg_temp.d('due-later') #>> '{rows,0,body_text}' = 'Second try at slot two.'
  and pg_temp.d('due-later') #>> '{rows,0,company_name}' = 'Reply Company A'
  and pg_temp.d('due-later') #>> '{rows,0,sender_last_name}' = 'Synthetic2'
  and (pg_temp.d('due-later') #>> '{rows,0,window_started_at}') is not null,
  'reconciliation lists an ambiguous send only after five minutes, with what it needs to recognise the email');
select throws_ok(
  $$select * from private.list_ambiguous_triage_reply_sends_due(now(), 51)$$,
  '22023', null, 'reconciliation reads at most fifty sends per call');

set local role provena_worker;
insert into tr select 'unmatched-early', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8001), now()) as r;
insert into tr select 'unmatched-a', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8002), now() + interval '10 minutes') as r;
insert into tr select 'unmatched-a-retry', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8002), now() + interval '11 minutes') as r;
insert into tr select 'unmatched-a-soon', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8005), now() + interval '12 minutes') as r;
set local role provena_migrator;
insert into tk select 'passes-after-a', null, reconcile_pass_count from app.triage_reply_sends where id = pg_temp.k('send-2b');
set local role provena_worker;
insert into tr select 'unmatched-b', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8003), now() + interval '25 minutes') as r;
insert into tr select 'unmatched-after', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.k('send-2b'), pg_temp.tid(8004), now() + interval '40 minutes') as r;
insert into tr select 'ambiguous-record-after', to_jsonb(r) from private.record_ambiguous_triage_reply_sent(
  pg_temp.k('send-2b'), 'Second try.', 'provider-email-2b', 'provider-thread-2b', now()) as r;
set local role provena_migrator;

select is(pg_temp.outbound_history(2,'provider-email-2b'),'deferred',
 'unresolved lost-no-evidence receipt never becomes sequence accounting after retry exhaustion');
select ok(not exists(select 1 from app.sending_observations where provider_resource_id='provider-email-2b'),
 'unresolved reply history remains replayable without a fabricated sequence fact');

select ok(
  pg_temp.dv('unmatched-early', 'outcome') = 'pending_second_pass'
  and pg_temp.dv('unmatched-a', 'outcome') = 'pending_second_pass'
  and pg_temp.dv('unmatched-a-retry', 'outcome') = 'pending_second_pass'
  and pg_temp.kn('passes-after-a') = 1,
  'a pass before the email could reach history does not count, and a retried step of one run counts once');
select ok(
  pg_temp.dv('unmatched-a-soon', 'outcome') = 'pending_second_pass'
  and pg_temp.kn('passes-after-a') = 1,
  'a second run minutes after the first is not a second pass: counted passes are at least fifteen minutes apart');
select ok(
  pg_temp.dv('unmatched-b', 'outcome') = 'failed'
  and pg_temp.dv('unmatched-b', 'error_code') = 'provider_lost_no_evidence'
  and (select send_row.status = 'failed' and send_row.error_code = 'provider_lost_no_evidence'
         and send_row.reconcile_pass_count = 2 and send_row.last_reconcile_run_id = pg_temp.tid(8003)
         and send_row.active_candidacy_id is null and send_row.body_text = 'Second try at slot two.'
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-2b'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.k('send-2b')::text and status = 'open'),
  'the second run with no evidence fails the send, keeps the text and leaves the operator task open');
select ok(
  pg_temp.dv('unmatched-after', 'outcome') = 'not_ambiguous'
  and pg_temp.dv('ambiguous-record-after', 'outcome') = 'not_ambiguous'
  and not exists(select 1 from app.messages where external_message_id = 'provider-email-2b'),
  'a settled send answers not_ambiguous to both reconciliation commands and records nothing');

-- ---------------------------------------------------------------------------
-- Ambiguity found in history
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-4', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c4'), pg_temp.kn('c4'), pg_temp.tid(6400), pg_temp.tid(900), 'A reply at slot four.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-4', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-4', 'send_id')) as c;
insert into tr select 'effect-4', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-4', 'send_id')::text,
  'v1|instantly_email_reply|' || pg_temp.du('rs-4', 'send_id')::text, 60) as e;
select private.mark_provider_effect_ambiguous('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-4', 'send_id')::text, 'provider_timeout');
insert into tr select 'settle-4', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.du('rs-4', 'send_id'),
  pg_temp.du('claim-4', 'claim_token'), 'ambiguous', 'provider_unavailable') as r;
set local role provena_migrator;
select pg_temp.keep('send-4', pg_temp.du('rs-4', 'send_id'), null);

set local role provena_worker;
select throws_ok(
  pg_catalog.format($$select * from private.record_ambiguous_triage_reply_sent(%L, 'Old mail.', 'provider-email-old',
      'provider-thread-4', now() - interval '1 hour')$$, pg_temp.k('send-4')),
  '22023', null, 'an email sent before the send was claimed is not this send');
insert into tr select 'ambiguous-record-4', to_jsonb(r) from private.record_ambiguous_triage_reply_sent(
  pg_temp.k('send-4'), 'A reply at slot four.' || chr(10) || chr(10) || 'Sender Synthetic4',
  'provider-email-4', 'provider-thread-4', now()) as r;
insert into tr select 'ambiguous-record-4-again', to_jsonb(r) from private.record_ambiguous_triage_reply_sent(
  pg_temp.k('send-4'), 'A reply at slot four.', 'provider-email-4', 'provider-thread-4', now()) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('ambiguous-record-4', 'outcome') = 'recorded'
  and (select send_row.status = 'sent' and send_row.provider_email_id = 'provider-email-4'
         and send_row.ambiguous_code = 'provider_unavailable' and send_row.active_candidacy_id is null
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-4'))
  and (select message.sender_actor_kind = 'member' and message.conversation_id = pg_temp.k('c4')
       from app.messages as message where message.id = pg_temp.du('ambiguous-record-4', 'message_id'))
  and pg_temp.dv('ambiguous-record-4-again', 'outcome') = 'not_ambiguous',
  'reconciliation records a found email once, keeping the ambiguity it resolved');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.k('send-4')::text and status = 'completed')
  and (select status = 'completed' and response_json ->> 'externalId' = 'provider-email-4'
       from app.idempotency_records
       where scope = 'provider_effect:instantly'
         and idempotency_key = 'v1|instantly_email_reply|' || pg_temp.k('send-4')::text),
  'finding the email completes the operator task and the held provider effect');

-- ---------------------------------------------------------------------------
-- A lapsed claim is taken over only when no provider call can have started
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-5', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c5'), pg_temp.kn('c5'), pg_temp.tid(6500), pg_temp.tid(900), 'A reply at slot five.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-5a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-5', 'send_id')) as c;
set local role provena_migrator;
select pg_temp.keep('send-5', pg_temp.du('rs-5', 'send_id'), null);
select pg_temp.expire_send_lease(pg_temp.k('send-5'));
set local role provena_worker;
insert into tr select 'claim-5b', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.k('send-5')) as c;
insert into tr select 'record-5-old-token', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.k('send-5'),
  pg_temp.du('claim-5a', 'claim_token'), 'Late.', 'provider-email-5', 'provider-thread-5', now()) as r;
insert into tr select 'effect-5', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.k('send-5')::text,
  'v1|instantly_email_reply|' || pg_temp.k('send-5')::text, 60) as e;
set local role provena_migrator;
select pg_temp.expire_send_lease(pg_temp.k('send-5'));
set local role provena_worker;
insert into tr select 'claim-5c', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.k('send-5')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-5b', 'outcome') = 'claimed'
  and pg_temp.dv('claim-5b', 'claim_token') <> pg_temp.dv('claim-5a', 'claim_token')
  and pg_temp.dv('record-5-old-token', 'outcome') = 'stale',
  'a lapsed claim with no provider effect is taken over under a new token, and the old token is refused');
select ok(
  pg_temp.dv('claim-5c', 'outcome') = 'stale'
  and (select send_row.status = 'ambiguous' and send_row.ambiguous_code = 'provider_timeout'
         and send_row.claim_count = 2 and send_row.claim_token is null
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.k('send-5'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.k('send-5')::text and status = 'open'),
  'I12: a lapsed claim whose provider effect exists becomes ambiguous rather than being attempted again');

-- ---------------------------------------------------------------------------
-- The recipient must be an address someone stored
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-13', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c13'), pg_temp.kn('c13'), pg_temp.tid(7300), pg_temp.tid(900), 'A reply at slot thirteen.', null, true) as r;
insert into tr select 'rs-14', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c14'), pg_temp.kn('c14'), pg_temp.tid(7400), pg_temp.tid(900), 'A reply at slot fourteen.', null, true) as r;
insert into tr select 'rs-15', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c15'), pg_temp.kn('c15'), pg_temp.tid(7500), pg_temp.tid(900), 'A reply at slot fifteen.', null, true) as r;
set local role provena_migrator;
update app.replies set address_differs = true where message_id = pg_temp.m('r14');
set local role provena_worker;
insert into tr select 'claim-14', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-14', 'send_id')) as c;
insert into tr select 'claim-15', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-15', 'send_id')) as c;
insert into tr select 'record-15', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-15', 'send_id'),
  pg_temp.du('claim-15', 'claim_token'), 'A reply at slot fifteen.', 'provider-email-15', 'provider-thread-15', now()) as r;
set local role provena_migrator;

set local role provena_web;
select pg_temp.action_row('ar-13', pg_temp.k('c13'));
set local role provena_migrator;
select ok(
  pg_temp.d('ar-13') -> 'recipientUnverified' = 'true'::jsonb,
  'the thread read says why Reply is off for an address nobody stored');
select ok(
  pg_temp.dv('rs-13', 'outcome') = 'recipient_unverified' and pg_temp.dv('rs-13', 'send_id') is null,
  'a reply Sending saw from an address nobody stored is refused: suppression cannot be checked against it');
select ok(
  pg_temp.dv('rs-14', 'outcome') = 'queued'
  and pg_temp.dv('claim-14', 'outcome') = 'refused'
  and pg_temp.dv('claim-14', 'refusal_code') = 'recipient_unverified'
  and (select status = 'refused' and error_code = 'recipient_unverified'
       from app.triage_reply_sends where id = pg_temp.du('rs-14', 'send_id')),
  'the unstored address refuses at claim too, settled there');
select ok(
  pg_temp.dv('rs-15', 'outcome') = 'queued' and pg_temp.dv('record-15', 'outcome') = 'recorded'
  and (select participant.address_snapshot = 'alias.r15@example.test' and participant.contact_method_id is null
       from app.message_participants as participant
       where participant.message_id = pg_temp.du('record-15', 'message_id') and participant.role = 'to'),
  'a linked reply is answered at the address it came from, which is the to participant');

-- ---------------------------------------------------------------------------
-- A takeover never discards a proven send
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-16', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c16'), pg_temp.kn('c16'), pg_temp.tid(7600), pg_temp.tid(900), 'A reply at slot sixteen.', null, true) as r;
insert into tr select 'rs-17', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c17'), pg_temp.kn('c17'), pg_temp.tid(7700), pg_temp.tid(900), 'A reply at slot seventeen.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-16', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-16', 'send_id')) as c;
insert into tr select 'effect-16', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-16', 'send_id')::text,
  'v1|instantly_email_reply|' || pg_temp.du('rs-16', 'send_id')::text, 60) as e;
insert into tr select 'claim-17', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-17', 'send_id')) as c;
insert into tr select 'effect-17', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-17', 'send_id')::text,
  'v1|instantly_email_reply|' || pg_temp.du('rs-17', 'send_id')::text, 60) as e;
select private.complete_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-17', 'send_id')::text, 'provider-email-17', 'email');
set local role provena_migrator;
update app.conversations set external_thread_id = 'provider-thread-17' where id = pg_temp.k('c17');
select pg_temp.expire_send_lease(pg_temp.du('rs-16', 'send_id'));
select pg_temp.expire_send_lease(pg_temp.du('rs-17', 'send_id'));
set local role provena_worker;
insert into tr select 'claim-16-takeover', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-16', 'send_id')) as c;
insert into tr select 'record-16-late', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-16', 'send_id'),
  pg_temp.du('claim-16', 'claim_token'), 'A reply at slot sixteen.', 'provider-email-16', 'provider-thread-16', now()) as r;
insert into tr select 'claim-17-takeover', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-17', 'send_id')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-16-takeover', 'outcome') = 'stale'
  and pg_temp.dv('record-16-late', 'outcome') = 'recorded'
  and (select status = 'sent' and provider_email_id = 'provider-email-16' and ambiguous_code = 'provider_timeout'
       from app.triage_reply_sends where id = pg_temp.du('rs-16', 'send_id'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.du('rs-16', 'send_id')::text and status = 'completed'),
  'an accepted send recorded after a takeover made it ambiguous is recorded sent, not discarded');
select ok(
  pg_temp.dv('claim-17-takeover', 'outcome') = 'stale'
  and (select status = 'sent' and provider_email_id = 'provider-email-17'
         and provider_thread_id = 'provider-thread-17' and ambiguous_at is null
       from app.triage_reply_sends where id = pg_temp.du('rs-17', 'send_id'))
  and (select pg_catalog.count(*) = 1 from app.messages where external_message_id = 'provider-email-17')
  and not exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.du('rs-17', 'send_id')::text)
  and (select body_text = 'A reply at slot seventeen.' || chr(10) || chr(10) || 'Sender Synthetic17'
         || chr(10) || 'Head of Talent @ Reply Company A'
       from app.messages where external_message_id = 'provider-email-17'),
  'a takeover over a completed provider effect records the send sent instead of making it ambiguous');

-- ---------------------------------------------------------------------------
-- Sends stuck before settlement are listed for recovery
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-18', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c18'), pg_temp.kn('c18'), pg_temp.tid(7800), pg_temp.tid(900), 'A reply at slot eighteen.', null, true) as r;
insert into tr select 'rs-19', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c19'), pg_temp.kn('c19'), pg_temp.tid(7900), pg_temp.tid(900), 'A reply at slot nineteen.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-19', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-19', 'send_id')) as c;
insert into tr select 'stuck-now', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'))
  from private.list_triage_reply_sends_due(100, now()) as l;
set local role provena_migrator;
select pg_temp.expire_send_lease(pg_temp.du('rs-19', 'send_id'));
set local role provena_worker;
insert into tr select 'stuck-lapsed', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'))
  from private.list_triage_reply_sends_due(100, now()) as l;
insert into tr select 'stuck-later', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'),
    'statuses', coalesce(pg_catalog.jsonb_agg(distinct l.status), '[]'))
  from private.list_triage_reply_sends_due(100, now() + interval '10 minutes') as l;
insert into tr select 'stuck-hours', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'))
  from private.list_triage_reply_sends_due(100, now() + interval '2 hours') as l;
set local role provena_migrator;

select ok(
  not (pg_temp.d('stuck-now') -> 'ids' ? pg_temp.du('rs-18', 'send_id')::text)
  and not (pg_temp.d('stuck-now') -> 'ids' ? pg_temp.du('rs-19', 'send_id')::text)
  and (pg_temp.d('stuck-lapsed') -> 'ids' ? pg_temp.du('rs-19', 'send_id')::text)
  and not (pg_temp.d('stuck-lapsed') -> 'ids' ? pg_temp.du('rs-18', 'send_id')::text)
  and (pg_temp.d('stuck-later') -> 'ids' ? pg_temp.du('rs-18', 'send_id')::text)
  and not (pg_temp.d('stuck-later') -> 'ids' ? pg_temp.k('send-2b')::text)
  and not (pg_temp.d('stuck-later') -> 'ids' ? pg_temp.k('send-5')::text)
  and not (pg_temp.d('stuck-later') -> 'ids' ? pg_temp.k('send-1')::text),
  'recovery lists a queued send once it is old and a claimed send once its lease lapsed, never an ambiguous or settled one');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_stuck:' || pg_temp.du('rs-18', 'send_id')::text
      and status = 'open' and type = 'provider_failure')
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_stuck:' || pg_temp.du('rs-19', 'send_id')::text and status = 'open')
  and (select pg_catalog.count(*) = 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_stuck:' || pg_temp.du('rs-18', 'send_id')::text),
  'a send stuck past an hour raises one operator task however often it is listed');
set local role provena_worker;
select throws_ok($$select * from private.list_triage_reply_sends_due(101, now())$$, '22023', null,
  'recovery reads at most one hundred sends per call');
insert into tr select 'claim-18', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-18', 'send_id')) as c;
insert into tr select 'settle-18', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(
  pg_temp.du('rs-18', 'send_id'), pg_temp.du('claim-18', 'claim_token'), 'failed', 'provider_conflict') as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('settle-18', 'outcome') = 'settled'
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_stuck:' || pg_temp.du('rs-18', 'send_id')::text and status = 'completed'),
  'settling a stuck send completes its operator task');

-- Slot 19: a second thread of the same candidacy, while its send is live.
insert into app.conversations(id, company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, status)
select pg_temp.tid(619), conversation.company_id, conversation.role_id, conversation.candidacy_id,
  conversation.campaign_id, conversation.channel, conversation.provider_connection_id, 'open'
from app.conversations as conversation where conversation.id = pg_temp.k('c19');
update app.enrollment_conversations set conversation_id = pg_temp.tid(619)
where conversation_id = pg_temp.k('c19');
set local role provena_worker;
select pg_temp.reply(19, 'r19b', 'A second thread from slot nineteen.', now() - interval '1 hour');
set local role provena_migrator;
select pg_temp.keep_thread('c19b', pg_temp.conv(pg_temp.m('r19b')));
set local role provena_web;
select pg_temp.action_row('ar-19-sibling', pg_temp.k('c19b'));
select pg_temp.action_row('ar-19-own', pg_temp.k('c19'));
set local role provena_migrator;
select ok(
  pg_temp.k('c19b') <> pg_temp.k('c19')
  and pg_temp.d('ar-19-sibling') -> 'replySendBlockedBySiblingThread' = 'true'::jsonb
  and pg_temp.d('ar-19-sibling') #> '{latestReplySend,onThisThread}' = 'false'::jsonb
  and pg_temp.d('ar-19-own') -> 'replySendBlockedBySiblingThread' = 'false'::jsonb,
  'one live send per candidacy: the other thread reads blocked, the send''s own thread does not');

-- ---------------------------------------------------------------------------
-- A late acceptance after a takeover claimed again; sends that expire
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-20', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c20'), pg_temp.kn('c20'), pg_temp.tid(8200), pg_temp.tid(900), 'A reply at slot twenty.', null, true) as r;
insert into tr select 'rs-21', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c21'), pg_temp.kn('c21'), pg_temp.tid(8210), pg_temp.tid(900), 'A reply at slot twenty-one.', null, true) as r;
insert into tr select 'rs-22', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c22'), pg_temp.kn('c22'), pg_temp.tid(8220), pg_temp.tid(900), 'A reply at slot twenty-two.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-20a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-20', 'send_id')) as c;
set local role provena_migrator;
select pg_temp.expire_send_lease(pg_temp.du('rs-20', 'send_id'));
select pg_temp.age_send(pg_temp.du('rs-21', 'send_id'));
select pg_temp.age_send(pg_temp.du('rs-22', 'send_id'));
set local role provena_worker;
insert into tr select 'claim-20b', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-20', 'send_id')) as c;
insert into tr select 'effect-20', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-20', 'send_id')::text,
  'v1|instantly_email_reply|' || pg_temp.du('rs-20', 'send_id')::text, 60) as e;
select private.complete_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-20', 'send_id')::text, 'provider-email-20', 'email');
insert into tr select 'record-20-late', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-20', 'send_id'),
  pg_temp.du('claim-20a', 'claim_token'), 'A reply at slot twenty.', 'provider-email-20', 'provider-thread-20', now()) as r;
insert into tr select 'record-20-other-email', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-20', 'send_id'),
  pg_temp.du('claim-20b', 'claim_token'), 'A reply at slot twenty.', 'provider-email-20x', 'provider-thread-20', now()) as r;
insert into tr select 'claim-21', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-21', 'send_id')) as c;
insert into tr select 'due-22', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'))
  from private.list_triage_reply_sends_due(100, now()) as l;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-20b', 'outcome') = 'claimed'
  and pg_temp.dv('record-20-late', 'outcome') = 'recorded'
  and (select status = 'sent' and provider_email_id = 'provider-email-20' and claim_token is null
       from app.triage_reply_sends where id = pg_temp.du('rs-20', 'send_id'))
  and pg_temp.dv('record-20-other-email', 'outcome') = 'stale',
  'an acceptance under the effect key is recorded though a takeover holds a newer claim, which ends');
select ok(
  pg_temp.dv('claim-21', 'outcome') = 'refused'
  and pg_temp.dv('claim-21', 'refusal_code') = 'send_expired'
  and (select status = 'refused' and error_code = 'send_expired' and claim_count = 0
       from app.triage_reply_sends where id = pg_temp.du('rs-21', 'send_id')),
  'a send queued for a day is refused as expired at claim instead of going late');
select ok(
  not (pg_temp.d('due-22') -> 'ids' ? pg_temp.du('rs-22', 'send_id')::text)
  and (select status = 'refused' and error_code = 'send_expired'
       from app.triage_reply_sends where id = pg_temp.du('rs-22', 'send_id')),
  'recovery expires a day-old queued send rather than listing it');

-- ---------------------------------------------------------------------------
-- Suppression and the mailbox re-checked at claim (I11, I14)
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-6', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'), pg_temp.tid(6600), pg_temp.tid(900), 'A reply at slot six.', null, true) as r;
insert into tr select 'suppress-6', to_jsonb(r) from private.apply_company_suppression(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.tid(20), 'Reply person 6', 'manual', 'company_page',
  '[{"kind": "email", "rawValue": "lead.r6@example.test", "normalizedValue": "lead.r6@example.test"}]',
  now(), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'claim-6', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-6', 'send_id')) as c;
set local role provena_migrator;
select pg_temp.keep_thread('c6', pg_temp.k('c6'));
set local role provena_web;
insert into tr select 'rs-6-after', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'), pg_temp.tid(6601), pg_temp.tid(900), 'Another reply at slot six.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('suppress-6', 'outcome') = 'created'
  and pg_temp.dv('claim-6', 'outcome') = 'refused'
  and pg_temp.dv('claim-6', 'refusal_code') = 'person_suppressed'
  and pg_temp.dv('claim-6', 'claim_token') is null
  and (select send_row.status = 'refused' and send_row.error_code = 'person_suppressed'
         and send_row.claim_count = 0 and send_row.completed_at is not null
         and send_row.body_text = 'A reply at slot six.'
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-6', 'send_id')),
  'I11: a Person suppressed after the request is refused at claim, settled there, with no token issued');
select is(pg_temp.dv('rs-6-after', 'outcome'), 'person_suppressed',
  'a suppressed Person is refused before any send row is written');

set local role provena_web;
insert into tr select 'rs-12', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c12'), pg_temp.kn('c12'), pg_temp.tid(7200), pg_temp.tid(900), 'A reply at slot twelve.', null, true) as r;
insert into tr select 'suppress-12', to_jsonb(r) from private.apply_company_suppression(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.tid(20), 'Alias twelve', 'manual', 'company_page',
  '[{"kind": "email", "rawValue": "alias.r12@example.test", "normalizedValue": "alias.r12@example.test"}]',
  now(), pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'claim-12', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-12', 'send_id')) as c;
set local role provena_migrator;
select pg_temp.keep_thread('c12', pg_temp.k('c12'));
set local role provena_web;
insert into tr select 'rs-12-after', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c12'), pg_temp.kn('c12'), pg_temp.tid(7201), pg_temp.tid(900), 'Another reply at slot twelve.', null, true) as r;
select pg_temp.action_row('ar-12-suppressed', pg_temp.k('c12'));
select pg_temp.action_row('ar-13-unsuppressed', pg_temp.k('c13'));
set local role provena_migrator;

select ok(
  pg_temp.d('ar-12-suppressed') -> 'recipientSuppressed' = 'true'::jsonb
  and (private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c12'))
    #> '{thread,candidate,suppressed}') = 'false'::jsonb
  and pg_temp.d('ar-13-unsuppressed') -> 'recipientSuppressed' = 'false'::jsonb,
  'the thread read reports the suppression the claim enforces, though the Person itself is not suppressed');
select ok(
  pg_temp.dv('rs-12', 'outcome') = 'queued'
  and private.find_person_suppression(pg_temp.tid(20), pg_temp.s(12, 'person_id')) is null
  and pg_temp.dv('claim-12', 'outcome') = 'refused'
  and pg_temp.dv('claim-12', 'refusal_code') = 'person_suppressed',
  'a suppression of the address a linked reply came from refuses at claim though the Person carries no such address');
select is(pg_temp.dv('rs-12-after', 'outcome'), 'person_suppressed',
  'and it refuses the request before any send row is written');

set local role provena_web;
insert into tr select 'rs-7', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.kn('c7'), pg_temp.tid(6700), pg_temp.tid(900), 'A reply at slot seven.', null, true) as r;
set local role provena_migrator;
update app.sending_inboxes set warmup_status = 'retired', retired_at = now() where id = pg_temp.s(7, 'inbox_id');
set local role provena_worker;
insert into tr select 'claim-7', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-7', 'send_id')) as c;
set local role provena_migrator;
select pg_temp.keep_thread('c7', pg_temp.k('c7'));
set local role provena_web;
insert into tr select 'rs-7-after', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.kn('c7'), pg_temp.tid(6701), pg_temp.tid(900), 'Another reply at slot seven.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-7', 'outcome') = 'refused' and pg_temp.dv('claim-7', 'refusal_code') = 'mailbox_unusable'
  and (select status = 'refused' and error_code = 'mailbox_unusable'
       from app.triage_reply_sends where id = pg_temp.du('rs-7', 'send_id'))
  and pg_temp.dv('rs-7-after', 'outcome') = 'mailbox_unusable',
  'a mailbox retired after the request refuses at claim, and a retired mailbox refuses the request');

update app.sending_inboxes set halted_at = now(), halt_reason = 'bounce_rate' where id = pg_temp.s(8, 'inbox_id');
update app.sending_inboxes set halted_at = now(), halt_reason = 'operator' where id = pg_temp.s(9, 'inbox_id');
set local role provena_web;
insert into tr select 'rs-8', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c8'), pg_temp.kn('c8'), pg_temp.tid(6800), pg_temp.tid(900), 'A reply at slot eight.', null, true) as r;
insert into tr select 'rs-9', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c9'), pg_temp.kn('c9'), pg_temp.tid(6900), pg_temp.tid(900), 'A reply at slot nine.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rs-8', 'outcome') = 'queued' and pg_temp.dv('rs-9', 'outcome') = 'mailbox_unusable',
  'T24: a bounce-rate health halt allows a reply; an operator halt does not');

-- ---------------------------------------------------------------------------
-- Pre-staging hardening: a closed thread refuses at claim, and the age bound
-- reaches a claimed send that never called
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-23', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c23'), pg_temp.kn('c23'), pg_temp.tid(9601), pg_temp.tid(900),
  'A reply at slot twenty-three.', null, true) as r;
set local role provena_migrator;
select pg_temp.keep_thread('c23', pg_temp.k('c23'));
set local role provena_web;
insert into tr select 'dc-23', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c23'), pg_temp.kn('c23'), pg_temp.tid(9602), pg_temp.tid(900), '["too_senior"]', null) as r;
set local role provena_worker;
insert into tr select 'claim-23', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-23', 'send_id')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('rs-23', 'outcome') = 'queued'
  and pg_temp.dv('dc-23', 'outcome') = 'declined'
  and pg_temp.dv('claim-23', 'outcome') = 'refused'
  and pg_temp.dv('claim-23', 'refusal_code') = 'thread_closed'
  and pg_temp.dv('claim-23', 'claim_token') is null
  and (select send_row.status = 'refused' and send_row.error_code = 'thread_closed'
         and send_row.claim_count = 0 and send_row.completed_at is not null
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-23', 'send_id')),
  'a reply queued on a thread the Member then closed is refused at claim, never answered out of a closed thread');

set local role provena_web;
insert into tr select 'rs-24', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c24'), pg_temp.kn('c24'), pg_temp.tid(9603), pg_temp.tid(900),
  'A reply at slot twenty-four.', null, true) as r;
insert into tr select 'rs-25', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c25'), pg_temp.kn('c25'), pg_temp.tid(9604), pg_temp.tid(900),
  'A reply at slot twenty-five.', null, true) as r;
insert into tr select 'rs-26', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c26'), pg_temp.kn('c26'), pg_temp.tid(9605), pg_temp.tid(900),
  'A reply at slot twenty-six.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-24a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-24', 'send_id')) as c;
insert into tr select 'claim-25a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-25', 'send_id')) as c;
insert into tr select 'claim-26a', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-26', 'send_id')) as c;
-- Slot 26's worker reached the executor: its effect row is the evidence the
-- call may have gone, so age must not settle it.
insert into tr select 'effect-26', to_jsonb(e) from private.claim_provider_effect('provider_effect:instantly',
  'v1|instantly_email_reply|' || pg_temp.du('rs-26', 'send_id')::text,
  'v1|instantly_email_reply|' || pg_temp.du('rs-26', 'send_id')::text, 60) as e;
set local role provena_migrator;
select pg_temp.expire_send_lease(pg_temp.du('rs-24', 'send_id'));
select pg_temp.expire_send_lease(pg_temp.du('rs-25', 'send_id'));
select pg_temp.expire_send_lease(pg_temp.du('rs-26', 'send_id'));
select pg_temp.age_send(pg_temp.du('rs-24', 'send_id'));
select pg_temp.age_send(pg_temp.du('rs-25', 'send_id'));
select pg_temp.age_send(pg_temp.du('rs-26', 'send_id'));
set local role provena_worker;
insert into tr select 'claim-24b', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-24', 'send_id')) as c;
insert into tr select 'due-aged', pg_catalog.jsonb_build_object('ids', coalesce(pg_catalog.jsonb_agg(l.send_id), '[]'))
  from private.list_triage_reply_sends_due(100, now()) as l;
insert into tr select 'claim-26b', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-26', 'send_id')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-24a', 'outcome') = 'claimed'
  and pg_temp.dv('claim-24b', 'outcome') = 'refused'
  and pg_temp.dv('claim-24b', 'refusal_code') = 'send_expired'
  and (select send_row.status = 'refused' and send_row.error_code = 'send_expired'
         and send_row.claim_token is null and send_row.lease_expires_at is null
         and send_row.claim_count = 1
       from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-24', 'send_id')),
  'a send claimed a day ago by a worker that never called is refused as expired rather than delivered late');
select ok(
  not (pg_temp.d('due-aged') -> 'ids' ? pg_temp.du('rs-25', 'send_id')::text)
  and (select status = 'refused' and error_code = 'send_expired'
       from app.triage_reply_sends where id = pg_temp.du('rs-25', 'send_id')),
  'recovery expires a day-old claimed send with no provider effect rather than listing it');
select ok(
  (pg_temp.d('due-aged') -> 'ids' ? pg_temp.du('rs-26', 'send_id')::text)
  and pg_temp.dv('claim-26b', 'outcome') = 'stale'
  and (select status = 'ambiguous' and ambiguous_code = 'provider_timeout' and completed_at is null
       from app.triage_reply_sends where id = pg_temp.du('rs-26', 'send_id')),
  'a day-old claimed send whose effect row proves a call was made is made ambiguous, never expired');

-- ---------------------------------------------------------------------------
-- The stuck sweep is reachable with the provider gates off
--
-- The worker calls the sweep whatever `isTriageReplySendAvailable` says, so
-- these sends settle without any due listing or claim. Nothing else in this
-- suite is old enough for the sweep to read.
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rs-28', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c28'), pg_temp.kn('c28'), pg_temp.tid(9607), pg_temp.tid(900),
  'A reply at slot twenty-eight.', null, true) as r;
insert into tr select 'rs-29', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c29'), pg_temp.kn('c29'), pg_temp.tid(9608), pg_temp.tid(900),
  'A reply at slot twenty-nine.', null, true) as r;
set local role provena_migrator;
select pg_temp.age_send(pg_temp.du('rs-28', 'send_id'));
select pg_temp.age_send_by(pg_temp.du('rs-29', 'send_id'), interval '2 hours');
set local role provena_worker;
insert into tr select 'sweep', to_jsonb(w) from private.sweep_stuck_triage_reply_sends(100, now()) as w;
set local role provena_migrator;
select pg_temp.keep_thread('c28', pg_temp.k('c28'));
set local role provena_web;
-- The live key is the candidacy's; the expired send must have freed it.
insert into tr select 'rs-28-again', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c28'), pg_temp.kn('c28'), pg_temp.tid(9609), pg_temp.tid(900),
  'A second reply at slot twenty-eight.', null, true) as r;
set local role provena_migrator;

select ok(
  (select send_row.status = 'refused' and send_row.error_code = 'send_expired'
     and send_row.completed_at is not null and send_row.claim_count = 0
   from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-28', 'send_id'))
  and pg_temp.dv('rs-28-again', 'outcome') = 'queued',
  'the sweep expires a day-old queued send with no listing or claim, and the candidacy takes a reply again');
select ok(
  (select send_row.status = 'queued' and send_row.completed_at is null
   from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-29', 'send_id'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_stuck:' || pg_temp.du('rs-29', 'send_id')::text
      and status = 'open' and type = 'provider_failure'),
  'the sweep raises the operator task for a send unsettled an hour and leaves the send where it is');
-- Slot 26's send is a day old and unsettled, and is the one the sweep must not
-- read: a scan of two is the two sends above and nothing else.
select ok(
  (select status = 'ambiguous' and completed_at is null
   from app.triage_reply_sends where id = pg_temp.du('rs-26', 'send_id'))
  and (pg_temp.d('sweep') ->> 'scanned')::integer = 2
  and (pg_temp.d('sweep') ->> 'expired')::integer = 1
  and (pg_temp.d('sweep') ->> 'tasked')::integer = 1,
  'the sweep reads neither a settled send nor the ambiguous one reconciliation owns, and reports counts alone');
set local role provena_worker;
select throws_ok($$select * from private.sweep_stuck_triage_reply_sends(101, now())$$, '22023', null,
  'the sweep reads at most one hundred sends per call');
set local role provena_migrator;

-- A seventh status cannot be created here, so the scan is read instead: it must
-- exclude the one status reconciliation owns rather than name the two it wants.
select ok(
  pg_catalog.pg_get_functiondef(
    'private.list_triage_reply_sends_due(integer,timestamptz)'::pg_catalog.regprocedure)
    like '%send_row.status <> ''ambiguous''%'
  and pg_catalog.pg_get_functiondef(
    'private.list_triage_reply_sends_due(integer,timestamptz)'::pg_catalog.regprocedure)
    not like '%send_row.status = ''queued''%'
  and pg_catalog.pg_get_functiondef(
    'private.sweep_stuck_triage_reply_sends(integer,timestamptz)'::pg_catalog.regprocedure)
    like '%send_row.status <> ''ambiguous''%',
  'recovery and the sweep name the status they exclude, so a status added later is still recovered');

-- ---------------------------------------------------------------------------
-- An ambiguous send stops waiting once the dwell has passed
--
-- Reconciliation only ever counts a pass when it read the whole of the
-- mailbox's sent history and found no email from that mailbox in the thread.
-- A near-miss body, two matches, a history it could not read to the end and a
-- thread with no provider identifier each count nothing, so the send would stay
-- ambiguous for ever and `triage_reply_sends_one_live_key` would refuse that
-- candidacy's next reply for good. The dwell is the way out, and it settles the
-- send without claiming anything about the email.
--
-- Slot 26's send is the fixture: ambiguous with a held provider effect row, an
-- open operator task and no email ever found. Slot 5's is the control -- also
-- ambiguous with an effect row, but only a moment old.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select pg_temp.age_ambiguity(pg_temp.du('rs-26', 'send_id'), interval '7 hours');
set local role provena_worker;
insert into tr select 'dwell-early', to_jsonb(w) from private.sweep_stale_ambiguous_triage_reply_sends(100,
  now() - interval '2 hours') as w;
insert into tr select 'dwell', to_jsonb(w) from private.sweep_stale_ambiguous_triage_reply_sends(100, now()) as w;
insert into tr select 'dwell-again', to_jsonb(w) from private.sweep_stale_ambiguous_triage_reply_sends(100, now()) as w;
set local role provena_migrator;
select pg_temp.keep_thread('c26', pg_temp.k('c26'));
set local role provena_web;
-- The live key is the candidacy's: the resolved send must have freed it.
insert into tr select 'rs-26-again', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c26'), pg_temp.kn('c26'), pg_temp.tid(9610), pg_temp.tid(900),
  'A second reply at slot twenty-six.', null, true) as r;
set local role provena_migrator;

select ok(
  (select send_row.status = 'failed' and send_row.error_code = 'provider_outcome_unknown'
     and send_row.completed_at is not null and send_row.active_candidacy_id is null
     and send_row.body_text = 'A reply at slot twenty-six.'
   from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-26', 'send_id'))
  and pg_temp.dv('rs-26-again', 'outcome') = 'queued',
  'the dwell settles a send nobody could decide and the candidacy takes a reply again');
-- Nothing here may read as a delivered email.
select ok(
  (select send_row.provider_email_id is null and send_row.provider_thread_id is null
     and send_row.sent_message_id is null and send_row.sent_at is null
     and send_row.ambiguous_at is not null and send_row.ambiguous_code = 'provider_timeout'
   from app.triage_reply_sends as send_row where send_row.id = pg_temp.du('rs-26', 'send_id'))
  and not exists (select 1 from app.messages as message
    where message.external_message_id like '%' || pg_temp.du('rs-26', 'send_id')::text || '%')
  and (select pg_catalog.count(*) = 0 from app.messages as message
       where message.conversation_id = pg_temp.k('c26') and message.direction = 'outbound'
         and message.sender_actor_kind = 'member'),
  'the resolved send records no outbound message, no provider identifier and keeps its ambiguity');
-- The claimed effect stays held: the outcome was never learned, so nothing may
-- read it as absent and call again.
select ok(
  (select status = 'processing' from app.idempotency_records
   where scope = 'provider_effect:instantly'
     and idempotency_key = 'v1|instantly_email_reply|' || pg_temp.du('rs-26', 'send_id')::text)
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_reply_send_ambiguous:' || pg_temp.du('rs-26', 'send_id')::text
      and status = 'open')
  and exists(select 1 from app.audit_events
    where resource_type = 'triage_reply_send' and resource_id = pg_temp.du('rs-26', 'send_id')
      and action = 'triage.reply_send_failed'
      and after_json ->> 'errorCode' = 'provider_outcome_unknown'
      and after_json ->> 'decidedAt' = 'ambiguity_dwell'),
  'the held provider effect and the operator task stay open, and the audit names the dwell');
select ok(
  (pg_temp.d('dwell-early') ->> 'scanned')::integer = 0
  and (pg_temp.d('dwell') ->> 'scanned')::integer = 1
  and (pg_temp.d('dwell') ->> 'resolved')::integer = 1
  and (pg_temp.d('dwell-again') ->> 'scanned')::integer = 0
  and (select status = 'ambiguous' and completed_at is null
       from app.triage_reply_sends where id = pg_temp.k('send-5')),
  'the dwell reads nothing before its time, resolves each send once, and leaves a fresh ambiguity alone');
set local role provena_worker;
select throws_ok($$select * from private.sweep_stale_ambiguous_triage_reply_sends(101, now())$$, '22023', null,
  'the dwell reads at most one hundred sends per call');
select throws_ok(
  pg_catalog.format($$select * from private.settle_triage_reply_send(%L, %L, 'failed', 'provider_outcome_unknown')$$,
    pg_temp.k('send-5'), pg_temp.tid(4545)),
  '22023', null, 'the worker cannot settle a send with the dwell''s own code');
set local role provena_migrator;
select throws_ok(
  pg_catalog.format($$update app.triage_reply_sends set error_code = 'provider_outcome_unknown' where id = %L$$,
    pg_temp.k('send-5')),
  '23514', null, 'the dwell''s code cannot be worn by a send that is not failed');
select ok(
  has_function_privilege('provena_worker',
    'private.sweep_stale_ambiguous_triage_reply_sends(integer,timestamptz)', 'execute')
  and not has_function_privilege('provena_web',
    'private.sweep_stale_ambiguous_triage_reply_sends(integer,timestamptz)', 'execute'),
  'only the worker runs the ambiguity dwell');

-- The Member's reply in the history names who it went to.
set local role provena_web;
insert into tr select 'rs-27', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c27'), pg_temp.kn('c27'), pg_temp.tid(9606), pg_temp.tid(900),
  'A reply at slot twenty-seven.', null, true) as r;
set local role provena_worker;
insert into tr select 'claim-27', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-27', 'send_id')) as c;
insert into tr select 'record-27', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.du('rs-27', 'send_id'),
  pg_temp.du('claim-27', 'claim_token'), 'A reply at slot twenty-seven.', 'provider-email-27',
  'provider-thread-27', now()) as r;
set local role provena_migrator;
select pg_temp.keep_thread('c27', pg_temp.k('c27'));
set local role provena_web;
insert into tr select 'thread-27', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c27'));
set local role provena_migrator;

select ok(
  pg_temp.dv('record-27', 'outcome') = 'recorded'
  and exists (
    select 1
    from pg_catalog.jsonb_array_elements(pg_temp.d('thread-27') #> '{thread,messages}') as history(entry)
    where entry ->> 'senderKind' = 'member'
      and entry ->> 'recipientAddress' = (select lead_email from ts where slot = 27)),
  'the Member''s sent reply in the history names the address it went to');

-- The provider disconnects. Everything after this uses no connection.
update app.provider_connections set status = 'disconnected' where id = pg_temp.tid(30);
update app.sending_inboxes set halted_at = null, halt_reason = null where id = pg_temp.s(9, 'inbox_id');
set local role provena_worker;
insert into tr select 'claim-8', to_jsonb(c) from private.claim_triage_reply_send(pg_temp.du('rs-8', 'send_id')) as c;
set local role provena_web;
insert into tr select 'rs-9-disconnected', to_jsonb(r) from private.request_triage_reply_send(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c9'), pg_temp.kn('c9'), pg_temp.tid(6901), pg_temp.tid(900), 'A reply at slot nine.', null, true) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-8', 'outcome') = 'refused' and pg_temp.dv('claim-8', 'refusal_code') = 'provider_disconnected'
  and pg_temp.dv('rs-9-disconnected', 'outcome') = 'provider_disconnected',
  'I14: a disconnected provider refuses at claim and refuses the request');

-- ---------------------------------------------------------------------------
-- Settlement inputs and the port's outcome sets
-- ---------------------------------------------------------------------------

set local role provena_worker;
select throws_ok(
  pg_catalog.format($$select * from private.settle_triage_reply_send(%L, %L, 'ambiguous', 'provider_conflict')$$,
    pg_temp.k('send-1'), pg_temp.tid(4545)),
  '22023', null, 'a rejection code cannot settle a send ambiguous');
select throws_ok(
  pg_catalog.format($$select * from private.settle_triage_reply_send(%L, %L, 'sent', null)$$,
    pg_temp.k('send-1'), pg_temp.tid(4545)),
  '22023', null, 'settlement cannot mark a send sent');
select throws_ok(
  pg_catalog.format($$select * from private.record_triage_reply_sent(%L, %L, '', 'e', 't', now())$$,
    pg_temp.k('send-1'), pg_temp.tid(4545)),
  '22023', null, 'recording refuses an empty delivered text');
insert into tr select 'settle-unknown', pg_catalog.jsonb_build_object('outcome', r.outcome) from private.settle_triage_reply_send(pg_temp.tid(4747),
  pg_temp.tid(4545), 'failed', 'provider_conflict') as r;
insert into tr select 'record-unknown', to_jsonb(r) from private.record_triage_reply_sent(pg_temp.tid(4747),
  pg_temp.tid(4545), 'x', 'e', 't', now()) as r;
insert into tr select 'ambiguous-unknown', to_jsonb(r) from private.record_ambiguous_triage_reply_sent(pg_temp.tid(4747),
  'x', 'e', 't', now()) as r;
insert into tr select 'unmatched-unknown', to_jsonb(r) from private.settle_unmatched_ambiguous_triage_reply_send(
  pg_temp.tid(4747), pg_temp.tid(8001), now()) as r;
set local role provena_migrator;

select is(
  pg_temp.dv('settle-unknown', 'outcome') || ',' || pg_temp.dv('record-unknown', 'outcome') || ','
    || pg_temp.dv('ambiguous-unknown', 'outcome') || ',' || pg_temp.dv('unmatched-unknown', 'outcome'),
  'not_found,not_found,not_found,not_found',
  'every worker command answers not_found for an unknown send');
select ok(
  (select pg_catalog.count(*) = 27 from app.triage_reply_sends)
  and (select pg_catalog.count(*) = 27 from app.outbox_events where event_type = 'provena/triage-reply.send.requested.v1'),
  'exactly one event was written per queued send');
select ok(
  not exists(select 1 from app.triage_reply_sends as send_row
    where send_row.status = 'sent'
      and (select pg_catalog.count(*) from app.messages as message
           where message.external_message_id = send_row.provider_email_id) <> 1),
  'every sent send has exactly one outbound message');
select ok(
  not exists (select 1 from app.audit_events
    where resource_type = 'triage_reply_send'
      and (after_json::text like '%slot two%' or after_json::text like '%slot four%'
        or after_json::text like '%remote-first%')),
  'no send audit row carries a body');

-- A reply draft written before its Role was archived can still be thrown away,
-- so it is never offered again.
set local role provena_web;
insert into tr select 'dr-10', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c11'), pg_temp.tid(5110), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
set local role provena_worker;
insert into tr select 'dclaim-10', to_jsonb(c) from private.claim_message_draft(pg_temp.du('dr-10', 'job_id')) as c;
insert into tr select 'dcomplete-10', to_jsonb(c) from private.complete_message_draft(pg_temp.du('dr-10', 'job_id'),
  pg_temp.du('dr-10', 'ai_run_id'), pg_temp.du('dclaim-10', 'claim_token'), 'Thanks for writing.', '[]', 1, 1, 0) as c;
set local role provena_migrator;
update app.roles set status = 'archived', archived_at = now() where id = pg_temp.s(11, 'role_id');
set local role provena_web;
insert into tr select 'discard-archived', to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.du('dcomplete-10', 'draft_id'), pg_temp.tid(5111), pg_temp.tid(900)) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('dcomplete-10', 'outcome') = 'completed'
  and pg_temp.dv('discard-archived', 'outcome') = 'discarded'
  and (select status = 'discarded' from app.message_drafts where id = pg_temp.du('dcomplete-10', 'draft_id')),
  'a reply draft of a Role archived after it was written still discards');

-- SQL14: real correction receipts exclude their retained duplicate from new
-- inputs, while legacy pinned source rows survive claim-time filtering.
set local role provena_worker;
select * from private.dead_letter_message_draft(pg_temp.du('dr-regen','job_id'));
select pg_temp.reply(1,'source-fix-reply','Synthetic fresh question for a draft.',now());
set local role provena_migrator;
update app.messages set body_text = E' \t\n' || U&'\00A0\FEFF'
where id = pg_temp.tid(701);
-- A correction excludes even nonblank historical duplicate content.
update app.messages set body_text = 'Retained historical duplicate.'
where id = (select duplicate_id from tr_history_repair_args);
set local role provena_web;
insert into tr select 'source-request',to_jsonb(r) from private.request_message_draft(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),pg_temp.tid(14001),pg_temp.tid(900),
 'candidate_reply',null,null,null,null) r;
set local role provena_migrator;
select is(pg_temp.dv('source-request','outcome'),'created','normal Try again can request a corrected-history reply draft');
select ok(not exists(select 1 from app.ai_run_sources source
 where source.ai_run_id=pg_temp.du('source-request','ai_run_id')
 and source.source_id in (pg_temp.tid(701),(select duplicate_id from tr_history_repair_args)))
 and not (select input_manifest_json->'messageIds' @> to_jsonb(array[pg_temp.tid(701)])
  or input_manifest_json->'messageIds' @> to_jsonb(array[(select duplicate_id from tr_history_repair_args)])
  from app.ai_runs where id=pg_temp.du('source-request','ai_run_id')),
 'both new manifest and source rows omit whitespace-only and correction-marked messages');
-- Explicit historical fixture: these two source rows model a pre-fix request
-- (or a correction committed after that request), not a new command bypass.
insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
select pg_temp.du('source-request','ai_run_id'),100+row_number() over()::int,'message',m.id,
 pg_temp.sha(m.body_text),'thread' from app.messages m
where m.id in (pg_temp.tid(701),(select duplicate_id from tr_history_repair_args));
create temporary table draft_legacy_sources as select to_jsonb(s) value
from app.ai_run_sources s where s.ai_run_id=pg_temp.du('source-request','ai_run_id');
set local role provena_worker;
insert into tr select 'source-claim',to_jsonb(c) from private.claim_message_draft(pg_temp.du('source-request','job_id')) c;
set local role provena_migrator;
select is(pg_temp.dv('source-claim','outcome'),'claimed','legacy bad nonlatest sources do not poison a claim');
select ok(not exists(select 1 from jsonb_array_elements(pg_temp.d('source-claim')#>'{input_json,messages}') m
 where m->>'body'='Retained historical duplicate.' or btrim(m->>'body',E' \t\n'||U&'\00A0\FEFF')='')
 and (select count(*) from jsonb_array_elements(pg_temp.d('source-claim')#>'{input_json,messages}') m
 where (m->>'isLatestReply')::boolean and m->>'body'='Synthetic fresh question for a draft.')=1,
 'legacy projection excludes unusable sources and retains the exact latest inbound');
select ok(not exists((select value from draft_legacy_sources except
 select to_jsonb(s) from app.ai_run_sources s where s.ai_run_id=pg_temp.du('source-request','ai_run_id'))
 union all (select to_jsonb(s) from app.ai_run_sources s where s.ai_run_id=pg_temp.du('source-request','ai_run_id')
 except select value from draft_legacy_sources)),
 'claim leaves every immutable legacy source row unchanged');
set local role provena_worker;
select * from private.fail_message_draft(pg_temp.du('source-request','job_id'),pg_temp.du('source-request','ai_run_id'),
 pg_temp.du('source-claim','claim_token'),'provider_refused',false);
set local role provena_web;
insert into tr select 'source-before-blank',to_jsonb(r) from private.request_message_draft(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),pg_temp.tid(14002),pg_temp.tid(900),'candidate_reply',null,null,null,null) r;
set local role provena_migrator;
update app.messages set body_text=E' \t\n'||U&'\00A0\FEFF' where id=pg_temp.m('source-fix-reply');
set local role provena_worker;
insert into tr select 'source-blank-claim',to_jsonb(c) from private.claim_message_draft(pg_temp.du('source-before-blank','job_id')) c;
set local role provena_migrator;
select is(pg_temp.dv('source-blank-claim','outcome'),'input_unavailable','a pinned latest inbound becoming blank fails explicitly before AI');
select ok((select j.status='failed' and j.error_code='message_draft_input_unavailable'
 and r.status='failed' and r.claim_token is null and r.lease_expires_at is null
 and a.status='failed' and a.error_code='message_draft_input_unavailable'
 from app.message_draft_jobs j join app.job_runs r on r.id=j.job_run_id join app.ai_runs a on a.id=j.ai_run_id
 where j.id=pg_temp.du('source-before-blank','job_id')),
 'unavailable input settles all job rows and releases the lease without retry poisoning');
set local role provena_web;
insert into tr select 'source-blank-request',to_jsonb(r) from private.request_message_draft(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),pg_temp.tid(14003),pg_temp.tid(900),'candidate_reply',null,null,null,null) r;
set local role provena_migrator;
select is(pg_temp.dv('source-blank-request','outcome'),'content_unavailable','blank latest reply refuses new intent instead of falling back to older content');
select ok(not exists(select 1 from app.idempotency_records where idempotency_key=pg_temp.tid(14003)::text)
 and exists(select 1 from app.ai_run_sources where ai_run_id=pg_temp.du('source-before-blank','ai_run_id')
 and source_id=pg_temp.m('source-fix-reply')),
 'refusal writes no intent and failed legacy lineage remains present');
-- Submission notes share the source predicate but may use a profile alone.
insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,current_headline,
 current_company_name,current_title,profile_json,content_checksum,observed_at)
values(pg_temp.tid(14004),pg_temp.s(1,'person_id'),1,'Synthetic Person','Synthetic engineer',
 'Synthetic Company','Engineer','{"summary":{"value":"Builds software.","source":"fixture"}}',repeat('a',64),now());
update app.ai_prompt_versions set activated_at=now() where capability='triage_submission_note' and version_number=1 and activated_at is null;
set local role provena_web;
insert into tr select 'source-note',to_jsonb(r) from private.request_message_draft(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('c1'),pg_temp.tid(14005),pg_temp.tid(900),'submission_note',null,null,null,null) r;
set local role provena_migrator;
select is(pg_temp.dv('source-note','outcome'),'created','submission drafting remains available with a profile and blank latest reply');
select ok(not exists(select 1 from app.ai_run_sources where ai_run_id=pg_temp.du('source-note','ai_run_id')
 and source_id=pg_temp.m('source-fix-reply')),'submission request excludes the blank candidate message');
insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
values(pg_temp.du('source-note','ai_run_id'),100,'message',pg_temp.m('source-fix-reply'),pg_temp.sha('legacy'),'reply');
set local role provena_worker;
insert into tr select 'source-note-claim',to_jsonb(c) from private.claim_message_draft(pg_temp.du('source-note','job_id')) c;
set local role provena_migrator;
select ok(pg_temp.dv('source-note-claim','outcome')='claimed'
 and not exists(select 1 from jsonb_array_elements_text(pg_temp.d('source-note-claim')#>'{input_json,candidateMessages}') body
 where btrim(body,E' \t\n'||U&'\00A0\FEFF')=''),
 'submission claim filters legacy blank sources without losing available older content');


-- Shared budget proof uses the same production request/claim/settlement doors
-- as ordinary replies, with sequence usage already consuming 74 of 75 units.
set local role provena_worker;
select private.record_provider_connection_probe('instantly','connected',null);
set local role provena_migrator;
select pg_temp.slot(99,'client_connected');
update app.sending_policy set inbox_daily_send_cap=150,send_weekdays=array[1,2,3,4,5,6,7]::smallint[] where id;
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.s(99,'inbox_id'),(select mailbox_address from ts where slot=99));
set local role provena_migrator;
insert into triage_identity_fixture select id,identity_revision,provider_mapping_id,email::text,first_name,last_name
from app.sending_inboxes where id=pg_temp.s(99,'inbox_id');
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(id,identity_revision,provider_mapping_id,
 email,first_name,last_name,clock_timestamp()) from triage_identity_fixture where id=pg_temp.s(99,'inbox_id');
select pg_temp.reply(99,'capacity-reply','A synthetic budget question.',now());
set local role provena_migrator;
select pg_temp.outbound(99,'capacity-reply');
select pg_temp.keep_thread('capacity-thread',pg_temp.conv(pg_temp.m('capacity-reply')));
select private.ensure_mailbox_send_ledger(pg_temp.s(99,'provider_campaign_id'),now());
update app.mailbox_send_ledger set total_allowance=75,sent_count=74
where sending_inbox_id=pg_temp.s(99,'inbox_id');
set local role provena_web;
insert into tr select 'capacity-request',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('capacity-thread'),pg_temp.kn('capacity-thread'),
 pg_temp.tid(15001),pg_temp.tid(900),'Synthetic reply within the shared budget.',null,true) r;
set local role provena_worker;
insert into tr select 'capacity-claim',to_jsonb(r) from private.claim_triage_reply_send(pg_temp.du('capacity-request','send_id')) r;
set local role provena_migrator;
select is(pg_temp.dv('capacity-claim','outcome'),'claimed','the 75th unit can be reserved by a reply');
select is(private.sending_day_outstanding(pg_temp.s(99,'inbox_id'),(now() at time zone (select send_time_zone from app.sending_policy where id))::date),1,
 'sequence release sees the reply reservation immediately');
select ok((select budget_policy_day is not null and budget_time_zone is not null
 from app.triage_reply_sends where id=pg_temp.du('capacity-request','send_id')),'claim persists its day and time zone before provider dispatch');
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),current_date+1,null),1,
 'an uncertain in-flight claim consumes future headroom too');
set local role provena_worker;
insert into tr select 'capacity-busy',to_jsonb(r) from private.claim_triage_reply_send(pg_temp.du('capacity-request','send_id')) r;
set local role provena_migrator;
select is(pg_temp.dv('capacity-busy','outcome'),'busy','a claim retry cannot reserve or send twice');
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),current_date+1,null),1,
 'retry leaves one shared reservation');
set local role provena_worker;
select * from private.settle_triage_reply_send(pg_temp.du('capacity-request','send_id'),pg_temp.du('capacity-claim','claim_token'),'ambiguous','provider_timeout');
set local role provena_migrator;
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),current_date+1,null),1,
 'provider uncertainty does not refund capacity');
set local role provena_worker;
select * from private.record_ambiguous_triage_reply_sent(pg_temp.du('capacity-request','send_id'),
 'Synthetic delivered budget reply.','capacity-confirmed-email','capacity-confirmed-thread',now());
set local role provena_migrator;
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),(now() at time zone (select send_time_zone from app.sending_policy where id))::date,null),1,
 'confirmed replies remain counted on their send day');
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),current_date+1,null),0,
 'a confirmed reply does not consume the following day');
select pg_temp.keep_thread('capacity-thread',pg_temp.k('capacity-thread'));
set local role provena_web;
insert into tr select 'capacity-over-request',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('capacity-thread'),pg_temp.kn('capacity-thread'),
 pg_temp.tid(15002),pg_temp.tid(900),'Synthetic reply beyond the shared budget.',null,true) r;
set local role provena_worker;
insert into tr select 'capacity-over-claim',to_jsonb(r) from private.claim_triage_reply_send(pg_temp.du('capacity-over-request','send_id')) r;
set local role provena_migrator;
select is(pg_temp.dv('capacity-over-claim','refusal_code'),'mailbox_daily_limit','a 76th message is refused before provider dispatch');
select ok(not exists(select 1 from app.idempotency_records where scope='provider_effect:instantly'
 and idempotency_key='v1|instantly_email_reply|'||pg_temp.du('capacity-over-request','send_id')::text),
 'capacity refusal creates no provider effect');
select is(private.triage_reply_day_usage(pg_temp.s(99,'inbox_id'),current_date+1,null),0,
 'a proven refusal reserves no future capacity');
update app.sending_inboxes set provider_reported_daily_cap=40 where id=pg_temp.s(99,'inbox_id');
select is(private.triage_reply_capacity_refusal(pg_temp.du('capacity-over-request','send_id')),'mailbox_daily_limit',
 'a tighter provider limit is honored');
select is(private.sending_inbox_daily_cap(pg_temp.s(1,'inbox_id')),150,'provisioned accounts retain a 150 product cap');
select is(private.sending_inbox_daily_cap(pg_temp.s(99,'inbox_id')),75,'client accounts retain a 75 product cap');
select ok(not has_function_privilege('provena_web','private.triage_reply_day_usage(uuid,date,uuid)','execute')
 and not has_function_privilege('provena_worker','private.triage_reply_capacity_refusal(uuid)','execute'),
 'runtime callers cannot reserve budget outside the fenced claim');
select ok(exists(select 1 from app.schema_revisions where revision='20261117024959'
 and minimum_runtime_revision='20261117024959'),'new named refusal raises the compatibility floor');
select is(private.sending_day_outstanding(pg_temp.s(99,'inbox_id'),(now() at time zone (select send_time_zone from app.sending_policy where id))::date),1,
 'refused retries cannot erase the confirmed send debit');

select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)'::pg_catalog.regprocedure),'''channel_unsupported''::text')>0
 and has_function_privilege('provena_web','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','execute'),
 'the Email reply door keeps refusing LinkedIn threads; LinkedIn replies use their own door');

-- A late reply to an archived Role is drafted and answered like any other, but
-- it gets no Submit note and sends no intro.
select pg_temp.slot(98);
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.s(98,'inbox_id'),(select mailbox_address from ts where slot=98));
set local role provena_migrator;
insert into triage_identity_fixture select id,identity_revision,provider_mapping_id,email::text,first_name,last_name
from app.sending_inboxes where id=pg_temp.s(98,'inbox_id');
set local role provena_worker;
select private.record_sending_mailbox_identity_observation(id,identity_revision,provider_mapping_id,
 email,first_name,last_name,clock_timestamp()) from triage_identity_fixture where id=pg_temp.s(98,'inbox_id');
select pg_temp.reply(98,'archived-reply','A late synthetic question.',now());
set local role provena_migrator;
select pg_temp.outbound(98,'archived-reply');
select pg_temp.keep_thread('archived-thread',pg_temp.conv(pg_temp.m('archived-reply')));
-- An approved Role Brain with a selling point, so leaving the point out is observable.
insert into app.role_brains(id, role_id) values (pg_temp.tid(15120), pg_temp.s(98,'role_id'));
insert into app.role_brain_versions(id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.tid(15121), pg_temp.tid(15120), 1, 'human_edit', 1, 'archived-reply-checksum', '{}', pg_temp.tid(11));
update app.role_brains set current_version_id = pg_temp.tid(15121), latest_approved_version_id = pg_temp.tid(15121)
where id = pg_temp.tid(15120);
insert into app.role_brain_items(id, role_brain_version_id, stable_key, section, display_text, ordinal, origin_kind)
values (pg_temp.tid(15122), pg_temp.tid(15121), 'selling-archived', 'selling_point', 'Founding equity for the first hire', 0, 'ai_extracted');
update app.roles set scheduling_url='https://booking.example.test/late-reply',status='archived',archived_at=now()
 where id=pg_temp.s(98,'role_id');
set local role provena_web;
insert into tr select 'archived-draft',to_jsonb(r) from private.request_message_draft(pg_temp.tid(11),pg_temp.tid(1),
 pg_temp.k('archived-thread'),pg_temp.tid(15101),pg_temp.tid(900),'candidate_reply',null,null,null,null) r;
insert into tr select 'archived-note',to_jsonb(r) from private.request_message_draft(pg_temp.tid(11),pg_temp.tid(1),
 pg_temp.k('archived-thread'),pg_temp.tid(15102),pg_temp.tid(900),'submission_note',null,null,null,null) r;
set local role provena_worker;
insert into tr select 'archived-draft-claim',to_jsonb(c) from private.claim_message_draft(pg_temp.du('archived-draft','job_id')) c;
insert into tr select 'archived-draft-complete',to_jsonb(c) from private.complete_message_draft(pg_temp.du('archived-draft','job_id'),
 pg_temp.du('archived-draft','ai_run_id'),pg_temp.du('archived-draft-claim','claim_token'),'Glad you wrote back.','[]',1,1,0) c;
set local role provena_web;
insert into tr select 'archived-discard',to_jsonb(r) from private.discard_message_draft(pg_temp.tid(11),pg_temp.tid(1),
 pg_temp.du('archived-draft-complete','draft_id'),pg_temp.tid(15106),pg_temp.tid(900)) r;
insert into tr select 'archived-draft-state',private.load_triage_message_draft_state(pg_temp.tid(11),pg_temp.tid(1),
 pg_temp.k('archived-thread'),'candidate_reply');
set local role provena_migrator;
select ok(
  pg_temp.dv('archived-discard','outcome') = 'discarded'
  and (select status = 'discarded' from app.message_drafts where id = pg_temp.du('archived-draft-complete','draft_id'))
  and pg_temp.d('archived-draft-state') -> 'draft' = 'null'::jsonb,
  'a discarded reply draft on an archived Role''s thread is not offered again');
select pg_temp.keep_thread('archived-thread',pg_temp.k('archived-thread'));
set local role provena_web;
insert into tr select 'archived-intro',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('archived-thread'),pg_temp.kn('archived-thread'),
 pg_temp.tid(15103),pg_temp.tid(900),'Synthetic intro to an archived Role.',null,true,true) r;
insert into tr select 'archived-send',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('archived-thread'),pg_temp.kn('archived-thread'),
 pg_temp.tid(15104),pg_temp.tid(900),'Synthetic late reply.',null,true,false) r;
set local role provena_migrator;
select pg_temp.keep_thread('archived-thread',pg_temp.k('archived-thread'));
set local role provena_web;
insert into tr select 'archived-send-older-door',to_jsonb(r) from private.request_triage_reply_send(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('archived-thread'),pg_temp.kn('archived-thread'),
 pg_temp.tid(15105),pg_temp.tid(900),'A second synthetic late reply.',null,true) r;
set local role provena_migrator;
select is(
  pg_temp.dv('archived-draft','outcome') || ',' || pg_temp.dv('archived-draft-claim','outcome') || ','
    || pg_temp.dv('archived-note','outcome'),
  'created,claimed,not_found',
  'an archived Role''s thread gets a reply draft the worker claims, but no Submit note');
select ok(
  pg_temp.d('archived-draft-claim') #> '{input_json,schedulingUrl}' = 'null'::jsonb
  and pg_temp.d('archived-draft-claim') #> '{input_json,roleBrainSellingPoints}' = '[]'::jsonb,
  'a reply drafted for an archived Role gets neither its booking link nor its selling points');
select is(
  (select pg_catalog.count(*)::integer from app.ai_run_sources as source
   where source.ai_run_id = pg_temp.du('archived-draft','ai_run_id')
     and source.source_type = 'role_brain_version' and source.source_id = pg_temp.tid(15121)),
  1, 'the archived Role''s draft pins the Role Brain whose selling point it leaves out');
select is(pg_temp.dv('archived-intro','outcome'),'not_found',
  'an archived Role''s thread sends no intro');
select ok(
  pg_temp.dv('archived-send','outcome') = 'queued'
  and (select status = 'queued' and not is_intro
       from app.triage_reply_sends where id = pg_temp.du('archived-send','send_id'))
  and pg_temp.dv('archived-send-older-door','outcome') = 'send_in_flight',
  'an archived Role''s thread queues a reply, and the older door reaches the same in-flight refusal');

select * from finish();
rollback;
