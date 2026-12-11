-- Calendly booking sync: a reschedule arrives as a cancellation naming its
-- successor and a creation naming its original, in either order; the worker
-- reads a webhook target that tells a removed connection from an unknown one,
-- and a sync context with the candidate emails a booking could match. A
-- reconnect that may have removed the live subscription leaves it degraded.
begin;
select plan(132);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.calendly_uid(tag text) returns text language sql immutable as $fn$
  select 'https://api.calendly.com/scheduled_events/EV' || tag || '/invitees/IN' || tag;
$fn$;
-- The common booking shape. The original time is 1 December, the rescheduled
-- time 3 December.
create function pg_temp.booking(uid text, emails text[], status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z', previous text default null, successor text default null,
  start_at text default '2026-12-01T15:00:00Z', end_at text default '2026-12-01T15:30:00Z')
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', previous, 'successorUid', successor,
    'status', status, 'startAt', start_at, 'endAt', end_at,
    'eventTypeRef', 'https://api.calendly.com/event_types/ETSYNTH',
    'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null, 'providerUpdatedAt', updated);
$fn$;
-- Calendly's invitee.canceled for a reschedule: the original's time, a later
-- update time than the successor's own creation.
create function pg_temp.reschedule_cancel(tag_from text, tag_to text, email text) returns jsonb
language sql immutable as $fn$
  select pg_temp.booking(pg_temp.calendly_uid(tag_from), array[email], 'rescheduled', '2026-11-26T10:00:00Z',
    null, pg_temp.calendly_uid(tag_to));
$fn$;
-- Calendly's invitee.created for the successor, created a moment before the
-- original was cancelled.
create function pg_temp.reschedule_create(tag_from text, tag_to text, email text) returns jsonb
language sql immutable as $fn$
  select pg_temp.booking(pg_temp.calendly_uid(tag_to), array[email], 'accepted', '2026-11-26T09:59:00Z',
    pg_temp.calendly_uid(tag_from), null, '2026-12-03T16:00:00Z', '2026-12-03T16:30:00Z');
$fn$;
create function pg_temp.keys(value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(value) k;
$fn$;

-- 1. The revision row and the doors.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211011906'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the Calendly booking sync revision keeps the runtime floor');
select has_function('private', 'load_booking_webhook_target', array['text', 'uuid'],
  'the webhook target door exists');
select has_function('private', 'load_booking_sync_context', array['uuid'], 'the sync context door exists');
select has_function('private', 'apply_meeting_booking_successor',
  array['uuid', 'text', 'text', 'text', 'text', 'timestamp with time zone', 'timestamp with time zone'],
  'the reschedule helper exists');

create temporary table other_roles(name text) on commit drop;
insert into other_roles values ('provena_web'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
  ('supabase_auth_admin'), ('provena_release_operator'), ('provena_backup');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker', d.signature, 'EXECUTE'))
    from (values ('private.load_booking_webhook_target(text,uuid)'), ('private.load_booking_sync_context(uuid)'),
      ('private.apply_meeting_booking(uuid,jsonb,uuid)')) d(signature)),
  'the worker can call the webhook target, sync context and booking doors');
select ok(not exists(select 1 from (values ('private.load_booking_webhook_target(text,uuid)'),
      ('private.load_booking_sync_context(uuid)'), ('private.apply_meeting_booking(uuid,jsonb,uuid)')) d(signature)
    cross join other_roles r where pg_catalog.has_function_privilege(r.name, d.signature, 'EXECUTE')),
  'no other role can call them');
select ok(not exists(select 1 from (select name from other_roles union all select 'provena_worker') r
    where pg_catalog.has_function_privilege(r.name,
      'private.apply_meeting_booking_successor(uuid,text,text,text,text,timestamptz,timestamptz)', 'EXECUTE')),
  'the reschedule helper has no runtime grant');
select function_privs_are('private', 'load_booking_webhook_target', array['text', 'uuid'], 'provena_web',
  array[]::text[], 'the web runtime cannot read a webhook target');
select function_privs_are('private', 'load_booking_sync_context', array['uuid'], 'authenticated',
  array[]::text[], 'the browser role cannot read a sync context');
select function_privs_are('private', 'load_booking_sync_context', array['uuid'], 'anon',
  array[]::text[], 'the anonymous role cannot read a sync context');

-- Fixtures. Company A: hm on Calendly, hmcal on cal.com, and four removed or
-- unfinished Calendly connections. Company B: one Role and one candidate.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_web, provena_worker;
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_web, provena_worker;
create function pg_temp.public_id(p_connection uuid) returns uuid language sql stable security definer as $fn$
  select public_id from app.provider_connections where id = p_connection;
