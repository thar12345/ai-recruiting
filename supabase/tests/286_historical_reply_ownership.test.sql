-- PRO-524: synthetic historical ownership. These fixtures do not enable
-- mailbox reassignment or contact the provider.
begin;
select plan(40);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('27400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'unmatched-cpl-one@example.test', 'History synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'unmatched-cpl-two@example.test', 'History second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'unmatched-cpl-revoked@example.test', 'History revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'History Company A', 'historical-reply-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'History Company B', 'historical-reply-company-b', 'UTC', pg_temp.tid(11));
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
create function pg_temp.slot(p_slot integer, p_company uuid, p_person_slot integer default null,
  p_enrol boolean default true)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.u' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'linker' || p_slot;
  domain_name text := 'historical-reply-' || p_slot || '.example.test';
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
    values (rid, p_company, 'History fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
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
    insert into app.people(id, full_name) values (person, 'History person ' || p_slot);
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
    values (bid, cid, vid, pg_temp.tid(11), 'historical-reply-fixture-' || p_slot,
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
      'historical-reply-campaign-' || p_slot, '{}', now());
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
        'historical-reply-enrollment-' || p_slot);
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


select pg_temp.slot(1, pg_temp.tid(20));
select pg_temp.slot(2, pg_temp.tid(21), 1);

select ok(exists(select 1 from app.schema_revisions
  where revision = '20261117024927' and minimum_runtime_revision = '20261101021046'),
  'the revision preserves the compatible database floor');
select has_function('private', 'find_enrollment_for_reply',
  array['uuid','text','text','uuid','text','text'], 'reply matching has its own protected door');
select ok(not exists(select 1 from pg_catalog.unnest(
  array['public','anon','authenticated','service_role','provena_web','provena_backup']) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.find_enrollment_for_reply(uuid,text,text,uuid,text,text)', 'EXECUTE')),
  'only the worker may match replies');
select ok(not exists(select 1 from pg_catalog.unnest(
  array['public','anon','authenticated','service_role','provena_web','provena_worker','provena_backup']) caller(name)
  where pg_catalog.has_function_privilege(caller.name,
    'private.reply_ownership_candidates(uuid,text,text,text)', 'EXECUTE')),
  'the historical helper has no runtime grant');
select ok((select prosecdef and proowner = 'provena_migrator'::regrole
    and proconfig = array['search_path=""']::text[]
  from pg_catalog.pg_proc where oid =
    'private.find_enrollment_for_reply(uuid,text,text,uuid,text,text)'::regprocedure),
  'the reply door is owned by the migrator and uses an empty path');

set local role provena_worker;
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-1', 'lead.u1@example.test', null,
  'linker1@historical-reply-1.example.test')), 'matched',
  'one historical owner matches; the same recipient at another company does not collide');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-1', 'lead.u1@example.test', null, null)), 'conflict',
  'a missing receiving mailbox cannot prove reply ownership');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-1', 'lead.u1@example.test', null,
  'linker2@historical-reply-2.example.test')), 'conflict',
  'another company mailbox cannot borrow this campaign identity');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(31),
  'historical-reply-campaign-1', 'lead.u1@example.test', null,
  'linker1@historical-reply-1.example.test')), 'unmatched',
  'a different provider connection cannot see the ownership');

set local role provena_migrator;
-- A terminal enrollment remains a possible reply owner even when the provider
-- campaign is retired and a later enrollment owns the current address pointer.
update app.sequence_enrollments set status = 'completed_no_response', completed_at = now()
where id = pg_temp.tid(1009);
update app.provider_campaigns set retired_at = now() where id = pg_temp.tid(1008);
insert into app.provider_object_mappings(
  id, provider_connection_id, object_type, internal_type, internal_id,
  external_id, metadata_json, first_seen_at)
values (pg_temp.tid(5011), pg_temp.tid(30), 'campaign', 'provider_campaign',
  pg_temp.tid(5008), 'historical-reply-campaign-new', '{}', now());
insert into app.provider_campaigns(
  id, campaign_id, role_id, company_id, sending_inbox_id,
  provider_connection_id, provider_mapping_id)
values (pg_temp.tid(5008), pg_temp.tid(1002), pg_temp.tid(1001),
  pg_temp.tid(20), pg_temp.tid(1007), pg_temp.tid(30), pg_temp.tid(5011));
insert into app.sequence_enrollments(
  id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
  channel, contact_method_id, status, provider_connection_id, company_id,
  sending_inbox_id, enrolled_at, idempotency_key)
select pg_temp.tid(5009), campaign_membership_id, campaign_version_id, candidacy_id,
  person_id, channel, contact_method_id, 'active', provider_connection_id, company_id,
  sending_inbox_id, now(), 'historical-reply-new-enrollment'
