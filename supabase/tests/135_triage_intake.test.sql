-- TRI-02, migration 1: Triage intake, thread state, classification jobs and the
-- first thread commands.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Every reply here is created by Sending's own producers (`record_reply` and
-- `record_unattributed_inbound`), so the Triage triggers fire exactly as they
-- do in production. Every dispatch generation is read from the handoff that
-- the producer (or `recover_reply_classification_handoffs`) wrote, and every
-- lock version and claim token is read from the command that returned it: a
-- literal in a test asserts that some producer can produce that value, and it
-- is the one assertion the test never makes.
--
-- Three states are written directly, and only because migration 1 has no
-- producer for them: a thread's `handled` closing facts (Decline, Not
-- interested and Submit land in migration 2), an archived Role or Company (no
-- archive command exists yet) and an elapsed lease (time passing). Publication
-- is the generic outbox dispatcher's write, and a publication time in the past
-- is time passing.
begin;
select plan(196);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('13500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Privilege surface
-- ---------------------------------------------------------------------------

create temporary table tri_fn(grantee text not null, signature text primary key) on commit drop;
insert into tri_fn values
  ('provena_web', 'private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)'),
  ('provena_web', 'private.load_triage_counts(uuid,uuid,text,uuid,uuid,text)'),
  ('provena_web', 'private.load_triage_badge(uuid,uuid)'),
  ('provena_web', 'private.load_triage_thread(uuid,uuid,uuid)'),
  ('provena_web', 'private.open_triage_thread(uuid,uuid,uuid,uuid)'),
  ('provena_web', 'private.relabel_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,app.reply_label)'),
  ('provena_web', 'private.annotate_reply_label_event(uuid,uuid,uuid,text,uuid)'),
  ('provena_web', 'private.tag_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,text,text,text)'),
  ('provena_web', 'private.request_reply_classification(uuid,uuid,uuid,boolean,uuid)'),
  ('provena_worker', 'private.accept_reply_handoff(uuid,integer,boolean,timestamptz,uuid)'),
  ('provena_worker', 'private.list_reply_handoffs_due_for_triage(integer,timestamptz)'),
  ('provena_worker', 'private.request_reply_classification_for_content(uuid,boolean,uuid)'),
  ('provena_worker', 'private.claim_reply_classification(uuid)'),
  ('provena_worker', 'private.complete_reply_classification(uuid,uuid,uuid,app.reply_label,text,integer,integer,bigint)'),
  ('provena_worker', 'private.fail_reply_classification(uuid,uuid,uuid,text,boolean)'),
  ('provena_worker', 'private.dead_letter_reply_classification(uuid)'),
  ('provena_worker', 'private.list_replies_due_for_classification(integer,boolean)'),
  ('provena_worker', 'private.complete_operator_task(text,text,text,uuid)'),
  ('nobody', 'private.request_reply_classification_internal(uuid,text,uuid,boolean,uuid,uuid)'),
  ('nobody', 'private.accept_reply_handoff_body(uuid,integer,boolean,timestamptz,uuid)'),
  ('nobody', 'private.lock_triage_reply(uuid,text)'),
  ('nobody', 'private.lock_triage_thread(uuid,text)'),
  ('nobody', 'private.triage_member_display_name(uuid)'),
  ('nobody', 'private.triage_thread_owner_is_live(uuid)'),
  ('nobody', 'private.open_triage_thread_on_reply()'),
  ('nobody', 'private.fold_triage_thread_on_message_move()');

select ok(exists(select 1 from app.schema_revisions
    where revision = '20260917010000' and minimum_runtime_revision = '20260916140000'),
  'Triage intake records its revision without moving the stored runtime floor');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   join pg_catalog.pg_proc as function_row
     on function_row.oid = pg_catalog.to_regprocedure(tri_fn.signature)
   where function_row.proowner = 'provena_migrator'::regrole
     and function_row.prosecdef
     and function_row.proconfig = array['search_path=""']::text[]),
  26,
  'all twenty-six Triage functions exist, migrator-owned, security definer, with an empty search path');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   where grantee = 'provena_web'
     and pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')),
  9,
  'the web runtime executes exactly its nine reads and Member commands');

select is(
  (select pg_catalog.count(*)::integer from tri_fn
   where grantee = 'provena_worker'
     and pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')),
  9,
  'the worker runtime executes exactly its nine intake, classification and task functions');

select ok(not exists(
    select 1 from tri_fn
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'authenticator', 'supabase_auth_admin', 'provena_web', 'provena_worker',
      'provena_backup']) as caller(name)
    where caller.name <> tri_fn.grantee
      and pg_catalog.has_function_privilege(caller.name, tri_fn.signature, 'EXECUTE')),
  'no caller reaches another lane''s function, and helpers and triggers are callable by nobody');

select ok(not exists(
    select 1
    from pg_catalog.unnest(array['app.conversations', 'app.replies', 'app.messages',
      'app.reply_classification_jobs', 'app.reply_label_event_notes', 'app.triage_edge_cases',
      'app.reply_label_events', 'app.feedback_events', 'app.operator_tasks']) as target(name)
    cross join pg_catalog.unnest(array['provena_web', 'provena_worker']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name, target.name,
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'neither runtime holds any table privilege on the nine Triage tables');

select ok(
  pg_catalog.has_table_privilege('provena_backup', 'app.reply_classification_jobs', 'SELECT')
  and pg_catalog.has_table_privilege('provena_backup', 'app.reply_label_event_notes', 'SELECT')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.reply_classification_jobs',
    'INSERT,UPDATE,DELETE,TRUNCATE')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.reply_label_event_notes',
    'INSERT,UPDATE,DELETE,TRUNCATE'),
  'the backup role reads the two new tables and writes neither');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class as table_row
   where table_row.oid in ('app.reply_classification_jobs'::regclass,
       'app.reply_label_event_notes'::regclass)
     and table_row.relrowsecurity
     and exists(select 1 from pg_catalog.pg_policy as policy
       where policy.polrelid = table_row.oid and policy.polcmd = 'r'
         and policy.polroles = array['provena_backup'::regrole]::oid[])),
  2,
  'both new tables have row security enabled and only a backup read policy');

-- ---------------------------------------------------------------------------
-- The classification prompt is seeded inactive
-- ---------------------------------------------------------------------------

-- Migration 20260917060000 activates v1 (suite 143). This suite proves intake
-- before that activation as well as after it, so it returns v1 to its seeded
-- lifecycle inside its own rolled-back transaction, as suite 25 rewinds a
-- Strategy prompt, and activates it again below.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null
where id = 'b7000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000001'
     and capability = 'reply_classification' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and activated_at is null and retired_at is null),
  1,
  'reply_classification v1 is seeded exactly once and starts this suite inactive');

select is(
  (select output_schema_json from app.ai_prompt_versions
   where capability = 'reply_classification' and version_number = 1),
  '{"type":"object","additionalProperties":false,"required":["label","rationale"],"properties":{"label":{"type":"string","enum":["interested","not_interested","other"]},"rationale":{"type":"string","minLength":1,"maxLength":200}}}'::jsonb,
  'the seeded output schema is the TRI-01 contract schema exactly');

select ok(
  (select pg_catalog.char_length(prompt_template) between 1 and 64000
     and prompt_template !~ '^[[:space:]]' and prompt_template !~ '[[:space:]]$'
     and prompt_template is not distinct from normalize(prompt_template, NFC)
   from app.ai_prompt_versions
   where capability = 'reply_classification' and version_number = 1),
  'the seeded template is trimmed, NFC and inside the loader bound');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'triage-cpl-one@example.test', 'Triage synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'triage-cpl-two@example.test', 'Triage second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'triage-cpl-revoked@example.test', 'Triage revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Triage Company A', 'triage-intake-company-a', 'UTC', pg_temp.tid(11));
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
create temporary table tk(label text primary key, id uuid, n bigint) on commit drop;
grant select, insert on tk to provena_web, provena_worker;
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
create function pg_temp.keep(p_label text, p_id uuid, p_n bigint) returns void
language plpgsql as $fn$
begin
  insert into tk(label, id, n) values (p_label, p_id, p_n)
  on conflict (label) do update set id = excluded.id, n = excluded.n;
end $fn$;

create function pg_temp.conv(p_message uuid) returns uuid language plpgsql stable as $fn$
begin return (select conversation_id from app.messages where id = p_message); end $fn$;
-- Remember a thread and its current lock version, read from the row.
create function pg_temp.keep_thread(p_label text, p_conversation uuid) returns void
language plpgsql as $fn$
begin
  perform pg_temp.keep(p_label, conversation.id, conversation.triage_lock_version)
  from app.conversations as conversation where conversation.id = p_conversation;
end $fn$;
create function pg_temp.live_job(p_message uuid) returns uuid language plpgsql stable as $fn$
begin
  return (select id from app.reply_classification_jobs
    where message_id = p_message and completed_at is null);
end $fn$;
create function pg_temp.latest_job(p_message uuid) returns uuid language plpgsql stable as $fn$
begin
  return (select id from app.reply_classification_jobs
    where message_id = p_message order by attempt_number desc limit 1);
end $fn$;
-- The generic outbox dispatcher's success write for the reply's current generation.
create function pg_temp.publish(p_message uuid, p_at timestamptz default null) returns void
language plpgsql as $fn$
begin
  update app.outbox_events as event_row
  set status = 'succeeded', published_at = coalesce(p_at, now())
  from app.reply_classification_handoffs as handoff
  where handoff.message_id = p_message
    and event_row.id = handoff.current_outbox_event_id;
end $fn$;
create function pg_temp.keep_generation(p_label text, p_message uuid) returns void
language plpgsql as $fn$
begin
  perform pg_temp.keep(p_label, null, handoff.dispatch_generation)
  from app.reply_classification_handoffs as handoff where handoff.message_id = p_message;
end $fn$;
-- Everything I4 says intake may never move.
create function pg_temp.sending_digest() returns text language plpgsql stable as $fn$
begin
  return md5(concat_ws('|',
    (select string_agg(t::text, ',' order by t.id) from app.sequence_enrollments as t),
    (select string_agg(t::text, ',' order by t.id) from app.enrollment_control_transitions as t),
    (select string_agg(t::text, ',' order by t.id) from app.enrollment_holds as t),
    (select string_agg(t::text, ',' order by t.id) from app.company_suppressions as t),
    (select string_agg(t::text, ',' order by t.id) from app.provider_campaign_control_requests as t),
    (select string_agg(t::text, ',' order by t.id) from app.sequence_step_executions as t)));
end $fn$;

-- One published candidate per slot, through the checked candidacy doors, released
-- into an enrollment that owns its lead address (copied from suite 49).
-- A slot given another slot's Person enrols that same Person on a second Role.
create function pg_temp.slot(p_slot integer, p_person_slot integer default null)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.s' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'sender' || p_slot;
  domain_name text := 'triage-' || p_slot || '.example.test';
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
    values (rid, company, 'Triage fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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

  if p_person_slot is null then
    insert into app.people(id, full_name) values (person, 'Triage person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'triage-fixture-' || p_slot,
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
      'triage-provider-campaign-' || p_slot, '{}', now());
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
      'triage-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

-- A matched reply through Sending's own observation and reply reducers.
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
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'triage-msg-' || p_key,
    p_at, null, pg_temp.sha('triage-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-provider-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'triage-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'triage-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', p_at, false, null, pg_temp.tid(900), s.lead_email);
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture reply % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- An inbound that matches no enrollment, through Sending's unattributed reducer.
create function pg_temp.unmatched(p_key text, p_mailbox text, p_sender text, p_at timestamptz)
returns void language plpgsql as $fn$
declare
  observation uuid;
  recorded record;
begin
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email',
    'triage-msg-' || p_key, p_at, null, pg_temp.sha('triage-unmatched-' || p_key), null, null,
    pg_temp.tid(900), null, null, p_mailbox, null, null, 'triage-msg-' || p_key,
    'triage-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'triage-msg-' || p_key, 'triage-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, p_at, pg_temp.tid(900));
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture unmatched % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Migrator-owned functions are not executable by PUBLIC, so the runtimes are
-- granted the suite's own helpers explicitly.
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

select pg_temp.slot(slot) from pg_catalog.generate_series(1, 17) as slot;
select pg_temp.slot(18, 17);
set constraints all immediate;
set constraints all deferred;

-- ---------------------------------------------------------------------------
-- R3: a conversation is a Triage thread only once a reply exists
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ensure16', to_jsonb(made)
from private.ensure_enrollment_conversation(
  (select enrollment_id from ts where slot = 16), pg_temp.tid(900)) as made;
select pg_temp.reply(1, 'r1', 'I would like to hear more about this.', false, now() - interval '3 hours');
select pg_temp.reply(2, 'r2', 'Happy to chat next week.', false, now() - interval '3 hours');
select pg_temp.reply(3, 'r3', 'Maybe later in the year.', false, now() - interval '3 hours');
select pg_temp.reply(4, 'r4', 'Sounds interesting, tell me more.', false, now() - interval '3 hours');
select pg_temp.reply(5, 'r5a', 'Who is the client?', false, now() - interval '4 hours');
select pg_temp.reply(6, 'r6', 'Can you share the salary band?', false, now() - interval '3 hours');
select pg_temp.reply(7, 'r7', '', true, now() - interval '3 hours');
select pg_temp.reply(8, 'r8', 'Yes, let us talk on Tuesday.', false, now() - interval '3 hours');
select pg_temp.reply(9, 'r9', 'Please call me.', false, now() - interval '3 hours');
select pg_temp.reply(10, 'r10', 'Not now, thanks.', false, now() - interval '3 hours');
select pg_temp.reply(11, 'r11a', 'Tell me more.', false, now() - interval '3 hours');
select pg_temp.unmatched('u1', (select mailbox_address from ts where slot = 1), 'stranger@example.test',
  now() - interval '2 hours');
