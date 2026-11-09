-- Slack card preview and per-submission logo removal, on synthetic Triage fixtures.
begin;
select plan(49);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('24400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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
  (pg_temp.tid(11), pg_temp.tid(1), 'preview-cpl-one@example.test', 'Preview synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'preview-cpl-two@example.test', 'Preview second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'preview-cpl-revoked@example.test', 'Preview revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Preview Company A', 'slack-preview-company-a', 'UTC', pg_temp.tid(11));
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
create function pg_temp.slot(p_slot integer)
returns void language plpgsql as $fn$
declare
  company uuid := pg_temp.tid(20);
  person uuid := pg_temp.tid(9000 + p_slot);
  email text := 'lead.p' || p_slot || '@example.test';
  local_part text := 'previewer' || p_slot;
  domain_name text := 'slack-preview-' || p_slot || '.example.test';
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
    values (rid, company, 'Preview fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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

  insert into app.people(id, full_name) values (person, 'Preview person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'slack-preview-fixture-' || p_slot,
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
      'slack-preview-campaign-' || p_slot, '{}', now());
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
      'slack-preview-enrollment-' || p_slot);
  insert into app.sending_address_ownership(
    sending_inbox_id, company_id, normalized_email, person_id,
    provider_campaign_id, sequence_enrollment_id, claimed_at)
    values (iid, company, private.normalize_email(email), person, pcid, eid,
      now() - interval '90 minutes');

  insert into app.role_brains(id, role_id) values (brain_id, rid);
  insert into app.role_brain_versions(
    id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (version_id, brain_id, 1, 'human_edit', 1, 'preview-fixture-checksum', '{}', pg_temp.tid(11));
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
    pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'preview-msg-' || p_key,
    p_at, null, pg_temp.sha('preview-reply-' || p_key), s.enrollment_id, null,
    pg_temp.tid(900), null, 'slack-preview-campaign-' || p_slot, s.mailbox_address,
    s.lead_email, null, 'preview-msg-' || p_key, null, p_body, false,
    'Re: Synthetic subject', s.lead_email, false) as observed;
  select * into recorded
  from private.record_reply(
    s.enrollment_id, observation, pg_temp.tid(30), s.provider_campaign_id, s.lead_email,
    s.mailbox_address, null, 'preview-msg-' || p_key, null, p_body, false,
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

create function pg_temp.submit(p_label text, p_thread text, p_key integer, p_remove boolean)
returns void language plpgsql as $fn$
begin
  insert into tr select p_label, to_jsonb(submitted) from private.submit_from_triage(
    pg_temp.tid(11), pg_temp.tid(1), pg_temp.k(p_thread), pg_temp.kn(p_thread),
    pg_temp.tid(p_key), pg_temp.tid(900), 'Synthetic note for ' || p_thread || '.', null,
    p_remove) as submitted;
end
$fn$;

create function pg_temp.preview(p_label text, p_member integer, p_user integer, p_thread uuid)
returns void language plpgsql as $fn$
begin
  insert into tr values (p_label, private.load_triage_submission_card_preview(
    pg_temp.tid(p_member), pg_temp.tid(p_user), p_thread));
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

-- Slot 1: logo removed. Slot 2: logo kept, replays and the rolling wrapper.
-- Slot 3: refusals.
select pg_temp.slot(slot) from pg_catalog.generate_series(1, 3) as slot;
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
select pg_temp.tid(1030 + slot), pg_temp.s(slot, 'person_id'), 1, 'Preview person ' || slot,
  'Staff engineer building developer tooling', 'Example Tooling', 'Staff Engineer',
  '{"currentEmployment":[{"companyId":244001,"employerName":"Example Tooling"}]}',
  pg_catalog.repeat('a', 64), now() - interval '1 day', 'https://media.example.invalid/person-' || slot || '.jpg'
from pg_catalog.unnest(array[1, 2]) as slot;
update app.people set current_profile_snapshot_id = pg_temp.tid(1030 + slot.n)
from pg_catalog.unnest(array[1, 2]) as slot(n) where id = pg_temp.s(slot.n, 'person_id');
insert into app.company_facts(provider, provider_company_id, name, logo_url)
values ('crust', '244001', 'Example Tooling', 'https://media.example.invalid/company.jpg');
insert into app.person_identifiers(person_id, kind, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.s(1, 'person_id'), 'linkedin_url', 'https://www.linkedin.com/in/preview-one',
  'linkedin.com/in/preview-one', true, now() - interval '3 hours', now() - interval '3 hours');

set local role provena_worker;
select pg_temp.reply(slot, 'p' || slot, 'Synthetic reply from slot ' || slot || '.', now() - interval '3 hours')
from pg_catalog.generate_series(1, 3) as slot;
set local role provena_migrator;
create temporary table tgen(message_id uuid primary key, generation integer) on commit drop;
grant select on tgen to provena_worker;
insert into tgen select message_id, dispatch_generation from app.reply_classification_handoffs
where message_id in (select message_id from tm);
set local role provena_worker;
select pg_temp.accept(key) from pg_catalog.unnest(array['p1', 'p2', 'p3']) as key;
set local role provena_migrator;
select pg_temp.keep_thread('c' || slot, pg_temp.conv(pg_temp.m('p' || slot)))
from pg_catalog.generate_series(1, 3) as slot;

-- ---------------------------------------------------------------------------
-- Structure and privileges
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261104221555'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the preview revision keeps the serving runtime floor');
select ok(private.slack_transcript_formatter_version() = 3
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.slack_card_visuals(uuid)'::pg_catalog.regprocedure),
      'google.com/s2/favicons') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.slack_card_visuals(uuid)'::pg_catalog.regprocedure),
      'private.is_employer_identity_domain(') > 0,
  'new snapshots select the readable version-3 formatter and keep the favicon service and identity filter');
