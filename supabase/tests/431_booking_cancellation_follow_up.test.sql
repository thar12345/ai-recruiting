-- A cancellation raises its alert and task only when a stored, not-cancelled
-- booking of the candidacy becomes cancelled, and a newer kept booking for the
-- candidacy closes the cancelled-meeting task and counts as its work done.
begin;
select no_plan();

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('43100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.booking(uid text, emails text[], status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z', start_at text default '2030-12-01T15:00:00Z')
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', start_at, 'endAt', pg_catalog.to_jsonb(start_at::timestamptz + interval '30 minutes'),
    'eventTypeRef', null, 'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null,
    'providerUpdatedAt', updated);
$fn$;

-- 1. Revision, helper and grants.
select ok(exists(select 1 from app.schema_revisions where revision = '20261212034105'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the cancellation follow-up revision keeps the runtime floor');
select has_function('private', 'meeting_booking_was_rebooked', array['uuid'], 'the rebooking helper exists');
select ok(not exists(select 1 from (values ('public'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_backup')) r(name)
  cross join (values ('private.meeting_booking_was_rebooked(uuid)'), ('private.meeting_booking_follow_up()'),
    ('private.slack_task_work_is_done(uuid)')) f(signature)
  where r.name <> 'public' and pg_catalog.has_function_privilege(r.name, f.signature, 'EXECUTE')),
  'the helper, the trigger and the work-is-done check have no runtime grant');
select ok((select p.proacl is not null from pg_catalog.pg_proc p
    where p.oid = 'private.meeting_booking_was_rebooked(uuid)'::regprocedure)
  and not exists(select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
    where p.oid = 'private.meeting_booking_was_rebooked(uuid)'::regprocedure and a.grantee = 0),
  'and nothing is granted to public');

-- Fixtures: a cal.com hiring manager on Roles 31 and 33 and a Google hiring
-- manager on Role 32, all at one Company. Cy is a candidate on Roles 31 and
-- 33, so a booking of Cy's is ambiguous.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
create temporary table ids(name text primary key, id uuid) on commit drop;
grant select on ids to provena_web, provena_worker;
create function pg_temp.id(p_name text) returns uuid language sql stable as $fn$
  select id from pg_temp.ids where name = p_name;
$fn$;
grant execute on function pg_temp.id(text) to provena_web, provena_worker;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'cancel-member@example.test', 'Cancel Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Cancel Co', 'cancel-co', 'UTC', pg_temp.u(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Engineer', 'active', 'UTC', 'hm@example.test', pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(21), 'Analyst', 'active', 'UTC', 'ghm@example.test', pg_temp.u(11)),
  (pg_temp.u(33), pg_temp.u(21), 'Designer', 'active', 'UTC', 'hm@example.test', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(41), 'calcom', 'company', pg_temp.u(21)::text || ':hm@example.test', pg_temp.u(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11)),
  (pg_temp.u(42), 'google_calendar', 'company', pg_temp.u(21)::text || ':ghm@example.test', pg_temp.u(21),
    'Google Calendar', 'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.u(41), 'calcom', pg_temp.u(21), 'hm@example.test', 'api_key', pg_temp.envelope('a'), '41',
    pg_temp.envelope('s')),
  (pg_temp.u(42), 'google_calendar', pg_temp.u(21), 'ghm@example.test', 'oauth', pg_temp.envelope('g'), 'chan42',
    pg_temp.envelope('t'));
insert into app.people(id, full_name) values
  (pg_temp.u(51), 'Ada Synthetic'), (pg_temp.u(52), 'Bo Synthetic'), (pg_temp.u(53), 'Cy Synthetic'),
  (pg_temp.u(54), 'Dee Synthetic'), (pg_temp.u(55), 'Eve Synthetic'), (pg_temp.u(56), 'Gil Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
  select v.person_id, 'personal', v.email, v.email, now(), now()
  from (values (pg_temp.u(51), 'ada@example.test'), (pg_temp.u(52), 'bo@example.test'),
    (pg_temp.u(53), 'cy@example.test'), (pg_temp.u(54), 'dee@example.test'), (pg_temp.u(55), 'eve@example.test'),
    (pg_temp.u(56), 'gil@example.test')) v(person_id, email);
insert into ids
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null,
    'cancel_fixture', null, now(), null, null)).candidacy_id
  from (values ('ada', pg_temp.u(31), pg_temp.u(51)), ('bo', pg_temp.u(31), pg_temp.u(52)),
    ('cy_engineer', pg_temp.u(31), pg_temp.u(53)), ('cy_designer', pg_temp.u(33), pg_temp.u(53)),
    ('dee', pg_temp.u(31), pg_temp.u(54)), ('eve', pg_temp.u(31), pg_temp.u(55)),
    ('gil', pg_temp.u(32), pg_temp.u(56))) v(name, role_id, person_id);
-- Google counts an email match only for a candidacy introduced before the
-- event starts.
insert into app.candidate_state_events(candidacy_id, sequence_number, role_id, company_id, from_state, to_state,
  actor_kind, source_type, occurred_at)
select c.id, (select pg_catalog.max(e.sequence_number) + 1 from app.candidate_state_events e where e.candidacy_id = c.id),
  c.role_id, pg_temp.u(21), 'surfaced', 'introduced', 'system', 'cancel_fixture', '2026-11-10T00:00:00Z'
from ids i join app.candidacies c on c.id = i.id;
update app.candidacies c set current_pipeline_state = 'introduced',
  current_state_event_id = (select e.id from app.candidate_state_events e
    where e.candidacy_id = c.id and e.to_state = 'introduced' and e.source_type = 'cancel_fixture')
from ids i where c.id = i.id;

create function pg_temp.follow_up(p_uid text) returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('status', b.status,
    'booked', exists(select 1 from app.meeting_booking_alerts a where a.booking_id = b.id and a.kind = 'booked'),
    'cancelled', exists(select 1 from app.meeting_booking_alerts a where a.booking_id = b.id and a.kind = 'cancelled'),
    'task', (select t.status from app.operator_tasks t
      where t.dedupe_key = 'candidate_meeting_cancelled:' || b.id::text))
  from app.meeting_bookings b where b.booking_uid = p_uid;
$fn$;
create function pg_temp.cancelled_task(p_uid text) returns uuid language sql stable as $fn$
  select t.id from app.operator_tasks t join app.meeting_bookings b
    on t.dedupe_key = 'candidate_meeting_cancelled:' || b.id::text
  where b.booking_uid = p_uid;
$fn$;
-- Every apply runs in this one test transaction, so bookings that must read
-- as stored earlier are moved back in time.
create function pg_temp.store_earlier(p_uid text, p_by interval) returns void language sql as $fn$
  update app.meeting_bookings set created_at = created_at - p_by where booking_uid = p_uid;
$fn$;

-- 2. Google's first sync stores a meeting already cancelled: recorded, but
-- nothing announced.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(42),
    pg_temp.booking('gilcancelled', array['gil@example.test'], 'cancelled'), pg_temp.u(61))->>'outcome',
  'matched', 'a Google event cancelled before the first sync is stored for Gil');
set local role provena_migrator;
select is(pg_temp.follow_up('gilcancelled'),
  '{"status":"cancelled","booked":false,"cancelled":false,"task":null}'::jsonb,
  'a booking first stored as cancelled raises no cancelled alert and no cancelled-meeting task');
select is((select cancelled_at = created_at from app.meeting_bookings where booking_uid = 'gilcancelled'), true,
  'its cancellation is recorded in the transaction that stored it');

set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('adacancelled', array['ada@example.test'], 'cancelled'), pg_temp.u(62))->>'outcome',
  'matched', 'a cal.com booking of Ada''s arrives already cancelled');
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('adacancelled', array['ada@example.test'], 'cancelled', '2026-11-25T11:00:00Z'),
    pg_temp.u(62))->>'outcome',
  'updated', 'and arrives again');