$fn$;
grant execute on function pg_temp.public_id(uuid) to provena_worker;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'calendly-member@example.test', 'Calendly Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Calendly A Co', 'calendly-a-co', 'UTC', pg_temp.u(11)),
  (pg_temp.u(22), 'Calendly B Co', 'calendly-b-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Platform Engineer', 'active', 'UTC', 'hm@example.test', 'https://calendly.com/hm/intro', pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(21), 'Data Engineer', 'active', 'UTC', 'hmcal@example.test', 'https://cal.com/hmcal/intro', pg_temp.u(11)),
  (pg_temp.u(33), pg_temp.u(22), 'Engineer', 'active', 'UTC', 'hmb@example.test', 'https://calendly.com/hmb/intro', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, revoked_at, created_by_member_id) values
  (pg_temp.u(41), 'calendly', 'company', pg_temp.u(21)::text || ':hm@example.test', pg_temp.u(21), 'Calendly',
    'connected', '{}', '{}', now(), null, pg_temp.u(11)),
  (pg_temp.u(42), 'calcom', 'company', pg_temp.u(21)::text || ':hmcal@example.test', pg_temp.u(21), 'cal.com',
    'connected', '{}', '{}', now(), null, pg_temp.u(11)),
  (pg_temp.u(43), 'calendly', 'company', pg_temp.u(21)::text || ':gone@example.test', pg_temp.u(21), 'Calendly',
    'disconnected', '{}', '{}', null, null, pg_temp.u(11)),
  (pg_temp.u(44), 'calendly', 'company', pg_temp.u(21)::text || ':revoked@example.test', pg_temp.u(21), 'Calendly',
    'revoked', '{}', '{}', null, now(), pg_temp.u(11)),
  (pg_temp.u(45), 'calendly', 'company', pg_temp.u(21)::text || ':pending@example.test', pg_temp.u(21), 'Calendly',
    'pending', '{}', '{}', null, null, pg_temp.u(11)),
  (pg_temp.u(46), 'calendly', 'company', pg_temp.u(21)::text || ':failed@example.test', pg_temp.u(21), 'Calendly',
    'pending', '{}', '{}', null, null, pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, refresh_token_envelope, provider_user_id, subscription_id, subscription_creator,
  webhook_secret_envelope, retired_at) values
  (pg_temp.u(41), 'calendly', pg_temp.u(21), 'hm@example.test', 'oauth', pg_temp.envelope('access'),
    pg_temp.envelope('refresh'), 'https://api.calendly.com/users/USERA',
    'https://api.calendly.com/webhook_subscriptions/SUBA', 'https://api.calendly.com/users/USERA',
    pg_temp.envelope('secret'), null),
  (pg_temp.u(42), 'calcom', pg_temp.u(21), 'hmcal@example.test', 'api_key', pg_temp.envelope('calaccess'),
    null, '42', '42', null, pg_temp.envelope('calsecret'), null),
  (pg_temp.u(43), 'calendly', pg_temp.u(21), 'gone@example.test', 'oauth', null, null,
    'https://api.calendly.com/users/USERG', null, null, null, now() - interval '1 day'),
  (pg_temp.u(44), 'calendly', pg_temp.u(21), 'revoked@example.test', 'oauth', null, null,
    'https://api.calendly.com/users/USERR', null, null, null, null),
  (pg_temp.u(45), 'calendly', pg_temp.u(21), 'pending@example.test', 'oauth', null, null, null, null, null, null, null),
  (pg_temp.u(46), 'calendly', pg_temp.u(21), 'failed@example.test', 'oauth', null, null, null, null, null, null,
    now() - interval '1 hour');

-- Candidates. Ann, Ben, Cat, Dan, Eve, Gwen, Hugo and Jo are introduced on the Calendly
-- Role; Fay on the cal.com Role; Kim on both; Hal and Ida are client approved;
-- Gil is submitted; Lee is introduced at Company B.
insert into app.people(id, full_name) values
  (pg_temp.u(51), 'Ann Synthetic'), (pg_temp.u(52), 'Ben Synthetic'), (pg_temp.u(53), 'Cat Synthetic'),
  (pg_temp.u(54), 'Dan Synthetic'), (pg_temp.u(55), 'Eve Synthetic'), (pg_temp.u(56), 'Fay Synthetic'),
  (pg_temp.u(57), 'Gil Synthetic'), (pg_temp.u(58), 'Hal Synthetic'), (pg_temp.u(59), 'Ida Synthetic'),
  (pg_temp.u(60), 'Jo Synthetic'), (pg_temp.u(61), 'Kim Synthetic'), (pg_temp.u(62), 'Lee Synthetic'),
  (pg_temp.u(63), 'Gwen Synthetic'), (pg_temp.u(64), 'Hugo Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at,
  invalidated_at)
  select v.person_id, 'personal', v.email, v.email, now(), now(), v.invalidated_at
  from (values (pg_temp.u(51), 'ann@example.test', null::timestamptz), (pg_temp.u(52), 'ben@example.test', null),
    (pg_temp.u(53), 'cat@example.test', null), (pg_temp.u(54), 'dan@example.test', null),
    (pg_temp.u(55), 'eve@example.test', null), (pg_temp.u(56), 'fay@example.test', null),
    (pg_temp.u(57), 'gil@example.test', null), (pg_temp.u(58), 'hal@example.test', null),
    (pg_temp.u(59), 'ida@example.test', null), (pg_temp.u(60), 'jo@example.test', null),
    (pg_temp.u(60), 'jo.old@example.test', now()), (pg_temp.u(61), 'kim@example.test', null),
    (pg_temp.u(62), 'lee@example.test', null), (pg_temp.u(63), 'gwen@example.test', null),
    (pg_temp.u(64), 'hugo@example.test', null)) v(person_id, email, invalidated_at);