select col_not_null('app', 'submissions', 'employer_logo_removed',
  'every submission records whether its logo was removed');
select col_default_is('app', 'submissions', 'employer_logo_removed', 'false',
  'a submission keeps its logo unless the Member removed it');
select function_privs_are('private', 'load_triage_submission_card_preview',
  array['uuid','uuid','uuid'], runtime, case when runtime = 'provena_web'
    then array['EXECUTE'] else array[]::text[] end,
  runtime || ' reaches the preview door only from the web runtime')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated']) as runtime;
select function_privs_are('private', 'submit_from_triage',
  array['uuid','uuid','uuid','bigint','uuid','uuid','text','uuid','boolean'], runtime,
  case when runtime = 'provena_web' then array['EXECUTE'] else array[]::text[] end,
  runtime || ' reaches Submit with the logo choice only from the web runtime')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated']) as runtime;
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)', 'EXECUTE'),
  'web builds without the preview keep their Submit signature');
select ok(not exists (
    select 1 from pg_catalog.unnest(array['private.slack_card_visuals(uuid)',
      'private.slack_card_headline(uuid)', 'private.slack_card_sender_first_name(uuid)',
      'private.slack_submission_presentation(uuid)', 'private.slack_transcript_line(uuid)',
      'private.slack_transcript_formatter_version()', 'private.triage_submission_transcript(uuid)']) as helper
    cross join pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','anon','authenticated']) as runtime
    where pg_catalog.has_function_privilege(runtime, helper, 'EXECUTE')),
  'no runtime reads card helpers directly');

-- ---------------------------------------------------------------------------
-- Preview: the same refusals as Submit, the same facts as delivery
-- ---------------------------------------------------------------------------

set local role provena_web;
select pg_temp.preview('pv-revoked', 13, 3, pg_temp.k('c1'));
select pg_temp.preview('pv-mismatched', 11, 2, pg_temp.k('c1'));
select pg_temp.preview('pv-null', 11, 1, null);
select pg_temp.preview('pv-unknown', 11, 1, pg_temp.tid(4999));
select pg_temp.preview('pv-1', 11, 1, pg_temp.k('c1'));
select pg_temp.preview('pv-2', 12, 2, pg_temp.k('c2'));
select pg_temp.preview('pv-3', 11, 1, pg_temp.k('c3'));
set local role provena_migrator;
select ok(pg_temp.dv('pv-revoked', 'outcome') = 'actor_forbidden'
  and pg_temp.dv('pv-mismatched', 'outcome') = 'actor_forbidden'
  and pg_temp.d('pv-revoked') - 'outcome' - 'schemaVersion' = '{}'::jsonb,
  'a revoked or mismatched actor is refused before anything is read');
