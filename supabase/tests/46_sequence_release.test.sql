-- SND-08/M10: frozen release decisions, address ownership and debits.
-- Synthetic fixtures only. No provider is contacted and nothing sends.
--
-- One assertion per statement, deliberately: a set-returning assertion counts
-- once to the runner and N times to a call-counting shim, and this suite's
-- declared plan must not depend on which rule the reader applies.
begin;
select plan(205);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.m10(n integer) returns uuid language sql immutable as $fn$
  select ('46000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.m10_snapshot() returns jsonb language sql immutable as $fn$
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

insert into auth.users(id) values (pg_temp.m10(1)), (pg_temp.m10(2));
set local role provena_migrator;

-- ---------------------------------------------------------------------------
-- Catalogue and privilege
-- ---------------------------------------------------------------------------

select ok(
  exists(select 1 from app.schema_revisions where revision = '20260908030000'
    and minimum_runtime_revision = '20260908022000'),
  'M10 advances MAX and carries the highest floor already applied, because stored floors may not step backwards');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_class
    where oid in ('app.send_release_batches'::regclass, 'app.send_release_batch_members'::regclass,
      'app.send_execution_reservations'::regclass, 'app.sending_address_ownership'::regclass)
      and relrowsecurity),
  4,
  'all four new tables enable row level security');

select ok(
  not exists(
    select 1
    from pg_catalog.unnest(array['app.send_release_batches', 'app.send_release_batch_members',
      'app.send_execution_reservations', 'app.sending_address_ownership']) as target(name)
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_worker']) as caller(name)
    where pg_catalog.has_table_privilege(caller.name, target.name, 'SELECT')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'INSERT')),
  'no runtime role reads or writes the release tables directly');

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array['app.send_release_batches', 'app.send_release_batch_members',
      'app.send_execution_reservations', 'app.sending_address_ownership']) as target(name)
    where pg_catalog.has_table_privilege('provena_backup', target.name, 'SELECT')),
  4,
  'the backup role retains its read on all four');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.release_members(uuid,uuid,uuid[],uuid,text,uuid)', 'EXECUTE')),
  'release is worker-only: no web door exists, because a release is not a Member action');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.settle_pending_enrollments(uuid,text,boolean,jsonb,uuid)', 'EXECUTE')),
  'settlement is worker-only');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_proc where oid in (
    'private.release_members(uuid,uuid,uuid[],uuid,text,uuid)'::regprocedure,
    'private.settle_pending_enrollments(uuid,text,boolean,jsonb,uuid)'::regprocedure)
    and proowner = 'provena_migrator'::regrole and prosecdef
    and proconfig = array['search_path=""']::text[]),
  2,
  'both release doors are migrator-owned empty-path definers');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_proc where oid =
    'private.apply_company_suppression(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)'::regprocedure
    and proowner = 'provena_migrator'::regrole and prosecdef
    and proconfig = array['search_path=""']::text[]),
  1,
  'the live suppression door is the M10 migrator-owned lock-order wrapper');

select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.apply_company_suppression_pre_m10(uuid,uuid,uuid,text,text,text,jsonb,timestamptz,uuid)',
    'EXECUTE'),
  'the deployed pre-M10 suppression body is reachable only through its lock-order wrapper');

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array[
      'project_sending_day_allowance(uuid,jsonb,date,integer,integer,integer,date)',
      'sending_horizon_admission_capacity(uuid,uuid,jsonb,date,integer,integer,integer)'
    ]) as helper(signature)
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_worker', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.' || helper.signature, 'EXECUTE')),
  'horizon planning helpers have no runtime door of their own');

-- ---------------------------------------------------------------------------
-- Fixtures: one Company, two Roles, one mailbox each
-- ---------------------------------------------------------------------------

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.m10(11), pg_temp.m10(1), 'm10-cpl@example.test', 'Synthetic M10 CPL'),
  (pg_temp.m10(12), pg_temp.m10(2), 'm10-other@example.test', 'Other synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.m10(21), 'M10 Company A', 'm10-company-a', 'UTC', pg_temp.m10(11)),
  (pg_temp.m10(22), 'M10 Company B', 'm10-company-b', 'UTC', pg_temp.m10(11));
insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.m10(31), pg_temp.m10(21), 'M10 Role A1', 'active', 'UTC', pg_temp.m10(11)),
  (pg_temp.m10(32), pg_temp.m10(21), 'M10 Role A2', 'active', 'UTC', pg_temp.m10(11)),
  (pg_temp.m10(33), pg_temp.m10(22), 'M10 Role B1', 'active', 'UTC', pg_temp.m10(11));
insert into app.role_brains(id, role_id) values
  (pg_temp.m10(35), pg_temp.m10(31)), (pg_temp.m10(36), pg_temp.m10(32)),
  (pg_temp.m10(37), pg_temp.m10(33));
insert into app.role_brain_versions(id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.m10(38), pg_temp.m10(35), 1, 'human_edit', 1, 'm10-brain-a1', '{}', pg_temp.m10(11)),
  (pg_temp.m10(39), pg_temp.m10(36), 1, 'human_edit', 1, 'm10-brain-a2', '{}', pg_temp.m10(11)),
  (pg_temp.m10(40), pg_temp.m10(37), 1, 'human_edit', 1, 'm10-brain-b1', '{}', pg_temp.m10(11)),
  (pg_temp.m10(938), pg_temp.m10(35), 2, 'human_edit', 1, 'm10-brain-a1-edited', '{}', pg_temp.m10(11));
update app.role_brains set current_version_id = pg_temp.m10(38),
  latest_approved_version_id = pg_temp.m10(38) where id = pg_temp.m10(35);
update app.role_brains set current_version_id = pg_temp.m10(39),
  latest_approved_version_id = pg_temp.m10(39) where id = pg_temp.m10(36);
update app.role_brains set current_version_id = pg_temp.m10(40),
  latest_approved_version_id = pg_temp.m10(40) where id = pg_temp.m10(37);

insert into app.sending_domains(id, company_id, role_id, domain_name, status, ordered_at,
    provisioning_started_at, created_by_member_id) values
  (pg_temp.m10(41), pg_temp.m10(21), pg_temp.m10(31), 'm10-a1.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m10(11)),
  (pg_temp.m10(42), pg_temp.m10(21), pg_temp.m10(32), 'm10-a2.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m10(11)),
  (pg_temp.m10(43), pg_temp.m10(22), pg_temp.m10(33), 'm10-b1.example'::extensions.citext,
    'warming', now() - interval '30 days', now() - interval '29 days', pg_temp.m10(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name, status,
    config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.m10(51), 'instantly', 'global', 'global', 'Synthetic Instantly', 'connected',
    '{}', '{}', now(), pg_temp.m10(11));
insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email, first_name,
    last_name, title, warmup_status, warmup_enabled, warmup_started_at, warmup_health_score,
    provider_connection_id) values
  (pg_temp.m10(61), pg_temp.m10(41), pg_temp.m10(21), 'sam',
    'sam@m10-a1.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true,
    now() - interval '500 hours', 99, pg_temp.m10(51)),
  (pg_temp.m10(62), pg_temp.m10(42), pg_temp.m10(21), 'sam',
    'sam@m10-a2.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true,
    now() - interval '500 hours', 99, pg_temp.m10(51)),
  (pg_temp.m10(63), pg_temp.m10(43), pg_temp.m10(22), 'sam',
    'sam@m10-b1.example'::extensions.citext, 'Sam', 'Fixture', 'Head of Talent', 'ready', true,
    now() - interval '500 hours', 99, pg_temp.m10(51));

\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id, company_id, role_id, created_by_member_id) values
  (pg_temp.m10(71), pg_temp.m10(21), pg_temp.m10(31), pg_temp.m10(11)),
  (pg_temp.m10(72), pg_temp.m10(21), pg_temp.m10(32), pg_temp.m10(11)),
  (pg_temp.m10(73), pg_temp.m10(22), pg_temp.m10(33), pg_temp.m10(11));
insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash) values
  (pg_temp.m10(81), pg_temp.m10(71), pg_temp.m10(21), 1, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('a', 64)),
  (pg_temp.m10(82), pg_temp.m10(72), pg_temp.m10(21), 1, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('b', 64)),
  (pg_temp.m10(83), pg_temp.m10(73), pg_temp.m10(22), 1, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('f', 64)),
  (pg_temp.m10(84), pg_temp.m10(72), pg_temp.m10(21), 2, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('8', 64)),
  (pg_temp.m10(85), pg_temp.m10(73), pg_temp.m10(22), 2, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('7', 64)),
  (pg_temp.m10(86), pg_temp.m10(71), pg_temp.m10(21), 2, 1, pg_temp.m10(11), 'cpl_edited',
    pg_catalog.repeat('6', 64));
insert into app.campaign_steps(campaign_version_id, position, day_offset, subject_template,
    body_template, template_variables_json) values
  (pg_temp.m10(81), 1, 0, 'Synthetic subject', '<p>Synthetic M10 copy.</p>', '[]'),
  (pg_temp.m10(81), 2, 4, null, '<p>Synthetic M10 follow-up.</p>', '[]'),
  (pg_temp.m10(82), 1, 0, 'Synthetic subject', '<p>Synthetic M10 copy.</p>', '[]'),
  (pg_temp.m10(82), 2, 3, null, '<p>Synthetic M10 follow-up.</p>', '[]'),
  (pg_temp.m10(83), 1, 0, 'Synthetic subject', '<p>Synthetic M10 copy.</p>', '[]'),
  (pg_temp.m10(83), 2, 3, null, '<p>Synthetic M10 follow-up.</p>', '[]'),
  (pg_temp.m10(84), 1, 0, 'Synthetic subject', '<p>Fifty-member vector.</p>', '[]'),
  (pg_temp.m10(84), 2, 4, null, '<p>Weekend convergence.</p>', '[]'),
  (pg_temp.m10(85), 1, 0, 'Long-gap subject', '<p>Long-gap opening.</p>', '[]'),
  (pg_temp.m10(85), 2, 8, null, '<p>Long-gap follow-up.</p>', '[]'),
  (pg_temp.m10(86), 1, 0, 'Rotated subject', '<p>Rotated M10 copy.</p>', '[]'),
  (pg_temp.m10(86), 2, 4, null, '<p>Rotated M10 follow-up.</p>', '[]');
update app.campaigns set current_version_id = pg_temp.m10(81),
  client_reviewed_version_id = pg_temp.m10(81), client_reviewed_by_member_id = pg_temp.m10(11),
  client_reviewed_at = now(), status = 'launched', launched_at = now(),
  launched_version_id = pg_temp.m10(81)
where id = pg_temp.m10(71);
update app.campaigns set current_version_id = pg_temp.m10(82),
  client_reviewed_version_id = pg_temp.m10(82), client_reviewed_by_member_id = pg_temp.m10(11),
  client_reviewed_at = now(), status = 'launched', launched_at = now(),
  launched_version_id = pg_temp.m10(82)
where id = pg_temp.m10(72);
update app.campaigns set current_version_id = pg_temp.m10(83),
  client_reviewed_version_id = pg_temp.m10(83), client_reviewed_by_member_id = pg_temp.m10(11),
  client_reviewed_at = now()
where id = pg_temp.m10(73);

-- Today's window brackets the current instant, so the release command stands
-- inside its own stored window rather than depending on the wall clock.
insert into app.mailbox_send_ledger(company_id, sending_inbox_id, policy_day,
    policy_snapshot_json, send_time_zone, window_start_at, window_end_at,
    total_allowance, ramp_day, sent_count)
values
  (pg_temp.m10(21), pg_temp.m10(61), date '2026-09-08', pg_temp.m10_snapshot(),
    'America/Chicago', now() - interval '1 hour', now() + interval '4 hours', 10, 1, 3),
  (pg_temp.m10(21), pg_temp.m10(61), date '2026-09-09', pg_temp.m10_snapshot(),
    'America/Chicago', now() - interval '1 hour', now() + interval '4 hours', 10, 1, null),
  (pg_temp.m10(21), pg_temp.m10(61), date '2026-09-10', pg_temp.m10_snapshot(),
    'America/Chicago', now() - interval '9 hours', now() - interval '2 hours', 10, 1, 0),
  (pg_temp.m10(21), pg_temp.m10(62), date '2026-09-08', pg_temp.m10_snapshot(),
    'America/Chicago', now() - interval '1 hour', now() + interval '4 hours', 10, 1, 0);

-- A live provider campaign carries the provider's own id for it; M9's mapping
-- state check makes `live` unreachable without one.
insert into app.provider_object_mappings(id, provider_connection_id, object_type, internal_type,
    internal_id, external_id, metadata_json, first_seen_at) values
  (pg_temp.m10(93), pg_temp.m10(51), 'campaign', 'provider_campaign', pg_temp.m10(91),
    'ext-campaign-a1', '{}', now()),
  (pg_temp.m10(94), pg_temp.m10(51), 'campaign', 'provider_campaign', pg_temp.m10(92),
    'ext-campaign-a2', '{}', now());

insert into app.provider_campaigns(id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id, launch_state, serialized_version_id,
    serialized_at, desired_generation, desired_state, observed_generation, observed_state)
values
  (pg_temp.m10(91), pg_temp.m10(71), pg_temp.m10(31), pg_temp.m10(21), pg_temp.m10(61),
    pg_temp.m10(51), pg_temp.m10(93), 'live', pg_temp.m10(81), now(), 1, 'active', 1, 'active'),
  (pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(32), pg_temp.m10(21), pg_temp.m10(62),
    pg_temp.m10(51), pg_temp.m10(94), 'live', pg_temp.m10(82), now(), 1, 'active', 1, 'active');

insert into app.provider_campaign_transitions(id, provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json,
    ledger_day, settled_at)