from app.sequence_enrollments where id = pg_temp.tid(1009);
insert into app.sending_address_ownership(
  id, sending_inbox_id, company_id, normalized_email, person_id,
  provider_campaign_id, sequence_enrollment_id, predecessor_ownership_id)
select pg_temp.tid(5020), sending_inbox_id, company_id, normalized_email, person_id,
  pg_temp.tid(5008), pg_temp.tid(5009), id
from app.sending_address_ownership where sequence_enrollment_id = pg_temp.tid(1009);
insert into app.sending_address_current_owners(sending_inbox_id, normalized_email, ownership_id)
values (pg_temp.tid(1007), 'lead.u1@example.test', pg_temp.tid(5020));

set local role provena_worker;
select is((select outcome from private.find_enrollment_for_webhook(pg_temp.tid(30),
  'historical-reply-campaign-new', 'lead.u1@example.test', pg_temp.tid(5009))),
  'matched', 'ordinary send evidence still matches the new provider campaign');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-new', 'lead.u1@example.test', pg_temp.tid(5009),
  'linker1@historical-reply-1.example.test')), 'conflict',
  'a provider campaign and echoed enrollment cannot disambiguate an old reply');
select is((select sequence_enrollment_id from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-new', 'lead.u1@example.test', pg_temp.tid(5009),
  'linker1@historical-reply-1.example.test')), null::uuid,
  'the conflict does not disclose or select a guessed owner');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-new', 'lead.u1@example.test', null,
  ' LINKER1@HISTORICAL-REPLY-1.EXAMPLE.TEST ')), 'conflict',
  'normalized mailbox evidence retains ambiguity');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-2', 'lead.u1@example.test', null,
  'linker2@historical-reply-2.example.test')), 'matched',
  'another company remains independently attributable');
set local role provena_migrator;
select matches(pg_catalog.pg_get_functiondef(
  'private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)'::regprocedure),
  'from private.find_enrollment_for_reply',
  'the write door rechecks historical ownership under its canonical locks');
create temporary table guarded_reply_observation(id uuid) on commit drop;
grant select, insert on guarded_reply_observation to provena_worker;
set local role provena_worker;
insert into guarded_reply_observation
select observation_id from private.record_sending_observation(
  pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'historical-reply-message',
  now(), null, pg_temp.sha('historical-reply-message'), pg_temp.tid(5009), null,
  pg_temp.tid(900), null, 'historical-reply-campaign-new',
  'linker1@historical-reply-1.example.test', 'lead.u1@example.test', null,
  'historical-reply-message', 'provider-new-thread', 'Reply to the older message.',
  false, 'Re: Synthetic subject', 'lead.u1@example.test', false);
select is((select outcome from private.record_reply(
  pg_temp.tid(5009), (select id from guarded_reply_observation), pg_temp.tid(30),
  pg_temp.tid(5008), 'lead.u1@example.test', 'linker1@historical-reply-1.example.test',
  null, 'historical-reply-message', 'provider-new-thread', 'Reply to the older message.',
  false, 'Re: Synthetic subject', now(), false, null, pg_temp.tid(900),
  'lead.u1@example.test')), 'observation_mismatch',
  'a pre-matched stale route cannot write a reply into the newer enrollment');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.messages
  where provider_connection_id = pg_temp.tid(30)), 0,
  'refusal creates no message or guessed conversation ownership');
select is((select status::text from app.sequence_enrollments where id = pg_temp.tid(5009)),
  'active', 'a refused match does not apply the wrong enrollment reply cascade');
select is((select pg_catalog.count(*)::integer from app.sending_address_ownership
  where sending_inbox_id = pg_temp.tid(1007)), 2,
  'both historical ownership records survive refusal');
