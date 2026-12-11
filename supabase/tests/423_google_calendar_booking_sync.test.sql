-- Google Calendar booking sync: a ping or the due sweep requests at most one
-- pending sync, the sync claim rides on the catch-up claim columns, the
-- worker's in-memory filter is fenced on that claim, and an email match on a
-- Google event counts only for a candidacy introduced before the event starts.
begin;
select plan(76);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
-- The common booking shape the Google projection sends.
create function pg_temp.gbooking(uid text, emails text[], start_at text, status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z') returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', start_at, 'endAt', pg_catalog.to_jsonb(start_at::timestamptz + interval '30 minutes'),
    'eventTypeRef', null, 'attendeeEmails', pg_catalog.to_jsonb(emails),
    'declinedAttendeeEmails', '[]'::jsonb, 'provenaRef', null, 'providerUpdatedAt', updated);
$fn$;

-- 1. Revision, column and doors.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211022300'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the Google Calendar sync revision keeps the runtime floor');
select has_column('app', 'booking_accounts', 'sync_requested_at', 'a booking account records a pending sync request');
select ok(pg_catalog.to_regprocedure('private.booking_match_respects_introduction(text,uuid,timestamptz)') is not null
  and pg_catalog.to_regprocedure('private.request_booking_sync(uuid,text)') is not null
  and pg_catalog.to_regprocedure('private.claim_google_calendar_sync(uuid,uuid,integer)') is not null
  and pg_catalog.to_regprocedure('private.request_due_google_calendar_syncs(integer)') is not null
  and pg_catalog.to_regprocedure('private.load_google_calendar_sync_filter(uuid,uuid)') is not null
  and pg_catalog.to_regprocedure('private.reset_google_calendar_sync_token(uuid,uuid)') is not null,
  'the Google Calendar sync helper and doors exist');

create temporary table worker_doors(signature text) on commit drop;
insert into worker_doors values
  ('private.request_booking_sync(uuid,text)'),
  ('private.claim_google_calendar_sync(uuid,uuid,integer)'),
  ('private.request_due_google_calendar_syncs(integer)'),
  ('private.load_google_calendar_sync_filter(uuid,uuid)'),
  ('private.reset_google_calendar_sync_token(uuid,uuid)'),
  ('private.apply_meeting_booking(uuid,jsonb,uuid)');
create temporary table other_roles(name text) on commit drop;
insert into other_roles values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
  ('supabase_auth_admin'), ('provena_release_operator'), ('provena_backup');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', signature, 'EXECUTE')) from worker_doors)
  and not exists(select 1 from worker_doors d cross join (select name from other_roles union all select 'provena_web') r
    where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'every Google Calendar sync door, and the replaced booking door, is callable by the worker only');
select ok(not exists(select 1 from (select name from other_roles union all select 'provena_web'
    union all select 'provena_worker') r
  where pg_catalog.has_function_privilege(r.name,
    'private.booking_match_respects_introduction(text,uuid,timestamptz)', 'EXECUTE')),
  'the introduction rule helper has no runtime grant');

-- Fixtures. Company A: Google connections 41 (the one under test) and 45 to
-- 52 in every due state, a retired Google connection 42 and cal.com
-- connection 43. Company B: never-synced Google connection 44.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_worker;
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_worker;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'google-member@example.test', 'Google Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Google A Co', 'google-a-co', 'UTC', pg_temp.u(11)),
  (pg_temp.u(22), 'Google B Co', 'google-b-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Platform Engineer', 'active', 'UTC', 'ghm@example.test', null, pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(22), 'Data Engineer', 'active', 'UTC', 'gbhm@example.test', null, pg_temp.u(11)),
  (pg_temp.u(33), pg_temp.u(21), 'Designer', 'active', 'UTC', 'gcal@example.test', null, pg_temp.u(11));

insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, revoked_at, created_by_member_id)
select pg_temp.u(v.n), v.provider, 'company', v.company::text || ':' || v.email, v.company,
  case v.provider when 'calcom' then 'cal.com' else 'Google Calendar' end, v.status::app.connection_status,
  '{}', '{}', case when v.status in ('connected', 'degraded') then now() - v.connected_ago end,
  case when v.status = 'revoked' then now() end, pg_temp.u(11)
