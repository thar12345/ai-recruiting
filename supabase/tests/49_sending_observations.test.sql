-- SND-11/M12: observations, identity, provisional conversations, the reply and
-- its Triage handoff, and resource cursors.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- A declared plan rather than no_plan(): a suite that raises mid-way stops
-- producing results, and only a declared plan makes the missing ones visible.
begin;
select plan(305);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.ob(n integer) returns uuid language sql immutable as $fn$
  select ('49000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.ob(1));
set local role provena_migrator;

create temporary table ob_reply_digest(value text not null) on commit drop;
set local time zone 'UTC';
insert into ob_reply_digest
select private.reply_observation_content_sha256(
  'message-time-zone', 'thread-time-zone', 'Time-zone stable body', false,
  'Re: Time-zone stable subject', 'Sender+Tag@Example.test',
  'Mailbox+Tag@Example.test', timestamptz '2026-09-08 12:34:56.789+00', false);
set local time zone 'America/Toronto';
select is(
  private.reply_observation_content_sha256(
    'message-time-zone', 'thread-time-zone', 'Time-zone stable body', false,
    'Re: Time-zone stable subject', 'Sender+Tag@Example.test',
    'Mailbox+Tag@Example.test', timestamptz '2026-09-08 12:34:56.789+00', false),
  (select value from ob_reply_digest),
  'reply content identity is independent of the database session time zone');
set local time zone 'UTC';

insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.ob(11), pg_temp.ob(1), 'observations-cpl@example.test', 'Observation synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(20), 'Observation Company A', 'observation-company-a', 'UTC', pg_temp.ob(11)),
  (pg_temp.ob(21), 'Observation Company B', 'observation-company-b', 'UTC', pg_temp.ob(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values
    (pg_temp.ob(30), 'instantly', 'global', 'global', 'Synthetic sending',
      'connected', now(), '{}', '{}', null, pg_temp.ob(11)),
    (pg_temp.ob(31), 'instantly', 'company', pg_temp.ob(21)::text,
      'Synthetic foreign sending', 'connected', now(), '{}', '{}',
      pg_temp.ob(21), pg_temp.ob(11));

create temporary table ob_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  batch_id uuid, membership_id uuid, candidacy_id uuid, person_id uuid,
  enrollment_id uuid, inbox_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on ob_slot to provena_web, provena_worker;

-- One published candidate per slot, carried through the checked candidacy doors
-- so no membership exists without a real published candidate, then released
-- into an enrollment with the Company and mailbox M10 requires.
create function pg_temp.ob_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text, p_local text,
  p_claim_address boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.ob(p_slot * 1000 + 1);
  cid uuid := pg_temp.ob(p_slot * 1000 + 2);
  vid uuid := pg_temp.ob(p_slot * 1000 + 3);
  bid uuid := pg_temp.ob(p_slot * 1000 + 4);
  mid uuid := pg_temp.ob(p_slot * 1000 + 5);
  did uuid := pg_temp.ob(p_slot * 1000 + 6);
  iid uuid := pg_temp.ob(p_slot * 1000 + 7);
  pcid uuid := pg_temp.ob(p_slot * 1000 + 8);
  eid uuid := pg_temp.ob(p_slot * 1000 + 9);
  ctid uuid := pg_temp.ob(p_slot * 1000 + 10);
  pmid uuid := pg_temp.ob(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Observation fixture ' || p_slot, 'active', 'UTC', pg_temp.ob(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.ob(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.ob(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Observation person ' || p_slot)
    on conflict (id) do nothing;
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, p_person, 'personal', p_email, private.normalize_email(p_email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, p_person, 'system', null, null, null, null,
    'observation_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.ob(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.ob(11), 'observation-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.ob(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'observation-' || p_slot || '.example', pg_temp.ob(11), pg_temp.ob(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@observation-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.ob(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.ob(30), 'campaign', 'provider_campaign', pcid,
      'provider-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.ob(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.ob(30), p_company, iid, now() - interval '90 minutes',
      'observation-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ob_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@observation-' || p_slot || '.example');
end
$fn$;

select pg_temp.ob_slot(1, pg_temp.ob(20), pg_temp.ob(9001), 'lead.one@example.test', 'alex');
select pg_temp.ob_slot(2, pg_temp.ob(21), pg_temp.ob(9002), 'lead.two@example.test', 'jamie');
select pg_temp.ob_slot(3, pg_temp.ob(20), pg_temp.ob(9003), 'lead.three@example.test', 'robin');
-- Slot 4 claims no address, so it is free to be given a contradictory one later.
select pg_temp.ob_slot(4, pg_temp.ob(20), pg_temp.ob(9004), 'lead.four@example.test', 'sam', false);
select pg_temp.ob_slot(11, pg_temp.ob(20), pg_temp.ob(9011), 'lead.eleven@example.test', 'taylor');
set constraints all immediate;
set constraints all deferred;

-- One inbox delivery, so an observation can carry real protected evidence.
create temporary table ob_inbox(label text primary key, inbox_row uuid) on commit drop;
grant select on ob_inbox to provena_web, provena_worker;
with key_row as (
  insert into app.webhook_dedupe_keys(
    provider_connection_id, event_type, payload_sha256, dedupe_key, expires_at)
  values (pg_temp.ob(30), 'email_sent', pg_temp.sha('inbox-payload'),
    pg_temp.sha('inbox-delivery'), now() + interval '7 days')
  returning id)
insert into app.webhook_inbox(
  id, provider_connection_id, provider, webhook_dedupe_key_id, event_type,
  payload_json, payload_sha256, signature_verified_at, received_at,
  next_attempt_at, retention_expires_at, correlation_id)
select pg_temp.ob(700), pg_temp.ob(30), 'instantly', key_row.id, 'email_sent',
  '{"event_type":"email_sent"}'::jsonb, pg_temp.sha('inbox-payload'), now(), now(),
  now(), now() + interval '30 days', pg_temp.ob(900)
from key_row;
insert into ob_inbox values ('one', pg_temp.ob(700));

-- ---------------------------------------------------------------------------
-- The fact is immutable; only its two markers move
-- ---------------------------------------------------------------------------

insert into app.sending_observations(
  id, provider_connection_id, provider, kind, source, webhook_inbox_id,
  occurred_at, evidence_sha256, association_state, sequence_enrollment_id,
  application_state, correlation_id)
select pg_temp.ob(800), pg_temp.ob(30), 'instantly', 'send', 'webhook', pg_temp.ob(700),
  now() - interval '1 hour', pg_temp.sha('fact-immutable'), 'attributed',
  slot.enrollment_id, 'pending', pg_temp.ob(900)
from ob_slot as slot where slot.slot = 1;

select throws_ok(
  pg_catalog.format('delete from app.sending_observations where id = %L', pg_temp.ob(800)),
  '55000',
  'Sending observations are immutable.',
  'a recorded fact cannot be deleted');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set occurred_at = now() where id = %L', pg_temp.ob(800)),
  '55000',
  'Sending observation facts are immutable; only attribution and application markers may change.',
  'the provider''s own time for the fact cannot be rewritten');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set evidence_sha256 = %L where id = %L',
    pg_temp.sha('rewritten'), pg_temp.ob(800)),
  '55000',
  null,
  'the content identity of the fact cannot be rewritten');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set kind = ''reply'' where id = %L', pg_temp.ob(800)),
  '55000',
  null,
  'a send cannot be turned into a reply after the fact');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set webhook_inbox_id = null where id = %L', pg_temp.ob(800)),
  '55000',
  null,
  'a fact cannot be cut loose from the delivery that evidenced it');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set observed_lead_email = %L where id = %L',
    'rewritten@example.test', pg_temp.ob(800)),
  '55000',
  null,
  'observed identity provenance is immutable with the rest of the provider fact');

select lives_ok(
  pg_catalog.format(
    'update app.sending_observations set application_state = ''applied'', applied_at = now() where id = %L',
    pg_temp.ob(800)),
  'the application marker may move, which is what lets a consumer settle a fact it did not write');

select throws_ok(
  pg_catalog.format(
    'update app.sending_observations set application_state = ''pending'', applied_at = null where id = %L',
    pg_temp.ob(800)),
  '55000',
  'An applied observation cannot be unapplied.',
  'an applied fact cannot be returned to the queue and applied a second time');

-- ---------------------------------------------------------------------------
-- The shape constraints, reached directly rather than through the command
-- ---------------------------------------------------------------------------

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'send', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '1111111111111111111111111111111111111111111111111111111111111111',
    'attributed', 'pending', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'an attributed fact without an enrollment is refused');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'send', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '2222222222222222222222222222222222222222222222222222222222222222',
    'conflict', 'pending', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'a conflict without a stated reason is refused, so no conflict is unexplained');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    campaign_version_id, application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'send', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '3333333333333333333333333333333333333333333333333333333333333333',
    'unresolved', '49000000-0000-4000-8000-000000001003', 'pending',
    '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'an unattributed fact cannot carry an execution version, so no version is invented to fill a link');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    occurred_at, evidence_sha256, association_state, application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'send', 'webhook', now(),
    '4444444444444444444444444444444444444444444444444444444444444444',
    'unresolved', 'pending', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'a fact claiming webhook provenance must name the delivery that carried it');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'send', 'reconcile',
    '49000000-0000-4000-8000-000000000700', now(),
    '5555555555555555555555555555555555555555555555555555555555555555',
    'unresolved', 'pending', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'a reconcile-sourced fact cannot claim a webhook delivery it did not come from');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'informational', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '6666666666666666666666666666666666666666666666666666666666666666',
    'unresolved', 'pending', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'an informational fact cannot sit pending, waiting for a consumer that will never come');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'hard_bounce', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '7777777777777777777777777777777777777777777777777777777777777777',
    'unresolved', 'not_applicable', '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'a known fact cannot be marked as needing no consumer, which is how one would go missing');

select throws_ok($$
  insert into app.sending_observations(provider_connection_id, provider, kind, source,
    webhook_inbox_id, occurred_at, evidence_sha256, association_state,
    sequence_enrollment_id, application_state, correlation_id)
  values ('49000000-0000-4000-8000-000000000030', 'instantly', 'hard_bounce', 'webhook',
    '49000000-0000-4000-8000-000000000700', now(),
    '8888888888888888888888888888888888888888888888888888888888888888',
    'attributed', '49000000-0000-4000-8000-000000001009', 'pending',
    '49000000-0000-4000-8000-000000000900')$$,
  '23514', null,
  'an attributed webhook bounce cannot discard its independently observed campaign and lead identity');

-- ---------------------------------------------------------------------------
-- Recording a fact
-- ---------------------------------------------------------------------------

create temporary table ob_rec(label text primary key, outcome text,
  observation_id uuid, application_state text) on commit drop;
grant select, insert on ob_rec to provena_web, provena_worker;
create temporary table ob_operator_task_baseline(task_count integer) on commit drop;
insert into ob_operator_task_baseline
select pg_catalog.count(*)::integer from app.operator_tasks;

set local role provena_worker;
insert into ob_rec
select 'attributed', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'reply', 'reconcile',
  null, 'email', 'provider-email-1',
  now() - interval '30 minutes', now() - interval '31 minutes',
  pg_temp.sha('reply-fact'), (select enrollment_id from ob_slot where slot = 11),
  null, '49000000-0000-4000-8000-000000000900', null,
  'provider-campaign-11', 'taylor@observation-11.example',
  'lead.eleven@example.test', null,
  'provider-email-1', 'thread-initial', 'Thanks, I am interested.', false,
  'Re: Synthetic subject', null, false) as recorded;

insert into ob_rec
select 'replayed', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'reply', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-email-1',
  now(), now(), pg_temp.sha('reply-fact'),
  (select enrollment_id from ob_slot where slot = 11), null,
  '49000000-0000-4000-8000-000000000901', null, null, 'taylor@observation-11.example') as recorded;

insert into ob_rec
select 'unresolved', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'unattributed_inbound', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-email-2',
  now(), null, pg_temp.sha('unattributed-fact'), null, null,
  '49000000-0000-4000-8000-000000000900', null, null, 'taylor@observation-11.example') as recorded;

insert into ob_rec
select 'conflicted', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'reply', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-email-3',
  now(), null, pg_temp.sha('conflict-fact'), null, 'ambiguous_address_ownership',
  '49000000-0000-4000-8000-000000000900', null, null, 'taylor@observation-11.example') as recorded;

insert into ob_rec
select 'informational', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'informational', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), null, null,
  now(), null, pg_temp.sha('informational-fact'), null, null,
  '49000000-0000-4000-8000-000000000900', null, null, 'taylor@observation-11.example') as recorded;

insert into ob_rec
select 'unknownconn', recorded.outcome, recorded.observation_id, recorded.application_state
from private.record_sending_observation(
  '49000000-0000-4000-8000-0000000000ff', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), null, null,
  now(), null, pg_temp.sha('orphan-fact'), null, null,
  '49000000-0000-4000-8000-000000000900') as recorded;
set local role provena_migrator;

select is((select outcome from ob_rec where label = 'attributed'), 'recorded',
  'an attributable known fact is recorded');

select is((select application_state from ob_rec where label = 'attributed'), 'pending',
  'a known fact awaiting its consumer stays pending rather than finalizing as applied');

select is((select outcome from ob_rec where label = 'replayed'), 'duplicate',
  'the same fact arriving twice is a duplicate whatever path it came by');

select is(
  (select observation_id from ob_rec where label = 'replayed'),
  (select observation_id from ob_rec where label = 'attributed'),
  'the duplicate answers with the fact already stored');

select is(
  (select pg_catalog.count(*)::integer from app.sending_observations
   where evidence_sha256 = pg_temp.sha('reply-fact')),
  1,
  'a duplicate fact is stored once, so no count can be incremented twice by a redelivery');

select is((select outcome from ob_rec where label = 'unresolved'), 'attribution_pending',
  'a known fact with no identity is retained as awaiting attribution, not discarded');

select is((select outcome from ob_rec where label = 'conflicted'), 'conflict',
  'contradictory identity is retained as a conflict rather than resolved by guessing');

select is(
  (select sequence_enrollment_id from app.sending_observations
   where evidence_sha256 = pg_temp.sha('conflict-fact')),
  null,
  'a conflicting fact is attached to no enrollment, so no wrong owner is recorded');

select is((select outcome from ob_rec where label = 'unknownconn'), 'ignored',
  'a fact for an unknown connection is refused');

select is(
  (select pg_catalog.count(*)::integer from app.sending_observations
   where evidence_sha256 = pg_temp.sha('orphan-fact')),
  0,
  'the refused fact stored nothing');

-- ---------------------------------------------------------------------------
-- What recording a fact must NOT do
-- ---------------------------------------------------------------------------

select is(
  (select status::text from app.campaign_memberships
   where id = (select membership_id from ob_slot where slot = 1)),
  'email_eligible',
  'recording a hard bounce leaves the membership status untouched');

select is(
  (select blocked_reason from app.campaign_memberships
   where id = (select membership_id from ob_slot where slot = 1)),
  null,
  'recording a hard bounce blocks nothing, because a bounce is not a suppression');

select is(
  (select pg_catalog.count(*)::integer from app.company_suppressions),
  0,
  'no fact recorded here writes a suppression row');

-- Measures what M12's commands did, and says only that. Whether some later
-- slice raises a task of its own is not what this transaction can observe.
select is(
  (select pg_catalog.count(*)::integer from app.operator_tasks) -
    (select task_count from ob_operator_task_baseline),
  0,
  'no command in this suite raised an operator task');

select is(
  (select pg_catalog.count(*)::integer from app.message_delivery_events),
  0,
  'recording a bounce fact writes no delivery event, which the consumer owns');

select is(
  (select pg_catalog.count(*)::integer from app.contact_methods
   where verification_status = 'invalid'),
  0,
  'recording a bounce invalidates no address, which is M7''s command and not this one');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 1)),
  'active',
  'recording a bounce does not move the enrollment, terminal or otherwise');

select is(
  (select application_state || ':' || association_state from app.sending_observations
   where evidence_sha256 = pg_temp.sha('informational-fact')),
  'not_applicable:unresolved',
  'an informational fact finalizes as needing no consumer and claims no identity');

select is(
  (select pg_catalog.count(*)::integer from app.sending_observations
   where application_state = 'pending'),
  3,
  'exactly the three known facts are pending; the informational one is not queued behind them');

-- ---------------------------------------------------------------------------
-- The identity matcher
-- ---------------------------------------------------------------------------

create temporary table ob_match(label text primary key, outcome text,
  enrollment_id uuid, company_id uuid) on commit drop;
grant select, insert on ob_match to provena_web, provena_worker;

set local role provena_worker;
insert into ob_match
select 'exact', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  'lead.one@example.test', null) as found;

insert into ob_match
select 'casing', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  '  Lead.One@Example.Test  ', null) as found;

insert into ob_match
select 'agreeingid', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  'lead.one@example.test', (select enrollment_id from ob_slot where slot = 1)) as found;

insert into ob_match
select 'disagreeingid', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  'lead.one@example.test', (select enrollment_id from ob_slot where slot = 2)) as found;

insert into ob_match
select 'wrongcampaign', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-2',
  'lead.one@example.test', null) as found;

insert into ob_match
select 'unknownaddress', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  'nobody@example.test', null) as found;

insert into ob_match
select 'noaddress', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  null, null) as found;
set local role provena_migrator;

select is((select outcome from ob_match where label = 'exact'), 'matched',
  'an address owned in the named provider campaign matches its enrollment');

select is(
  (select enrollment_id from ob_match where label = 'exact'),
  (select enrollment_id from ob_slot where slot = 1),
  'the match names the enrollment that actually owns the address');

