-- cal.com bookings are kept only when they are provably a Provena candidate's.
begin;
select no_plan();

create function pg_temp.b(n integer) returns uuid language sql immutable as $fn$
  select ('31400000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.booking(uid text, emails text[], status text default 'accepted',
  previous text default null, updated text default '2026-11-25T10:00:00Z', starts text default '2026-12-01T15:00:00Z')
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', previous, 'status', status,
    'startAt', starts, 'endAt', (starts::timestamptz + interval '30 minutes'),
    'eventTypeId', 7, 'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null,
    'providerUpdatedAt', updated);
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261126213900'
  and minimum_runtime_revision = '20261117030958' and release_sha is null),
  'the cal.com bookings revision keeps the runtime floor');
select ok(not exists(
  select 1 from (values
    ('private.load_calcom_webhook_secret(uuid)'),
    ('private.accept_calcom_webhook(uuid,text,jsonb,text,text,timestamp with time zone,timestamp with time zone,uuid)'),
    ('private.apply_calcom_booking(uuid,jsonb,uuid)'),
    ('private.process_calcom_webhook(uuid,uuid,timestamp with time zone)'),
    ('private.claim_calcom_reconcile(uuid,integer)'),
    ('private.load_calcom_reconcile_claim(uuid,uuid)'),
    ('private.finish_calcom_reconcile(uuid,uuid,jsonb)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_web'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE'))
  and pg_catalog.has_function_privilege('provena_worker', 'private.apply_calcom_booking(uuid,jsonb,uuid)', 'EXECUTE'),
  'only the worker can receive and apply cal.com bookings');
select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.meeting_bookings'::regclass)
  and not pg_catalog.has_table_privilege('provena_worker', 'app.meeting_bookings', 'select')
  and not pg_catalog.has_table_privilege('provena_web', 'app.meeting_bookings', 'select'),
  'cal.com bookings are reachable only through doors');

grant provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.b(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.b(11), pg_temp.b(1), 'bookings-member@example.test', 'Bookings Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.b(21), 'Bookings Co', 'bookings-co', 'UTC', pg_temp.b(11)),
  (pg_temp.b(22), 'Other Bookings Co', 'other-bookings-co', 'UTC', pg_temp.b(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.b(31), pg_temp.b(21), 'Engineer', 'active', 'UTC', 'hm@example.test', pg_temp.b(11)),
  (pg_temp.b(32), pg_temp.b(21), 'Designer', 'active', 'UTC', 'hm@example.test', pg_temp.b(11)),
  (pg_temp.b(33), pg_temp.b(22), 'Analyst', 'active', 'UTC', 'other-hm@example.test', pg_temp.b(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.b(41), 'calcom', 'company', pg_temp.b(21)::text || ':hm@example.test', pg_temp.b(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.b(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.b(41), 'calcom', pg_temp.b(21), 'hm@example.test', 'api_key', pg_temp.envelope('access'), '9',
    pg_temp.envelope('secret'));

-- People: Ada introduced at this Company; Bo introduced elsewhere; Cy introduced
-- twice on two Roles here (ambiguous); Di only sourced here.
insert into app.people(id, full_name) values
  (pg_temp.b(51), 'Ada Synthetic'), (pg_temp.b(52), 'Bo Synthetic'),
  (pg_temp.b(53), 'Cy Synthetic'), (pg_temp.b(54), 'Di Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.b(51), 'personal', 'Ada@Example.test', 'ada@example.test', now(), now()),
  (pg_temp.b(52), 'personal', 'bo@example.test', 'bo@example.test', now(), now()),
  (pg_temp.b(53), 'personal', 'cy@example.test', 'cy@example.test', now(), now()),
  (pg_temp.b(54), 'personal', 'di@example.test', 'di@example.test', now(), now());
create temporary table people_roles(person_id uuid, role_id uuid, introduced boolean);
insert into people_roles values (pg_temp.b(51), pg_temp.b(31), true), (pg_temp.b(52), pg_temp.b(33), true),
  (pg_temp.b(53), pg_temp.b(31), true), (pg_temp.b(53), pg_temp.b(32), true), (pg_temp.b(54), pg_temp.b(31), false);
create temporary table fixture_candidacies as
  select pr.person_id, pr.role_id, pr.introduced,
    (private.open_candidacy(pr.role_id, pr.person_id, 'system', null, null, null, null, 'bookings_fixture', null,
      now(), null, null)).candidacy_id
  from people_roles pr;
update app.candidacies c set current_pipeline_state = 'introduced'
  from fixture_candidacies f where f.candidacy_id = c.id and f.introduced;
grant select on fixture_candidacies to provena_worker;
create temporary table fixture_connection as
  select public_id from app.provider_connections where id = pg_temp.b(41);
grant select on fixture_connection to provena_worker;

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('stranger1', array['friend@example.test']),
  pg_temp.b(61))->>'outcome', 'dropped', 'a stranger''s booking is dropped');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('other1', array['bo@example.test']),
  pg_temp.b(61))->>'outcome', 'dropped', 'a candidate introduced at another Company is dropped');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('sourced1', array['di@example.test']),
  pg_temp.b(61))->>'outcome', 'dropped', 'a candidate never introduced is dropped');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('ada1', array['host@example.test', 'ADA@example.test']),
  pg_temp.b(61))->>'outcome', 'matched', 'an introduced candidate''s booking matches by email');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('cy1', array['cy@example.test']),
  pg_temp.b(61))->>'outcome', 'ambiguous', 'an email on two candidacies is ambiguous');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('bad uid', array['ada@example.test']),
  pg_temp.b(61))->>'outcome', 'invalid', 'a malformed booking is refused');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.meeting_bookings), 2,
  'only the two Provena bookings were stored');