values
  (pg_temp.m10(95), pg_temp.m10(91), pg_temp.m10(71), pg_temp.m10(31), pg_temp.m10(21),
    'authorize_day', 'verify_day', 'done', 1, pg_catalog.repeat('c', 64),
    '{"schemaVersion": 1}'::jsonb, date '2026-09-08', now()),
  (pg_temp.m10(96), pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(32), pg_temp.m10(21),
    'authorize_day', 'verify_day', 'done', 1, pg_catalog.repeat('d', 64),
    '{"schemaVersion": 1}'::jsonb, date '2026-09-08', now());

insert into app.provider_campaign_transitions(id, provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json, settled_at)
values
  (pg_temp.m10(97), pg_temp.m10(91), pg_temp.m10(71), pg_temp.m10(31), pg_temp.m10(21),
    'resume', 'serialise', 'done', 1, pg_catalog.repeat('e', 64),
    '{"schemaVersion": 1}'::jsonb, now()),
  (pg_temp.m10(98), pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(32), pg_temp.m10(21),
    'resume', 'serialise', 'done', 1, pg_catalog.repeat('f', 64),
    '{"schemaVersion": 1}'::jsonb, now());

insert into app.provider_campaign_serializations(
    id, provider_campaign_id, campaign_id, transition_id, source_version_id,
    payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at)
values
  (pg_temp.m10(1001), pg_temp.m10(91), pg_temp.m10(71), pg_temp.m10(97), pg_temp.m10(81),
    pg_catalog.repeat('1', 64), '[]', 1, now(), null),
  (pg_temp.m10(1002), pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(98), pg_temp.m10(82),
    pg_catalog.repeat('2', 64), '[]', 1, now(), now());

update app.provider_campaigns set authorization_state = 'confirmed',
  authorized_ledger_day = date '2026-09-08', authorized_transition_id = pg_temp.m10(95),
  confirmed_daily_limit = 10, confirmed_window_start_at = (
    select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  confirmed_window_end_at = (
    select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  authorization_confirmed_at = now()
where id = pg_temp.m10(91);

-- Eleven synthetic people on Role A1. Slot 6 is suppressed, slot 7 carries an
-- unverified address, slot 8 shares slot 1's address under a different Person,
-- and slots 9-11 carry names OUT-76 refuses.
create temporary table m10_people(slot integer primary key, person_id uuid, candidacy_id uuid,
  contact_id uuid, membership_id uuid) on commit drop;
insert into m10_people
  select n, pg_temp.m10(600 + n), null, pg_temp.m10(700 + n), pg_temp.m10(800 + n)
  from pg_catalog.generate_series(1, 11) as slots(n);
insert into app.people(id, first_name, last_name, full_name)
  select person_id, 'Synthetic', 'Person ' || slot, 'Synthetic Person ' || slot from m10_people;
update app.people as person
set first_name = case fixture.slot
    when 1 then null
    when 9 then ''
    when 10 then 'A'
    when 11 then '...'
  end,
  full_name = case fixture.slot when 1 then 'Ｏｌｉｖｉａ Person 1' when 9 then '...' else person.full_name end
from m10_people as fixture
where fixture.person_id = person.id and fixture.slot in (1, 9, 10, 11);
insert into app.contact_methods(id, person_id, kind, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
  select contact_id, person_id, 'email',
    case when slot = 5 then 'work' else 'personal' end,
    (case when slot = 8 then 'person1@example.test' else 'person' || slot || '@example.test' end)::extensions.citext,
    (case when slot = 8 then 'person1@example.test' else 'person' || slot || '@example.test' end)::extensions.citext,
    (case when slot = 7 then 'unverified' else 'verified' end)::app.contact_verification,
    case when slot = 7 then null else now() end,
    now(), now()
  from m10_people;

update m10_people as fixture set candidacy_id = opened.candidacy_id from (
  select fixture.slot, result.candidacy_id from m10_people as fixture
  cross join lateral private.open_candidacy(pg_temp.m10(31), fixture.person_id, 'system',
    null, null, null, null, 'release_fixture', null, now(), null, null) as result
) as opened where fixture.slot = opened.slot;
select transitioned.outcome from m10_people as fixture
  cross join lateral private.transition_candidate(fixture.candidacy_id, 'cpl_approved', 'member',
    pg_temp.m10(11), null, null, null, 'review_action', null, null, null, now(), null, null, null)
  as transitioned;

-- One real membership on the sibling campaign lets the release boundary prove
-- that foreign and absent requested IDs are both accounted for without leaking
-- which one exists elsewhere.
insert into app.people(id, first_name, last_name, full_name)
values(pg_temp.m10(616), 'Foreign', 'Member', 'Foreign Member');
insert into app.contact_methods(id, person_id, kind, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
values(pg_temp.m10(716), pg_temp.m10(616), 'email', 'personal',
  'foreign@example.test'::extensions.citext, 'foreign@example.test'::extensions.citext,
  'verified', now(), now(), now());
create temporary table m10_foreign(candidacy_id uuid) on commit drop;
insert into m10_foreign
select result.candidacy_id from private.open_candidacy(pg_temp.m10(32), pg_temp.m10(616),
  'system', null, null, null, null, 'release_foreign_fixture', null, now(), null, null) as result;
select transitioned.outcome from m10_foreign
cross join lateral private.transition_candidate(candidacy_id, 'cpl_approved', 'member',
  pg_temp.m10(11), null, null, null, 'review_action', null, null, null, now(), null, null, null)
  as transitioned;
insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
    published_by_member_id, idempotency_key, confirmed_at, request_hash, excluded_json)
values(pg_temp.m10(97), pg_temp.m10(72), pg_temp.m10(82), pg_temp.m10(11),
  'm10-foreign-publish', now(), pg_catalog.repeat('9', 64),
  '{"schemaVersion":1,"excluded":[]}');
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
    candidacy_id, role_id, person_id, status, selected_contact_method_id, published_at)
select pg_temp.m10(816), pg_temp.m10(72), pg_temp.m10(82), pg_temp.m10(97), candidacy_id,
  pg_temp.m10(32), pg_temp.m10(616), 'email_eligible', pg_temp.m10(716), now()
from m10_foreign;
select transitioned.outcome from m10_foreign
cross join lateral private.transition_candidate(candidacy_id, 'published', 'member',
  pg_temp.m10(11), null, null, null, 'campaign_membership', pg_temp.m10(816), null, null,
  now(), null, null, null) as transitioned;

insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id,
    published_by_member_id, idempotency_key, confirmed_at, request_hash, excluded_json)
values (pg_temp.m10(99), pg_temp.m10(71), pg_temp.m10(81), pg_temp.m10(11), 'm10-publish', now(),
  pg_catalog.repeat('e', 64), '{"schemaVersion":1,"excluded":[]}');
insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id,
    candidacy_id, role_id, person_id, status, selected_contact_method_id, published_at)
  select membership_id, pg_temp.m10(71), pg_temp.m10(81), pg_temp.m10(99), candidacy_id,
    pg_temp.m10(31), person_id, 'email_eligible', contact_id,
    now() - (interval '1 minute' * (20 - slot))
  from m10_people;
update app.campaign_memberships as membership
set published_at = now() - interval '30 minutes',
  created_at = case fixture.slot
    when 1 then now() - interval '1 second'
    else now() - interval '2 seconds'
  end
from m10_people as fixture
where fixture.membership_id = membership.id and fixture.slot in (1, 2);
select transitioned.outcome from m10_people as fixture
  cross join lateral private.transition_candidate(fixture.candidacy_id, 'published', 'member',
    pg_temp.m10(11), null, null, null, 'campaign_membership', fixture.membership_id, null, null,
    now(), null, null, null) as transitioned;

-- Slot 6 is suppressed at the Company, which the send-time check must find.
insert into app.company_suppressions(id, company_id, person_id, reason, source_type, is_active,
    created_by_actor_kind, created_by_member_id)
  select pg_temp.m10(98), pg_temp.m10(21), person_id, 'client_dnc', 'cpl_manual', true,
    'member', pg_temp.m10(11)
  from m10_people where slot = 6;

create temporary table m10_results(name text primary key, value jsonb) on commit drop;
grant select, insert, update on m10_results to provena_web, provena_worker;
-- The worker-role blocks below select their selections out of the fixture table.
grant select on m10_people to provena_web, provena_worker;

-- ---------------------------------------------------------------------------
-- Company, Role and lifecycle scope on the frozen batch
-- ---------------------------------------------------------------------------

-- Every batch key below is exercised on INSERT. The batch guard is BEFORE
-- UPDATE OR DELETE precisely so that no guard stands in front of these keys and
-- makes an absent one look enforced.
select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_trigger
    where tgrelid = 'app.send_release_batches'::regclass
      and tgname = 'send_release_batches_immutable'
      and tgtype & 4 = 0),
  1,
  'the batch guard does not fire on INSERT, so the batch composite keys stand alone there');

-- The leak this prevents: Role A1's campaign released through Role A2's mailbox.
-- Both mailboxes belong to Company A, so the Company key is satisfied and only
-- the provider-campaign/mailbox key refuses it.
select throws_ok($$
  insert into app.send_release_batches(company_id, role_id, campaign_id, campaign_version_id,
    provider_campaign_id, sending_inbox_id, ledger_day, run_id, slot_key, request_hash,
    serialization_id, desired_generation, sender_inputs_json, policy_snapshot_json, frozen_member_count,
    excluded_json, correlation_id)
  values ('46000000-0000-4000-8000-000000000021', '46000000-0000-4000-8000-000000000031',
    '46000000-0000-4000-8000-000000000071', '46000000-0000-4000-8000-000000000081',
    '46000000-0000-4000-8000-000000000091', '46000000-0000-4000-8000-000000000062',
    date '2026-09-08', '46000000-0000-4000-8000-000000000501', 'slot-a',
    repeat('f', 64), '46000000-0000-4000-8000-000000001001', 1, '{}',
    pg_temp.m10_snapshot(), 1,
    '{"schemaVersion":1,"excluded":[]}',
    '46000000-0000-4000-8000-000000000502')
$$, '23503', null,
  'a batch cannot be released through a sibling Role''s mailbox in the same Company');

select throws_ok($$
  insert into app.send_release_batches(company_id, role_id, campaign_id, campaign_version_id,
    provider_campaign_id, sending_inbox_id, ledger_day, run_id, slot_key, request_hash,
    serialization_id, desired_generation, sender_inputs_json, policy_snapshot_json, frozen_member_count,
    excluded_json, correlation_id)
  values ('46000000-0000-4000-8000-000000000021', '46000000-0000-4000-8000-000000000031',
    '46000000-0000-4000-8000-000000000071', '46000000-0000-4000-8000-000000000081',
    '46000000-0000-4000-8000-000000000091', '46000000-0000-4000-8000-000000000061',
    date '2026-09-11', '46000000-0000-4000-8000-000000000503', 'slot-a',
    repeat('f', 64), '46000000-0000-4000-8000-000000001001', 1, '{}',
    pg_temp.m10_snapshot(), 1,
    '{"schemaVersion":1,"excluded":[]}',
    '46000000-0000-4000-8000-000000000504')
$$, '23503', null,
  'a batch cannot debit a policy day the ledger never measured');

-- ---------------------------------------------------------------------------
-- Address ownership is total across terminal history
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.pg_index as index_row
    where index_row.indrelid = 'app.sending_address_ownership'::regclass
      and index_row.indisunique
      and index_row.indpred is null
      and index_row.indkey::text = (
        select pg_catalog.string_agg(attribute.attnum::text, ' ' order by ordinality)
        from pg_catalog.unnest(array['sending_inbox_id', 'normalized_email'])
          with ordinality as wanted(name, ordinality)
        join pg_catalog.pg_attribute as attribute
          on attribute.attrelid = 'app.sending_address_ownership'::regclass
            and attribute.attname = wanted.name)),
  0,
  'ownership history no longer conflates immutable claims with the current-owner key');

select ok(
  private.normalize_email('Person1+tag@Example.Test') = 'person1@example.test',
  'the shared normalizer is what ownership compares, including subaddress stripping');

select throws_ok($$
  insert into app.sending_address_ownership(sending_inbox_id, company_id, normalized_email,
    person_id, provider_campaign_id, sequence_enrollment_id)
  values ('46000000-0000-4000-8000-000000000061', '46000000-0000-4000-8000-000000000021',
    'Person1@Example.Test', '46000000-0000-4000-8000-000000000601',
    '46000000-0000-4000-8000-000000000091', '46000000-0000-4000-8000-000000000601')
$$, '23514', null,
  'an address that is not already in normal form is refused, so ownership compares one spelling');

-- ---------------------------------------------------------------------------
-- Evidence vocabularies stay apart
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_constraint
    where conrelid = 'app.send_release_batch_members'::regclass
      and conname = 'send_release_batch_members_refusal_evidence_check'),
  1,
  'a refusal requires per-item response evidence by constraint, not by convention');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_constraint
    where conrelid = 'app.send_execution_reservations'::regclass
      and conname = 'send_execution_reservations_state_check'
      and pg_catalog.pg_get_constraintdef(oid) like '%scheduled%'),
  1,
  'the reservation state vocabulary is its own closed set and not the provider-outcome one');

-- ---------------------------------------------------------------------------
-- Release: refusals before any write
-- ---------------------------------------------------------------------------

set local role provena_worker;

insert into m10_results(name, value)
select 'invalid', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91), array[]::uuid[], pg_temp.m10(511), 'slot-1',
  pg_temp.m10(512)) as result;

insert into m10_results(name, value)
select 'wrong_mailbox', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(62), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(513), 'slot-1',
  pg_temp.m10(514)) as result;

set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'invalid'), 'invalid_request',
  'an empty selection is refused as an invalid request');
select is((select value #>> '{}' from m10_results where name = 'wrong_mailbox'), 'not_found',
  'a provider campaign that does not serve the named mailbox is not found');

-- An unauthorized day. The campaign on mailbox 62 has no confirmed
-- authorization at all, which must read as blocked rather than as permission.
set local role provena_worker;
insert into m10_results(name, value)
select 'unauthorized', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(62), pg_temp.m10(92),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(515), 'slot-1',
  pg_temp.m10(516)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'unauthorized'), 'day_not_authorized',
  'a provider campaign with no confirmed day authorization refuses release');