insert into ids
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'calendly_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('ann', pg_temp.u(31), pg_temp.u(51)), ('ben', pg_temp.u(31), pg_temp.u(52)),
    ('cat', pg_temp.u(31), pg_temp.u(53)), ('dan', pg_temp.u(31), pg_temp.u(54)), ('eve', pg_temp.u(31), pg_temp.u(55)),
    ('fay', pg_temp.u(32), pg_temp.u(56)), ('gil', pg_temp.u(31), pg_temp.u(57)), ('hal', pg_temp.u(31), pg_temp.u(58)),
    ('ida', pg_temp.u(31), pg_temp.u(59)), ('jo', pg_temp.u(31), pg_temp.u(60)), ('kim_a', pg_temp.u(31), pg_temp.u(61)),
    ('kim_b', pg_temp.u(32), pg_temp.u(61)), ('lee', pg_temp.u(33), pg_temp.u(62)),
    ('gwen', pg_temp.u(31), pg_temp.u(63)), ('hugo', pg_temp.u(31), pg_temp.u(64))) v(name, role_id, person_id);
update app.candidacies c set current_pipeline_state = 'introduced' from ids i
  where i.id = c.id and i.name in ('ann', 'ben', 'cat', 'dan', 'eve', 'fay', 'jo', 'kim_a', 'kim_b', 'lee', 'gwen', 'hugo');
update app.candidacies c set current_pipeline_state = 'client_approved' from ids i
  where i.id = c.id and i.name in ('hal', 'ida');
update app.candidacies c set current_pipeline_state = 'submitted' from ids i
  where i.id = c.id and i.name = 'gil';
delete from app.candidacy_booking_refs where candidacy_id = pg_temp.id('ida');

create function pg_temp.row_of(p_candidacy uuid) returns jsonb language sql stable security definer as $fn$
  select pg_catalog.jsonb_build_object('uid', b.booking_uid, 'previous', b.previous_uid, 'status', b.status,
    'start', b.start_at, 'updated', b.provider_updated_at, 'cancelledAt', b.cancelled_at)
  from app.meeting_bookings b where b.candidacy_id = p_candidacy;
$fn$;
create function pg_temp.follow_up(p_candidacy uuid) returns jsonb language sql stable security definer as $fn$
  select pg_catalog.jsonb_build_object(
    'rows', (select pg_catalog.count(*) from app.meeting_bookings b where b.candidacy_id = p_candidacy),
    'state', (select current_pipeline_state::text from app.candidacies where id = p_candidacy),
    'scheduledEvents', (select pg_catalog.count(*) from app.candidate_state_events e
      where e.candidacy_id = p_candidacy and e.to_state = 'scheduled'),
    'booked', (select pg_catalog.count(*) from app.meeting_booking_alerts a join app.meeting_bookings b
      on b.id = a.booking_id where b.candidacy_id = p_candidacy and a.kind = 'booked'),
    'cancelled', (select pg_catalog.count(*) from app.meeting_booking_alerts a join app.meeting_bookings b
      on b.id = a.booking_id where b.candidacy_id = p_candidacy and a.kind = 'cancelled'),
    'cancelledTask', exists(select 1 from app.operator_tasks t join app.meeting_bookings b
      on t.dedupe_key = 'candidate_meeting_cancelled:' || b.id::text where b.candidacy_id = p_candidacy));
$fn$;

-- 2. A reschedule whose cancellation arrives first, the original stored.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('ANN1'),
    array['ann@example.test']), pg_temp.u(71)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('ann'), 'matchState', 'matched',
    'transitioned', true),
  'Ann books and is scheduled');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('ANN1', 'ANN2', 'ann@example.test'),
    pg_temp.u(71)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'updated', 'candidacyId', pg_temp.id('ann'), 'matchState', 'matched',
    'transitioned', false),
  'the cancellation naming a successor updates the stored booking');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('ann')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('ANN2'), 'previous', pg_temp.calendly_uid('ANN1'),
    'status', 'rescheduled', 'start', '2026-12-01T15:00:00Z'::timestamptz,
    'updated', '2026-11-25T10:00:00Z'::timestamptz, 'cancelledAt', null),
  'the booking follows the successor uid as rescheduled with its old time and update time');
select is(pg_temp.follow_up(pg_temp.id('ann')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'the rescheduled booking raises no cancelled alert or task');
select ok(private.candidacy_has_kept_booking(pg_temp.id('ann')), 'the rescheduled booking still counts as kept');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('ANN1', 'ANN2', 'ann@example.test'),
    pg_temp.u(71)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'updated', 'candidacyId', pg_temp.id('ann'), 'matchState', 'matched',
    'transitioned', false),
  'the successor''s creation, though created before the cancellation, updates the booking');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('ann')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('ANN2'), 'previous', pg_temp.calendly_uid('ANN1'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'the booking is accepted at the new time');