set local role provena_migrator;

select ok(
  (select triage_state is null and triage_lock_version = 0 and last_inbound_at is null
     and current_label is null
   from app.conversations where id = (pg_temp.d('ensure16') ->> 'conversation_id')::uuid),
  'an enrollment-only conversation is not a Triage thread');

select throws_ok(
  pg_catalog.format('update app.conversations set triage_lock_version = 1 where id = %L',
    pg_temp.d('ensure16') ->> 'conversation_id'),
  '23514',
  'new row for relation "conversations" violates check constraint "conversations_triage_absent_check"',
  'nothing Triage-owned may sit on a conversation that is not a thread');

select ok(
  (select conversation.triage_state = 'unread'
     and conversation.last_inbound_at = reply.received_at
   from app.conversations as conversation
   join app.messages as message on message.conversation_id = conversation.id
   join app.replies as reply on reply.message_id = message.id
   where message.id = pg_temp.m('r1')),
  'the first reply makes its conversation an unread thread at the reply''s time');

select ok(
  (select classification_state = 'not_requested' and triage_accepted_at is null
     and triage_accept_actor is null and current_label_source is null
   from app.replies where message_id = pg_temp.m('r1')),
  'Sending''s insert leaves the reply unaccepted and unclassified');

select is(
  (select triage_state from app.conversations where id = pg_temp.conv(pg_temp.m('u1'))),
  'unread',
  'an unattributed inbound opens an unmatched thread too');

select throws_ok(
  $$select * from private.lock_triage_reply('13500000-0000-4000-8000-000000000001', 'share')$$,
  '22023', null,
  'the reply lock helper refuses a lock mode outside its two');

-- ---------------------------------------------------------------------------
-- Intake with no active prompt: I1, I2, I3, I4, I5
-- ---------------------------------------------------------------------------

select pg_temp.publish(pg_temp.m(label))
from pg_catalog.unnest(array['r2', 'r7', 'u1', 'r3', 'r4', 'r5a', 'r6', 'r8', 'r10', 'r11a'])
  as label;
select pg_temp.keep_generation('gen-' || label, pg_temp.m(label))
from pg_catalog.unnest(array['r1', 'r2', 'r7', 'u1', 'r3', 'r4', 'r5a', 'r6', 'r8', 'r10', 'r11a'])
  as label;
-- The release settlement's own transition into the sequence.
do $$
begin
  perform * from private.transition_candidate(
    (select candidacy_id from ts where slot = 11), 'in_sequence', 'system', null, null, null,
    null, 'campaign_membership', (select membership_id from ts where slot = 11), null, null,
    now(), null, null, '{}'::jsonb);
end
$$;
insert into tsnap values ('intake-before', pg_temp.sending_digest());

set local role provena_worker;
insert into tr select 'acc-r1-a', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r1'), pg_temp.kn('gen-r1')::integer, false, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r1-a2', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r1'), pg_temp.kn('gen-r1')::integer, false, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r7', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r7'), pg_temp.kn('gen-r7')::integer, true, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r2', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r2'), pg_temp.kn('gen-r2')::integer, true, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-u1', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('u1'), pg_temp.kn('gen-u1')::integer, true, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r11a', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r11a'), pg_temp.kn('gen-r11a')::integer, false, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r10', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r10'), pg_temp.kn('gen-r10')::integer, false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

insert into tsnap values ('intake-after', pg_temp.sending_digest());
select is((select digest from tsnap where label = 'intake-after'),
  (select digest from tsnap where label = 'intake-before'),
  'I4: accepting replies moves no enrollment, control, hold, suppression, provider control or execution');

select is(
  pg_temp.d('acc-r1-a') - 'classification_state',
  pg_catalog.jsonb_build_object('outcome', 'accepted', 'acknowledgement', 'stale_generation',
    'dispatch_generation', pg_temp.kn('gen-r1')),
  'I2: an unpublished generation is accepted by Triage but its acknowledgement is stale, and the generation is echoed');

select ok(
  (select reply.triage_accepted_at is not null and reply.triage_accept_actor = 'system'
     and reply.triage_acknowledgement_outcome = 'stale_generation'
     and reply.triage_acknowledged_attempt_at is not null
     and handoff.state = 'pending' and handoff.acknowledged_generation is null
   from app.replies as reply
   join app.reply_classification_handoffs as handoff on handoff.message_id = reply.message_id
   where reply.message_id = pg_temp.m('r1')),
  'I2: the stale acknowledgement is recorded on the reply and Sending''s handoff stays pending');

select is(pg_temp.dv('acc-r1-a2', 'outcome') || '/' || pg_temp.dv('acc-r1-a2', 'acknowledgement'),
  'already_accepted/stale_generation',
  'I1: redelivering the same unpublished generation accepts nothing twice');

select ok(
  (select candidacy.current_pipeline_state = 'replied' from app.candidacies as candidacy
   where candidacy.id = (select candidacy_id from ts where slot = 1))
  and (select pg_catalog.count(*) = 1 and pg_catalog.bool_and(from_state = 'published')
       from app.candidate_state_events
       where candidacy_id = (select candidacy_id from ts where slot = 1) and to_state = 'replied'),
  'I3: a published candidacy reaches replied exactly once across two deliveries');

select is(
  (select pg_catalog.count(*)::integer from app.candidate_state_events
   where source_type = 'reply' and source_id = pg_temp.m('r1')),
  1,
  'I3: the transition names the reply as its source');

select ok(
  (select classification_state = 'not_enabled' and classification_error_code is null
   from app.replies where message_id = pg_temp.m('r1'))
  and pg_temp.dv('acc-r1-a', 'classification_state') = 'not_enabled'
  and not exists(select 1 from app.reply_classification_jobs where message_id = pg_temp.m('r1'))
  and not exists(select 1 from app.outbox_events
    where aggregate_id = pg_temp.m('r1')
      and event_type = 'provena/triage-classification.run.requested.v1'),
  'I5: with the classifier gate off the reply is not_enabled and no job or event exists');

select ok(
  pg_temp.dv('acc-r7', 'classification_state') = 'awaiting_content'
  and not exists(select 1 from app.reply_classification_jobs where message_id = pg_temp.m('r7')),
  'I5: a reply without a body waits for content and no job exists');

select ok(
  (select classification_state = 'not_enabled' and classification_error_code = 'prompt_unavailable'
   from app.replies where message_id = pg_temp.m('r2'))
  and not exists(select 1 from app.reply_classification_jobs where message_id = pg_temp.m('r2')),
  'I5/R5: gate on with no active prompt is not_enabled with prompt_unavailable, and no job');

select ok(
  pg_temp.dv('acc-u1', 'outcome') = 'accepted'
  and pg_temp.dv('acc-u1', 'acknowledgement') = 'accepted'
  and (select classification_state = 'not_requested' from app.replies where message_id = pg_temp.m('u1'))
  and not exists(select 1 from app.candidate_state_events where source_id = pg_temp.m('u1'))
  and not exists(select 1 from app.reply_classification_jobs where message_id = pg_temp.m('u1'))
  and not exists(select 1 from app.outbox_events
    where aggregate_id = pg_temp.m('u1')
      and event_type = 'provena/triage-classification.run.requested.v1'),
  'I5: an unmatched reply is accepted with no transition, no job and no classification event');

select is(
  (select handoff.state || ':' || handoff.acknowledged_generation
   from app.reply_classification_handoffs as handoff where handoff.message_id = pg_temp.m('u1')),
  'accepted:' || pg_temp.kn('gen-u1'),
  'I2: a published generation is acknowledged exactly');

select ok(
  (select pg_catalog.count(*) = 1 and pg_catalog.bool_and(from_state = 'in_sequence')
   from app.candidate_state_events
   where candidacy_id = (select candidacy_id from ts where slot = 11) and to_state = 'replied'),
  'I3: an in-sequence candidacy reaches replied');

select ok(exists(
    select 1 from app.audit_events
    where action = 'triage.reply_accepted' and resource_type = 'reply'
      and resource_id = pg_temp.m('r1') and actor_kind = 'system'
      and after_json ->> 'acknowledgement' = 'stale_generation'
      and not (after_json::text like '%hear more%')),
  'acceptance is audited with its acknowledgement and without the body');

-- Publication, then redelivery of the same generation.
select pg_temp.publish(pg_temp.m('r1'));
set local role provena_worker;
insert into tr select 'acc-r1-b', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r1'), pg_temp.kn('gen-r1')::integer, false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select is(pg_temp.dv('acc-r1-b', 'outcome') || '/' || pg_temp.dv('acc-r1-b', 'acknowledgement'),
  'already_accepted/accepted',
  'I2: once published, redelivery acknowledges the handoff without accepting the reply again');

select ok(
  (select handoff.state = 'accepted' and handoff.acknowledged_generation = pg_temp.kn('gen-r1')
     and reply.triage_acknowledgement_outcome = 'accepted'
   from app.reply_classification_handoffs as handoff
   join app.replies as reply on reply.message_id = handoff.message_id
   where handoff.message_id = pg_temp.m('r1')),
  'I2: the handoff is accepted at that exact generation and the reply records it');

set local role provena_worker;
insert into tr select 'acc-r1-c', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r1'), pg_temp.kn('gen-r1')::integer, false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select is(pg_temp.dv('acc-r1-c', 'outcome') || '/' || pg_temp.dv('acc-r1-c', 'acknowledgement'),
  'already_accepted/already_accepted',
  'I1: a third delivery converges');

select is(
  (select pg_catalog.count(*)::integer from app.candidate_state_events
   where candidacy_id = (select candidacy_id from ts where slot = 1) and to_state = 'replied'),
  1,
  'I1: repeated deliveries never write a second transition');

-- An older, legitimately published generation delivered after a newer one.
select pg_temp.reply(9, 'r9b', 'Following up on my note.', false, now() - interval '150 minutes');
select pg_temp.keep_generation('gen1-r9b', pg_temp.m('r9b'));
select pg_temp.publish(pg_temp.m('r9b'), now() - interval '6 minutes');
insert into tr select 'recover-r9b', pg_catalog.jsonb_agg(to_jsonb(recovered))
from private.recover_reply_classification_handoffs(50, now()) as recovered;
select pg_temp.keep_generation('gen2-r9b', pg_temp.m('r9b'));
select pg_temp.publish(pg_temp.m('r9b'));
set local role provena_worker;
insert into tr select 'acc-r9b-new', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r9b'), pg_temp.kn('gen2-r9b')::integer, false, now(), pg_temp.tid(900)) as a;
insert into tr select 'acc-r9b-old', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r9b'), pg_temp.kn('gen1-r9b')::integer, false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select ok(pg_temp.kn('gen2-r9b') > pg_temp.kn('gen1-r9b'),
  'recovery minted a newer generation, so the older one is genuinely historical');

select is(pg_temp.dv('acc-r9b-new', 'outcome') || '/' || pg_temp.dv('acc-r9b-new', 'acknowledgement'),
  'accepted/accepted',
  'the newest published generation accepts and acknowledges');

select is(pg_temp.dv('acc-r9b-old', 'outcome') || '/' || pg_temp.dv('acc-r9b-old', 'acknowledgement'),
  'already_accepted/already_accepted',
  'I1: an older published generation arriving late converges on the accepted reply');

select is(
  (select acknowledged_generation from app.reply_classification_handoffs
   where message_id = pg_temp.m('r9b')),
  pg_temp.kn('gen2-r9b')::integer,
  'the late older generation does not rewrite the acknowledged one');

-- A second reply on a candidacy already replied.
set local role provena_worker;
select pg_temp.reply(11, 'r11b', 'One more thing.', false, now() - interval '1 hour');
set local role provena_migrator;
select pg_temp.publish(pg_temp.m('r11b'));
select pg_temp.keep_generation('gen-r11b', pg_temp.m('r11b'));
set local role provena_worker;
insert into tr select 'acc-r11b', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('r11b'), pg_temp.kn('gen-r11b')::integer, false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select is(pg_temp.dv('acc-r11b', 'outcome'), 'accepted',
  'I3: a second reply on a replied candidacy is still accepted');

select is(
  (select after_json ->> 'transitionOutcome' from app.audit_events
   where action = 'triage.reply_accepted' and resource_id = pg_temp.m('r11b')),
  'illegal_transition',
  'I3: the refused transition is recorded rather than raised');

select is(
  (select pg_catalog.count(*)::integer from app.candidate_state_events
   where candidacy_id = (select candidacy_id from ts where slot = 11) and to_state = 'replied'),
  1,
  'I3: the candidacy still has exactly one replied transition');

-- ---------------------------------------------------------------------------
-- Intake with an active prompt: the classification request
-- ---------------------------------------------------------------------------

