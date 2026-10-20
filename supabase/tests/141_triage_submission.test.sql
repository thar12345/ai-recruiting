-- TRI-08, migration 2: submission-note drafting jobs and Submit-and-hold.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- Replies are created by Sending's producers and accepted by Triage's intake,
-- drafts by the drafting job commands, submissions by `submit_from_triage`.
-- Claim tokens, lock versions and generations are read from the command or row
-- that produced them.
--
-- Written directly, each because nothing in this schema produces it yet:
-- - a Role Brain version and its approval pointer (the generation worker;
--   suite 33 builds it the same way);
-- - a Person, contact method, profile snapshot, LinkedIn identifier, published
--   membership and enrollment (the sourcing and release lanes; suites 49, 56
--   and 135);
-- - a sent sequence step's outbound message (Sending's send confirmation;
--   suite 136 writes it the same way);
-- - a Role's `client_review_enabled = false` (no Role setting command exists);
-- - an archived Role (no archive command exists);
-- - a same-owner provisional duplicate conversation (a provider race; suites
--   49 and 135);
-- - an elapsed lease (time passing) and the prompt's activation, after this
--   suite rewinds migration 20260917090000's (as suite 135 rewinds the
--   classifier prompt's).
--
-- Not asserted because no producer reaches the state:
-- - a draft in status `edited`: nothing writes it, so "a hand-edited draft is
--   never discarded by a regeneration" has no subject yet;
-- - a submission leaving `awaiting_delivery`: delivery is not built, so Submit
--   succeeding again after the first submission settles cannot be reached; the
--   refusal while it is in flight is asserted;
-- - a `candidate_reply` job: these threads have no original sending mailbox;
--   suite 144 supplies one and drafts a reply.
begin;
select plan(90);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('14100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- The note prompt is seeded inactive
-- ---------------------------------------------------------------------------

-- Migration 20260917090000 activates v1 (suite 146). This suite proves draft
-- requests before that activation as well as after it, so it returns v1 to its
-- seeded lifecycle inside its own rolled-back transaction, as suite 135 rewinds
-- the classifier prompt, and activates it again below.
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set activated_at = null, retired_at = null
where capability = 'triage_submission_note';
update app.ai_prompt_versions set activated_at = null
where id = 'b7000000-0000-4000-8000-000000000002';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'b7000000-0000-4000-8000-000000000002'
     and capability = 'triage_submission_note' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-5.6-luna'
     and activated_at is null and retired_at is null),
  1,
  'triage_submission_note v1 is seeded exactly once and starts this suite inactive');
select is(
  (select output_schema_json from app.ai_prompt_versions
   where capability = 'triage_submission_note' and version_number = 1),
  '{"type":"object","additionalProperties":false,"required":["text"],"properties":{"text":{"type":"string","minLength":1,"maxLength":4000}}}'::jsonb,
  'the seeded output schema is the TRI-01 message draft schema exactly');
select ok(
  (select pg_catalog.char_length(prompt_template) between 1 and 64000
     and prompt_template !~ '^[[:space:]]' and prompt_template !~ '[[:space:]]$'
     and prompt_template is not distinct from normalize(prompt_template, NFC)
     and prompt_template !~ '\{[a-z_]+\}'
   from app.ai_prompt_versions
   where capability = 'triage_submission_note' and version_number = 1),
  'the seeded template is trimmed, NFC, inside the loader bound and has no variables');

-- ---------------------------------------------------------------------------
-- Schema rules
-- ---------------------------------------------------------------------------

select ok(
  (select pg_catalog.pg_get_indexdef(indexrelid) ~ 'UNIQUE'
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '<> ALL'
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''draft'''
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''approved'''
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''passed'''
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''bypassed'''
     and pg_catalog.pg_get_expr(indpred, indrelid) ~ '''post_failed'''
     and pg_catalog.pg_get_expr(indpred, indrelid) !~ 'awaiting_delivery|posting|''pending'''
   from pg_catalog.pg_index
   where indexrelid = 'app.submissions_one_open_post_idx'::regclass),
  'closed-set rule: the one-open index names the five settled statuses, so a future status waits');
select ok(
  pg_catalog.pg_get_constraintdef((select oid from pg_catalog.pg_constraint
    where conname = 'submissions_decided_check' and conrelid = 'app.submissions'::regclass)) ~ 'awaiting_delivery',
  'C2: the decided check admits awaiting_delivery as undecided');
select ok(
  (select indisunique from pg_catalog.pg_index
   where indexrelid = 'app.message_draft_jobs_one_active_key'::regclass)
  and (select attgenerated = 's' from pg_catalog.pg_attribute
       where attrelid = 'app.message_draft_jobs'::regclass and attname = 'active_candidacy_id'),
  'one live drafting job per candidacy and kind is a total unique key over a stored generated column');
select ok(
  exists(select 1 from pg_catalog.pg_trigger
    where tgrelid = 'app.submission_transcript_messages'::regclass
      and tgname = 'submission_transcript_messages_immutable'),
  'the transcript snapshot table carries the immutability trigger');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'submission-cpl-one@example.test', 'Submission synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'submission-cpl-two@example.test', 'Submission second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'submission-cpl-revoked@example.test', 'Submission revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Submission Company A', 'triage-submission-company-a', 'UTC', pg_temp.tid(11));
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
-- Time passing: a drafting job's lease elapses.
create function pg_temp.expire_lease(p_job uuid) returns void language plpgsql as $fn$
begin
  update app.job_runs set lease_expires_at = now() - interval '1 second'
  where id = (select job_run_id from app.message_draft_jobs where id = p_job);
end $fn$;

create function pg_temp.slot(p_slot integer, p_person_slot integer default null)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.n' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'submitter' || p_slot;
  domain_name text := 'triage-submission-' || p_slot || '.example.test';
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
    values (rid, company, 'Submission fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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
    insert into app.people(id, full_name) values (person, 'Submission person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'triage-submission-fixture-' || p_slot,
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
      'triage-submission-campaign-' || p_slot, '{}', now());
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
      'triage-submission-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into ts values (p_slot, company, rid, cid, vid, mid, candidacy, person, eid, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;

create function pg_temp.brain(p_slot integer) returns void language plpgsql as $fn$
declare
  brain_id uuid := pg_temp.tid(p_slot * 1000 + 20);
  version_id uuid := pg_temp.tid(p_slot * 1000 + 21);
begin
  insert into app.role_brains(id, role_id) values (brain_id, pg_temp.s(p_slot, 'role_id'));
  insert into app.role_brain_versions(
    id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (version_id, brain_id, 1, 'human_edit', 1, 'submission-fixture-checksum', '{}', pg_temp.tid(11));
  update app.role_brains set current_version_id = version_id, latest_approved_version_id = version_id
  where id = brain_id;
end
$fn$;

-- The sourcing lane's stored profile, as suites 56 and 59 build one: facts are
-- `{value, ...}` evidence objects.
create function pg_temp.profile(p_slot integer) returns void language plpgsql as $fn$
begin
  insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
    current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(p_slot * 1000 + 30), pg_temp.s(p_slot, 'person_id'), 1, 'Submission person ' || p_slot,
    'Staff engineer building developer tooling', 'Example Tooling', 'Staff Engineer',
    '{"summary": {"value": "Built a build system at Example Tooling.", "source": "fixture"},
      "experience": [{"title": {"value": "Staff Engineer"}, "companyUrl": {"value": "https://example.test/tooling"}}]}',
    pg_catalog.repeat('a', 64), now() - interval '1 day');
end
$fn$;

create function pg_temp.reply(p_slot integer, p_key text, p_body text, p_at timestamptz,
  p_unavailable boolean default false)
returns void language plpgsql as $fn$
declare
  s ts;
  observation uuid;
  recorded record;