-- A superseded control generation. The authorization stands but the campaign has
-- moved on, which is exactly the stale-control case the day protocol exists for.
update app.provider_campaigns set desired_generation = 2 where id = pg_temp.m10(91);
set local role provena_worker;
insert into m10_results(name, value)
select 'stale_generation', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(517), 'slot-1',
  pg_temp.m10(518)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'stale_generation'),
  'day_not_authorized',
  'an authorization from a superseded generation does not authorize today');
update app.provider_campaigns set desired_generation = 1 where id = pg_temp.m10(91);

-- An unmeasured day is not a zero day.
update app.provider_campaigns set authorized_ledger_day = date '2026-09-09',
  confirmed_window_start_at = (select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-09'),
  confirmed_window_end_at = (select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-09')
where id = pg_temp.m10(91);
set local role provena_worker;
insert into m10_results(name, value)
select 'unmeasured', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(519), 'slot-1',
  pg_temp.m10(520)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'unmeasured'),
  'day_evidence_incomplete',
  'a day whose sends are unmeasured blocks release rather than reading as zero spent');

-- A closed window. The day is measured and within allowance; only the clock is
-- outside it.
update app.provider_campaigns set authorized_ledger_day = date '2026-09-10',
  confirmed_window_start_at = (select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-10'),
  confirmed_window_end_at = (select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-10')
where id = pg_temp.m10(91);
set local role provena_worker;
insert into m10_results(name, value)
select 'expired', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(521), 'slot-1',
  pg_temp.m10(522)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'expired'), 'outside_window',
  'authorization expires with its window: a closed window refuses release');

-- A halted mailbox is never released to, whatever the day says.
update app.provider_campaigns set authorized_ledger_day = date '2026-09-08',
  confirmed_window_start_at = (select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  confirmed_window_end_at = (select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08')
where id = pg_temp.m10(91);
update app.sending_inboxes set halted_at = now(), halt_reason = 'bounce_rate'
where id = pg_temp.m10(61);
set local role provena_worker;
insert into m10_results(name, value)
select 'halted', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(523), 'slot-1',
  pg_temp.m10(524)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'halted'),
  'mailbox_not_releasable',
  'a halted mailbox receives no release even on an authorized day');
update app.sending_inboxes set halted_at = null, halt_reason = null where id = pg_temp.m10(61);

-- A paused campaign is not live.
update app.campaigns set status = 'paused' where id = pg_temp.m10(71);
set local role provena_worker;
insert into m10_results(name, value)
select 'paused', pg_catalog.to_jsonb(result.outcome) from private.release_members(
  pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 1), pg_temp.m10(525), 'slot-1',
  pg_temp.m10(526)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'paused'), 'campaign_not_live',
  'a paused campaign releases nothing');
update app.campaigns set status = 'launched' where id = pg_temp.m10(71);

select is(
  (select pg_catalog.count(*)::integer from app.send_release_batches
    where campaign_id = pg_temp.m10(71)),
  0,
  'not one refusal wrote a batch');

-- ---------------------------------------------------------------------------
-- Release: the frozen decision
-- ---------------------------------------------------------------------------

select throws_ok($$
  update app.campaigns
  set status = 'launched', launched_at = pg_catalog.clock_timestamp(),
    launched_version_id = '46000000-0000-4000-8000-000000000083'
  where id = '46000000-0000-4000-8000-000000000073';
  set constraints all immediate
$$, '23514', 'A launched campaign requires at least one provider campaign.',
  'a launch with no provider campaign target rolls its transaction back');

select is((select status::text from app.campaigns where id = pg_temp.m10(73)), 'draft',
  'the zero-provider invariant leaves local campaign state unchanged');

select is(private.normalize_sending_recipient_first_name('  Ｏｌｉｖｉａ  '), 'Olivia',
  'the SQL release policy applies the domain normalizer''s NFKC and whitespace rules');

select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array['', 'A', '.', '42', '{first_name}', 'A' || pg_catalog.chr(8203) || 'B'])
      as candidate(value)
    where private.normalize_sending_recipient_first_name(candidate.value) is null),
  6,
  'the SQL release policy rejects empty, one-character, punctuation-only, non-letter, token and format-control names');

update app.campaign_memberships as membership
set published_at = now() - interval '2 hours'
from m10_people as fixture
where fixture.membership_id = membership.id and fixture.slot in (9, 10, 11);

select is(
  (select pg_catalog.array_agg(listed.campaign_membership_id order by listed.ordinal)
    from (
      select row_number() over () as ordinal, releasable.campaign_membership_id
      from private.list_releasable_members(pg_temp.m10(91), 2) as releasable
    ) as listed),
  array[(select membership_id from m10_people where slot = 2),
        (select membership_id from m10_people where slot = 1)],
  'equal publication times are ordered by durable membership creation time before UUID');

set local role provena_worker;
insert into m10_results(name, value)
select 'serialization_missing', pg_catalog.to_jsonb(result.outcome)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array[(select membership_id from m10_people where slot = 1)], pg_temp.m10(529),
  'serialization-missing', pg_temp.m10(530)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'serialization_missing'),
  'copy_not_serialized',
  'a projected version without an acknowledged pinned serialization cannot release');
update app.provider_campaign_serializations set acknowledged_at = now()
where id = pg_temp.m10(1001);

-- An ordinary Resume may prepare copy after configure-day confirmed the same
-- payload. Exercise the real release command, preserving the historical row.
insert into app.provider_campaign_serializations(
 id,provider_campaign_id,campaign_id,transition_id,source_version_id,
 payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at)
select pg_temp.m10(1003),provider_campaign_id,campaign_id,pg_temp.m10(95),source_version_id,
 payload_hash,step_mapping_json,desired_generation,requested_at+interval '1 second',null
from app.provider_campaign_serializations where id=pg_temp.m10(1001);

-- Only this disposable test disables the immutable trigger to vary the fixture.
alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set payload_hash=repeat('9',64) where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;
select is((select outcome from private.release_members(pg_temp.m10(61),pg_temp.m10(91),
 array[(select membership_id from m10_people where slot=1)],pg_temp.m10(1030),'different-copy',pg_temp.m10(1031))),
 'copy_not_serialized','a newer different payload cannot reuse an older acknowledgment');
alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set payload_hash=repeat('1',64) where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;

alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set pinned_source_json='{"different":true}'::jsonb where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;
select is((select outcome from private.release_members(pg_temp.m10(61),pg_temp.m10(91),
 array[(select membership_id from m10_people where slot=1)],pg_temp.m10(1032),'different-source',pg_temp.m10(1033))),
 'copy_not_serialized','matching payload alone cannot reuse different pinned source evidence');
alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set pinned_source_json=null where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;

alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set desired_generation=2 where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;
select is((select outcome from private.release_members(pg_temp.m10(61),pg_temp.m10(91),
 array[(select membership_id from m10_people where slot=1)],pg_temp.m10(1034),'different-generation',pg_temp.m10(1035))),
 'copy_not_serialized','an acknowledgment cannot cross the latest preparation generation');
alter table app.provider_campaign_serializations disable trigger user;
update app.provider_campaign_serializations set desired_generation=1 where id=pg_temp.m10(1003);
alter table app.provider_campaign_serializations enable trigger user;
-- An intervening acknowledgment of different copy invalidates older matching
-- evidence even if the newest unacknowledged preparation matches that history.
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
 company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at)
select pg_temp.m10(1036),provider_campaign_id,campaign_id,role_id,company_id,
 kind,step,state,desired_generation,repeat('8',64),inputs_json,settled_at
from app.provider_campaign_transitions where id=pg_temp.m10(97);
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
 transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at)
select pg_temp.m10(1037),provider_campaign_id,campaign_id,pg_temp.m10(1036),source_version_id,
 repeat('8',64),step_mapping_json,desired_generation,requested_at+interval '0.5 seconds',now()+interval '0.5 seconds'
from app.provider_campaign_serializations where id=pg_temp.m10(1001);
select is((select outcome from private.release_members(pg_temp.m10(61),pg_temp.m10(91),
 array[(select membership_id from m10_people where slot=1)],pg_temp.m10(1038),'superseded-copy',pg_temp.m10(1039))),
 'copy_not_serialized','superseded matching evidence cannot override a newer different acknowledgment');
alter table app.provider_campaign_serializations disable trigger user;
delete from app.provider_campaign_serializations where id=pg_temp.m10(1037);
alter table app.provider_campaign_serializations enable trigger user;
-- Leave the identical unacknowledged preparation in place for the successful
-- release and exact acknowledged-serialization pin assertions below.

set local role provena_worker;
insert into m10_results(name, value)
select 'mixed_ids', pg_catalog.jsonb_build_object(
  'outcome', result.outcome, 'excluded', result.excluded_json)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array[(select membership_id from m10_people where slot = 1), pg_temp.m10(816),
    pg_temp.m10(899)], pg_temp.m10(1021), 'mixed-ids', pg_temp.m10(1022)) as result;
set local role provena_migrator;
select is((select value ->> 'outcome' from m10_results where name = 'mixed_ids'),
  'invalid_request', 'mixed target, foreign and missing membership IDs are refused explicitly');
select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'mixed_ids')) as item
    where item.value ->> 'reason' = 'membership_not_found'),
  2, 'foreign and missing membership IDs receive the same non-disclosing exclusion accounting');

set local role provena_worker;
insert into m10_results(name, value)
select 'release', pg_catalog.jsonb_build_object('outcome', result.outcome,
  'batchId', result.batch_id, 'count', result.released_count,
  'excluded', result.excluded_json, 'day', result.ledger_day)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people order by slot), pg_temp.m10(531), 'slot-1',
  pg_temp.m10(532)) as result;
set local role provena_migrator;

select is((select value ->> 'outcome' from m10_results where name = 'release'), 'released',
  'a fully authorized release on an open, measured day is released');

-- Allowance 10, three already sent, no outstanding obligations: seven slots.
-- Eight members were requested; slots 5, 6, 7 and 8 are excluded, leaving four.
select is((select (value ->> 'count')::integer from m10_results where name = 'release'), 4,
  'exactly the eligible members within the day''s remaining room are admitted');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'release')) as excluded
    where excluded.value ->> 'reason' = 'suppressed'),
  1,
  'the suppressed person is excluded by the send-time check');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'release')) as excluded
    where excluded.value ->> 'reason' = 'contact_ineligible'),
  2,
  'a work address and an unverified address are both refused a release');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'release')) as excluded
    where excluded.value ->> 'reason' = 'address_conflict'),
  1,
  'a second Person carrying an address already claimed in this same request is held, not released');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'release')) as excluded
    where excluded.value ->> 'reason' = 'first_name_unusable'),
  3,
  'empty, one-character and punctuation-only first names stay queued and are not released');

select is(
  (select status::text from app.campaign_memberships as membership
    join m10_people as fixture on fixture.membership_id = membership.id
    where fixture.slot = 6),
  'blocked',
  'the suppressed member is blocked rather than left queued');

select is(
  (select blocked_reason from app.campaign_memberships as membership
    join m10_people as fixture on fixture.membership_id = membership.id
    where fixture.slot = 6),
  'send_check_blocked',
  'and the reason names the send-time check, not the suppression command');

select is(
  (select pg_catalog.count(*)::integer from app.campaign_memberships as membership
    join m10_people as fixture on fixture.membership_id = membership.id
    where membership.status = 'enrolled'),
  4,
  'exactly the admitted members move to enrolled');

select is(
  (select pg_catalog.count(*)::integer from app.sequence_enrollments
    where sending_inbox_id = pg_temp.m10(61) and status = 'pending'),
  4,
  'every admitted member has a pending enrollment on the mailbox it was released through');

select is(
  (select pg_catalog.count(*)::integer from app.sending_address_ownership
    where sending_inbox_id = pg_temp.m10(61)),
  4,
  'each released address is owned on that mailbox from the moment of release, not from acceptance');