select is(pg_temp.follow_up(pg_temp.id('ann')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'one booking, one scheduled move, one booked alert and nothing cancelled');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('ANN1', 'ANN2', 'ann@example.test'),
    pg_temp.u(71))->>'outcome', 'stale', 'a replayed cancellation is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('ANN1', 'ANN2', 'ann@example.test'),
    pg_temp.u(71))->>'transitioned', 'false', 'a replayed creation moves nothing');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('ann'))->>'status', 'accepted', 'the replays leave the booking accepted');
select is(pg_temp.follow_up(pg_temp.id('ann')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'and write no second move or alert');

-- 3. A reschedule whose creation arrives first, the original stored.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('BEN1'),
    array['ben@example.test']), pg_temp.u(72))->>'outcome', 'matched', 'Ben books');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('BEN1', 'BEN2', 'ben@example.test'),
    pg_temp.u(72))->>'outcome', 'updated', 'the successor''s creation updates the stored booking');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('BEN1', 'BEN2', 'ben@example.test'),
    pg_temp.u(72))->>'outcome', 'stale', 'the later cancellation of the original is stale');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('ben')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('BEN2'), 'previous', pg_temp.calendly_uid('BEN1'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'the booking ends on the successor uid, accepted at the new time');
select is(pg_temp.follow_up(pg_temp.id('ben')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'one booking, one scheduled move and nothing cancelled');

-- 4. A reschedule of a booking never stored, cancellation first: the
-- cancellation stores nothing, and the successor's creation matches as usual.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('CAT1', 'CAT2', 'cat@example.test'),
    pg_temp.u(73)), '{"outcome":"dropped"}'::jsonb,
  'the cancellation of an unstored original is dropped');
set local role provena_migrator;
select is(pg_temp.follow_up(pg_temp.id('cat')),
  '{"rows":0,"state":"introduced","scheduledEvents":0,"booked":0,"cancelled":0,"cancelledTask":false}'::jsonb,
  'nothing is stored for Cat, who stays introduced');
select ok(not exists(select 1 from app.meeting_bookings
    where booking_uid in (pg_temp.calendly_uid('CAT1'), pg_temp.calendly_uid('CAT2'))),
  'no booking is stored under either uid, matched or not');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('CAT1', 'CAT2', 'cat@example.test'),
    pg_temp.u(73)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('cat'), 'matchState', 'matched',
    'transitioned', true),
  'the successor''s creation is matched and moves the candidate');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('cat')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('CAT2'), 'previous', pg_temp.calendly_uid('CAT1'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'Cat''s booking is stored accepted on the successor uid at the new time');
select is(pg_temp.follow_up(pg_temp.id('cat')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'Cat moves from introduced to scheduled once, with one booked alert');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('CAT1', 'CAT2', 'cat@example.test'),
    pg_temp.u(73))->>'outcome', 'stale', 'a replayed cancellation is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('CAT1', 'CAT2', 'cat@example.test'),
    pg_temp.u(73))->>'transitioned', 'false', 'a replayed creation moves nothing');
set local role provena_migrator;
select is(pg_temp.follow_up(pg_temp.id('cat')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'the replays write nothing more');

-- 5. A reschedule of a booking never stored, creation first.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('DAN1', 'DAN2', 'dan@example.test'),
    pg_temp.u(74))->>'transitioned', 'true', 'the successor''s creation is matched and moves Dan');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('DAN1', 'DAN2', 'dan@example.test'),
    pg_temp.u(74))->>'outcome', 'stale', 'the cancellation of the original is stale');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('dan')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('DAN2'), 'previous', pg_temp.calendly_uid('DAN1'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'Dan''s booking stays accepted on the successor uid');
select is(pg_temp.follow_up(pg_temp.id('dan')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'one booking, one move and nothing cancelled');

-- 5b. Two reschedules in a row. The catch-up re-reads every earlier invitee
-- of the chain, each now reporting itself rescheduled to its successor, and
-- webhooks can be delivered again; none of that adds a booking.
-- Gwen: the first hop's cancellation arrives first, the second's creation.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('GW1'),
    array['gwen@example.test']), pg_temp.u(77))->>'outcome', 'matched', 'Gwen books');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('GW1', 'GW2', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'updated', 'the first reschedule''s cancellation moves her booking on');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('GW1', 'GW2', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'updated', 'and its successor''s creation accepts it');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('GW2', 'GW3', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'updated', 'the second reschedule''s creation moves it on again');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('GW2', 'GW3', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'stale', 'and its cancellation is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('GW1', 'GW2', 'gwen@example.test'),
    pg_temp.u(77)), '{"outcome":"dropped"}'::jsonb,
  'the catch-up''s report of the first invitee, rescheduled to the second, is dropped');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('GW2', 'GW3', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'stale', 'its report of the second invitee is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('GW1', 'GW2', 'gwen@example.test'),
    pg_temp.u(77))->>'outcome', 'stale', 'a replayed creation of the second invitee is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('GW2', 'GW3', 'gwen@example.test'),
    pg_temp.u(77))->>'transitioned', 'false', 'a replayed creation of the third invitee moves nothing');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('gwen')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('GW3'), 'previous', pg_temp.calendly_uid('GW2'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'Gwen keeps one booking, accepted on the third uid');