begin
  select * into s from ts where slot = p_slot;
  select observed.observation_id into observation
  from private.record_sending_observation(
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'submission-msg-' || p_key,
    p_at, null, pg_temp.sha('submission-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'triage-submission-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'submission-msg-' || p_key, null, p_body, p_unavailable,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'submission-msg-' || p_key, null, p_body, p_unavailable,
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
    'submission-msg-' || p_key, p_at, null, pg_temp.sha('submission-unmatched-' || p_key), null, null,
    pg_temp.tid(900), null, null, p_mailbox, null, null, 'submission-msg-' || p_key,
    'submission-thread-' || p_key, 'Who is this?', false, 'Who is this?', p_sender, false) as observed;
  select * into recorded
  from private.record_unattributed_inbound(
    observation, 'submission-msg-' || p_key, 'submission-thread-' || p_key, 'Who is this?', false,
    'Who is this?', p_sender, p_mailbox, p_at, pg_temp.tid(900));
  if recorded.outcome is distinct from 'recorded' then
    raise exception 'fixture unmatched % was not recorded: %', p_key, recorded.outcome;
  end if;
  insert into tm values (p_key, recorded.message_id);
end
$fn$;

-- Request, claim and complete one note draft through the real commands.
create function pg_temp.draft_to_completion(
  p_label text, p_conversation uuid, p_key uuid, p_previous uuid, p_complaints jsonb,
  p_text text, p_note text)
returns void language plpgsql as $fn$
declare
  requested record;
  claimed record;
  completed record;
begin
  set local role provena_web;
  select * into requested from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
    p_conversation, p_key, pg_temp.tid(900), 'submission_note', p_previous, p_complaints, p_text, null);
  set local role provena_worker;
  select * into claimed from private.claim_message_draft(requested.job_id);
  select * into completed from private.complete_message_draft(requested.job_id, requested.ai_run_id,
    claimed.claim_token, p_note, '[]', 10, 5, 1);
  set local role provena_migrator;
  if completed.outcome is distinct from 'completed' then
    raise exception 'fixture draft % did not complete: % / % / %', p_label,
      requested.outcome, claimed.outcome, completed.outcome;
  end if;
  perform pg_temp.keep(p_label, completed.draft_id, null);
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

-- Slot 1: the full drafting and Submit path. Slot 2: client review off, no
-- LinkedIn. Slot 3: no approved Brain. Slot 4: two threads of one candidacy.
-- Slot 5: no profile snapshot. Slot 6: a declined thread. Slot 7: archived Role.
select pg_temp.slot(slot) from pg_catalog.generate_series(1, 7) as slot;
select pg_temp.brain(slot) from pg_catalog.unnest(array[1, 2, 4, 5, 6, 7]) as slot;
select pg_temp.profile(slot) from pg_catalog.unnest(array[1, 2, 3, 4, 6, 7]) as slot;
set constraints all immediate;
set constraints all deferred;
-- Person 1's primary LinkedIn identifier is a value that is not a profile
-- link; the one Submit may use is the older, normalisable one.
insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.tid(9001), 'linkedin_url', 'https://www.linkedin.com/in/submission-one',
  'linkedin.com/in/submission-one', false, now() - interval '3 hours', now() - interval '3 hours'),
  (pg_temp.tid(9001), 'linkedin_url', 'javascript:alert(1)//linkedin.com/in/submission-one',
  'submission-one-unusable', true, now() - interval '2 hours', now() - interval '2 hours');
update app.roles set client_review_enabled = false where id = pg_temp.s(2, 'role_id');

set local role provena_worker;
select pg_temp.reply(1, 'n1a', 'I built the build system at Example Tooling and want to talk.', now() - interval '3 hours');
select pg_temp.reply(1, 'n1b', 'Tuesday works for a call.', now() - interval '2 hours');
select pg_temp.reply(slot, 'n' || slot, 'Synthetic reply from slot ' || slot || '.', now() - interval '3 hours')
from pg_catalog.unnest(array[2, 3, 5, 6, 7]) as slot;
select pg_temp.unmatched('u1', (select mailbox_address from ts where slot = 1), 'stranger@example.test',
  now() - interval '2 hours');
set local role provena_migrator;

-- Sending's send confirmation: the first step's outbound message on slot 1's thread.
insert into app.messages(
  id, conversation_id, company_id, role_id, candidacy_id, person_id, channel, direction,
  sender_actor_kind, sender_sending_inbox_id, sender_provider_connection_id, subject,
  body_text, provider_connection_id, delivery_status, occurred_at)
select pg_temp.tid(700), pg_temp.conv(pg_temp.m('n1a')), slot.company_id, slot.role_id, slot.candidacy_id,
  slot.person_id, 'email', 'outbound', 'provider', slot.inbox_id, pg_temp.tid(30),
  'Synthetic subject', 'Synthetic outreach body.', pg_temp.tid(30), 'delivered', now() - interval '1 day'
from ts as slot where slot.slot = 1;

-- Triage intake moves slot 1's candidacy to replied, at the generation Sending wrote.
create temporary table tgen(message_id uuid primary key, generation integer) on commit drop;
grant select on tgen to provena_worker;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id = pg_temp.m('n1a');
set local role provena_worker;
insert into tr select 'accept-n1a', to_jsonb(a) from private.accept_reply_handoff(pg_temp.m('n1a'),
  (select generation from tgen), false, now(), pg_temp.tid(900)) as a;
set local role provena_migrator;

-- Slot 4: a canonical thread and a same-owner provisional duplicate (suites 49, 135).
set local role provena_worker;
insert into tr select 'ensure4', to_jsonb(made)
from private.ensure_enrollment_conversation(pg_temp.s(4, 'enrollment_id'), pg_temp.tid(900)) as made;
select pg_temp.reply(4, 'n4a', 'First note on the canonical thread.', now() - interval '3 hours');
set local role provena_migrator;
insert into app.conversations(id, company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, status)
select pg_temp.tid(604), conversation.company_id, conversation.role_id, conversation.candidacy_id,
  conversation.campaign_id, conversation.channel, conversation.provider_connection_id, 'open'
from app.conversations as conversation
where conversation.id = (pg_temp.d('ensure4') ->> 'conversation_id')::uuid;
update app.enrollment_conversations set conversation_id = pg_temp.tid(604)
where conversation_id = (pg_temp.d('ensure4') ->> 'conversation_id')::uuid;
set local role provena_worker;
select pg_temp.reply(4, 'n4b', 'Second note, on the duplicate.', now() - interval '1 hour');
set local role provena_migrator;

select pg_temp.keep_thread('c' || slot, pg_temp.conv(pg_temp.m('n' || slot)))
from pg_catalog.unnest(array[2, 3, 5, 6, 7]) as slot;
select pg_temp.keep_thread('c1', pg_temp.conv(pg_temp.m('n1a')));
select pg_temp.keep_thread('c4t', pg_temp.conv(pg_temp.m('n4a')));
select pg_temp.keep_thread('c4s', pg_temp.conv(pg_temp.m('n4b')));
select pg_temp.keep_thread('cu1', pg_temp.conv(pg_temp.m('u1')));

-- ---------------------------------------------------------------------------
-- Draft requests with the prompt inactive
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rq-inactive', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5001), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
set local role provena_migrator;

select ok(
  pg_temp.dv('rq-inactive', 'outcome') = 'prompt_unavailable'
  and pg_temp.dv('rq-inactive', 'job_id') is null
  and not exists(select 1 from app.message_draft_jobs where candidacy_id = pg_temp.s(1, 'candidacy_id'))
  and not exists(select 1 from app.ai_runs where capability = 'triage_submission_note'),
  'with the note prompt inactive a request is refused and writes no job or AI run');

-- Migration 20260917090000's activation, rewound above, restored.
update app.ai_prompt_versions set activated_at = now()
where capability = 'triage_submission_note' and version_number = 1;

-- ---------------------------------------------------------------------------
-- Draft request: refusals and the created job
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'dc-6', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'), pg_temp.tid(5090), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'rq-1', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5101), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-1-replay', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5101), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-1-other-member', to_jsonb(r) from private.request_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.tid(5101), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-1-in-progress', to_jsonb(r) from private.request_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.tid(5102), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-reply-kind', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.tid(5103), pg_temp.tid(900), 'candidate_reply', null, null, null, null) as r;
insert into tr select 'rq-bad-kind', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.tid(5104), pg_temp.tid(900), 'intro_email', null, null, null, null) as r;
insert into tr select 'rq-complaint-without-draft', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.tid(5105), pg_temp.tid(900), 'submission_note', null, '["too_generic"]', null, null) as r;
insert into tr select 'rq-no-snapshot', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c5'), pg_temp.tid(5106), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-closed', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.tid(5107), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-unmatched', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu1'), pg_temp.tid(5108), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-revoked', to_jsonb(r) from private.request_message_draft(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('c2'), pg_temp.tid(5109), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
insert into tr select 'rq-unknown', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(4242), pg_temp.tid(5110), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
set local role provena_migrator;

select pg_temp.keep('job-1', pg_temp.du('rq-1', 'job_id'), null);
select pg_temp.keep('ai-1', pg_temp.du('rq-1', 'ai_run_id'), null);

select ok(
  pg_temp.dv('rq-1', 'outcome') = 'created' and pg_temp.dv('rq-1', 'was_replayed') = 'false'
  and pg_temp.dv('rq-1', 'feedback_event_id') is null
  and (select job.kind = 'submission_note' and job.attempt_number = 1 and job.trigger_kind = 'first_draft'
         and job.status = 'pending' and job.completed_at is null
         and job.active_candidacy_id = pg_temp.s(1, 'candidacy_id')
         and job.requested_by_member_id = pg_temp.tid(11)
         and job.source_reply_message_id = pg_temp.m('n1b')
         and job.previous_draft_id is null and job.produced_draft_id is null
       from app.message_draft_jobs as job where job.id = pg_temp.k('job-1')),
  'a first request creates attempt one, live, anchored on the thread''s latest reply');