select is(
  (select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  4,
  'the day is debited by exactly the frozen member count');

select is(
  (select pg_catalog.count(*)::integer from app.contact_safety_checks
    where phase = 'send' and role_id = pg_temp.m10(31)),
  11,
  'a send-phase safety row is written for every member checked, not only those released');

select is(
  (select serialization_id from app.send_release_batches
    where id = (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  pg_temp.m10(1001),
  'the release batch pins the exact acknowledged campaign serialization');

select is(
  (select frozen_first_name from app.send_release_batch_members as batch_member
    join m10_people as fixture on fixture.membership_id = batch_member.campaign_membership_id
    where fixture.slot = 1),
  'Olivia',
  'the provider payload freezes the canonical normalized first name');

select is(
  (select frozen_member_count from app.send_release_batches
    where id = (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  4,
  'the batch freezes the count it decided rather than leaving it to a later projection');

select is(
  (select pg_catalog.count(*)::integer from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = (select (value ->> 'batchId')::uuid
      from m10_results where name = 'release')
      and batch_member.outcome <> 'not_observed'),
  0,
  'nothing is observed at release: the add liability is retained until evidence arrives');

-- PRO-150. No dispatcher claims a release event and no worker claims the control
-- lane yet, so appending either would accumulate silently.
select is(
  (select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_type = 'send_release_batch'),
  0,
  'release appends no outbox row for an event no dispatcher registers');

select is(
  (select pg_catalog.count(*)::integer from app.provider_campaign_control_requests as request
    where request.provider_campaign_id in (pg_temp.m10(91), pg_temp.m10(92))),
  0,
  'release enqueues no control request either: that handoff lands with the worker that claims it');

-- ---------------------------------------------------------------------------
-- Replay spends nothing
-- ---------------------------------------------------------------------------

set local role provena_worker;
insert into m10_results(name, value)
select 'replay', pg_catalog.jsonb_build_object('outcome', result.outcome,
  'batchId', result.batch_id, 'count', result.released_count)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people order by slot), pg_temp.m10(531), 'slot-1',
  pg_temp.m10(533)) as result;

insert into m10_results(name, value)
select 'replay_changed', pg_catalog.to_jsonb(result.outcome)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot < 4), pg_temp.m10(531), 'slot-1',
  pg_temp.m10(534)) as result;
set local role provena_migrator;

select is((select value ->> 'outcome' from m10_results where name = 'replay'), 'replayed',
  'the same mailbox, run and slot replays rather than releasing again');

select is(
  (select value ->> 'batchId' from m10_results where name = 'replay'),
  (select value ->> 'batchId' from m10_results where name = 'release'),
  'the replay returns the original batch, whose members have already left the queue');

select is((select (value ->> 'count')::integer from m10_results where name = 'replay'), 4,
  'and its original frozen count, read from the batch rather than re-derived');

select is((select value #>> '{}' from m10_results where name = 'replay_changed'),
  'request_conflict',
  'the same key under a changed selection is a conflict, never a second release');

select is(
  (select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  4,
  'no replay spent new capacity');

select is((select pg_catalog.count(*)::integer from app.send_release_batches
  where campaign_id = pg_temp.m10(71)), 1,
  'and no replay wrote a second batch');

-- ---------------------------------------------------------------------------
-- Capacity counts what is already outstanding
-- ---------------------------------------------------------------------------

-- Allowance 10, three sent, four released and unresolved: three slots remain,
-- and only three of the four remaining queued members can be admitted. If the
-- first release's members were forgotten, this would admit four.
update app.campaign_memberships as membership set status = 'email_eligible',
  blocked_reason = null
from m10_people as fixture
where fixture.membership_id = membership.id and fixture.slot in (5, 6, 7, 8);
update app.contact_methods as contact set classification = 'personal',
  verification_status = 'verified', verified_at = now()
from m10_people as fixture where fixture.contact_id = contact.id and fixture.slot in (5, 7);
update app.company_suppressions set is_active = false, revoked_at = now(),
  revoked_by_member_id = pg_temp.m10(11) where id = pg_temp.m10(98);
update app.contact_methods as contact
set value = 'person8@example.test'::extensions.citext,
  normalized_value = 'person8@example.test'::extensions.citext
from m10_people as fixture where fixture.contact_id = contact.id and fixture.slot = 8;

set local role provena_worker;
insert into m10_results(name, value)
select 'second', pg_catalog.jsonb_build_object('outcome', result.outcome,
  'batchId', result.batch_id, 'count', result.released_count, 'excluded', result.excluded_json)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot in (5, 6, 7, 8) order by slot),
  pg_temp.m10(541), 'slot-2', pg_temp.m10(542)) as result;
set local role provena_migrator;

select is((select (value ->> 'count')::integer from m10_results where name = 'second'), 3,
  'the second slot sees the first slot''s unresolved adds as outstanding obligations');

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(
    (select value -> 'excluded' -> 'excluded' from m10_results where name = 'second')) as excluded
    where excluded.value ->> 'reason' = 'deferred_no_capacity'),
  1,
  'the member beyond the day''s room is deferred, not excluded as ineligible');

select is(
  (select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  7,
  'the day''s debit accumulates across slots');

set local role provena_worker;
insert into m10_results(name, value)
select 'exhausted', pg_catalog.to_jsonb(result.outcome)
from private.release_members(pg_temp.m10(61), pg_temp.m10(91),
  array(select membership_id from m10_people where slot = 8), pg_temp.m10(551), 'slot-3',
  pg_temp.m10(552)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'exhausted'), 'no_capacity',
  'once sends plus outstanding obligations reach the allowance, the day admits nothing more');

-- A terminal failed batch cannot be revived by late acceptance evidence. The
-- selected row is otherwise a complete, matching provider identity.
create temporary table m10_failed_settlement_target(
  enrollment_id uuid, candidacy_id uuid, normalized_email text) on commit drop;
insert into m10_failed_settlement_target
select member.sequence_enrollment_id, member.candidacy_id, member.normalized_email
from app.send_release_batch_members as member
where member.release_batch_id = (
  select (value ->> 'batchId')::uuid from m10_results where name = 'second')
order by member.sequence_enrollment_id
limit 1;
grant select on m10_failed_settlement_target to provena_worker;
update app.send_release_batches
set state = 'failed', failure_code = 'provider_unavailable', settled_at = now()
where id = (select (value ->> 'batchId')::uuid from m10_results where name = 'second');

set local role provena_worker;
insert into m10_results(name, value)
select 'failed_batch_settlement', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'second'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_failed_settlement_target),
    'outcome', 'accepted', 'providerLeadId', 'late-failed-lead',
    'connectionId', pg_temp.m10(51), 'providerCampaignId', pg_temp.m10(91),
    'sendingInboxId', pg_temp.m10(61),
    'normalizedEmail', (select normalized_email from m10_failed_settlement_target))),
  pg_temp.m10(553)) as result;
set local role provena_migrator;

select is((select value #>> '{}' from m10_results where name = 'failed_batch_settlement'),
  'already_settled', 'a terminal failed batch refuses matching late acceptance evidence');
select is((select state from app.send_release_batches
    where id = (select (value ->> 'batchId')::uuid from m10_results where name = 'second')),
  'failed', 'late evidence leaves the terminal batch failed');
select is((select outcome from app.send_release_batch_members
    where sequence_enrollment_id = (select enrollment_id from m10_failed_settlement_target)),
  'not_observed', 'late evidence does not accept a failed batch member');
select is((select status::text from app.sequence_enrollments
    where id = (select enrollment_id from m10_failed_settlement_target)),
  'pending', 'late evidence does not activate the pending enrollment');
select is((select pg_catalog.count(*)::integer from app.sequence_step_executions
    where sequence_enrollment_id = (select enrollment_id from m10_failed_settlement_target)),
  0, 'late evidence creates no planned executions');
select is((select pg_catalog.count(*)::integer from app.send_execution_reservations
    where sequence_enrollment_id = (select enrollment_id from m10_failed_settlement_target)),
  0, 'late evidence creates no execution reservations');
select is((select current_pipeline_state::text from app.candidacies
    where id = (select candidacy_id from m10_failed_settlement_target)),
  'published', 'late evidence does not transition the candidacy into sequence');

-- ---------------------------------------------------------------------------
-- The mailbox is immutable, and the keys behind the guard still hold
-- ---------------------------------------------------------------------------

select throws_ok($$
  update app.sequence_enrollments set sending_inbox_id = '46000000-0000-4000-8000-000000000062'
  where sending_inbox_id = '46000000-0000-4000-8000-000000000061'
$$, '23514', null,
  'I7: an enrollment''s mailbox cannot be changed; reassign creates a successor');

-- The guard is BEFORE UPDATE, so it shadows the composite keys on update. Each
-- is isolated by suspending it, because a backstop nothing exercises is
-- indistinguishable from one that is missing.
alter table app.sequence_enrollments disable trigger sequence_enrollments_immutable;

select throws_ok($$
  update app.sequence_enrollments set sending_inbox_id = '46000000-0000-4000-8000-000000000063'
  where sending_inbox_id = '46000000-0000-4000-8000-000000000061'
$$, '23503', null,
  'with the guard suspended, the mailbox/Company key still refuses another Company''s mailbox');

select throws_ok($$
  update app.sequence_enrollments set sending_inbox_id = '46000000-0000-4000-8000-000000000062'
  where sending_inbox_id = '46000000-0000-4000-8000-000000000061'
$$, '23503', null,
  'and the batch/mailbox key still refuses a mailbox the releasing batch did not name');

alter table app.sequence_enrollments enable trigger sequence_enrollments_immutable;

select is(
  (select pg_catalog.count(*)::integer from pg_catalog.pg_trigger
    where tgrelid = 'app.sequence_enrollments'::regclass
      and tgname = 'sequence_enrollments_immutable' and tgenabled = 'O'),
  1,
  'the enrollment guard is enabled again, so no later assertion runs without it');

select throws_ok($$
  update app.sending_address_ownership
  set provider_campaign_id = '46000000-0000-4000-8000-000000000092'
  where id = (select id from app.sending_address_ownership
    where sending_inbox_id = '46000000-0000-4000-8000-000000000061'
    order by id limit 1)
$$, '23514', 'Mailbox address ownership is never transferred; a conflict is an operator decision.',
  'address ownership cannot be repointed to another provider campaign');

-- ---------------------------------------------------------------------------
-- Settlement
-- ---------------------------------------------------------------------------

create temporary table m10_settle(slot integer primary key, enrollment_id uuid) on commit drop;
insert into m10_settle
  select fixture.slot, enrollment.id
  from app.sequence_enrollments as enrollment
  join m10_people as fixture on fixture.membership_id = enrollment.campaign_membership_id
  where fixture.slot in (1, 2, 3);
grant select on m10_settle to provena_web, provena_worker;

-- A listing can confirm what it contains but can never refuse what it omits.
set local role provena_worker;
insert into m10_results(name, value)
select 'listing_refusal', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'complete_listing', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_settle where slot = 1),
    'outcome', 'definitely_refused', 'refusalCode', 'lead_rejected')),
  pg_temp.m10(561)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'listing_refusal'),
  'pending_evidence',
  'absence-shaped evidence cannot refuse a member however complete the listing claims to be');

-- Acceptance requires the identity to agree on every axis.
set local role provena_worker;
insert into m10_results(name, value)
select 'wrong_inbox', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_settle where slot = 1),
    'outcome', 'accepted', 'providerLeadId', 'lead-1',
    'connectionId', pg_temp.m10(51), 'providerCampaignId', pg_temp.m10(91),
    'sendingInboxId', pg_temp.m10(62), 'normalizedEmail', 'person1@example.test')),
  pg_temp.m10(562)) as result;
set local role provena_migrator;
select is((select value #>> '{}' from m10_results where name = 'wrong_inbox'), 'pending_evidence',
  'a provider row agreeing on the address but not the mailbox is a different lead');

set local role provena_worker;
insert into m10_results(name, value)
select 'accepted', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_settle where slot = 1),
    'outcome', 'accepted', 'providerLeadId', 'lead-1',
    'connectionId', pg_temp.m10(51), 'providerCampaignId', pg_temp.m10(91),
    'sendingInboxId', pg_temp.m10(61), 'normalizedEmail', 'person1@example.test')),
  pg_temp.m10(563)) as result;
set local role provena_migrator;

select is((select value #>> '{}' from m10_results where name = 'accepted'), 'accepted',
  'an identity agreeing on connection, campaign, mailbox and address settles as accepted');

select is(
  (select status::text from app.sequence_enrollments
    where id = (select enrollment_id from m10_settle where slot = 1)),
  'active',
  'acceptance moves the enrollment out of pending');

select is(
  (select current_pipeline_state::text from app.candidacies as candidacy
    join m10_people as fixture on fixture.candidacy_id = candidacy.id where fixture.slot = 1),
  'in_sequence',
  'and carries the candidacy from published to in_sequence through the shared transition');

select is(
  (select provider_lead_id from app.sending_address_ownership
    where sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)),
  'lead-1',
  'the provider lead association is recorded against the address that owns it');

select ok(
  exists(
    select 1 from app.sequence_enrollments as enrollment
    join app.provider_object_mappings as mapping on mapping.id = enrollment.provider_mapping_id
    where enrollment.id = (select enrollment_id from m10_settle where slot = 1)
      and mapping.internal_type = 'sequence_enrollment'
      and mapping.internal_id = enrollment.id
      and mapping.object_type = 'lead'
      and mapping.external_id = 'lead-1'),
  'acceptance atomically records the provider lead mapping on the enrollment');

select is(
  (select pg_catalog.count(*)::integer from app.sequence_step_executions
    where sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)),
  2,
  'acceptance creates one planned execution for every step in the pinned version');

select is(
  (select pg_catalog.count(*)::integer from app.send_execution_reservations
    where sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)
      and ledger_day = date '2026-09-08' and consumed_at is null),
  1,
  'acceptance reserves the day-zero execution in the authorized ledger day');

select is(
  (select pg_catalog.count(*)::integer from app.send_execution_reservations
    where sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)
      and superseded_at is null),
  2,
  'acceptance atomically reserves every execution in the pinned sequence horizon');

select is(
  (select reservation.ledger_day from app.send_execution_reservations as reservation
    join app.sequence_step_executions as execution
      on execution.id = reservation.sequence_step_execution_id
    join app.campaign_steps as step on step.id = execution.campaign_step_id
    where reservation.sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)
      and step.day_offset = 4),
  date '2026-09-14',
  'a Saturday follow-up moves to the next policy window on Monday');

set local role provena_worker;
insert into m10_results(name, value)
select 'resettle', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_settle where slot = 1),
    'outcome', 'definitely_refused', 'refusalCode', 'lead_rejected')),
  pg_temp.m10(564)) as result;

insert into m10_results(name, value)
select 'unknown_item', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', pg_temp.m10(599), 'outcome', 'accepted')),
  pg_temp.m10(565)) as result;

insert into m10_results(name, value)
select 'refused', pg_catalog.to_jsonb(result.outcome)
from private.settle_pending_enrollments(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release'),
  'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_settle where slot = 2),
    'outcome', 'definitely_refused', 'refusalCode', 'lead_rejected')),
  pg_temp.m10(566)) as result;
set local role provena_migrator;