select is(
  (select company_id from ob_match where label = 'exact'),
  pg_temp.ob(20),
  'the match carries the owning Company, which scopes everything a consumer may then do');

select is((select outcome from ob_match where label = 'casing'), 'matched',
  'the provider''s casing and padding do not defeat the match, because the address is normalized');

select is((select outcome from ob_match where label = 'agreeingid'), 'matched',
  'a supplied enrollment id that agrees with the address mapping is accepted');

select is((select outcome from ob_match where label = 'disagreeingid'), 'conflict',
  'a supplied enrollment id that disagrees is contradictory evidence, not authority');

select is(
  (select enrollment_id from ob_match where label = 'disagreeingid'),
  null,
  'the contradicted match names no enrollment, so the custom id cannot override the mapping');

select is((select outcome from ob_match where label = 'wrongcampaign'), 'unmatched',
  'an address owned in a different provider campaign is not matched');

select is((select outcome from ob_match where label = 'unknownaddress'), 'unmatched',
  'an address Provena never sent to is unmatched');

select is((select outcome from ob_match where label = 'noaddress'), 'unmatched',
  'a delivery carrying no address is unmatched rather than matched to something');

-- Two mailboxes in one provider campaign owning the same address is
-- contradictory. A cross-owner merge on an address match would be worse than
-- no match at all, so it must read as a conflict.
insert into app.sending_address_ownership(
  sending_inbox_id, company_id, normalized_email, person_id, provider_campaign_id,
  sequence_enrollment_id, claimed_at)
select other.inbox_id, pg_temp.ob(20), 'lead.one@example.test', other.person_id,
  slot.provider_campaign_id, other.enrollment_id, now()
from ob_slot as slot, ob_slot as other
where slot.slot = 1 and other.slot = 4;

set local role provena_worker;
insert into ob_match
select 'twoowners', found.outcome, found.sequence_enrollment_id, found.company_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-1',
  'lead.one@example.test', null) as found;
set local role provena_migrator;

select is((select outcome from ob_match where label = 'twoowners'), 'conflict',
  'one address owned twice in one provider campaign is a conflict, never a chosen winner');

select is(
  (select enrollment_id from ob_match where label = 'twoowners'),
  null,
  'the ambiguous match names no enrollment, so no reply lands in the wrong candidacy');

-- ---------------------------------------------------------------------------
-- Provisional conversations
-- ---------------------------------------------------------------------------

create temporary table ob_conv(label text primary key, outcome text,
  conversation_id uuid) on commit drop;
grant select, insert on ob_conv to provena_web, provena_worker;

set local role provena_worker;
insert into ob_conv
select 'created', made.outcome, made.conversation_id
from private.ensure_enrollment_conversation(
  (select enrollment_id from ob_slot where slot = 2),
  '49000000-0000-4000-8000-000000000900') as made;
insert into ob_conv
select 'again', made.outcome, made.conversation_id
from private.ensure_enrollment_conversation(
  (select enrollment_id from ob_slot where slot = 2),
  '49000000-0000-4000-8000-000000000901') as made;
insert into ob_conv
select 'othercompany', made.outcome, made.conversation_id
from private.ensure_enrollment_conversation(
  (select enrollment_id from ob_slot where slot = 3),
  '49000000-0000-4000-8000-000000000900') as made;
insert into ob_conv
select 'missing', made.outcome, made.conversation_id
from private.ensure_enrollment_conversation(
  '49000000-0000-4000-8000-0000000000ee',
  '49000000-0000-4000-8000-000000000900') as made;
set local role provena_migrator;

select is((select outcome from ob_conv where label = 'created'), 'created',
  'an enrollment gets a conversation before any provider thread exists');

select is(
  (select external_thread_id from app.conversations
   where id = (select conversation_id from ob_conv where label = 'created')),
  null,
  'the provisional conversation carries no thread, so a null thread is never its own key');

select is((select outcome from ob_conv where label = 'again'), 'existing',
  'a second call returns the mapping rather than a second conversation');

select is(
  (select conversation_id from ob_conv where label = 'again'),
  (select conversation_id from ob_conv where label = 'created'),
  'the repeat call names the same conversation');

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_conversations),
  2,
  'two enrollments produced exactly two mappings');

select is((select outcome from ob_conv where label = 'missing'), 'not_found',
  'an enrollment that does not exist gets no conversation');

select throws_ok(
  pg_catalog.format($$
    insert into app.enrollment_conversations(sequence_enrollment_id, conversation_id,
      company_id, role_id, candidacy_id)
    select %L, conversation_id, company_id, role_id, candidacy_id
    from app.enrollment_conversations limit 1$$,
    (select enrollment_id from ob_slot where slot = 2)),
  '23505',
  null,
  'an enrollment cannot be mapped to two conversations');

create temporary table ob_bind(label text primary key, outcome text) on commit drop;
grant select, insert on ob_bind to provena_web, provena_worker;

set local role provena_worker;
insert into ob_bind
select 'first', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'created'), 'thread-alpha',
  '49000000-0000-4000-8000-000000000030') as bound;
insert into ob_bind
select 'same', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'created'), 'thread-alpha',
  '49000000-0000-4000-8000-000000000030') as bound;
insert into ob_bind
select 'different', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'created'), 'thread-beta',
  '49000000-0000-4000-8000-000000000030') as bound;
insert into ob_bind
select 'crossowner', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'othercompany'), 'thread-alpha',
  '49000000-0000-4000-8000-000000000030') as bound;
insert into ob_bind
select 'null-thread', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'othercompany'), null,
  '49000000-0000-4000-8000-000000000030') as bound;
insert into ob_bind
select 'blank-thread', bound.outcome
from private.bind_sending_conversation_thread(
  (select conversation_id from ob_conv where label = 'othercompany'), '   ',
  '49000000-0000-4000-8000-000000000030') as bound;
set local role provena_migrator;

select is((select outcome from ob_bind where label = 'first'), 'bound',
  'real thread evidence binds the provisional conversation');

select is((select outcome from ob_bind where label = 'same'), 'already_bound',
  'rebinding the same thread is recognised rather than treated as new evidence');

select is((select outcome from ob_bind where label = 'different'), 'conflict',
  'a second, different thread for one conversation is a conflict');

select is(
  (select external_thread_id from app.conversations
   where id = (select conversation_id from ob_conv where label = 'created')),
  'thread-alpha',
  'the refused rebinding left the original thread in place');

select is((select outcome from ob_bind where label = 'crossowner'), 'conflict',
  'one thread cannot be bound across two Companies, whatever the address evidence says');

select is((select outcome from ob_bind where label = 'null-thread'), 'invalid_thread_id',
  'a null provider thread cannot become conversation identity');
select is((select outcome from ob_bind where label = 'blank-thread'), 'invalid_thread_id',
  'a blank provider thread cannot become conversation identity');

insert into app.conversations(
  id, company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, status)
select pg_temp.ob(696), company_id, role_id, candidacy_id, campaign_id, channel,
  provider_connection_id, 'open'
from app.conversations
where id = (select conversation_id from ob_conv where label = 'created');
update app.enrollment_conversations
set conversation_id = pg_temp.ob(696)
where conversation_id = (select conversation_id from ob_conv where label = 'created');

set local role provena_worker;
insert into ob_bind
select 'same-owner-merge', bound.outcome
from private.bind_sending_conversation_thread(
  pg_temp.ob(696), 'thread-alpha',
  '49000000-0000-4000-8000-000000000030') as bound;
set local role provena_migrator;

select is((select outcome from ob_bind where label = 'same-owner-merge'), 'merged',
  'same-owner duplicate conversations converge on the already-bound thread');
select is(
  (select conversation_id from app.enrollment_conversations
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 2)),
  (select conversation_id from ob_conv where label = 'created'),
  'the provisional enrollment mapping moves to the canonical conversation');
select is((select pg_catalog.count(*)::integer from app.conversations where id = pg_temp.ob(696)), 0,
  'the duplicate provisional conversation is removed after references converge');

select is(
  (select external_thread_id from app.conversations
   where id = (select conversation_id from ob_conv where label = 'othercompany')),
  null,
  'the refused cross-owner binding wrote nothing');

-- The backstop under the command's refusal above. Asserted directly because the
-- command returning `conflict` and the database refusing the write are two
-- separate defences, and mutating the command away shows only that one of them
-- exists.
select throws_ok(
  pg_catalog.format(
    'update app.conversations set external_thread_id = ''thread-alpha'' where id = %L',
    (select conversation_id from ob_conv where label = 'othercompany')),
  '23505',
  null,
  'one provider thread cannot be held by two conversations, whatever writes to them');

-- The three values the reducers would otherwise each re-read. They are asserted
-- against their sources rather than against literals, because a literal here
-- would be an assertion that some producer can produce that value, and that is
-- the one assertion a literal never makes.
create temporary table ob_match_detail(
  label text primary key, outcome text, channel text, mailbox_address text,
  provider_lead_id text, provider_campaign_id uuid) on commit drop;
grant select, insert on ob_match_detail to provena_web, provena_worker;

-- Slot 3, not slot 1: the conflict fixture above left slot 1's address with two
-- owners on purpose, so a lookup there answers `conflict` and would measure
-- nothing about the three new values.
update app.sending_address_ownership
set provider_lead_id = 'provider-lead-3'
where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 3);

set local role provena_worker;
insert into ob_match_detail
select 'exact', found.outcome, found.channel, found.mailbox_address,
  found.provider_lead_id, found.provider_campaign_id
from private.find_enrollment_for_webhook(
  '49000000-0000-4000-8000-000000000030',
  'provider-campaign-3',
  'lead.three@example.test', null) as found;
set local role provena_migrator;

select is((select outcome from ob_match_detail where label = 'exact'), 'matched',
  'the detail lookup matched at all');

select is(
  (select channel from ob_match_detail where label = 'exact'),
  (select enrollment.channel::text from app.sequence_enrollments as enrollment
   where enrollment.id = (select enrollment_id from ob_slot where slot = 3)),
  'the match carries the enrollment''s channel, which is what decides whether a fact has a provider campaign to act in at all');

select is(
  (select mailbox_address from ob_match_detail where label = 'exact'),
  (select inbox.email::text from app.sending_inboxes as inbox
   where inbox.id = (select inbox_id from ob_slot where slot = 3)),
  'and the mailbox it left from, which is the unit the day allowance is kept per');

select is(
  (select provider_lead_id from ob_match_detail where label = 'exact'),
  'provider-lead-3',
  'and the provider''s own handle for the lead, which no webhook payload carries and the reconcile needs');

select is(
  (select provider_campaign_id from ob_match_detail where label = 'exact'),
  (select provider_campaign_id from ob_slot where slot = 3),
  'and Provena''s internal provider campaign stays distinct from the external lookup key');

-- ---------------------------------------------------------------------------
-- The reply and its handoff commit together
-- ---------------------------------------------------------------------------

create temporary table ob_reply(label text primary key, outcome text,
  message_id uuid, handoff_state text, outbox_event_id uuid,
  queued integer, held integer) on commit drop;
grant select, insert on ob_reply to provena_web, provena_worker;

set local role provena_worker;
insert into ob_reply
select 'mismatch', replied.outcome, replied.message_id, replied.handoff_state,
  replied.outbox_event_id, replied.queued_control_count, replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 3),
  (select observation_id from ob_rec where label = 'unresolved'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 11),
  'lead.eleven@example.test',
  'taylor@observation-11.example',
  null,
  null, null, 'Must not be stored.', false, null, now(), false,
  (select inbox_row from ob_inbox where label = 'one'), pg_temp.ob(899)) as replied;
insert into ob_reply
select 'first', replied.outcome, replied.message_id, replied.handoff_state,
  replied.outbox_event_id, replied.queued_control_count, replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 11),
  (select observation_id from ob_rec where label = 'attributed'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 11),
  'lead.eleven@example.test',
  'taylor@observation-11.example',
  null,
  'provider-email-1', 'thread-initial', 'Thanks, I am interested.', false,
  'Re: Synthetic subject', now() - interval '30 minutes', false,
  null,
  '49000000-0000-4000-8000-000000000900') as replied;
insert into ob_reply
select 'replay', replied.outcome, replied.message_id, replied.handoff_state,
  replied.outbox_event_id, replied.queued_control_count, replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 11),
  (select observation_id from ob_rec where label = 'attributed'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 11),
  'lead.eleven@example.test',
  'taylor@observation-11.example',
  null,
  'provider-email-1', 'thread-initial', 'Thanks, I am interested.', false,
  'Re: Synthetic subject', now() - interval '30 minutes', false, null,
  '49000000-0000-4000-8000-000000000901') as replied;
insert into ob_reply
select 'evidence-mismatch', replied.outcome, replied.message_id,
  replied.handoff_state, replied.outbox_event_id,
  replied.queued_control_count, replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 11),
  (select observation_id from ob_rec where label = 'attributed'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 11),
  'lead.eleven@example.test', 'taylor@observation-11.example', null,
  'provider-email-1', 'thread-initial', 'Thanks, I am interested.', false,
  'Re: Synthetic subject', now() - interval '29 minutes', false, null,
  '49000000-0000-4000-8000-000000000902') as replied;
set local role provena_migrator;

select is((select outcome from ob_reply where label = 'first'), 'recorded',
  'a matched reply is recorded');

select is((select outcome from ob_reply where label = 'mismatch'), 'observation_mismatch',
  'a non-reply or unrelated observation is refused before any reply state is written');

select is((select outcome from ob_reply where label = 'evidence-mismatch'),
  'observation_mismatch',
  'a reply reducer cannot replace the immutable observation occurrence');

select is(
  (select pg_catalog.count(*)::integer from app.messages
   where id = (select message_id from ob_reply where label = 'first')
     and direction = 'inbound'),
  1,
  'the inbound message is stored');

select is(
  (select pg_catalog.count(*)::integer from app.replies
   where message_id = (select message_id from ob_reply where label = 'first')),
  1,
  'the reply row is stored beside its message');

select is(
  (select sending_observation_id from app.replies
   where message_id = (select message_id from ob_reply where label = 'first')),
  (select observation_id from ob_rec where label = 'attributed'),
  'the reply records the exact observation used as its null-safe replay identity');

-- Phrased about the row rather than about the world. Triage does not exist
-- yet, but "pending" is not a statement about its absence: it is a statement
-- that nothing has acknowledged this handoff. That stays true after a
-- classifier lands, and the acknowledgement assertions below are the other
-- half of the same claim.
select is(
  (select state from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  'pending',
  'the Triage handoff is written pending');

select ok(
  (select acknowledged_at is null and acknowledged_generation is null
     and dispatch_generation = 1 and dispatch_attempt = 1
   from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  'it is pending because nothing has acknowledged it, not because nothing could');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where id = (select outbox_event_id from ob_reply where label = 'first')
     and event_type = 'provena/reply.classify.requested.v1'),
  1,
  'the classification request is appended in the same transaction');

select is(
  (select (payload_json ->> 'dispatchGeneration')::integer
   from app.outbox_events
   where id = (select outbox_event_id from ob_reply where label = 'first')),
  1,
  'the transactional handoff names its initial dispatch generation');

select ok(
  not exists(
    select 1 from app.outbox_events
    where id = (select outbox_event_id from ob_reply where label = 'first')
      and payload_json::text like '%interested%'),
  'the reply body does not travel in the event, which carries identifiers only');