select ok(
  (select run.capability = 'triage_submission_note'
     and run.prompt_version_id = 'b7000000-0000-4000-8000-000000000002'
     and run.idempotency_key = 'message-draft:' || pg_temp.k('job-1')
     and run.input_manifest_json::text not like '%build system%'
     and run.input_manifest_json::text not like '%Tuesday%'
   from app.ai_runs as run where run.id = pg_temp.k('ai-1')),
  'the AI run pins the active note prompt and its manifest carries no profile or message body');
select is(
  (select pg_catalog.array_agg(source.source_type || ':' || source.source_id::text order by source.ordinal)
   from app.ai_run_sources as source where source.ai_run_id = pg_temp.k('ai-1')),
  array['profile_snapshot:' || pg_temp.tid(1030)::text, 'message:' || pg_temp.m('n1a')::text,
    'message:' || pg_temp.m('n1b')::text],
  'sources are the profile snapshot first, then only the candidate''s inbound messages oldest first');
select is(
  (select pg_catalog.array_agg(key order by key)
   from app.outbox_events as event_row
   cross join lateral pg_catalog.jsonb_object_keys(event_row.payload_json) as key
   where event_row.id = pg_temp.du('rq-1', 'outbox_event_id')),
  array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId',
    'recordId', 'roleId', 'schemaVersion'],
  'the draft event carries exactly the eight envelope identifiers');
select ok(
  (select event_row.event_type = 'provena/message-draft.generate.requested.v1'
     and event_row.aggregate_type = 'message_draft_job' and event_row.aggregate_id = pg_temp.k('job-1')
     and event_row.payload_json ->> 'recordId' = pg_temp.k('job-1')::text
     and run.workflow_outbox_event_id = event_row.id
     and run.job_type = 'generate-message-draft-v1' and run.workload_lane = 'interactive'
     and run.subject_type = 'message_draft_job' and run.status = 'pending'
   from app.outbox_events as event_row
   join app.message_draft_jobs as job on job.id = pg_temp.k('job-1')
   join app.job_runs as run on run.id = job.job_run_id
   where event_row.id = pg_temp.du('rq-1', 'outbox_event_id')),
  'the event names the job as its record and the job run names the event that carries it');
select ok(
  pg_temp.dv('rq-1-replay', 'outcome') = 'replayed' and pg_temp.dv('rq-1-replay', 'was_replayed') = 'true'
  and pg_temp.dv('rq-1-replay', 'job_id') = pg_temp.dv('rq-1', 'job_id')
  and pg_temp.dv('rq-1-other-member', 'outcome') = 'idempotency_conflict',
  'a lost-response retry replays the job; another Member with the same key conflicts');
select is(pg_temp.dv('rq-1-in-progress', 'outcome'), 'draft_in_progress',
  'one live drafting job per candidacy and kind: a second request is refused');
select ok(
  pg_temp.dv('rq-reply-kind', 'outcome') = 'not_found'
  and private.triage_thread_reply_mailbox(pg_temp.k('c2')) is null
  and not exists(select 1 from app.message_draft_jobs where kind = 'candidate_reply'),
  'a reply draft without its original sending mailbox is refused and writes no job');
select is(pg_temp.dv('rq-bad-kind', 'outcome') || ',' || pg_temp.dv('rq-complaint-without-draft', 'outcome'),
  'invalid_request,invalid_request',
  'an unknown draft kind and a complaint without a previous draft are invalid');
select is(pg_temp.dv('rq-no-snapshot', 'outcome'), 'no_profile_snapshot',
  'a Person with no stored profile cannot have a grounded note drafted');
select is(pg_temp.dv('rq-closed', 'outcome') || ',' || pg_temp.dv('rq-unmatched', 'outcome'),
  'thread_closed,thread_unmatched', 'a closed or unmatched thread refuses a draft request');
select is(pg_temp.dv('rq-revoked', 'outcome') || ',' || pg_temp.dv('rq-unknown', 'outcome'),
  'actor_forbidden,not_found', 'a revoked Member is forbidden and an unknown thread is not found');
select is(
  (select pg_catalog.count(*)::integer from app.message_draft_jobs),
  1,
  'every refusal and replay wrote no job');

-- ---------------------------------------------------------------------------
-- Claim and lease fencing
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'claim-1', to_jsonb(c) from private.claim_message_draft(pg_temp.k('job-1')) as c;
insert into tr select 'claim-busy', to_jsonb(c) from private.claim_message_draft(pg_temp.k('job-1')) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('claim-1', 'outcome') = 'claimed'
  and pg_temp.dv('claim-1', 'claim_token') is not null
  and (pg_temp.dv('claim-1', 'lease_expires_at'))::timestamptz = pg_catalog.transaction_timestamp() + interval '120 seconds'
  and pg_temp.dv('claim-1', 'draft_kind') = 'submission_note'
  and pg_temp.du('claim-1', 'conversation_id') = pg_temp.k('c1')
  and pg_temp.du('claim-1', 'prompt_version_id') = 'b7000000-0000-4000-8000-000000000002'
  and pg_temp.d('claim-1') -> 'anti_patterns' = '[]'::jsonb,
  'the claim returns a token, a 120-second lease on the database clock and the thread it drafts for');
select is(
  (select pg_catalog.array_agg(key order by key)
   from pg_catalog.jsonb_object_keys(pg_temp.d('claim-1') -> 'input_json') as key),
  array['candidateMessages', 'companyName', 'draftKind', 'profileSnapshotText', 'regeneration', 'roleTitle'],
  'the drafting input carries exactly the six SubmissionNoteDraftInput keys');
select ok(
  pg_temp.d('claim-1') #> '{input_json,candidateMessages}'
    = '["I built the build system at Example Tooling and want to talk.", "Tuesday works for a call."]'::jsonb
  and pg_temp.d('claim-1') #> '{input_json,regeneration}' = 'null'::jsonb
  and pg_temp.d('claim-1') #>> '{input_json,roleTitle}' = 'Submission fixture 1'
  and pg_temp.d('claim-1') #>> '{input_json,companyName}' = 'Submission Company A'
  and pg_temp.d('claim-1') #>> '{input_json,profileSnapshotText}' like '%Built a build system at Example Tooling.%'
  and pg_temp.d('claim-1') #>> '{input_json,profileSnapshotText}' not like '%https://%'
  and pg_temp.d('claim-1') #>> '{input_json,profileSnapshotText}' not like '%Synthetic outreach body%',
  'the input holds the candidate''s own words oldest first, the profile''s evidence values without links, and no outbound copy');
select ok(
  pg_temp.dv('claim-busy', 'outcome') = 'busy'
  and pg_temp.dv('claim-busy', 'lease_expires_at') = pg_temp.dv('claim-1', 'lease_expires_at'),
  'a second claim inside the lease is busy until the lease ends');

select pg_temp.expire_lease(pg_temp.k('job-1'));
set local role provena_worker;
insert into tr select 'claim-2', to_jsonb(c) from private.claim_message_draft(pg_temp.k('job-1')) as c;
insert into tr select 'complete-old-token', to_jsonb(c) from private.complete_message_draft(pg_temp.k('job-1'),
  pg_temp.k('ai-1'), pg_temp.du('claim-1', 'claim_token'), 'A stale note.', '[]', 1, 1, 0) as c;
insert into tr select 'fail-old-token', pg_catalog.jsonb_build_object('outcome', c.outcome) from private.fail_message_draft(pg_temp.k('job-1'),
  pg_temp.k('ai-1'), pg_temp.du('claim-1', 'claim_token'), 'provider_timeout', true) as c;
insert into tr select 'complete-wrong-run', to_jsonb(c) from private.complete_message_draft(pg_temp.k('job-1'),
  pg_temp.tid(4343), pg_temp.du('claim-2', 'claim_token'), 'A note.', '[]', 1, 1, 0) as c;
set local role provena_migrator;
select pg_temp.expire_lease(pg_temp.k('job-1'));
set local role provena_worker;
insert into tr select 'complete-expired', to_jsonb(c) from private.complete_message_draft(pg_temp.k('job-1'),
  pg_temp.k('ai-1'), pg_temp.du('claim-2', 'claim_token'), 'An expired note.', '[]', 1, 1, 0) as c;
