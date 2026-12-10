-- Kept bookings raise internal alerts and tasks; Members resolve ambiguous bookings.
begin;
select no_plan();

create function pg_temp.a(n integer) returns uuid language sql immutable as $fn$
  select ('31600000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.envelope(tag text) returns text language sql immutable as $fn$
  select 'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad(tag, 22, 'x');
$fn$;
create function pg_temp.booking(uid text, emails text[], status text default 'accepted',
  updated text default '2026-11-25T10:00:00Z') returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', status,
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeId', 7,
    'attendeeEmails', pg_catalog.to_jsonb(emails), 'provenaRef', null, 'providerUpdatedAt', updated);
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261126214100'
  and minimum_runtime_revision = '20261117030958'), 'the alerts revision keeps the runtime floor');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.resolve_calcom_booking(uuid,uuid,uuid,text,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.resolve_calcom_booking(uuid,uuid,uuid,text,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker', 'private.claim_calcom_booking_alert(uuid,uuid,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web', 'private.claim_calcom_booking_alert(uuid,uuid,text)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web', 'private.load_operator_task_page(uuid,uuid,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.load_operator_task_page(uuid,uuid,integer)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web', 'private.raise_calcom_task(text,text,uuid,uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.raise_calcom_task(text,text,uuid,uuid,uuid)', 'EXECUTE'),
  'Member doors are web only, alert doors worker only, helpers ungranted');
select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.meeting_booking_alerts'::regclass)
  and not pg_catalog.has_table_privilege('provena_worker', 'app.meeting_booking_alerts', 'select'),
  'alerts are reachable only through doors');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.a(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.a(11), pg_temp.a(1), 'alerts-member@example.test', 'Alerts Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.a(21), 'Alerts Co', 'alerts-co', 'UTC', pg_temp.a(11));
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, created_by_member_id) values
  (pg_temp.a(31), pg_temp.a(21), 'Engineer', 'active', 'America/New_York', 'hm@example.test', pg_temp.a(11)),
  (pg_temp.a(32), pg_temp.a(21), 'Designer', 'active', 'America/New_York', 'hm@example.test', pg_temp.a(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.a(41), 'calcom', 'company', pg_temp.a(21)::text || ':hm@example.test', pg_temp.a(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.a(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.a(41), 'calcom', pg_temp.a(21), 'hm@example.test', 'api_key', pg_temp.envelope('a'), '1', pg_temp.envelope('s'));
insert into app.people(id, full_name) values (pg_temp.a(51), 'Ada Synthetic'), (pg_temp.a(52), 'Cy Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.a(51), 'personal', 'ada@example.test', 'ada@example.test', now(), now()),
  (pg_temp.a(52), 'personal', 'cy@example.test', 'cy@example.test', now(), now());
create temporary table fixture as
  select v.name, (private.open_candidacy(v.role_id, v.person_id, 'system', null, null, null, null, 'alerts_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('ada', pg_temp.a(31), pg_temp.a(51)), ('cy_engineer', pg_temp.a(31), pg_temp.a(52)),
    ('cy_designer', pg_temp.a(32), pg_temp.a(52))) v(name, role_id, person_id);
update app.candidacies c set current_pipeline_state = 'introduced' from fixture f where f.candidacy_id = c.id;
grant select on fixture to provena_web, provena_worker;

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('ada1', array['ada@example.test']), pg_temp.a(61))
  ->>'outcome', 'matched', 'Ada''s booking is kept');
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('cy1', array['cy@example.test']), pg_temp.a(62))
  ->>'outcome', 'ambiguous', 'Cy''s booking is ambiguous');
set local role provena_migrator;
select is((select pg_catalog.array_agg(kind order by kind) from app.meeting_booking_alerts), array['booked'],
  'a kept booking raises one booked alert and an ambiguous one none');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type = 'provena/calcom.booking.alert.requested.v1'), 1, 'the alert event is written once');
select is((select pg_catalog.count(*)::integer from app.operator_tasks
  where type = 'booking_ambiguous' and status = 'open' and company_id = pg_temp.a(21)), 1,
  'an ambiguous booking raises one task for the Company');

set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('ada1', array['ada@example.test'], 'cancelled', '2026-11-25T11:00:00Z'), pg_temp.a(63))->>'outcome',
  'updated', 'Ada cancels');
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('ada1', array['ada@example.test'], 'cancelled', '2026-11-25T11:00:00Z'), pg_temp.a(63))->>'outcome',
  'updated', 'the cancellation arrives again');