select is(
  (select state from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  'pending',
  'publishing the event is not acknowledgement, so the handoff is still pending after it');

select is((select outcome from ob_reply where label = 'replay'), 'duplicate',
  'the same observation with no provider message id is still a duplicate');

select is(
  (select pg_catalog.count(*)::integer from app.messages where direction = 'inbound'),
  1,
  'a replayed reply stores no second message');

select is(
  (select pg_catalog.count(*)::integer from app.reply_classification_handoffs),
  1,
  'a replayed reply queues no second handoff');

select is(
  (select application_state from app.sending_observations
   where evidence_sha256 = pg_temp.sha('reply-fact')),
  'applied',
  'recording the reply settled the observation that justified it, in the same transaction');

-- Redispatch, and the acknowledgement fencing that only means something once
-- something can move the generation.
--
-- Every generation below comes from the claim rather than from a literal. The
-- earlier version of this block typed `7` against a stored `1`: the assertion
-- passed, its mutation control failed correctly, and the state it discriminated
-- could not arise in production because nothing wrote the generation. A literal
-- in a test is an assertion that some producer can produce that value, and it
-- is the one assertion the test never makes.
/* Retired direct-publisher contract. Recovery now appends generic outbox rows.
create temporary table ob_ack(label text primary key, outcome text) on commit drop;
grant select, insert on ob_ack to provena_web, provena_worker;
create temporary table ob_dispatch(
  label text primary key, message_id uuid, company_id uuid, role_id uuid,
  candidacy_id uuid, correlation_id uuid, generation integer, attempt integer)
  on commit drop;
grant select, insert on ob_dispatch to provena_web, provena_worker;

set local role provena_worker;
insert into ob_dispatch
select 'first', claimed.message_id, claimed.company_id, claimed.role_id,
  claimed.candidacy_id, claimed.correlation_id,
  claimed.dispatch_generation, claimed.dispatch_attempt
from private.claim_reply_classification_handoffs(10, now()) as claimed;
set local role provena_migrator;

select is((select message_id from ob_dispatch where label = 'first'),
  (select message_id from ob_reply where label = 'first'),
  'the pending handoff is claimed for dispatch');

select is((select generation from ob_dispatch where label = 'first'), 2,
  'claiming moves the dispatch generation off its default, which is what makes the fencing reachable');

select is((select attempt from ob_dispatch where label = 'first'), 1,
  'and counts the attempt, so an unbounded redispatch loop is visible in the row');

select is((select company_id from ob_dispatch where label = 'first'),
  (select company_id from app.messages where id = (select message_id from ob_reply where label = 'first')),
  'the claim returns the reply Company without granting the worker a table read');
select is((select role_id from ob_dispatch where label = 'first'),
  (select role_id from app.messages where id = (select message_id from ob_reply where label = 'first')),
  'the claim returns the reply Role from the durable message owner');
select is((select candidacy_id from ob_dispatch where label = 'first'),
  (select candidacy_id from app.messages where id = (select message_id from ob_reply where label = 'first')),
  'the claim returns the reply candidacy from the durable message owner');
select is((select correlation_id from ob_dispatch where label = 'first'),
  (select correlation_id from app.reply_classification_handoffs where message_id = (select message_id from ob_reply where label = 'first')),
  'the claim returns the stored handoff correlation rather than inventing one');

select is(
  (select state from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  'pending',
  'claiming does not accept the work, because publishing is not acknowledgement');

-- Settling a failure defers rather than terminates, and cannot reach accepted.
set local role provena_worker;
insert into ob_ack
select 'deferred', settled.outcome
from private.settle_reply_classification_dispatch(
  (select message_id from ob_dispatch where label = 'first'),
  (select generation from ob_dispatch where label = 'first'),
  'publish_failed', now() + interval '30 seconds', now()) as settled;
insert into ob_ack
select 'settlestale', settled.outcome
from private.settle_reply_classification_dispatch(
  (select message_id from ob_dispatch where label = 'first'),
  (select generation from ob_dispatch where label = 'first') - 1,
  'publish_failed', now(), now()) as settled;
set local role provena_migrator;

select is((select outcome from ob_ack where label = 'deferred'), 'deferred',
  'a failed publish defers the handoff rather than ending it');

select is(
  (select state || ':' || last_error_code from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  'failed:publish_failed',
  'the deferral records why, and never reaches accepted');

select is((select outcome from ob_ack where label = 'settlestale'), 'stale_generation',
  'settling a superseded dispatch is refused, so a slow publisher cannot overwrite a newer one');

-- The stale acknowledgement below supersedes a REAL generation: this second
-- claim moves it again, so the first claim's number is genuinely historical
-- rather than a value chosen to be wrong.
set local role provena_worker;
insert into ob_dispatch
select 'second', claimed.message_id, claimed.company_id, claimed.role_id,
  claimed.candidacy_id, claimed.correlation_id,
  claimed.dispatch_generation, claimed.dispatch_attempt
from private.claim_reply_classification_handoffs(10, now() + interval '1 minute') as claimed;
insert into ob_ack
select 'published', settled.outcome
from private.settle_reply_classification_dispatch(
  (select message_id from ob_dispatch where label = 'second'),
  (select generation from ob_dispatch where label = 'second'),
  null, null, now() + interval '1 minute') as settled;
insert into ob_dispatch
select 'after-published', claimed.message_id, claimed.company_id, claimed.role_id,
  claimed.candidacy_id, claimed.correlation_id,
  claimed.dispatch_generation, claimed.dispatch_attempt
from private.claim_reply_classification_handoffs(10, now() + interval '10 minutes') as claimed;
set local role provena_migrator;

select is(
  (select generation from ob_dispatch where label = 'second'),
  (select generation from ob_dispatch where label = 'first') + 1,
  'a redispatch supersedes the previous generation rather than reusing it');

select is((select outcome from ob_ack where label = 'published'), 'published',
  'a successful publication records that exact generation while awaiting Triage');
select is((select pg_catalog.count(*)::integer from ob_dispatch where label = 'after-published'), 0,
  'a published generation is not immediately claimable again before acknowledgement');
select is(
  (select published_generation from app.reply_classification_handoffs
   where message_id = (select message_id from ob_reply where label = 'first')),
  (select generation from ob_dispatch where label = 'second'),
  'the durable handoff records which generation reached the downstream transport');

set local role provena_worker;
insert into ob_ack
select 'stale', acked.outcome
from private.acknowledge_reply_handoff(
  (select message_id from ob_reply where label = 'first'),
  (select generation from ob_dispatch where label = 'first'), now()) as acked;
insert into ob_ack
select 'current', acked.outcome
from private.acknowledge_reply_handoff(
  (select message_id from ob_reply where label = 'first'),
  (select generation from ob_dispatch where label = 'second'), now()) as acked;
insert into ob_ack
select 'again', acked.outcome
from private.acknowledge_reply_handoff(
  (select message_id from ob_reply where label = 'first'),
  (select generation from ob_dispatch where label = 'second'), now()) as acked;
set local role provena_migrator;

select is((select outcome from ob_ack where label = 'stale'), 'stale_generation',
  'an acknowledgement of a superseded dispatch generation is history, not an acceptance');

select is((select outcome from ob_ack where label = 'current'), 'accepted',
  'an acknowledgement of the exact current generation is accepted');

select is((select outcome from ob_ack where label = 'again'), 'already_accepted',
  'a repeated acknowledgement does not accept twice');

select ok(
  (select handoff.acknowledged_at is not null
     and handoff.acknowledged_generation
           = (select generation from ob_dispatch where label = 'second')
   from app.reply_classification_handoffs as handoff
   where handoff.message_id = (select message_id from ob_reply where label = 'first')),
  'acceptance records which generation was answered, taken from the claim that made it');

select throws_ok($$
  update app.reply_classification_handoffs
  set state = 'accepted', acknowledged_at = null, acknowledged_generation = null$$,
  '23514', null,
  'a handoff cannot be accepted without the acknowledgement that accepted it');

-- The backstop under the generation check above. Asserted directly because the
-- command's refusal and the constraint's refusal are two separate defences, and
-- a test that only exercises the command cannot tell whether the second exists.
select throws_ok($$
  update app.reply_classification_handoffs set acknowledged_generation = 7$$,
  '23514', null,
  'a handoff cannot record acknowledgement of a generation it never dispatched');
*/

create temporary table ob_ack(label text primary key, outcome text) on commit drop;
grant select, insert on ob_ack to provena_web, provena_worker;
create temporary table ob_recovery(label text primary key, message_id uuid,
  outcome text, outbox_event_id uuid, generation integer) on commit drop;
grant select, insert on ob_recovery to provena_web, provena_worker;

select ok((select dispatch_attempt = 1 and dispatch_generation = 1
    from app.reply_classification_handoffs
    where message_id = (select message_id from ob_reply where label = 'first')),
  'the transactional outbox row is dispatch generation one and attempt one');
select is((select pg_catalog.count(*)::integer from app.reply_handoff_dispatches
    where message_id = (select message_id from ob_reply where label = 'first')), 1,
  'the initial generation has an immutable dispatch-to-outbox association');

update app.outbox_events set status = 'succeeded', published_at = now() - interval '6 minutes'
where id = (select outbox_event_id from ob_reply where label = 'first');

set local role provena_worker;
insert into ob_recovery
select 'expired', recovered.message_id, recovered.outcome,
  recovered.outbox_event_id, recovered.dispatch_generation
from private.recover_reply_classification_handoffs(10, now()) as recovered;
set local role provena_migrator;

select is((select outcome from ob_recovery where label = 'expired'), 'queued',
  'a published but unacknowledged generation expires into durable recovery');
select is((select generation from ob_recovery where label = 'expired'), 2,
  'recovery mints a new generation rather than replaying an ambiguous identity');
select is((select pg_catalog.count(*)::integer from app.reply_handoff_dispatches
    where message_id = (select message_id from ob_reply where label = 'first')), 2,
  'both generations remain durable for late acknowledgement evidence');
select is((select causation_id from app.outbox_events
    where id = (select outbox_event_id from ob_recovery where label = 'expired')),
  (select outbox_event_id from ob_reply where label = 'first'),
  'the recovery outbox row causally names the prior generation');
select ok((select payload_json ->> 'outboxEventId' = id::text
    and (payload_json ->> 'dispatchGeneration')::integer = 2
    from app.outbox_events
    where id = (select outbox_event_id from ob_recovery where label = 'expired')),
  'the generic transport envelope carries its own durable generation identity');

set local role provena_worker;
insert into ob_ack
select 'delivered-prior', acked.outcome
from private.acknowledge_reply_handoff(
  (select message_id from ob_reply where label = 'first'), 1, now()) as acked;
set local role provena_migrator;

select is((select outcome from ob_ack where label = 'delivered-prior'), 'accepted',
  'a legitimately published prior generation remains acknowledgeable after recovery');
select is((select acknowledged_generation from app.reply_classification_handoffs
    where message_id = (select message_id from ob_reply where label = 'first')), 1,
  'acceptance records the delivered generation rather than the newer current pointer');
select is((select pg_catalog.count(*)::integer
    from private.recover_reply_classification_handoffs(10, now() + interval '1 day')), 0,
  'accepted work is never recovered again');
select ok(pg_catalog.to_regprocedure(
    'private.claim_reply_classification_handoffs(integer,timestamp with time zone)') is null,
  'the direct-publisher claim door no longer exists');

-- ---------------------------------------------------------------------------
-- Resource cursors
-- ---------------------------------------------------------------------------

create temporary table ob_cursor(label text primary key, outcome text,
  cursor_id uuid, watermark timestamptz) on commit drop;
grant select, insert on ob_cursor to provena_web, provena_worker;

set local role provena_worker;
insert into ob_cursor
select 'first', claimed.outcome, claimed.cursor_id, claimed.watermark_at
from private.claim_sending_resource_cursor(
  '49000000-0000-4000-8000-000000000030', 'email', 'poller-a', 60, now()) as claimed;
insert into ob_cursor
select 'contended', claimed.outcome, claimed.cursor_id, claimed.watermark_at
from private.claim_sending_resource_cursor(
  '49000000-0000-4000-8000-000000000030', 'email', 'poller-b', 60, now()) as claimed;
insert into ob_cursor
select 'settled', settled.outcome, null::uuid, null::timestamptz
from private.settle_sending_resource_cursor(
  (select cursor_id from ob_cursor where label = 'first'), 'poller-a',
  '{"page":2}'::jsonb, now() - interval '5 minutes', null, now()) as settled;
insert into ob_cursor
select 'lost', settled.outcome, null::uuid, null::timestamptz
from private.settle_sending_resource_cursor(
  (select cursor_id from ob_cursor where label = 'first'), 'poller-b',
  '{"page":9}'::jsonb, now(), null, now()) as settled;
-- Re-claim before attempting the rewind. Settling releases the lease, so a
-- second settle by the same owner is refused as lease_lost and never reaches
-- the watermark at all. Without this claim the rewind assertion below passes
-- whether or not the watermark is guarded, which makes it no assertion at all —
-- found by mutating greatest() away and watching the suite stay green.
insert into ob_cursor
select 'reclaim', claimed.outcome, claimed.cursor_id, claimed.watermark_at
from private.claim_sending_resource_cursor(
  '49000000-0000-4000-8000-000000000030', 'email', 'poller-a', 60, now()) as claimed;
insert into ob_cursor
select 'rewind', settled.outcome, null::uuid, null::timestamptz
from private.settle_sending_resource_cursor(
  (select cursor_id from ob_cursor where label = 'first'), 'poller-a',
  null, now() - interval '2 hours', null, now()) as settled;
set local role provena_migrator;

select is((select outcome from ob_cursor where label = 'first'), 'claimed',
  'a resource cursor is created and claimed on first use');

select is((select outcome from ob_cursor where label = 'contended'), 'unavailable',
  'a second poller cannot take a cursor another holds');

select is((select outcome from ob_cursor where label = 'settled'), 'settled',
  'the holder settles its cursor');

select is(
  (select cursor_json from app.integration_sync_cursors
   where id = (select cursor_id from ob_cursor where label = 'first')),
  '{"page":2}'::jsonb,
  'settling stores the position the poll reached');

select is((select outcome from ob_cursor where label = 'lost'), 'lease_lost',
  'settling is fenced on the lease owner exactly as finalizing is on the claim token');

select is(
  (select cursor_json from app.integration_sync_cursors
   where id = (select cursor_id from ob_cursor where label = 'first')),
  '{"page":2}'::jsonb,
  'the refused settlement overwrote nothing');

select is((select outcome from ob_cursor where label = 'reclaim'), 'claimed',
  'a settled cursor is claimable again, so the rewind below is actually attempted');

select is((select outcome from ob_cursor where label = 'rewind'), 'settled',
  'the rewinding settlement is accepted by the lease and reaches the watermark');

select ok(
  (select watermark_at > now() - interval '10 minutes'
   from app.integration_sync_cursors
   where id = (select cursor_id from ob_cursor where label = 'first')),
  'an older watermark never rewinds the one already recorded');

select is(
  (select pg_catalog.count(*)::integer from app.sending_observations),
  5,
  'the whole suite recorded exactly the facts it meant to, and no reducer invented another');

-- ---------------------------------------------------------------------------
-- record_send_confirmed
-- ---------------------------------------------------------------------------

create function pg_temp.snapshot() returns jsonb language sql immutable as $fn$
  select '{
    "schemaVersion": 1,
    "readiness": {"minimumWarmupHours": 336, "minimumHealthScore": 80, "inboxDailySendCap": 30},
    "dayPolicy": {"dailyCap": 30, "rampStart": 10, "rampIncrement": 4, "rampRestartDays": 7,
      "timeZone": "America/Chicago", "weekdays": [1,2,3,4,5],
      "windowStartMinute": 480, "windowEndMinute": 960},
    "releaseIntervalMinutes": 30, "bounceRateHalt": 0.02,
    "complaintRateHalt": 0.001, "rateMinimumSends": 50
  }'::jsonb;
$fn$;

-- Two scheduled executions on slot 3's enrollment, so the command can be shown
-- leaving every one of them alone, and so a bounce writer's link has somewhere
-- to point.
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(770 + step_row.position), slot.enrollment_id, slot.version_id,
  pg_temp.ob(30), 'email', slot.candidacy_id, step_row.id, 'scheduled',
  now() - interval '1 hour' + (step_row.position * interval '1 minute'), 1
from ob_slot as slot
inner join app.campaign_steps as step_row on step_row.campaign_version_id = slot.version_id
where slot.slot = 3;

create temporary table ob_send(
  label text primary key, outcome text, message_id uuid, sending_day date,
  counted boolean, execution_id uuid) on commit drop;
grant select, insert on ob_send to provena_web, provena_worker;
create temporary table ob_obs(label text primary key, observation_id uuid) on commit drop;
grant select, insert on ob_obs to provena_web, provena_worker;

set local role provena_worker;
insert into ob_obs
select 'send3', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-send-3',
  now() - interval '20 minutes', null, pg_temp.sha('send-fact-3'),
  (select enrollment_id from ob_slot where slot = 3), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_send
select 'unattributed', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 3),
  (select observation_id from ob_obs where label = 'send3'),
  null, null, null, now() - interval '20 minutes',
  now() - interval '20 minutes', '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_send where label = 'unattributed'), 'recorded',
  'a send is recorded on the strength of having happened, with no step to place it');

select is(
  (select body_text from app.messages
   where id = (select message_id from ob_send where label = 'unattributed')),
  '',
  'an unavailable body is stored empty rather than invented');

select ok(
  (select message.webhook_inbox_id is not null
   from app.messages as message
   where message.id = (select message_id from ob_send where label = 'unattributed')),
  'and carries the delivery link, so a reader can tell unavailable from genuinely empty');

select is(
  (select pg_catalog.count(*)::integer from app.message_delivery_events as delivery
   where delivery.message_id = (select message_id from ob_send where label = 'unattributed')
     and delivery.status = 'sent'
     and delivery.webhook_inbox_id is not null),
  1,
  'the delivery event records the send and resolves back to the delivery that proved it');

select is(
  (select execution_id from ob_send where label = 'unattributed'),
  null,
  'no execution is attributed: the provider evidences neither the step nor the version');

select is(
  (select pg_catalog.count(*)::integer from app.sequence_step_executions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 3)
     and status = 'scheduled' and message_id is null),
  (select pg_catalog.count(*)::integer from app.campaign_steps
   where campaign_version_id = (select version_id from ob_slot where slot = 3)),
  'and every execution stays scheduled and unlinked, so no wrong sent history is written');

select is(
  (select campaign_version_id from app.sending_observations
   where id = (select observation_id from ob_obs where label = 'send3')),
  null,
  'the copy version stays unresolved, because the provider evidences a step and not a version');

select is((select counted from ob_send where label = 'unattributed'), false,
  'no ledger row exists for the day, so the send is counted against nothing rather than against an invented allowance');

-- A ledger row for the same mailbox and day, so counting can be observed.
insert into app.mailbox_send_ledger(
  sending_inbox_id, company_id, policy_day, policy_snapshot_json, send_time_zone,
  window_start_at, window_end_at, total_allowance, ramp_day, sent_count)
select slot.inbox_id, pg_temp.ob(20),
  (now() at time zone 'America/Chicago')::date, pg_temp.snapshot(),
  'America/Chicago', now() - interval '2 hours', now() + interval '6 hours', 30, 1, 4
from ob_slot as slot where slot.slot = 1;

set local role provena_worker;
insert into ob_obs
select 'send1', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-send-1',
  now(), null, pg_temp.sha('send-fact-1'),
  (select enrollment_id from ob_slot where slot = 1), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_send
select 'counted', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 1),
  (select observation_id from ob_obs where label = 'send1'),
  null, null, null, now(), now(),
  '49000000-0000-4000-8000-000000000900') as done;

insert into ob_send
select 'replay', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 1),
  (select observation_id from ob_obs where label = 'send1'),
  null, null, null, now(), now(),
  '49000000-0000-4000-8000-000000000900') as done;

insert into ob_send
select 'mismatch', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 2),
  (select observation_id from ob_obs where label = 'send1'),
  null, null, null, now(), now(),
  '49000000-0000-4000-8000-000000000900') as done;
