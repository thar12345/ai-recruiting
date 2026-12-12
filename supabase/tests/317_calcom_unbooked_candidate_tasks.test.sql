-- Introduced candidates who have not booked after three business days raise one task.
begin;
select no_plan();

create function pg_temp.a(n integer) returns uuid language sql immutable as $fn$
  select ('31700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.booking(uid text, email text, status text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeId', 7,
    'attendeeEmails', pg_catalog.jsonb_build_array(email), 'provenaRef', null,
    'providerUpdatedAt', '2026-11-25T10:00:00Z');
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261126214200'
  and minimum_runtime_revision = '20261117030958'), 'the not-booked revision keeps the runtime floor');
select ok(pg_catalog.has_function_privilege('provena_worker', 'private.raise_unbooked_candidate_tasks(timestamptz,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web', 'private.raise_unbooked_candidate_tasks(timestamptz,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.calcom_business_days(timestamptz,timestamptz,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.candidacy_has_kept_booking(uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.role_has_connected_booking_provider(uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.close_unbooked_candidate_task()', 'EXECUTE'),
  'only the worker runs the sweep and the helpers stay ungranted');

-- Business days are counted in the Role's time zone, after the introduction day.
set local role provena_migrator;
select is(private.calcom_business_days('2026-11-20T15:00:00Z', '2026-11-25T15:00:00Z', 'America/New_York'), 3,
  'Friday to Wednesday is three business days');
select is(private.calcom_business_days('2026-11-23T15:00:00Z', '2026-11-25T23:00:00Z', 'America/New_York'), 2,
  'Monday to Wednesday is two');
select is(private.calcom_business_days('2026-11-23T03:00:00Z', '2026-11-25T15:00:00Z', 'America/New_York'), 3,
  'late Sunday in New York counts from Sunday, not Monday as in UTC');
select is(private.calcom_business_days('2026-11-25T15:00:00Z', '2026-11-25T20:00:00Z', 'UTC'), 0,
  'the introduction day itself does not count');
reset role;

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.a(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.a(11), pg_temp.a(1), 'unbooked-member@example.test', 'Unbooked Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.a(21), 'Unbooked Co', 'unbooked-co', 'UTC', pg_temp.a(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.a(31), pg_temp.a(21), 'Engineer', 'active', 'America/New_York', 'HM@example.test', pg_temp.a(11)),
  (pg_temp.a(32), pg_temp.a(21), 'Designer', 'active', 'America/New_York', 'other-hm@example.test', pg_temp.a(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.a(41), 'calcom', 'company', pg_temp.a(21)::text || ':hm@example.test', pg_temp.a(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.a(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.a(41), 'calcom', pg_temp.a(21), 'hm@example.test', 'api_key', pg_temp.envelope('a'), '1', pg_temp.envelope('s'));
insert into app.people(id, full_name) values
  (pg_temp.a(51), 'Ada Unbooked'), (pg_temp.a(52), 'Bo Booked'), (pg_temp.a(53), 'Cy Cancelled'),
  (pg_temp.a(54), 'Di Unconnected'), (pg_temp.a(55), 'Ed Interviewing'), (pg_temp.a(56), 'Fi Dismissed');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.a(51), 'personal', 'ada@example.test', 'ada@example.test', now(), now()),
  (pg_temp.a(52), 'personal', 'bo@example.test', 'bo@example.test', now(), now()),
  (pg_temp.a(53), 'personal', 'cy@example.test', 'cy@example.test', now(), now());
create temporary table fixture as
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'unbooked_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('ada', pg_temp.a(31), pg_temp.a(51)), ('bo', pg_temp.a(31), pg_temp.a(52)),
    ('cy', pg_temp.a(31), pg_temp.a(53)), ('di', pg_temp.a(32), pg_temp.a(54)),
    ('ed', pg_temp.a(31), pg_temp.a(55)), ('fi', pg_temp.a(31), pg_temp.a(56))) v(name, role_id, person_id);
-- An unknown Role zone is counted in UTC by the sweep rather than failing it.
update app.roles set time_zone = 'Not/AZone' where id = pg_temp.a(31);
update app.candidacies c set current_pipeline_state = (case when f.name = 'ed' then 'interviewing' else 'introduced' end)::app.candidate_pipeline_state
  from fixture f where f.candidacy_id = c.id;
grant select on fixture to provena_web, provena_worker;

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('bo1', 'bo@example.test', 'pending'), pg_temp.a(61))
  ->>'outcome', 'matched', 'Bo has a pending booking');
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('cy1', 'cy@example.test', 'cancelled'), pg_temp.a(62))
  ->>'outcome', 'matched', 'Cy''s only booking is cancelled');