from (values
  (41, 'google_calendar', pg_temp.u(21), 'ghm@example.test', 'connected', interval '1 day'),
  (42, 'google_calendar', pg_temp.u(21), 'ghm2@example.test', 'connected', interval '1 day'),
  (43, 'calcom', pg_temp.u(21), 'gcal@example.test', 'connected', interval '1 day'),
  (44, 'google_calendar', pg_temp.u(22), 'gbhm@example.test', 'connected', interval '1 day'),
  (45, 'google_calendar', pg_temp.u(21), 'ghm3@example.test', 'connected', interval '1 day'),
  (46, 'google_calendar', pg_temp.u(21), 'ghm4@example.test', 'connected', interval '1 day'),
  (47, 'google_calendar', pg_temp.u(21), 'ghm5@example.test', 'revoked', interval '1 day'),
  (48, 'google_calendar', pg_temp.u(21), 'ghm6@example.test', 'connected', interval '1 day'),
  (49, 'google_calendar', pg_temp.u(21), 'ghm7@example.test', 'disconnected', interval '1 day'),
  (50, 'google_calendar', pg_temp.u(21), 'ghm8@example.test', 'connected', interval '1 day'),
  (51, 'google_calendar', pg_temp.u(21), 'ghm9@example.test', 'connected', interval '5 minutes'),
  (52, 'google_calendar', pg_temp.u(21), 'ghm10@example.test', 'degraded', interval '1 day')
) v(n, provider, company, email, status, connected_ago);
update app.provider_connections set last_error_code = 'google_calendar_too_many_events' where id = pg_temp.u(52);

-- 41 holds a channel and a sync token; 42 is retired; 44 never synced; 45 is
-- past any jittered interval; 46 synced ten minutes ago; 47 is revoked; 48 is
-- claimed; 49 is torn down; 50 has a pending request; 51 reconnected after
-- its last sync; 52 stopped at the first-sync page cap three hours ago.
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope, subscription_resource_id,
  subscription_expires_at, sync_token, reconciled_at, retired_at, reconcile_claim_token, reconcile_claimed_at,
  sync_requested_at)
select c.id, c.provider, c.company_id, pg_catalog.split_part(c.scope_key, ':', 2),
  case c.provider when 'calcom' then 'api_key' else 'oauth' end,
  case when v.token then pg_temp.envelope('access' || v.n::text) end,
  v.channel, case when v.channel is not null then pg_temp.envelope('secret' || v.n::text) end,
  case when v.n = 41 then 'res-41' end, case when v.n = 41 then now() + interval '5 days' end,
  case when v.n = 41 then 'tok-0' end,
  now() - v.reconciled_ago, case when v.retired then now() - interval '1 day' end,
  case when v.n = 48 then pg_temp.u(80) end, case when v.n = 48 then now() - interval '1 minute' end,
  case when v.n = 50 then now() - interval '1 minute' end
from (values
  (41, true, 'chan41', interval '20 minutes', false),
  (42, true, 'chan42', null, true),
  (43, true, '43', null, false),
  (44, true, 'chan44', null, false),
  (45, true, null, interval '3 hours', false),
  (46, true, null, interval '10 minutes', false),
  (47, true, null, null, false),
  (48, true, null, null, false),
  (49, false, null, null, true),
  (50, true, null, interval '5 minutes', false),
  (51, true, null, interval '30 minutes', false),
  (52, true, null, interval '3 hours', false)
) v(n, token, channel, reconciled_ago, retired)
join app.provider_connections c on c.id = pg_temp.u(v.n);
insert into ids select 'pub' || v.n::text, c.public_id
from (values (41), (42), (43)) v(n) join app.provider_connections c on c.id = pg_temp.u(v.n);