set local role provena_migrator;
select is(pg_temp.follow_up('adacancelled'),
  '{"status":"cancelled","booked":false,"cancelled":false,"task":null}'::jsonb,
  'any provider''s booking first stored as cancelled stays quiet, however often it arrives');

-- 3. A Member links an ambiguous booking that was already cancelled: the
-- ambiguous task closes, and no cancellation is announced.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('cycancelled', array['cy@example.test'], 'cancelled'), pg_temp.u(63))->>'outcome',
  'ambiguous', 'Cy''s cancelled booking is ambiguous');
set local role provena_migrator;
insert into ids select 'cycancelled', id from app.meeting_bookings where booking_uid = 'cycancelled';
set local role provena_web;
select is(private.resolve_meeting_booking(pg_temp.u(11), pg_temp.u(1), pg_temp.id('cycancelled'), 'link',
    pg_temp.id('cy_engineer'), pg_temp.u(64))->>'outcome',
  'accepted', 'a Member links it to Cy''s Engineer candidacy');
set local role provena_migrator;
select is(pg_temp.follow_up('cycancelled'),
  '{"status":"cancelled","booked":false,"cancelled":false,"task":null}'::jsonb,
  'linking an already-cancelled booking raises no cancelled alert and no task');
select is((select t.status from app.operator_tasks t join app.meeting_bookings b
    on t.dedupe_key = 'booking_ambiguous:' || b.id::text where b.booking_uid = 'cycancelled'),
  'completed', 'and closes its ambiguous-booking task');