select is((select value #>> '{}' from m10_results where name = 'resettle'), 'already_settled',
  'a settled outcome is terminal and a later contradiction does not overwrite it');

select is((select value #>> '{}' from m10_results where name = 'unknown_item'), 'not_found',
  'evidence about a member this batch never froze is not found rather than an error');

select is((select value #>> '{}' from m10_results where name = 'refused'), 'definitely_refused',
  'per-item response evidence does refuse a member');

select is(
  (select blocked_reason from app.campaign_memberships as membership
    join m10_people as fixture on fixture.membership_id = membership.id where fixture.slot = 2),
  'lead_rejected',
  'a definite refusal writes the membership reason the closed list already carries');

select is(
  (select state from app.send_release_batches
    where id = (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'partially_settled',
  'a batch with members still unobserved is partly settled, never settled');

select is(
  (select pg_catalog.count(*)::integer from app.send_release_batch_members
    where outcome = 'not_observed'
      and release_batch_id = (select (value ->> 'batchId')::uuid
        from m10_results where name = 'release')),
  2,
  'and the members it did not mention keep their add liability');

-- ---------------------------------------------------------------------------
-- The worker handoff
-- ---------------------------------------------------------------------------

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array[
      'list_unfinished_release_batches(integer)',
      'load_release_batch_payload(uuid)',
      'list_releasable_members(uuid,integer)',
      'recheck_release_before_send(uuid)']) as door(signature)
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.' || door.signature, 'EXECUTE')),
  'every handoff door is worker-only: a release slot opens with nobody watching');

-- The recovery scan must find a batch the provider has never heard of. That is
-- the whole point of writing durable intent before the call.
select is(
  (select pg_catalog.count(*)::integer from private.list_unfinished_release_batches(50)
    where release_batch_id = (select (value ->> 'batchId')::uuid
      from m10_results where name = 'release')),
  1,
  'a partly settled batch is still discoverable for recovery');

select is(
  (select unsettled_count from private.list_unfinished_release_batches(50)
    where release_batch_id = (select (value ->> 'batchId')::uuid
      from m10_results where name = 'release')),
  2,
  'and reports how many of its members still carry an add liability');

select is(
  (select pg_catalog.count(*)::integer from private.load_release_batch_payload(
    (select (value ->> 'batchId')::uuid from m10_results where name = 'release'))),
  4,
  'the frozen payload returns one row per member the batch froze');

-- The payload must be the frozen inputs, not the live rows. Renaming the Person
-- and reclassifying the contact after release changes neither.
update app.people set first_name = 'Renamed', last_name = 'Afterwards'
where id = (select person_id from m10_people where slot = 3);
select is(
  (select frozen_first_name from private.load_release_batch_payload(
    (select (value ->> 'batchId')::uuid from m10_results where name = 'release')) as payload
    where payload.person_id = (select person_id from m10_people where slot = 3)),
  'Synthetic',
  'the payload reads what release pinned, not what the Person row says now');

select is(
  (select pg_catalog.count(distinct sending_inbox_id)::integer
    from private.load_release_batch_payload(
      (select (value ->> 'batchId')::uuid from m10_results where name = 'release'))),
  1,
  'and every member of one batch carries the one mailbox it was released through');

select throws_ok(
  pg_catalog.format(
    'update app.send_release_batches set desired_generation = 2 where id = %L',
    (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  '23514',
  'A release batch''s frozen decision is immutable.',
  'the provider generation frozen into a release batch cannot be rewritten');

update app.provider_campaigns set desired_generation = 4 where id = pg_temp.m10(91);
select is(
  (select distinct desired_generation from private.load_release_batch_payload(
    (select (value ->> 'batchId')::uuid from m10_results where name = 'release'))),
  1::bigint,
  'the payload carries the generation frozen at release rather than a later provider generation');
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'day_not_authorized',
  'a provider generation advanced after admission cannot push the stale batch');
update app.provider_campaigns set desired_generation = 1 where id = pg_temp.m10(91);

-- The demand read must not re-offer a member who already holds an enrollment,
-- or the next slot releases the same person twice.
select is(
  (select pg_catalog.count(*)::integer from private.list_releasable_members(
    pg_temp.m10(91), 500) as releasable
    where exists (
      select 1 from app.sequence_enrollments as enrollment
      where enrollment.campaign_membership_id = releasable.campaign_membership_id
        and enrollment.status in ('pending', 'active', 'stopping', 'paused'))),
  0,
  'nobody holding a live enrollment is offered again, which is what would release one person twice');

select is(
  (select pg_catalog.count(*)::integer from private.list_releasable_members(
    pg_temp.m10(91), 500)),
  1,
  'the capacity-deferred member remains visible while unusable-name rows stay outside the bounded queue');

select is(
  (select pg_catalog.array_agg(campaign_membership_id)
    from private.list_releasable_members(pg_temp.m10(92), 500)),
  array[pg_temp.m10(816)],
  'and the read is scoped to its own provider campaign''s campaign');

-- The pre-HTTP door. Each refusal is reached by moving exactly one operand.
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'clear',
  'a batch whose operands still hold is clear to send');

update app.role_brains set current_version_id = pg_temp.m10(938)
where id = pg_temp.m10(35);
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'role_brain_not_approved',
  'a Role Brain edited after admission relocks the final provider call');
update app.role_brains set current_version_id = pg_temp.m10(38)
where id = pg_temp.m10(35);

update app.campaigns set current_version_id = pg_temp.m10(86),
  client_reviewed_version_id = pg_temp.m10(86), launched_version_id = pg_temp.m10(86)
where id = pg_temp.m10(71);
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'client_review_required',
  'a campaign version rotated after admission cannot recover an older frozen batch');
update app.campaigns set current_version_id = pg_temp.m10(81),
  client_reviewed_version_id = pg_temp.m10(81), launched_version_id = pg_temp.m10(81)
where id = pg_temp.m10(71);

update app.sending_inboxes set halted_at = now(), halt_reason = 'bounce_rate'
where id = pg_temp.m10(61);
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'mailbox_not_releasable',
  'a mailbox halted after admission stops the call that admission allowed');
update app.sending_inboxes set halted_at = null, halt_reason = null where id = pg_temp.m10(61);

update app.mailbox_send_ledger set window_end_at = now() - interval '1 minute'
where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08';
update app.provider_campaigns set confirmed_window_end_at = now() - interval '1 minute'
where id = pg_temp.m10(91);
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'outside_window',
  'authorization expires with its window, between admission and the call');
update app.mailbox_send_ledger set window_end_at = now() + interval '4 hours'
where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08';
update app.provider_campaigns set confirmed_window_end_at = now() + interval '4 hours'
where id = pg_temp.m10(91);

-- The operand most likely to move, and the only one that stops the whole
-- request rather than deferring part of it.
insert into app.company_suppressions(id, company_id, person_id, reason, source_type, is_active,
    created_by_actor_kind, created_by_member_id)
  select pg_temp.m10(97), pg_temp.m10(21), person_id, 'client_dnc', 'cpl_manual', true,
    'member', pg_temp.m10(11)
  from m10_people where slot = 3;
select is(private.recheck_release_before_send(
  (select (value ->> 'batchId')::uuid from m10_results where name = 'release')),
  'suppression_found',
  'a suppression applied after admission refuses the call before it is made');
update app.company_suppressions set is_active = false, revoked_at = now(),
  revoked_by_member_id = pg_temp.m10(11) where id = pg_temp.m10(97);

select is(private.recheck_release_before_send(pg_temp.m10(599)), 'batch_not_found',
  'and a batch that does not exist is named rather than read as clear');

-- ---------------------------------------------------------------------------
-- One obligation, counted once
-- ---------------------------------------------------------------------------

select is(
  (select private.sending_day_outstanding(pg_temp.m10(61), date '2026-09-08')),
  6,
  'acceptance replaces its unresolved add with one live reservation');

update app.send_execution_reservations
set consumed_at = now()
where sequence_enrollment_id = (select enrollment_id from m10_settle where slot = 1)
  and superseded_at is null;
update app.mailbox_send_ledger set sent_count = 4
where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08';

select is(
  (select private.sending_day_outstanding(pg_temp.m10(61), date '2026-09-08')),
  5,
  'a confirmed send consumes its reservation instead of leaving an accepted-batch liability');

select is(
  (select sent_count + private.sending_day_outstanding(pg_temp.m10(61), policy_day)
    from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08'),
  9,
  'confirmed-send accounting replaces one obligation with one fact and never double-counts it');

-- ---------------------------------------------------------------------------
-- The opening read
-- ---------------------------------------------------------------------------

select ok(
  not exists(
    select 1 from pg_catalog.unnest(array[
      'load_release_opening(uuid)', 'sending_day_outstanding(uuid,date)']) as door(signature)
    cross join pg_catalog.unnest(array['public', 'anon', 'authenticated', 'service_role',
      'provena_web', 'provena_backup']) as caller(name)
    where pg_catalog.has_function_privilege(caller.name, 'private.' || door.signature, 'EXECUTE')),
  'the opening read and its capacity helper are worker-only');

-- The whole reason the helper exists: the number a worker plans from must be
-- the number admission enforces. Allowance 10, three measured sends, seven
-- released across two slots -- and one of those settled definitely_refused, so
-- six liabilities stand and exactly one slot is free again. A refusal returning
-- its room is the outcome vocabulary doing its job.
select is(
  (select remaining_capacity from private.load_release_opening(pg_temp.m10(91))),
  1,
  'a definite refusal returns its liability to the day, and the opening read sees it');

select is(
  (select outstanding_count from private.load_release_opening(pg_temp.m10(91))),
  private.sending_day_outstanding(pg_temp.m10(61), date '2026-09-08'),
  'and reports it from the shared helper rather than its own arithmetic');

select is(
  (select opening_state from private.load_release_opening(pg_temp.m10(91))),
  'open',
  'so the mailbox opens again rather than reporting a day it has not actually spent');

select is(
  (select queued_count from private.load_release_opening(pg_temp.m10(91))),
  1,
  'while still reporting the capacity-deferred usable-name member in the queue');

select is(
  (select outstanding_count from private.load_release_opening(pg_temp.m10(91))),
  (select pg_catalog.count(*)::integer from app.send_release_batch_members as batch_member
    join app.send_release_batches as batch on batch.id = batch_member.release_batch_id
    where batch.sending_inbox_id = pg_temp.m10(61)
      and batch.ledger_day = date '2026-09-08'
      and batch_member.outcome = 'not_observed'),
  'only not-observed adds remain batch liabilities after accepted members move to reservations');

-- An unmeasured day must not read as an empty one. This is the distinction the
-- nullable ledger counts exist to preserve, carried through to the worker.
update app.mailbox_send_ledger set sent_count = null
where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08';
select ok(
  (select remaining_capacity from private.load_release_opening(pg_temp.m10(91))) is null,
  'an unmeasured day reports unknown capacity, never zero: "no room" and "we cannot prove what was sent" are different');
select is(
  (select opening_state from private.load_release_opening(pg_temp.m10(91))),
  'day_evidence_incomplete',
  'and says so by name rather than reporting a spent day');
update app.mailbox_send_ledger set sent_count = 3
where sending_inbox_id = pg_temp.m10(61) and policy_day = date '2026-09-08';

update app.sending_inboxes set halted_at = now(), halt_reason = 'bounce_rate'
where id = pg_temp.m10(61);
select is(
  (select opening_state from private.load_release_opening(pg_temp.m10(91))),
  'mailbox_not_releasable',
  'a halted mailbox opens nothing, whatever its day says');
update app.sending_inboxes set halted_at = null, halt_reason = null where id = pg_temp.m10(61);

-- The campaign with no confirmed authorization at all.
select is(
  (select opening_state from private.load_release_opening(pg_temp.m10(92))),
  'day_not_authorized',
  'and an unauthorized day is named, not left to be inferred from a null window');

select is(
  (select pg_catalog.count(*)::integer from private.load_release_opening(pg_temp.m10(599))),
  0,
  'a provider campaign that does not exist returns no row rather than an invented one');

-- ---------------------------------------------------------------------------
-- Physical horizon identities and the withdrawn fifty-member vector
-- ---------------------------------------------------------------------------

update app.provider_campaigns set authorization_state = 'confirmed',
  authorized_ledger_day = date '2026-09-08', authorized_transition_id = pg_temp.m10(96),
  confirmed_daily_limit = 10, confirmed_window_start_at = (
    select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(62) and policy_day = date '2026-09-08'),
  confirmed_window_end_at = (
    select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(62) and policy_day = date '2026-09-08'),
  authorization_confirmed_at = now()
where id = pg_temp.m10(92);

create temporary table m10_horizon_release(outcome text, batch_id uuid) on commit drop;
grant select, insert on m10_horizon_release to provena_worker;
set local role provena_worker;
insert into m10_horizon_release
select result.outcome, result.batch_id from private.release_members(
  pg_temp.m10(62), pg_temp.m10(92), array[pg_temp.m10(816)], pg_temp.m10(1301),
  'horizon-fixture', pg_temp.m10(1302)) as result;
set local role provena_migrator;
select is((select outcome from m10_horizon_release), 'released',
  'the independent horizon fixture is admitted through the real release command');

create temporary table m10_horizon_enrollment(enrollment_id uuid, candidacy_id uuid)
  on commit drop;
insert into m10_horizon_enrollment
select enrollment.id, enrollment.candidacy_id from app.sequence_enrollments as enrollment
where enrollment.release_batch_id = (select batch_id from m10_horizon_release);
grant select on m10_horizon_enrollment to provena_worker;
create temporary table m10_horizon_settlement(outcome text) on commit drop;
grant select, insert on m10_horizon_settlement to provena_worker;
set local role provena_worker;
insert into m10_horizon_settlement
select result.outcome from private.settle_pending_enrollments(
  (select batch_id from m10_horizon_release), 'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select enrollment_id from m10_horizon_enrollment),
    'outcome', 'accepted', 'providerLeadId', 'lead-horizon',
    'connectionId', pg_temp.m10(51), 'providerCampaignId', pg_temp.m10(92),
    'sendingInboxId', pg_temp.m10(62), 'normalizedEmail', 'foreign@example.test')),
  pg_temp.m10(1303)) as result;
set local role provena_migrator;
select is((select outcome from m10_horizon_settlement), 'accepted',
  'the fixture reaches physical execution reservations through real settlement');