select ok(pg_temp.dv('pv-null', 'outcome') = 'invalid_request'
  and pg_temp.dv('pv-unknown', 'outcome') = 'not_found',
  'a missing or unknown thread is refused');
select is(pg_temp.d('pv-1') - 'transcript', pg_catalog.jsonb_build_object('schemaVersion', 1, 'outcome', 'loaded',
  'card', pg_catalog.jsonb_build_object(
    'roleTitle', 'Preview fixture 1', 'cplFirstName', 'Preview',
    'candidateName', 'Preview person 1', 'headline', 'Staff engineer building developer tooling',
    'linkedinUrl', 'https://linkedin.com/in/preview-one',
    'presentation', pg_catalog.jsonb_build_object(
      'photoUrl', 'https://media.example.invalid/person-1.jpg',
      'employerName', 'Example Tooling',
      'employerLogoUrl', 'https://media.example.invalid/company.jpg'))),
  'the preview carries the card facts and exact image URLs delivery would use');
select ok(pg_temp.d('pv-1') #>> '{transcript,formatterVersion}' = private.slack_transcript_formatter_version()::text
  and pg_catalog.jsonb_array_length(pg_temp.d('pv-1') #> '{transcript,lines}')
    = (select pg_catalog.count(*)::integer from app.messages
      where conversation_id = pg_temp.k('c1') and direction in ('inbound', 'outbound'))
  and pg_temp.d('pv-1') #>> '{transcript,lines,0,body}' = 'Synthetic reply from slot 1.'
  and pg_temp.d('pv-1') #>> '{transcript,lines,0,direction}' = 'inbound',
  'the preview carries every message Submit would freeze, with the formatter the snapshot selects');
select is(pg_temp.d('pv-2') #>> '{card,cplFirstName}', 'Preview',
  'the preview credits the Member who would submit');
select is(pg_temp.d('pv-3') -> 'card' -> 'presentation',
  '{"photoUrl":null,"employerName":null,"employerLogoUrl":null}'::jsonb,
  'a candidate without a profile previews no invented visuals');
insert into app.person_profile_snapshots(id, person_id, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at)
values (pg_temp.tid(1040), pg_temp.s(3, 'person_id'), 1, 'Preview person 3', 'Engineer', 'Domain Tooling', 'Engineer',
  '{"currentEmployment":[{"employerName":"Domain Tooling","employerDomain":"tooling.example.test"}]}',
  pg_catalog.repeat('e', 64), now()),
  (pg_temp.tid(1041), pg_temp.s(3, 'person_id'), 1, 'Preview person 3', 'Engineer', 'Short Link', 'Engineer',
  '{"currentEmployment":[{"employerName":"Short Link","employerDomain":"bit.ly"}]}',
  pg_catalog.repeat('f', 64), now());
update app.candidacies set current_profile_snapshot_id = pg_temp.tid(1040) where id = pg_temp.s(3, 'candidacy_id');
select is(private.slack_card_visuals(pg_temp.s(3, 'candidacy_id')) ->> 'employerLogoUrl',
  'https://www.google.com/s2/favicons?domain=tooling.example.test&sz=64',
  'a saved employer domain previews the favicon-service logo delivery freezes');
update app.candidacies set current_profile_snapshot_id = pg_temp.tid(1041) where id = pg_temp.s(3, 'candidacy_id');
select ok(private.slack_card_visuals(pg_temp.s(3, 'candidacy_id')) ->> 'employerLogoUrl' is null
  and private.slack_card_visuals(pg_temp.s(3, 'candidacy_id')) ->> 'employerName' = 'Short Link',
  'a link-shortener domain has no logo but keeps the employer name');
update app.candidacies set current_profile_snapshot_id = null where id = pg_temp.s(3, 'candidacy_id');

-- ---------------------------------------------------------------------------
-- Submit with the logo choice
-- ---------------------------------------------------------------------------

set local role provena_web;
select pg_temp.submit('sub-null', 'c1', 6100, null);
set local role provena_migrator;
update tk set n = n + 1 where label = 'c1';
set local role provena_web;
select pg_temp.submit('sub-conflict', 'c1', 6102, true);
set local role provena_migrator;
update tk set n = n - 1 where label = 'c1';
set local role provena_web;
select pg_temp.submit('sub-removed', 'c1', 6101, true);
set local role provena_migrator;
select ok(pg_temp.dv('sub-null', 'outcome') = 'invalid_request'
  and pg_temp.dv('sub-conflict', 'outcome') = 'triage_conflict',
  'a missing logo choice is invalid and a stale lock version still conflicts');
select ok(pg_temp.dv('sub-removed', 'outcome') = 'submitted'
  and (select employer_logo_removed from app.submissions where id = pg_temp.du('sub-removed', 'submission_id')),
  'the removal is stored with the submission');
select ok(exists (select 1 from app.audit_events
    where action = 'triage.thread_submitted' and resource_id = pg_temp.k('c1')
      and (after_json ->> 'employerLogoRemoved')::boolean),
  'the audit records the removal');
select is(private.slack_submission_presentation(pg_temp.du('sub-removed', 'submission_id')) - 'version',
  (pg_temp.d('pv-1') -> 'card' -> 'presentation') || '{"employerLogoUrl":null}'::jsonb,
  'removal drops only the logo from the previewed presentation');
select is((select company_facts.logo_url from app.company_facts where provider = 'crust' and provider_company_id = '244001'),
  'https://media.example.invalid/company.jpg',
  'removing a logo leaves stored company data unchanged');

set local role provena_web;
select pg_temp.submit('sub-replay', 'c1', 6101, true);
select pg_temp.submit('sub-replay-changed', 'c1', 6101, false);
set local role provena_migrator;
select ok(pg_temp.dv('sub-replay', 'outcome') = 'submitted'
  and (pg_temp.d('sub-replay') ->> 'was_replayed')::boolean
  and pg_temp.du('sub-replay', 'submission_id') = pg_temp.du('sub-removed', 'submission_id'),
  'the same key and choice replays the same submission');
select is(pg_temp.dv('sub-replay-changed', 'outcome'), 'idempotency_conflict',
  'the same key with a different logo choice conflicts');

-- Slot 2 goes through the original signature; the new door with the logo
-- kept replays it, because a kept logo hashes as the original command did.
set local role provena_web;
insert into tr select 'sub-legacy', to_jsonb(submitted) from private.submit_from_triage(
  pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6201),
  pg_temp.tid(900), 'Synthetic note for c2.', null) as submitted;