-- Candidates. Ann, Bea, Dan and Zed are on the Google hiring manager's Role,
-- Eve on Company A's cal.com Role, Cal on Company B. Ann was introduced on
-- 10 November, Dan on 20 November, Eve on 5 November; Zed's state was set
-- without an introduction event, and Bea is only client approved.
insert into app.people(id, full_name) values
  (pg_temp.u(61), 'Ann Synthetic'), (pg_temp.u(62), 'Bea Synthetic'), (pg_temp.u(63), 'Cal Synthetic'),
  (pg_temp.u(64), 'Dan Synthetic'), (pg_temp.u(65), 'Eve Synthetic'), (pg_temp.u(66), 'Zed Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
  select v.person_id, 'personal', v.email, v.email, now(), now()
  from (values (pg_temp.u(61), 'ann@example.test'), (pg_temp.u(62), 'bea@example.test'),
    (pg_temp.u(63), 'cal@example.test'), (pg_temp.u(64), 'dan@example.test'),
    (pg_temp.u(65), 'eve@example.test'), (pg_temp.u(66), 'zed@example.test')) v(person_id, email);
insert into app.contact_methods(person_id, classification, value, normalized_value, verification_status,
  first_seen_at, last_seen_at, invalidated_at, invalid_reason)
values (pg_temp.u(64), 'personal', 'dan.old@example.test', 'dan.old@example.test', 'invalid', now(), now(), now(),
  'bounced');
insert into ids
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'google_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('ann', pg_temp.u(31), pg_temp.u(61)), ('bea', pg_temp.u(31), pg_temp.u(62)),
    ('cal', pg_temp.u(32), pg_temp.u(63)), ('dan', pg_temp.u(31), pg_temp.u(64)),
    ('eve', pg_temp.u(33), pg_temp.u(65)), ('zed', pg_temp.u(31), pg_temp.u(66))) v(name, role_id, person_id);
insert into app.candidate_state_events(candidacy_id, sequence_number, role_id, company_id, from_state, to_state,
  actor_kind, source_type, occurred_at)
select c.id, (select pg_catalog.max(e.sequence_number) + 1 from app.candidate_state_events e where e.candidacy_id = c.id),
  c.role_id, r.company_id, 'surfaced', 'introduced', 'system', 'google_fixture', v.introduced_at::timestamptz
from (values ('ann', '2026-11-10T00:00:00Z'), ('cal', '2026-11-01T00:00:00Z'), ('dan', '2026-11-20T00:00:00Z'),
  ('eve', '2026-11-05T00:00:00Z')) v(name, introduced_at)
join ids i on i.name = v.name join app.candidacies c on c.id = i.id join app.roles r on r.id = c.role_id;
update app.candidacies c set current_pipeline_state = v.state::app.candidate_pipeline_state
from (values ('ann', 'introduced'), ('bea', 'client_approved'), ('cal', 'introduced'), ('dan', 'introduced'),
  ('eve', 'interviewing'), ('zed', 'introduced')) v(name, state), ids i
where i.name = v.name and c.id = i.id;
update app.candidacies c set current_state_event_id = e.id
from app.candidate_state_events e
where e.candidacy_id = c.id and e.to_state = 'introduced' and e.source_type = 'google_fixture';

-- A Google appointment link stays plain: Google bookings match by email.
select is(private.candidacy_scheduling_url(pg_temp.id('ann'), 'https://calendar.app.google/AbCdEf123'),
  'https://calendar.app.google/AbCdEf123', 'a short Google appointment link stays plain for a connected hiring manager');
select is(private.candidacy_scheduling_url(pg_temp.id('ann'),
    'https://calendar.google.com/calendar/appointments/schedules/AcZssZ1abc'),
  'https://calendar.google.com/calendar/appointments/schedules/AcZssZ1abc',
  'a full Google appointment link stays plain for a connected hiring manager');

-- 2. A ping requests one sync while none is pending.
set local role provena_worker;
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41'), 'requested',
  'a ping on the connection''s channel requests a sync');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41'), 'already_pending',
  'a second ping while the request is pending coalesces');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type = 'provena/booking.sync.requested.v1' and aggregate_id = pg_temp.u(41)), 1,
  'the two pings wrote one outbox row');
select ok((select o.aggregate_type = 'provider_connection' and o.payload_schema_version = 1
    and o.payload_json->>'outboxEventId' = o.id::text and o.payload_json->>'correlationId' = o.correlation_id::text
    and o.causation_id is null
    and o.payload_json - 'outboxEventId' - 'correlationId' = pg_catalog.jsonb_build_object('schemaVersion', 1,
      'causationId', null, 'companyId', pg_temp.u(21), 'roleId', null, 'candidacyId', null, 'recordId', pg_temp.u(41))
  from app.outbox_events o
  where o.event_type = 'provena/booking.sync.requested.v1' and o.aggregate_id = pg_temp.u(41)),
  'the request carries only the connection and its Company');