set local role provena_migrator;
select is((select pg_catalog.array_agg(kind order by kind) from app.meeting_booking_alerts), array['booked', 'cancelled'],
  'the cancellation raises one cancelled alert');
select is((select pg_catalog.jsonb_build_object('count', pg_catalog.count(*), 'candidacy', bool_and(candidacy_id =
    (select candidacy_id from fixture where name = 'ada')), 'role', bool_and(role_id = pg_temp.a(31)))
  from app.operator_tasks where type = 'candidate_meeting_cancelled' and status = 'open'),
  '{"count":1,"candidacy":true,"role":true}'::jsonb, 'and one cancelled-meeting task for the candidacy');
select is((select current_pipeline_state::text from app.candidacies where id = (select candidacy_id from fixture where name = 'ada')),
  'scheduled', 'the cancellation does not move the stage back');

-- The alert worker reads names only inside its claim and settles through it.
create temporary table alert_ids on commit drop as select id, kind from app.meeting_booking_alerts;
grant select on alert_ids to provena_worker;
set local role provena_worker;
create temporary table claimed on commit drop as
  select private.claim_calcom_booking_alert((select id from alert_ids where kind = 'booked'), pg_temp.a(71), 'C0INTERNAL') as value;
select is((select value - 'alertId' - 'startAt' from claimed),
  pg_catalog.jsonb_build_object('outcome', 'claimed', 'kind', 'booked', 'candidateName', 'Ada Synthetic', 'roleTitle', 'Engineer',
    'companyName', 'Alerts Co', 'timeZone', 'America/New_York', 'roleId', pg_temp.a(31)),
  'the claim reads the alert content');
select is(private.settle_calcom_booking_alert(((select value from claimed)->>'alertId')::uuid, pg_temp.a(72),
  '{"outcome":"posted","messageTs":"1700000000.000001"}'), 'claim_lost', 'a wrong claim settles nothing');
select is(private.settle_calcom_booking_alert(((select value from claimed)->>'alertId')::uuid, pg_temp.a(71),
  '{"outcome":"posted","messageTs":"1700000000.000001"}'), 'settled', 'the worker settles posted');
select is((select (private.claim_calcom_booking_alert(null, pg_temp.a(73), 'C0INTERNAL'))->>'kind'), 'cancelled',
  'the only due alert left is the cancellation');

-- Members see bookings and resolve the ambiguous one.
set local role provena_web;
select is((private.load_role_calcom_bookings(pg_temp.a(11), pg_temp.a(1), pg_temp.a(31))->'bookings'->0->>'status'),
  'cancelled', 'the Role shows the latest booking with its cancelled status');
select is(pg_catalog.jsonb_array_length(private.load_calcom_ambiguous_bookings(pg_temp.a(11), pg_temp.a(1), pg_temp.a(21))
  ->'bookings'->0->'options'), 2, 'the ambiguous booking offers both of Cy''s candidacies');
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(1),
  (select (private.load_calcom_ambiguous_bookings(pg_temp.a(11), pg_temp.a(1), pg_temp.a(21))->'bookings'->0->>'id')::uuid),
  'link', (select candidacy_id from fixture where name = 'ada'), pg_temp.a(81))->>'outcome', 'not_found',
  'a candidacy the attendee email does not name cannot be linked');
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(2), pg_temp.a(99), 'dismiss', null, pg_temp.a(81))->>'outcome',
  'actor_forbidden', 'a wrong auth user is forbidden');
set local role provena_migrator;
create temporary table ambiguous on commit drop as
  select id from app.meeting_bookings where match_state = 'ambiguous';
grant select on ambiguous to provena_web;
set local role provena_web;
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(1), (select id from ambiguous), 'link',
  (select candidacy_id from fixture where name = 'cy_designer'), pg_temp.a(82))->>'outcome', 'accepted',
  'a Member links the booking to the right candidacy');
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(1), (select id from ambiguous), 'dismiss', null,
  pg_temp.a(83))->>'outcome', 'state_conflict', 'a resolved booking cannot be resolved again');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('state', c.current_pipeline_state::text, 'actor', e.actor_kind::text)
  from app.candidacies c join app.candidate_state_events e on e.id = c.current_state_event_id
  where c.id = (select candidacy_id from fixture where name = 'cy_designer')),
  '{"state":"scheduled","actor":"member"}'::jsonb, 'linking moves the introduced candidacy as the Member');