select is(pg_temp.follow_up(pg_temp.id('gwen')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'one booking, one move and nothing cancelled for Gwen');

-- Hugo: the first hop's creation arrives first, the second's cancellation.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('HU1'),
    array['hugo@example.test']), pg_temp.u(78))->>'outcome', 'matched', 'Hugo books');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('HU1', 'HU2', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'updated', 'the first reschedule''s creation moves his booking on');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('HU1', 'HU2', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'stale', 'and its cancellation is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('HU2', 'HU3', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'updated', 'the second reschedule''s cancellation moves it on again');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('hugo')) - 'start' - 'updated' - 'cancelledAt',
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('HU3'), 'previous', pg_temp.calendly_uid('HU2'),
    'status', 'rescheduled'),
  'Hugo''s booking waits on the third uid as rescheduled');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('HU2', 'HU3', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'updated', 'the third invitee''s creation accepts it');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('HU1', 'HU2', 'hugo@example.test'),
    pg_temp.u(78)), '{"outcome":"dropped"}'::jsonb, 'the catch-up''s report of the first invitee is dropped');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_cancel('HU2', 'HU3', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'stale', 'its report of the second invitee is stale');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.reschedule_create('HU1', 'HU2', 'hugo@example.test'),
    pg_temp.u(78))->>'outcome', 'stale', 'a replayed creation of the second invitee is stale');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('hugo')),
  pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('HU3'), 'previous', pg_temp.calendly_uid('HU2'),
    'status', 'accepted', 'start', '2026-12-03T16:00:00Z'::timestamptz,
    'updated', '2026-11-26T09:59:00Z'::timestamptz, 'cancelledAt', null),
  'Hugo keeps one booking, accepted on the third uid');
select is(pg_temp.follow_up(pg_temp.id('hugo')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'one booking, one move and nothing cancelled for Hugo');

select is((select pg_catalog.array_agg(b.booking_uid order by b.booking_uid collate "C") from app.meeting_bookings b
    where b.booking_uid ~ '/EV(GW|HU)[0-9]/'),
  array[pg_temp.calendly_uid('GW3'), pg_temp.calendly_uid('HU3')],
  'the two chains keep exactly one booking each, on their last uid');
select ok(not exists(select 1 from app.meeting_bookings where company_id = pg_temp.u(21) and candidacy_id is null)
    and not exists(select 1 from app.operator_tasks where type = 'booking_ambiguous' and company_id = pg_temp.u(21)),
  'no booking without a candidacy and no ambiguous-booking task is raised');

-- 6. A successor is refused anywhere but on a rescheduled booking.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('EVE1'),
    array['eve@example.test'], 'accepted', '2026-11-26T10:00:00Z', null, pg_temp.calendly_uid('EVE2')),
    pg_temp.u(75))->>'outcome', 'invalid', 'an accepted booking with a successor is invalid');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('EVE1'),
    array['eve@example.test'], 'cancelled', '2026-11-26T10:00:00Z', null, pg_temp.calendly_uid('EVE2')),
    pg_temp.u(75))->>'outcome', 'invalid', 'a cancelled booking with a successor is invalid');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('EVE1'),
    array['eve@example.test'], 'rescheduled', '2026-11-26T10:00:00Z', null, 'eve2'),
    pg_temp.u(75))->>'outcome', 'invalid', 'a malformed successor uid is invalid');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('EVE1'),
    array['eve@example.test'], 'rescheduled', '2026-11-26T10:00:00Z', null, pg_temp.calendly_uid('EVE1')),
    pg_temp.u(75))->>'outcome', 'invalid', 'a booking cannot succeed itself');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking(pg_temp.calendly_uid('EVE1'),
    array['eve@example.test'], 'rescheduled', '2026-11-26T10:00:00Z', pg_temp.calendly_uid('EVE0'),
    pg_temp.calendly_uid('EVE0')), pg_temp.u(75))->>'outcome', 'invalid',
  'a successor cannot be the booking it replaced');
select is(private.apply_meeting_booking(pg_temp.u(41), pg_catalog.jsonb_build_object('uid', pg_temp.calendly_uid('ANN2'),
    'status', 'cancelled', 'successorUid', pg_temp.calendly_uid('ANN3')), pg_temp.u(75))->>'outcome', 'invalid',
  'a tombstone with a successor is invalid');
set local role provena_migrator;
select is(pg_temp.follow_up(pg_temp.id('eve'))->'rows', '0'::jsonb, 'the refusals store nothing for Eve');
select is(pg_temp.row_of(pg_temp.id('ann'))->>'status', 'accepted', 'and leave Ann''s booking alone');

-- 7. cal.com, which never sends a successor, applies as before.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(42), pg_temp.booking('fayone', array['fay@example.test'])
    - 'successorUid' - 'eventTypeRef', pg_temp.u(76)) - 'bookingId',
  pg_catalog.jsonb_build_object('outcome', 'matched', 'candidacyId', pg_temp.id('fay'), 'matchState', 'matched',
    'transitioned', true),
  'a cal.com booking without a successor is matched and moves Fay');
select is(private.apply_meeting_booking(pg_temp.u(42), pg_temp.booking('faytwo', array['fay@example.test'],
    'accepted', '2026-11-26T10:00:00Z', 'fayone', null, '2026-12-03T16:00:00Z', '2026-12-03T16:30:00Z')
    - 'successorUid', pg_temp.u(76))->>'outcome', 'updated', 'a cal.com reschedule naming its original updates it');