update app.ai_prompt_versions set activated_at = now()
where capability = 'reply_classification' and version_number = 1;

set local role provena_worker;
insert into tr select 'acc-' || label, to_jsonb(a)
from pg_catalog.unnest(array['r3', 'r4', 'r5a', 'r6', 'r8']) as label
cross join lateral private.accept_reply_handoff(pg_temp.m(label),
  pg_temp.kn('gen-' || label)::integer, true, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

select pg_temp.keep('job-' || label, pg_temp.live_job(pg_temp.m(label)), null)
from pg_catalog.unnest(array['r3', 'r4', 'r5a', 'r6', 'r8']) as label;
select pg_temp.keep('ai-' || label,
  (select ai_run_id from app.reply_classification_jobs where id = pg_temp.k('job-' || label)), null)
from pg_catalog.unnest(array['r3', 'r4', 'r5a', 'r6', 'r8']) as label;

select is(pg_temp.dv('acc-r8', 'classification_state'), 'requested',
  'I5: gate on with an active prompt requests classification at intake');

select ok(
  (select job.attempt_number = 1 and job.trigger_kind = 'intake'
     and job.requested_by_member_id is null and job.status = 'pending'
     and job.completed_at is null and job.active_message_id = job.message_id
   from app.reply_classification_jobs as job where job.id = pg_temp.k('job-r8')),
  'I8: intake creates attempt one, live, requested by nobody');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where aggregate_id = pg_temp.m('r8')
     and event_type = 'provena/triage-classification.run.requested.v1'),
  1,
  'I5: exactly one classification event is appended');

select is(
  (select pg_catalog.array_agg(key order by key)
   from app.outbox_events as event_row
   cross join lateral pg_catalog.jsonb_object_keys(event_row.payload_json) as key
   where event_row.aggregate_id = pg_temp.m('r8')
     and event_row.event_type = 'provena/triage-classification.run.requested.v1'),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId',
    'recordId', 'roleId', 'schemaVersion'],
  'the event carries exactly the eight envelope identifiers and nothing else');

select ok(
  (select event_row.payload_json ->> 'recordId' = pg_temp.k('job-r8')::text
     and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
     and event_row.payload_json ->> 'candidacyId' = (select candidacy_id from ts where slot = 8)::text
     and run.workflow_outbox_event_id = event_row.id
     and run.job_type = 'classify-reply-v1' and run.status = 'pending'
     and run.subject_id = pg_temp.k('job-r8')
   from app.outbox_events as event_row
   join app.reply_classification_jobs as job on job.id = pg_temp.k('job-r8')
   join app.job_runs as run on run.id = job.job_run_id
   where event_row.aggregate_id = pg_temp.m('r8')
     and event_row.event_type = 'provena/triage-classification.run.requested.v1'),
  'the event names the job it asks for and the job run names the event that carries it');

select ok(
  (select run.input_manifest_json::text not like '%Tuesday%'
     and run.prompt_version_id = 'b7000000-0000-4000-8000-000000000001'
     and (select pg_catalog.count(*) from app.ai_run_sources as source
          where source.ai_run_id = run.id and source.source_id = pg_temp.m('r8')) = 1
   from app.ai_runs as run where run.id = pg_temp.k('ai-r8')),
  'the AI run pins the active prompt, lists its sources and carries no body');

-- The due list is what the content-arrived hook re-requests.
set local role provena_worker;
insert into tr select 'due-on', coalesce(pg_catalog.jsonb_agg(due.message_id), '[]')
from private.list_replies_due_for_classification(50, true) as due;
insert into tr select 'due-off', coalesce(pg_catalog.jsonb_agg(due.message_id), '[]')
from private.list_replies_due_for_classification(50, false) as due;
set local role provena_migrator;

select ok(
  pg_temp.d('due-on') ? pg_temp.m('r2')::text and pg_temp.d('due-on') ? pg_temp.m('r1')::text
  and not pg_temp.d('due-on') ? pg_temp.m('r7')::text
  and not pg_temp.d('due-on') ? pg_temp.m('u1')::text
  and not pg_temp.d('due-on') ? pg_temp.m('r8')::text,
  'with the gate on, not_enabled matched replies are due; unavailable, unmatched and live-job replies are not');

select ok(
  not pg_temp.d('due-off') ? pg_temp.m('r2')::text
  and not pg_temp.d('due-off') ? pg_temp.m('r1')::text,
  'with the gate off, a not_enabled reply is not due');

-- ---------------------------------------------------------------------------
-- I8: one live job, and the request refusals
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'req-inprogress', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r4'), true, pg_temp.tid(900)) as r;
insert into tr select 'req-revoked', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(13), pg_temp.tid(3), pg_temp.m('r2'), true, pg_temp.tid(900)) as r;
insert into tr select 'req-wrong-pair', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(2), pg_temp.m('r2'), true, pg_temp.tid(900)) as r;
insert into tr select 'req-unmatched', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('u1'), true, pg_temp.tid(900)) as r;
insert into tr select 'req-unavailable', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r7'), true, pg_temp.tid(900)) as r;
insert into tr select 'req-unknown', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(4242), true, pg_temp.tid(900)) as r;
insert into tr select 'req-r2', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r2'), true, pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'content-off', to_jsonb(r)
from private.request_reply_classification_for_content(pg_temp.m('r1'), false, pg_temp.tid(900)) as r;
insert into tr select 'content-on', to_jsonb(r)
from private.request_reply_classification_for_content(pg_temp.m('r1'), true, pg_temp.tid(900)) as r;
insert into tr select 'content-again', to_jsonb(r)
from private.request_reply_classification_for_content(pg_temp.m('r1'), true, pg_temp.tid(900)) as r;
set local role provena_migrator;

select is(pg_temp.dv('req-inprogress', 'outcome'), 'classification_in_progress',
  'I8: a request while a job is live is refused');
select is(pg_temp.dv('req-revoked', 'outcome'), 'actor_forbidden',
  'a revoked Member cannot request classification');
select is(pg_temp.dv('req-wrong-pair', 'outcome'), 'actor_forbidden',
  'a Member id paired with another identity cannot request classification');
select is(pg_temp.dv('req-unmatched', 'outcome'), 'reply_unmatched',
  'an unmatched reply cannot be classified');
select ok(pg_temp.dv('req-unavailable', 'outcome') = 'content_unavailable'
    and (select classification_state = 'awaiting_content' from app.replies where message_id = pg_temp.m('r7')),
  'a reply without a body is refused and left awaiting content');
select is(pg_temp.dv('req-unknown', 'outcome'), 'not_found',
  'an unknown reply is not found');

select ok(
  pg_temp.dv('req-r2', 'outcome') = 'requested'
  and (select job.trigger_kind = 'retry' and job.requested_by_member_id = pg_temp.tid(11)
         and job.attempt_number = 1
       from app.reply_classification_jobs as job
       where job.id = (pg_temp.dv('req-r2', 'job_id'))::uuid)
  and (select classification_state = 'requested' and classification_error_code is null
       from app.replies where message_id = pg_temp.m('r2')),
  'a Member retry after prompt_unavailable requests a job attributed to that Member and clears the code');

select is(pg_temp.dv('content-off', 'outcome'), 'not_enabled',
  'the content-arrived request honours the gate');
select ok(
  pg_temp.dv('content-on', 'outcome') = 'requested'
  and (select trigger_kind = 'content_arrived' and requested_by_member_id is null
       from app.reply_classification_jobs where id = (pg_temp.dv('content-on', 'job_id'))::uuid),
  'the content-arrived request creates a system job');
select is(pg_temp.dv('content-again', 'outcome'), 'classification_in_progress',
  'I8: a repeated content-arrived request converges on the live job');

select throws_ok(
  pg_catalog.format(
    'update app.reply_classification_jobs set trigger_kind = ''retry'' where id = %L',
    pg_temp.dv('content-on', 'job_id')),
  '23514',
  'new row for relation "reply_classification_jobs" violates check constraint "reply_classification_jobs_requester_check"',
  'R8: a retry job must name the Member who asked for it');

select throws_ok(
  pg_catalog.format($sql$
    with run as (
      insert into app.job_runs(job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
      select 'classify-reply-v1', 'interactive', 'reply_classification_job',
        '13500000-0000-4000-8000-000000004343', 'pending', 99, 'triage-direct-insert', '{}',
        '13500000-0000-4000-8000-000000000900', job_run.workflow_outbox_event_id
      from app.job_runs as job_run where job_run.subject_id = %L
      returning id),
    ai as (
      insert into app.ai_runs(capability, prompt_version_id, provider, model, idempotency_key,
        input_manifest_json)
      values ('reply_classification', 'b7000000-0000-4000-8000-000000000001', 'openai',
        'gpt-5.6-luna', 'triage-direct-insert', '{}')
      returning id)
    insert into app.reply_classification_jobs(message_id, attempt_number, job_run_id, ai_run_id, trigger_kind)
    select %L, 99, run.id, ai.id, 'intake' from run, ai$sql$,
    pg_temp.k('job-r8'), pg_temp.m('r8')),
  '23505',
  'duplicate key value violates unique constraint "reply_classification_jobs_one_active_key"',
  'I8: a second live job for one reply is refused by the database, not only by the command');

-- ---------------------------------------------------------------------------
-- I9: claim and lease fencing
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'claim-1', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r8')) as c;
insert into tr select 'claim-busy', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r8')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-1', 'outcome') = 'claimed'
  and pg_temp.dv('claim-1', 'claim_token') is not null
  and (pg_temp.dv('claim-1', 'lease_expires_at'))::timestamptz = pg_catalog.transaction_timestamp() + interval '120 seconds'
  and pg_temp.dv('claim-1', 'message_id') = pg_temp.m('r8')::text
  and pg_temp.dv('claim-1', 'ai_run_id') = pg_temp.k('ai-r8')::text,
  'I9: the claim returns a token and a 120-second lease on the database clock');

select is(
  (select pg_catalog.array_agg(key order by key)
   from pg_catalog.jsonb_object_keys(pg_temp.d('claim-1') -> 'input_json') as key),
  array['companyName', 'messages', 'roleTitle'],
  'B2: the classifier input carries only the Role, the Company and the thread');

select ok(
  (select pg_catalog.array_agg(key order by key)
   from pg_catalog.jsonb_object_keys(pg_temp.d('claim-1') -> 'input_json' -> 'messages' -> 0) as key)
    = array['body', 'direction', 'isLatestReply', 'occurredAt', 'senderKind']
  and (pg_temp.d('claim-1') -> 'input_json')::text not like '%@%',
  'each thread message carries exactly five keys and no address anywhere');

select ok(
  (select run.status = 'processing' and run.claim_token::text = pg_temp.dv('claim-1', 'claim_token')
     and job.status = 'processing'
   from app.reply_classification_jobs as job join app.job_runs as run on run.id = job.job_run_id
   where job.id = pg_temp.k('job-r8')),
  'the job run holds the token while processing');

select ok(
  pg_temp.dv('claim-busy', 'outcome') = 'busy'
  and pg_temp.dv('claim-busy', 'lease_expires_at') = pg_temp.dv('claim-1', 'lease_expires_at'),
  'I9: a second claim inside the lease is busy until the lease ends');

update app.job_runs set lease_expires_at = now() - interval '1 second'
where id = (select job_run_id from app.reply_classification_jobs where id = pg_temp.k('job-r8'));

set local role provena_worker;
insert into tr select 'claim-2', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r8')) as c;
insert into tr select 'complete-old-token', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r8'), pg_temp.k('ai-r8'),
  (pg_temp.dv('claim-1', 'claim_token'))::uuid, 'interested', 'Agrees to talk next week.', 10, 5, 0) as c;
insert into tr select 'fail-old-token', pg_catalog.jsonb_build_object('outcome', c.outcome)
from private.fail_reply_classification(pg_temp.k('job-r8'), pg_temp.k('ai-r8'),
  (pg_temp.dv('claim-1', 'claim_token'))::uuid, 'provider_timeout', true) as c;
insert into tr select 'complete-wrong-run', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r8'), pg_temp.tid(4343),
  (pg_temp.dv('claim-2', 'claim_token'))::uuid, 'interested', 'Agrees to talk next week.', 10, 5, 0) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-2', 'outcome') = 'claimed'
  and pg_temp.dv('claim-2', 'claim_token') <> pg_temp.dv('claim-1', 'claim_token')
  and (select run.execution_attempt_count = 2 from app.reply_classification_jobs as job
       join app.job_runs as run on run.id = job.job_run_id where job.id = pg_temp.k('job-r8')),
  'I9: an expired lease is reclaimed under a new token and counted');
select is(pg_temp.dv('complete-old-token', 'outcome'), 'stale',
  'I9: a completion under a superseded token is stale');
select is(pg_temp.d('complete-old-token') -> 'label_applied', 'null'::jsonb,
  'a refused completion reports no label decision');
select is(pg_temp.dv('fail-old-token', 'outcome'), 'stale',
  'I9: a failure under a superseded token is stale');
select is(pg_temp.dv('complete-wrong-run', 'outcome'), 'not_found',
  'a completion naming another AI run is not found');