select is((select status from app.operator_tasks where dedupe_key = 'booking_ambiguous:' || (select id from ambiguous)::text),
  'completed', 'linking closes the ambiguous task');
select is((select pg_catalog.count(*)::integer from app.meeting_booking_alerts a join ambiguous b on b.id = a.booking_id
  where a.kind = 'booked'), 1, 'the linked booking raises its booked alert');

-- Connection health raises and closes one task.
update app.provider_connections set status = 'revoked', revoked_at = now() where id = pg_temp.a(41);
select is((select pg_catalog.count(*)::integer from app.operator_tasks where type = 'booking_connection_unhealthy'
  and status = 'open'), 1, 'a revoked connection raises a task');
update app.provider_connections set status = 'revoked' where id = pg_temp.a(41);
select is((select pg_catalog.count(*)::integer from app.operator_tasks where type = 'booking_connection_unhealthy'),
  1, 'no duplicate task for the same state');
update app.provider_connections set status = 'connected', revoked_at = null, connected_at = now() where id = pg_temp.a(41);
select is((select status from app.operator_tasks where type = 'booking_connection_unhealthy'), 'completed',
  'reconnecting closes it');
select ok(private.slack_task_is_visible((select id from app.operator_tasks where type = 'candidate_meeting_cancelled'), pg_temp.a(11)),
  'booking-sync tasks show on the Tasks page');

-- Dismissed ambiguous bookings lose their address after 90 days.
insert into app.meeting_bookings (provider_connection_id, provider, company_id, booking_uid, status, start_at, end_at,
  attendee_email, match_method, match_state, dismissed_at, dismissed_by_member_id, correlation_id)
values (pg_temp.a(41), 'calcom', pg_temp.a(21), 'old1', 'accepted', now() - interval '100 days', now() - interval '100 days',
  'old@example.test', 'email', 'dismissed', now() - interval '99 days', pg_temp.a(11), pg_temp.a(90));
set local role provena_worker;
select is(private.redact_dismissed_calcom_bookings(), 1, 'retention clears one old dismissed address');
set local role provena_migrator;
select is((select attendee_email from app.meeting_bookings where booking_uid = 'old1'), null, 'the address is gone');

-- A retry waits, an expired lease is reclaimed, and ten attempts dead-letter.
set local role provena_worker;
select is(private.settle_calcom_booking_alert((select id from alert_ids where kind = 'cancelled'), pg_temp.a(73),
  '{"outcome":"retry","errorCode":"ratelimited","retryAfterSeconds":5}'), 'settled', 'the worker settles a retry');
select is(private.claim_calcom_booking_alert((select id from alert_ids where kind = 'cancelled'), pg_temp.a(74), 'C0INTERNAL'), null,
  'a retried alert waits at least 30 seconds');
set local role provena_migrator;
update app.meeting_booking_alerts set next_attempt_at = now() - interval '1 second', status = 'claimed',
  claim_token = pg_temp.a(75), claimed_at = now() - interval '3 minutes' where kind = 'cancelled';
set local role provena_worker;
select is(private.claim_calcom_booking_alert((select id from alert_ids where kind = 'cancelled'), pg_temp.a(76), 'C0INTERNAL')->>'kind', 'cancelled',
  'an alert whose two-minute lease expired is claimed again');
select is(private.settle_calcom_booking_alert((select id from alert_ids where kind = 'cancelled'), pg_temp.a(75),
  '{"outcome":"posted","messageTs":"1700000000.000002"}'), 'claim_lost', 'the expired claim can no longer settle');
set local role provena_migrator;
update app.meeting_booking_alerts set status = 'pending', claim_token = null, claimed_at = null, attempt_count = 10
  where kind = 'cancelled';
set local role provena_worker;
select is(private.claim_calcom_booking_alert((select id from alert_ids where kind = 'cancelled'), pg_temp.a(77), 'C0INTERNAL'), null,
  'an alert out of attempts is not claimed');
set local role provena_migrator;
select is((select status || ':' || last_error_code from app.meeting_booking_alerts where kind = 'cancelled'),
  'dead_lettered:retry_budget_exhausted', 'and is dead-lettered');

-- A rebooking closes the cancelled-meeting task; a dismissal closes the ambiguous one.
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('ada1', array['ada@example.test'], 'accepted', '2026-11-25T12:00:00Z'), pg_temp.a(64))->>'outcome',
  'updated', 'Ada books again');
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('cy2', array['cy@example.test']), pg_temp.a(65))
  ->>'outcome', 'ambiguous', 'Cy books again from the shared address');
