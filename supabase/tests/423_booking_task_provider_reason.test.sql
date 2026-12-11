-- The Tasks document names the booking provider in reason for the two booking
-- kinds whose subject is a booking or a connection, and changes nothing else.
begin;
select plan(21);

create function pg_temp.u(n integer) returns uuid language sql immutable as $fn$
  select ('42300000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.keys(value jsonb) returns text[] language sql immutable as $fn$
  select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(value) k;
$fn$;
-- The common booking shape the cal.com webhook route stores in the inbox.
create function pg_temp.common_booking(uid text, email text, event_type text) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', 'accepted',
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeRef', event_type,
    'attendeeEmails', pg_catalog.jsonb_build_array(email), 'declinedAttendeeEmails', '[]'::jsonb,
    'provenaRef', null, 'providerUpdatedAt', '2026-11-25T10:00:00Z');
$fn$;
-- cal.com's projection as the deployed route stored it before the common shape.
create function pg_temp.old_calcom_booking(uid text, email text, event_type_id integer) returns jsonb language sql immutable as $fn$
  select pg_catalog.jsonb_build_object('uid', uid, 'previousUid', null, 'status', 'accepted',
    'startAt', '2026-12-01T15:00:00Z', 'endAt', '2026-12-01T15:30:00Z', 'eventTypeId', event_type_id,
    'attendeeEmails', pg_catalog.jsonb_build_array(email), 'provenaRef', null,
    'providerUpdatedAt', '2026-11-25T10:00:00Z');
$fn$;
create function pg_temp.task(p_dedupe_key text) returns jsonb language sql stable as $fn$
  select private.slack_task_document(t.id) from app.operator_tasks t where t.dedupe_key = p_dedupe_key;
$fn$;

-- 1. The revision row keeps the ledger floor.
select ok(exists(select 1 from app.schema_revisions where revision = '20261211000544'
  and minimum_runtime_revision = '20261130133859' and release_sha is null),
  'the booking task provider revision keeps the runtime floor');

-- 2. The document function keeps its signature and stays internal.
select has_function('private', 'slack_task_document', array['uuid'], 'the task document function keeps its signature');
select ok(not exists(select 1 from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('provena_release_operator')) r(name)
  where pg_catalog.has_function_privilege(r.name, 'private.slack_task_document(uuid)', 'EXECUTE')),
  'no runtime or platform role can call the task document function');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.load_operator_task_page(uuid,uuid,integer)', 'EXECUTE'),
  'the web runtime still reads tasks through the task page door');

