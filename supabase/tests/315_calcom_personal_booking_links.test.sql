-- A candidate's personal booking link resolves to them only at their own Company,
-- and an accepted booking moves an introduced candidacy to scheduled.
begin;
select no_plan();

create function pg_temp.p(n integer) returns uuid language sql immutable as $fn$
  select ('31500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.booking(uid text, emails text[], ref text, status text default 'accepted')
returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeId', 7,
    'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', ref,
    'providerUpdatedAt', '2026-11-25T10:00:00Z');
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261126214000'
  and minimum_runtime_revision = '20261117030958' and release_sha is null),
  'the personal link revision keeps the runtime floor');
select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.candidacy_booking_refs'::regclass)
  and not pg_catalog.has_table_privilege('provena_web', 'app.candidacy_booking_refs', 'select')
  and not pg_catalog.has_table_privilege('provena_worker', 'app.candidacy_booking_refs', 'select'),
  'booking references are reachable only through doors');
select ok(not exists(
  select 1 from (values ('private.new_booking_ref()'), ('private.candidacy_scheduling_url(uuid,text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('provena_web'), ('provena_worker')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'the link helpers have no grant');

grant provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.p(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.p(11), pg_temp.p(1), 'links-member@example.test', 'Links Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.p(21), 'Links Co', 'links-co', 'UTC', pg_temp.p(11)),
  (pg_temp.p(22), 'Other Links Co', 'other-links-co', 'UTC', pg_temp.p(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.p(31), pg_temp.p(21), 'Engineer', 'active', 'UTC', 'hm@example.test', 'https://cal.com/hm/intro', pg_temp.p(11)),
  (pg_temp.p(32), pg_temp.p(22), 'Analyst', 'active', 'UTC', 'other@example.test', 'https://cal.com/other/intro', pg_temp.p(11)),
  (pg_temp.p(33), pg_temp.p(21), 'Designer', 'active', 'UTC', 'hm@example.test', 'https://calendly.com/hm/intro', pg_temp.p(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.p(41), 'calcom', 'company', pg_temp.p(21)::text || ':hm@example.test', pg_temp.p(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.p(11)),
  (pg_temp.p(42), 'calcom', 'company', pg_temp.p(22)::text || ':other@example.test', pg_temp.p(22), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.p(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.p(41), 'calcom', pg_temp.p(21), 'hm@example.test', 'api_key', pg_temp.envelope('a'), '1', pg_temp.envelope('s')),
  (pg_temp.p(42), 'calcom', pg_temp.p(22), 'other@example.test', 'api_key', pg_temp.envelope('b'), '2', pg_temp.envelope('t'));
insert into app.people(id, full_name) values
  (pg_temp.p(51), 'Ada Synthetic'), (pg_temp.p(52), 'Bo Synthetic'), (pg_temp.p(53), 'Cy Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.p(51), 'personal', 'ada@example.test', 'ada@example.test', now(), now()),
  (pg_temp.p(52), 'personal', 'bo@example.test', 'bo@example.test', now(), now()),
  (pg_temp.p(53), 'personal', 'cy@example.test', 'cy@example.test', now(), now());
create temporary table fixture as
  select v.name, v.role_id,
    (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'links_fixture', null,
      now(), null, null)).candidacy_id
  from (values ('ada', pg_temp.p(31), pg_temp.p(51)), ('bo', pg_temp.p(32), pg_temp.p(52)),
    ('cy', pg_temp.p(31), pg_temp.p(53)), ('ada_designer', pg_temp.p(33), pg_temp.p(51))) v(name, role_id, person_id);
select is((select pg_catalog.count(*)::integer from app.candidacy_booking_refs r join fixture f using (candidacy_id)), 0,
  'a sourced candidacy has no booking reference');
update app.candidacies c set current_pipeline_state = 'introduced' from fixture f
  where f.candidacy_id = c.id and f.name in ('ada', 'bo', 'ada_designer');
update app.candidacies c set current_pipeline_state = 'interviewing' from fixture f
  where f.candidacy_id = c.id and f.name = 'cy';
select is((select pg_catalog.count(*)::integer from app.candidacy_booking_refs r join fixture f using (candidacy_id)
  where f.name in ('ada', 'bo', 'ada_designer')), 3, 'introduced candidacies get a reference');
select ok((select bool_and(ref ~ '^[A-Za-z0-9_-]{22}$') from app.candidacy_booking_refs), 'references are 22-character base64url');
create temporary table refs as
  select f.name, r.ref from fixture f join app.candidacy_booking_refs r using (candidacy_id);
grant select on fixture, refs to provena_worker;

select is(private.candidacy_scheduling_url((select candidacy_id from fixture where name = 'ada'), 'https://cal.com/hm/intro'),
  'https://cal.com/hm/intro?metadata[provena_ref]=' || (select ref from refs where name = 'ada'),
  'a connected hiring manager''s cal.com link carries the candidate''s reference');
select is(private.candidacy_scheduling_url((select candidacy_id from fixture where name = 'ada_designer'), 'https://calendly.com/hm/intro'),
  'https://calendly.com/hm/intro', 'a non-cal.com link is left alone');
select is(private.candidacy_scheduling_url((select candidacy_id from fixture where name = 'ada'), null), null,
  'no link stays no link');
update app.provider_connections set status = 'disconnected' where id = pg_temp.p(41);
select is(private.candidacy_scheduling_url((select candidacy_id from fixture where name = 'ada'), 'https://cal.com/hm/intro'),
  'https://cal.com/hm/intro', 'without a live connection the plain link is kept');
update app.provider_connections set status = 'connected' where id = pg_temp.p(41);
select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.load_triage_thread_without_channel(uuid,uuid,uuid)'::regprocedure), 'candidacy_scheduling_url') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.load_triage_thread(uuid,uuid,uuid)'::regprocedure), 'load_triage_thread_without_channel') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
  'private.claim_message_draft(uuid)'::regprocedure), 'candidacy_scheduling_url') > 0,
  'the intro thread and the drafter both use the personal link');

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.p(41),
  pg_temp.booking('ref1', array['someone-else@example.test'], (select ref from refs where name = 'bo')), pg_temp.p(61))
  ->>'outcome', 'dropped', 'another Company''s reference matches nothing here');
select is((private.apply_calcom_booking(pg_temp.p(41),
  pg_temp.booking('ref2', array['booked-with-another-address@example.test'], (select ref from refs where name = 'ada')),
  pg_temp.p(62)) - 'bookingId'),
  pg_catalog.jsonb_build_object('outcome', 'matched', 'transitioned', true, 'matchState', 'matched',
    'candidacyId', (select candidacy_id from fixture where name = 'ada')),
  'the candidate''s own reference matches without their email and moves them to scheduled');
select is(private.apply_calcom_booking(pg_temp.p(41),
  pg_temp.booking('ref2', array['booked-with-another-address@example.test'], (select ref from refs where name = 'ada')),
  pg_temp.p(62))->>'outcome', 'updated', 'a replayed delivery updates and does not move again');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('state', c.current_pipeline_state::text, 'actor', e.actor_kind::text,
    'source', e.source_type, 'connection', e.actor_provider_connection_id = pg_temp.p(41))
  from fixture f join app.candidacies c on c.id = f.candidacy_id
  join app.candidate_state_events e on e.id = c.current_state_event_id where f.name = 'ada'),
  '{"state":"scheduled","actor":"provider","source":"meeting_booking","connection":true}'::jsonb,
  'the move is recorded as the provider from the booking');