insert into tr select 'sub-legacy-replay', to_jsonb(submitted) from private.submit_from_triage(
  pg_temp.tid(12), pg_temp.tid(2), pg_temp.k('c2'), pg_temp.kn('c2'), pg_temp.tid(6201),
  pg_temp.tid(900), 'Synthetic note for c2.', null, false) as submitted;
set local role provena_migrator;
select ok(pg_temp.dv('sub-legacy', 'outcome') = 'submitted'
  and not (select employer_logo_removed from app.submissions where id = pg_temp.du('sub-legacy', 'submission_id'))
  and (pg_temp.d('sub-legacy-replay') ->> 'was_replayed')::boolean
  and pg_temp.du('sub-legacy-replay', 'submission_id') = pg_temp.du('sub-legacy', 'submission_id'),
  'the original signature keeps the logo and replays through the new door');
select is((select request_hash from app.idempotency_records
    where scope = 'triage_thread:' || pg_temp.k('c2') and idempotency_key = pg_temp.tid(6201)::text),
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'command', 'submit_from_triage', 'actorMemberId', pg_temp.tid(12),
    'conversationId', pg_temp.k('c2'), 'noteText', 'Synthetic note for c2.',
    'sourceDraftId', null, 'expectedLockVersion', pg_temp.kn('c2'))::text, 'UTF8'), 'sha256'), 'hex'),
  'a kept logo hashes exactly as the original command did, so pre-release keys still replay');
select is(private.slack_submission_presentation(pg_temp.du('sub-legacy', 'submission_id')) - 'version',
  pg_temp.d('pv-2') -> 'card' -> 'presentation',
  'a kept logo freezes exactly the previewed presentation');
select ok(private.slack_submission_presentation(pg_temp.du('sub-legacy', 'submission_id')) ->> 'version' in ('2', '3'),
  'the frozen presentation keeps a formatter version the worker reads');