select ok((select sync_requested_at is not null from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'the pending request is recorded on the account');
set local role provena_worker;
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chanold'), 'unknown',
  'a ping on a channel the connection no longer holds is ignored');
select is(private.request_booking_sync(pg_temp.u(99), 'chan41'), 'unknown', 'an unknown connection is ignored');
select is(private.request_booking_sync(pg_temp.id('pub42'), 'chan42'), 'unknown', 'a retired connection is ignored');
select is(private.request_booking_sync(pg_temp.id('pub43'), '43'), 'unknown', 'a cal.com connection is ignored');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'not a channel'), 'unknown',
  'a malformed channel id is ignored');

-- 3. Claiming one connection by id.
select is(private.claim_google_calendar_sync(pg_temp.u(41), pg_temp.u(81), 1),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('connectionId', pg_temp.u(41))),
  'the requested connection is claimed by id');
set local role provena_migrator;
select ok((select sync_requested_at is null and reconcile_claim_token = pg_temp.u(81) and reconcile_claimed_at is not null
  from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'the claim clears the pending request and holds the catch-up claim');
set local role provena_worker;
select is(private.claim_google_calendar_sync(pg_temp.u(41), pg_temp.u(82), 1), '[]'::jsonb,
  'a connection claimed in the last ten minutes is not claimed again');
select is(private.request_booking_sync(pg_temp.id('pub41'), 'chan41'), 'requested',
  'a ping during the running sync requests another');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type = 'provena/booking.sync.requested.v1' and aggregate_id = pg_temp.u(41)), 2,
  'that request writes a second outbox row');
set local role provena_worker;
select is(private.claim_google_calendar_sync(null, pg_temp.u(82), 1), '[]'::jsonb, 'a claim without an id claims nothing');
select is(private.claim_google_calendar_sync(pg_temp.u(52), pg_temp.u(85), 1), '[]'::jsonb,
  'a connection stopped at the page cap is not claimed until it reconnects');

-- 4. The due sweep requests syncs; the event claims them.
select is(private.request_due_google_calendar_syncs(0), 0, 'a limit below one requests nothing');
select is(private.request_due_google_calendar_syncs(1), 1, 'the limit bounds the requests');
set local role provena_migrator;
select ok((select sync_requested_at = now() from app.booking_accounts where provider_connection_id = pg_temp.u(44)),
  'the never-synced connection is requested first');
set local role provena_worker;
select is(private.request_due_google_calendar_syncs(50), 2, 'the rest of the due connections are requested');
set local role provena_migrator;
select is((select pg_catalog.array_agg(aggregate_id order by aggregate_id) from app.outbox_events
    where event_type = 'provena/booking.sync.requested.v1' and aggregate_id <> pg_temp.u(41)),
  array[pg_temp.u(44), pg_temp.u(45), pg_temp.u(51)],
  'one request each for the never-synced, overdue and reconnected connections, and none for the rest');
select ok((select o.aggregate_type = 'provider_connection' and o.payload_schema_version = 1
    and o.payload_json->>'outboxEventId' = o.id::text and o.payload_json->>'correlationId' = o.correlation_id::text
    and o.idempotency_key = 'booking.sync.requested.v1:' || o.id::text and o.causation_id is null
    and o.payload_json - 'outboxEventId' - 'correlationId' = pg_catalog.jsonb_build_object('schemaVersion', 1,
      'causationId', null, 'companyId', pg_temp.u(21), 'roleId', null, 'candidacyId', null, 'recordId', pg_temp.u(45))
  from app.outbox_events o
  where o.event_type = 'provena/booking.sync.requested.v1' and o.aggregate_id = pg_temp.u(45)),
  'a swept request has the ping''s shape and carries only the connection and its Company');