-- Twenty-eight distinct retries of one physical step converge on Monday. They
-- deliberately share one enrollment: counting enrollment IDs would report one.
insert into app.sequence_step_executions(
    id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
    channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select ('46000000-0000-4000-8000-' || pg_catalog.lpad((1400 + attempt)::text, 12, '0'))::uuid,
  enrollment.id, pg_temp.m10(82), pg_temp.m10(51), 'email', enrollment.candidacy_id,
  step.id, 'scheduled', timestamptz '2026-09-14 13:00:00+00', attempt
from app.sequence_enrollments as enrollment
join app.campaign_steps as step
  on step.campaign_version_id = pg_temp.m10(82) and step.position = 2
cross join pg_catalog.generate_series(2, 29) as attempts(attempt)
where enrollment.release_batch_id = (select batch_id from m10_horizon_release);

insert into app.send_execution_reservations(
    sequence_step_execution_id, sequence_enrollment_id, company_id,
    sending_inbox_id, ledger_day, planned_send_at)
select execution.id, execution.sequence_enrollment_id, pg_temp.m10(21), pg_temp.m10(62),
  date '2026-09-14', execution.scheduled_for
from app.sequence_step_executions as execution
where execution.id between pg_temp.m10(1402) and pg_temp.m10(1429);

select is(
  (select pg_catalog.count(*)::integer
    from private.sending_outstanding_obligations(pg_temp.m10(62))
    where planned_day = date '2026-09-14'),
  28,
  'twenty-eight physical planned executions on one enrollment remain twenty-eight identities');

select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-14'), 30,
  'the Monday snapshot carries the two earlier unresolved executions plus 28 Monday executions once each');

-- Preserve the exact 28-identity regression above, then resolve four retries.
-- The real release below therefore sees 26 carried obligations on Monday and
-- four free units. Each admitted member consumes two of those units by Monday:
-- its still-unresolved day-zero execution plus its weekend-adjusted follow-up.
update app.send_execution_reservations
set consumed_at = now()
where sequence_step_execution_id in (
  pg_temp.m10(1402), pg_temp.m10(1403), pg_temp.m10(1404), pg_temp.m10(1405));

update app.sending_inboxes set provider_reported_daily_cap = 10 where id = pg_temp.m10(62);
select is(private.project_sending_day_allowance(
    pg_temp.m10(62), pg_temp.m10_snapshot(), date '2026-09-08', 10, 30, 0,
    date '2026-09-14'), 10,
  'a persisted provider mailbox cap 10 bounds a mature ramp-day-10 future allowance');
update app.sending_inboxes set provider_reported_daily_cap = 12 where id = pg_temp.m10(62);
select is(private.project_sending_day_allowance(
    pg_temp.m10(62), pg_temp.m10_snapshot(), date '2026-09-08', 10, 30, 0,
    date '2026-09-14'), 12,
  'a persisted provider mailbox cap 12 bounds every future day even on ramp day 10');

-- One reservation overdue before this release day appears once in both the
-- current and later snapshots, then disappears only when consumed.
insert into app.sequence_step_executions(
    id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
    channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
select pg_temp.m10(1430), enrollment_id, pg_temp.m10(82), pg_temp.m10(51), 'email',
  candidacy_id, (select id from app.campaign_steps
    where campaign_version_id = pg_temp.m10(82) and position = 2),
  'scheduled', timestamptz '2026-09-07 13:00:00+00', 30
from m10_horizon_enrollment;
insert into app.send_execution_reservations(
    sequence_step_execution_id, sequence_enrollment_id, company_id,
    sending_inbox_id, ledger_day, planned_send_at)
select pg_temp.m10(1430), enrollment_id, pg_temp.m10(21), pg_temp.m10(62),
  date '2026-09-07', timestamptz '2026-09-07 13:00:00+00'
from m10_horizon_enrollment;
select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-08'), 2,
  'an overdue reservation carries into current capacity beside the current-day execution');
select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-09'), 2,
  'the same two identities remain liabilities in a future snapshot without multiplying by day');
update app.send_execution_reservations set consumed_at = now()
where sequence_step_execution_id = pg_temp.m10(1430);
select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-08'), 1,
  'consuming the overdue reservation removes exactly that physical identity');

-- Build the exact fifty-ID request from persisted campaign members. Version 84
-- has offsets 0/4, so Saturday day 4 shifts to Monday. The allowance regression
-- above independently proves the long-gap ramp restart.
create temporary table m10_fifty(
  slot integer primary key, person_id uuid, contact_id uuid,
  candidacy_id uuid, membership_id uuid) on commit drop;
insert into m10_fifty(slot, person_id, contact_id, membership_id)
select slot, pg_temp.m10(3000 + slot), pg_temp.m10(3100 + slot),
  pg_temp.m10(3200 + slot)
from pg_catalog.generate_series(1, 50) as slots(slot);
insert into app.people(id, first_name, last_name, full_name)
select person_id, 'Fifty', 'Candidate ' || slot, 'Fifty Candidate ' || slot from m10_fifty;
insert into app.contact_methods(
    id, person_id, kind, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
select contact_id, person_id, 'email', 'personal',
  ('fifty' || slot || '@example.test')::extensions.citext,
  ('fifty' || slot || '@example.test')::extensions.citext,
  'verified', now(), now(), now()
from m10_fifty;
update m10_fifty as fixture set candidacy_id = opened.candidacy_id from (
  select fixture.slot, result.candidacy_id from m10_fifty as fixture
  cross join lateral private.open_candidacy(
    pg_temp.m10(32), fixture.person_id, 'system', null, null, null, null,
    'm10_fifty_fixture', null, now(), null, null) as result
) as opened where opened.slot = fixture.slot;
select transitioned.outcome from m10_fifty as fixture
cross join lateral private.transition_candidate(
  fixture.candidacy_id, 'cpl_approved', 'member', pg_temp.m10(11), null, null,
  null, 'review_action', null, null, null, now(), null, null, null) as transitioned;

insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id,
    idempotency_key, confirmed_at, request_hash, excluded_json)
values(pg_temp.m10(3300), pg_temp.m10(72), pg_temp.m10(84), pg_temp.m10(11),
  'm10-fifty-publish', now(), pg_catalog.repeat('5', 64),
  '{"schemaVersion":1,"excluded":[]}');
insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, selected_contact_method_id, published_at)
select membership_id, pg_temp.m10(72), pg_temp.m10(84), pg_temp.m10(3300),
  candidacy_id, pg_temp.m10(32), person_id, 'email_eligible', contact_id,
  now() + slot * interval '1 microsecond'
from m10_fifty;
select transitioned.outcome from m10_fifty as fixture
cross join lateral private.transition_candidate(
  fixture.candidacy_id, 'published', 'member', pg_temp.m10(11), null, null,
  null, 'campaign_membership', fixture.membership_id, null, null,
  now(), null, null, null) as transitioned;

insert into app.provider_campaign_transitions(
    id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
    state, desired_generation, request_hash, inputs_json, settled_at)
values(pg_temp.m10(3401), pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(32),
  pg_temp.m10(21), 'resume', 'serialise', 'done', 1, pg_catalog.repeat('8', 64),
  '{"schemaVersion":1}', now());
insert into app.provider_campaign_serializations(
    id, provider_campaign_id, campaign_id, transition_id, source_version_id,
    payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at)
values(pg_temp.m10(3400), pg_temp.m10(92), pg_temp.m10(72), pg_temp.m10(3401),
  pg_temp.m10(84), pg_catalog.repeat('4', 64), '[]', 1, now(), now());
update app.campaigns set current_version_id = pg_temp.m10(84),
  client_reviewed_version_id = pg_temp.m10(84),
  client_reviewed_by_member_id = pg_temp.m10(11), client_reviewed_at = now(),
  launched_version_id = pg_temp.m10(84)
where id = pg_temp.m10(72);
update app.provider_campaigns set serialized_version_id = pg_temp.m10(84),
  serialized_at = now(), confirmed_daily_limit = 30
where id = pg_temp.m10(92);
update app.mailbox_send_ledger set total_allowance = 30, ramp_day = 10
where sending_inbox_id = pg_temp.m10(62) and policy_day = date '2026-09-08';

create temporary table m10_fifty_release(
  name text primary key, outcome text, batch_id uuid, released_count integer,
  excluded_json jsonb) on commit drop;
grant select, insert on m10_fifty, m10_fifty_release to provena_worker;
update app.sending_inboxes set provider_reported_daily_cap = 12 where id = pg_temp.m10(62);
set local role provena_worker;
insert into m10_fifty_release
select 'cap-12', result.outcome, result.batch_id, result.released_count,
  result.excluded_json
from private.release_members(
  pg_temp.m10(62), pg_temp.m10(92),
  array(select membership_id from m10_fifty order by slot),
  pg_temp.m10(3500), 'fifty-cap-12', pg_temp.m10(3501)) as result;
set local role provena_migrator;
select is((select outcome from m10_fifty_release where name = 'cap-12'), 'nothing_released',
  'release_members uses persisted provider cap 12 on every future day and refuses the overbooked request');

update app.sending_inboxes set provider_reported_daily_cap = 30 where id = pg_temp.m10(62);
set local role provena_worker;
insert into m10_fifty_release
select 'safe', result.outcome, result.batch_id, result.released_count,
  result.excluded_json
from private.release_members(
  pg_temp.m10(62), pg_temp.m10(92),
  array(select membership_id from m10_fifty order by slot),
  pg_temp.m10(3502), 'fifty-safe', pg_temp.m10(3503)) as result;
set local role provena_migrator;
select is((select outcome from m10_fifty_release where name = 'safe'), 'released',
  'the real fifty-ID release succeeds only after the persisted provider ceiling permits its horizon');
select is((select released_count from m10_fifty_release where name = 'safe'), 2,
  'release_members admits exactly the two members Monday can safely absorb');
select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(
      (select excluded_json -> 'excluded' from m10_fifty_release where name = 'safe')) as item
    where item ->> 'reason' = 'deferred_no_capacity'),
  48,
  'the other 48 requested IDs receive exact deferred-no-capacity accounting');
select is(
  (select pg_catalog.count(*)::integer from app.send_release_batch_members
    where release_batch_id = (select batch_id from m10_fifty_release where name = 'safe')),
  2,
  'the frozen provider-bound batch contains only the two horizon-feasible members');
select is(
  (select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(62) and policy_day = date '2026-09-08'),
  3,
  'the command debits exactly two new releases in addition to the fixture release');
select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-15'), 30,
  'two unobserved adds contribute four projected steps while every unresolved earlier physical liability carries once');

create temporary table m10_fifty_settlement(outcome text) on commit drop;
create temporary table m10_fifty_evidence(
  sequence_enrollment_id uuid, normalized_email text) on commit drop;
insert into m10_fifty_evidence
select member.sequence_enrollment_id, member.normalized_email
from app.send_release_batch_members as member
where member.release_batch_id = (select batch_id from m10_fifty_release where name = 'safe');
grant select, insert on m10_fifty_settlement to provena_worker;
grant select on m10_fifty_evidence to provena_worker;
set local role provena_worker;
insert into m10_fifty_settlement
select result.outcome
from private.settle_pending_enrollments(
  (select batch_id from m10_fifty_release where name = 'safe'),
  'per_item_response', true,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sequenceEnrollmentId', member.sequence_enrollment_id,
      'outcome', 'accepted',
      'providerLeadId', 'lead-fifty-' || member.sequence_enrollment_id::text,
      'connectionId', pg_temp.m10(51), 'providerCampaignId', pg_temp.m10(92),
      'sendingInboxId', pg_temp.m10(62), 'normalizedEmail', member.normalized_email)
    order by member.sequence_enrollment_id)
   from m10_fifty_evidence as member),
  pg_temp.m10(3504)) as result;
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from m10_fifty_settlement
    where outcome = 'accepted'), 2,
  'settlement accepts both and atomically replaces their projected liabilities');
select is(
  (select pg_catalog.count(*)::integer from app.send_execution_reservations as reservation
    join app.sequence_enrollments as enrollment
      on enrollment.id = reservation.sequence_enrollment_id
    where enrollment.release_batch_id = (select batch_id from m10_fifty_release where name = 'safe')
      and reservation.ledger_day = date '2026-09-14'
      and reservation.superseded_at is null),
  2,
  'both admitted members persist one weekend-adjusted Monday reservation');
select is(private.sending_day_outstanding(pg_temp.m10(62), date '2026-09-15'), 30,
  'settlement swaps four projected identities for four reservations without changing total liability');

-- A separate mailbox proves the unknown-future restart through the command,
-- not through fabricated future observations. September 9-15 are seven
-- intervening calendar days with no completed ledger evidence. The worst valid
-- allowance on the offset-eight Wednesday is therefore rampStart 10, so two
-- projected executions per member admit five of the eight requested members.
update app.sending_inboxes set provider_reported_daily_cap = 30 where id = pg_temp.m10(63);
select is(private.project_sending_day_allowance(
    pg_temp.m10(63), pg_temp.m10_snapshot(), date '2026-09-08', 6, 30, 0,
    date '2026-09-14'), 30,
  'a current zero plus five unknown subsequent days is below the restart boundary');
select is(private.project_sending_day_allowance(
    pg_temp.m10(63), pg_temp.m10_snapshot(), date '2026-09-08', 6, 30, 0,
    date '2026-09-15'), 10,
  'a current zero plus six unknown subsequent days reaches the exact seven-day restart boundary');
select is(private.project_sending_day_allowance(
    pg_temp.m10(63), pg_temp.m10_snapshot(), date '2026-09-08', 1, 10, 1,
    date '2026-09-11'), 14,
  'unknown future weekdays earn no ramp progress beyond the evidenced active start day');

-- C6 counts only completed positive-allowance days. This historical fixture
-- has two such days around one completed zero-allowance day, so the target is
-- ramp day 4 (22), not day 5 (26).
insert into app.mailbox_send_ledger(
    company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
    window_start_at, window_end_at, total_allowance, ramp_day, sent_count)
values
  (pg_temp.m10(22), pg_temp.m10(63),
    (now() at time zone 'America/Chicago')::date - 3,
    pg_temp.m10_snapshot(), 'America/Chicago', now() - interval '3 days',
    now() - interval '3 days' + interval '8 hours', 14, 2, 1),
  (pg_temp.m10(22), pg_temp.m10(63),
    (now() at time zone 'America/Chicago')::date - 2,
    pg_temp.m10_snapshot(), 'America/Chicago', null, null, 0, 2, 0),
  (pg_temp.m10(22), pg_temp.m10(63),
    (now() at time zone 'America/Chicago')::date - 1,
    pg_temp.m10_snapshot(), 'America/Chicago', now() - interval '1 day',
    now() - interval '1 day' + interval '8 hours', 18, 3, 1);