-- 4. A stored, accepted booking that becomes cancelled still raises both.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('bo1', array['bo@example.test']),
  pg_temp.u(65))->>'outcome', 'matched', 'Bo books');
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('bo1', array['bo@example.test'], 'cancelled', '2026-11-25T11:00:00Z'), pg_temp.u(65))->>'outcome',
  'updated', 'Bo cancels');
set local role provena_migrator;
select is(pg_temp.follow_up('bo1'),
  '{"status":"cancelled","booked":true,"cancelled":true,"task":"open"}'::jsonb,
  'an accepted booking that becomes cancelled raises the cancelled alert and an open cancelled-meeting task');
select is((select pg_catalog.jsonb_build_object('candidacy', candidacy_id = pg_temp.id('bo'), 'role', role_id = pg_temp.u(31))
    from app.operator_tasks where id = pg_temp.cancelled_task('bo1')),
  '{"candidacy":true,"role":true}'::jsonb, 'the task names Bo''s candidacy and Role');
select is(private.slack_task_work_is_done(pg_temp.cancelled_task('bo1')), false,
  'its work is not done while Bo has no newer booking');

-- 5. Bo rebooks: the new booking closes the task, and the work is done.
select lives_ok($$select pg_temp.store_earlier('bo1', interval '1 hour')$$, 'bo1 reads as stored 1 hour earlier');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('bo2', array['bo@example.test'],
    'accepted', '2026-11-25T12:00:00Z', '2030-12-03T15:00:00Z'), pg_temp.u(66))->>'outcome',
  'matched', 'Bo books again with a new booking');
set local role provena_migrator;
select is(pg_temp.follow_up('bo1') ->> 'task', 'completed', 'the rebooking closes the cancelled-meeting task');
select is(private.slack_task_work_is_done(pg_temp.cancelled_task('bo1')), true,
  'and the task''s work reads as done, so it cannot be restored');
select is(pg_temp.follow_up('bo2'),
  '{"status":"accepted","booked":true,"cancelled":false,"task":null}'::jsonb,
  'the new booking is announced as booked');

-- A pending rebooking counts too, and so does the task's own booking kept
-- again; a rescheduled original stays quiet.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('eve1', array['eve@example.test']),
  pg_temp.u(67))->>'outcome', 'matched', 'Eve books');
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('eve1', array['eve@example.test'], 'cancelled', '2026-11-25T11:00:00Z'), pg_temp.u(67))->>'outcome',
  'updated', 'Eve cancels');
set local role provena_migrator;
select lives_ok($$select pg_temp.store_earlier('eve1', interval '1 hour')$$, 'eve1 reads as stored 1 hour earlier');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('eve2', array['eve@example.test'],
    'pending', '2026-11-25T12:00:00Z', '2030-12-04T15:00:00Z'), pg_temp.u(68))->>'outcome',
  'matched', 'Eve books again, waiting for the host to confirm');