insert into ob_send
select 'evidence-mismatch', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 1),
  (select observation_id from ob_obs where label = 'send1'),
  null, null, null, now() - interval '1 second', now() - interval '1 second',
  '49000000-0000-4000-8000-000000000901') as done;
set local role provena_migrator;

select is((select counted from ob_send where label = 'counted'), true,
  'a send on a day with a ledger row is counted against it');

select is(
  (select sent_count from app.mailbox_send_ledger
   where sending_inbox_id = (select inbox_id from ob_slot where slot = 1)),
  5,
  'and the count moves by exactly one');

select is((select outcome from ob_send where label = 'replay'), 'duplicate',
  'the same observation reduced twice is a duplicate');

select is(
  (select sending_observation_id from app.message_delivery_events
   where message_id = (select message_id from ob_send where label = 'counted')
     and status = 'sent'),
  (select observation_id from ob_obs where label = 'send1'),
  'the sent delivery event records the exact observation used as its replay identity');

select is(
  (select sent_count from app.mailbox_send_ledger
   where sending_inbox_id = (select inbox_id from ob_slot where slot = 1)),
  5,
  'and the replay counts nothing again, so a redelivery cannot inflate a day');

select is(
  (select pg_catalog.count(*)::integer from app.messages
   where direction = 'outbound'
     and person_id = (select person_id from ob_slot where slot = 1)),
  1,
  'nor writes a second outbound message');

select is((select outcome from ob_send where label = 'mismatch'), 'observation_mismatch',
  'an observation naming a different enrollment is refused rather than trusted');

select is((select outcome from ob_send where label = 'evidence-mismatch'),
  'observation_mismatch',
  'a send reducer cannot replace the immutable observation occurrence');

set local role provena_worker;
select ok(
  private.load_send_confirmation_snapshot(
    (select enrollment_id from ob_slot where slot = 1)) ->> 'firstSentAt' is not null,
  'the worker snapshot exposes the frozen first send used by the application reducer');
set local role provena_migrator;

-- The seam with `record_hard_bounce`. The spike observed `email_bounced` six
-- seconds after `email_sent` and the ordering is not guaranteed, so the bounce
-- writer creates the outbound message when it arrives first — a `bounced`
-- execution requires `message_id` by check constraint. This is that row, built
-- in the shape that writer produces: linked to an execution, empty body, a
-- `bounced` delivery event and no `sent` one. Without adoption the send writes
-- a second outbound row for the same physical send.
insert into app.messages (
  id, conversation_id, company_id, role_id, candidacy_id, person_id,
  channel, direction, sender_actor_kind, sender_sending_inbox_id,
  sender_provider_connection_id, subject, body_text,
  provider_connection_id, webhook_inbox_id, delivery_status, occurred_at)
select pg_temp.ob(780),
  (select conversation_id from app.messages
   where id = (select message_id from ob_send where label = 'unattributed')),
  enrollment.company_id, slot.role_id, enrollment.candidacy_id, enrollment.person_id,
  enrollment.channel, 'outbound', 'provider'::app.actor_kind,
  enrollment.sending_inbox_id, enrollment.provider_connection_id,
  null, '', enrollment.provider_connection_id,
  (select inbox_row from ob_inbox where label = 'one'),
  'bounced', now() - interval '6 seconds'
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 3;

insert into app.message_delivery_events(
  message_id, status, provider_connection_id, webhook_inbox_id, failure_code, occurred_at)
select pg_temp.ob(780), 'bounced', enrollment.provider_connection_id,
  (select inbox_row from ob_inbox where label = 'one'), 'hard_bounce',
  now() - interval '6 seconds'
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 3;

update app.sequence_step_executions
set message_id = pg_temp.ob(780)
where id = pg_temp.ob(772);

set local role provena_worker;
insert into ob_obs
select 'send3b', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-external-3b',
  now(), null, pg_temp.sha('send-fact-3b'),
  (select enrollment_id from ob_slot where slot = 3), null,
  '49000000-0000-4000-8000-000000000900') as recorded;
insert into ob_send
select 'adopted', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 3),
  (select observation_id from ob_obs where label = 'send3b'),
  'provider-external-3b', 'Synthetic body', 'Synthetic subject', now(), null,
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_send where label = 'adopted'), 'recorded',
  'a send whose bounce beat it is recorded as usual');

select is(
  (select message_id from ob_send where label = 'adopted'),
  pg_temp.ob(780),
  'against the message the bounce writer already created for it, rather than a new one');

select is(
  (select pg_catalog.count(*)::integer from app.messages
   where direction = 'outbound'
     and person_id = (select person_id from ob_slot where slot = 3)),
  2,
  'so one physical send leaves one outbound row, not two');

select is(
  (select pg_catalog.count(*)::integer from app.message_delivery_events
   where message_id = pg_temp.ob(780) and status = 'sent'),
  1,
  'and the sent evidence hangs from the same row as the bounced evidence');

select is(
  (select body_text from app.messages where id = pg_temp.ob(780)),
  'Synthetic body',
  'the send fills in what the bounce writer could not know');

select is(
  (select delivery_status from app.messages where id = pg_temp.ob(780)),
  'bounced',
  'and does not un-bounce the message by arriving after it');

select is(
  (select execution_id from ob_send where label = 'adopted'),
  pg_temp.ob(772),
  'the execution the bounce linked comes back, because attribution it established stands');

select is(
  (select sequence_step_execution_id from app.sending_observations
   where id = (select observation_id from ob_obs where label = 'send3b')),
  pg_temp.ob(772),
  'and the observation carries it, without this command ever choosing an execution itself');

-- The hardest line in the acceptance, tested where getting it wrong rewrites
-- history: slot 2's enrollment has already replied.
update app.sequence_enrollments
set status = 'replied', completed_at = now()
where id = (select enrollment_id from ob_slot where slot = 2);

set local role provena_worker;
insert into ob_obs
select 'send2', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-send-2',
  now(), null, pg_temp.sha('send-fact-2'),
  (select enrollment_id from ob_slot where slot = 2), null,
  '49000000-0000-4000-8000-000000000900') as recorded;
insert into ob_send
select 'afterreply', done.outcome, done.message_id, done.sending_day,
  done.ledger_counted, done.sequence_step_execution_id
from private.record_send_confirmed(
  (select enrollment_id from ob_slot where slot = 2),
  (select observation_id from ob_obs where label = 'send2'),
  null, null, null, now(), now(),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_send where label = 'afterreply'), 'recorded',
  'a send arriving after a reply is still recorded, because it happened');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 2)),
  'replied',
  'and moves no lifecycle, so history is never rewritten to say the member was still in sequence');

select ok(
  (select completed_at is not null from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 2)),
  'nor reopens a terminal enrollment');

-- ---------------------------------------------------------------------------
-- settle_sending_observation_attribution
-- ---------------------------------------------------------------------------

-- The reconcile is what resolves the step `record_send_confirmed` deliberately
-- leaves open, so this is where a wrong answer turns into wrong sent history.
create temporary table ob_settle(label text primary key, outcome text) on commit drop;
grant select, insert on ob_settle to provena_web, provena_worker;

set local role provena_worker;
insert into ob_settle
select 'held', settled.outcome
from private.settle_sending_observation_attribution(
  (select observation_id from ob_obs where label = 'send3'),
  pg_temp.ob(771),
  (select version_id from ob_slot where slot = 3),
  pg_temp.ob(780), 'provider-external-held', 'Held body', 'Held subject', now()) as settled;
set local role provena_migrator;

select is((select outcome from ob_settle where label = 'held'), 'conflict',
  'a message another execution already holds is refused rather than repointed');

select is(
  (select message_id from app.sequence_step_executions where id = pg_temp.ob(772)),
  pg_temp.ob(780),
  'and the link the bounce hung its evidence from stands, so an applied invalidation can still prove itself');

select is(
  (select message_id from app.sequence_step_executions where id = pg_temp.ob(771)),
  null,
  'while the execution the reconcile proposed is left alone');

set local role provena_worker;
insert into ob_settle
select 'settled', settled.outcome
from private.settle_sending_observation_attribution(
  (select observation_id from ob_obs where label = 'send3'),
  pg_temp.ob(771),
  (select version_id from ob_slot where slot = 3),
  (select message_id from ob_send where label = 'unattributed'),
  'provider-external-3', 'Exact sent body', 'Exact sent subject', now()) as settled;
set local role provena_migrator;

select is((select outcome from ob_settle where label = 'settled'), 'settled',
  'a message no other execution holds is settled onto the execution the reconcile resolved');

select is(
  (select status::text from app.sequence_step_executions where id = pg_temp.ob(771)),
  'sent',
  'and the sent history absent at webhook time is written once evidence supports it');

select is(
  (select campaign_version_id from app.sending_observations
   where id = (select observation_id from ob_obs where label = 'send3')),
  (select version_id from ob_slot where slot = 3),
  'with the copy version the reconcile read off that execution, never off the campaign pointer');

select results_eq(
  $$select subject, body_text from app.messages
    where id = (select message_id from ob_send where label = 'unattributed')$$,
  $$values ('Exact sent subject'::text, 'Exact sent body'::text)$$,
  'and settlement replaces unavailable subject and body with exact outbound-history content atomically');

set local role provena_worker;
insert into ob_settle
select 'conflicting-replay', settled.outcome
from private.settle_sending_observation_attribution(
  (select observation_id from ob_obs where label = 'send3'),
  pg_temp.ob(771),
  (select version_id from ob_slot where slot = 3),
  (select message_id from ob_send where label = 'unattributed'),
  'provider-external-3', 'Different body', 'Exact sent subject', now()) as settled;
set local role provena_migrator;

select is((select outcome from ob_settle where label = 'conflicting-replay'), 'conflict',
  'a settled observation refuses a replay whose claimed outbound content disagrees');

-- ---------------------------------------------------------------------------
-- record_sequence_completed
-- ---------------------------------------------------------------------------

-- Slot 4's enrollment is the one nothing else in this suite has touched, so its
-- completion operands are exactly what this block sets. Its two executions are
-- what the send observations below attach to, because an observation's step
-- link has to name a real execution of its own enrollment for the distinct
-- count to mean anything.
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(790 + step_row.position), slot.enrollment_id, slot.version_id,
  pg_temp.ob(30), 'email', slot.candidacy_id, step_row.id, 'scheduled',
  now() - interval '2 days' + (step_row.position * interval '1 day'), 1
from ob_slot as slot
inner join app.campaign_steps as step_row on step_row.campaign_version_id = slot.version_id
where slot.slot = 4;

create temporary table ob_done(label text primary key, outcome text) on commit drop;
grant select, insert on ob_done to provena_web, provena_worker;
create temporary table ob_stage(slot integer primary key, state text) on commit drop;
grant select, insert on ob_stage to provena_web, provena_worker;

insert into ob_stage
select 4, candidacy.current_pipeline_state::text
from app.candidacies as candidacy
where candidacy.id = (select candidacy_id from ob_slot where slot = 4);

create function pg_temp.completion_obs(
  p_label text,
  p_slot integer,
  p_seed text,
  p_occurred_at timestamptz default now())
returns void language plpgsql as $fn$
begin
  insert into ob_obs
  select p_label, recorded.observation_id
  from private.record_sending_observation(
    '49000000-0000-4000-8000-000000000030', 'sequence_completed', 'webhook',
    (select inbox_row from ob_inbox where label = 'one'), 'email', null,
    p_occurred_at, null, pg_temp.sha(p_seed),
    (select enrollment_id from ob_slot where slot = p_slot), null,
    '49000000-0000-4000-8000-000000000900') as recorded;
end
$fn$;
grant execute on function pg_temp.completion_obs(text, integer, text, timestamptz)
  to provena_worker;

set local role provena_worker;
select pg_temp.completion_obs('done4a', 4, 'completed-fact-4a');
insert into ob_done
select 'nosends', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4a'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
insert into ob_done
select 'evidence-mismatch', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4a'),
  now() - interval '1 second',
  '49000000-0000-4000-8000-000000000901') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'nosends'),
  'refused_final_step_evidence_unsupported',
  'an enrollment with no recorded send completes nobody, so campaign expiry alone cannot finish a member');

select is((select outcome from ob_done where label = 'evidence-mismatch'),
  'observation_mismatch',
  'a completion reducer cannot replace the immutable observation occurrence');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 4)),
  'active',
  'and the enrollment is left active rather than half-moved');

-- One send short of the sequence. This is what the count is for: the step count
-- decides, not the fact that sending happened.
insert into app.sending_observations(
  provider_connection_id, provider, kind, source, webhook_inbox_id,
  occurred_at, evidence_sha256, association_state, sequence_enrollment_id,
  sequence_step_execution_id, application_state, applied_at, correlation_id)
select pg_temp.ob(30), 'instantly', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'),
  now() - interval '2 days', pg_temp.sha('completion-send-1'), 'attributed',
  slot.enrollment_id, pg_temp.ob(791), 'applied', now() - interval '2 days',
  '49000000-0000-4000-8000-000000000900'
from ob_slot as slot where slot.slot = 4;

set local role provena_worker;
select pg_temp.completion_obs('done4b', 4, 'completed-fact-4b');
insert into ob_done
select 'oneshort', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4b'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'oneshort'),
  'refused_final_step_evidence_unsupported',
  'one send short of the sequence is still short: the step count decides, not the fact that sending happened');

-- The same physical send observed twice, once by webhook and once by the
-- reconcile's mail-page read. Give it a second attempt execution for the same
-- first step: even two genuine sends cannot stand in for final-step evidence.
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(793), slot.enrollment_id, slot.version_id, pg_temp.ob(30),
  'email', slot.candidacy_id, step_row.id, 'scheduled', now() - interval '1 day', 2
from ob_slot as slot
inner join app.campaign_steps as step_row
  on step_row.campaign_version_id = slot.version_id and step_row.position = 1
where slot.slot = 4;

insert into app.sending_observations(
  provider_connection_id, provider, kind, source, provider_resource_type,
  provider_resource_id, occurred_at, evidence_sha256, association_state,
  sequence_enrollment_id, sequence_step_execution_id, application_state, applied_at, correlation_id)
select pg_temp.ob(30), 'instantly', 'send', 'reconcile', 'email',
  'provider-mail-page-1', now() - interval '2 days',
  pg_temp.sha('completion-send-1-reconciled'), 'attributed',
  slot.enrollment_id, pg_temp.ob(793), 'applied', now() - interval '2 days',
  '49000000-0000-4000-8000-000000000900'
from ob_slot as slot where slot.slot = 4;

set local role provena_worker;
select pg_temp.completion_obs('done4c', 4, 'completed-fact-4c');
insert into ob_done
select 'duplicate', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4c'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is(
  (select pg_catalog.count(*)::integer from app.sending_observations
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 4)
     and kind = 'send'),
  2,
  'two stored sends exist on separate executions for the same first step');

select is((select outcome from ob_done where label = 'duplicate'),
  'refused_final_step_evidence_unsupported',
  'and neither can substitute for evidence that the final step sent');

set local role provena_worker;
select is(
  private.load_sequence_completion_snapshot(
    (select enrollment_id from ob_slot where slot = 4)) ->> 'allStepsSent',
  'false',
  'the completion snapshot does not infer the final step from two sends on one earlier step');
set local role provena_migrator;

-- A genuine second send, on its own execution.
insert into app.sending_observations(
  provider_connection_id, provider, kind, source, webhook_inbox_id,
  occurred_at, evidence_sha256, association_state, sequence_enrollment_id,
  sequence_step_execution_id, application_state, applied_at, correlation_id)
select pg_temp.ob(30), 'instantly', 'send', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'),
  now() - interval '1 day', pg_temp.sha('completion-send-2'), 'attributed',
  slot.enrollment_id, pg_temp.ob(792), 'applied', now() - interval '1 day',
  '49000000-0000-4000-8000-000000000900'
from ob_slot as slot where slot.slot = 4;

set local role provena_worker;
select is(
  private.load_sequence_completion_snapshot(
    (select enrollment_id from ob_slot where slot = 4)) ->> 'allStepsSent',
  'true',
  'the completion snapshot opens only after every exact campaign step has attributed send evidence');
set local role provena_migrator;

set local role provena_worker;
select pg_temp.completion_obs(
  'done4d', 4, 'completed-fact-4d', now() - interval '30 minutes');
insert into ob_done
select 'completed', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4d'),
  now() - interval '30 minutes',
  '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'completed'), 'completed',
  'a distinct send for every step of the version, with no reply, completes the enrollment');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 4)),
  'completed_no_response',
  'as the no-response disposition rather than a generic terminal state');

select ok(
  (select completed_at = (now() - interval '1 day')
   from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 4)),
  'stamped with the final confirmed send occurrence, not the later completion callback');

select is(
  (select status::text from app.campaign_memberships
   where id = (select membership_id from ob_slot where slot = 4)),
  'completed',
  'and the member is completed alongside it, which is the figure the runway reads');

select is(
  (select current_pipeline_state::text from app.candidacies
   where id = (select candidacy_id from ob_slot where slot = 4)),
  (select state from ob_stage where slot = 4),
  'while the candidacy is left exactly where it was, because S7 adds no pipeline state for this');

set local role provena_worker;
select pg_temp.completion_obs('done4e', 4, 'completed-fact-4e');
insert into ob_done
select 'replay', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 4),
  (select observation_id from ob_obs where label = 'done4e'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'replay'), 'already_completed',
  'a second completion is a replay, decided before any operand is re-read');

select ok(
  (select completed_at = (now() - interval '1 day')
   from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 4)),
  'and does not restamp the completion with the replay time');