create temporary table original_reply_evidence as
select kind, evidence_sha256, reply_content_sha256 from app.sending_observations
where id = (select id from guarded_reply_observation);
set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(
  (select id from guarded_reply_observation), 'historical-reply-message', 'provider-new-thread',
  'Changed content must refuse.', false, 'Re: Synthetic subject', 'lead.u1@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'observation_mismatch', 'recovery refuses content that differs from the recorded evidence');
set local role provena_migrator;
select is((select sequence_enrollment_id from app.sending_observations
  where id = (select id from guarded_reply_observation)), pg_temp.tid(5009),
  'a refused recovery retains its original attribution');
set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(
  (select id from guarded_reply_observation), 'historical-reply-message', 'provider-new-thread',
  'Reply to the older message.', false, 'Re: Synthetic subject', 'lead.u1@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'recorded', 'the stale matched observation enters ownerless Triage atomically');
set local role provena_migrator;
select ok((select observation.kind = original.kind
    and observation.evidence_sha256 = original.evidence_sha256
    and observation.reply_content_sha256 = original.reply_content_sha256
    and observation.sequence_enrollment_id is null
    and observation.association_state = 'conflict'
    and observation.application_state = 'applied'
  from app.sending_observations observation cross join original_reply_evidence original
  where observation.id = (select id from guarded_reply_observation)),
  'recovery preserves immutable evidence and changes only derived attribution and application');
select ok((select message.company_id is null and message.role_id is null
    and reply.match_status = 'unmatched'
  from app.replies reply join app.messages message on message.id = reply.message_id
  where reply.sending_observation_id = (select id from guarded_reply_observation)),
  'the recovered reply has no guessed company or role owner');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'sending.reply_ownership_conflict'
    and resource_id = (select id from guarded_reply_observation)), 1,
  'one identifier-only audit records the discarded derived owner');