select is((select match_method from app.meeting_bookings where booking_uid = 'ref2'), 'ref', 'the match records its method');
select is((select provena_ref from app.meeting_bookings where booking_uid = 'ref2'),
  (select ref from refs where name = 'ada'), 'a reference match stores the reference');
select is((select pg_catalog.count(*)::integer from app.meeting_bookings
  where match_method = 'email' and provena_ref is not null), 0, 'an email match stores no reference');
select is((select attendee_email from app.meeting_bookings where booking_uid = 'ref2'), null,
  'an attendee address that is not the candidate''s is not stored');

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.p(41), pg_temp.booking('cy1', array['cy@example.test'], null), pg_temp.p(63))
  ->>'transitioned', 'false', 'a candidacy past introduced is recorded and not moved');
select is(private.apply_calcom_booking(pg_temp.p(41),
  pg_temp.booking('pending1', array['x@example.test'], (select ref from refs where name = 'ada_designer'), 'pending'),
  pg_temp.p(64))->>'transitioned', 'false', 'a booking awaiting confirmation does not move the candidacy');
set local role provena_migrator;
select is((select current_pipeline_state::text from app.candidacies c join fixture f on f.candidacy_id = c.id
  where f.name = 'cy'), 'interviewing', 'the later stage is left alone');
select is((select current_pipeline_state::text from app.candidacies c join fixture f on f.candidacy_id = c.id
  where f.name = 'ada_designer'), 'introduced', 'the pending booking left its candidacy introduced');

select * from finish();
rollback;