select is(private.project_sending_day_allowance(
    pg_temp.m10(63), pg_temp.m10_snapshot(),
    (now() at time zone 'America/Chicago')::date - 4,
    1, 10, 1, (now() at time zone 'America/Chicago')::date), 22,
  'completed ledgers advance C6 only on days whose persisted allowance is positive');
delete from app.mailbox_send_ledger where sending_inbox_id = pg_temp.m10(63);

insert into app.mailbox_send_ledger(
    company_id, sending_inbox_id, policy_day, policy_snapshot_json, send_time_zone,
    window_start_at, window_end_at, total_allowance, ramp_day, sent_count)
values(pg_temp.m10(22), pg_temp.m10(63), date '2026-09-08', pg_temp.m10_snapshot(),
  'America/Chicago', now() - interval '1 hour', now() + interval '4 hours', 30, 6, 0);

insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
values(pg_temp.m10(4000), pg_temp.m10(51), 'campaign', 'provider_campaign',
  pg_temp.m10(4001), 'ext-campaign-long-gap', '{}', now());
insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id, launch_state,
    serialized_version_id, serialized_at, desired_generation, desired_state,
    observed_generation, observed_state)
values(pg_temp.m10(4001), pg_temp.m10(73), pg_temp.m10(33), pg_temp.m10(22),
  pg_temp.m10(63), pg_temp.m10(51), pg_temp.m10(4000), 'live',
  pg_temp.m10(85), now(), 1, 'active', 1, 'active');
insert into app.provider_campaign_transitions(
    id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
    state, desired_generation, request_hash, inputs_json, ledger_day, settled_at)
values(pg_temp.m10(4002), pg_temp.m10(4001), pg_temp.m10(73), pg_temp.m10(33),
  pg_temp.m10(22), 'authorize_day', 'verify_day', 'done', 1,
  pg_catalog.repeat('6', 64), '{"schemaVersion":1}', date '2026-09-08', now());
insert into app.provider_campaign_transitions(
    id, provider_campaign_id, campaign_id, role_id, company_id, kind, step,
    state, desired_generation, request_hash, inputs_json, settled_at)
values(pg_temp.m10(4004), pg_temp.m10(4001), pg_temp.m10(73), pg_temp.m10(33),
  pg_temp.m10(22), 'resume', 'serialise', 'done', 1,
  pg_catalog.repeat('8', 64), '{"schemaVersion":1}', now());
insert into app.provider_campaign_serializations(
    id, provider_campaign_id, campaign_id, transition_id, source_version_id,
    payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at)
values(pg_temp.m10(4003), pg_temp.m10(4001), pg_temp.m10(73), pg_temp.m10(4004),
  pg_temp.m10(85), pg_catalog.repeat('7', 64), '[]', 1, now(), now());
update app.provider_campaigns set authorization_state = 'confirmed',
  authorized_ledger_day = date '2026-09-08', authorized_transition_id = pg_temp.m10(4002),
  confirmed_daily_limit = 30, confirmed_window_start_at = (
    select window_start_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08'),
  confirmed_window_end_at = (
    select window_end_at from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08'),
  authorization_confirmed_at = now()
where id = pg_temp.m10(4001);
update app.campaigns set current_version_id = pg_temp.m10(85),
  client_reviewed_version_id = pg_temp.m10(85),
  client_reviewed_by_member_id = pg_temp.m10(11), client_reviewed_at = now(),
  status = 'launched', launched_at = now(), launched_version_id = pg_temp.m10(85)
where id = pg_temp.m10(73);

create temporary table m10_long_gap(
  slot integer primary key, person_id uuid, contact_id uuid,
  candidacy_id uuid, membership_id uuid) on commit drop;
insert into m10_long_gap(slot, person_id, contact_id, membership_id)
select slot, pg_temp.m10(4100 + slot), pg_temp.m10(4200 + slot),
  pg_temp.m10(4300 + slot)
from pg_catalog.generate_series(1, 8) as slots(slot);
insert into app.people(id, first_name, last_name, full_name)
select person_id, 'Long', 'Gap ' || slot, 'Long Gap ' || slot from m10_long_gap;
insert into app.contact_methods(
    id, person_id, kind, classification, value, normalized_value,
    verification_status, verified_at, first_seen_at, last_seen_at)
select contact_id, person_id, 'email', 'personal',
  ('long-gap-' || slot || '@example.test')::extensions.citext,
  ('long-gap-' || slot || '@example.test')::extensions.citext,
  'verified', now(), now(), now()
from m10_long_gap;
update m10_long_gap as fixture set candidacy_id = opened.candidacy_id from (
  select fixture.slot, result.candidacy_id from m10_long_gap as fixture
  cross join lateral private.open_candidacy(
    pg_temp.m10(33), fixture.person_id, 'system', null, null, null, null,
    'm10_long_gap_fixture', null, now(), null, null) as result
) as opened where opened.slot = fixture.slot;
select transitioned.outcome from m10_long_gap as fixture
cross join lateral private.transition_candidate(
  fixture.candidacy_id, 'cpl_approved', 'member', pg_temp.m10(11), null, null,
  null, 'review_action', null, null, null, now(), null, null, null) as transitioned;
insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id,
    idempotency_key, confirmed_at, request_hash, excluded_json)
values(pg_temp.m10(4004), pg_temp.m10(73), pg_temp.m10(85), pg_temp.m10(11),
  'm10-long-gap-publish', now(), pg_catalog.repeat('8', 64),
  '{"schemaVersion":1,"excluded":[]}');
insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, selected_contact_method_id, published_at)
select membership_id, pg_temp.m10(73), pg_temp.m10(85), pg_temp.m10(4004),
  candidacy_id, pg_temp.m10(33), person_id, 'email_eligible', contact_id,
  now() + slot * interval '1 microsecond'
from m10_long_gap;
select transitioned.outcome from m10_long_gap as fixture
cross join lateral private.transition_candidate(
  fixture.candidacy_id, 'published', 'member', pg_temp.m10(11), null, null,
  null, 'campaign_membership', fixture.membership_id, null, null,
  now(), null, null, null) as transitioned;

create temporary table m10_long_gap_release(
  outcome text, batch_id uuid, released_count integer, excluded_json jsonb) on commit drop;
grant select on m10_long_gap to provena_worker;
grant select, insert on m10_long_gap_release to provena_worker;
set local role provena_worker;
insert into m10_long_gap_release
select result.outcome, result.batch_id, result.released_count, result.excluded_json
from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array(select membership_id from m10_long_gap order by slot),
  pg_temp.m10(4005), 'long-gap-release', pg_temp.m10(4006)) as result;
set local role provena_migrator;
select is((select outcome from m10_long_gap_release), 'released',
  'release_members admits a long-gap batch without fabricated future observations');
select is((select released_count from m10_long_gap_release), 5,
  'unknown intervening history constrains the possible restarted day to five two-step members');
select is(
  (select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(
      (select excluded_json -> 'excluded' from m10_long_gap_release)) as item
    where item ->> 'reason' = 'deferred_no_capacity'),
  3,
  'the command records exact no-capacity accounting for the other three requested IDs');
select is(
  (select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08'),
  5,
  'the long-gap command debits only the conservatively admitted members');
select is(private.sending_day_outstanding(pg_temp.m10(63), date '2026-09-16'), 10,
  'the long-gap batch persists both projected execution identities for all five members');

-- The first long-gap member's address remains owned after its enrollment is
-- terminal. Releasing the same Person again would create a different enrollment
-- identity, so M10 holds it for explicit identity resolution. Replaying the
-- original request remains safe because it returns the frozen enrollment.
update app.sequence_enrollments
set status = 'failed', completed_at = now()
where release_batch_id = (select batch_id from m10_long_gap_release)
  and campaign_membership_id = (select membership_id from m10_long_gap where slot = 1);
update app.campaign_memberships
set status = 'email_eligible', blocked_reason = null
where id = (select membership_id from m10_long_gap where slot = 1);

create temporary table m10_same_person_conflict(
  outcome text, batch_id uuid, excluded_json jsonb) on commit drop;
grant select, insert on m10_same_person_conflict to provena_worker;
create temporary table m10_long_gap_replay(
  outcome text, batch_id uuid) on commit drop;
grant select, insert on m10_long_gap_replay to provena_worker;
set local role provena_worker;
insert into m10_same_person_conflict
select result.outcome, result.batch_id, result.excluded_json
from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array[(select membership_id from m10_long_gap where slot = 1)],
  pg_temp.m10(4400), 'same-person-new-enrollment', pg_temp.m10(4401)) as result;
insert into m10_long_gap_replay
select result.outcome, result.batch_id
from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array(select membership_id from m10_long_gap order by slot),
  pg_temp.m10(4005), 'long-gap-release', pg_temp.m10(4402)) as result;
set local role provena_migrator;

select is((select outcome from m10_same_person_conflict), 'nothing_released',
  'the same Person and address cannot create a second historical enrollment owner');
select is((select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_array_elements(
      (select excluded_json -> 'excluded' from m10_same_person_conflict)) as item
    where item ->> 'reason' = 'address_conflict'),
  1, 'same-Person address reuse is named as an operator-owned identity conflict');
select is((select pg_catalog.count(*)::integer from app.send_release_batches
    where run_id = pg_temp.m10(4400) and slot_key = 'same-person-new-enrollment'),
  0, 'the conflicting reuse writes no second release batch');
select is((select outcome from m10_long_gap_replay), 'replayed',
  'the original exact request still replays after its enrollment becomes terminal');
select is((select batch_id from m10_long_gap_replay),
  (select batch_id from m10_long_gap_release),
  'exact replay returns the original frozen batch rather than claiming the address again');

-- ---------------------------------------------------------------------------
-- Proven non-dispatch: conservative debit and later-day successor
-- ---------------------------------------------------------------------------

-- Undo the deliberately fabricated terminal state immediately above so this
-- whole untouched batch can exercise the protected settlement door.
update app.sequence_enrollments
set status = 'pending'::app.sequence_status, completed_at = null
where release_batch_id = (select batch_id from m10_long_gap_release);
update app.campaign_memberships
set status = 'enrolled'::app.campaign_member_status, blocked_reason = null
where id in (select membership_id from m10_long_gap);

select outcome from private.enqueue_provider_campaign_control(
  pg_temp.m10(4500), pg_temp.m10(4001), 'send_release_batch',
  (select batch_id from m10_long_gap_release), 'leads_add',
  (select request_hash from app.send_release_batches
    where id = (select batch_id from m10_long_gap_release)), 1);

update app.provider_connections
set config_json = '{"workspace_id":"m10-synthetic-workspace"}',
  last_health_check_at = pg_catalog.clock_timestamp(), last_error_code = null
where id = pg_temp.m10(51);
set local role provena_release_operator;
create temporary table m10_release_evidence as
select private.record_sending_release_capability_evidence(
  pg_temp.m10(51), 'm10-synthetic-workspace', 'sha256:' || pg_catalog.repeat('b',64),
  array['all_step_and_carry_over_counting','counter_reset_time_zone',
    'reopen_unfinished_positions','same_day_counter_preservation',
    'seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],
  pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '7 days',
  'sha256:' || pg_catalog.repeat('a',64), pg_temp.m10(11), pg_temp.m10(4490)
) as result;
create temporary table m10_release_authorization as
select private.authorize_sending_release(
  (select (result->>'evidenceId')::uuid from m10_release_evidence),
  pg_temp.m10(11), 'Synthetic sequence-release authorization.',
  pg_catalog.clock_timestamp() - interval '1 second',
  pg_catalog.clock_timestamp() + interval '1 day',
  pg_temp.m10(4491), pg_temp.m10(4492)
) as result;
grant select on m10_release_evidence, m10_release_authorization to provena_migrator;
set local role provena_migrator;
select is((select result->>'outcome' from m10_release_evidence), 'recorded',
  'the ordinary release fixture records exact capability evidence');
select is((select result->>'outcome' from m10_release_authorization), 'authorized',
  'the ordinary release fixture records current release authority');

create temporary table m10_not_dispatched_claim as
select * from private.claim_provider_campaign_control(
  pg_temp.m10(4500), pg_temp.m10(4501), pg_temp.m10(4502), 300);
grant select on m10_not_dispatched_claim to provena_worker;
select is((select dispatch_started_at from app.provider_campaign_control_requests
    where id = pg_temp.m10(4500)), null,
  'the typed before-request path retains an exact claimed effect without a dispatch marker');

select is(private.settle_release_not_dispatched(
    pg_temp.m10(4500), pg_temp.m10(4501),
    (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4502),
    (select effect_generation from m10_not_dispatched_claim),
    (select batch_id from m10_long_gap_release)),
  'stale', 'terminal non-dispatch refuses a claim that never crossed effect admission');
set local role provena_worker;
select is(private.admit_sending_release_effect(
    pg_temp.m10(4500), pg_temp.m10(4501),
    (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4502),
    (select effect_generation from m10_not_dispatched_claim),
    'sha256:' || pg_catalog.repeat('b',64), pg_temp.m10(4493))->>'outcome',
  'admitted', 'a prepared ordinary Leads Add crosses exact SND-20B admission');
set local role provena_migrator;

create temporary table m10_suppression_race_result(
  outcome text, suppression_id uuid) on commit drop;
grant select, insert on m10_suppression_race_result to provena_web;
set local role provena_web;
insert into m10_suppression_race_result
select outcome, suppression_id from private.apply_company_suppression(
    pg_temp.m10(11), pg_temp.m10(1), pg_temp.m10(22), 'Long Gap 5',
    'not_interested', 'manual',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'email', 'rawValue', 'long-gap-5@example.test',
      'normalizedValue', 'long-gap-5@example.test')),
    now(), pg_temp.m10(4597));