select ok((select pg_catalog.bool_and(sync_requested_at = now()) from app.booking_accounts
    where provider_connection_id in (pg_temp.u(44), pg_temp.u(45), pg_temp.u(51)))
  and (select sync_requested_at = now() - interval '1 minute' from app.booking_accounts
    where provider_connection_id = pg_temp.u(50)),
  'each requested connection records its pending request, and a newer pending request is left alone');
set local role provena_worker;
select is(private.request_due_google_calendar_syncs(50), 0,
  'a pending request newer than fifteen minutes is not requested again');
set local role provena_migrator;
update app.booking_accounts set sync_requested_at = now() - interval '16 minutes'
where provider_connection_id = pg_temp.u(50);
set local role provena_worker;
select is(private.request_due_google_calendar_syncs(50), 1, 'a request left pending for fifteen minutes is requested again');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where event_type = 'provena/booking.sync.requested.v1' and aggregate_id = pg_temp.u(50)), 1,
  'the lost request gets one new outbox row');
update app.booking_accounts set reconcile_claim_token = pg_temp.u(88),
  reconcile_claimed_at = now() - interval '11 minutes'
where provider_connection_id = pg_temp.u(46);
set local role provena_worker;
select is(private.request_due_google_calendar_syncs(50), 1,
  'a sync whose claim lapsed without finishing is due again ten minutes later');
set local role provena_migrator;
select ok(exists(select 1 from app.outbox_events
    where event_type = 'provena/booking.sync.requested.v1' and aggregate_id = pg_temp.u(46)),
  'the lapsed claim''s connection is the one requested');
update app.provider_connections set connected_at = now() where id = pg_temp.u(52);
set local role provena_worker;
select is(private.request_due_google_calendar_syncs(50), 1,
  'a connection stopped at the page cap is requested once it reconnects');
select is(private.claim_google_calendar_sync(pg_temp.u(52), pg_temp.u(85), 1),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('connectionId', pg_temp.u(52))),
  'and the reconnected connection is claimed by id');
set local role provena_migrator;
select ok((select sync_requested_at is null from app.booking_accounts where provider_connection_id = pg_temp.u(52)),
  'the claim clears the swept request');
set local role provena_worker;

-- 5. Google bookings: the after-introduction rule.
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evbefore', array['ann@example.test'],
    '2026-11-05T15:00:00Z'), pg_temp.u(71))->>'outcome', 'dropped',
  'an event starting before the candidate was introduced is dropped');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evafter', array['ann@example.test'],
    '2026-11-15T15:00:00Z'), pg_temp.u(72)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('ann'), 'matchState', 'matched',
    'transitioned', true),
  'an event starting after the introduction matches and moves the candidate');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evpairearly',
    array['ann@example.test', 'dan@example.test'], '2026-11-15T16:00:00Z', 'pending'), pg_temp.u(73)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('ann'), 'matchState', 'matched',
    'transitioned', false),
  'a candidate not yet introduced when the event starts does not make it ambiguous');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evpairlate',
    array['ann@example.test', 'dan@example.test'], '2026-11-25T16:00:00Z', 'pending'), pg_temp.u(74))->>'outcome',
  'ambiguous', 'two candidates both introduced before the event make it ambiguous');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evzed', array['zed@example.test'],
    '2026-12-01T15:00:00Z'), pg_temp.u(75))->>'outcome', 'dropped',
  'a candidate with no introduction event never matches a Google event');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evcal', array['cal@example.test'],
    '2026-12-01T15:00:00Z'), pg_temp.u(75))->>'outcome', 'dropped',
  'a candidate of another Company never matches');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('evbea', array['bea@example.test'],
    '2026-12-01T15:00:00Z'), pg_temp.u(75))->>'outcome', 'dropped',
  'a candidate not yet introduced never matches');

-- A declined or cancelled Google event arrives as cancelled from the
-- projection and is stored that way; a later accept brings it back.
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('eveve', array['eve@example.test'],
    '2026-11-06T15:00:00Z', 'cancelled'), pg_temp.u(76))->>'outcome', 'matched',
  'a declined event for an introduced candidate is stored');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.gbooking('eveve', array['eve@example.test'],
    '2026-11-06T15:00:00Z', 'accepted', '2026-11-25T11:00:00Z'), pg_temp.u(76))->>'outcome', 'updated',
  'the candidate accepting later updates it');