-- The refusal ORDER, which is what makes a replied member report the reply
-- rather than the generic refusal. Slot 2 replied earlier in this suite, so it
-- is both replied and not active; only the order distinguishes the two answers.
insert into app.messages (
  id, conversation_id, company_id, role_id, candidacy_id, person_id,
  channel, direction, sender_actor_kind, sender_person_id, subject, body_text,
  provider_connection_id, delivery_status, occurred_at)
select pg_temp.ob(795), mapping.conversation_id, mapping.company_id, mapping.role_id,
  mapping.candidacy_id, enrollment.person_id, 'email', 'inbound',
  'person'::app.actor_kind, enrollment.person_id, 'Re: Synthetic subject',
  'Synthetic reply body.', enrollment.provider_connection_id, 'delivered', now()
from app.enrollment_conversations as mapping
inner join app.sequence_enrollments as enrollment
  on enrollment.id = mapping.sequence_enrollment_id
where mapping.sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 2);

insert into app.replies(message_id, match_status, address_differs, received_at, last_activity_at)
values (pg_temp.ob(795), 'matched', false, now(), now());

set local role provena_worker;
select pg_temp.completion_obs('done2', 2, 'completed-fact-2');
insert into ob_done
select 'replied', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 2),
  (select observation_id from ob_obs where label = 'done2'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'replied'), 'refused_reply_recorded',
  'a replied enrollment reports the reply, not the generic refusal it would also satisfy');

select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from ob_obs where label = 'done2')),
  'applied',
  'and the irreversible replied no-op is applied rather than reclaimed forever');

-- Slot 3 is not active for a reason that is not a reply: the bounce fixture
-- above left it alone, so move it deliberately and read the other answer.
update app.sequence_enrollments
set status = 'stopped', completed_at = now()
where id = (select enrollment_id from ob_slot where slot = 3);

set local role provena_worker;
select pg_temp.completion_obs('done3', 3, 'completed-fact-3');
insert into ob_done
select 'notactive', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 3),
  (select observation_id from ob_obs where label = 'done3'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;

insert into ob_done
select 'mismatch', settled.outcome
from private.record_sequence_completed(
  (select enrollment_id from ob_slot where slot = 1),
  (select observation_id from ob_obs where label = 'done3'),
  now(), '49000000-0000-4000-8000-000000000900') as settled;
set local role provena_migrator;

select is((select outcome from ob_done where label = 'notactive'),
  'refused_enrollment_not_active',
  'an enrollment stopped for a reason that is not a reply gets the generic refusal, and the two stay distinguishable');

select is(
  (select application_state from app.sending_observations
   where id = (select observation_id from ob_obs where label = 'done3')),
  'applied',
  'and the irreversible stopped no-op is applied rather than reclaimed forever');

select is((select outcome from ob_done where label = 'mismatch'), 'observation_mismatch',
  'an observation naming a different enrollment is refused rather than trusted');

-- ---------------------------------------------------------------------------
-- record_hard_bounce
-- ---------------------------------------------------------------------------

create temporary table ob_bounce(
  label text primary key, outcome text, delivery_event_id uuid,
  contact_method_id uuid, membership_id uuid, enrollment_id uuid,
  observed_at timestamptz) on commit drop;
grant select, insert on ob_bounce to provena_web, provena_worker;

create function pg_temp.bounce_obs(
  p_label text,
  p_slot integer,
  p_seed text,
  p_kind text,
  p_execution_id uuid default null,
  p_occurred_at timestamptz default (now() - interval '5 minutes'),
  p_step_ordinal integer default null)
returns void language plpgsql as $fn$
declare
  recorded_id uuid;
begin
  select recorded.observation_id into recorded_id
  from private.record_sending_observation(
    '49000000-0000-4000-8000-000000000030', p_kind, 'webhook',
    (select inbox_row from ob_inbox where label = 'one'), 'campaign',
    'provider-campaign-' || p_slot::text,
    p_occurred_at, null, pg_temp.sha(p_seed),
    (select enrollment_id from ob_slot where slot = p_slot), null,
    '49000000-0000-4000-8000-000000000900', p_step_ordinal,
    '  provider-campaign-' || p_slot::text || '  ',
    (select pg_catalog.upper(slot.mailbox_address)
     from ob_slot as slot where slot.slot = p_slot),
    (select pg_catalog.upper(slot.lead_email)
     from ob_slot as slot where slot.slot = p_slot),
    (select enrollment_id from ob_slot where slot = p_slot)) as recorded;
  insert into ob_obs values (p_label, recorded_id);
  if p_execution_id is not null then
    perform *
    from private.settle_sending_observation_attribution(
      recorded_id, p_execution_id,
      (select version_id from ob_slot where slot = p_slot),
      null, null, null, null, now());
  end if;
end
$fn$;
grant execute on function pg_temp.bounce_obs(text, integer, text, text, uuid, timestamptz, integer)
  to provena_worker;

-- Slot 5 is untouched by everything above, so it is where the bounce-first
-- ordering is exercised: no message, no execution carrying one.
select pg_temp.ob_slot(5, pg_temp.ob(20), pg_temp.ob(9005), 'lead.five@example.test', 'kit');
-- Slot 10 has a deliberately cross-campaign ownership row. The independent FKs
-- permit this malformed historical shape, so the reducer must re-prove the
-- joined scope rather than trusting any one stored pointer.
select pg_temp.ob_slot(
  10, pg_temp.ob(20), pg_temp.ob(9010), 'lead.ten@example.test', 'casey', false);
insert into app.sending_address_ownership(
  sending_inbox_id, company_id, normalized_email, person_id,
  provider_campaign_id, sequence_enrollment_id)
select slot.inbox_id, pg_temp.ob(20), 'lead.ten@example.test', slot.person_id,
  (select provider_campaign_id from ob_slot where slot = 5), slot.enrollment_id
from ob_slot as slot where slot.slot = 10;
-- The sequence-shape trigger is deferrable and the suite runs deferred, so a
-- fixture built after the opening block would otherwise never be checked at all.
set constraints all immediate;
set constraints all deferred;

insert into app.provider_campaign_transitions(
  id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
  state, desired_generation, request_hash, inputs_json, settled_at)
select pg_temp.ob(8501), slot.provider_campaign_id, slot.campaign_id,
  slot.role_id, pg_temp.ob(20), 'resume', 'serialise', 'done', 1,
  pg_catalog.repeat('8',64), '{"schemaVersion":1}', now()
from ob_slot as slot where slot.slot=5;
insert into app.provider_campaign_serializations(
  id, provider_campaign_id, campaign_id, transition_id, source_version_id,
  payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at)
select pg_temp.ob(8502), slot.provider_campaign_id, slot.campaign_id,
  pg_temp.ob(8501), slot.version_id, pg_catalog.repeat('9',64),
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'position', step.position, 'providerDelay', step.day_offset,
      'sourceStepId', step.id, 'sourcePosition', step.position)
      order by step.position)
   from app.campaign_steps as step
   where step.campaign_version_id=slot.version_id),
  1, now(), now()
from ob_slot as slot where slot.slot=5;
insert into app.mailbox_send_ledger(
  company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,
  window_start_at,window_end_at,total_allowance,ramp_day,sent_count)
select pg_temp.ob(20),slot.inbox_id,current_date,
  '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5,6,7],"windowStartMinute":0,"windowEndMinute":1439},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
  'UTC',date_trunc('day',now()),date_trunc('day',now())+interval '23 hours 59 minutes',
  10,1,0
from ob_slot as slot where slot.slot=5;
insert into app.send_release_batches(
  id,company_id,role_id,campaign_id,campaign_version_id,provider_campaign_id,
  sending_inbox_id,ledger_day,run_id,slot_key,request_hash,serialization_id,
  desired_generation,sender_inputs_json,policy_snapshot_json,frozen_member_count,
  excluded_json,state,correlation_id,settled_at)
select pg_temp.ob(8503),pg_temp.ob(20),slot.role_id,slot.campaign_id,slot.version_id,
  slot.provider_campaign_id,slot.inbox_id,current_date,pg_temp.ob(8504),'bounce-step',
  pg_catalog.repeat('a',64),pg_temp.ob(8502),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.ob(900),now()
from ob_slot as slot
inner join app.mailbox_send_ledger as ledger
  on ledger.sending_inbox_id=slot.inbox_id and ledger.policy_day=current_date
where slot.slot=5;
update app.sequence_enrollments
set release_batch_id=pg_temp.ob(8503),released_at=now()-interval '1 hour'
where id=(select enrollment_id from ob_slot where slot=5);
insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(800 + step_row.position), slot.enrollment_id, slot.version_id,
  pg_temp.ob(30), 'email', slot.candidacy_id, step_row.id, 'scheduled',
  now() - interval '1 hour' + (step_row.position * interval '1 minute'), 1
from ob_slot as slot
inner join app.campaign_steps as step_row on step_row.campaign_version_id = slot.version_id
where slot.slot = 5;

set local role provena_worker;
select pg_temp.bounce_obs('softish', 5, 'bounce-fact-5-soft', 'informational');
insert into ob_bounce
select 'severity', done.outcome, done.delivery_event_id, done.contact_method_id,
  done.campaign_membership_id, done.sequence_enrollment_id, done.observed_at
from private.record_hard_bounce(
  (select observation_id from ob_obs where label = 'softish'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'severity'), 'severity_unestablished',
  'an observation that establishes no permanent failure never reaches invalidation');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 5)),
  'active',
  'and stops nothing, so a soft bounce cannot end a sequence through this door');

create temporary table ob_identity_mismatch(
  label text primary key, outcome text, delivery_event_id uuid) on commit drop;
grant select, insert on ob_identity_mismatch to provena_worker;

-- Each row keeps a valid internal ownership chain and changes one independently
-- observed operand. A nullable reconcile source is allowed, but a supplied
-- value is never treated as advisory.
set local role provena_worker;
with fixture as (
  select slot.*
  from ob_slot as slot
  where slot.slot = 5), cases(label, campaign_external_id, mailbox_address,
    lead_email, custom_enrollment_id) as (
  select 'campaign', 'provider-campaign-wrong', fixture.mailbox_address,
    fixture.lead_email, fixture.enrollment_id from fixture
  union all
  select 'mailbox', 'provider-campaign-5', 'wrong-mailbox@example.test',
    fixture.lead_email, fixture.enrollment_id from fixture
  union all
  select 'lead', 'provider-campaign-5', fixture.mailbox_address,
    'wrong-lead@example.test', fixture.enrollment_id from fixture
  union all
  select 'custom', 'provider-campaign-5', fixture.mailbox_address,
    fixture.lead_email, (select enrollment_id from ob_slot where slot = 3)
  from fixture), recorded as (
  select cases.label, observation.observation_id
  from cases
  cross join lateral private.record_sending_observation(
    pg_temp.ob(30), 'hard_bounce', 'reconcile', null, 'campaign',
    'provider-campaign-5', now(), null, pg_temp.sha('identity-' || cases.label),
    (select enrollment_id from ob_slot where slot = 5), null, pg_temp.ob(900), null,
    cases.campaign_external_id, cases.mailbox_address, cases.lead_email,
    cases.custom_enrollment_id) as observation)
insert into ob_identity_mismatch
select recorded.label, bounced.outcome, bounced.delivery_event_id
from recorded
cross join lateral private.record_hard_bounce(
  recorded.observation_id, pg_temp.ob(900)) as bounced;
set local role provena_migrator;

select is((select outcome from ob_identity_mismatch where label = 'campaign'),
  'observation_mismatch',
  'a wrong observed provider campaign is refused against an otherwise valid chain');
select is((select outcome from ob_identity_mismatch where label = 'mailbox'),
  'not_found',
  'an unknown mailbox is rejected at admission before a bounce observation exists');
select is((select outcome from ob_identity_mismatch where label = 'lead'),
  'observation_mismatch',
  'a wrong observed lead address is refused against an otherwise valid chain');
select is((select outcome from ob_identity_mismatch where label = 'custom'),
  'observation_mismatch',
  'a wrong observed custom enrollment id is refused against an otherwise valid chain');
select is(
  (select pg_catalog.count(*)::integer from ob_identity_mismatch
   where delivery_event_id is not null), 0,
  'no mismatched observed identity creates delivery evidence');

-- An attributed pointer is not sufficient authority. The reducer independently
-- proves provider connection and the campaign/mailbox/address ownership chain.
set local role provena_worker;
with recorded as (
  select observation_id
  from private.record_sending_observation(
    pg_temp.ob(31), 'hard_bounce', 'reconcile', null, 'campaign',
    'foreign-provider-campaign', now(), null, pg_temp.sha('cross-connection-bounce'),
    (select enrollment_id from ob_slot where slot = 5), null, pg_temp.ob(900), null,
    'provider-campaign-5',
    (select mailbox_address from ob_slot where slot = 5),
    (select lead_email from ob_slot where slot = 5),
    (select enrollment_id from ob_slot where slot = 5)))
insert into ob_bounce
select 'crossconnection', bounced.outcome, bounced.delivery_event_id,
  bounced.contact_method_id, bounced.campaign_membership_id,
  bounced.sequence_enrollment_id, bounced.observed_at
from recorded
cross join lateral private.record_hard_bounce(
  recorded.observation_id, pg_temp.ob(900)) as bounced;

with recorded as (
  select observation_id
  from private.record_sending_observation(
    pg_temp.ob(30), 'hard_bounce', 'reconcile', null, 'campaign',
    'cross-scope-provider-campaign', now(), null, pg_temp.sha('cross-scope-bounce'),
    (select enrollment_id from ob_slot where slot = 10), null, pg_temp.ob(900), null,
    'provider-campaign-10',
    (select mailbox_address from ob_slot where slot = 10),
    (select lead_email from ob_slot where slot = 10),
    (select enrollment_id from ob_slot where slot = 10)))
insert into ob_bounce
select 'crossscope', bounced.outcome, bounced.delivery_event_id,
  bounced.contact_method_id, bounced.campaign_membership_id,
  bounced.sequence_enrollment_id, bounced.observed_at
from recorded
cross join lateral private.record_hard_bounce(
  recorded.observation_id, pg_temp.ob(900)) as bounced;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'crossconnection'),
  'not_found',
  'a cross-connection mailbox is rejected at admission before bounce evidence exists');
select is((select delivery_event_id from ob_bounce where label = 'crossconnection'),
  null,
  'a cross-connection mismatch writes no delivery evidence');
select is((select outcome from ob_bounce where label = 'crossscope'),
  'observation_mismatch',
  'a cross-campaign mailbox ownership chain fails closed');
select is((select delivery_event_id from ob_bounce where label = 'crossscope'),
  null,
  'a cross-scope mismatch writes no delivery evidence');

-- The ordinary ordering: the bounce arrives before its own send.
set local role provena_worker;
select pg_temp.bounce_obs(
  'first', 5, 'bounce-fact-5', 'hard_bounce', null,
  now()-interval '5 minutes', 2);
insert into ob_bounce
select 'bouncefirst', done.outcome, done.delivery_event_id, done.contact_method_id,
  done.campaign_membership_id, done.sequence_enrollment_id, done.observed_at
from private.record_hard_bounce(
  (select observation_id from ob_obs where label = 'first'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'bouncefirst'), 'recorded',
  'a bounce that beats its own send is recorded rather than left waiting');

select results_eq(
  $$select observed_provider_campaign_external_id, observed_mailbox_address,
      observed_lead_email, observed_provena_enrollment_id
    from app.sending_observations
    where id = (select observation_id from ob_obs where label = 'first')$$,
  $$select 'provider-campaign-5'::text,
      private.normalize_email(inbox.email::text), contact.normalized_value::text,
      slot.enrollment_id
    from ob_slot as slot
    join app.sending_inboxes as inbox on inbox.id = slot.inbox_id
    join app.contact_methods as contact on contact.person_id = slot.person_id
    where slot.slot = 5$$,
  'a webhook bounce durably stores normalized campaign, mailbox, lead and custom identity provenance');

select is(
  (select enrollment_id from ob_bounce where label = 'bouncefirst'),
  (select enrollment_id from ob_slot where slot = 5),
  'and returns the enrollment it resolved from the evidence, which is the only place that can be compared with the one the caller named');

select is(
  (select contact_method_id from ob_bounce where label = 'bouncefirst'),
  (select contact_method_id from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 5)),
  'with the address the sequence actually sent to, which is the address that died');

select is(
  (select provider_step_ordinal from app.sending_observations
   where id=(select observation_id from ob_obs where label='first')),
  2,
  'the provider step ordinal is preserved as immutable observation evidence');

select is(
  (select sequence_step_execution_id from app.sending_observations
   where id=(select observation_id from ob_obs where label='first')),
  pg_temp.ob(802),
  'and the frozen release serialization maps it to the exact second-step execution before send evidence exists');

-- The whole point of the ordering fix: without a linked message, Enrichment's
-- join finds nothing and the address is never invalidated, reported as a
-- not_found indistinguishable from a bad fixture.
select is(
  (select pg_catalog.count(*)::integer
   from app.message_delivery_events as delivery
   inner join app.messages as message on message.id = delivery.message_id
   inner join app.sequence_step_executions as execution on execution.message_id = message.id
   inner join app.sequence_enrollments as enrollment
     on enrollment.id = execution.sequence_enrollment_id
   inner join app.campaign_memberships as member
     on member.id = enrollment.campaign_membership_id
   where delivery.id = (select delivery_event_id from ob_bounce where label = 'bouncefirst')
     and delivery.status = 'bounced' and delivery.failure_code = 'hard_bounce'
     and message.direction = 'outbound' and message.channel = 'email'
     and message.provider_connection_id = delivery.provider_connection_id
     and message.candidacy_id = member.candidacy_id
     and message.person_id = member.person_id),
  1,
  'and the evidence satisfies every clause of the join Enrichment uses, which is what actually invalidates the address');