select ok(
  (select job.status = 'processing' and reply.classification_state = 'requested'
     and reply.current_label is null
   from app.reply_classification_jobs as job join app.replies as reply on reply.message_id = job.message_id
   where job.id = pg_temp.k('job-r8')),
  'no stale write touched the job or the reply');

update app.job_runs set lease_expires_at = now() - interval '1 second'
where id = (select job_run_id from app.reply_classification_jobs where id = pg_temp.k('job-r8'));
select pg_temp.keep_thread('c8-before', pg_temp.conv(pg_temp.m('r8')));

set local role provena_worker;
insert into tr select 'complete-expired', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r8'), pg_temp.k('ai-r8'),
  (pg_temp.dv('claim-2', 'claim_token'))::uuid, 'interested', 'Agrees to talk next week.', 10, 5, 0) as c;
insert into tr select 'claim-3', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r8')) as c;
insert into tr select 'complete-ok', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r8'), pg_temp.k('ai-r8'),
  (pg_temp.dv('claim-3', 'claim_token'))::uuid, 'interested', 'Agrees to talk next week.', 120, 30, 4) as c;
insert into tr select 'complete-replay', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r8'), pg_temp.k('ai-r8'),
  (pg_temp.dv('claim-3', 'claim_token'))::uuid, 'interested', 'Agrees to talk next week.', 120, 30, 4) as c;
insert into tr select 'claim-after', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r8')) as c;
insert into tr select 'claim-unknown', to_jsonb(c) from private.claim_reply_classification(pg_temp.tid(4444)) as c;
set local role provena_web;
insert into tr select 'req-labelled', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r8'), true, pg_temp.tid(900)) as r;
set local role provena_migrator;

select is(pg_temp.dv('complete-expired', 'outcome'), 'recoverable',
  'I9: the current token with an expired lease is recoverable, not completed');
select is(pg_temp.d('complete-ok') - 'outcome', '{"label_applied": true}'::jsonb,
  'I7: with no Member label the model''s label is applied');
select ok(
  (select reply.current_label = 'interested' and reply.current_label_source = 'ai'
     and reply.predicted_label = 'interested' and reply.classification_state = 'labelled'
     and reply.classification_rationale = 'Agrees to talk next week.'
     and reply.classifier_ai_run_id = pg_temp.k('ai-r8')
   from app.replies as reply where reply.message_id = pg_temp.m('r8')),
  'the reply carries the label, its source, the prediction and the rationale');
select ok(
  (select conversation.current_label = 'interested'
     and conversation.triage_lock_version = pg_temp.kn('c8-before')
   from app.conversations as conversation where conversation.id = pg_temp.conv(pg_temp.m('r8'))),
  'the latest reply''s label reaches the thread without bumping its version');
select ok(
  (select run.status = 'succeeded' and run.total_token_count = 150 and run.cost_minor = 4
     and run.output_json = '{"label":"interested","rationale":"Agrees to talk next week."}'::jsonb
   from app.ai_runs as run where run.id = pg_temp.k('ai-r8'))
  and (select job_run.status = 'succeeded' and job_run.claim_token is null
         and job_run.lease_expires_at is null and job.status = 'succeeded'
         and job.active_message_id is null
       from app.reply_classification_jobs as job join app.job_runs as job_run on job_run.id = job.job_run_id
       where job.id = pg_temp.k('job-r8')),
  'completion settles the AI run, releases the token and frees the one-live-job slot');
select ok(
  (select pg_catalog.count(*) = 1 from app.reply_label_events
   where reply_message_id = pg_temp.m('r8') and source = 'ai' and to_label = 'interested'
     and ai_run_id = pg_temp.k('ai-r8'))
  and exists(select 1 from app.audit_events
    where action = 'triage.reply_classified' and resource_id = pg_temp.m('r8')
      and not (after_json ? 'rationale') and after_json::text not like '%next week%'),
  'the model''s label is an event, and the audit carries no rationale');
select is(pg_temp.dv('complete-replay', 'outcome'), 'replayed',
  'I9: a completion after success replays');
select is(pg_temp.dv('claim-after', 'outcome'), 'stale',
  'I9: claiming a finished job is stale');
select is(pg_temp.dv('claim-unknown', 'outcome'), 'not_found',
  'I9: an unknown job is not found');
select is(pg_temp.dv('req-labelled', 'outcome'), 'already_labelled',
  'I8: a reply the model labelled is not requested again');

select throws_ok(
  pg_catalog.format($sql$select * from private.complete_reply_classification(%L, %L, %L,
    'interested', '  Padded   rationale ', 1, 1, 0)$sql$,
    pg_temp.k('job-r8'), pg_temp.k('ai-r8'), pg_temp.dv('claim-3', 'claim_token')),
  '22023', null,
  'I6: a rationale with surrounding spaces is refused as invalid worker input');
select throws_ok(
  pg_catalog.format($sql$select * from private.complete_reply_classification(%L, %L, %L,
    'interested', 'Fine.', -1, 1, 0)$sql$,
    pg_temp.k('job-r8'), pg_temp.k('ai-r8'), pg_temp.dv('claim-3', 'claim_token')),
  '22023', null,
  'negative token counts are refused as invalid worker input');
-- The worker normalises with the domain's rule, which keeps U+0085; the
-- database checks the text as stored rather than normalising it again.
set local role provena_worker;
insert into tr select 'claim-r4', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r4')) as c;
insert into tr select 'complete-r4-nel', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r4'), pg_temp.k('ai-r4'),
  (pg_temp.dv('claim-r4', 'claim_token'))::uuid, 'interested',
  'Asks for more' || pg_catalog.chr(133) || 'detail.', 1, 1, 0) as c;
set local role provena_migrator;
select ok(
  pg_temp.dv('complete-r4-nel', 'outcome') = 'completed'
  and (select classification_rationale = 'Asks for more' || pg_catalog.chr(133) || 'detail.'
       from app.replies where message_id = pg_temp.m('r4')),
  'I6: a rationale holding U+0085 completes and is stored exactly as the worker sent it');
select throws_ok(
  pg_catalog.format('update app.replies set classification_rationale = %L where message_id = %L',
    pg_catalog.repeat('a', 201), pg_temp.m('r8')),
  '23514',
  'new row for relation "replies" violates check constraint "replies_classification_rationale_check"',
  'I6: the database refuses a rationale over 200 characters');

-- ---------------------------------------------------------------------------
-- I7: the model never overwrites a Member label
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c3', pg_temp.conv(pg_temp.m('r3')));
set local role provena_web;
insert into tr select 'relabel-r3', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c3'),
  pg_temp.kn('c3'), pg_temp.tid(5001), pg_temp.tid(900), 'not_interested') as r;
set local role provena_worker;
insert into tr select 'claim-r3', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r3')) as c;
insert into tr select 'complete-r3', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r3'), pg_temp.k('ai-r3'),
  (pg_temp.dv('claim-r3', 'claim_token'))::uuid, 'other', 'Says the timing is not right.', 1, 1, 0) as c;
set local role provena_web;
insert into tr select 'req-member-label', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r3'), true, pg_temp.tid(900)) as r;
set local role provena_migrator;

select is(pg_temp.d('complete-r3') ->> 'label_applied', 'false',
  'I7: a completion after a Member relabel reports the label as not applied');
select ok(
  (select reply.current_label = 'not_interested' and reply.current_label_source = 'member'
     and reply.predicted_label = 'other' and reply.classification_state = 'labelled'
   from app.replies as reply where reply.message_id = pg_temp.m('r3'))
  and (select current_label = 'not_interested' from app.conversations where id = pg_temp.k('c3')),
  'I7: the Member label stands on the reply and the thread; the prediction is kept beside it');
select is(
  (select pg_catalog.string_agg(source || ':' || coalesce(from_label::text, '-') || '>' || to_label::text,
     ',' order by source)
   from app.reply_label_events where reply_message_id = pg_temp.m('r3')),
  'ai:not_interested>other,member:->not_interested',
  'I7: both the correction and the kept prediction are recorded as events');
select is(pg_temp.dv('req-member-label', 'outcome'), 'label_set_by_member',
  'I8: a reply a Member labelled is never sent back to the model');

-- A completion for a reply that is no longer the thread's latest.
set local role provena_worker;
select pg_temp.reply(5, 'r5b', 'Also, is it remote?', false, now() - interval '1 hour');
insert into tr select 'claim-r5a', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r5a')) as c;
insert into tr select 'complete-r5a', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r5a'), pg_temp.k('ai-r5a'),
  (pg_temp.dv('claim-r5a', 'claim_token'))::uuid, 'interested', 'Asks who the client is.', 1, 1, 0) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('complete-r5a', 'label_applied') = 'true'
  and (select current_label = 'interested' and current_label_source = 'ai'
       from app.replies where message_id = pg_temp.m('r5a'))
  and (select current_label is null from app.conversations where id = pg_temp.conv(pg_temp.m('r5a'))),
  'I7: labelling an older reply leaves the thread label to the latest reply');

-- ---------------------------------------------------------------------------
-- Failure and dead-letter
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'claim-r6-a', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r6')) as c;
insert into tr select 'fail-r6-retryable', pg_catalog.jsonb_build_object('outcome', c.outcome)
from private.fail_reply_classification(pg_temp.k('job-r6'), pg_temp.k('ai-r6'),
  (pg_temp.dv('claim-r6-a', 'claim_token'))::uuid, 'provider_rate_limited', true) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('fail-r6-retryable', 'outcome') = 'failed'
  and (select run.status = 'pending' and run.claim_token is null and run.completed_at is null
         and run.error_code = 'provider_rate_limited' and job.status = 'pending'
         and job.active_message_id = job.message_id
       from app.reply_classification_jobs as job join app.job_runs as run on run.id = job.job_run_id
       where job.id = pg_temp.k('job-r6'))
  and (select classification_state = 'requested' from app.replies where message_id = pg_temp.m('r6')),
  'a retryable failure returns the job to pending, still live, and leaves the reply requested');

set local role provena_worker;
insert into tr select 'claim-r6-b', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r6')) as c;
insert into tr select 'fail-r6-terminal', pg_catalog.jsonb_build_object('outcome', c.outcome)
from private.fail_reply_classification(pg_temp.k('job-r6'), pg_temp.k('ai-r6'),
  (pg_temp.dv('claim-r6-b', 'claim_token'))::uuid, 'provider_timeout', false) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('fail-r6-terminal', 'outcome') = 'failed'
  and (select classification_state = 'failed' and classification_error_code = 'provider_timeout'
       from app.replies where message_id = pg_temp.m('r6'))
  and (select run.status = 'failed' and run.completed_at is not null and run.claim_token is null
         and job.status = 'failed' and job.active_message_id is null
       from app.reply_classification_jobs as job join app.job_runs as run on run.id = job.job_run_id
       where job.id = pg_temp.k('job-r6')),
  'a terminal failure ends the job and names the code on the reply');
select throws_ok(
  pg_catalog.format($sql$select * from private.fail_reply_classification(%L, %L, %L,
    'not_a_code', false)$sql$, pg_temp.k('job-r6'), pg_temp.k('ai-r6'), pg_temp.tid(4545)),
  '22023', null, 'an unknown failure code is invalid worker input');
select throws_ok(
  pg_catalog.format($sql$select * from private.fail_reply_classification(%L, %L, %L,
    'workflow_retries_exhausted', false)$sql$, pg_temp.k('job-r6'), pg_temp.k('ai-r6'), pg_temp.tid(4545)),
  '22023', null, 'exhausted retries belong to dead-letter, not to fail');

set local role provena_web;
insert into tr select 'req-r6-retry', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r6'), true, pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'claim-r6-2', to_jsonb(c)
from private.claim_reply_classification((pg_temp.dv('req-r6-retry', 'job_id'))::uuid) as c;
insert into tr select 'dead-r6-busy', to_jsonb(c)
from private.dead_letter_reply_classification((pg_temp.dv('req-r6-retry', 'job_id'))::uuid) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('req-r6-retry', 'outcome') = 'requested'
  and pg_temp.dv('req-r6-retry', 'attempt_number') = '2',
  'I8: after a terminal failure a retry is attempt two');
select ok(
  pg_temp.dv('dead-r6-busy', 'outcome') = 'busy'
  and pg_temp.dv('dead-r6-busy', 'retry_at') = pg_temp.dv('claim-r6-2', 'lease_expires_at'),
  'dead-letter waits for a live lease');

update app.job_runs set lease_expires_at = now() - interval '1 second'
where id = (select job_run_id from app.reply_classification_jobs
  where id = (pg_temp.dv('req-r6-retry', 'job_id'))::uuid);
set local role provena_worker;
insert into tr select 'dead-r6', to_jsonb(c)
from private.dead_letter_reply_classification((pg_temp.dv('req-r6-retry', 'job_id'))::uuid) as c;
insert into tr select 'dead-r6-replay', to_jsonb(c)
from private.dead_letter_reply_classification((pg_temp.dv('req-r6-retry', 'job_id'))::uuid) as c;
insert into tr select 'dead-unknown', to_jsonb(c)
from private.dead_letter_reply_classification(pg_temp.tid(4646)) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('dead-r6', 'outcome') = 'dead_lettered'
  and (select classification_state = 'failed' and classification_error_code = 'workflow_retries_exhausted'
       from app.replies where message_id = pg_temp.m('r6'))
  and (select run.status = 'dead_lettered' and run.error_code = 'workflow_retries_exhausted'
         and run.claim_token is null and ai.status = 'dead_lettered' and job.status = 'dead_lettered'
       from app.reply_classification_jobs as job
       join app.job_runs as run on run.id = job.job_run_id
       join app.ai_runs as ai on ai.id = job.ai_run_id
       where job.id = (pg_temp.dv('req-r6-retry', 'job_id'))::uuid),
  'dead-letter ends the job, the run and the AI run and names exhausted retries on the reply');