insert into tr select 'claim-3', to_jsonb(c) from private.claim_message_draft(pg_temp.k('job-1')) as c;
insert into tr select 'complete-1', to_jsonb(c) from private.complete_message_draft(pg_temp.k('job-1'),
  pg_temp.k('ai-1'), pg_temp.du('claim-3', 'claim_token'),
  'Submission person 1 built the build system at Example Tooling and wants to talk.',
  '["Example Tooling"]', 120, 30, 4) as c;
insert into tr select 'complete-1-replay', to_jsonb(c) from private.complete_message_draft(pg_temp.k('job-1'),
  pg_temp.k('ai-1'), pg_temp.du('claim-3', 'claim_token'),
  'Submission person 1 built the build system at Example Tooling and wants to talk.',
  '["Example Tooling"]', 120, 30, 4) as c;
insert into tr select 'claim-after', to_jsonb(c) from private.claim_message_draft(pg_temp.k('job-1')) as c;
insert into tr select 'claim-unknown', to_jsonb(c) from private.claim_message_draft(pg_temp.tid(4444)) as c;
set local role provena_migrator;
select pg_temp.keep('draft-a', pg_temp.du('complete-1', 'draft_id'), null);

select ok(
  pg_temp.dv('claim-2', 'outcome') = 'claimed'
  and pg_temp.dv('claim-2', 'claim_token') <> pg_temp.dv('claim-1', 'claim_token')
  and pg_temp.dv('complete-old-token', 'outcome') = 'stale'
  and pg_temp.dv('fail-old-token', 'outcome') = 'stale'
  and pg_temp.dv('complete-wrong-run', 'outcome') = 'not_found',
  'an expired lease is reclaimed under a new token; the old token and another AI run are refused');
select is(pg_temp.dv('complete-expired', 'outcome'), 'recoverable',
  'the current token with an expired lease is recoverable, not completed');
select ok(
  pg_temp.dv('complete-1', 'outcome') = 'completed' and pg_temp.k('draft-a') is not null
  and pg_temp.dv('complete-1-replay', 'outcome') = 'replayed'
  and pg_temp.dv('claim-after', 'outcome') = 'stale'
  and pg_temp.dv('claim-unknown', 'outcome') = 'not_found',
  'completion writes a draft; a repeat replays; a finished job is stale and an unknown one not found');
select ok(
  (select draft.kind = 'submission_note' and draft.status = 'suggested'
     and draft.created_by_actor_kind = 'system' and draft.created_by_member_id is null
     and draft.ai_run_id = pg_temp.k('ai-1') and draft.conversation_id = pg_temp.k('c1')
     and draft.channel = 'email' and draft.candidacy_id = pg_temp.s(1, 'candidacy_id')
     and draft.body_text = 'Submission person 1 built the build system at Example Tooling and wants to talk.'
     and draft.regenerated_from_draft_id is null and draft.complaint_feedback_event_id is null
   from app.message_drafts as draft where draft.id = pg_temp.k('draft-a')),
  'C5: the draft row is written at completion as a system suggestion on the thread');
select is(
  (select pg_catalog.array_agg(source.source_type || ':' || source.display_label || ':' || source.source_id::text
     order by source.ordinal)
   from app.message_draft_sources as source where source.message_draft_id = pg_temp.k('draft-a')),
  array['profile_snapshot:profile:' || pg_temp.tid(1030)::text, 'message:reply:' || pg_temp.m('n1a')::text,
    'message:reply:' || pg_temp.m('n1b')::text],
  'the draft''s sources are copied from the AI run with their display labels');
select ok(
  (select run.status = 'succeeded' and run.output_json is null and run.cost_minor = 4
   from app.ai_runs as run where run.id = pg_temp.k('ai-1'))
  and (select job.status = 'succeeded' and job.produced_draft_id = pg_temp.k('draft-a')
         and job.active_candidacy_id is null and job.completed_at is not null
         and job.unverified_spans_json = '["Example Tooling"]'::jsonb
         and run.status = 'succeeded' and run.claim_token is null and run.lease_expires_at is null
       from app.message_draft_jobs as job join app.job_runs as run on run.id = job.job_run_id
       where job.id = pg_temp.k('job-1')),
  'completion stores no note text on the AI run, records unverified nouns on the job and frees the live slot');
select ok(exists(select 1 from app.audit_events
    where action = 'triage.message_draft_completed' and after_json ->> 'draftId' = pg_temp.k('draft-a')::text
      and after_json::text not like '%Example Tooling and wants%'),
  'completion is audited without the note');
select throws_ok(
  pg_catalog.format($sql$select * from private.complete_message_draft(%L, %L, %L, '   ', '[]', 1, 1, 0)$sql$,
    pg_temp.k('job-1'), pg_temp.k('ai-1'), pg_temp.dv('claim-3', 'claim_token')),
  '22023', null, 'a blank note is invalid worker input');
select throws_ok(
  pg_catalog.format($sql$select * from private.complete_message_draft(%L, %L, %L, 'A note.', '{"a": 1}', 1, 1, 0)$sql$,
    pg_temp.k('job-1'), pg_temp.k('ai-1'), pg_temp.dv('claim-3', 'claim_token')),
  '22023', null, 'unverified nouns that are not an array are invalid worker input');
select throws_ok(
  pg_catalog.format('update app.job_runs set status = ''processing'', completed_at = null where id = %L',
    (select job_run_id from app.message_draft_jobs where id = pg_temp.k('job-1'))),
  '23514',
  'new row for relation "job_runs" violates check constraint "job_runs_message_draft_shape_check"',
  'a drafting run cannot be processing without its claim token');

-- ---------------------------------------------------------------------------
-- Regeneration: the complaint is Feedback Event evidence
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rg-no-complaint', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5201), pg_temp.tid(900), 'submission_note', pg_temp.k('draft-a'), null, null, null) as r;
insert into tr select 'rg-reply-complaint', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5202), pg_temp.tid(900), 'submission_note', pg_temp.k('draft-a'),
  '["wrong_tone"]', null, null) as r;
insert into tr select 'rg-1', to_jsonb(r) from private.request_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.tid(5203), pg_temp.tid(900), 'submission_note', pg_temp.k('draft-a'),
  '["too_generic", "misses_what_they_said"]', 'Says nothing specific.', 'Mention the build system.') as r;
set local role provena_worker;
insert into tr select 'rg-1-claim', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rg-1', 'job_id')) as c;
insert into tr select 'rg-1-complete', to_jsonb(c) from private.complete_message_draft(pg_temp.du('rg-1', 'job_id'),
  pg_temp.du('rg-1', 'ai_run_id'), pg_temp.du('rg-1-claim', 'claim_token'),
  'Submission person 1 owns a build system end to end and is free on Tuesday.', '[]', 100, 20, 3) as c;
set local role provena_migrator;
select pg_temp.keep('draft-b', pg_temp.du('rg-1-complete', 'draft_id'), null);

select is(pg_temp.dv('rg-no-complaint', 'outcome') || ',' || pg_temp.dv('rg-reply-complaint', 'outcome'),
  'invalid_request,invalid_request',
  'a regeneration needs a complaint, and a reply-draft complaint is not a note complaint');
select ok(
  pg_temp.dv('rg-1', 'outcome') = 'created'
  and (select feedback.kind = 'draft_regenerate' and feedback.actor_kind = 'member'
         and feedback.actor_member_id = pg_temp.tid(12)
         and feedback.candidacy_id = pg_temp.s(1, 'candidacy_id')
         and feedback.source_type = 'message_draft' and feedback.source_id = pg_temp.k('draft-a')
         and feedback.reason_code = 'too_generic' and feedback.reason_text = 'Says nothing specific.'
         and feedback.structured_feedback_json = '{"schemaVersion": 1, "draftKind": "submission_note",
           "complaints": ["too_generic", "misses_what_they_said"], "wantedInstead": "Mention the build system."}'::jsonb
       from app.feedback_events as feedback where feedback.id = pg_temp.du('rg-1', 'feedback_event_id')),
  'V1-TRI-33: the complaint is a Member-actored draft_regenerate event about the exact previous draft');
select ok(
  (select job.trigger_kind = 'regenerate' and job.attempt_number = 2
     and job.previous_draft_id = pg_temp.k('draft-a')
     and job.complaint_feedback_event_id = pg_temp.du('rg-1', 'feedback_event_id')
     and job.requested_by_member_id = pg_temp.tid(12)
   from app.message_draft_jobs as job where job.id = pg_temp.du('rg-1', 'job_id'))
  and not exists(select 1 from app.audit_events
    where action = 'triage.message_draft_requested' and after_json::text like '%Says nothing specific%'),
  'the regeneration job is attempt two and points at the previous draft and its complaint; the audit has no text');