select is(
  (select body_text from app.messages
   where id = (select message_id from app.message_delivery_events
               where id = (select delivery_event_id from ob_bounce where label = 'bouncefirst'))),
  '',
  'the provisional message says nothing, because the bounce proves a message was sent and not what it said');

select ok(
  (select message.webhook_inbox_id is not null from app.messages as message
   where message.id = (select message_id from app.message_delivery_events
                       where id = (select delivery_event_id from ob_bounce where label = 'bouncefirst'))),
  'and carries the observation link that permits an empty body to mean unavailable');

select is(
  (select pg_catalog.count(*)::integer from app.sequence_step_executions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 5)
     and status = 'cancelled'),
  (select pg_catalog.count(*)::integer from app.campaign_steps
   where campaign_version_id = (select version_id from ob_slot where slot = 5)),
  'every non-terminal execution is cancelled, so nothing else sends to a dead address');

select is(
  (select pg_catalog.count(*)::integer from app.sequence_step_executions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 5)
     and status = 'bounced'),
  0,
  'and none is marked bounced, because which step bounced is not established by this fact');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 5)),
  'bounced',
  'the enrollment takes the bounced disposition');

select is(
  (select status::text from app.campaign_memberships
   where id = (select membership_id from ob_slot where slot = 5)),
  'email_eligible',
  'while the membership is untouched: the named-member projection is Enrichment''s, called after this');

-- Replay, answered from the stored row.
set local role provena_worker;
insert into ob_bounce
select 'replay', done.outcome, done.delivery_event_id, done.contact_method_id,
  done.campaign_membership_id, done.sequence_enrollment_id, done.observed_at
from private.record_hard_bounce(
  (select observation_id from ob_obs where label = 'first'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'replay'), 'duplicate',
  'a redelivery of one observation is a duplicate');

select is(
  (select delivery_event_id from ob_bounce where label = 'replay'),
  (select delivery_event_id from ob_bounce where label = 'bouncefirst'),
  'and carries the original delivery row, so a replay cannot answer with a different address than the invalidation it already caused');

select is(
  (select pg_catalog.count(*)::integer from app.message_delivery_events
   where sending_observation_id = (select observation_id from ob_obs where label = 'first')),
  1,
  'one observation produced exactly one delivery event');

-- The other ordering. Slot 3's send wrote an outbound message with a `sent`
-- delivery event and no `bounced` one, which is the shape this command adopts.
create temporary table ob_before(label text primary key, n integer) on commit drop;
grant select, insert on ob_before to provena_web, provena_worker;

update app.sequence_enrollments
set status = 'active', completed_at = null
where id = (select enrollment_id from ob_slot where slot = 3);

-- An OLDER cleanly sent message on the same enrollment, carrying exactly the
-- shape this command adopts. Without it the ordering rule is decorative: one
-- candidate cannot distinguish "the latest" from "any". This is the step-1 row
-- a step-2 bounce would attach itself to if the pick were unordered.
insert into app.messages (
  id, conversation_id, company_id, role_id, candidacy_id, person_id,
  channel, direction, sender_actor_kind, sender_sending_inbox_id,
  sender_provider_connection_id, subject, body_text,
  provider_connection_id, delivery_status, sent_at, occurred_at)
select pg_temp.ob(785),
  (select conversation_id from app.messages
   where id = (select message_id from ob_send where label = 'unattributed')),
  enrollment.company_id, slot.role_id, enrollment.candidacy_id, enrollment.person_id,
  enrollment.channel, 'outbound', 'provider'::app.actor_kind,
  enrollment.sending_inbox_id, enrollment.provider_connection_id,
  'Synthetic subject', '', enrollment.provider_connection_id,
  'sent', now() - interval '3 days', now() - interval '3 days'
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 3;

insert into app.message_delivery_events(
  message_id, status, provider_connection_id, occurred_at)
select pg_temp.ob(785), 'sent', enrollment.provider_connection_id,
  now() - interval '3 days'
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 3;

insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, message_id, status, scheduled_for,
  sent_at, attempt_number)
select pg_temp.ob(773), slot.enrollment_id, slot.version_id, pg_temp.ob(30),
  'email', slot.candidacy_id, step_row.id, pg_temp.ob(785), 'sent',
  now() - interval '3 days', now() - interval '3 days', 2
from ob_slot as slot
inner join app.campaign_steps as step_row
  on step_row.campaign_version_id = slot.version_id and step_row.position = 1
where slot.slot = 3;

insert into ob_before
select 'slot3msgs', pg_catalog.count(*)::integer from app.messages
where direction = 'outbound' and person_id = (select person_id from ob_slot where slot = 3);

set local role provena_worker;
select pg_temp.bounce_obs(
  'second', 3, 'bounce-fact-3', 'hard_bounce', null, now());
insert into ob_bounce
select 'sendfirst', done.outcome, done.delivery_event_id, done.contact_method_id,
  done.campaign_membership_id, done.sequence_enrollment_id, done.observed_at
from private.record_hard_bounce(
  (select observation_id from ob_obs where label = 'second'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'sendfirst'), 'message_unresolved',
  'a delayed bounce with multiple clean sends remains ambiguous rather than choosing by timestamp');

select results_eq(
  $$select provider_resource_type::text, provider_resource_id
    from app.sending_observations
    where id = (select observation_id from ob_obs where label = 'second')$$,
  $$values ('campaign'::text, 'provider-campaign-3'::text)$$,
  'the delayed-bounce path is exercised with Instantly campaign evidence rather than an impossible empty email identifier');

select is(
  (select pg_catalog.count(*)::integer from app.messages
   where direction = 'outbound' and person_id = (select person_id from ob_slot where slot = 3)),
  (select n from ob_before where label = 'slot3msgs'),
  'against the message the send already wrote, so one physical send still leaves one outbound row');

select is(
  (select delivery_event_id from ob_bounce where label = 'sendfirst'),
  null,
  'and ambiguity writes no delivery-to-message assertion');

select is(
  (select application_state from app.sending_observations
   where id=(select observation_id from ob_obs where label='second')),
  'pending',
  'and the ambiguous fact remains pending for bounded recovery and escalation');

select is(
  (select status::text from app.sequence_step_executions where id = pg_temp.ob(771)),
  'sent',
  'an execution that already sent is left alone by the cancellation, which names the terminal side rather than sweeping the enrollment');

-- An enrollment with no execution at all waits rather than refusing: local
-- release history can be behind the provider.
select pg_temp.ob_slot(9, pg_temp.ob(20), pg_temp.ob(9009), 'lead.nine@example.test', 'robyn');
set constraints all immediate;
set constraints all deferred;

set local role provena_worker;
insert into ob_obs
select 'noexec', recorded.observation_id
from private.record_sending_observation(
  pg_temp.ob(30), 'hard_bounce', 'reconcile', null, 'campaign',
  'provider-campaign-9', now(), null, pg_temp.sha('bounce-fact-9'),
  (select enrollment_id from ob_slot where slot = 9), null, pg_temp.ob(900), null,
  'provider-campaign-9', null,
  (select lead_email from ob_slot where slot = 9), null)
  as recorded;
insert into ob_bounce
select 'noexec', done.outcome, done.delivery_event_id, done.contact_method_id,
  done.campaign_membership_id, done.sequence_enrollment_id, done.observed_at
from private.record_hard_bounce(
  (select observation_id from ob_obs where label = 'noexec'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_bounce where label = 'noexec'), 'execution_unresolved',
  'a bounce for an enrollment with no execution waits, and does not collapse into the ordering case');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 9)),
  'active',
  'stopping nothing, because a fact this reducer cannot place must not end a live sequence');

select results_eq(
  $$select webhook_inbox_id, observed_provider_campaign_external_id,
      observed_mailbox_address, observed_lead_email,
      observed_provena_enrollment_id
    from app.sending_observations
    where id = (select observation_id from ob_obs where label = 'noexec')$$,
  $$select null::uuid, 'provider-campaign-9'::text, null::text,
      slot.lead_email, null::uuid
    from ob_slot as slot where slot.slot = 9$$,
  'a source-neutral reconcile bounce retains observed identity without fabricating webhook, mailbox or custom-id provenance');

-- ---------------------------------------------------------------------------
-- record_spam_complaint, record_unattributed_inbound, record_stop_echo
-- ---------------------------------------------------------------------------

create temporary table ob_three(
  label text primary key, outcome text, id_one uuid, id_two uuid) on commit drop;
grant select, insert on ob_three to provena_web, provena_worker;

-- Slot 6 is the complaint's subject: nothing else touches it, so the whole
-- Company-scoped effect below is attributable to this one fact.
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(22), 'Observation Company C', 'observation-company-c', 'UTC', pg_temp.ob(11));
select pg_temp.ob_slot(6, pg_temp.ob(22), pg_temp.ob(9006), 'lead.six@example.test', 'nico');
set constraints all immediate;
set constraints all deferred;

with key_row as (
  insert into app.webhook_dedupe_keys(
    provider_connection_id, event_type, payload_sha256, dedupe_key, expires_at)
  values (pg_temp.ob(30), 'spam_complaint', pg_temp.sha('complaint-inbox-payload'),
    pg_temp.sha('complaint-inbox-delivery'), now() + interval '7 days')
  returning id)
insert into app.webhook_inbox(
  id, provider_connection_id, provider, webhook_dedupe_key_id, event_type,
  payload_json, payload_sha256, signature_verified_at, received_at,
  next_attempt_at, retention_expires_at, correlation_id)
select pg_temp.ob(701), pg_temp.ob(30), 'instantly', key_row.id, 'spam_complaint',
  '{"event_type":"spam_complaint","campaign_id":"provider-campaign-6","lead_email":"lead.six@example.test"}'::jsonb,
  pg_temp.sha('complaint-inbox-payload'), now(), now(), now(),
  now() + interval '30 days', pg_temp.ob(900)
from key_row;
insert into ob_inbox values ('complaint', pg_temp.ob(701));

set local role provena_worker;
insert into ob_obs
select 'complaint', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'spam_complaint', 'webhook',
  (select inbox_row from ob_inbox where label = 'complaint'), 'email', null,
  now() - interval '2 minutes', null, pg_temp.sha('complaint-fact-6'),
  (select enrollment_id from ob_slot where slot = 6), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_three
select 'complaint', done.outcome, done.suppression_id, null::uuid
from private.record_spam_complaint(
  (select observation_id from ob_obs where label = 'complaint'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'complaint'), 'created',
  'a complaint suppresses at the Company through M11''s command');

select ok(
  (select id_one is not null from ob_three where label = 'complaint'),
  'and returns the suppression M11 wrote, rather than one this reducer created');

select is(
  (select pg_catalog.count(*)::integer from app.company_suppressions as suppression
   where suppression.company_id = pg_temp.ob(22)
     and suppression.person_id = (select person_id from ob_slot where slot = 6)),
  1,
  'exactly one suppression row exists for the Person at that Company');

select is(
  (select actor_kind::text from app.suppression_events as event
   where event.suppression_id = (select id_one from ob_three where label = 'complaint')
   order by event.recorded_at desc limit 1),
  'provider',
  'attributed to the provider, because no Member asked for it');

-- Replay, through M11's own key rather than anything this reducer invents.
set local role provena_worker;
insert into ob_three
select 'complaintreplay', done.outcome, done.suppression_id, null::uuid
from private.record_spam_complaint(
  (select observation_id from ob_obs where label = 'complaint'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is(
  (select id_one from ob_three where label = 'complaintreplay'),
  (select id_one from ob_three where label = 'complaint'),
  'a redelivered complaint lands on the same suppression, because the observation is the source key');

select is(
  (select pg_catalog.count(*)::integer from app.company_suppressions as suppression
   where suppression.company_id = pg_temp.ob(22)
     and suppression.person_id = (select person_id from ob_slot where slot = 6)),
  1,
  'and writes no second one');

-- An unattributed inbound: operator evidence, and nothing that looks like a reply.
set local role provena_worker;
insert into ob_obs
select 'stray', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'unattributed_inbound', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'unmatched-message-1',
  now(), null, pg_temp.sha('stray-fact'), null, null,
  '49000000-0000-4000-8000-000000000900', null, null,
  'alex@observation-1.example', null, null,
  'unmatched-message-1', 'unmatched-thread-1', 'Who is this?', false,
  'Re: unknown', 'stranger@example.test', false) as recorded;

insert into ob_three
select 'stray', done.outcome, done.operator_task_id, null::uuid
from private.record_unattributed_inbound(
  (select observation_id from ob_obs where label = 'stray'),
  'unmatched-message-1', 'unmatched-thread-1', 'Who is this?', false,
  'Re: unknown', 'stranger@example.test', 'alex@observation-1.example', now(),
  '49000000-0000-4000-8000-000000000900') as done;
insert into ob_three
select 'stray-evidence-mismatch', done.outcome, done.operator_task_id, null::uuid
from private.record_unattributed_inbound(
  (select observation_id from ob_obs where label = 'stray'),
  'unmatched-message-1', 'unmatched-thread-1', 'Who is this?', false,
  'Re: unknown', 'stranger@example.test', 'alex@observation-1.example',
  now() - interval '1 second',
  '49000000-0000-4000-8000-000000000900') as done;
insert into ob_three
select 'stray-content-mismatch', done.outcome, done.operator_task_id, null::uuid
from private.record_unattributed_inbound(
  (select observation_id from ob_obs where label = 'stray'),
  'unmatched-message-1', 'unmatched-thread-1', 'Changed body', false,
  'Re: unknown', 'stranger@example.test', 'alex@observation-1.example', now(),
  '49000000-0000-4000-8000-000000000900') as done;
insert into ob_three
select 'stray-sender-alias-mismatch', done.outcome, done.operator_task_id, null::uuid
from private.record_unattributed_inbound(
  (select observation_id from ob_obs where label = 'stray'),
  'unmatched-message-1', 'unmatched-thread-1', 'Who is this?', false,
  'Re: unknown', 'stranger+changed@example.test',
  'alex@observation-1.example', now(),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'stray'), 'recorded',
  'an inbound matching no enrollment is recorded as operator evidence');

select is(
  (select pg_catalog.length(observation.reply_content_sha256)
   from app.sending_observations as observation
   where observation.id = (select observation_id from ob_obs where label = 'stray')),
  64,
  'the observation retains only a fixed-size digest of the private reply projection');

select is(
  (select outcome from ob_three where label = 'stray-evidence-mismatch'),
  'observation_mismatch',
  'an unmatched reducer cannot replace the immutable observation occurrence');

select is(
  (select outcome from ob_three where label = 'stray-content-mismatch'),
  'observation_mismatch',
  'an unmatched reducer cannot replace the immutable normalized reply body');

select is(
  (select outcome from ob_three where label = 'stray-sender-alias-mismatch'),
  'observation_mismatch',
  'an unmatched reducer cannot replace the sender with a different plus alias');

select is(
  (select webhook_inbox_id from app.operator_tasks
   where id = (select id_one from ob_three where label = 'stray')),
  (select inbox_row from ob_inbox where label = 'one'),
  'and the task resolves back to the delivery, which is the whole point of raising one');

select is(
  (select pg_catalog.count(*)::integer from app.messages as message
   where message.direction = 'inbound'
     and message.person_id is null),
  1,
  'the unmatched inbound is a durable ownerless message rather than an invented Person');

select is((select message.body_text || ':' || message.content_availability
    from app.messages as message
    inner join app.replies as reply on reply.message_id = message.id
    where reply.sending_observation_id = (select observation_id from ob_obs where label = 'stray')),
  'Who is this?:available',
  'unmatched reply content survives independently of the expiring webhook payload');
select is((select reply.match_status || ':' || reply.external_thread_id_evidence
    from app.replies as reply
    where reply.sending_observation_id = (select observation_id from ob_obs where label = 'stray')),
  'unmatched:unmatched-thread-1',
  'thread evidence is preserved without using it to invent candidacy ownership');
select ok((select handoff.state = 'pending'
      and event_row.payload_json -> 'companyId' = 'null'::jsonb
      and event_row.payload_json -> 'candidacyId' = 'null'::jsonb
    from app.replies as reply
    inner join app.reply_classification_handoffs as handoff
      on handoff.message_id = reply.message_id
    inner join app.outbox_events as event_row
      on event_row.id = handoff.current_outbox_event_id
    where reply.sending_observation_id = (select observation_id from ob_obs where label = 'stray')),
  'ownerless replies still commit a pending IDs-only Triage handoff');

create temporary table ob_backfill(label text primary key, outcome text,
  outbox_event_id uuid, generation integer) on commit drop;
grant select, insert on ob_backfill to provena_web, provena_worker;
create temporary table ob_unmatched_id(message_id uuid primary key) on commit drop;
insert into ob_unmatched_id
select message_id from app.replies where sending_observation_id =
  (select observation_id from ob_obs where label = 'stray');
grant select on ob_unmatched_id to provena_web, provena_worker;
update app.reply_classification_handoffs as handoff
set dispatch_attempt = 8
from app.replies as reply
where reply.message_id = handoff.message_id
  and reply.sending_observation_id = (select observation_id from ob_obs where label = 'stray');
update app.outbox_events as event_row set status = 'dead_lettered',
  last_error_code = 'outbox_attempt_budget_exhausted'
from app.reply_classification_handoffs as handoff
inner join app.replies as reply on reply.message_id = handoff.message_id
where event_row.id = handoff.current_outbox_event_id
  and reply.sending_observation_id = (select observation_id from ob_obs where label = 'stray');

set local role provena_worker;
insert into ob_backfill
select 'exhausted', recovered.outcome, recovered.outbox_event_id,
  recovered.dispatch_generation