select is(private.apply_meeting_booking(pg_temp.u(42), pg_temp.booking('fayone', array['fay@example.test'],
    'cancelled', '2026-11-26T10:01:00Z') - 'successorUid', pg_temp.u(76))->>'outcome', 'stale',
  'the cancelled original of a cal.com reschedule is stale');
select is(private.apply_meeting_booking(pg_temp.u(42), pg_temp.booking('faytwo', array['fay@example.test'],
    'accepted', '2026-11-26T10:02:00Z', 'fayone') - 'successorUid' || '{"unknownKey":true}'::jsonb,
    pg_temp.u(76))->>'outcome', 'updated', 'an unknown key is still ignored');
select is(pg_temp.keys(private.apply_calcom_booking(pg_temp.u(42), pg_catalog.jsonb_build_object('uid', 'faytwo',
    'previousUid', 'fayone', 'status', 'accepted', 'startAt', '2026-12-03T16:00:00Z', 'endAt', '2026-12-03T16:30:00Z',
    'eventTypeId', 7, 'attendeeEmails', '["fay@example.test"]'::jsonb, 'provenaRef', null,
    'providerUpdatedAt', '2026-11-26T10:03:00Z'), pg_temp.u(76))),
  array['bookingId', 'candidacyId', 'matchState', 'outcome'],
  'the cal.com booking wrapper keeps its update keys');
set local role provena_migrator;
select is(pg_temp.row_of(pg_temp.id('fay')),
  pg_catalog.jsonb_build_object('uid', 'faytwo', 'previous', 'fayone', 'status', 'accepted',
    'start', '2026-12-03T16:00:00Z'::timestamptz, 'updated', '2026-11-26T10:03:00Z'::timestamptz, 'cancelledAt', null),
  'the cal.com booking follows its new uid as before');
select is(pg_temp.follow_up(pg_temp.id('fay')),
  '{"rows":1,"state":"scheduled","scheduledEvents":1,"booked":1,"cancelled":0,"cancelledTask":false}'::jsonb,
  'Fay moves once and nothing is cancelled');

-- 8. The webhook target.
set local role provena_worker;
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(41))),
  pg_catalog.jsonb_build_object('outcome', 'live', 'connectionId', pg_temp.u(41),
    'secretEnvelope', pg_temp.envelope('secret'), 'subscriptionCreator', 'https://api.calendly.com/users/USERA'),
  'a connected Calendly connection is live with its secret and subscription creator');
select is(private.load_booking_webhook_target('calcom', pg_temp.public_id(pg_temp.u(42))),
  pg_catalog.jsonb_build_object('outcome', 'live', 'connectionId', pg_temp.u(42),
    'secretEnvelope', pg_temp.envelope('calsecret'), 'subscriptionCreator', null),
  'a connected cal.com connection is live with no subscription creator');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(41))),
  private.load_booking_webhook_secret('calendly', pg_temp.public_id(pg_temp.u(41)))
    || '{"outcome":"live","subscriptionCreator":"https://api.calendly.com/users/USERA"}'::jsonb,
  'a live target carries what the webhook secret read returns');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(43))),
  '{"outcome":"gone"}'::jsonb, 'a disconnected connection is gone');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(44))),
  '{"outcome":"gone"}'::jsonb, 'a revoked connection is gone');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(46))),
  '{"outcome":"gone"}'::jsonb, 'a retired connection whose setup failed is gone');
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(45))),
  '{"outcome":"unknown"}'::jsonb, 'a connection still being set up is unknown');
select is(private.load_booking_webhook_target('calcom', pg_temp.public_id(pg_temp.u(41))),
  '{"outcome":"unknown"}'::jsonb, 'another provider''s connection is unknown');
select is(private.load_booking_webhook_target('calcom', pg_temp.public_id(pg_temp.u(43))),
  '{"outcome":"unknown"}'::jsonb, 'another provider''s removed connection is unknown, not gone');
select is(private.load_booking_webhook_target('calendly', pg_temp.u(99)),
  '{"outcome":"unknown"}'::jsonb, 'an unknown public id is unknown');
select is(private.load_booking_webhook_target('calendly', null),
  '{"outcome":"unknown"}'::jsonb, 'a missing public id is unknown');
set local role provena_migrator;
update app.provider_connections set status = 'degraded' where id = pg_temp.u(41);
set local role provena_worker;
select is(private.load_booking_webhook_target('calendly', pg_temp.public_id(pg_temp.u(41)))->>'outcome', 'live',
  'a degraded connection is still live');
set local role provena_migrator;
update app.provider_connections set status = 'connected' where id = pg_temp.u(41);
update app.booking_accounts set subscription_id = null, webhook_secret_envelope = null
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.load_booking_webhook_target('calcom', pg_temp.public_id(pg_temp.u(42))),
  '{"outcome":"unknown"}'::jsonb, 'a connected connection without a secret is unknown');
set local role provena_migrator;
update app.booking_accounts set subscription_id = '42', webhook_secret_envelope = pg_temp.envelope('calsecret')
where provider_connection_id = pg_temp.u(42);

