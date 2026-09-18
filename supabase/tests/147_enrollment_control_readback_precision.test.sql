-- SND-M11: an enrollment control read-back observed in the dispatch millisecond.
--
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- `mark_enrollment_control_request_dispatched` stamps `dispatched_at` from the
-- database clock, which carries microseconds. A worker reports the instant it
-- observed the provider from a JavaScript `Date`, which carries milliseconds,
-- so the evidence for a dispatch at 12:00:00.123456 arrives as 12:00:00.123.
-- The three claims below are about exactly that gap, and the negative one is
-- the point: "a read-back before dispatch cannot settle" is satisfied by a
-- function that never confirms anything, so it is paired here with the two
-- positive controls that settle the same fixture.
--
-- The dispatch instant is given a deliberate sub-millisecond remainder rather
-- than being left to the clock: without it a dispatch that happened to land on
-- a millisecond boundary would confirm under the exact comparison too, and the
-- same-millisecond assertion would pass roughly once in a thousand runs for
-- the wrong reason.
begin;
select plan(11);
grant provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.rb(n integer) returns uuid language sql immutable as $fn$
  select ('14700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.rb(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.rb(11), pg_temp.rb(1), 'readback-cpl@example.test', 'Readback synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.rb(21), 'Readback Company', 'readback-precision-company', 'UTC', pg_temp.rb(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.rb(31), pg_temp.rb(21), 'Readback Role', 'active', 'UTC', pg_temp.rb(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name,
    status, config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.rb(41), 'instantly', 'global', 'global', 'Synthetic Instantly', 'connected',
    '{}', '{}', now(), pg_temp.rb(11));
insert into app.provider_object_mappings(id, provider_connection_id, object_type,
    internal_type, internal_id, external_id, metadata_json, first_seen_at) values
  (pg_temp.rb(301), pg_temp.rb(41), 'campaign', 'provider_campaign',
    pg_temp.rb(91), 'readback-provider-campaign', '{}', now());
insert into app.sending_domains(id, company_id, role_id, domain_name, status, ordered_at,
    provisioning_started_at, created_by_member_id) values
  (pg_temp.rb(51), pg_temp.rb(21), pg_temp.rb(31), 'readback.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.rb(11));
insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email,
    first_name, last_name, title, warmup_status, warmup_enabled, warmup_started_at,
    warmup_health_score, provider_connection_id) values
  (pg_temp.rb(61), pg_temp.rb(51), pg_temp.rb(21), 'sam',
    'sam@readback.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent',
    'ready', true, now() - interval '500 hours', 99, pg_temp.rb(41));
insert into app.campaigns(id, company_id, role_id, created_by_member_id) values
  (pg_temp.rb(71), pg_temp.rb(21), pg_temp.rb(31), pg_temp.rb(11));
insert into app.campaign_versions(id, campaign_id, company_id, version_number,
    schema_version, created_by_member_id, origin, content_hash) values
  (pg_temp.rb(81), pg_temp.rb(71), pg_temp.rb(21), 1, 1, pg_temp.rb(11),
    'cpl_edited', pg_catalog.repeat('a', 64));
update app.campaigns set current_version_id = pg_temp.rb(81) where id = pg_temp.rb(71);
insert into app.provider_campaigns(id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, launch_state, provider_mapping_id) values
  (pg_temp.rb(91), pg_temp.rb(71), pg_temp.rb(31), pg_temp.rb(21), pg_temp.rb(61),
    pg_temp.rb(41), 'queued', pg_temp.rb(301));
insert into app.people(id, full_name) values
  (pg_temp.rb(101), 'Synthetic Readback Person');
insert into app.contact_methods(id, person_id, kind, classification, value,
    normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.rb(111), pg_temp.rb(101), 'email', 'personal',
    'Readback.Person@Example.Test'::extensions.citext,
    private.normalize_email('Readback.Person@Example.Test')::extensions.citext,
    now(), now());
insert into app.candidacies(id, role_id, person_id, current_state_event_id, surfaced_at) values
  (pg_temp.rb(121), pg_temp.rb(31), pg_temp.rb(101), pg_temp.rb(131), now());
insert into app.candidate_state_events(id, candidacy_id, sequence_number, role_id,
    company_id, to_state, actor_kind, source_type, occurred_at) values
  (pg_temp.rb(131), pg_temp.rb(121), 1, pg_temp.rb(31), pg_temp.rb(21),
    'surfaced', 'system', 'manual', now());
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
    published_by_member_id, idempotency_key, confirmed_at, request_hash) values
  (pg_temp.rb(141), pg_temp.rb(71), pg_temp.rb(81), pg_temp.rb(11),
    'readback-batch', now(), pg_catalog.repeat('c', 64));
insert into app.campaign_memberships(id, campaign_id, campaign_version_id,
    publication_batch_id, candidacy_id, role_id, person_id, published_at, status) values
  (pg_temp.rb(151), pg_temp.rb(71), pg_temp.rb(81), pg_temp.rb(141),
    pg_temp.rb(121), pg_temp.rb(31), pg_temp.rb(101), now(), 'enrolled');
insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id,
    candidacy_id, person_id, channel, contact_method_id, status, provider_connection_id,
    idempotency_key, company_id, sending_inbox_id) values
  (pg_temp.rb(161), pg_temp.rb(151), pg_temp.rb(81), pg_temp.rb(121), pg_temp.rb(101),
    'email', pg_temp.rb(111), 'active', pg_temp.rb(41), 'readback-enr', pg_temp.rb(21),
    pg_temp.rb(61));