set local role provena_migrator;
select is((select status from app.operator_tasks where type = 'candidate_meeting_cancelled'), 'completed',
  'the rebooking closes the cancelled-meeting task');
create temporary table second_ambiguous on commit drop as
  select id from app.meeting_bookings where booking_uid = 'cy2';
grant select on second_ambiguous to provena_web, provena_worker;
set local role provena_web;
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(1), (select id from second_ambiguous), 'dismiss',
  (select candidacy_id from fixture where name = 'cy_designer'), pg_temp.a(84))->>'outcome', 'invalid_request',
  'a dismissal names no candidacy');
select is(private.resolve_calcom_booking(pg_temp.a(11), pg_temp.a(1), (select id from second_ambiguous), 'dismiss',
  null, pg_temp.a(84))->>'outcome', 'accepted', 'a Member dismisses the booking');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('state', b.match_state, 'by', b.dismissed_by_member_id = pg_temp.a(11),
    'kept', b.attendee_email is not null, 'task', t.status)
  from app.meeting_bookings b join app.operator_tasks t on t.dedupe_key = 'booking_ambiguous:' || b.id::text
  where b.id = (select id from second_ambiguous)),
  '{"state":"dismissed","by":true,"kept":true,"task":"completed"}'::jsonb,
  'the dismissal is recorded, closes its task and keeps the address for now');
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('cy2', array['cy@example.test'], 'accepted', '2026-11-25T13:00:00Z'), pg_temp.a(66))->>'outcome',
  'updated', 'a later update of the dismissed booking is applied');
set local role provena_migrator;
select is((select match_state from app.meeting_bookings where id = (select id from second_ambiguous)), 'dismissed',
  'and leaves it dismissed');

-- A confirmed pending booking raises its booked alert; the claim refuses a
-- missing or client channel before reading anything.
set local role provena_migrator;
insert into app.people(id, full_name) values (pg_temp.a(53), 'Eve Synthetic'), (pg_temp.a(54), 'Fay Synthetic'),
  (pg_temp.a(55), 'Gus Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at) values
  (pg_temp.a(53), 'personal', 'eve@example.test', 'eve@example.test', now(), now()),
  (pg_temp.a(54), 'personal', 'fay@example.test', 'fay@example.test', now(), now()),
  (pg_temp.a(55), 'personal', 'gus@example.test', 'gus@example.test', now(), now());
insert into fixture
  select v.name, (private.open_candidacy(pg_temp.a(31), v.person_id, 'system', null, null, null, null, 'alerts_fixture',
    null, now(), null, null)).candidacy_id
  from (values ('eve', pg_temp.a(53)), ('fay', pg_temp.a(54)), ('gus', pg_temp.a(55))) v(name, person_id);
update app.candidacies c set current_pipeline_state = 'introduced' from fixture f
  where f.candidacy_id = c.id and f.name in ('eve', 'fay', 'gus');
insert into app.provider_connections(id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.a(42), 'slack', 'global', 'global', 'Synthetic Slack', 'connected', now(), '{}', '{}', null, pg_temp.a(11));
insert into app.slack_installations(id, provider_connection_id, provider, installation_type, app_id, team_id,
  bot_user_id, granted_scopes_json, status, installed_at)
values (pg_temp.a(43), pg_temp.a(42), 'slack', 'provena_workspace', 'A0SYNTHETIC', 'T0SYNTHETIC', 'U0SYNTHBOT', '[]',
  'connected', now());
insert into app.slack_channels(id, company_id, slack_installation_id, channel_id, remote_team_ids_json, status)
values (pg_temp.a(44), pg_temp.a(21), pg_temp.a(43), 'C0CLIENT01', '[]', 'connected');
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41), pg_temp.booking('eve1', array['eve@example.test'], 'pending'),
  pg_temp.a(67))->>'outcome', 'matched', 'Eve''s booking waits for confirmation');
set local role provena_migrator;
create temporary table eve_booking on commit drop as select id from app.meeting_bookings where booking_uid = 'eve1';
grant select on eve_booking to provena_worker;
select is((select pg_catalog.count(*)::integer from app.meeting_booking_alerts a join eve_booking b on b.id = a.booking_id),
  0, 'a pending booking raises no alert');
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('eve1', array['eve@example.test'], 'accepted', '2026-11-25T14:00:00Z'), pg_temp.a(68))->>'outcome',
  'updated', 'the host confirms Eve''s booking');