select throws_ok($$select private.raise_unbooked_candidate_tasks(now(), 0)$$, '22023', null,
  'the sweep refuses an unbounded batch');
select is(private.raise_unbooked_candidate_tasks(now() + interval '1 day', 100),
  '{"schemaVersion":1,"raisedCount":0,"closedCount":0}'::jsonb, 'one business day in is too early');
select is(private.raise_unbooked_candidate_tasks(now() + interval '10 days', 100),
  '{"schemaVersion":1,"raisedCount":3,"closedCount":0}'::jsonb, 'three business days in, three tasks are raised');
set local role provena_migrator;
select is((select pg_catalog.array_agg(f.name order by f.name) from app.operator_tasks t
    join fixture f on f.candidacy_id = t.candidacy_id
  where t.type = 'candidate_not_booked' and t.status = 'open' and t.role_id = pg_temp.a(31) and t.company_id = pg_temp.a(21)),
  array['ada', 'cy', 'fi'],
  'only candidates without a kept booking whose hiring manager is connected, while introduced');
select ok(private.slack_task_is_visible((select id from app.operator_tasks where type = 'candidate_not_booked' limit 1),
  pg_temp.a(11)), 'the task shows on the Tasks page');
create temporary table fi_task on commit drop as select t.id from app.operator_tasks t
  join fixture f on f.candidacy_id = t.candidacy_id where f.name = 'fi' and t.type = 'candidate_not_booked';
grant select on fi_task to provena_web;
set local role provena_web;
select is(private.dismiss_operator_task(pg_temp.a(11), pg_temp.a(1), (select id from fi_task),
  pg_temp.a(71), pg_temp.a(72))->>'outcome', 'dismissed', 'a Member dismisses Fi''s task');
set local role provena_worker;
select is(private.raise_unbooked_candidate_tasks(now() + interval '11 days', 100)->>'raisedCount', '0',
  'a second sweep raises nothing again, and the dismissal stands');

-- A kept booking or a move out of introduced closes the task at once.
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('ada1', 'ada@example.test', 'accepted'), pg_temp.a(63))
  ->>'outcome', 'matched', 'Ada books');
set local role provena_migrator;
select is((select status from app.operator_tasks
  where dedupe_key = 'candidate_not_booked:' || (select candidacy_id from fixture where name = 'ada')), 'completed',
  'booking closes Ada''s task');
update app.candidacies set current_pipeline_state = 'rejected_by_client'
  where id = (select candidacy_id from fixture where name = 'cy');
select is((select status from app.operator_tasks
  where dedupe_key = 'candidate_not_booked:' || (select candidacy_id from fixture where name = 'cy')), 'completed',
  'moving on closes Cy''s task');

-- A restored task knows whether its cause is gone.
select is((select pg_catalog.jsonb_object_agg(f.name, private.slack_task_work_is_done(t.id))
  from app.operator_tasks t join fixture f on f.candidacy_id = t.candidacy_id where t.type = 'candidate_not_booked'),
  '{"ada": true, "cy": true, "fi": false}'::jsonb, 'booked and moved-on causes are gone; Fi still has not booked');

-- The sweep also closes a task whose cause is gone: a booked candidate, or a
-- hiring manager without a connected cal.com.
select private.raise_calcom_task('candidate_not_booked', 'candidate_not_booked:' || f.candidacy_id::text,
  pg_temp.a(21), (select role_id from app.candidacies where id = f.candidacy_id), f.candidacy_id)
  from fixture f where f.name in ('bo', 'di');
set local role provena_worker;
select is(private.raise_unbooked_candidate_tasks(now() + interval '12 days', 100),
  '{"schemaVersion":1,"raisedCount":0,"closedCount":2}'::jsonb,
  'the sweep closes tasks for a booked candidate and an unconnected hiring manager');

select * from finish();
rollback;