select is(pg_temp.dv('dead-r6-replay', 'outcome'), 'replayed', 'a second dead-letter replays');
select is(pg_temp.dv('dead-unknown', 'outcome'), 'not_found', 'dead-letter of an unknown job is not found');

-- Two more Member requests, each ending terminally, make three.
do $$
declare
  requested record;
  claimed record;
begin
  for attempt in 1..2 loop
    set local role provena_web;
    select * into requested from private.request_reply_classification(
      pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r6'), true, pg_temp.tid(900));
    set local role provena_worker;
    select * into claimed from private.claim_reply_classification(requested.job_id);
    perform * from private.fail_reply_classification(requested.job_id, requested.ai_run_id,
      claimed.claim_token, 'provider_timeout', false);
    set local role provena_migrator;
  end loop;
end
$$;
set local role provena_web;
insert into tr select 'req-r6-limit', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(12), pg_temp.tid(2), pg_temp.m('r6'), true, pg_temp.tid(900)) as r;
set local role provena_worker;
insert into tr select 'content-r6-after-limit', to_jsonb(r)
from private.request_reply_classification_for_content(pg_temp.m('r6'), true, pg_temp.tid(900)) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('req-r6-limit', 'outcome') = 'retry_limit_reached'
  and (select pg_catalog.count(*) = 3 from app.reply_classification_jobs
       where message_id = pg_temp.m('r6') and trigger_kind = 'retry')
  and pg_temp.d('req-r6-limit') ->> 'job_id' is null,
  'a reply takes at most three Member-requested classifications, whoever asks');
select is(pg_temp.dv('content-r6-after-limit', 'outcome'), 'requested',
  'the cap bounds Member requests only; arriving content still requests');

select throws_ok(
  pg_catalog.format('update app.job_runs set status = ''processing'' where id = %L',
    (select job_run_id from app.reply_classification_jobs
     where id = (pg_temp.dv('content-on', 'job_id'))::uuid)),
  '23514',
  'new row for relation "job_runs" violates check constraint "job_runs_reply_classification_shape_check"',
  'a classification run cannot be processing without its claim token');

-- ---------------------------------------------------------------------------
-- Thread commands: open
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c5', pg_temp.conv(pg_temp.m('r5a')));
set local role provena_web;
insert into tr select 'open-1', to_jsonb(o)
from private.open_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c5'), pg_temp.tid(900)) as o;
insert into tr select 'open-2', to_jsonb(o)
from private.open_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c5'), pg_temp.tid(900)) as o;
insert into tr select 'open-revoked', to_jsonb(o)
from private.open_triage_thread(pg_temp.tid(13), pg_temp.tid(3), pg_temp.k('c5'), pg_temp.tid(900)) as o;
insert into tr select 'open-not-thread', to_jsonb(o)
from private.open_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.d('ensure16') ->> 'conversation_id')::uuid, pg_temp.tid(900)) as o;
set local role provena_migrator;

select is(pg_temp.d('open-1'), '{"outcome": "opened", "triage_state": "open"}'::jsonb,
  'opening an unread thread opens it');
select ok(
  (select triage_state = 'open' and first_opened_by_member_id = pg_temp.tid(11)
     and first_opened_at is not null and triage_lock_version = pg_temp.kn('c5')
   from app.conversations where id = pg_temp.k('c5')),
  'the first opener is recorded once and opening is not a versioned decision');
select is(
  (select pg_catalog.string_agg(reply.triage_status, ',')
   from app.replies as reply join app.messages as message on message.id = reply.message_id
   where message.conversation_id = pg_temp.k('c5')),
  'open,open',
  'every unread reply on the thread is marked open');
select is(pg_temp.dv('open-2', 'outcome'), 'already_open',
  'a second opener finds the thread already open and does not become the first opener');
select is(pg_temp.dv('open-revoked', 'outcome'), 'actor_forbidden',
  'a revoked Member cannot open a thread');
select is(pg_temp.dv('open-not-thread', 'outcome'), 'not_found',
  'R3: a conversation with no reply is not a thread to open');

-- ---------------------------------------------------------------------------
-- Thread commands: relabel
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c9', pg_temp.conv(pg_temp.m('r9')));
select pg_temp.keep_thread('c7', pg_temp.conv(pg_temp.m('r7')));
select pg_temp.keep_thread('cu1', pg_temp.conv(pg_temp.m('u1')));
set local role provena_web;
insert into tr select 'rl-1', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5101), pg_temp.tid(900), 'interested') as r;
insert into tr select 'rl-stale', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5102), pg_temp.tid(900), 'other') as r;
insert into tr select 'rl-replay', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5101), pg_temp.tid(900), 'interested') as r;
insert into tr select 'rl-key-other-member', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5101), pg_temp.tid(900), 'interested') as r;
insert into tr select 'rl-key-reuse', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5101), pg_temp.tid(900), 'other') as r;
insert into tr select 'rl-unchanged', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  (pg_temp.dv('rl-1', 'triage_lock_version'))::bigint, pg_temp.tid(5103), pg_temp.tid(900), 'interested') as r;
insert into tr select 'rl-unmatched', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1'),
  pg_temp.kn('cu1'), pg_temp.tid(5104), pg_temp.tid(900), 'other') as r;
insert into tr select 'rl-unavailable', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c7'),
  pg_temp.kn('c7'), pg_temp.tid(5105), pg_temp.tid(900), 'interested') as r;
insert into tr select 'rl-revoked', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(13), pg_temp.tid(3), pg_temp.k('c9'),
  pg_temp.kn('c9'), pg_temp.tid(5106), pg_temp.tid(900), 'other') as r;
insert into tr select 'rl-not-thread', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.d('ensure16') ->> 'conversation_id')::uuid, 0, pg_temp.tid(5107), pg_temp.tid(900), 'other') as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rl-1', 'outcome') = 'relabelled'
  and (pg_temp.dv('rl-1', 'triage_lock_version'))::bigint = pg_temp.kn('c9') + 1
  and pg_temp.dv('rl-1', 'label_event_id') is not null
  and pg_temp.dv('rl-1', 'was_replayed') = 'false',
  'a relabel at the current version succeeds and bumps the version once');
select ok(
  (select event.source = 'member' and event.member_id = pg_temp.tid(11)
     and event.to_label = 'interested' and event.reply_message_id = pg_temp.m('r9b')
   from app.reply_label_events as event where event.id = (pg_temp.dv('rl-1', 'label_event_id'))::uuid),
  'the correction is a Member label event on the thread''s latest reply');
select ok(
  (select feedback.kind = 'reply_label_correction' and feedback.source_type = 'reply_label_event'
     and feedback.reason_code = 'interested' and feedback.reason_text is null
     and feedback.actor_member_id = pg_temp.tid(11)
     and feedback.candidacy_id = (select candidacy_id from ts where slot = 9)
     and feedback.structured_feedback_json ->> 'toLabel' = 'interested'
   from app.feedback_events as feedback
   where feedback.source_id = (pg_temp.dv('rl-1', 'label_event_id'))::uuid),
  'the correction is Feedback Event evidence tied to the label event');
select ok(
  (select conversation.current_label = 'interested'
     and conversation.triage_last_actor_member_id = pg_temp.tid(11)
   from app.conversations as conversation where conversation.id = pg_temp.k('c9'))
  and (select current_label_source = 'member' from app.replies where message_id = pg_temp.m('r9b')),
  'the thread takes the label and names its last actor');
select ok(
  pg_temp.dv('rl-stale', 'outcome') = 'triage_conflict'
  and pg_temp.dv('rl-stale', 'last_actor_display_name') = 'Triage synthetic CPL'
  and pg_temp.dv('rl-stale', 'triage_lock_version') = pg_temp.dv('rl-1', 'triage_lock_version'),
  'a stale version conflicts and names the Member who changed the thread');
select ok(
  pg_temp.dv('rl-replay', 'outcome') = 'relabelled'
  and pg_temp.dv('rl-replay', 'was_replayed') = 'true'
  and pg_temp.dv('rl-replay', 'label_event_id') = pg_temp.dv('rl-1', 'label_event_id')
  and pg_temp.dv('rl-replay', 'triage_lock_version') = pg_temp.dv('rl-1', 'triage_lock_version'),
  'a lost-response retry replays the stored result before the version check');
select is(pg_temp.dv('rl-key-reuse', 'outcome'), 'idempotency_conflict',
  'one idempotency key cannot carry a different label');
select ok(
  pg_temp.dv('rl-key-other-member', 'outcome') = 'idempotency_conflict'
  and pg_temp.dv('rl-key-other-member', 'was_replayed') = 'false',
  'another Member presenting the same key and label conflicts rather than replaying someone else''s result');
select is(pg_temp.dv('rl-unchanged', 'outcome'), 'label_unchanged',
  'relabelling to the current label changes nothing');
select is(
  (select pg_catalog.count(*)::integer from app.reply_label_events
   where reply_message_id = pg_temp.m('r9b') and source = 'member'),
  1,
  'replays, conflicts and no-ops wrote no second event');
select is(pg_temp.dv('rl-unmatched', 'outcome'), 'thread_unmatched',
  'an unmatched thread cannot be labelled');
select is(pg_temp.dv('rl-unavailable', 'outcome'), 'awaiting_content',
  'a thread whose latest reply has no body cannot be labelled');
select is(pg_temp.dv('rl-revoked', 'outcome'), 'actor_forbidden',
  'a revoked Member cannot relabel');
select is(pg_temp.dv('rl-not-thread', 'outcome'), 'not_found',
  'a conversation with no reply cannot be relabelled');

-- ---------------------------------------------------------------------------
-- Thread commands: annotate
-- ---------------------------------------------------------------------------

select pg_temp.keep('ai-event-r8',
  (select id from app.reply_label_events where reply_message_id = pg_temp.m('r8') and source = 'ai'), null);
set local role provena_web;
insert into tr select 'an-1', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, ' Clearly asks for a call. ', pg_temp.tid(900)) as a;
insert into tr select 'an-replay', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, 'Clearly asks for a call.', pg_temp.tid(900)) as a;
insert into tr select 'an-different', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, 'Different words.', pg_temp.tid(900)) as a;
insert into tr select 'an-other-member', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(12), pg_temp.tid(2),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, 'Not mine to explain.', pg_temp.tid(900)) as a;
insert into tr select 'an-ai-event', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('ai-event-r8'), 'The model was right.', pg_temp.tid(900)) as a;
insert into tr select 'an-blank', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, '   ', pg_temp.tid(900)) as a;
insert into tr select 'an-missing', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4747), 'Nothing here.', pg_temp.tid(900)) as a;
set local role provena_migrator;

select ok(
  pg_temp.dv('an-1', 'outcome') = 'annotated' and pg_temp.dv('an-1', 'was_replayed') = 'false'
  and (select note.note = 'Clearly asks for a call.' and note.member_id = pg_temp.tid(11)
         and note.feedback_event_id = feedback.id
       from app.reply_label_event_notes as note
       join app.feedback_events as feedback
         on feedback.source_type = 'reply_label_event' and feedback.source_id = note.reply_label_event_id
       where note.id = (pg_temp.dv('an-1', 'note_id'))::uuid),
  'R1: a Member annotates their own correction, trimmed, linked to its Feedback Event');
select ok(
  pg_temp.dv('an-replay', 'outcome') = 'annotated' and pg_temp.dv('an-replay', 'was_replayed') = 'true'
  and pg_temp.dv('an-replay', 'note_id') = pg_temp.dv('an-1', 'note_id'),
  'the same note replays');
select is(pg_temp.dv('an-different', 'outcome'), 'already_annotated',
  'a correction carries one note');
select is(pg_temp.dv('an-other-member', 'outcome'), 'not_your_correction',
  'another Member cannot annotate the correction');
select is(pg_temp.dv('an-ai-event', 'outcome'), 'not_your_correction',
  'a model label event cannot be annotated');
select is(pg_temp.dv('an-blank', 'outcome'), 'invalid_request', 'a blank note is invalid');
select is(pg_temp.dv('an-missing', 'outcome'), 'not_found', 'an unknown label event is not found');
select ok(
  (select feedback.reason_text is null from app.feedback_events as feedback
   where feedback.source_id = (pg_temp.dv('rl-1', 'label_event_id'))::uuid)
  and (select event.reason is null from app.reply_label_events as event
       where event.id = (pg_temp.dv('rl-1', 'label_event_id'))::uuid),
  'the note is appended beside the correction, never written into it');

select throws_ok(
  pg_catalog.format($sql$insert into app.reply_label_event_notes(
      reply_label_event_id, feedback_event_id, member_id, note)
    values (%L, %L, %L, 'Borrowed correction.')$sql$,
    pg_temp.dv('relabel-r3', 'label_event_id'),
    (select id from app.feedback_events where source_id = (pg_temp.dv('relabel-r3', 'label_event_id'))::uuid),
    pg_temp.tid(12)),
  '23503', null,
  'R1: the composite key refuses a note from anyone but the correcting Member');