select is(pg_temp.d('rg-1-claim') #> '{input_json,regeneration}',
  '{"complaint": {"structuredFeedback": {"draftKind": "submission_note", "complaints": ["too_generic", "misses_what_they_said"],
     "wantedInstead": "Mention the build system."}, "text": "Says nothing specific."},
    "previousDraftText": "Submission person 1 built the build system at Example Tooling and wants to talk."}'::jsonb,
  'the regeneration input carries the complaint and the previous draft''s text');
select ok(
  (select draft.regenerated_from_draft_id = pg_temp.k('draft-a')
     and draft.complaint_feedback_event_id = pg_temp.du('rg-1', 'feedback_event_id')
     and draft.status = 'suggested'
   from app.message_drafts as draft where draft.id = pg_temp.k('draft-b'))
  and (select status = 'discarded' from app.message_drafts where id = pg_temp.k('draft-a')),
  'the regenerated draft records what it replaced and why; the replaced suggestion is discarded');
select throws_ok(
  pg_catalog.format($sql$insert into app.feedback_events(company_id, role_id, candidacy_id, kind, reason_code,
      actor_kind, actor_member_id, occurred_at, source_type, source_id)
    values (%L, %L, null, 'draft_regenerate', 'too_long', 'member', %L, now(), 'message_draft', %L)$sql$,
    pg_temp.tid(20), pg_temp.s(1, 'role_id'), pg_temp.tid(11), pg_temp.k('draft-a')),
  '23514', null,
  'a draft_regenerate event must name its candidacy');

-- ---------------------------------------------------------------------------
-- Failure and dead-letter
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr select 'rg-2', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5301), pg_temp.tid(900), 'submission_note', pg_temp.k('draft-b'),
  '["too_long"]', null, null) as r;
set local role provena_worker;
insert into tr select 'rg-2-claim-a', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rg-2', 'job_id')) as c;
insert into tr select 'rg-2-retryable', pg_catalog.jsonb_build_object('outcome', c.outcome) from private.fail_message_draft(pg_temp.du('rg-2', 'job_id'),
  pg_temp.du('rg-2', 'ai_run_id'), pg_temp.du('rg-2-claim-a', 'claim_token'), 'provider_rate_limited', true) as c;
set local role provena_migrator;
select ok(
  pg_temp.dv('rg-2-retryable', 'outcome') = 'failed'
  and (select job.status = 'pending' and job.completed_at is null and job.error_code is null
         and job.active_candidacy_id = job.candidacy_id and run.claim_token is null
       from app.message_draft_jobs as job join app.job_runs as run on run.id = job.job_run_id
       where job.id = pg_temp.du('rg-2', 'job_id')),
  'a retryable failure returns the job to pending, still live');
set local role provena_worker;
insert into tr select 'rg-2-claim-b', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rg-2', 'job_id')) as c;
insert into tr select 'rg-2-grounding', pg_catalog.jsonb_build_object('outcome', c.outcome) from private.fail_message_draft(pg_temp.du('rg-2', 'job_id'),
  pg_temp.du('rg-2', 'ai_run_id'), pg_temp.du('rg-2-claim-b', 'claim_token'), 'draft_grounding_refused', false) as c;
set local role provena_migrator;
select ok(
  pg_temp.dv('rg-2-grounding', 'outcome') = 'failed'
  and (select job.status = 'failed' and job.error_code = 'draft_grounding_refused'
         and job.completed_at is not null and job.active_candidacy_id is null
         and job.produced_draft_id is null and ai.status = 'failed'
       from app.message_draft_jobs as job join app.ai_runs as ai on ai.id = job.ai_run_id
       where job.id = pg_temp.du('rg-2', 'job_id'))
  and (select status = 'suggested' from app.message_drafts where id = pg_temp.k('draft-b'))
  and exists(select 1 from app.audit_events where action = 'triage.message_draft_failed'
    and resource_id = pg_temp.du('rg-2', 'job_id')),
  'a grounding refusal ends the job with its code, writes no draft and leaves the current draft standing');
select throws_ok(
  pg_catalog.format($sql$select * from private.fail_message_draft(%L, %L, %L, 'not_a_code', false)$sql$,
    pg_temp.dv('rg-2', 'job_id'), pg_temp.dv('rg-2', 'ai_run_id'), pg_temp.tid(4545)),
  '22023', null, 'an unknown failure code is invalid worker input');
select throws_ok(
  pg_catalog.format($sql$select * from private.fail_message_draft(%L, %L, %L, 'workflow_retries_exhausted', false)$sql$,
    pg_temp.dv('rg-2', 'job_id'), pg_temp.dv('rg-2', 'ai_run_id'), pg_temp.tid(4545)),
  '22023', null, 'exhausted retries belong to dead-letter, not to fail');

set local role provena_web;
insert into tr select 'rg-3', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.tid(5302), pg_temp.tid(900), 'submission_note', pg_temp.k('draft-b'),
  '["inaccurate"]', null, null) as r;
set local role provena_worker;
insert into tr select 'rg-3-claim', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rg-3', 'job_id')) as c;
insert into tr select 'rg-3-dead-busy', to_jsonb(c) from private.dead_letter_message_draft(pg_temp.du('rg-3', 'job_id')) as c;
set local role provena_migrator;
select pg_temp.expire_lease(pg_temp.du('rg-3', 'job_id'));
set local role provena_worker;
insert into tr select 'rg-3-dead', to_jsonb(c) from private.dead_letter_message_draft(pg_temp.du('rg-3', 'job_id')) as c;
insert into tr select 'rg-3-dead-replay', to_jsonb(c) from private.dead_letter_message_draft(pg_temp.du('rg-3', 'job_id')) as c;
insert into tr select 'dead-unknown', to_jsonb(c) from private.dead_letter_message_draft(pg_temp.tid(4646)) as c;
set local role provena_migrator;

select ok(
  pg_temp.dv('rg-3', 'outcome') = 'created'
  and (select attempt_number = 4 from app.message_draft_jobs where id = pg_temp.du('rg-3', 'job_id'))
  and pg_temp.dv('rg-3-dead-busy', 'outcome') = 'busy'
  and pg_temp.dv('rg-3-dead-busy', 'retry_at') = pg_temp.dv('rg-3-claim', 'lease_expires_at'),
  'after a terminal failure a new request is attempt four, and dead-letter waits for its live lease');
select ok(
  pg_temp.dv('rg-3-dead', 'outcome') = 'dead_lettered'
  and (select job.status = 'dead_lettered' and job.error_code = 'workflow_retries_exhausted'
         and job.active_candidacy_id is null and run.status = 'dead_lettered' and run.claim_token is null
         and ai.status = 'dead_lettered'
       from app.message_draft_jobs as job
       join app.job_runs as run on run.id = job.job_run_id
       join app.ai_runs as ai on ai.id = job.ai_run_id
       where job.id = pg_temp.du('rg-3', 'job_id'))
  and pg_temp.dv('rg-3-dead-replay', 'outcome') = 'replayed'
  and pg_temp.dv('dead-unknown', 'outcome') = 'not_found',
  'dead-letter ends the job, run and AI run with exhausted retries; a repeat replays');