set local role provena_migrator;
select is((select status || ':' || (cancelled_at is null)::text from app.meeting_bookings
  where provider_connection_id = pg_temp.u(41) and booking_uid = 'eveve'), 'accepted:true',
  'the booking is accepted again');
set local role provena_worker;

-- Tombstones.
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_catalog.jsonb_build_object('uid', 'evafter', 'status', 'cancelled'), pg_temp.u(77))->>'outcome', 'updated',
  'a tombstone for a stored event updates it');
set local role provena_migrator;
select is((select status from app.meeting_bookings where provider_connection_id = pg_temp.u(41)
  and booking_uid = 'evafter'), 'cancelled', 'the tombstone cancels the stored booking');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_catalog.jsonb_build_object('uid', 'evnobody', 'status', 'cancelled'), pg_temp.u(77))->>'outcome', 'dropped',
  'a tombstone for an event never stored is dropped');

-- cal.com keeps matching every introduced candidate whatever the start time.
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.gbooking('zedcalcom', array['zed@example.test'],
    '2026-11-01T15:00:00Z'), pg_temp.u(78)) - 'bookingId' - 'transitioned',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('zed'), 'matchState', 'matched'),
  'a cal.com booking matches a candidate with no introduction event');
select is(private.apply_meeting_booking(pg_temp.u(43), pg_temp.gbooking('evecalcom', array['eve@example.test'],
    '2026-11-01T15:00:00Z'), pg_temp.u(78)) - 'bookingId' - 'transitioned',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('eve'), 'matchState', 'matched'),
  'a cal.com booking starting before the introduction still matches');
set local role provena_migrator;
select is(array[
    private.booking_match_respects_introduction('calcom', pg_temp.id('zed'), '2026-01-01T00:00:00Z'),
    private.booking_match_respects_introduction('calendly', pg_temp.id('ann'), '2026-01-01T00:00:00Z'),
    private.booking_match_respects_introduction('google_calendar', pg_temp.id('zed'), '2026-12-01T00:00:00Z'),
    private.booking_match_respects_introduction('google_calendar', pg_temp.id('ann'), '2026-11-10T00:00:00Z'),
    private.booking_match_respects_introduction('google_calendar', pg_temp.id('ann'), '2026-11-10T00:00:01Z')],
  array[true, true, false, false, true],
  'only Google matches wait for an introduction strictly before the start');

-- 6. The worker's in-memory filter, fenced on the sync claim.
set local role provena_worker;
select is(private.load_google_calendar_sync_filter(pg_temp.u(41), pg_temp.u(81)),
  pg_catalog.jsonb_build_object(
    'candidateEmails', pg_catalog.jsonb_build_array('ann@example.test', 'dan@example.test', 'eve@example.test',
      'zed@example.test'),
    'storedUids', pg_catalog.jsonb_build_array('evafter', 'eveve', 'evpairearly', 'evpairlate')),
  'the filter holds the Company''s introduced-or-later candidates'' valid emails and this connection''s event ids');
select is(private.load_google_calendar_sync_filter(pg_temp.u(41), pg_temp.u(82)), null,
  'the filter is not loaded without the claim');
set local role provena_migrator;
update app.candidacies set current_pipeline_state = 'hired' where id = pg_temp.id('ann');
set local role provena_worker;
select ok((private.load_google_calendar_sync_filter(pg_temp.u(41), pg_temp.u(81))->'candidateEmails')
    ? 'ann@example.test',
  'a stored booking keeps its matched address in the filter after its candidacy moves past offer');
set local role provena_migrator;
update app.candidacies set current_pipeline_state = 'introduced' where id = pg_temp.id('ann');
set local role provena_worker;

-- 7. Sync tokens.
select is(private.reset_google_calendar_sync_token(pg_temp.u(41), pg_temp.u(82)), 'claim_lost',
  'a reset without the claim is refused');
select is(private.reset_google_calendar_sync_token(pg_temp.u(41), pg_temp.u(81)), 'reset',
  'a 410 resets the sync token under the claim');