-- The worker role cannot read the transition table directly, so the two instants
-- the read-backs claim are pinned here by the role that may read them.
create temporary table readback_clock(name text primary key, value timestamptz)
  on commit drop;
grant select on readback_clock to provena_worker;

update app.sequence_enrollments set status = 'stopping', completed_at = null
where id = pg_temp.rb(161);
insert into app.enrollment_control_transitions(
    id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
    company_id, campaign_membership_id, person_id, contact_method_id, kind,
    cause, control_generation, desired_target, request_hash, actor_kind)
values (pg_temp.rb(171), pg_temp.rb(161), pg_temp.rb(91), pg_temp.rb(71),
  pg_temp.rb(31), pg_temp.rb(21), pg_temp.rb(151), pg_temp.rb(101), pg_temp.rb(111),
  'stop', 'manual', 1, 'stopped', pg_catalog.repeat('1', 64), 'system');

set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.rb(171), 'readback-worker', pg_temp.rb(191), pg_temp.rb(291), 300)),
  'claimed', 'the worker claims the Stop before any provider mutation');
select is(
  private.mark_enrollment_control_request_dispatched(pg_temp.rb(171), pg_temp.rb(191)),
  'dispatched', 'the exact live token stamps dispatch from the database clock');
reset role;
set local role provena_migrator;

-- Keeps the dispatch inside the millisecond the clock chose and guarantees the
-- sub-millisecond remainder a worker's `Date` has to drop.
update app.enrollment_control_transitions
set dispatched_at = pg_catalog.date_trunc('milliseconds', dispatched_at)
  + interval '456 microseconds'
where id = pg_temp.rb(171);
insert into readback_clock(name, value)
select 'same_millisecond', pg_catalog.date_trunc('milliseconds', dispatched_at)
from app.enrollment_control_transitions where id = pg_temp.rb(171);
insert into readback_clock(name, value)
select 'one_millisecond_earlier',
  pg_catalog.date_trunc('milliseconds', dispatched_at) - interval '1 millisecond'
from app.enrollment_control_transitions where id = pg_temp.rb(171);

select ok(
  (select dispatched_at > pg_catalog.date_trunc('milliseconds', dispatched_at)
   from app.enrollment_control_transitions where id = pg_temp.rb(171)),
  'the dispatch instant carries sub-millisecond precision no read-back can report');

set local role provena_worker;
select is(
  (select outcome from private.record_enrollment_stopped(
    pg_temp.rb(171), pg_temp.rb(191), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.rb(91), 'scope', 'lead',
      'observedAt',
        (select value from readback_clock where name = 'one_millisecond_earlier'),
      'leadInterestStatus', -1))),
  'unconfirmed',
  'conclusive evidence observed a whole millisecond before dispatch still cannot settle');
reset role;
set local role provena_migrator;
select is(
  (select state from app.enrollment_control_transitions where id = pg_temp.rb(171)),
  'ambiguous', 'the earlier read-back leaves the Stop open and recoverable');
update app.idempotency_records
set started_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where scope = 'provider_effect:instantly'
  and idempotency_key = 'v1|instantly_lead_stop|' || pg_temp.rb(171)::text;

set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.rb(171), 'readback-worker', pg_temp.rb(191), pg_temp.rb(292), 300)),
  'claimed', 'recovery reclaims the unconfirmed Stop through a fresh ordered request');
select is(
  (select outcome from private.record_enrollment_stopped(
    pg_temp.rb(171), pg_temp.rb(191), 1,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.rb(91), 'scope', 'lead',
      'observedAt', (select value from readback_clock where name = 'same_millisecond'),
      'leadInterestStatus', -1))),
  'stopped',
  'the same evidence observed in the dispatch millisecond completes the Stop');
reset role;
set local role provena_migrator;
select is(
  (select status::text from app.sequence_enrollments where id = pg_temp.rb(161)),
  'stopped', 'the confirmed Stop projects the enrollment exactly as before');

-- A read-back taken well after dispatch is the ordinary case, and must read the
-- same as it always did.
update app.sequence_enrollments set status = 'stopping', completed_at = null
where id = pg_temp.rb(161);
insert into app.enrollment_control_transitions(
    id, sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
    company_id, campaign_membership_id, person_id, contact_method_id, kind,
    cause, control_generation, desired_target, request_hash, actor_kind)
values (pg_temp.rb(172), pg_temp.rb(161), pg_temp.rb(91), pg_temp.rb(71),
  pg_temp.rb(31), pg_temp.rb(21), pg_temp.rb(151), pg_temp.rb(101), pg_temp.rb(111),
  'stop', 'manual', 2, 'stopped', pg_catalog.repeat('2', 64), 'system');
set local role provena_worker;
select is(
  (select outcome from private.claim_enrollment_control_request(
    pg_temp.rb(172), 'readback-worker', pg_temp.rb(192), pg_temp.rb(293), 300)),
  'claimed', 'a second Stop is claimed on its own generation');
select is(
  private.mark_enrollment_control_request_dispatched(pg_temp.rb(172), pg_temp.rb(192)),
  'dispatched', 'the second Stop records dispatch before its read-back');
select is(
  (select outcome from private.record_enrollment_stopped(
    pg_temp.rb(172), pg_temp.rb(192), 2,
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.rb(91), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stopped',
  'a read-back observed after the dispatch millisecond settles exactly as before');

select * from finish();
rollback;