select throws_ok(
  pg_catalog.format('update app.reply_label_event_notes set note = ''Rewritten.'' where id = %L',
    pg_temp.dv('an-1', 'note_id')),
  '55000', null, 'a note is immutable');

-- ---------------------------------------------------------------------------
-- Thread commands: tag
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'tag-1', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  (pg_temp.dv('rl-1', 'triage_lock_version'))::bigint, pg_temp.tid(5201), pg_temp.tid(900),
  'referral', '  Suggests a colleague.  ', null) as t;
insert into tr select 'tag-2', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  (pg_temp.dv('tag-1', 'triage_lock_version'))::bigint, pg_temp.tid(5202), pg_temp.tid(900),
  'alternate_email', null, ' Other.Address@Example.test ') as t;
insert into tr select 'tag-key-other-member', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c9'),
  (pg_temp.dv('rl-1', 'triage_lock_version'))::bigint, pg_temp.tid(5201), pg_temp.tid(900),
  'referral', '  Suggests a colleague.  ', null) as t;
insert into tr select 'tag-legacy', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  (pg_temp.dv('tag-2', 'triage_lock_version'))::bigint, pg_temp.tid(5203), pg_temp.tid(900),
  'out_of_office', null, null) as t;
insert into tr select 'tag-address-mismatch', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  (pg_temp.dv('tag-2', 'triage_lock_version'))::bigint, pg_temp.tid(5204), pg_temp.tid(900),
  'referral', null, 'someone@example.test') as t;
insert into tr select 'tag-stale', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c9'),
  (pg_temp.dv('tag-1', 'triage_lock_version'))::bigint, pg_temp.tid(5205), pg_temp.tid(900),
  'other', null, null) as t;
insert into tr select 'tag-unmatched', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1'),
  pg_temp.kn('cu1'), pg_temp.tid(5206), pg_temp.tid(900), 'machine_reply', null, null) as t;
set local role provena_migrator;

select ok(
  pg_temp.dv('tag-1', 'outcome') = 'tagged'
  and (pg_temp.dv('tag-1', 'triage_lock_version'))::bigint = (pg_temp.dv('rl-1', 'triage_lock_version'))::bigint + 1
  and pg_temp.dv('tag-2', 'outcome') = 'tagged',
  'tagging succeeds at the current version and bumps it');
select is(
  (select pg_catalog.string_agg(edge.type || ':' || coalesce(edge.details_json ->> 'detail', '-')
     || ':' || coalesce(edge.details_json ->> 'alternateAddress', '-'), ',' order by edge.created_at, edge.type desc)
   from app.triage_edge_cases as edge where edge.reply_message_id = pg_temp.m('r9b')),
  'referral:Suggests a colleague.:-,alternate_email:-:other.address@example.test',
  'each tag appends a row; detail is trimmed and the address normalised');
select ok(
  (select pg_catalog.bool_and(edge.assigned_member_id = pg_temp.tid(11) and edge.status = 'open'
     and edge.candidacy_id = (select candidacy_id from ts where slot = 9))
   from app.triage_edge_cases as edge where edge.reply_message_id = pg_temp.m('r9b')),
  'tags name the tagging Member and the candidacy');
select is(pg_temp.dv('tag-key-other-member', 'outcome'), 'idempotency_conflict',
  'a tag key replays only for the Member who used it');
select is(pg_temp.dv('tag-legacy', 'outcome'), 'invalid_tag',
  'a legacy edge-case type is not a tag a Member can set');
select is(pg_temp.dv('tag-address-mismatch', 'outcome'), 'invalid_request',
  'an address is only accepted on an alternate-email tag');
select ok(pg_temp.dv('tag-stale', 'outcome') = 'triage_conflict'
    and pg_temp.dv('tag-stale', 'last_actor_display_name') = 'Triage synthetic CPL',
  'a stale tag conflicts and names the last actor');
select ok(
  pg_temp.dv('tag-unmatched', 'outcome') = 'thread_unmatched'
  and not exists(select 1 from app.triage_edge_cases as edge
    where edge.reply_message_id = pg_temp.m('u1')),
  'an unmatched thread cannot be tagged and nothing is written');
select throws_ok(
  pg_catalog.format('update app.triage_edge_cases set type = ''other'' where id = %L',
    pg_temp.dv('tag-1', 'edge_case_id')),
  '55000', null, 'a tag is append-only: it cannot be rewritten');
select throws_ok(
  pg_catalog.format('delete from app.triage_edge_cases where id = %L', pg_temp.dv('tag-1', 'edge_case_id')),
  '55000', null, 'a tag is append-only: it cannot be deleted');

-- ---------------------------------------------------------------------------
-- AD7/R9: reopening a handled thread
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c10', pg_temp.conv(pg_temp.m('r10')));
set local role provena_web;
insert into tr select 'rl-10', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c10'),
  pg_temp.kn('c10'), pg_temp.tid(5301), pg_temp.tid(900), 'not_interested') as r;
set local role provena_migrator;
-- Migration 1 has no Decline command; this is its closing write.
update app.conversations
set triage_state = 'handled', handled_at = now() - interval '30 minutes',
  handled_by_member_id = pg_temp.tid(11), close_outcome = 'declined'
where id = pg_temp.k('c10');
set local role provena_web;
insert into tr select 'rl-10-handled', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c10'),
  (pg_temp.dv('rl-10', 'triage_lock_version'))::bigint, pg_temp.tid(5302), pg_temp.tid(900), 'interested') as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rl-10-handled', 'outcome') = 'relabelled'
  and (select triage_state = 'handled' and current_label = 'interested'
       from app.conversations where id = pg_temp.k('c10')),
  'relabelling a handled thread does not reopen it');

set local role provena_worker;
select pg_temp.reply(10, 'r10b', 'Actually, I changed my mind.', false, now() - interval '1 hour');
set local role provena_migrator;

select ok(
  (select conversation.triage_state = 'unread' and conversation.reopened_at is not null
     and conversation.reopened_from_outcome = 'declined' and conversation.close_outcome = 'declined'
     and conversation.handled_at is not null and conversation.handled_by_member_id = pg_temp.tid(11)
   from app.conversations as conversation where conversation.id = pg_temp.k('c10')),
  'AD7: a new reply reopens a handled thread and keeps its closing facts for the banner');
select ok(
  (select conversation.triage_lock_version = (pg_temp.dv('rl-10-handled', 'triage_lock_version'))::bigint + 1
     and conversation.triage_last_actor_member_id is null and conversation.current_label is null
     and conversation.last_inbound_at = (select received_at from app.replies where message_id = pg_temp.m('r10b'))
   from app.conversations as conversation where conversation.id = pg_temp.k('c10')),
  'R9/T32: the reopen bumps the version, clears the last actor, and moves the thread to Other until relabelled');

set local role provena_web;
insert into tr select 'rl-10b', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c10'),
  (pg_temp.dv('rl-10-handled', 'triage_lock_version'))::bigint, pg_temp.tid(5303), pg_temp.tid(900), 'other') as r;
set local role provena_migrator;
select is(pg_temp.dv('rl-10b', 'outcome'), 'triage_conflict',
  'T32: a decision composed before the new reply conflicts');
select pg_temp.keep_thread('c10-reopened', pg_temp.k('c10'));
set local role provena_web;
insert into tr select 'rl-10c', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c10'),
  pg_temp.kn('c10-reopened'), pg_temp.tid(5304), pg_temp.tid(900), 'not_interested') as r;
set local role provena_worker;
select pg_temp.reply(10, 'r10c', 'Late delivery of an old message.', false, now() - interval '5 hours');
set local role provena_migrator;

select ok(
  pg_temp.dv('rl-10c', 'outcome') = 'relabelled'
  and (select current_label = 'not_interested' and triage_state = 'unread'
         and last_inbound_at = (select received_at from app.replies where message_id = pg_temp.m('r10b'))
       from app.conversations where id = pg_temp.k('c10')),
  'R9: a late reply received before the latest does not clear the label or move the last inbound time');

-- ---------------------------------------------------------------------------
-- R2/X7: Sending's thread binding folds duplicate Triage threads
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'ensure12', to_jsonb(made)
from private.ensure_enrollment_conversation((select enrollment_id from ts where slot = 12), pg_temp.tid(900)) as made;
select pg_temp.reply(12, 'r12a', 'First note on the canonical thread.', false, now() - interval '3 hours');
insert into tr select 'bind12-t', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(
  (pg_temp.d('ensure12') ->> 'conversation_id')::uuid, 'triage-thread-12', pg_temp.tid(30)) as b;
insert into tr select 'ensure13', to_jsonb(made)
from private.ensure_enrollment_conversation((select enrollment_id from ts where slot = 13), pg_temp.tid(900)) as made;
insert into tr select 'bind13-t', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(
  (pg_temp.d('ensure13') ->> 'conversation_id')::uuid, 'triage-thread-13', pg_temp.tid(30)) as b;
set local role provena_migrator;

-- A same-owner provisional duplicate, built as suite 49 builds it.
insert into app.conversations(id, company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, status)
select pg_temp.tid(612 + slot.n), conversation.company_id, conversation.role_id,
  conversation.candidacy_id, conversation.campaign_id, conversation.channel,
  conversation.provider_connection_id, 'open'
from (values (0, 'ensure12'), (1, 'ensure13')) as slot(n, label)
join app.conversations as conversation
  on conversation.id = (pg_temp.d(slot.label) ->> 'conversation_id')::uuid;
update app.enrollment_conversations as mapping
set conversation_id = case mapping.conversation_id
  when (pg_temp.d('ensure12') ->> 'conversation_id')::uuid then pg_temp.tid(612)
  else pg_temp.tid(613) end
where mapping.conversation_id in ((pg_temp.d('ensure12') ->> 'conversation_id')::uuid,
  (pg_temp.d('ensure13') ->> 'conversation_id')::uuid);

set local role provena_worker;
select pg_temp.reply(12, 'r12b', 'Second note, on the duplicate.', false, now() - interval '1 hour');
select pg_temp.reply(13, 'r13', 'Only note, on the duplicate.', false, now() - interval '2 hours');
set local role provena_migrator;

select pg_temp.keep_thread('c12t', (pg_temp.d('ensure12') ->> 'conversation_id')::uuid);
select pg_temp.keep_thread('c12s', pg_temp.tid(612));
set local role provena_web;
insert into tr select 'rl-12t', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c12t'),
  pg_temp.kn('c12t'), pg_temp.tid(5401), pg_temp.tid(900), 'not_interested') as r;
insert into tr select 'rl-12s', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c12s'),
  pg_temp.kn('c12s'), pg_temp.tid(5402), pg_temp.tid(900), 'interested') as r;
set local role provena_migrator;
update app.conversations
set triage_state = 'handled', handled_at = now() - interval '10 minutes',
  handled_by_member_id = pg_temp.tid(12), close_outcome = 'submitted'
where id = pg_temp.tid(612);
select pg_temp.keep_thread('c12t-before', pg_temp.k('c12t'));
select pg_temp.keep_thread('c12s-before', pg_temp.tid(612));

set local role provena_worker;
insert into tr select 'bind12-s', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(pg_temp.tid(612), 'triage-thread-12', pg_temp.tid(30)) as b;
insert into tr select 'bind13-s', pg_catalog.jsonb_build_object('outcome', b.outcome)
from private.bind_sending_conversation_thread(pg_temp.tid(613), 'triage-thread-13', pg_temp.tid(30)) as b;
set local role provena_migrator;

select ok(
  pg_temp.dv('rl-12t', 'outcome') = 'relabelled' and pg_temp.dv('rl-12s', 'outcome') = 'relabelled'
  and pg_temp.dv('bind12-t', 'outcome') = 'bound' and pg_temp.dv('bind12-s', 'outcome') = 'merged'
  and not exists(select 1 from app.conversations where id = pg_temp.tid(612))
  and pg_temp.conv(pg_temp.m('r12b')) = pg_temp.k('c12t'),
  'X7: binding merges the duplicate thread, moves its reply and deletes it without a foreign-key error');
select ok(
  (select conversation.triage_state = 'unread' and conversation.close_outcome = 'submitted'
     and conversation.handled_by_member_id = pg_temp.tid(12)
     and conversation.reopened_from_outcome = 'submitted' and conversation.reopened_at is not null
   from app.conversations as conversation where conversation.id = pg_temp.k('c12t')),
  'R2: unread wins the fold, closing facts come from the handled side, and the fold reads as a reopen');
select ok(
  (select conversation.triage_lock_version
       = greatest(pg_temp.kn('c12t-before'), pg_temp.kn('c12s-before')) + 1
     and conversation.triage_last_actor_member_id is null
     and conversation.current_label = 'interested'
     and conversation.last_inbound_at = (select received_at from app.replies where message_id = pg_temp.m('r12b'))
   from app.conversations as conversation where conversation.id = pg_temp.k('c12t')),
  'R2: the folded thread supersedes both versions and takes the label of its latest reply');