select ok(not exists(select 1 from app.meeting_bookings where attendee_email in
  ('friend@example.test', 'bo@example.test', 'di@example.test', 'host@example.test')),
  'no stranger''s address was stored');
select is((select candidacy_id from app.meeting_bookings where booking_uid = 'ada1'),
  (select candidacy_id from fixture_candidacies where person_id = pg_temp.b(51)),
  'the match names Ada''s candidacy');

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.b(41),
  pg_temp.booking('ada2', array['ada@example.test'], 'accepted', 'ada1', '2026-11-25T11:00:00Z', '2026-12-02T15:00:00Z'),
  pg_temp.b(62))->>'outcome', 'updated', 'a reschedule updates the stored booking');
select is(private.apply_calcom_booking(pg_temp.b(41),
  pg_temp.booking('ada1', array['ada@example.test'], 'cancelled', null, '2026-11-25T11:00:01Z'),
  pg_temp.b(62))->>'outcome', 'stale', 'the superseded original cannot cancel the rescheduled booking');
select is(private.apply_calcom_booking(pg_temp.b(41),
  pg_temp.booking('ada2', array['ada@example.test'], 'accepted', 'ada1', '2026-11-25T10:30:00Z'),
  pg_temp.b(62))->>'outcome', 'stale', 'an older update is ignored');
select is(private.apply_calcom_booking(pg_temp.b(41),
  pg_temp.booking('ada2', array['ada@example.test'], 'cancelled', null, '2026-11-25T12:00:00Z', '2026-12-02T15:00:00Z'),
  pg_temp.b(63))->>'outcome', 'updated', 'a cancellation is recorded');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('uid', booking_uid, 'previous', previous_uid, 'status', status,
    'start', start_at = '2026-12-02T15:00:00Z', 'cancelled', cancelled_at is not null)
  from app.meeting_bookings where candidacy_id is not null),
  '{"uid":"ada2","previous":"ada1","status":"cancelled","start":true,"cancelled":true}'::jsonb,
  'the booking follows its reschedule and cancellation');

-- Webhook intake and processing.
set local role provena_worker;
select ok(private.load_calcom_webhook_secret((select public_id from fixture_connection))
  ->>'secretEnvelope' = pg_temp.envelope('secret'), 'the route reads the connection''s encrypted secret');
select is(private.accept_calcom_webhook((select public_id from fixture_connection),
  'BOOKING_CREATED', pg_temp.booking('stranger2', array['friend@example.test']), pg_catalog.repeat('a', 64),
  pg_catalog.repeat('b', 64), now(), now(), pg_temp.b(64))->>'outcome', 'accepted', 'a signed delivery is accepted');
select is(private.accept_calcom_webhook((select public_id from fixture_connection),
  'BOOKING_CREATED', pg_temp.booking('stranger2', array['friend@example.test']), pg_catalog.repeat('a', 64),
  pg_catalog.repeat('b', 64), now(), now(), pg_temp.b(64))->>'outcome', 'duplicate', 'a replayed delivery is a duplicate');