-- A reply whose body has not arrived yet (Instantly's webhook carries none)
-- cannot ground a note and has no content to checksum.
set local role provena_worker;
select pg_temp.reply(3, 'n3-bodyless', '', now() - interval '1 hour', true);
set local role provena_migrator;
select lives_ok(
  pg_catalog.format($sql$insert into tr select 'rq-3-bodyless', to_jsonb(r)
    from private.request_message_draft(%L, %L, %L, %L, %L, 'submission_note', null, null, null, null) as r$sql$,
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c3'), pg_temp.tid(5351), pg_temp.tid(900)),
  'a draft request on a thread holding a body-less inbound reply does not fail');
select ok(
  pg_temp.dv('rq-3-bodyless', 'outcome') = 'created'
  and (select pg_catalog.array_agg(source.source_id order by source.ordinal)
       from app.ai_run_sources as source
       where source.ai_run_id = pg_temp.du('rq-3-bodyless', 'ai_run_id') and source.source_type = 'message')
    = array[pg_temp.m('n3')],
  'only inbound messages whose content is available are drafting sources');

-- Slot 2's note, submitted unchanged later.
select pg_temp.draft_to_completion('draft-2', pg_temp.k('c2'), pg_temp.tid(5401), null, null, null,
  'Submission person 2 replied and is worth a conversation.');

-- ---------------------------------------------------------------------------
-- The draft-state read
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values
  ('state-1', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1'), 'submission_note')),
  ('state-5', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c5'), 'submission_note')),
  ('state-u1', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('cu1'), 'submission_note')),
  ('state-bad-kind', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1'), 'intro_email')),
  ('state-revoked', private.load_triage_message_draft_state(pg_temp.tid(13), pg_temp.tid(3), pg_temp.k('c1'), 'submission_note')),
  ('state-unknown', private.load_triage_message_draft_state(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(4242), 'submission_note'));
set local role provena_migrator;

select ok(
  pg_temp.d('state-1') ->> 'outcome' = 'loaded'
  and (select job.status::text = pg_temp.d('state-1') #>> '{job,status}'
         and job.error_code is not distinct from pg_temp.d('state-1') #>> '{job,errorCode}'
         and job.attempt_number = (pg_temp.d('state-1') #>> '{job,attemptNumber}')::integer
         and job.trigger_kind = pg_temp.d('state-1') #>> '{job,triggerKind}'
       from app.message_draft_jobs as job
       where job.id = (pg_temp.d('state-1') #>> '{job,jobId}')::uuid
         and job.candidacy_id = pg_temp.s(1, 'candidacy_id') and job.kind = 'submission_note')
  and pg_temp.d('state-1') #>> '{draft,draftId}' = pg_temp.k('draft-b')::text
  and pg_temp.d('state-1') #>> '{draft,regeneratedFromDraftId}' = pg_temp.k('draft-a')::text
  and pg_temp.d('state-1') #> '{draft,unverifiedProperNouns}' = '[]'::jsonb,
  -- Every job here shares one transaction's created_at, so which of them is
  -- newest is a tie this suite cannot order; the job shown must be this
  -- candidacy's own and read exactly as stored.
  'the draft state shows one of the candidacy''s jobs as stored, and the draft still standing');
select is(pg_temp.d('state-1') -> 'included',
  '{"profileSnapshotAvailable": true, "linkedinUrl": "https://linkedin.com/in/submission-one",
    "transcriptMessageCount": 3, "clientReviewEnabled": true}'::jsonb,
  'TS40: the included facts are the profile, the normalised LinkedIn URL Submit would store, three transcript messages and client review');
select ok(
  pg_temp.d('state-5') -> 'job' = 'null'::jsonb and pg_temp.d('state-5') -> 'draft' = 'null'::jsonb
  and pg_temp.d('state-5') #> '{included,profileSnapshotAvailable}' = 'false'::jsonb
  and pg_temp.d('state-5') #> '{included,linkedinUrl}' = 'null'::jsonb,
  'a thread with no draft yet and no profile says so');
select is(
  (pg_temp.d('state-u1') ->> 'outcome') || ',' || (pg_temp.d('state-bad-kind') ->> 'outcome') || ','
    || (pg_temp.d('state-revoked') ->> 'outcome') || ',' || (pg_temp.d('state-unknown') ->> 'outcome'),
  'thread_unmatched,invalid_request,actor_forbidden,not_found',
  'the draft-state read refuses unmatched threads, unknown kinds, revoked Members and unknown threads');

-- ---------------------------------------------------------------------------
-- Submit-and-hold (E2, E3, T4, T20, T35)
-- ---------------------------------------------------------------------------

insert into tk select 'events-1', null, pg_catalog.count(*) from app.candidate_state_events
where candidacy_id = pg_temp.s(1, 'candidacy_id');
select pg_temp.keep_thread('c1', pg_temp.k('c1'));
select pg_temp.keep_thread('c3', pg_temp.k('c3'));
select pg_temp.keep_thread('c6', pg_temp.k('c6'));
set local role provena_web;
insert into tr select 'sb-blank', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6001), pg_temp.tid(900), '   ', null) as r;
insert into tr select 'sb-too-long', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6002), pg_temp.tid(900), pg_catalog.repeat('n', 4001), null) as r;
insert into tr select 'sb-discarded', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6003), pg_temp.tid(900), 'A note.', pg_temp.k('draft-a')) as r;
insert into tr select 'sb-other-candidacy-draft', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6004), pg_temp.tid(900), 'A note.', pg_temp.k('draft-2')) as r;
insert into tr select 'sb-stale', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c1'), pg_temp.kn('c1') + 1, pg_temp.tid(6005), pg_temp.tid(900), 'A note.', null) as r;
insert into tr select 'sb-unapproved', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c3'), pg_temp.kn('c3'),
  pg_temp.tid(6006), pg_temp.tid(900), 'A note.', null) as r;
insert into tr select 'sb-unmatched', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('cu1'), pg_temp.kn('cu1'), pg_temp.tid(6007), pg_temp.tid(900), 'A note.', null) as r;
insert into tr select 'sb-closed', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c6'), pg_temp.kn('c6'),
  pg_temp.tid(6008), pg_temp.tid(900), 'A note.', null) as r;
insert into tr select 'sb-revoked', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(13), pg_temp.tid(3),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6009), pg_temp.tid(900), 'A note.', null) as r;
set local role provena_migrator;

select is(pg_temp.dv('sb-blank', 'outcome') || ',' || pg_temp.dv('sb-too-long', 'outcome'),
  'invalid_request,invalid_request', 'a blank note and a note over 4,000 characters are invalid');
select is(pg_temp.dv('sb-discarded', 'outcome') || ',' || pg_temp.dv('sb-other-candidacy-draft', 'outcome'),
  'draft_not_usable,draft_not_usable', 'a discarded draft and another candidacy''s draft cannot be submitted');
select ok(pg_temp.dv('sb-stale', 'outcome') = 'triage_conflict'
    and (pg_temp.dv('sb-stale', 'triage_lock_version'))::bigint = pg_temp.kn('c1'),
  'a stale version conflicts');
select is(pg_temp.dv('sb-unapproved', 'outcome'), 'role_brain_unapproved',
  'a Role with no approved Brain cannot hold a submission');
select is(
  pg_temp.dv('sb-unmatched', 'outcome') || ',' || pg_temp.dv('sb-closed', 'outcome') || ','
    || pg_temp.dv('sb-revoked', 'outcome'),
  'thread_unmatched,thread_closed,actor_forbidden',
  'Submit refuses an unmatched thread, a closed thread and a revoked Member');
select is((select pg_catalog.count(*)::integer from app.submissions), 0, 'no refusal wrote a submission');

set local role provena_web;
insert into tr select 'sb-1', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6101), pg_temp.tid(900),
  '  Submission person 1 owns a build system end to end and can talk on Tuesday.  ', pg_temp.k('draft-b')) as r;
insert into tr select 'sb-1-replay', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1'), pg_temp.tid(6101), pg_temp.tid(900),
  '  Submission person 1 owns a build system end to end and can talk on Tuesday.  ', pg_temp.k('draft-b')) as r;
insert into tr select 'sb-2', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6102), pg_temp.tid(900),
  'Submission person 2 replied and is worth a conversation.', pg_temp.k('draft-2')) as r;
set local role provena_migrator;
select pg_temp.keep('sub-1', pg_temp.du('sb-1', 'submission_id'), null);

select ok(
  pg_temp.dv('sb-1', 'outcome') = 'submitted'
  and (pg_temp.dv('sb-1', 'triage_lock_version'))::bigint = pg_temp.kn('c1') + 1
  and (select submission.status = 'awaiting_delivery' and submission.attempt_number = 1
         and submission.review_mode = 'required'
         and submission.role_brain_version_id = (select latest_approved_version_id from app.role_brains
           where role_id = pg_temp.s(1, 'role_id'))
         and submission.note_text = 'Submission person 1 owns a build system end to end and can talk on Tuesday.'
         and submission.source_draft_id = pg_temp.k('draft-b')
         and submission.submitted_by_member_id = pg_temp.tid(11)
         and submission.post_requested_at = pg_catalog.transaction_timestamp()
         and submission.submitted_from_reply_message_id = pg_temp.m('n1b')
         and submission.linkedin_url_snapshot = 'https://linkedin.com/in/submission-one'
         and submission.posted_at is null and submission.decided_at is null
       from app.submissions as submission where submission.id = pg_temp.k('sub-1')),
  'E2: Submit holds an awaiting-delivery submission with the approved Brain, the note, the draft and the normalised LinkedIn URL, skipping an identifier that is not a profile link');
select throws_ok(
  pg_catalog.format($sql$update app.submissions set linkedin_url_snapshot = %L where id = %L$sql$,
    'https://www.linkedin.com/in/submission-one', pg_temp.k('sub-1')),
  '23514',
  'new row for relation "submissions" violates check constraint "submissions_linkedin_url_snapshot_check"',
  'a LinkedIn snapshot is stored only in the normal form, as an https link');
select is(
  (select pg_catalog.array_agg(snapshot.ordinal::text || ':' || snapshot.message_id::text order by snapshot.ordinal)
   from app.submission_transcript_messages as snapshot where snapshot.submission_id = pg_temp.k('sub-1')),
  array['0:' || pg_temp.tid(700)::text, '1:' || pg_temp.m('n1a')::text, '2:' || pg_temp.m('n1b')::text],
  'T20: the transcript snapshot is every inbound and outbound message of the thread in order');