set local role provena_migrator;
select is((select sync_token from app.booking_accounts where provider_connection_id = pg_temp.u(41)), null,
  'the sync token is forgotten');
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(81),
  '{"outcome":"reconciled","syncToken":"tok-1"}'::jsonb), 'settled', 'the finished sync settles');
set local role provena_migrator;
select ok((select sync_token = 'tok-1' and reconcile_claim_token is null and reconcile_claimed_at is null
    and reconciled_at > now() - interval '1 minute'
  from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'finishing stores the new sync token and releases the claim');
set local role provena_worker;
select is(private.reset_google_calendar_sync_token(pg_temp.u(41), pg_temp.u(81)), 'claim_lost',
  'a reset after the sync finished is refused');
select is(private.load_google_calendar_sync_filter(pg_temp.u(41), pg_temp.u(81)), null,
  'the filter is not loaded after the sync finished');

-- An abandoned sign-in.
set local role provena_migrator;
insert into app.booking_connect_invitations(id, company_id, email, token_hash, status, created_by_member_id,
  correlation_id) values
  (pg_temp.u(91), pg_temp.u(21), 'ghm@example.test', repeat('a', 64), 'pending', pg_temp.u(11), pg_temp.u(91)),
  (pg_temp.u(92), pg_temp.u(21), 'gcal@example.test', repeat('b', 64), 'pending', pg_temp.u(11), pg_temp.u(92)),
  (pg_temp.u(93), pg_temp.u(22), 'gbhm@example.test', repeat('c', 64), 'pending', pg_temp.u(11), pg_temp.u(93));
insert into app.oauth_states(provider, state_hash, initiated_by_member_id, return_path, created_at, expires_at,
  consumed_at, booking_invitation_id) values
  ('calcom', repeat('1', 64), pg_temp.u(11), '/connect/calendar', now() - interval '2 hours',
    now() - interval '110 minutes', null, pg_temp.u(91)),
  ('google_calendar', repeat('2', 64), pg_temp.u(11), '/connect/calendar', now() - interval '30 minutes',
    now() - interval '20 minutes', null, pg_temp.u(91)),
  ('google_calendar', repeat('3', 64), pg_temp.u(11), '/connect/calendar', now() - interval '1 minute',
    now() + interval '9 minutes', null, pg_temp.u(92)),
  ('google_calendar', repeat('4', 64), pg_temp.u(11), '/connect/calendar', now() - interval '30 minutes',
    now() - interval '20 minutes', now() - interval '25 minutes', pg_temp.u(93));
set local role provena_web;
select is(private.load_abandoned_booking_oauth(repeat('a', 64)), 'google_calendar',
  'the latest sign-in that expired without returning names its provider');
select is(private.load_abandoned_booking_oauth(repeat('b', 64)), null,
  'a sign-in still within its state lifetime is not abandoned');
select is(private.load_abandoned_booking_oauth(repeat('c', 64)), null,
  'a sign-in that returned is not abandoned');
select is(private.load_abandoned_booking_oauth('not-a-hash'), null, 'a malformed token reads nothing');
set local role provena_migrator;
update app.booking_connect_invitations set status = 'revoked', revoked_at = now() where id = pg_temp.u(91);
set local role provena_web;
select is(private.load_abandoned_booking_oauth(repeat('a', 64)), null,
  'an invitation no longer pending or failed has nothing abandoned');
set local role provena_web;
select is(private.close_booking_oauth('calcom', repeat('3', 64)), 'unavailable',
  'a state closes only for the provider it was minted for');
select is(private.close_booking_oauth('google_calendar', repeat('3', 64)), 'closed',
  'a refused sign-in closes its state');
select is(private.load_abandoned_booking_oauth(repeat('b', 64)), null,
  'a refused sign-in is not abandoned once its state is closed');
select is(private.close_booking_oauth('google_calendar', repeat('3', 64)), 'unavailable',
  'a closed state cannot close again');
select is(private.close_booking_oauth('google_calendar', repeat('2', 64)), 'closed',
  'a sign-in that came back after its state expired closes too');
set local role provena_worker;
select throws_ok($$select private.load_abandoned_booking_oauth(repeat('a', 64))$$, '42501', null,
  'the worker cannot read the abandoned sign-in');

select * from finish();
rollback;