select is(private.accept_calcom_webhook(pg_temp.b(99), 'BOOKING_CREATED', pg_temp.booking('x', array['a@example.test']),
  pg_catalog.repeat('a', 64), pg_catalog.repeat('c', 64), now(), now(), pg_temp.b(64))->>'outcome',
  'connection_not_found', 'an unknown connection is refused');
select is((select pg_catalog.count(*)::integer from private.claim_webhook_deliveries('calcom', 'pgtap', 10, 60,
  pg_temp.b(71), now())), 1, 'the cal.com processor claims its delivery');
set local role provena_migrator;
create temporary table fixture_inbox as select id from app.webhook_inbox where provider = 'calcom';
grant select on fixture_inbox to provena_worker;
set local role provena_worker;
select is(private.process_calcom_webhook((select id from fixture_inbox), pg_temp.b(72), now())
  ->>'outcome', 'claim_lost', 'a wrong claim token processes nothing');
select is(private.process_calcom_webhook((select id from fixture_inbox), pg_temp.b(71), now())
  ->>'inboxOutcome', 'unmatched', 'the stranger''s delivery is dropped');
set local role provena_migrator;
select is((select payload_json from app.webhook_inbox where provider = 'calcom'), '{"redacted":true}'::jsonb,
  'the dropped delivery is redacted at once');

-- A matched delivery keeps the event type the cal.com projection names eventTypeId.
set local role provena_worker;
select is(private.accept_calcom_webhook((select public_id from fixture_connection),
  'BOOKING_CREATED', pg_temp.booking('ada9', array['ada@example.test']), pg_catalog.repeat('d', 64),
  pg_catalog.repeat('e', 64), now(), now(), pg_temp.b(65))->>'outcome', 'accepted', 'a matched delivery is accepted');
select is((select pg_catalog.count(*)::integer from private.claim_webhook_deliveries('calcom', 'pgtap', 10, 60,
  pg_temp.b(73), now())), 1, 'the cal.com processor claims the matched delivery');
set local role provena_migrator;
create temporary table matched_inbox as select id from app.webhook_inbox
  where provider = 'calcom' and payload_json->>'uid' = 'ada9';
grant select on matched_inbox to provena_worker;
set local role provena_worker;
select is(private.process_calcom_webhook((select id from matched_inbox), pg_temp.b(73), now())
  ->>'inboxOutcome', 'applied', 'the matched delivery applies');
set local role provena_migrator;
select is((select event_type_ref from app.meeting_bookings where booking_uid = 'ada9'), '7',
  'a booking from a webhook keeps its cal.com event type');
set local role provena_worker;
select is(private.accept_calcom_webhook((select public_id from fixture_connection),
  'BOOKING_RESCHEDULED', pg_temp.booking('ada9', array['ada@example.test']), pg_catalog.repeat('f', 64),
  pg_catalog.repeat('1', 64), now(), now(), pg_temp.b(66))->>'outcome', 'accepted', 'a second delivery for the booking is accepted');
select is((select pg_catalog.count(*)::integer from private.claim_webhook_deliveries('calcom', 'pgtap', 10, 60,
  pg_temp.b(74), now())), 1, 'the cal.com processor claims the second delivery');
set local role provena_migrator;
create temporary table updated_inbox as select id from app.webhook_inbox
  where provider = 'calcom' and payload_sha256 = pg_catalog.repeat('f', 64);
grant select on updated_inbox to provena_worker;
set local role provena_worker;
select is((select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(
    private.process_calcom_webhook((select id from updated_inbox), pg_temp.b(74), now())) k),
  array['bookingId', 'candidacyId', 'inboxOutcome', 'matchState', 'outcome'],
  'an updated booking from a webhook keeps exactly the old keys, with no transitioned key');
set local role provena_migrator;

-- A disconnected connection receives nothing.
update app.provider_connections set status = 'disconnected' where id = pg_temp.b(41);
set local role provena_worker;
select is(private.load_calcom_webhook_secret((select public_id from fixture_connection)),
  null, 'a disconnected connection has no webhook secret');
select is(private.apply_calcom_booking(pg_temp.b(41), pg_temp.booking('ada3', array['ada@example.test']), pg_temp.b(65))
  ->>'outcome', 'connection_unavailable', 'a disconnected connection applies nothing');

select * from finish();
rollback;