select ok(
  pg_temp.dv('bind13-s', 'outcome') = 'merged'
  and (select conversation.triage_state = 'unread'
         and conversation.last_inbound_at = (select received_at from app.replies where message_id = pg_temp.m('r13'))
       from app.conversations as conversation
       where conversation.id = (pg_temp.d('ensure13') ->> 'conversation_id')::uuid),
  'R2: a canonical conversation that was not yet a thread inherits the duplicate''s thread state');

-- ---------------------------------------------------------------------------
-- R7: completing an operator task
-- ---------------------------------------------------------------------------

select pg_temp.keep('obs-u1', (select sending_observation_id from app.replies where message_id = pg_temp.m('u1')), null);
set local role provena_worker;
insert into tr select 'task-unattributed', pg_catalog.jsonb_build_object('outcome', t.outcome)
from private.complete_operator_task('sending_unattributed_inbound:' || pg_temp.k('obs-u1'),
  'completed', 'reply_reviewed', pg_temp.tid(900)) as t;
insert into tr select 'task-unattributed-again', pg_catalog.jsonb_build_object('outcome', t.outcome)
from private.complete_operator_task('sending_unattributed_inbound:' || pg_temp.k('obs-u1'),
  'completed', 'reply_reviewed', pg_temp.tid(900)) as t;
insert into tr select 'task-missing', pg_catalog.jsonb_build_object('outcome', t.outcome)
from private.complete_operator_task('triage_intake_failed:' || pg_temp.tid(4848),
  'dismissed', 'not_needed', pg_temp.tid(900)) as t;
set local role provena_migrator;

select ok(
  pg_temp.dv('task-unattributed', 'outcome') = 'completed'
  and (select task.status = 'completed' and task.completed_at is not null
       from app.operator_tasks as task
       where task.dedupe_key = 'sending_unattributed_inbound:' || pg_temp.k('obs-u1'))
  and exists(select 1 from app.audit_events
    where action = 'operator_task.completed' and after_json ->> 'resolutionCode' = 'reply_reviewed'),
  'R7: the task Sending raised is completed with its resolution on the audit row');
select is(pg_temp.dv('task-unattributed-again', 'outcome'), 'not_open',
  'completing a task twice finds nothing open');
select is(pg_temp.dv('task-missing', 'outcome'), 'not_open', 'an unknown task key is not open');
select throws_ok(
  $$select * from private.complete_operator_task('reply_handoff:13500000-0000-4000-8000-000000000001',
    'completed', 'reviewed', '13500000-0000-4000-8000-000000000900')$$,
  '22023', null, 'R7: a key outside the Triage allow-list is refused');
select throws_ok(
  $$select * from private.complete_operator_task('triage_intake_failed:x', 'open', 'reviewed',
    '13500000-0000-4000-8000-000000000900')$$,
  '22023', null, 'R7: a task cannot be completed back to open');
select throws_ok(
  $$select * from private.complete_operator_task('triage_intake_failed:x', 'completed', 'Not A Code',
    '13500000-0000-4000-8000-000000000900')$$,
  '22023', null, 'R7: the resolution code is a closed-shape identifier');

-- ---------------------------------------------------------------------------
-- R4: the handoffs due for Triage, accepted one per transaction
-- ---------------------------------------------------------------------------

set local role provena_worker;
select pg_temp.reply(14, 'rs1', 'Swept reply one.', false, now() - interval '2 hours');
select pg_temp.reply(15, 'rs2', 'Swept reply two.', false, now() - interval '2 hours');
select pg_temp.reply(17, 'rp1', 'Same person, first Role.', false, now() - interval '2 hours');
select pg_temp.reply(18, 'rp2', 'Same person, second Role.', false, now() - interval '2 hours');
set local role provena_migrator;
-- The only producer of a failed handoff: recovery exhausting its generation
-- budget while every publication attempt fails.
do $$
begin
  for attempt in 1..8 loop
    update app.outbox_events as event_row
    set status = 'failed', last_error_code = 'outbox_attempt_budget_exhausted'
    from app.reply_classification_handoffs as handoff
    where handoff.message_id = pg_temp.m('rs2')
      and event_row.id = handoff.current_outbox_event_id;
    perform * from private.recover_reply_classification_handoffs(50, now());
  end loop;
end
$$;
-- Published after that recovery ran, so it minted no successor for them.
select pg_temp.publish(pg_temp.m('rs1'), now() - interval '6 minutes');
select pg_temp.keep_generation('gen-rs1', pg_temp.m('rs1'));
select pg_temp.publish(pg_temp.m('rp1'), now() - interval '7 minutes');
select pg_temp.publish(pg_temp.m('rp2'), now() - interval '7 minutes');
select pg_temp.keep('rs2-counters', null,
  (select backfill_count * 1000 + dispatch_attempt from app.reply_classification_handoffs
   where message_id = pg_temp.m('rs2')));
insert into tsnap values ('sweep-before', pg_temp.sending_digest());

select is(
  (select state from app.reply_classification_handoffs where message_id = pg_temp.m('rs2')),
  'failed',
  'recovery exhausted the second reply''s handoff with no generation ever published');
select ok(
  pg_catalog.to_regprocedure('private.sweep_reply_handoffs_for_triage(integer,boolean,timestamptz,uuid)') is null
  and (select function_row.provolatile = 's'
         and function_row.prolang = (select oid from pg_catalog.pg_language where lanname = 'sql')
       from pg_catalog.pg_proc as function_row
       where function_row.oid = 'private.list_reply_handoffs_due_for_triage(integer,timestamptz)'::regprocedure),
  'no batch acceptance remains: the due list is a stable SQL read that can lock nothing');

set local role provena_worker;
insert into tr select 'due-1', coalesce(pg_catalog.jsonb_agg(to_jsonb(due) order by due.message_id), '[]')
from private.list_reply_handoffs_due_for_triage(50, now()) as due;
insert into tr select 'due-51', coalesce(pg_catalog.jsonb_agg(to_jsonb(due)), '[]')
from private.list_reply_handoffs_due_for_triage(51, now()) as due;
set local role provena_migrator;

create function pg_temp.due_generation(p_label text, p_message uuid) returns jsonb
language plpgsql stable as $fn$
begin
  return (select entry -> 'dispatch_generation'
    from pg_catalog.jsonb_array_elements(pg_temp.d(p_label)) as page(entry)
    where entry ->> 'message_id' = p_message::text);
end $fn$;
grant execute on function pg_temp.due_generation(text, uuid) to provena_worker;

select is(pg_temp.d('due-51'), '[]'::jsonb, 'the due list is bounded at fifty');
select is(pg_temp.due_generation('due-1', pg_temp.m('rs1')), to_jsonb(pg_temp.kn('gen-rs1')::integer),
  'R4: a pending handoff published past recovery''s five minutes is due at its published generation');
select is(pg_temp.due_generation('due-1', pg_temp.m('rs2')), 'null'::jsonb,
  'R4: a failed handoff is due with no published generation');
select ok(
  not exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.d('due-1')) as page(entry)
    where entry ->> 'message_id' in (pg_temp.m('r2')::text, pg_temp.m('r5b')::text, pg_temp.m('r12b')::text)),
  'a pending handoff recovery would not yet redeliver, freshly published or unpublished, is not due');

-- The worker accepts each due handoff in its own transaction.
set local role provena_worker;
insert into tr select 'sw1:' || label, to_jsonb(a)
from pg_catalog.unnest(array['rs1', 'rs2', 'rp1', 'rp2']) as label
cross join lateral private.accept_reply_handoff(pg_temp.m(label),
  (pg_temp.due_generation('due-1', pg_temp.m(label)) #>> '{}')::integer, false, now(),
  pg_temp.tid(900)) as a;
set local role provena_migrator;
insert into tsnap values ('sweep-after', pg_temp.sending_digest());

select is((select digest from tsnap where label = 'sweep-after'),
  (select digest from tsnap where label = 'sweep-before'),
  'I4: accepting due handoffs moves no enrollment, control, hold, suppression, provider control or execution');
select is(
  pg_temp.d('sw1:rs1') - 'classification_state',
  pg_catalog.jsonb_build_object('outcome', 'accepted', 'acknowledgement', 'accepted',
    'dispatch_generation', pg_temp.kn('gen-rs1')),
  'R4: a due pending handoff is accepted and acknowledged at its published generation');
select is(
  pg_temp.d('sw1:rs2') - 'classification_state',
  '{"outcome": "accepted", "acknowledgement": "stale_generation", "dispatch_generation": null}'::jsonb,
  'R4: a failed handoff with nothing published is accepted by Triage and its acknowledgement is stale');
select ok(
  exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_ack_refused:' || pg_temp.m('rs2') and status = 'open')
  and (select backfill_count * 1000 + dispatch_attempt = pg_temp.kn('rs2-counters')
         and state = 'failed'
       from app.reply_classification_handoffs where message_id = pg_temp.m('rs2')),
  'R4: the refusal raises a Triage task and never spends Sending''s backfill or dispatch budget');
select ok(
  not exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_ack_refused:' || pg_temp.m('rs1')),
  'no refusal task is raised for a reply that acknowledged');
select ok(
  pg_temp.d('sw1:rp1') ->> 'acknowledgement' = 'accepted'
  and pg_temp.d('sw1:rp2') ->> 'acknowledgement' = 'accepted'
  and (select pg_catalog.count(*) = 2 and pg_catalog.bool_and(candidacy.current_pipeline_state = 'replied')
       from app.candidacies as candidacy
       where candidacy.person_id = (select person_id from ts where slot = 17)),
  'one Person replying on two Roles has both handoffs due and each accepted alone, both candidacies replied');

select pg_temp.keep_thread('crs2', pg_temp.conv(pg_temp.m('rs2')));
set local role provena_web;
insert into tr select 'thread-rs2-refused', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('crs2'));
set local role provena_migrator;
select is(pg_temp.d('thread-rs2-refused') #>> '{thread,acknowledgement,refused}', 'true',
  'a failed handoff Triage could not acknowledge reads as refused');

-- The production revival: Sending's backfill mints the next generation, which
-- the publisher then publishes.
insert into tr select 'backfill-rs2', to_jsonb(b)
from private.backfill_reply_classification_handoff(pg_temp.m('rs2'), now(), pg_temp.tid(900)) as b;
select pg_temp.publish(pg_temp.m('rs2'), now() - interval '6 minutes');
set local role provena_worker;
select pg_temp.reply(16, 'rs3', 'Never attempted yet.', false, now() - interval '30 minutes');
set local role provena_migrator;
select pg_temp.publish(pg_temp.m('rs3'), now() - interval '6 minutes');
set local role provena_worker;
insert into tr select 'due-2', coalesce(pg_catalog.jsonb_agg(to_jsonb(due) order by due.message_id), '[]')
from private.list_reply_handoffs_due_for_triage(50, now()) as due;
insert into tr select 'due-3', coalesce(pg_catalog.jsonb_agg(to_jsonb(due)), '[]')
from private.list_reply_handoffs_due_for_triage(1, now()) as due;
insert into tr select 'sw2:rs2', to_jsonb(a)
from private.accept_reply_handoff(pg_temp.m('rs2'),
  (pg_temp.due_generation('due-2', pg_temp.m('rs2')) #>> '{}')::integer, false, now(),
  pg_temp.tid(900)) as a;
set local role provena_web;
insert into tr select 'thread-rs2-revived', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('crs2'));
set local role provena_migrator;

select ok(
  pg_temp.dv('backfill-rs2', 'outcome') = 'queued'
  and pg_temp.due_generation('due-2', pg_temp.m('rs2')) = pg_temp.d('backfill-rs2') -> 'dispatch_generation',
  'after the backfill is published the handoff is due at the revived generation');
select ok(
  pg_temp.dv('sw2:rs2', 'acknowledgement') = 'accepted'
  and pg_temp.dv('sw2:rs2', 'outcome') = 'already_accepted'
  and (select state = 'accepted' from app.reply_classification_handoffs where message_id = pg_temp.m('rs2'))
  and exists(select 1 from app.operator_tasks
    where dedupe_key = 'triage_ack_refused:' || pg_temp.m('rs2') and status = 'completed'),
  'R4: the revived generation is acknowledged and the refusal task completed');
select is(pg_temp.d('thread-rs2-revived') #>> '{thread,acknowledgement,refused}', 'false',
  'an acknowledged handoff no longer reads as refused');
select ok(pg_temp.due_generation('due-2', pg_temp.m('rs1')) is null,
  'an accepted handoff is not due again');
select is(
  (select pg_catalog.array_agg(entry ->> 'message_id')
   from pg_catalog.jsonb_array_elements(pg_temp.d('due-3')) as page(entry)),
  array[pg_temp.m('rs3')::text],
  'R4: a never-attempted handoff is due before handoffs that were already attempted');

-- ---------------------------------------------------------------------------
-- A classification that lands after a Member closed the thread
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c2', pg_temp.conv(pg_temp.m('r2')));
select pg_temp.keep('job-r2', (pg_temp.dv('req-r2', 'job_id'))::uuid, null);
select pg_temp.keep('ai-r2',
  (select ai_run_id from app.reply_classification_jobs where id = pg_temp.k('job-r2')), null);
set local role provena_web;
insert into tr select 'decline-r2', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11),
  pg_temp.tid(1), pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(5601), pg_temp.tid(900),
  '["too_senior"]', null) as r;