set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(
  (select id from guarded_reply_observation), 'historical-reply-message', 'provider-new-thread',
  'Reply to the older message.', false, 'Re: Synthetic subject', 'lead.u1@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'duplicate', 'the same recovered observation replays without a second reply');
create temporary table second_reply_observation as
select observation_id as id from private.record_sending_observation(
  pg_temp.tid(30), 'unattributed_inbound', 'reconcile', null, 'email', 'historical-reply-message',
  now(), null, pg_temp.sha('historical-reply-second-delivery'), null, 'sending_identity_conflict',
  pg_temp.tid(900), null, 'historical-reply-campaign-new',
  'linker1@historical-reply-1.example.test', 'lead.u1@example.test', null,
  'historical-reply-message', 'provider-new-thread', 'Reply to the older message.',
  false, 'Re: Synthetic subject', 'lead.u1@example.test', false);
select is((select outcome from private.record_unattributed_inbound(
  (select id from second_reply_observation), 'historical-reply-message', 'provider-new-thread',
  'Reply to the older message.', false, 'Re: Synthetic subject', 'lead.u1@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'duplicate', 'an ordinary unmatched delivery deduplicates against the recovered reply');
create temporary table forwarded_reply_observation as
select observation_id as id from private.record_sending_observation(
  pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'historical-forwarded-reply',
  now(), null, pg_temp.sha('historical-forwarded-reply'), pg_temp.tid(5009), null,
  pg_temp.tid(900), null, 'historical-reply-campaign-new',
  'linker1@historical-reply-1.example.test', 'lead.u1@example.test', null,
  'historical-forwarded-reply', 'forwarded-thread', '',
  true, 'Re: Forwarded subject', 'forwarder@example.test', true);
select is((select outcome from private.record_unattributed_inbound(
  (select id from forwarded_reply_observation), 'historical-forwarded-reply', 'forwarded-thread',
  'Late forwarded content.', false, 'Re: Forwarded subject', 'forwarder@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'recorded', 'late content recovers using the original true comparison bit despite the new route passing false');
select is((select outcome from private.record_reply_content(
  (select id from forwarded_reply_observation), pg_temp.tid(30),
  'historical-forwarded-reply', 'forwarded-thread', 'Late forwarded content.',
  'Re: Forwarded subject', 'forwarder@example.test',
  'linker1@historical-reply-1.example.test', now(), false, pg_temp.tid(900))),
  'already_available', 'an applied recovery preserves the comparison bit on later body attachment');
select is((select outcome from private.record_reply_content(
  (select id from forwarded_reply_observation), pg_temp.tid(30),
  'historical-forwarded-reply', 'forwarded-thread', 'Different body.',
  'Re: Forwarded subject', 'forwarder@example.test',
  'linker1@historical-reply-1.example.test', now(), false, pg_temp.tid(900))),
  'content_conflict', 'recovery never overwrites an available message body');
grant select on forwarded_reply_observation to provena_migrator;
set local role provena_migrator;
select ok((select reply.address_differs and message.body_text = 'Late forwarded content.'
    and message.content_availability = 'available'
  from app.replies reply join app.messages message on message.id = reply.message_id
  where reply.sending_observation_id = (select id from forwarded_reply_observation)),
  'the recovered message retains the verified late body and address comparison');
select is((select pg_catalog.count(*)::integer from app.messages
  where provider_connection_id = pg_temp.tid(30)), 2,
  'replays and a second delivery retain exactly one message per provider email');
set local role provena_worker;
create temporary table existing_owner_observation as
select observation_id as id from private.record_sending_observation(
  pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'existing-owned-reply',
  now(), null, pg_temp.sha('existing-owned-reply'), pg_temp.tid(2009), null,
  pg_temp.tid(900), null, 'historical-reply-campaign-2',
  'linker2@historical-reply-2.example.test', 'lead.u1@example.test', null,
  'existing-owned-reply', 'owned-thread', 'Owned body.',
  false, 'Re: Owned', 'lead.u1@example.test', false);
select is((select outcome from private.record_unattributed_inbound(
  (select id from existing_owner_observation), 'existing-owned-reply', 'owned-thread',
  'Owned body.', false, 'Re: Owned', 'lead.u1@example.test',
  'linker2@historical-reply-2.example.test', now(), pg_temp.tid(900), false)),
  'observation_mismatch', 'an unambiguous matched observation cannot be downgraded');
select is((select outcome from private.record_reply(
  pg_temp.tid(2009), (select id from existing_owner_observation), pg_temp.tid(30),
  pg_temp.tid(2008), 'lead.u1@example.test', 'linker2@historical-reply-2.example.test',
  null, 'existing-owned-reply', 'owned-thread', 'Owned body.', false, 'Re: Owned',
  now(), false, null, pg_temp.tid(900), 'lead.u1@example.test')), 'recorded',
  'a sole proven owner still records a matched reply');
select is((select outcome from private.record_unattributed_inbound(
  (select id from existing_owner_observation), 'existing-owned-reply', 'owned-thread',
  'Owned body.', false, 'Re: Owned', 'lead.u1@example.test',
  'linker2@historical-reply-2.example.test', now(), pg_temp.tid(900), false)),
  'observation_mismatch', 'an applied matched observation cannot be downgraded');
create temporary table refused_recovery_observation as
select observation_id as id from private.record_sending_observation(
  pg_temp.tid(30), 'reply', 'reconcile', null, 'email', 'existing-owned-reply',
  now(), null, pg_temp.sha('conflicting-existing-owner'), pg_temp.tid(5009), null,
  pg_temp.tid(900), null, 'historical-reply-campaign-new',
  'linker1@historical-reply-1.example.test', 'lead.u1@example.test', null,
  'existing-owned-reply', 'owned-thread', 'Owned body.',
  false, 'Re: Owned', 'lead.u1@example.test', false);
grant select on refused_recovery_observation to provena_migrator;
select is((select outcome from private.record_unattributed_inbound(
  (select id from refused_recovery_observation), 'existing-owned-reply', 'owned-thread',
  'Owned body.', false, 'Re: Owned', 'lead.u1@example.test',
  'linker1@historical-reply-1.example.test', now(), pg_temp.tid(900), false)),
  'owner_conflict', 'recovery cannot adopt an already attributed provider email');
set local role provena_migrator;
select ok((select sequence_enrollment_id = pg_temp.tid(5009)
    and association_state = 'attributed' and application_state = 'pending'
  from app.sending_observations where id = (select id from refused_recovery_observation))
  and not exists(select 1 from app.audit_events
    where resource_id = (select id from refused_recovery_observation)
      and action = 'sending.reply_ownership_conflict'),
  'owner conflict restores the original derived attribution without a recovery audit');
select is((select company_id from app.messages where external_message_id = 'existing-owned-reply'
  and provider_connection_id = pg_temp.tid(30)), pg_temp.tid(21),
  'the previously attributed message keeps its original company');
insert into app.sequence_enrollments(
  id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
  channel, contact_method_id, status, provider_connection_id, company_id,
  sending_inbox_id, enrolled_at, completed_at, idempotency_key)
select pg_temp.tid(6009), campaign_membership_id, campaign_version_id, candidacy_id,
  person_id, channel, contact_method_id, 'completed_no_response', provider_connection_id, company_id,
  sending_inbox_id, now(), now(), 'historical-reply-alternate-address'
from app.sequence_enrollments where id = pg_temp.tid(1009);
insert into app.sending_address_ownership(
  sending_inbox_id, company_id, normalized_email, person_id,
  provider_campaign_id, sequence_enrollment_id)
values (pg_temp.tid(1007), pg_temp.tid(20), 'alternate@example.test',
  pg_temp.tid(9001), pg_temp.tid(5008), pg_temp.tid(6009));
set local role provena_worker;
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-new', 'alternate@example.test', pg_temp.tid(6009),
  'linker1@historical-reply-1.example.test', 'lead.u1@example.test')), 'conflict',
  'actual sender history contradicting a sole provider lead owner also requires review');
select is((select outcome from private.find_enrollment_for_reply(pg_temp.tid(30),
  'historical-reply-campaign-2', 'lead.u1@example.test', null,
  'linker2@historical-reply-2.example.test', 'unknown-forwarder@example.test')), 'matched',
  'an alternate sender without conflicting history preserves existing forwarding behavior');
select * from finish();
rollback;