-- 9. The sync context.
set local role provena_worker;
select is(pg_temp.keys(private.load_booking_sync_context(pg_temp.u(41))),
  array['candidateEmails', 'connectionPublicId', 'providerUserId', 'subscriptionCreator', 'subscriptionId'],
  'the sync context carries exactly its five keys');
select is(private.load_booking_sync_context(pg_temp.u(41)) - 'candidateEmails',
  pg_catalog.jsonb_build_object('connectionPublicId', pg_temp.public_id(pg_temp.u(41)),
    'providerUserId', 'https://api.calendly.com/users/USERA',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBA',
    'subscriptionCreator', 'https://api.calendly.com/users/USERA'),
  'it names the connected user and the subscription');
select is(private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails',
  '["ann@example.test", "ben@example.test", "cat@example.test", "dan@example.test", "eve@example.test", "fay@example.test", "gwen@example.test", "hal@example.test", "hugo@example.test", "jo@example.test", "kim@example.test"]'::jsonb,
  'the candidate emails are the Company''s matchable candidates, deduplicated and sorted');
select ok(not (private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails' ? 'lee@example.test'),
  'a candidate at another Company is left out');
select ok(not (private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails' ? 'gil@example.test'),
  'a candidate before client approval is left out');
select ok((private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails' ? 'hal@example.test')
    and not (private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails' ? 'ida@example.test'),
  'a client approved candidate is included only with a booking reference');
select ok(not (private.load_booking_sync_context(pg_temp.u(41))->'candidateEmails' ? 'jo.old@example.test'),
  'an invalidated email is left out');
select is(private.load_booking_sync_context(pg_temp.u(42))->>'providerUserId', '42',
  'a cal.com connection has a sync context too');
select is(private.load_booking_sync_context(pg_temp.u(43)), null::jsonb, 'a disconnected connection has none');
select is(private.load_booking_sync_context(pg_temp.u(44)), null::jsonb, 'a revoked connection has none');
select is(private.load_booking_sync_context(pg_temp.u(45)), null::jsonb, 'a connection being set up has none');
select is(private.load_booking_sync_context(pg_temp.u(99)), null::jsonb, 'an unknown connection has none');
set local role provena_migrator;
update app.booking_accounts set retired_at = now() where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.load_booking_sync_context(pg_temp.u(42)), null::jsonb,
  'a retired connection has none even while it reads connected');
set local role provena_migrator;
update app.booking_accounts set retired_at = null where provider_connection_id = pg_temp.u(42);

-- 10. Only the worker can read them.
set local role provena_web;
select throws_ok($$select private.load_booking_webhook_target('calendly', pg_temp.u(99))$$, '42501', null,
  'the web runtime is refused the webhook target');
select throws_ok($$select private.load_booking_sync_context(pg_temp.u(41))$$, '42501', null,
  'the web runtime is refused the sync context');
reset role;
set local role authenticated;
select throws_ok($$select private.load_booking_sync_context(pg_temp.u(41))$$, '42501', null,
  'the browser role is refused the sync context');

-- 11. A reconnect that may have removed the live subscription degrades it.
reset role;
set local role provena_migrator;
create function pg_temp.claim_setup(p_connection uuid, p_token uuid) returns void language sql as $fn$
  update app.booking_accounts set work_operation = 'setup', work_status = 'claimed', claim_token = p_token,
    claimed_at = now(), attempt_count = 1, pending_credential_envelope = pg_temp.envelope('code')
  where provider_connection_id = p_connection;
$fn$;
create function pg_temp.unhealthy_open(p_connection uuid) returns boolean language sql stable as $fn$
  select exists(select 1 from app.operator_tasks
    where dedupe_key = 'booking_connection_unhealthy:' || p_connection::text and status = 'open');
$fn$;
grant execute on function pg_temp.unhealthy_open(uuid) to provena_worker;
select pg_temp.claim_setup(pg_temp.u(41), pg_temp.u(81));
update app.booking_accounts set reconcile_claim_token = pg_temp.u(86), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(41), pg_temp.u(81),
  '{"outcome":"failed","errorCode":"calendly_oauth_rejected","retryable":false,"credentialConsumed":true}'),
  'settled', 'a reconnect refused at its code settles');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(41)), 'connected',
  'a reconnect refused before the subscription leaves the live connection connected');
select ok(not pg_temp.unhealthy_open(pg_temp.u(41)), 'and raises no unhealthy task');
select is((select reconcile_claim_token from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  pg_temp.u(86), 'and leaves a catch-up in flight its claim');
select ok((select subscription_lost_at is null from app.booking_accounts where provider_connection_id = pg_temp.u(41)),
  'nor marks its subscription lost');
select pg_temp.claim_setup(pg_temp.u(41), pg_temp.u(82));
-- A catch-up claimed before the reconnect removed the old subscription.
update app.booking_accounts set reconcile_claim_token = pg_temp.u(84), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(41), pg_temp.u(82),
  '{"outcome":"failed","errorCode":"calendly_unavailable","retryable":true,"credentialConsumed":true,"subscriptionAtRisk":true}'),
  'settled', 'a reconnect that failed at the subscription settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status, 'error', c.last_error_code,
    'subscription', a.subscription_id, 'work', a.work_status, 'retired', a.retired_at is not null)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.id = pg_temp.u(41)),
  '{"status":"degraded","error":"calendly_unavailable","subscription":"https://api.calendly.com/webhook_subscriptions/SUBA","work":"idle","retired":false}'::jsonb,
  'it leaves the connection degraded, still naming its subscription and still live');