set local role provena_worker;
insert into tr select 'claim-r2', to_jsonb(c) from private.claim_reply_classification(pg_temp.k('job-r2')) as c;
insert into tr select 'complete-r2-closed', to_jsonb(c)
from private.complete_reply_classification(pg_temp.k('job-r2'), pg_temp.k('ai-r2'),
  (pg_temp.dv('claim-r2', 'claim_token'))::uuid, 'interested', 'Says they are keen.', 1, 1, 0) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('decline-r2', 'outcome') = 'declined'
  and pg_temp.dv('complete-r2-closed', 'outcome') = 'completed'
  and pg_temp.dv('complete-r2-closed', 'label_applied') = 'false',
  'a classification landing on a closed thread completes and reports its label as not applied');
select ok(
  (select reply.predicted_label = 'interested' and reply.classification_state = 'labelled'
     and reply.classification_rationale = 'Says they are keen.'
     and reply.current_label is distinct from 'interested'
   from app.replies as reply where reply.message_id = pg_temp.m('r2'))
  and (select conversation.current_label is distinct from 'interested'
         and conversation.triage_state = 'handled'
       from app.conversations as conversation where conversation.id = pg_temp.k('c2')),
  'the label the CPL decided under stands on the reply and the thread; the prediction is kept beside it');
select ok(
  exists (select 1 from app.reply_label_events
    where reply_message_id = pg_temp.m('r2') and source = 'ai' and to_label = 'interested'
      and ai_run_id = pg_temp.k('ai-r2')),
  'the classifier''s disagreement is still recorded as a label event');

-- ---------------------------------------------------------------------------
-- SQL15: publication failure is produced by the generic fenced dispatcher,
-- then consumed only by Triage's ordinary per-reply recovery hook.
set local role provena_worker;
select pg_temp.reply(14,'pub-terminal','Synthetic publication recovery.',false,now());
select pg_temp.reply(15,'pub-live','Synthetic live classifier.',false,now());
select pg_temp.reply(16,'pub-retry','Synthetic retryable publication.',false,now());
select pg_temp.reply(17,'pub-manual','Synthetic Member-label race.',false,now());
select pg_temp.reply(18,'pub-expired','Synthetic expired classifier.',false,now());
insert into tr select 'pub-accept:'||label,to_jsonb(a)
from unnest(array['pub-terminal','pub-live','pub-retry','pub-manual','pub-expired']) label
cross join lateral private.accept_reply_handoff(pg_temp.m(label),null,true,now(),pg_temp.tid(900)) a;
set local role provena_migrator;
create temporary table publication_cases as
select label,m.message_id,j.id job_id,j.ai_run_id,r.workflow_outbox_event_id as outbox_event_id
from tm m join app.reply_classification_jobs j on j.active_message_id=m.message_id
join app.job_runs r on r.id=j.job_run_id where label like 'pub-%';
grant select on publication_cases to provena_worker,provena_web;
select is((select count(*)::int from publication_cases),5,'all publication cases begin with real pending classification intent');
select ok(not exists(select 1 from publication_cases c where private.triage_conversation_is_visible(pg_temp.conv(c.message_id))),
 'healthy pending classifications remain hidden');
-- Prior synthetic publications are delayed so the next bounded dispatch batch
-- actually includes these five new events; immutable intent is untouched.
update app.outbox_events set available_at=now()+interval '1 hour'
where event_type='provena/triage-classification.run.requested.v1' and status='pending'
 and id not in(select outbox_event_id from publication_cases);
set local role provena_worker;
create temporary table publication_claims as select * from private.claim_outbox_events(
 50,300,'triage-publication-fixture',pg_temp.tid(15000),array['provena/triage-classification.run.requested.v1']);
insert into tr select 'pub-fail:'||c.label,jsonb_build_object('outcome',f.outcome)
from publication_cases c join publication_claims claim on claim.id=c.outbox_event_id
cross join lateral private.fail_outbox_event(claim.id,claim.returned_claim_token,'publication_rejected',now(),
 claim.attempt_count+1,case when c.label='pub-retry' then 'retry' else 'dead_letter' end,
 case when c.label='pub-retry' then now()+interval '1 minute' end,
 case when c.label='pub-retry' then null else 'outbox_permanent_failure' end) f;
insert into tr select 'pub-live-claim',to_jsonb(c) from private.claim_reply_classification(
 (select job_id from publication_cases where label='pub-live')) c;
insert into tr select 'pub-expired-claim',to_jsonb(c) from private.claim_reply_classification(
 (select job_id from publication_cases where label='pub-expired')) c;
set local role provena_migrator;
select ok((select count(*)=5 and bool_and(doc->>'outcome'='finalized') from tr where label like 'pub-fail:%'),
 'canonical dispatcher finalizes terminal and retryable publication cases');
-- Time passing, the one non-command operand for expired-claim recovery.
update app.job_runs set lease_expires_at=now()-interval '1 second'
where id=(select job_run_id from app.reply_classification_jobs where id=(select job_id from publication_cases where label='pub-expired'));
select pg_temp.keep_thread('pub-manual-thread',pg_temp.conv(pg_temp.m('pub-manual')));
set local role provena_web;
insert into tr select 'pub-manual-label',to_jsonb(r) from private.relabel_triage_thread(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.k('pub-manual-thread'),pg_temp.kn('pub-manual-thread'),
 pg_temp.tid(15001),pg_temp.tid(900),'other') r;
set local role provena_migrator;
create temporary table publication_original as
select c.label,to_jsonb(e) event,(select jsonb_agg(to_jsonb(s) order by ordinal) from app.ai_run_sources s where s.ai_run_id=c.ai_run_id) sources
from publication_cases c join app.outbox_events e on e.id=c.outbox_event_id;
set local role provena_worker;
insert into tr select 'pub-due',coalesce(jsonb_agg(jsonb_build_object('message_id',d.message_id)),'[]') from private.list_replies_due_for_classification(50,false) d;
insert into tr select 'pub-live-recover',to_jsonb(r) from private.request_reply_classification_for_content(
 pg_temp.m('pub-live'),false,pg_temp.tid(900)) r;
insert into tr select 'pub-recover:'||c.label,to_jsonb(r) from publication_cases c
cross join lateral private.request_reply_classification_for_content(c.message_id,false,pg_temp.tid(900)) r
where c.label in ('pub-terminal','pub-manual','pub-expired');
-- A duplicate/stale sweep call must not become a paid automatic retry.
insert into tr select 'pub-terminal-replay',to_jsonb(r) from private.request_reply_classification_for_content(
 pg_temp.m('pub-terminal'),true,pg_temp.tid(900)) r;
insert into tr select 'pub-late-old',to_jsonb(c) from private.claim_reply_classification(
 (select job_id from publication_cases where label='pub-terminal')) c;
set local role provena_migrator;
select ok((select count(*)=3 from jsonb_array_elements(pg_temp.d('pub-due')) d
 where d->>'message_id' in (pg_temp.m('pub-terminal')::text,pg_temp.m('pub-manual')::text,pg_temp.m('pub-expired')::text))
 and not exists(select 1 from jsonb_array_elements(pg_temp.d('pub-due')) d
 where d->>'message_id' in (pg_temp.m('pub-live')::text,pg_temp.m('pub-retry')::text)),
 'due recovery includes terminal pending and expired jobs regardless of gate/manual label, never a live claim or delayed retry');
select is(pg_temp.dv('pub-live-recover','outcome'),'classification_in_progress','recovery cannot steal an already claimed live lease');
select ok((select count(*)=3 and bool_and(doc->>'outcome'='publication_failed') from tr where label like 'pub-recover:%'),
 'normal content/recovery hook settles all three eligible jobs without asking for AI');
select is(pg_temp.dv('pub-terminal-replay','outcome'),'publication_failed','a stale second sweep replays recovery without a new job');
select is(pg_temp.dv('pub-late-old','outcome'),'stale','late old event cannot reclaim terminalized classification');
select ok((select count(*)=5 from app.reply_classification_jobs j join publication_cases c on c.message_id=j.message_id)
 and (select count(*)=3 from app.reply_classification_jobs j join publication_cases c on c.job_id=j.id
 where j.status='dead_lettered' and j.active_message_id is null),
 'recovery frees only terminal jobs and creates no successor');
select ok((select classification_state='failed' and classification_error_code='workflow_retries_exhausted'
 from app.replies where message_id=pg_temp.m('pub-terminal'))
 and private.triage_conversation_is_visible(pg_temp.conv(pg_temp.m('pub-terminal'))),
 'exhausted publication becomes an explicit visible classification failure');
select ok((select current_label='other' and current_label_source='member'
 from app.replies where message_id=pg_temp.m('pub-manual')),
 'terminalizing publication preserves the Member label');
select ok(not exists(select 1 from publication_original o join publication_cases c using(label)
 join app.outbox_events e on e.id=c.outbox_event_id
 where o.event is distinct from to_jsonb(e) or o.sources is distinct from
 (select jsonb_agg(to_jsonb(s) order by ordinal) from app.ai_run_sources s where s.ai_run_id=c.ai_run_id)),
 'original outbox failures and immutable source history remain byte-for-byte unchanged');
set local role provena_worker;
insert into tr select 'pub-live-complete',to_jsonb(r) from private.complete_reply_classification(
 (select job_id from publication_cases where label='pub-live'),(select ai_run_id from publication_cases where label='pub-live'),
 (pg_temp.dv('pub-live-claim','claim_token'))::uuid,'interested','Synthetic grounded interest.',1,1,0) r;
set local role provena_web;
insert into tr select 'pub-human-retry',to_jsonb(r) from private.request_reply_classification(
 pg_temp.tid(11),pg_temp.tid(1),pg_temp.m('pub-terminal'),true,pg_temp.tid(900)) r;
set local role provena_migrator;
select is(pg_temp.dv('pub-live-complete','outcome'),'completed','the protected live claimant can finish after recovery refuses it');
select ok(pg_temp.dv('pub-human-retry','outcome')='requested'
 and (pg_temp.dv('pub-human-retry','job_id'))::uuid<>(select job_id from publication_cases where label='pub-terminal')
 and not private.triage_conversation_is_visible(pg_temp.conv(pg_temp.m('pub-terminal'))),
 'only normal Member Classify again creates a fresh successor and restores pending visibility');

-- A thread whose Role is archived or whose Company is not active still opens,
-- so a late reply can be read; the label commands refuse it and the reads
-- still load it
-- ---------------------------------------------------------------------------

select pg_temp.keep_thread('c9-archived', pg_temp.k('c9'));
update app.roles set status = 'archived', archived_at = now()
where id = (select role_id from ts where slot = 9);
set local role provena_web;
insert into tr select 'archived-open', to_jsonb(o)
from private.open_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c9'), pg_temp.tid(900)) as o;
insert into tr select 'archived-relabel', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  pg_temp.kn('c9-archived'), pg_temp.tid(5501), pg_temp.tid(900), 'other') as r;
insert into tr select 'archived-tag', to_jsonb(t)
from private.tag_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'),
  pg_temp.kn('c9-archived'), pg_temp.tid(5502), pg_temp.tid(900), 'other', null, null) as t;
insert into tr select 'archived-annotate', to_jsonb(a)
from private.annotate_reply_label_event(pg_temp.tid(11), pg_temp.tid(1),
  (pg_temp.dv('rl-1', 'label_event_id'))::uuid, 'Clearly asks for a call.', pg_temp.tid(900)) as a;
insert into tr select 'archived-request', to_jsonb(r)
from private.request_reply_classification(pg_temp.tid(11), pg_temp.tid(1), pg_temp.m('r9b'), true, pg_temp.tid(900)) as r;
insert into tr select 'archived-read', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c9'));
set local role provena_migrator;

select is(
  pg_temp.dv('archived-open', 'outcome') || ',' || pg_temp.dv('archived-relabel', 'outcome') || ','
    || pg_temp.dv('archived-tag', 'outcome') || ',' || pg_temp.dv('archived-annotate', 'outcome') || ','
    || pg_temp.dv('archived-request', 'outcome'),
  'opened,not_found,not_found,not_found,not_found',
  'a thread whose Role is archived opens, and relabel, tag, annotate and classify refuse it');
select ok(
  (select triage_state = 'open' and triage_lock_version = pg_temp.kn('c9-archived')
   from app.conversations where id = pg_temp.k('c9'))
  and pg_temp.dv('archived-read', 'outcome') = 'loaded',
  'opening moved only the read state, the refusals wrote nothing and the thread still reads');

select pg_temp.keep_thread('c5-archived', pg_temp.k('c5'));
update app.companies set status = 'archived', archived_at = now() where id = pg_temp.tid(20);
set local role provena_web;
insert into tr select 'company-archived-relabel', to_jsonb(r)
from private.relabel_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c5'),
  pg_temp.kn('c5-archived'), pg_temp.tid(5503), pg_temp.tid(900), 'other') as r;
insert into tr select 'company-archived-read', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c5'));
set local role provena_migrator;

select ok(
  pg_temp.dv('company-archived-relabel', 'outcome') = 'not_found'
  and pg_temp.dv('company-archived-read', 'outcome') = 'loaded',
  'a thread of an archived Company refuses a decision and still reads');

select * from finish();
rollback;