from private.recover_reply_classification_handoffs(10, now()) as recovered;
set local role provena_migrator;
select is((select outcome from ob_backfill where label = 'exhausted'), 'exhausted',
  'the bounded generation budget terminates automatic recovery explicitly');
select is((select pg_catalog.count(*)::integer from app.operator_tasks
    where dedupe_key like 'reply_handoff:%'), 1,
  'handoff exhaustion raises one durable operator task');
select is((select pg_catalog.count(*)::integer
    from private.recover_reply_classification_handoffs(10, now())), 0,
  'an exhausted handoff is not silently auto-replayed');
select is((select pg_catalog.count(*)::integer from app.operator_tasks
    where dedupe_key like 'reply_handoff:%'), 1,
  'repeated recovery observes deduplicated operator evidence');

set local role provena_worker;
insert into ob_backfill
select 'first', filled.outcome, filled.outbox_event_id, filled.dispatch_generation
from private.backfill_reply_classification_handoff(
  (select message_id from ob_unmatched_id),
  now(), pg_temp.ob(901)) as filled;
set local role provena_migrator;
select is((select outcome from ob_backfill where label = 'first'), 'queued',
  'explicit backfill creates a fresh durable outbox generation');
select ok((select state = 'pending' and backfill_count = 1 and dispatch_attempt = 1
    from app.reply_classification_handoffs where message_id =
      (select message_id from app.replies where sending_observation_id =
        (select observation_id from ob_obs where label = 'stray'))),
  'backfill resets only the automatic-attempt cycle and records its bounded count');

update app.reply_classification_handoffs set state = 'failed'
where message_id = (select message_id from app.replies where sending_observation_id =
  (select observation_id from ob_obs where label = 'stray'));
set local role provena_worker;
insert into ob_backfill
select 'second', filled.outcome, filled.outbox_event_id, filled.dispatch_generation
from private.backfill_reply_classification_handoff(
  (select message_id from ob_unmatched_id),
  now(), pg_temp.ob(902)) as filled;
set local role provena_migrator;
select is((select outcome from ob_backfill where label = 'second'), 'queued',
  'the second explicit backfill is the last permitted cycle');
update app.reply_classification_handoffs set state = 'failed'
where message_id = (select message_id from app.replies where sending_observation_id =
  (select observation_id from ob_obs where label = 'stray'));
set local role provena_worker;
insert into ob_backfill
select 'third', filled.outcome, filled.outbox_event_id, filled.dispatch_generation
from private.backfill_reply_classification_handoff(
  (select message_id from ob_unmatched_id),
  now(), pg_temp.ob(903)) as filled;
set local role provena_migrator;
select is((select outcome from ob_backfill where label = 'third'),
  'backfill_budget_exhausted',
  'a third explicit backfill is refused without appending another outbox row');

-- An observation that names an enrollment is not unattributed, whatever its kind says.
set local role provena_worker;
insert into ob_obs
select 'notstray', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'unattributed_inbound', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', null,
  now(), null, pg_temp.sha('notstray-fact'),
  (select enrollment_id from ob_slot where slot = 6), null,
  '49000000-0000-4000-8000-000000000900', null, null,
  (select mailbox_address from ob_slot where slot = 6)) as recorded;

insert into ob_three
select 'notstray', done.outcome, done.operator_task_id, null::uuid
from private.record_unattributed_inbound(
  (select observation_id from ob_obs where label = 'notstray'),
  null, null, '', true, null, null, null, now(),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'notstray'), 'observation_mismatch',
  'an observation carrying an enrollment is refused here, so a matched reply never ends up as operator evidence');

-- A stop echo for a control nobody asked for.
set local role provena_worker;
insert into ob_obs
select 'echostray', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'stop_echo', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', null,
  now(), null, pg_temp.sha('echo-fact-4'),
  (select enrollment_id from ob_slot where slot = 4), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_three
select 'echostray', done.outcome, done.enrollment_control_transition_id, done.operator_task_id
from private.record_stop_echo(
  (select observation_id from ob_obs where label = 'echostray'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'echostray'), 'unrequested',
  'an echo for a stop nobody asked for is a human acting in the provider''s interface');

select ok(
  (select id_two is not null from ob_three where label = 'echostray'),
  'and becomes operator evidence');

select is(
  (select pg_catalog.count(*)::integer from app.company_suppressions as suppression
   where suppression.person_id = (select person_id from ob_slot where slot = 4)),
  0,
  'never a suppression, because one lead being marked is a much smaller act than a Company-scoped cascade');

-- A stop echo for a control we did ask for, which still confirms nothing.
insert into app.enrollment_control_transitions(
  id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id, company_id,
  campaign_membership_id, person_id, contact_method_id, kind, cause,
  control_generation, desired_target, request_hash, state, actor_kind,
  actor_provider_connection_id)
select pg_temp.ob(810), slot.enrollment_id, slot.provider_campaign_id, slot.campaign_id,
  slot.role_id, pg_temp.ob(20), slot.membership_id, slot.person_id,
  enrollment.contact_method_id, 'stop', 'reply', 1,
  'stopped', pg_catalog.repeat('e', 64), 'pending',
  'provider'::app.actor_kind, pg_temp.ob(30)
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 5;

set local role provena_worker;
insert into ob_obs
select 'echoopen', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'stop_echo', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', null,
  now(), null, pg_temp.sha('echo-fact-5'),
  (select enrollment_id from ob_slot where slot = 5), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_three
select 'echoopen', done.outcome, done.enrollment_control_transition_id, done.operator_task_id
from private.record_stop_echo(
  (select observation_id from ob_obs where label = 'echoopen'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'echoopen'), 'matched_open_control',
  'an echo of a control we asked for matches it');

select is(
  (select state from app.enrollment_control_transitions where id = pg_temp.ob(810)),
  'pending',
  'and settles nothing: only a scoped readback under the transition''s claim can confirm a stop');

select ok(
  (select id_two is null from ob_three where label = 'echoopen'),
  'and raises no operator task, because this echo is exactly what we asked to happen');

-- A settled control, which makes the echo history rather than a match.
update app.enrollment_control_transitions
set state = 'done', resolution = 'confirmed', readback_at = now(),
    observed_scope = 'lead', settled_at = now()
where id = pg_temp.ob(810);

set local role provena_worker;
insert into ob_obs
select 'echostale', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'stop_echo', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', null,
  now(), null, pg_temp.sha('echo-fact-5-stale'),
  (select enrollment_id from ob_slot where slot = 5), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_three
select 'echostale', done.outcome, done.enrollment_control_transition_id, done.operator_task_id
from private.record_stop_echo(
  (select observation_id from ob_obs where label = 'echostale'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'echostale'), 'stale_control',
  'an echo arriving after its control settled is history, and is distinguishable from one nobody asked for');

-- The two forms of the settled test agree on every state that exists today, so
-- without this the closed set could be written either way and no assertion would
-- notice. Widen the vocabulary the way a later migration would, inside this
-- transaction so it rolls back, and read a state this reducer has never heard
-- of. Naming the settled states answers "open", which waits; naming the live
-- ones answers "stale" and loses the echo.
alter table app.enrollment_control_transitions
  drop constraint enrollment_control_transitions_state_check;
insert into app.enrollment_control_transitions(
  id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id, company_id,
  campaign_membership_id, person_id, contact_method_id, kind, cause,
  control_generation, desired_target, request_hash, state, actor_kind,
  actor_provider_connection_id)
select pg_temp.ob(811), slot.enrollment_id, slot.provider_campaign_id, slot.campaign_id,
  slot.role_id, pg_temp.ob(20), slot.membership_id, slot.person_id,
  enrollment.contact_method_id, 'stop', 'reply', 2,
  'stopped', pg_catalog.repeat('f', 64), 'awaiting_provider_window',
  'provider'::app.actor_kind, pg_temp.ob(30)
from ob_slot as slot
inner join app.sequence_enrollments as enrollment on enrollment.id = slot.enrollment_id
where slot.slot = 5;

set local role provena_worker;
insert into ob_obs
select 'echofuture', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'stop_echo', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', null,
  now(), null, pg_temp.sha('echo-fact-5-future'),
  (select enrollment_id from ob_slot where slot = 5), null,
  '49000000-0000-4000-8000-000000000900') as recorded;

insert into ob_three
select 'echofuture', done.outcome, done.enrollment_control_transition_id, done.operator_task_id
from private.record_stop_echo(
  (select observation_id from ob_obs where label = 'echofuture'),
  '49000000-0000-4000-8000-000000000900') as done;
set local role provena_migrator;

select is((select outcome from ob_three where label = 'echofuture'), 'matched_open_control',
  'a control state this reducer has never heard of reads as open, so a future state waits rather than being reported as history');

-- ---------------------------------------------------------------------------
-- The reply's stop half
-- ---------------------------------------------------------------------------

select ok(
  (select message.webhook_inbox_id is null from app.messages as message
   where message.id = (select message_id from ob_reply where label = 'first')),
  'a reconcile reply stays source-neutral rather than fabricating webhook provenance');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 11)),
  'replied',
  'the replied enrollment takes the replied disposition');

select ok(
  (select stop_reason is null from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 11)),
  'with stop_reason left null, because a reply is not one of the four stop reasons M10 closed that column to');

select is(
  (select status::text from app.campaign_memberships
   where id = (select membership_id from ob_slot where slot = 11)),
  'completed',
  'and the membership completes');

select is(
  (select cause from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11)),
  'reply',
  'the enrollment gets its own stop intent, caused by the reply rather than by somebody else''s');

select is(
  (select control_generation from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11)),
  1::bigint,
  'at the first generation, allocated from the enrollment''s own controls');

select is(
  (select provider_campaign_id from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11)),
  (select provider_campaign_id from ob_slot where slot = 11),
  'scoped to the provider campaign this enrollment''s own mailbox sends through');

select is(
  (select state from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11)),
  'pending',
  'appended as intent and dispatched by nothing here');

select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
   where aggregate_type = 'enrollment_control_transition'
     and aggregate_id = (
       select id from app.enrollment_control_transitions
       where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11))),
  1,
  'and carries one registered IDs-only event for dispatch or recovery');

select is((select queued from ob_reply where label = 'first'), 1,
  'one control was queued');

select is((select held from ob_reply where label = 'first'), 0,
  'and nothing was held without one');

-- The replay must not queue a second control or move anything again.
select is((select queued from ob_reply where label = 'replay'), null,
  'a duplicate reply queues nothing, because it reports the stored reply rather than re-deciding');

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 11)),
  1,
  'and leaves exactly one control on the enrollment');

-- A second live enrollment for the same Person at the same Company, which is
-- the descendant case: it is held on the strength of a reply that arrived
-- somewhere else, and its cause says so.
create temporary table ob_reply2(label text primary key, outcome text,
  queued integer, held integer) on commit drop;
grant select, insert on ob_reply2 to provena_web, provena_worker;

-- Slots 7 and 8 share one Person at one Company, so replying on one holds the
-- other. Deliberately NOT slot 6's Person: the complaint above suppressed them,
-- and a cascade measured against an already-stopped enrollment would report the
-- suppression's work as the reply's.
select pg_temp.ob_slot(7, pg_temp.ob(22), pg_temp.ob(9007), 'lead.seven@example.test', 'wren');
select pg_temp.ob_slot(8, pg_temp.ob(22), pg_temp.ob(9007), 'lead.eight@example.test', 'ari');
select pg_temp.ob_slot(12, pg_temp.ob(21), pg_temp.ob(9007), 'lead.twelve@example.test', 'morgan');
set constraints all immediate;
set constraints all deferred;

-- A SECOND provider campaign on slot 8's campaign, through a different mailbox
-- and with a lower id so it wins any ordering that does not name the mailbox.
-- Without it the scoping assertion below is decorative: one campaign per
-- campaign cannot distinguish "scoped to this enrollment's mailbox" from
-- "scoped to anything at all".
insert into app.sending_inboxes(
  id, sending_domain_id, company_id, local_part, email, first_name, last_name,
  title, provider_connection_id)
values (pg_temp.ob(831), pg_temp.ob(8006), pg_temp.ob(22), 'decoy',
  'decoy@observation-8.example', 'Sender', 'Decoy', 'Head of Talent', pg_temp.ob(30));
insert into app.provider_campaigns(
  id, campaign_id, role_id, company_id, sending_inbox_id, provider_connection_id)
select pg_temp.ob(830), slot.campaign_id, slot.role_id, pg_temp.ob(22),
  pg_temp.ob(831), pg_temp.ob(30)
from ob_slot as slot where slot.slot = 8;

set local role provena_worker;
insert into ob_obs
select 'reply7a', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'reply', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-message-7a',
  now(), null, pg_temp.sha('reply-fact-7a'),
  (select enrollment_id from ob_slot where slot = 7), null,
  '49000000-0000-4000-8000-000000000900', null,
  'provider-campaign-7', 'wren@observation-7.example',
  'lead.seven@example.test', null,
  'provider-message-7a', null, 'No thanks.', false,
  'Re: Synthetic subject', 'lead.seven+first@example.test', false) as recorded;

insert into ob_reply2
select 'wrong-mailbox', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 7),
  'lead.seven@example.test', 'wrong@observation-7.example', null,
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;

insert into ob_reply2
select 'wrong-custom-id', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 7),
  'lead.seven@example.test', 'wren@observation-7.example',
  (select enrollment_id from ob_slot where slot = 8),
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;

insert into ob_reply2
select 'wrong-campaign', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 8),
  'lead.seven@example.test', 'wren@observation-7.example', null,
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;

insert into ob_reply2
select 'wrong-connection', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(31), (select provider_campaign_id from ob_slot where slot = 7),
  'lead.seven@example.test', 'wren@observation-7.example', null,
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;

insert into ob_reply2
select 'wrong-address', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 7),
  'never-owned@example.test', 'wren@observation-7.example', null,
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;

insert into ob_reply2
select changed.label, replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from (values
  ('changed-thread', 'different-thread', 'No thanks.', false,
    'Re: Synthetic subject', 'lead.seven+first@example.test', false),
  ('changed-body', null, 'Changed body', false,
    'Re: Synthetic subject', 'lead.seven+first@example.test', false),
  ('changed-availability', null, 'No thanks.', true,
    'Re: Synthetic subject', 'lead.seven+first@example.test', false),
  ('changed-subject', null, 'No thanks.', false,
    'Changed subject', 'lead.seven+first@example.test', false),
  ('changed-sender', null, 'No thanks.', false,
    'Re: Synthetic subject', 'lead.seven+second@example.test', false),
  ('changed-address-differs', null, 'No thanks.', false,
    'Re: Synthetic subject', 'lead.seven+first@example.test', true)
) as changed(label, thread_id, body_text, unavailable, subject, sender, address_differs)
cross join lateral private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 7),
  'lead.seven@example.test', 'wren@observation-7.example', null,
  'provider-message-7a', changed.thread_id, changed.body_text,
  changed.unavailable, changed.subject, now(), changed.address_differs,
  (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900', changed.sender) as replied;

insert into ob_reply2
select 'cascade', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 7),
  (select observation_id from ob_obs where label = 'reply7a'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 7),
  'lead.seven@example.test',
  'wren@observation-7.example',
  null,
  'provider-message-7a', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900',
  'lead.seven+first@example.test') as replied;
set local role provena_migrator;

select is((select outcome from ob_reply2 where label = 'wrong-mailbox'),
  'observation_mismatch',
  'the mutation boundary independently refuses mailbox evidence changed after matching');
select is((select outcome from ob_reply2 where label = 'wrong-custom-id'),
  'observation_mismatch',
  'the mutation boundary independently refuses a contradictory custom enrollment id');
select is((select outcome from ob_reply2 where label = 'wrong-campaign'),
  'observation_mismatch',
  'the mutation boundary independently refuses a different provider campaign');
select is((select outcome from ob_reply2 where label = 'wrong-connection'),
  'observation_mismatch',
  'the mutation boundary independently refuses a different provider connection');
select is((select outcome from ob_reply2 where label = 'wrong-address'),
  'observation_mismatch',
  'the mutation boundary independently refuses an address absent from historical ownership');
select is((select outcome from ob_reply2 where label = 'changed-thread'),
  'observation_mismatch',
  'the mutation boundary refuses changed reply thread evidence');
select is((select outcome from ob_reply2 where label = 'changed-body'),
  'observation_mismatch',
  'the mutation boundary refuses changed normalized reply body content');
select is((select outcome from ob_reply2 where label = 'changed-availability'),
  'observation_mismatch',
  'the mutation boundary refuses changed reply content availability');
select is((select outcome from ob_reply2 where label = 'changed-subject'),
  'observation_mismatch',
  'the mutation boundary refuses changed reply subject content');
select is((select outcome from ob_reply2 where label = 'changed-sender'),
  'observation_mismatch',
  'the mutation boundary refuses a different plus alias for the reply sender');
select is((select outcome from ob_reply2 where label = 'changed-address-differs'),
  'observation_mismatch',
  'the mutation boundary refuses changed reply address-difference evidence');

select is((select outcome from ob_reply2 where label = 'cascade'), 'recorded',
  'a reply on one enrollment is recorded');

select is((select queued from ob_reply2 where label = 'cascade'), 2,
  'and queues a control for the Person''s other live work at this Company as well as its own');

select is(
  (select pg_catalog.count(*)::integer
   from app.enrollment_control_transitions as transition
   where transition.person_id = (select person_id from ob_slot where slot = 8)
     and transition.outbox_event_id is not null),
  2,
  'every reply-driven provider stop has durable dispatch identity');

select is(
  (select pg_catalog.count(*)::integer
   from app.enrollment_control_transitions as transition
   inner join app.outbox_events as event_row
     on event_row.id = transition.outbox_event_id
   where transition.person_id = (select person_id from ob_slot where slot = 8)
     and event_row.correlation_id =
       '49000000-0000-4000-8000-000000000900'::uuid),
  2,
  'reply-driven stop recovery retains the reply correlation identifier');