-- Fixtures: one Company with a Calendly connection and a Google Calendar connection.
grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.u(11), pg_temp.u(1), 'reason-member@example.test', 'Reason Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.u(21), 'Reason Co', 'reason-co', 'UTC', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(41), 'calendly', 'company', pg_temp.u(21)::text || ':hm-one@example.test', pg_temp.u(21), 'Calendly',
    'connected', '{}', '{}', now(), pg_temp.u(11)),
  (pg_temp.u(42), 'google_calendar', 'company', pg_temp.u(21)::text || ':hm-two@example.test', pg_temp.u(21),
    'Google Calendar', 'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind) values
  (pg_temp.u(41), 'calendly', pg_temp.u(21), 'hm-one@example.test', 'oauth'),
  (pg_temp.u(42), 'google_calendar', pg_temp.u(21), 'hm-two@example.test', 'oauth');

-- An ambiguous Calendly booking raises its task through the booking trigger.
insert into app.meeting_bookings(id, provider_connection_id, provider, company_id, booking_uid, status,
  start_at, end_at, attendee_email, match_method, match_state, correlation_id) values
  (pg_temp.u(51), pg_temp.u(41), 'calendly', pg_temp.u(21),
    'https://api.calendly.com/scheduled_events/EVREASON/invitees/INREASON', 'accepted',
    '2026-12-01T15:00:00Z', '2026-12-01T15:30:00Z', 'shared@example.test', 'email', 'ambiguous', pg_temp.u(61));
-- The Google Calendar connection turning degraded raises its task through the health trigger.
update app.provider_connections set status = 'degraded' where id = pg_temp.u(42);
-- Ambiguous-booking and unhealthy-connection tasks whose booking or connection
-- is gone, and two kinds whose reason this revision leaves alone.
insert into app.operator_tasks(type, status, dedupe_key, company_id) values
  ('booking_ambiguous', 'open', 'booking_ambiguous:' || pg_temp.u(59)::text, pg_temp.u(21)),
  ('booking_connection_unhealthy', 'open', 'booking_connection_unhealthy:' || pg_temp.u(49)::text, pg_temp.u(21)),
  ('candidate_meeting_cancelled', 'open', 'candidate_meeting_cancelled:' || pg_temp.u(51)::text, pg_temp.u(21)),
  ('slack_channel_unhealthy', 'open', 'slack_channel_unhealthy:reason-co', pg_temp.u(21));

-- 3. Reasons.
select is(pg_temp.task('booking_ambiguous:' || pg_temp.u(51)::text)->>'reason', 'calendly',
  'an ambiguous booking task carries the booking''s provider in reason');
select is(pg_temp.task('booking_connection_unhealthy:' || pg_temp.u(42)::text)->>'reason', 'google_calendar',
  'an unhealthy connection task carries the connection''s provider in reason');
select ok(pg_temp.task('booking_ambiguous:' || pg_temp.u(59)::text) ? 'reason'
  and pg_temp.task('booking_ambiguous:' || pg_temp.u(59)::text)->'reason' = 'null'::jsonb,
  'an ambiguous booking task whose booking is gone has a null reason');
select ok(pg_temp.task('booking_connection_unhealthy:' || pg_temp.u(49)::text)->'reason' = 'null'::jsonb,
  'an unhealthy connection task whose connection is gone has a null reason');
select ok(pg_temp.task('candidate_meeting_cancelled:' || pg_temp.u(51)::text)->'reason' = 'null'::jsonb,
  'a cancelled meeting task keeps a null reason although its booking has a provider');
select ok(pg_temp.task('slack_channel_unhealthy:reason-co')->'reason' = 'null'::jsonb,
  'a Slack channel task for a Company without a channel keeps a null reason');

-- 4. Every document keeps the exact key set the deployed reader checks.
select is(pg_temp.keys(pg_temp.task('booking_ambiguous:' || pg_temp.u(51)::text)),
  array['businessDays', 'candidacyId', 'candidateName', 'cardUrl', 'companyId', 'companyName', 'companySlug',
    'conversationId', 'createdAt', 'dismissedAt', 'hiringManagerName', 'id', 'postedAt', 'reason', 'roleId',
    'roleTitle', 'status', 'submissionId', 'type']::text[],
  'the ambiguous booking task document keeps the reader''s exact keys');
select is(pg_temp.keys(pg_temp.task('booking_connection_unhealthy:' || pg_temp.u(42)::text)),
  pg_temp.keys(pg_temp.task('slack_channel_unhealthy:reason-co')),
  'the unhealthy connection task document keeps the same keys as every other kind');

-- 5. The provider reaches the web runtime through the task page door.
set local role provena_web;
select is((select pg_catalog.array_agg(item->>'type' || '=' || coalesce(item->>'reason', 'null')
    order by item->>'type' || '=' || coalesce(item->>'reason', 'null') collate "C")
  from pg_catalog.jsonb_array_elements(private.load_operator_task_page(pg_temp.u(11), pg_temp.u(1), 100)->'rows') item
  where item->>'companyId' = pg_temp.u(21)::text and item->>'type' like 'booking%'),
  array['booking_ambiguous=calendly', 'booking_ambiguous=null', 'booking_connection_unhealthy=google_calendar',
    'booking_connection_unhealthy=null']::text[],
  'the task page carries each booking task''s provider');

-- 6. Inbox rows across worker versions. The cal.com route used to store cal.com's
-- projection (eventTypeId) through accept_calcom_webhook and now stores the
-- common booking shape (eventTypeRef, declinedAttendeeEmails) through
-- accept_booking_webhook. The neutral worker door and the deployed worker's
-- cal.com door must each apply both, and redact a delivery that matched nothing.
set local role provena_migrator;
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_email, scheduling_url, created_by_member_id) values
  (pg_temp.u(31), pg_temp.u(21), 'Reason Engineer', 'active', 'UTC', 'hm-three@example.test',
    'https://cal.com/hm-three/intro', pg_temp.u(11));