select ok(pg_temp.unhealthy_open(pg_temp.u(41)), 'and raises an unhealthy task');
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(84),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null}'), 'claim_lost',
  'a catch-up that read the old subscription can no longer report it healthy');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(41)), 'degraded',
  'so the connection stays degraded');
select ok((select subscription_lost_at is not null from app.booking_accounts
  where provider_connection_id = pg_temp.u(41)), 'and its subscription is marked lost');
update app.booking_accounts set reconcile_claim_token = pg_temp.u(87), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(41), pg_temp.u(87),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null}'), 'settled',
  'a later catch-up that read its bookings settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'error', last_error_code)
  from app.provider_connections where id = pg_temp.u(41)),
  '{"status":"degraded","error":"calendly_unavailable"}'::jsonb,
  'but leaves a connection whose subscription is lost degraded with its error');
select ok(pg_temp.unhealthy_open(pg_temp.u(41)), 'and its unhealthy task open');
select pg_temp.claim_setup(pg_temp.u(41), pg_temp.u(88));
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(41), pg_temp.u(88), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access2'),
    'refreshTokenEnvelope', pg_temp.envelope('refresh2'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z',
    'providerUserId', 'https://api.calendly.com/users/USERA', 'providerEmail', 'hm@example.test',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBA2',
    'subscriptionCreator', 'https://api.calendly.com/users/USERA',
    'webhookSecretEnvelope', pg_temp.envelope('secret2'))), 'settled', 'a later reconnect succeeds');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', c.status, 'lost', a.subscription_lost_at)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.id = pg_temp.u(41)),
  '{"status":"connected","lost":null}'::jsonb, 'which clears the mark and connects it');
select ok(not pg_temp.unhealthy_open(pg_temp.u(41)), 'and closes its unhealthy task');
-- cal.com never marks a subscription lost, so a catch-up heals it as before.
update app.provider_connections set status = 'degraded', last_error_code = 'calcom_unavailable'
where id = pg_temp.u(42);
update app.booking_accounts set reconcile_claim_token = pg_temp.u(89), reconcile_claimed_at = now()
where provider_connection_id = pg_temp.u(42);
set local role provena_worker;
select is(private.finish_booking_sync(pg_temp.u(42), pg_temp.u(89),
  '{"outcome":"reconciled","cursor":"2026-12-01T00:00:00Z","syncToken":null}'), 'settled',
  'a cal.com catch-up settles');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'error', last_error_code)
  from app.provider_connections where id = pg_temp.u(42)),
  '{"status":"connected","error":null}'::jsonb, 'and a degraded cal.com connection is healthy again');
-- A teardown clears the mark along with the subscription it names.
update app.booking_accounts set subscription_lost_at = now(), work_operation = 'teardown', work_status = 'claimed',
  claim_token = pg_temp.u(90), claimed_at = now(), attempt_count = 1
where provider_connection_id = pg_temp.u(41);
set local role provena_worker;
select is(private.settle_booking_connection_work(pg_temp.u(41), pg_temp.u(90), '{"outcome":"torn_down"}'),
  'settled', 'a teardown of a connection whose subscription is marked lost settles');
set local role provena_migrator;
select ok((select subscription_lost_at is null and subscription_id is null from app.booking_accounts
  where provider_connection_id = pg_temp.u(41)), 'and clears the mark with the subscription');

select pg_temp.claim_setup(pg_temp.u(45), pg_temp.u(83));
set local role provena_worker;
select throws_ok(format($$select private.settle_booking_connection_work(%L, %L, %L::jsonb)$$,
  pg_temp.u(45), pg_temp.u(83), pg_catalog.jsonb_build_object(
    'outcome', 'connected', 'accessTokenEnvelope', pg_temp.envelope('access'),
    'refreshTokenEnvelope', pg_temp.envelope('refresh'), 'accessTokenExpiresAt', '2026-12-31T00:00:00Z',
    'providerUserId', 'https://api.calendly.com/users/USERP', 'providerEmail', 'pending@example.test',
    'subscriptionId', 'https://api.calendly.com/webhook_subscriptions/SUBP',
    'webhookSecretEnvelope', pg_temp.envelope('secret'))),
  'P0001', 'booking settlement is malformed', 'a Calendly connection is never settled without its creator');
select is(private.settle_booking_connection_work(pg_temp.u(45), pg_temp.u(83),
  '{"outcome":"failed","errorCode":"calendly_unavailable","retryable":true,"credentialConsumed":true,"subscriptionAtRisk":true}'),
  'settled', 'a first setup that failed at the subscription settles');
set local role provena_migrator;
select is((select status::text from app.provider_connections where id = pg_temp.u(45)), 'pending',
  'a first setup has no live connection to degrade');

select * from finish();
rollback;