select is(
  (select cause from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 8)),
  'replied_on_other_role',
  'the other enrollment''s control names the reason it was held, which is not that it replied');

select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 8)),
  'stopping',
  'it is stopping rather than stopped, because nothing has confirmed the provider acted');

select ok(
  (select completed_at is null from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 8)),
  'and carries no completion, because it did not complete');

select is(
  (select provider_campaign_id from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 8)),
  (select provider_campaign_id from ob_slot where slot = 8),
  'scoped to its OWN provider campaign, not the one the reply arrived through');

select is(
  (select cause from app.enrollment_holds
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 8)
     and cleared_at is null),
  'replied_on_other_role',
  'the email descendant has the required durable replied-on-other-Role hold');
select is(
  (select source_transition_id from app.enrollment_holds
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 8)
     and cleared_at is null),
  (select id from app.enrollment_control_transitions
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 8)),
  'the email hold is linked to the exact stop transition when one exists');
select is(
  (select status::text from app.sequence_enrollments
   where id = (select enrollment_id from ob_slot where slot = 12)),
  'active',
  'same-Person work at another Company is preserved');
select is(
  (select pg_catalog.count(*)::integer from app.enrollment_holds
   where sequence_enrollment_id = (select enrollment_id from ob_slot where slot = 12)),
  0,
  'and no cross-Company hold is invented');

-- A LinkedIn enrollment for the same Person takes the hold and gets no
-- transition, because there is no LinkedIn provider campaign to name.
insert into app.sequence_enrollments(
  id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
  channel, contact_method_id, status, provider_connection_id, company_id,
  enrolled_at, idempotency_key)
select pg_temp.ob(820), slot.membership_id, slot.version_id, slot.candidacy_id,
  slot.person_id, 'linkedin', null, 'active', pg_temp.ob(30), null,
  now() - interval '1 hour', 'observation-enrollment-7-linkedin'
from ob_slot as slot where slot.slot = 8;

insert into app.sequence_step_executions(
  id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
  channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.ob(821), enrollment.id, enrollment.campaign_version_id,
  enrollment.provider_connection_id, enrollment.channel,
  enrollment.candidacy_id, step.id, 'scheduled', now() + interval '1 hour', 1
from app.sequence_enrollments as enrollment
join app.campaign_steps as step
  on step.campaign_version_id = enrollment.campaign_version_id
  and step.position = 1
where enrollment.id = pg_temp.ob(820);

set local role provena_worker;
insert into ob_obs
select 'reply8', recorded.observation_id
from private.record_sending_observation(
  '49000000-0000-4000-8000-000000000030', 'reply', 'webhook',
  (select inbox_row from ob_inbox where label = 'one'), 'email', 'provider-message-8',
  now(), null, pg_temp.sha('reply-fact-8'),
  (select enrollment_id from ob_slot where slot = 8), null,
  '49000000-0000-4000-8000-000000000900', null,
  'provider-campaign-8', 'ari@observation-8.example',
  'lead.eight@example.test', null,
  'provider-message-8', null, 'No thanks.', false,
  'Re: Synthetic subject', null, false) as recorded;

insert into ob_reply2
select 'linkedin', replied.outcome, replied.queued_control_count,
  replied.held_without_control_count
from private.record_reply(
  (select enrollment_id from ob_slot where slot = 8),
  (select observation_id from ob_obs where label = 'reply8'),
  pg_temp.ob(30), (select provider_campaign_id from ob_slot where slot = 8),
  'lead.eight@example.test',
  'ari@observation-8.example',
  null,
  'provider-message-8', null, 'No thanks.', false, 'Re: Synthetic subject',
  now(), false, (select inbox_row from ob_inbox where label = 'one'),
  '49000000-0000-4000-8000-000000000900') as replied;
set local role provena_migrator;

select is((select held from ob_reply2 where label = 'linkedin'), 1,
  'a LinkedIn enrollment is reported as held without a control');

select is(
  (select pg_catalog.count(*)::integer from app.enrollment_control_transitions
   where sequence_enrollment_id = pg_temp.ob(820)),
  0,
  'and gets no transition, because a control must name the provider campaign it acts in and there is none');

select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.ob(820)),
  'stopping',
  'the LinkedIn enrollment is durably stopped locally rather than only counted');
select is(
  (select cause from app.enrollment_holds
   where sequence_enrollment_id = pg_temp.ob(820) and cleared_at is null),
  'replied_on_other_role',
  'the LinkedIn enrollment carries the same durable hold despite having no provider control');
select is(
  (select company_id from app.enrollment_holds
   where sequence_enrollment_id = pg_temp.ob(820) and cleared_at is null),
  pg_temp.ob(22),
  'the LinkedIn hold derives Company scope through membership and Role when enrollment.company_id is null');
select is(
  (select status from app.sequence_step_executions where id = pg_temp.ob(821)),
  'cancelled',
  'the LinkedIn hold cancels its unsent execution rather than leaving runnable work behind');

select is(
  (select queued from ob_reply2 where label = 'linkedin'),
  0,
  'so it is not counted as queued, and neither is the email enrollment already carrying an open control: a second stop for the same intent is the same intent');

-- ---------------------------------------------------------------------------
-- Partial indexes name the closed side, not the live side
-- ---------------------------------------------------------------------------

-- Evaluates each index's own stored predicate against a state this migration
-- does not define. A predicate naming the live states answers false for it and
-- silently drops the row from the queue the index serves; one naming the
-- terminal states answers true, so unknown work waits rather than being
-- forgotten. Without this, the two forms are indistinguishable to every
-- assertion above, because they agree on every state that exists today.
create function pg_temp.predicate_admits(p_index text, p_column text, p_state text)
returns boolean language plpgsql as $fn$
declare
  predicate text;
  admitted boolean;
begin
  select pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
    into predicate
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = p_index::pg_catalog.regclass;

  if predicate is null then
    return null;
  end if;

  execute pg_catalog.format(
    'select (%s) from (select %L::text as %I) as probe',
    predicate, p_state, p_column)
  into admitted;
  return admitted;
end
$fn$;

select ok(
  pg_temp.predicate_admits(
    'app.reply_classification_handoffs_due_idx', 'state', 'a_state_added_later'),
  'the handoff due index admits a state this migration does not define, so later work is not dropped from it');

select ok(
  not pg_temp.predicate_admits(
    'app.reply_classification_handoffs_due_idx', 'state', 'accepted'),
  'and still excludes the one state the acknowledgement constraint closes');

select ok(
  pg_temp.predicate_admits(
    'app.sending_observations_pending_idx', 'application_state', 'a_state_added_later'),
  'the pending observation index admits a state this migration does not define');

select ok(
  not pg_temp.predicate_admits(
    'app.sending_observations_pending_idx', 'application_state', 'applied')
  and not pg_temp.predicate_admits(
    'app.sending_observations_pending_idx', 'application_state', 'not_applicable'),
  'and still excludes both states that need no consumer');

-- A reply cannot leave an older Resume as the only provider instruction.
select pg_temp.ob_slot(20, pg_temp.ob(21), pg_temp.ob(9020), 'reply.race@example.test', 'race');
select pg_temp.ob_slot(21, pg_temp.ob(21), pg_temp.ob(9020), 'reply.other@example.test', 'other');
update app.sequence_enrollments set status='paused'
where id in (pg_temp.ob(20009),pg_temp.ob(21009));
insert into app.enrollment_control_transitions(
  id,sequence_enrollment_id,provider_campaign_id,campaign_id,role_id,company_id,
  campaign_membership_id,person_id,contact_method_id,kind,cause,control_generation,
  desired_target,request_hash,actor_kind)
select pg_temp.ob(9500+slot.slot),slot.enrollment_id,slot.provider_campaign_id,
  slot.campaign_id,slot.role_id,pg_temp.ob(21),slot.membership_id,slot.person_id,
  enrollment.contact_method_id,'resume','mailbox_unusable',1,'active',
  pg_temp.sha('resume-race-'||slot.slot),'system'
from ob_slot slot join app.sequence_enrollments enrollment on enrollment.id=slot.enrollment_id
where slot.slot in (20,21);
select private.append_enrollment_control_event(pg_temp.ob(9520),pg_temp.ob(900));
select private.append_enrollment_control_event(pg_temp.ob(9521),pg_temp.ob(900));
set local role provena_worker;
insert into ob_obs
select 'reply-resume-race',recorded.observation_id
from private.record_sending_observation(pg_temp.ob(30),'reply','webhook',
  (select inbox_row from ob_inbox where label='one'),'email','reply-resume-race',
  now(),null,pg_temp.sha('reply-resume-race'),pg_temp.ob(20009),null,
  pg_temp.ob(900),null,'provider-campaign-20','race@observation-20.example',
  'reply.race@example.test',null,'reply-resume-race',null,'Reply race.',false,
  'Re: Synthetic subject','reply.race@example.test',false) recorded;
insert into ob_reply2
select 'resume-race',result.outcome,result.queued_control_count,result.held_without_control_count
from private.record_reply(pg_temp.ob(20009),
  (select observation_id from ob_obs where label='reply-resume-race'),
  pg_temp.ob(30),pg_temp.ob(20008),'reply.race@example.test','race@observation-20.example',
  null,'reply-resume-race',null,'Reply race.',false,'Re: Synthetic subject',now(),false,
  (select inbox_row from ob_inbox where label='one'),pg_temp.ob(900),
  'reply.race@example.test') result;
select is((select outcome from ob_reply2 where label='resume-race'),'recorded',
  'reply commits while this enrollment and another Role have queued Resume');
select * from private.claim_enrollment_control_request(
  pg_temp.ob(9520),'reply-race',pg_temp.ob(9530),pg_temp.ob(9540),120);
select * from private.claim_enrollment_control_request(
  pg_temp.ob(9521),'reply-race-other',pg_temp.ob(9531),pg_temp.ob(9541),120);
reset role; set local role provena_migrator;
select is((select state from app.enrollment_control_transitions where id=pg_temp.ob(9520)),
  'superseded','queued Resume on the replying enrollment is retired before dispatch');
select is((select state from app.enrollment_control_transitions where id=pg_temp.ob(9521)),
  'superseded','queued Resume on the other Role is retired before dispatch');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.ob(20009) and kind='stop' and cause='reply'
    and outbox_event_id is not null),1,'reply queues one dispatched-work-backed Stop');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.ob(21009) and kind='stop' and cause='replied_on_other_role'
    and outbox_event_id is not null),1,'other Role queues its own exact Stop');
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(20009)),
  'replied','reply disposition survives superseding the older Resume');
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(21009)),
  'stopping','other Role waits for physical Stop confirmation');
set local role provena_worker;
select * from private.claim_enrollment_control_request(
  pg_temp.ob(9520),'reply-race',pg_temp.ob(9530),pg_temp.ob(9540),120);
reset role; set local role provena_migrator;
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.ob(20009) and kind='stop'),1,
  'recovery replay cannot append a second compensating Stop');


-- A confirmed reply stop can emit a mailbox-less notification after the reply.
set local role provena_migrator;
update app.enrollment_control_transitions set observed_lead_state='stopped'
where id=pg_temp.ob(810);
update app.sequence_enrollments set status='replied' where id=(select enrollment_id from ob_slot where slot=5);
with key_row as (
 insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
 values(pg_temp.ob(30),'lead_not_interested',pg_temp.sha('missing-mailbox-stop'),pg_temp.sha('missing-mailbox-stop-delivery'),now()+interval '7 days') returning id
)
insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
select pg_temp.ob(9800),pg_temp.ob(30),'instantly',key_row.id,'lead_not_interested',
 pg_catalog.jsonb_build_object('event_type','lead_not_interested','campaign_id','provider-campaign-5','lead_email',slot.lead_email,'provena_enrollment_id',slot.enrollment_id),
 pg_temp.sha('missing-mailbox-stop'),now(),now(),now(),now()+interval '30 days',pg_temp.ob(900)
from key_row,ob_slot slot where slot=5;
-- This repair operates on retained pre-admission rows, inserted as historical fixtures.
with observed as (
 insert into app.sending_observations(provider_connection_id, provider, kind, source,
   webhook_inbox_id, occurred_at, evidence_sha256, association_state, conflict_reason,
   application_state, correlation_id, observed_provider_campaign_external_id,
   observed_lead_email, observed_provena_enrollment_id)
 select pg_temp.ob(30), 'instantly', 'stop_echo', 'webhook', pg_temp.ob(9800), now(),
   pg_temp.sha('missing-mailbox-stop-observation'), 'conflict', 'sending_identity_conflict',
   'pending', pg_temp.ob(900), 'provider-campaign-5', lead_email, enrollment_id
 from ob_slot where slot = 5 returning id)
insert into ob_obs select 'missing-mailbox-stop', id from observed;
select is((select outcome from private.record_stop_echo((select observation_id from ob_obs where label='missing-mailbox-stop'),pg_temp.ob(900))), 'not_found', 'unattributed stop echo cannot be applied by the normal reducer');
select is(private.reconcile_missing_mailbox_stop_echo((select observation_id from ob_obs where label='missing-mailbox-stop')), 'reconciled', 'unique identity plus confirmed reply-stop repairs the false conflict');
select is((select association_state from app.sending_observations where id=(select observation_id from ob_obs where label='missing-mailbox-stop')), 'attributed', 'the false conflict is cleared from canonical evidence');
select is((select application_state from app.sending_observations where id=(select observation_id from ob_obs where label='missing-mailbox-stop')), 'applied', 'the stop echo is consumed rather than left pending');
select is((select status::text from app.sequence_enrollments where id=(select enrollment_id from ob_slot where slot=5)), 'replied', 'repair preserves the replied status');
select is((select state from app.enrollment_control_transitions where id=pg_temp.ob(810)), 'done', 'repair does not reopen the confirmed stop');
select is(private.reconcile_missing_mailbox_stop_echo((select observation_id from ob_obs where label='missing-mailbox-stop')), 'not_applicable', 'repair replay has no effect');
select is((select count(*)::integer from app.audit_events where action='sending.stop_echo_identity_reconciled' and resource_id=(select observation_id from ob_obs where label='missing-mailbox-stop')), 1, 'repair writes one audit receipt');

-- Genuine contradictions and missing stop proof remain visible.
create function pg_temp.stop_case(n integer, mailbox text default null, custom_id uuid default null,
  transport_patch jsonb default '{}'::jsonb, occurred timestamptz default now(), redacted boolean default false)
returns uuid language plpgsql as $fn$
declare key_id uuid; result_id uuid; slot_row record;
begin
 select * into slot_row from ob_slot where slot=5;
 insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
 values(pg_temp.ob(30),'lead_not_interested',pg_temp.sha(n::text),pg_temp.sha('stop-'||n::text),now()+interval '7 days') returning id into key_id;
 insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id,payload_redacted_at)
 values(pg_temp.ob(n),pg_temp.ob(30),'instantly',key_id,'lead_not_interested',
   pg_catalog.jsonb_build_object('event_type','lead_not_interested','campaign_id','provider-campaign-5','lead_email',slot_row.lead_email,'email_account',mailbox,'provena_enrollment_id',coalesce(custom_id,slot_row.enrollment_id))||transport_patch,
   pg_temp.sha(n::text),now(),now(),now(),now()+interval '30 days',pg_temp.ob(900),case when redacted then now() end);
 insert into app.sending_observations(provider_connection_id, provider, kind, source,
   webhook_inbox_id, occurred_at, evidence_sha256, association_state, conflict_reason,
   application_state, correlation_id, observed_provider_campaign_external_id,
   observed_mailbox_address, observed_lead_email, observed_provena_enrollment_id)
 values(pg_temp.ob(30), 'instantly', 'stop_echo', 'webhook', pg_temp.ob(n), occurred,
   pg_temp.sha('observation-'||n::text), 'conflict', 'sending_identity_conflict',
   'pending', pg_temp.ob(900), 'provider-campaign-5', mailbox,
   slot_row.lead_email, coalesce(custom_id,slot_row.enrollment_id)) returning id into result_id;
 return result_id;
end $fn$;
select is(private.reconcile_missing_mailbox_stop_echo(pg_temp.stop_case(9801,transport_patch=>'{"workspace":"other-workspace"}')), 'identity_conflict', 'workspace disagreement is not repaired');
select is(private.reconcile_missing_mailbox_stop_echo(pg_temp.stop_case(9802,mailbox=>'other@example.test')), 'not_applicable', 'an explicitly contradictory mailbox stays conflicted');
select is(private.reconcile_missing_mailbox_stop_echo(pg_temp.stop_case(9803,custom_id=>pg_temp.ob(9999))), 'identity_conflict', 'a contradictory custom enrollment stays conflicted');
select is(private.reconcile_missing_mailbox_stop_echo(pg_temp.stop_case(9804,occurred=>now()-interval '1 day')), 'stop_unconfirmed', 'a stop request alone cannot justify historical repair');
select is(private.reconcile_missing_mailbox_stop_echo(pg_temp.stop_case(9805,redacted=>true)), 'evidence_unavailable', 'redacted transport evidence prevents repair');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.reconcile_missing_mailbox_stop_echo(uuid)','execute'), 'workers cannot invoke historical repair');
select ok(not pg_catalog.has_function_privilege('provena_web','private.reconcile_missing_mailbox_stop_echo(uuid)','execute'), 'web cannot invoke historical repair');
select ok(pg_catalog.has_function_privilege('provena_worker','private.record_stop_echo(uuid,uuid)','execute'), 'worker retains the narrow stop-echo reducer');

select * from finish();
rollback;