set local role provena_migrator;
select is(pg_temp.follow_up('eve1') ->> 'task', 'completed', 'a pending rebooking closes the task');

-- 6. An earlier meeting that still reads accepted is not a rebooking.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('dee0', array['dee@example.test'],
    'accepted', '2026-11-20T10:00:00Z', '2026-11-21T15:00:00Z'), pg_temp.u(69))->>'outcome',
  'matched', 'Dee had a first meeting');
set local role provena_migrator;
select lives_ok($$select pg_temp.store_earlier('dee0', interval '2 days')$$, 'dee0 reads as stored 2 days earlier');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('dee1', array['dee@example.test']),
  pg_temp.u(70))->>'outcome', 'matched', 'Dee books a second meeting');
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('dee1', array['dee@example.test'], 'cancelled', '2026-11-25T11:00:00Z'), pg_temp.u(70))->>'outcome',
  'updated', 'Dee cancels the second meeting');
set local role provena_migrator;
select is(pg_temp.follow_up('dee1') ->> 'task', 'open', 'the earlier meeting does not close the new task');
select is(private.slack_task_work_is_done(pg_temp.cancelled_task('dee1')), false,
  'and does not count as the task''s work done');
select is(private.meeting_booking_was_rebooked((select id from app.meeting_bookings where booking_uid = 'dee1')),
  false, 'the earlier meeting is not a rebooking');

-- A past meeting a later sync stores again, after the cancellation, is not a
-- rebooking either.
select lives_ok($$select pg_temp.store_earlier('dee1', interval '1 hour')$$, 'dee1 reads as stored 1 hour earlier');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('deepast', array['dee@example.test'],
    'accepted', '2026-11-26T10:00:00Z', '2026-11-15T15:00:00Z'), pg_temp.u(73))->>'outcome',
  'matched', 'a past meeting of Dee''s is stored after the cancellation');
set local role provena_migrator;
select is(pg_temp.follow_up('dee1') ->> 'task', 'open', 'a past meeting stored later does not close the task');
select is(private.slack_task_work_is_done(pg_temp.cancelled_task('dee1')), false,
  'and does not count as the task''s work done');

-- 7. The task's own booking kept again still closes it, as before.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('dee1', array['dee@example.test'], 'accepted', '2026-11-25T12:00:00Z'), pg_temp.u(70))->>'outcome',
  'updated', 'Dee takes the second meeting back');
set local role provena_migrator;
select is(pg_temp.follow_up('dee1') ->> 'task', 'completed', 'keeping the booking again closes its task');

-- 8. A cancellation that arrives after the candidate already rebooked is
-- announced but asks nothing of a Member.
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('ada1', array['ada@example.test']),
  pg_temp.u(71))->>'outcome', 'matched', 'Ada books');
set local role provena_migrator;
select lives_ok($$select pg_temp.store_earlier('ada1', interval '1 hour')$$, 'ada1 reads as stored 1 hour earlier');
set local role provena_worker;
select is(private.apply_meeting_booking(pg_temp.u(41), pg_temp.booking('ada2', array['ada@example.test'],
    'accepted', '2026-11-25T12:00:00Z', '2030-12-05T15:00:00Z'), pg_temp.u(72))->>'outcome',
  'matched', 'Ada books a new time before the old one''s cancellation arrives');
select is(private.apply_meeting_booking(pg_temp.u(41),
    pg_temp.booking('ada1', array['ada@example.test'], 'cancelled', '2026-11-25T13:00:00Z'), pg_temp.u(71))->>'outcome',
  'updated', 'the old booking''s cancellation arrives');
set local role provena_migrator;
select is(pg_temp.follow_up('ada1'),
  '{"status":"cancelled","booked":true,"cancelled":true,"task":null}'::jsonb,
  'the cancellation is announced, and no task is raised for a candidate who already rebooked');

select * from finish();
rollback;