select throws_ok(
  pg_catalog.format('update app.submission_transcript_messages set ordinal = 9 where submission_id = %L and ordinal = 0',
    pg_temp.k('sub-1')),
  '55000', null, 'the transcript snapshot cannot be rewritten');
select throws_ok(
  pg_catalog.format('delete from app.submission_transcript_messages where submission_id = %L', pg_temp.k('sub-1')),
  '55000', null, 'the transcript snapshot cannot be deleted');
select ok(
  (select draft.status = 'approved' and draft.submission_id = pg_temp.k('sub-1')
     and draft.edited_by_member_id = pg_temp.tid(11) and draft.edited_at = pg_catalog.transaction_timestamp()
   from app.message_drafts as draft where draft.id = pg_temp.k('draft-b')),
  'the source draft is approved into the submission and stamped as edited because the note differs');
select ok(
  (select conversation.triage_state = 'handled' and conversation.close_outcome = 'submitted'
     and conversation.close_reason_summary is null and conversation.close_reason_source is null
   from app.conversations as conversation where conversation.id = pg_temp.k('c1'))
  and (select reply.triage_status = 'handled' and reply.close_outcome = 'submitted'
       from app.replies as reply where reply.message_id = pg_temp.m('n1b')),
  'the thread and its latest reply close as submitted, with no close reason');
select ok(
  (select pg_catalog.count(*) from app.candidate_state_events
   where candidacy_id = pg_temp.s(1, 'candidacy_id')) = pg_temp.kn('events-1')
  and (select current_pipeline_state = 'replied' from app.candidacies where id = pg_temp.s(1, 'candidacy_id')),
  'T4: Submit moves no candidacy: it stays replied with no new state event');
select ok(
  pg_temp.dv('sb-1-replay', 'was_replayed') = 'true'
  and pg_temp.dv('sb-1-replay', 'submission_id') = pg_temp.dv('sb-1', 'submission_id')
  and (select pg_catalog.count(*) = 1 from app.submissions where candidacy_id = pg_temp.s(1, 'candidacy_id')),
  'a lost-response retry replays without a second submission');
select ok(exists(select 1 from app.audit_events
    where action = 'triage.thread_submitted' and resource_id = pg_temp.k('c1')
      and after_json ->> 'submissionId' = pg_temp.k('sub-1')::text
      and after_json ->> 'transcriptMessageCount' = '3' and after_json ->> 'hasLinkedin' = 'true'
      and after_json::text not like '%build system%'),
  'Submit is audited with counts and without the note');
select ok(
  pg_temp.dv('sb-2', 'outcome') = 'submitted'
  and (select submission.review_mode = 'bypassed' and submission.linkedin_url_snapshot is null
       from app.submissions as submission where submission.id = pg_temp.du('sb-2', 'submission_id'))
  and (select draft.status = 'approved' and draft.edited_by_member_id is null and draft.edited_at is null
       from app.message_drafts as draft where draft.id = pg_temp.k('draft-2')),
  'T35: with client review off the submission bypasses review, has no LinkedIn on file, and an unchanged draft is not stamped as edited');

-- One submission in flight per candidacy, across two threads of that candidacy.
set local role provena_web;
insert into tr select 'sb-4t', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c4t'), pg_temp.kn('c4t'), pg_temp.tid(6201), pg_temp.tid(900), 'Written by hand.', null) as r;
insert into tr select 'sb-4s', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c4s'), pg_temp.kn('c4s'), pg_temp.tid(6202), pg_temp.tid(900), 'Written again.', null) as r;
insert into tr values ('thread-4s', private.load_triage_thread(pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c4s')));
set local role provena_migrator;

select ok(
  pg_temp.dv('sb-4t', 'outcome') = 'submitted'
  and (select source_draft_id is null from app.submissions where id = pg_temp.du('sb-4t', 'submission_id'))
  and pg_temp.dv('sb-4s', 'outcome') = 'submission_in_flight'
  and (select pg_catalog.count(*) = 1 from app.submissions where candidacy_id = pg_temp.s(4, 'candidacy_id'))
  and (select triage_state <> 'handled' from app.conversations where id = pg_temp.k('c4s')),
  'E3: a written-by-hand Submit holds; Submit on the candidacy''s other thread is refused by name and writes nothing');
select is(pg_temp.d('thread-4s') #> '{thread,actionRow,submissionInFlight}', 'true'::jsonb,
  'T21: the other thread reads the submission as in flight');
select throws_ok(
  pg_catalog.format($sql$insert into app.submissions(candidacy_id, attempt_number, role_id, company_id,
      review_mode, role_brain_version_id, status, note_text, submitted_by_member_id, post_requested_at,
      submitted_from_reply_message_id)
    select %L, 2, role_id, company_id, review_mode, role_brain_version_id, 'awaiting_delivery',
      'Direct.', submitted_by_member_id, now(), submitted_from_reply_message_id
    from app.submissions where id = %L$sql$,
    pg_temp.s(4, 'candidacy_id'), pg_temp.dv('sb-4t', 'submission_id')),
  '23505',
  'duplicate key value violates unique constraint "submissions_one_open_post_idx"',
  'the database refuses a second in-flight submission, not only the command');
select throws_ok(
  pg_catalog.format($sql$insert into app.submissions(candidacy_id, attempt_number, role_id, company_id,
      review_mode, role_brain_version_id, status, note_text, submitted_by_member_id, post_requested_at)
    values (%L, 1, %L, %L, 'required', %L, 'awaiting_delivery', 'Direct.', %L, now())$sql$,
    pg_temp.s(5, 'candidacy_id'), pg_temp.s(5, 'role_id'), pg_temp.tid(20),
    pg_temp.tid(5021), pg_temp.tid(11)),
  '23514',
  'new row for relation "submissions" violates check constraint "submissions_triage_origin_check"',
  'an awaiting-delivery submission exists only with the reply it was submitted from');

-- A new reply reopens the submitted thread. Delivery is not built, so the
-- first submission stays in flight and Submit is still refused.
set local role provena_worker;
select pg_temp.reply(1, 'n1c', 'Any news?', now() - interval '30 minutes');
set local role provena_migrator;
select pg_temp.keep_thread('c1-reopened', pg_temp.k('c1'));
set local role provena_web;
insert into tr select 'sb-1-reopened', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c1'), pg_temp.kn('c1-reopened'), pg_temp.tid(6301), pg_temp.tid(900), 'Again.', null) as r;
insert into tr values ('thread-1-reopened', private.load_triage_thread(pg_temp.tid(11), pg_temp.tid(1), pg_temp.k('c1')));
set local role provena_migrator;

select ok(
  (select triage_state = 'unread' and reopened_from_outcome = 'submitted' from app.conversations where id = pg_temp.k('c1'))
  and pg_temp.dv('sb-1-reopened', 'outcome') = 'submission_in_flight',
  'TS26: a reopened submitted thread is open, but Submit stays refused while the submission is in flight');
select ok(
  pg_temp.d('thread-1-reopened') #>> '{thread,closing,submissionId}' = pg_temp.k('sub-1')::text
  and pg_temp.d('thread-1-reopened') #>> '{thread,closing,submissionNote}'
    = 'Submission person 1 owns a build system end to end and can talk on Tuesday.'
  and pg_temp.d('thread-1-reopened') #> '{thread,actionRow,submissionInFlight}' = 'true'::jsonb,
  'the thread read resolves the submission and its note by the handled time, and shows it in flight');

-- Slot 2's submission settles (delivery is not built, so it is written
-- directly) and a new reply reopens the thread. Its draft already carries that
-- submission and is refused by name rather than carried into a second one.
update app.submissions set status = 'post_failed' where id = pg_temp.du('sb-2', 'submission_id');
set local role provena_worker;
select pg_temp.reply(2, 'n2b', 'Following up.', now() - interval '20 minutes');
set local role provena_migrator;
select pg_temp.keep_thread('c2-reopened', pg_temp.k('c2'));
set local role provena_web;
insert into tr select 'sb-2-draft-reused', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c2'), pg_temp.kn('c2-reopened'), pg_temp.tid(6350), pg_temp.tid(900),
  'Submission person 2 replied and is worth a conversation.', pg_temp.k('draft-2')) as r;
set local role provena_migrator;
select ok(
  pg_temp.dv('sb-2-draft-reused', 'outcome') = 'draft_already_submitted'
  and (select pg_catalog.count(*) = 1 from app.submissions where candidacy_id = pg_temp.s(2, 'candidacy_id'))
  and (select draft.submission_id = pg_temp.du('sb-2', 'submission_id')
       from app.message_drafts as draft where draft.id = pg_temp.k('draft-2'))
  and (select triage_state <> 'handled' from app.conversations where id = pg_temp.k('c2')),
  'a draft an earlier submission used is refused by name, and keeps pointing at that submission');