-- ---------------------------------------------------------------------------
-- The frozen delivery snapshot keeps the removal through retries
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into tr select 'probe', to_jsonb(r) from private.record_slack_connection_probe(
  'connected', null, 'T0SYNTH01', null, 'U0SYNBOT1', 'Provena synthetic', 'A0SYNTH01') r;
set local role provena_web;
insert into tr select 'rq', to_jsonb(r) from private.request_slack_channel(pg_temp.tid(11), pg_temp.tid(1),
  pg_temp.tid(20), 'slack-preview-channel', 'client@example.test', null, pg_temp.tid(5101), pg_temp.tid(900)) r;
set local role provena_worker;
insert into tr select 'st', to_jsonb(r) from private.settle_slack_channel_request(pg_temp.du('rq', 'request_id'),
  'created', 'C0SYNPV01', 'slack-preview-channel', 'I0INVITE1', null, pg_temp.tid(900)) r;
select * from private.record_slack_channel_observation(pg_temp.du('st', 'slack_channel_id'), 'healthy', null, '["T0CLIENT1"]', pg_temp.tid(900));
insert into tr select 'cl-1', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.du('sub-removed', 'submission_id'), 'worker', pg_temp.tid(8001), 300, now(), true) r;
insert into tr select 'load-1', private.load_submission_delivery(pg_temp.du('sub-removed', 'submission_id'));
set local role provena_migrator;
select ok(pg_temp.dv('cl-1', 'outcome') = 'claimed'
  and pg_temp.d('load-1') #>> '{presentation,employerLogoUrl}' is null
  and pg_temp.d('load-1') #>> '{presentation,employerName}' = 'Example Tooling'
  and pg_temp.d('load-1') #>> '{presentation,photoUrl}' = 'https://media.example.invalid/person-1.jpg',
  'the claimed snapshot freezes the card without the removed logo');
select ok(pg_temp.dv('load-1', 'headline') = pg_temp.d('pv-1') #>> '{card,headline}'
  and pg_temp.dv('load-1', 'cplFirstName') = pg_temp.d('pv-1') #>> '{card,cplFirstName}'
  and pg_temp.dv('load-1', 'roleTitle') = pg_temp.d('pv-1') #>> '{card,roleTitle}'
  and pg_temp.dv('load-1', 'candidateName') = pg_temp.d('pv-1') #>> '{card,candidateName}'
  and pg_temp.dv('load-1', 'linkedinUrl') = pg_temp.d('pv-1') #>> '{card,linkedinUrl}',
  'the snapshot freezes the same card facts the preview showed');