insert into app.provider_connections(id, provider, scope_type, scope_key, company_id, display_name, status,
  config_json, capabilities_json, connected_at, created_by_member_id) values
  (pg_temp.u(43), 'calcom', 'company', pg_temp.u(21)::text || ':hm-three@example.test', pg_temp.u(21), 'cal.com',
    'connected', '{}', '{}', now(), pg_temp.u(11));
insert into app.booking_accounts(provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
  access_token_envelope, subscription_id, webhook_secret_envelope) values
  (pg_temp.u(43), 'calcom', pg_temp.u(21), 'hm-three@example.test', 'api_key',
    'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad('access', 22, 'x'), '43',
    'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad('secret', 22, 'x'));
insert into app.people(id, full_name) values
  (pg_temp.u(71), 'Ana Synthetic'), (pg_temp.u(72), 'Ben Synthetic'), (pg_temp.u(73), 'Cat Synthetic');
insert into app.contact_methods(person_id, classification, value, normalized_value, first_seen_at, last_seen_at)
  select v.person_id, 'personal', v.email, v.email, now(), now()
  from (values (pg_temp.u(71), 'ana-reason@example.test'), (pg_temp.u(72), 'ben-reason@example.test'),
    (pg_temp.u(73), 'cat-reason@example.test')) v(person_id, email);
create temporary table candidacy_ids(person_id uuid, candidacy_id uuid) on commit drop;
insert into candidacy_ids
  select v.person_id, (private.open_candidacy(pg_temp.u(31), v.person_id, 'system', null, null, null, null,
    'reason_fixture', null, now(), null, null)).candidacy_id
  from (values (pg_temp.u(71)), (pg_temp.u(72)), (pg_temp.u(73))) v(person_id);
update app.candidacies c set current_pipeline_state = 'introduced' from candidacy_ids i where i.candidacy_id = c.id;
create temporary table calcom_connection on commit drop as
  select public_id from app.provider_connections where id = pg_temp.u(43);
grant select on calcom_connection to provena_worker;

-- Accepts one delivery through the old or new route door, claims it, and
-- applies it through the neutral or cal.com worker door, as the caller's role.
create function pg_temp.deliver(p_accept text, p_process text, p_payload jsonb, p_n integer)
returns jsonb language plpgsql as $fn$
declare accepted jsonb; inbox_id uuid; token uuid := pg_temp.u(800 + p_n);
  connection_public_id uuid := (select public_id from pg_temp.calcom_connection);
begin
  if p_accept = 'old' then
    accepted := private.accept_calcom_webhook(connection_public_id, 'BOOKING_CREATED', p_payload,
      pg_catalog.lpad(p_n::text, 64, 'a'), pg_catalog.lpad(p_n::text, 64, 'b'), now(), now(), pg_temp.u(900 + p_n));
  else
    accepted := private.accept_booking_webhook('calcom', connection_public_id, 'BOOKING_CREATED', p_payload,
      pg_catalog.lpad(p_n::text, 64, 'a'), pg_catalog.lpad(p_n::text, 64, 'b'), now(), now(), pg_temp.u(900 + p_n));
  end if;
  select claim.webhook_inbox_id into inbox_id
  from private.claim_webhook_deliveries('calcom', 'pgtap', 10, 60, token, now()) claim;
  return pg_catalog.jsonb_build_object('accepted', accepted->>'outcome', 'claimed', inbox_id is not null)
    || case when p_process = 'calcom' then private.process_calcom_webhook(inbox_id, token, now())
      else private.process_booking_webhook(inbox_id, token, now()) end
    - 'bookingId' - 'candidacyId';
end
$fn$;
grant execute on function pg_temp.deliver(text, text, jsonb, integer) to provena_worker;

set local role provena_worker;
select is(pg_temp.deliver('new', 'booking', pg_temp.common_booking('reasonana1', 'ana-reason@example.test', '9001'), 1),
  '{"accepted":"accepted","claimed":true,"outcome":"matched","matchState":"matched","transitioned":true,"inboxOutcome":"applied"}'::jsonb,
  'new row, new worker: process_booking_webhook applies a common-shape cal.com row (matched, applied)');
select is(pg_temp.deliver('new', 'calcom', pg_temp.common_booking('reasonben1', 'ben-reason@example.test', '9002'), 2),
  '{"accepted":"accepted","claimed":true,"outcome":"matched","matchState":"matched","transitioned":true,"inboxOutcome":"applied"}'::jsonb,
  'new row, old worker: process_calcom_webhook applies a common-shape cal.com row (matched, applied)');
select is(pg_temp.deliver('old', 'booking', pg_temp.old_calcom_booking('reasoncat1', 'cat-reason@example.test', 7), 3),
  '{"accepted":"accepted","claimed":true,"outcome":"matched","matchState":"matched","transitioned":true,"inboxOutcome":"applied"}'::jsonb,
  'old row, new worker: process_booking_webhook applies an eventTypeId cal.com row (matched, applied)');
select is(pg_temp.deliver('old', 'booking', pg_temp.old_calcom_booking('reasonnobody1', 'nobody-old@example.test', 8), 4),
  '{"accepted":"accepted","claimed":true,"outcome":"dropped","inboxOutcome":"unmatched"}'::jsonb,
  'old row, new worker: an unmatched eventTypeId row is dropped (dropped, unmatched)');
select is(pg_temp.deliver('new', 'calcom', pg_temp.common_booking('reasonnobody2', 'nobody-new@example.test', '9003'), 5),
  '{"accepted":"accepted","claimed":true,"outcome":"dropped","inboxOutcome":"unmatched"}'::jsonb,
  'new row, old worker: an unmatched common-shape row is dropped (dropped, unmatched)');

set local role provena_migrator;
select is((select pg_catalog.array_agg(b.booking_uid || '=' || b.provider || ':' || coalesce(b.event_type_ref, 'null')
    || ':' || b.match_state order by b.booking_uid collate "C")
  from app.meeting_bookings b where b.provider_connection_id = pg_temp.u(43)),
  array['reasonana1=calcom:9001:matched', 'reasonben1=calcom:9002:matched', 'reasoncat1=calcom:7:matched']::text[],
  'stored rows: each applied delivery keeps its event type (eventTypeRef as given, eventTypeId as text); nothing unmatched is stored');
select is((select pg_catalog.array_agg(c.current_pipeline_state::text order by i.person_id)
  from candidacy_ids i join app.candidacies c on c.id = i.candidacy_id),
  array['scheduled', 'scheduled', 'scheduled']::text[],
  'candidacies: every applied delivery moves its introduced candidate to scheduled');
select is((select pg_catalog.array_agg(inbox.correlation_id::text || '=' || case
      when inbox.payload_json = '{"redacted":true}'::jsonb and inbox.payload_redacted_at is not null then 'redacted'
      else 'kept' end order by inbox.correlation_id)
  from app.webhook_inbox inbox where inbox.correlation_id in (pg_temp.u(901), pg_temp.u(902), pg_temp.u(903),
    pg_temp.u(904), pg_temp.u(905))),
  array[pg_temp.u(901)::text || '=kept', pg_temp.u(902)::text || '=kept', pg_temp.u(903)::text || '=kept',
    pg_temp.u(904)::text || '=redacted', pg_temp.u(905)::text || '=redacted'],
  'inbox: applied rows keep their payload and an unmatched row is redacted in both shapes');

select * from finish();
rollback;