-- A queued draft whose thread closes, or whose Role is archived, before the
-- worker claims it is finished without a provider call.
select pg_temp.keep_thread('c3-now', pg_temp.k('c3'));
set local role provena_web;
insert into tr select 'dc-3', to_jsonb(r) from private.decline_triage_thread(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c3'), pg_temp.kn('c3-now'),
  pg_temp.tid(6360), pg_temp.tid(900), '["too_senior"]', null) as r;
insert into tr select 'rq-7-queued', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.tid(6361), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
set local role provena_migrator;
update app.roles set status = 'archived', archived_at = now() where id = pg_temp.s(7, 'role_id');
set local role provena_worker;
insert into tr select 'claim-3-closed', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rq-3-bodyless', 'job_id')) as c;
insert into tr select 'claim-7-archived', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rq-7-queued', 'job_id')) as c;
insert into tr select 'claim-3-again', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rq-3-bodyless', 'job_id')) as c;
set local role provena_migrator;
select ok(
  pg_temp.dv('dc-3', 'outcome') = 'declined' and pg_temp.dv('rq-7-queued', 'outcome') = 'created'
  and pg_temp.dv('claim-3-closed', 'outcome') = 'stale' and pg_temp.dv('claim-3-closed', 'claim_token') is null
  and pg_temp.dv('claim-7-archived', 'outcome') = 'stale' and pg_temp.dv('claim-7-archived', 'claim_token') is null
  and pg_temp.dv('claim-3-again', 'outcome') = 'stale',
  'a claim for a closed thread or an archived Role is stale, and stays stale');
select is(
  (select pg_catalog.array_agg(job.status::text || ':' || run.status::text || ':' || ai.status::text || ':'
     || (job.completed_at is not null)::text || ':' || (job.active_candidacy_id is null)::text || ':'
     || (run.claim_token is null)::text || ':' || (ai.started_at is null)::text order by job.id)
   from app.message_draft_jobs as job
   join app.job_runs as run on run.id = job.job_run_id
   join app.ai_runs as ai on ai.id = job.ai_run_id
   where job.id in (pg_temp.du('rq-3-bodyless', 'job_id'), pg_temp.du('rq-7-queued', 'job_id'))),
  array['cancelled:cancelled:cancelled:true:true:true:true', 'cancelled:cancelled:cancelled:true:true:true:true'],
  'both jobs, their runs and their AI runs are cancelled without ever starting, freeing the live slot');

-- Archived Role.
set local role provena_web;
insert into tr select 'sb-7-archived', to_jsonb(r) from private.submit_from_triage(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.kn('c7'), pg_temp.tid(6401), pg_temp.tid(900), 'A note.', null) as r;
insert into tr select 'rq-7-archived', to_jsonb(r) from private.request_message_draft(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.k('c7'), pg_temp.tid(6402), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
set local role provena_migrator;
select is(pg_temp.dv('sb-7-archived', 'outcome') || ',' || pg_temp.dv('rq-7-archived', 'outcome'),
  'not_found,not_found', 'Submit and a draft request refuse a thread whose Role is archived');

-- ---------------------------------------------------------------------------
-- Submissions awaiting delivery, per Role
-- ---------------------------------------------------------------------------

set local role provena_web;
insert into tr values
  ('awaiting-1', private.load_role_submissions_awaiting_delivery(pg_temp.tid(11), pg_temp.tid(1), pg_temp.s(1, 'role_id'))),
  ('awaiting-3', private.load_role_submissions_awaiting_delivery(pg_temp.tid(11), pg_temp.tid(1), pg_temp.s(3, 'role_id'))),
  ('awaiting-revoked', private.load_role_submissions_awaiting_delivery(pg_temp.tid(13), pg_temp.tid(3), pg_temp.s(1, 'role_id'))),
  ('awaiting-unknown', private.load_role_submissions_awaiting_delivery(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(4242))),
  ('awaiting-null', private.load_role_submissions_awaiting_delivery(pg_temp.tid(11), pg_temp.tid(1), null));
set local role provena_migrator;

select is(pg_temp.d('awaiting-1') -> 'rows',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'submissionId', pg_temp.k('sub-1'), 'candidacyId', pg_temp.s(1, 'candidacy_id'),
    'candidateName', 'Submission person 1', 'submittedAt', pg_catalog.transaction_timestamp(),
    'submittedByDisplayName', 'Submission synthetic CPL', 'conversationId', pg_temp.k('c1'),
    'reviewMode', 'required')),
  'E4: the Role lists its one awaiting submission with a link to the thread and no note body');
select ok(
  pg_temp.d('awaiting-3') ->> 'outcome' = 'loaded' and pg_temp.d('awaiting-3') -> 'rows' = '[]'::jsonb,
  'another Role''s submissions never appear');
select is(
  (pg_temp.d('awaiting-revoked') ->> 'outcome') || ',' || (pg_temp.d('awaiting-unknown') ->> 'outcome') || ','
    || (pg_temp.d('awaiting-null') ->> 'outcome'),
  'actor_forbidden,not_found,invalid_request',
  'the awaiting-delivery read refuses a revoked Member, an unknown Role and a missing Role');

-- New requests pin the complete profile and approved Brain. Clearing the
-- approval pointer after enqueue must not change that queued context.
insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,structured_value_json,ordinal,origin_kind,created_by_member_id)
values
  (pg_temp.tid(4021),'submission-must-have','must_have','Outbound prospecting experience','{"minimumYears":2}',0,'human_authored',pg_temp.tid(11)),
  (pg_temp.tid(4021),'submission-selling-point','selling_point','Sell a technical product',null,0,'human_authored',pg_temp.tid(11)),
  (pg_temp.tid(4021),'submission-anti-pattern','anti_pattern','Avoid unsupported quota claims',null,0,'human_authored',pg_temp.tid(11));
select is(pg_catalog.jsonb_array_length(private.triage_submission_role_brain_text(pg_temp.tid(4021))::jsonb->'items'),3,
  'full Brain includes requirements, selling points and anti-patterns');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(private.triage_submission_role_brain_text(pg_temp.tid(4021))::jsonb->'items')item
  where item->>'section'='must_have' and item->'structuredValue'='{"minimumYears":2}'::jsonb),
  'Brain context retains structured requirement values');
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set retired_at = now() where capability = 'triage_submission_note' and version_number in (1,3) and activated_at is not null;
update app.ai_prompt_versions set activated_at = now(), retired_at = null where capability = 'triage_submission_note' and version_number = 2;
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
set local role provena_web;
insert into tr select 'rq-v2', to_jsonb(r) from private.request_message_draft(pg_temp.tid(12), pg_temp.tid(2),
  pg_temp.k('c4s'), pg_temp.tid(6501), pg_temp.tid(900), 'submission_note', null, null, null, null) as r;
set local role provena_migrator;
select is(pg_temp.dv('rq-v2', 'outcome'), 'created', 'v2 request is accepted through the authorized Member door');
select ok((select run.prompt_version_id = 'b7000000-0000-4000-8000-000000000004'
  and run.input_manifest_json ? 'roleBrainVersionId'
  from app.ai_runs run where run.id = pg_temp.du('rq-v2', 'ai_run_id')), 'v2 manifest pins the new prompt and approved Brain ID');
select ok((select count(*) = 1 from app.ai_run_sources source where source.ai_run_id = pg_temp.du('rq-v2', 'ai_run_id')
  and source.source_type = 'role_brain_version'), 'approved Brain is an explicit source');
update app.role_brains set latest_approved_version_id = null where role_id = pg_temp.s(4, 'role_id');
set local role provena_worker;
insert into tr select 'claim-v2', to_jsonb(c) from private.claim_message_draft(pg_temp.du('rq-v2', 'job_id')) as c;
set local role provena_migrator;
select ok(pg_temp.dv('claim-v2', 'outcome') = 'claimed'
  and pg_temp.d('claim-v2')->'input_json'->>'profileSnapshotText' = (
    select private.triage_submission_profile_text(source.source_id) from app.ai_run_sources source
    where source.ai_run_id = pg_temp.du('rq-v2', 'ai_run_id') and source.source_type = 'profile_snapshot'),
  'worker receives the complete pinned profile');
select is(pg_temp.d('claim-v2')->'input_json'->>'roleBrainText', (
    select private.triage_submission_role_brain_text(source.source_id) from app.ai_run_sources source
    where source.ai_run_id = pg_temp.du('rq-v2', 'ai_run_id') and source.source_type = 'role_brain_version'),
  'worker receives the original approved Brain even after approval pointer changes');

select * from finish();
rollback;