select ok(pg_temp.d('load-1') -> 'transcript' = pg_temp.d('pv-1') #> '{transcript,lines}'
  and pg_temp.d('load-1') #>> '{presentation,version}' = pg_temp.d('pv-1') #>> '{transcript,formatterVersion}'
  and (pg_temp.d('load-1') -> 'presentation') - 'version' - 'employerLogoUrl'
    = (pg_temp.d('pv-1') #> '{card,presentation}') - 'employerLogoUrl',
  'the snapshot freezes the transcript, formatter, photo and employer the preview showed');
update app.submissions set employer_logo_removed = false where id = pg_temp.du('sub-removed', 'submission_id');
update app.submissions set delivery_lease_expires_at = now() - interval '1 second'
where id = pg_temp.du('sub-removed', 'submission_id');
set local role provena_worker;
insert into tr select 'cl-2', to_jsonb(r) from private.claim_submission_delivery(
  pg_temp.du('sub-removed', 'submission_id'), 'worker', pg_temp.tid(8002), 300, now(), true) r;
set local role provena_migrator;
select ok(pg_temp.dv('cl-2', 'outcome') = 'claimed'
  and private.load_submission_delivery(pg_temp.du('sub-removed', 'submission_id')) -> 'presentation'
    = pg_temp.d('load-1') -> 'presentation',
  'a reclaim after the lease lapses keeps the frozen removal');

-- ---------------------------------------------------------------------------
-- Redaction and inactive owners fail closed
-- ---------------------------------------------------------------------------

update app.person_profile_snapshots set profile_json = '{"redacted":true}', profile_redacted_at = now()
where id = pg_temp.tid(1032);
update app.candidacies set current_profile_snapshot_id = pg_temp.tid(1032) where id = pg_temp.s(2, 'candidacy_id');
set local role provena_web;
select pg_temp.preview('pv-redacted', 11, 1, pg_temp.k('c2'));
set local role provena_migrator;
select is(pg_temp.d('pv-redacted') -> 'card' -> 'presentation',
  '{"photoUrl":null,"employerName":null,"employerLogoUrl":null}'::jsonb,
  'a redacted profile previews no visuals, as delivery sends none');
update app.roles set status = 'archived', archived_at = now() where id = pg_temp.s(3, 'role_id');
set local role provena_web;
select pg_temp.preview('pv-archived', 11, 1, pg_temp.k('c3'));
select pg_temp.submit('sub-archived', 'c3', 6301, false);
set local role provena_migrator;
select ok(pg_temp.dv('pv-archived', 'outcome') = 'not_found'
  and pg_temp.dv('sub-archived', 'outcome') = 'not_found',
  'an archived Role refuses the preview exactly as it refuses Submit');


-- Exa ids inhabit a different namespace from legacy numeric company ids.
insert into app.company_facts(provider, provider_company_id, name, logo_url)
values ('exa', '244001', 'Example Tooling', 'https://cdn.example.com/exa.png');
insert into app.person_profile_snapshots(id, person_id, provider, profile_schema_version, full_name,
  current_company_name, current_title, profile_json, content_checksum, observed_at, photo_url)
values (pg_temp.tid(1100), pg_temp.s(1, 'person_id'), 'exa', 5, 'Preview person 1',
  'Example Tooling', 'ML Engineer',
  '{"currentEmployment":[{"providerCompanyId":"244001","employerName":"Example Tooling"}]}',
  pg_catalog.repeat('b', 64), now() + interval '1 day', 'https://cdn.example.com/person.png');
update app.candidacies set current_profile_snapshot_id = pg_temp.tid(1100)
where id = pg_temp.s(1, 'candidacy_id');
select is(private.slack_card_visuals(pg_temp.s(1, 'candidacy_id')) ->> 'employerLogoUrl',
  'https://cdn.example.com/exa.png', 'Exa uses its exact provider id, even when a Crust id collides');
select is(private.slack_card_headline(pg_temp.s(1, 'person_id')),
  'ML Engineer at Example Tooling', 'a previously imported profile falls back to its saved current role');
update app.people set current_headline = 'Engineering lead' where id = pg_temp.s(1, 'person_id');
select is(private.slack_card_headline(pg_temp.s(1, 'person_id')),
  'Engineering lead', 'the saved Person headline takes precedence over a derived role');
select is(private.slack_card_headline(pg_temp.s(2, 'person_id')),
  null, 'a redacted latest profile exposes no headline');

insert into app.person_profile_snapshots(id, person_id, provider, profile_schema_version, full_name,
  current_headline, current_company_name, current_title, profile_json, content_checksum, observed_at)
values (pg_temp.tid(1101), pg_temp.s(1, 'person_id'), 'exa', 5, 'Preview person 1',
  'Verified profile headline', 'Different Employer', 'ML Engineer',
  '{"currentEmployment":[{"providerCompanyId":"244001","employerName":"Example Tooling"}]}',
  pg_catalog.repeat('c', 64), now() + interval '2 days');
update app.candidacies set current_profile_snapshot_id = pg_temp.tid(1101)
where id = pg_temp.s(1, 'candidacy_id');
select is(private.slack_card_visuals(pg_temp.s(1, 'candidacy_id')) ->> 'employerLogoUrl',
  null, 'a different current employer never inherits another stint logo');
select is(private.slack_card_headline(pg_temp.s(1, 'person_id')),
  'Verified profile headline', 'the latest profile headline still takes precedence');
update app.person_profile_snapshots set profile_json = '{"redacted":true}', profile_redacted_at = now()
where id = pg_temp.tid(1101);
select is(private.slack_card_headline(pg_temp.s(1, 'person_id')), null,
  'redaction prevents fallback to the saved Person headline or title');
select is(private.slack_card_visuals(pg_temp.s(1, 'candidacy_id')),
  '{"photoUrl":null,"employerName":null,"employerLogoUrl":null}'::jsonb,
  'a redacted Exa snapshot exposes no visuals');

select * from finish();
rollback;