set local role provena_migrator;
select is((select outcome from m10_suppression_race_result),
  'created', 'a suppression may overtake an untouched claimed add before settlement');
set local role provena_web;
select is((select outcome from private.revoke_company_suppression(
    pg_temp.m10(11), pg_temp.m10(1), pg_temp.m10(22),
    (select suppression_id from m10_suppression_race_result),
    'Synthetic non-dispatch revocation race', now(), pg_temp.m10(4596))),
  'revoked', 'revocation leaves the durable suppression stop state intact');
set local role provena_migrator;

select is(private.settle_release_not_dispatched(
    pg_temp.m10(4500), pg_temp.m10(4501),
    (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4598),
    (select effect_generation from m10_not_dispatched_claim),
    (select batch_id from m10_long_gap_release)),
  'stale', 'an unmarked claim cannot settle with a different effect fence');

create temporary table m10_not_dispatched_result(outcome text) on commit drop;
insert into m10_not_dispatched_result
select private.settle_release_not_dispatched(
  pg_temp.m10(4500), pg_temp.m10(4501),
  (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4502),
  (select effect_generation from m10_not_dispatched_claim),
  (select batch_id from m10_long_gap_release));

select is((select outcome from m10_not_dispatched_result), 'settled',
  'typed not_dispatched settles the exact control, effect and batch');
select is((select state || ':' || failure_code from app.send_release_batches
    where id = (select batch_id from m10_long_gap_release)),
  'failed:provider_not_dispatched', 'the exact batch is terminally failed by name');
select is((select resolution || ':' || reason from app.provider_campaign_control_requests
    where id = pg_temp.m10(4500)), 'not_dispatched:not_dispatched',
  'the control preserves the typed non-dispatch resolution');
select is((select response_json ->> 'errorCode' from app.idempotency_records
    where scope = 'provider_effect:instantly'
      and idempotency_key = 'v1|instantly_leads_add|'
        || (select batch_id::text from m10_long_gap_release)),
  'not_dispatched', 'the exact provider effect is terminal rather than retryable');
select is((select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08'),
  5, 'non-dispatch does not refund the original ledger debit');
select is(private.sending_day_outstanding(pg_temp.m10(63), date '2026-09-16'), 0,
  'terminal non-dispatch removes every projected future obligation');
select is(private.sending_day_outstanding(pg_temp.m10(63), date '2026-09-08'), 5,
  'terminal non-dispatch still consumes capacity on the exact original ledger day');
select is((select pg_catalog.count(*)::integer from app.campaign_memberships
    where id in (select membership_id from m10_long_gap)
      and status = 'email_eligible'::app.campaign_member_status),
  4, 'only the still-safe memberships return to the release queue');
select is((select status::text || ':' || blocked_reason
    from app.campaign_memberships
    where id = (select membership_id from m10_long_gap where slot = 5)),
  'blocked:suppressed', 'a suppression winner remains blocked rather than being requeued');
select is((select status::text || ':' || stop_reason
    from app.sequence_enrollments
    where campaign_membership_id = (select membership_id from m10_long_gap where slot = 5)),
  'stopping:suppressed', 'the existing provider-stop obligation remains authoritative');
create temporary table m10_suppression_stop as
select transition.id, transition.control_generation
from app.enrollment_control_transitions as transition
where transition.campaign_membership_id = (
    select membership_id from m10_long_gap where slot = 5)
  and transition.kind = 'stop' and transition.cause = 'suppression';
grant select on m10_suppression_stop to provena_worker;
set local role provena_worker;
select is((select outcome from private.claim_enrollment_control_request(
    (select id from m10_suppression_stop), 'm10-suppression-stop-worker',
    pg_temp.m10(4580), pg_temp.m10(4581), 300)),
  'claimed', 'the suppression stop drains before a later add can enter the lane');
select is(private.mark_enrollment_control_request_dispatched(
    (select id from m10_suppression_stop), pg_temp.m10(4580)),
  'dispatched', 'the suppression stop records its exact provider boundary');
select is((select outcome from private.record_enrollment_stopped(
    (select id from m10_suppression_stop), pg_temp.m10(4580),
    (select control_generation from m10_suppression_stop),
    pg_catalog.jsonb_build_object(
      'providerCampaignId', pg_temp.m10(4001), 'scope', 'lead',
      'observedAt', pg_catalog.clock_timestamp(), 'leadInterestStatus', -1))),
  'stopped', 'provider readback settles the suppression stop before successor work');
set local role provena_migrator;
select ok((select halted_at is null from app.sending_inboxes where id = pg_temp.m10(63))
    and (select status = 'connected'::app.connection_status
      from app.provider_connections where id = pg_temp.m10(51)),
  'proven non-dispatch neither halts the inbox nor disconnects the provider');
select is(private.settle_release_not_dispatched(
    pg_temp.m10(4500), pg_temp.m10(4501),
    (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4502),
    (select effect_generation from m10_not_dispatched_claim),
    (select batch_id from m10_long_gap_release)),
  'settled', 'the exact settlement fence replays');
select is(private.settle_release_not_dispatched(
    pg_temp.m10(4500), pg_temp.m10(4599),
    (select owner_generation from m10_not_dispatched_claim), pg_temp.m10(4502),
    (select effect_generation from m10_not_dispatched_claim),
    (select batch_id from m10_long_gap_release)),
  'stale', 'a changed settlement fence cannot replay');

update app.mailbox_send_ledger set total_allowance = 5
where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08';
update app.provider_campaigns set confirmed_daily_limit = 5
where id = pg_temp.m10(4001);
create temporary table m10_same_day_capacity as
select * from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array[(select membership_id from m10_long_gap where slot = 6)],
  pg_temp.m10(4508), 'same-day-capacity', pg_temp.m10(4509));
select is((select outcome from m10_same_day_capacity), 'no_capacity',
  'a second same-day release cannot reuse capacity spent by proven non-dispatch');

update app.mailbox_send_ledger set total_allowance = 30
where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-08';
update app.provider_campaigns set confirmed_daily_limit = 30
where id = pg_temp.m10(4001);

create temporary table m10_same_day_successor as
select * from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array[(select membership_id from m10_long_gap where slot = 1)],
  pg_temp.m10(4510), 'same-day-not-dispatched', pg_temp.m10(4511));
select is((select outcome from m10_same_day_successor), 'nothing_released',
  'the SQL admission fence refuses a successor on the debited ledger day');

insert into app.mailbox_send_ledger(company_id, sending_inbox_id, policy_day,
    policy_snapshot_json, send_time_zone, window_start_at, window_end_at,
    total_allowance, ramp_day, sent_count)
values(pg_temp.m10(22), pg_temp.m10(63), date '2026-09-09', pg_temp.m10_snapshot(),
  'America/Chicago', now() - interval '1 hour', now() + interval '4 hours', 30, 7, 0);
insert into app.provider_campaign_transitions(id, provider_campaign_id, campaign_id, role_id,
    company_id, kind, step, state, desired_generation, request_hash, inputs_json,
    ledger_day, settled_at)
values(pg_temp.m10(4512), pg_temp.m10(4001), pg_temp.m10(73), pg_temp.m10(33),
  pg_temp.m10(22), 'authorize_day', 'verify_day', 'done', 1,
  pg_catalog.repeat('9', 64), '{"schemaVersion":1}', date '2026-09-09', now());
update app.provider_campaigns
set authorized_ledger_day = date '2026-09-09', authorized_transition_id = pg_temp.m10(4512),
  confirmed_window_start_at = now() - interval '1 hour',
  confirmed_window_end_at = now() + interval '4 hours', authorization_confirmed_at = now()
where id = pg_temp.m10(4001);

create temporary table m10_later_successor as
select * from private.release_members(
  pg_temp.m10(63), pg_temp.m10(4001),
  array[(select membership_id from m10_long_gap where slot = 1)],
  pg_temp.m10(4513), 'later-day-not-dispatched', pg_temp.m10(4514));
select is((select outcome from m10_later_successor), 'released',
  'a strictly later authorized day may create one new batch');
select isnt((select batch_id from m10_later_successor),
  (select batch_id from m10_long_gap_release),
  'the successor uses a new batch UUID rather than reopening history');
select is((select pg_catalog.count(*)::integer
    from app.send_release_batch_members as successor
    join app.send_release_batch_members as predecessor
      on predecessor.id = successor.predecessor_batch_member_id
    where successor.release_batch_id = (select batch_id from m10_later_successor)
      and predecessor.release_batch_id = (select batch_id from m10_long_gap_release)),
  1, 'the successor batch member names its exact causal predecessor');
select is((select pg_catalog.count(*)::integer from app.sending_address_ownership
    where sending_inbox_id = pg_temp.m10(63)
      and normalized_email = (select 'long-gap-' || slot || '@example.test'
        from m10_long_gap where slot = 1)),
  2, 'both immutable ownership claims remain available for reply attribution');
select is((select pg_catalog.count(*)::integer
  from private.reply_ownership_candidates(pg_temp.m10(51),
    (select email::text from app.sending_inboxes where id = pg_temp.m10(63)),
    'long-gap-1@example.test', 'long-gap-1@example.test')), 1,
  'a settled non-dispatch predecessor is not a possible human reply owner');
select is((select sequence_enrollment_id
  from private.reply_ownership_candidates(pg_temp.m10(51),
    (select email::text from app.sending_inboxes where id = pg_temp.m10(63)),
    'long-gap-1@example.test', 'long-gap-1@example.test')),
  (select sequence_enrollment_id from app.send_release_batch_members
    where release_batch_id = (select batch_id from m10_later_successor)),
  'only the later dispatchable successor remains a plausible reply owner');
select is((select ownership.sequence_enrollment_id
    from app.sending_address_current_owners as current_owner
    join app.sending_address_ownership as ownership on ownership.id = current_owner.ownership_id
    where current_owner.sending_inbox_id = pg_temp.m10(63)
      and current_owner.normalized_email = 'long-gap-1@example.test'),
  (select sequence_enrollment_id from app.send_release_batch_members
    where release_batch_id = (select batch_id from m10_later_successor)),
  'the current-owner pointer advances to the lineage-linked successor');
select is((select released_count from app.mailbox_send_ledger
    where sending_inbox_id = pg_temp.m10(63) and policy_day = date '2026-09-09'),
  1, 'the successor spends only the later day while the earlier debit remains');

create temporary table m10_successor_enqueue as
select outcome from private.enqueue_provider_campaign_control(
  pg_temp.m10(4520), pg_temp.m10(4001), 'send_release_batch',
  (select batch_id from m10_later_successor), 'leads_add',
  (select request_hash from app.send_release_batches
    where id = (select batch_id from m10_later_successor)), 1);
select is((select outcome from m10_successor_enqueue), 'enqueued',
  'the successor add enters the ordered provider-control lane');
create temporary table m10_successor_claim as
select * from private.claim_provider_campaign_control(
  pg_temp.m10(4520), pg_temp.m10(4521), pg_temp.m10(4522), 300);
grant select on m10_successor_claim to provena_worker;
select is((select outcome from m10_successor_claim), 'claimed',
  'the successor add claims its exact control and effect fences');
set local role provena_worker;
select is(private.admit_sending_release_effect(
    pg_temp.m10(4520), pg_temp.m10(4521),
    (select owner_generation from m10_successor_claim), pg_temp.m10(4522),
    (select effect_generation from m10_successor_claim),
    'sha256:' || pg_catalog.repeat('b',64), pg_temp.m10(4524))->>'outcome',
  'admitted', 'the later-day successor crosses a fresh exact effect admission');
set local role provena_migrator;
select is(private.mark_release_control_dispatched(
    pg_temp.m10(4520), pg_temp.m10(4521),
    (select owner_generation from m10_successor_claim)),
  'marked', 'the later-day successor records its real provider-call boundary');
select is(private.settle_release_not_dispatched(
    pg_temp.m10(4520), pg_temp.m10(4521),
    (select owner_generation from m10_successor_claim), pg_temp.m10(4522),
    (select effect_generation from m10_successor_claim),
    (select batch_id from m10_later_successor)),
  'stale', 'a dispatched add can never be rewritten as proven non-dispatch');

create temporary table m10_successor_settlement as
select * from private.settle_release_leads_add(
  pg_temp.m10(4520), pg_temp.m10(4521),
  (select owner_generation from m10_successor_claim), pg_temp.m10(4522),
  (select effect_generation from m10_successor_claim),
  'confirmed', 'readback', null,
  (select batch_id from m10_later_successor), 'per_item_response', true,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'sequenceEnrollmentId', (select sequence_enrollment_id
      from app.send_release_batch_members
      where release_batch_id = (select batch_id from m10_later_successor)),
    'outcome', 'accepted', 'providerLeadId', 'successor-lead-1',
    'connectionId', pg_temp.m10(51),
    'providerCampaignId', pg_temp.m10(4001),
    'sendingInboxId', pg_temp.m10(63),
    'normalizedEmail', 'long-gap-1@example.test')),
  pg_temp.m10(4523));
select is((select outcome from m10_successor_settlement), 'settled',
  'the later-day successor can be accepted through the canonical fenced writer');
select is((select provider_lead_id from app.sending_address_ownership
    where sequence_enrollment_id = (select sequence_enrollment_id
      from app.send_release_batch_members
      where release_batch_id = (select batch_id from m10_later_successor))),
  'successor-lead-1',
  'acceptance attaches the provider lead only to the successor ownership history row');

create temporary table m10_successor_webhook as
select * from private.find_enrollment_for_webhook(
  pg_temp.m10(51), 'ext-campaign-long-gap', 'long-gap-1@example.test', null);
select is((select outcome || ':' || sequence_enrollment_id::text
    from m10_successor_webhook),
  'matched:' || (select sequence_enrollment_id::text
    from app.send_release_batch_members
    where release_batch_id = (select batch_id from m10_later_successor)),
  'address-only reply webhook attribution follows the accepted current successor');

select * from finish();
rollback;