set local role provena_migrator;
create temporary table eve_alert on commit drop as
  select a.id from app.meeting_booking_alerts a join eve_booking b on b.id = a.booking_id where a.kind = 'booked';
grant select on eve_alert to provena_worker;
set local role provena_worker;
select is(private.claim_calcom_booking_alert((select id from eve_alert), pg_temp.a(78), null),
  pg_catalog.jsonb_build_object('outcome', 'refused', 'errorCode', 'channel_not_configured',
    'alertId', (select id from eve_alert)),
  'the confirmation raised the booked alert, and without a channel the claim refuses it unread');
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('eve1', array['eve@example.test'], 'cancelled', '2026-11-25T15:00:00Z'), pg_temp.a(69))->>'outcome',
  'updated', 'Eve cancels');
set local role provena_migrator;
create temporary table eve_cancelled on commit drop as
  select a.id from app.meeting_booking_alerts a join eve_booking b on b.id = a.booking_id where a.kind = 'cancelled';
grant select on eve_cancelled to provena_worker;
set local role provena_worker;
select is(private.claim_calcom_booking_alert((select id from eve_cancelled), pg_temp.a(79), 'C0CLIENT01') - 'alertId',
  '{"outcome":"refused","errorCode":"client_channel_refused"}'::jsonb,
  'a client''s channel is refused and nothing about the candidate is returned');
set local role provena_migrator;
select is((select pg_catalog.array_agg(a.status || ':' || a.last_error_code order by a.kind)
  from app.meeting_booking_alerts a join eve_booking b on b.id = a.booking_id),
  array['skipped:channel_not_configured', 'skipped:client_channel_refused'], 'both refusals are recorded as skipped');

-- A booking with two candidate attendees offers both.
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('fg1', array['fay@example.test', 'gus@example.test']), pg_temp.a(85))->>'outcome',
  'ambiguous', 'Fay and Gus share a booking');
set local role provena_web;
select is((select pg_catalog.array_agg(o->>'candidateName' order by o->>'candidateName')
  from pg_catalog.jsonb_array_elements(private.load_calcom_ambiguous_bookings(pg_temp.a(11), pg_temp.a(1), pg_temp.a(21))
    ->'bookings') b, pg_catalog.jsonb_array_elements(b->'options') o),
  array['Fay Synthetic', 'Gus Synthetic'], 'both attendees are offered');

-- The Candidates tab prefers a kept booking over a later cancellation.
set local role provena_worker;
select is(private.apply_calcom_booking(pg_temp.a(41),
  pg_temp.booking('ada0', array['ada@example.test'], 'cancelled', '2026-11-25T16:00:00Z'), pg_temp.a(86))->>'outcome',
  'matched', 'an older booking of Ada''s arrives cancelled');
set local role provena_web;
select is((select b->>'status' from pg_catalog.jsonb_array_elements(
    private.load_role_calcom_bookings(pg_temp.a(11), pg_temp.a(1), pg_temp.a(31))->'bookings') b
  where (b->>'candidacyId')::uuid = (select candidacy_id from fixture where name = 'ada')),
  'accepted', 'Ada''s kept booking still shows');

-- A restored booking task knows whether its cause is gone.
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(coalesce(b.booking_uid, 'connection'), private.slack_task_work_is_done(t.id))
  from app.operator_tasks t left join app.meeting_bookings b on t.dedupe_key = 'booking_ambiguous:' || b.id::text
  where t.type in ('booking_connection_unhealthy', 'booking_ambiguous')),
  '{"cy1": true, "cy2": true, "fg1": false, "connection": true}'::jsonb,
  'linked, dismissed and reconnected causes are gone; an open ambiguous booking is not');

-- Older web builds read only the task kinds they know; the new door reads all.
set local role provena_web;
select ok((select bool_and(r->>'type' in ('post_approval_intro', 'pending_client_chase', 'client_passed',
    'submission_delivery_failed', 'slack_channel_unhealthy'))
  from pg_catalog.jsonb_array_elements(private.load_operator_tasks(pg_temp.a(11), pg_temp.a(1), 100)->'rows') r)
  is not false, 'the old Tasks door leaves booking-sync tasks out');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(
    private.load_operator_task_page(pg_temp.a(11), pg_temp.a(1), 100)->'rows') r
  where r->>'type' = 'booking_ambiguous'), 'the Tasks page door includes them');

select * from finish();
rollback;
