-- PRO-830: Google Calendar booking sync. Google sends no bookings, only
-- "something changed" pings, so the worker keeps a sync token per connection
-- and fetches the changes itself. A ping, or the sweep for due connections,
-- records at most one pending sync request per connection; the sync claim
-- reuses the catch-up claim columns so load_booking_sync_claim and
-- finish_booking_sync fence it; and an email match on a Google event counts
-- only for a candidacy introduced before the event starts.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.booking_accounts') is null
    or pg_catalog.to_regclass('app.meeting_bookings') is null
    or pg_catalog.to_regclass('app.candidate_state_events') is null
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'reconcile_claim_token' and not attisdropped)
    or not exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'app.booking_accounts'::regclass and attname = 'sync_token' and not attisdropped)
    or pg_catalog.to_regprocedure('private.booking_identifier_is_valid(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.apply_meeting_booking(uuid,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.schedule_candidacy_from_booking(uuid,uuid,app.actor_kind,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_booking_sync_claim(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.finish_booking_sync(uuid,uuid,jsonb)') is null then
    raise exception 'google calendar booking sync prerequisites are missing';
  end if;
end
$check$;

alter table app.booking_accounts add column sync_requested_at timestamptz;

comment on column app.booking_accounts.sync_requested_at is
  'Google only: when a push ping or the due sweep asked for a sync that has not been claimed yet. While it is set, further pings write no outbox row and the sweep asks again only after fifteen minutes; claiming the sync clears it.';

-- An email match on a Google event counts only for a candidacy that was
-- introduced before the event starts: a hiring manager's calendar holds
-- meetings with people long before Provena introduced them, and those are not
-- Provena bookings.
create function private.booking_match_respects_introduction(p_provider text, p_candidacy_id uuid, p_start timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select p_provider is distinct from 'google_calendar' or coalesce((
    select pg_catalog.min(e.occurred_at) < p_start
    from app.candidate_state_events e
    where e.candidacy_id = p_candidacy_id and e.to_state = 'introduced'), false)
$function$;

comment on function private.booking_match_respects_introduction(text, uuid, timestamptz) is
  'Internal. Whether an attendee email match may count for the candidacy: always for cal.com and Calendly; for Google Calendar only when the candidacy first entered introduced before the event starts. No grant.';

create function private.request_booking_sync(p_connection_public_id uuid, p_channel_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  connection_id uuid;
  account app.booking_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  correlation uuid := pg_catalog.gen_random_uuid();
begin
  if p_connection_public_id is null
    or not private.booking_identifier_is_valid('google_calendar', 'subscription', p_channel_id) then
    return 'unknown';
  end if;
  select id into connection_id from app.provider_connections
  where public_id = p_connection_public_id and provider = 'google_calendar';
  if connection_id is null then
    return 'unknown';
  end if;
  select * into account from app.booking_accounts where provider_connection_id = connection_id for update;
  -- A ping from a channel this connection no longer holds (replaced by a
  -- renewal, or left behind by a disconnect) is ignored; Google stops only on
  -- a 5xx, so the route still answers it with 200.
  if account.provider_connection_id is null or account.retired_at is not null
    or account.subscription_id is distinct from p_channel_id
    or not exists (select 1 from app.provider_connections where id = connection_id
      and status in ('connected', 'degraded') and revoked_at is null) then
    return 'unknown';
  end if;
  if account.sync_requested_at is not null then
    return 'already_pending';
  end if;
  update app.booking_accounts set sync_requested_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = connection_id;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (outbox_id, 'provider_connection', connection_id, 'provena/booking.sync.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', correlation, 'causationId', null,
      'outboxEventId', outbox_id, 'companyId', account.company_id, 'roleId', null,
      'candidacyId', null, 'recordId', connection_id),
    1, 'booking.sync.requested.v1:' || outbox_id::text, correlation, null);
  return 'requested';
end
$function$;

comment on function private.request_booking_sync(uuid, text) is
  'Worker door. Records that an authenticated Google Calendar ping on the connection''s current channel asked for a sync, and writes provena/booking.sync.requested.v1 only when no request is already pending, so a busy calendar writes one outbox row. Outcomes: requested, already_pending, unknown (no live Google connection on that channel). Worker only.';

create function private.claim_google_calendar_sync(p_connection_id uuid, p_claim_token uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  now_value timestamptz := pg_catalog.transaction_timestamp();
  claimed uuid;
begin
  -- p_limit stays for the signature: a claim takes one connection, by id.
  if p_connection_id is null or p_claim_token is null or p_limit is null or p_limit not between 1 and 50 then
    return '[]'::jsonb;
  end if;
  -- A connection that failed at the first-sync page cap would only fail there
  -- again, so it waits for a reconnect. A refused claim keeps any pending
  -- request, which the due sweep asks for again once it is fifteen minutes old.
  update app.booking_accounts a set reconcile_claim_token = p_claim_token,
    reconcile_claimed_at = now_value, sync_requested_at = null
  from app.provider_connections c
  where a.provider_connection_id = p_connection_id and a.provider = 'google_calendar'
    and c.id = a.provider_connection_id and c.provider = a.provider
    and c.status in ('connected', 'degraded') and c.revoked_at is null
    and a.retired_at is null and a.work_operation is null and a.access_token_envelope is not null
    and (a.reconcile_claimed_at is null or a.reconcile_claimed_at <= now_value - interval '10 minutes')
    and (c.last_error_code is distinct from 'google_calendar_too_many_events'
      or coalesce(a.reconciled_at < c.connected_at, true))
  returning a.provider_connection_id into claimed;
  if claimed is null then
    return '[]'::jsonb;
  end if;
  return pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('connectionId', claimed));
end
$function$;

comment on function private.claim_google_calendar_sync(uuid, uuid, integer) is
  'Worker door. Claims one Google Calendar connection by id for a sync for ten minutes on the catch-up claim columns, clearing its pending sync request. A null id, a connection claimed in the last ten minutes, and one that stopped at the first-sync page cap and has not reconnected since claim nothing. p_limit must be between 1 and 50 and is otherwise unused. Returns [{connectionId}] or []. Worker only.';

create function private.request_due_google_calendar_syncs(p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  now_value timestamptz := pg_catalog.transaction_timestamp();
  due record;
  outbox_id uuid;
  correlation uuid;
  requested integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 100 then
    return 0;
  end if;
  -- Claimable as private.claim_google_calendar_sync decides it, and due when
  -- never synced, reconnected since the last sync, holding a claim that lapsed
  -- without finishing, past the connection's own spread of 45 to 74 minutes
  -- (which keeps the hourly syncs from reaching Google together), or holding
  -- a request fifteen minutes old, whose event was lost or whose claim was
  -- refused. A newer pending request is still on its way.
  for due in
    select a.provider_connection_id, a.company_id from app.booking_accounts a
    join app.provider_connections c on c.id = a.provider_connection_id and c.provider = a.provider
    where a.provider = 'google_calendar'
      and c.status in ('connected', 'degraded') and c.revoked_at is null
      and a.retired_at is null and a.work_operation is null and a.access_token_envelope is not null
      and (a.reconcile_claimed_at is null or a.reconcile_claimed_at <= now_value - interval '10 minutes')
      and (c.last_error_code is distinct from 'google_calendar_too_many_events'
        or coalesce(a.reconciled_at < c.connected_at, true))
      and (a.sync_requested_at is null or a.sync_requested_at <= now_value - interval '15 minutes')
      and (a.sync_requested_at is not null or a.reconcile_claimed_at is not null
        or a.reconciled_at is null or a.reconciled_at < c.connected_at
        or a.reconciled_at <= now_value - pg_catalog.make_interval(mins => 45
          + (((pg_catalog.hashtextextended(a.provider_connection_id::text, 0) % 30) + 30) % 30)::integer))
    order by a.reconciled_at nulls first, a.provider_connection_id
    limit p_limit
    for update of a skip locked
  loop
    outbox_id := pg_catalog.gen_random_uuid();
    correlation := pg_catalog.gen_random_uuid();
    update app.booking_accounts set sync_requested_at = now_value
    where provider_connection_id = due.provider_connection_id;
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id)
    values (outbox_id, 'provider_connection', due.provider_connection_id, 'provena/booking.sync.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', correlation, 'causationId', null,
        'outboxEventId', outbox_id, 'companyId', due.company_id, 'roleId', null,
        'candidacyId', null, 'recordId', due.provider_connection_id),
      1, 'booking.sync.requested.v1:' || outbox_id::text, correlation, null);
    requested := requested + 1;
  end loop;
  return requested;
end
$function$;

comment on function private.request_due_google_calendar_syncs(integer) is
  'Worker door. Requests a sync for up to p_limit (1 to 100) due Google Calendar connections, oldest sync first: records each one''s pending request and writes one provena/booking.sync.requested.v1 row per connection. Due means claimable and never synced, reconnected since its last sync, holding a claim that lapsed, past its jittered 45 to 74 minute interval, or holding a request at least fifteen minutes old; a newer pending request is not requested again, and a connection stopped at the first-sync page cap waits for a reconnect. Returns how many it requested. Worker only.';

create function private.load_google_calendar_sync_filter(p_connection_id uuid, p_claim_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'candidateEmails', coalesce((
      select pg_catalog.jsonb_agg(candidate.email order by candidate.email)
      from (select pg_catalog.lower(m.normalized_value::text) as email
        from app.candidacies c
        join app.roles r on r.id = c.role_id and r.company_id = a.company_id
        join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
        where c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
        -- A stored booking keeps its own addresses whatever its candidacy's
        -- stage, so a later listing cancels it only when they leave the event.
        union
        select b.attendee_email::text from app.meeting_bookings b
        where b.provider_connection_id = a.provider_connection_id and b.attendee_email is not null
        union
        select pg_catalog.unnest(b.attendee_emails)::text from app.meeting_bookings b
        where b.provider_connection_id = a.provider_connection_id and b.attendee_emails is not null) as candidate),
      '[]'::jsonb),
    'storedUids', coalesce((
      select pg_catalog.jsonb_agg(b.booking_uid order by b.booking_uid)
      from app.meeting_bookings b where b.provider_connection_id = a.provider_connection_id),
      '[]'::jsonb))
  from app.booking_accounts a
  where a.provider_connection_id = p_connection_id and a.provider = 'google_calendar'
    and a.reconcile_claim_token = p_claim_token
    and a.reconcile_claimed_at > pg_catalog.statement_timestamp() - interval '10 minutes'
$function$;

comment on function private.load_google_calendar_sync_filter(uuid, uuid) is
  'Worker door. While the sync claim is held: the lower-cased valid emails of candidacies introduced or later on the connection''s own Company''s Roles plus the addresses its stored bookings matched, and the event ids already stored for the connection, so the worker drops every other event in memory. Null when the claim is not held. Worker only.';

create function private.reset_google_calendar_sync_token(p_connection_id uuid, p_claim_token uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update app.booking_accounts set sync_token = null, updated_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = p_connection_id and provider = 'google_calendar'
    and reconcile_claim_token = p_claim_token
    and reconcile_claimed_at > pg_catalog.transaction_timestamp() - interval '10 minutes';
  if not found then
    return 'claim_lost';
  end if;
  return 'reset';
end
$function$;

comment on function private.reset_google_calendar_sync_token(uuid, uuid) is
  'Worker door. Fenced on the sync claim: forgets a sync token Google answered 410 Gone for, so the sync starts again from a bounded full listing. Returns reset or claim_lost. Worker only.';

create or replace function private.apply_meeting_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  existing app.meeting_bookings%rowtype;
  provider_value text;
  uid_value text := p_booking->>'uid';
  previous_value text := nullif(p_booking->>'previousUid', '');
  successor_value text := nullif(p_booking->>'successorUid', '');
  status_value text := p_booking->>'status';
  tombstone boolean := pg_catalog.jsonb_typeof(p_booking) = 'object' and not (p_booking ? 'startAt');
  start_value timestamptz;
  end_value timestamptz;
  updated_value timestamptz;
  event_type_value text := nullif(p_booking->>'eventTypeRef', '');
  emails text[];
  matched_emails text[];
  match_count integer;
  ref_value text := nullif(p_booking->>'provenaRef', '');
  match_method_value text := 'email';
  transitioned boolean := false;
  matched_candidacy uuid;
  matched_email text;
  booking_id uuid;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select provider into provider_value from app.booking_accounts where provider_connection_id = p_connection_id;
  provider_value := coalesce(provider_value, 'calcom');
  if p_connection_id is null or p_correlation_id is null or pg_catalog.jsonb_typeof(p_booking) is distinct from 'object'
    or not private.booking_identifier_is_valid(provider_value, 'booking_uid', uid_value) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  if tombstone then
    if status_value is distinct from 'cancelled' or exists (select 1 from pg_catalog.jsonb_object_keys(p_booking) k
      where k not in ('uid', 'status')) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
  else
    if (previous_value is not null and not private.booking_identifier_is_valid(provider_value, 'booking_uid', previous_value))
      or status_value is null or status_value not in ('accepted', 'pending', 'cancelled', 'rejected', 'rescheduled')
      or pg_catalog.jsonb_typeof(p_booking->'attendeeEmails') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p_booking->'attendeeEmails') > 50
      or (event_type_value is not null and not (event_type_value ~ '^[[:graph:]]+$' and pg_catalog.length(event_type_value) <= 512)) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
    if successor_value is not null and (status_value <> 'rescheduled'
      or successor_value = uid_value or successor_value is not distinct from previous_value
      or not private.booking_identifier_is_valid(provider_value, 'booking_uid', successor_value)) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
    begin
      start_value := (p_booking->>'startAt')::timestamptz;
      end_value := (p_booking->>'endAt')::timestamptz;
      updated_value := (p_booking->>'providerUpdatedAt')::timestamptz;
    exception when others then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end;
    if start_value is null or end_value is null or end_value < start_value then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or not exists (select 1 from app.provider_connections
    where id = p_connection_id and provider = account.provider and status in ('connected', 'degraded')) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_unavailable');
  end if;

  -- The original of a rescheduled booking reports itself cancelled; the row
  -- already follows the new uid, so that report is stale.
  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id and previous_uid = uid_value and booking_uid <> uid_value
  limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;

  if tombstone then
    select * into existing from app.meeting_bookings
    where provider_connection_id = p_connection_id and booking_uid = uid_value for update;
    if existing.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'dropped');
    end if;
    update app.meeting_bookings set status = 'cancelled',
      cancelled_at = coalesce(cancelled_at, now_value), updated_at = now_value
    where id = existing.id;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state, 'transitioned', false);
  end if;

  select pg_catalog.array_agg(distinct pg_catalog.lower(pg_catalog.btrim(value)))
  into emails from pg_catalog.jsonb_array_elements_text(p_booking->'attendeeEmails') as value
  where pg_catalog.length(value) between 3 and 254;

  -- A reschedule that names its successor only moves a stored original onto
  -- the successor uid; it never stores a booking of its own.
  if successor_value is not null then
    return private.apply_meeting_booking_successor(p_connection_id, uid_value, previous_value,
      successor_value, event_type_value, updated_value, now_value);
  end if;

  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id
    and (booking_uid = uid_value or (previous_value is not null and booking_uid = previous_value))
  order by (booking_uid = uid_value) desc limit 1 for update;
  if existing.id is not null then
    if existing.provider_updated_at is not null and updated_value is not null
      and updated_value < existing.provider_updated_at then
      return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
    end if;
    update app.meeting_bookings set
      booking_uid = uid_value,
      previous_uid = case when booking_uid <> uid_value then booking_uid else previous_uid end,
      event_type_ref = coalesce(event_type_value, event_type_ref),
      status = status_value, start_at = start_value, end_at = end_value,
      cancelled_at = case when status_value = 'cancelled' then coalesce(cancelled_at, now_value) else null end,
      provider_updated_at = coalesce(updated_value, provider_updated_at),
      updated_at = now_value
    where id = existing.id;
    -- A booking stored first as pending, declined or rescheduled moves its
    -- candidacy when it becomes accepted.
    if status_value = 'accepted' and existing.status <> 'accepted'
      and existing.match_state in ('matched', 'linked') then
      transitioned := private.schedule_candidacy_from_booking(existing.candidacy_id, existing.id, 'provider',
        null, p_connection_id, existing.match_method, p_correlation_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state, 'transitioned', transitioned);
  end if;

  -- A reference resolves only to a candidacy on a Role of this connection's
  -- own Company; a reference from anywhere else matches nothing and the
  -- attendee email is tried instead.
  if ref_value is not null and ref_value ~ '^[A-Za-z0-9_-]{22}$' then
    select c.id into matched_candidacy
    from app.candidacy_booking_refs ref_row
    join app.candidacies c on c.id = ref_row.candidacy_id
    join app.roles r on r.id = c.role_id and r.company_id = account.company_id
    where ref_row.ref = ref_value
      and c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer');
    if matched_candidacy is not null then
      match_count := 1;
      match_method_value := 'ref';
      select pg_catalog.lower(m.normalized_value::text) into matched_email
      from app.candidacies c join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email'
      where c.id = matched_candidacy and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]))
      limit 1;
    end if;
  end if;

  if match_method_value = 'email' then
    -- Candidates introduced (or later) on this Company's Roles whose email is
    -- an attendee. A Role of another Company never matches.
    select pg_catalog.count(distinct c.id), (pg_catalog.array_agg(distinct c.id))[1],
      (pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text)))[1],
      pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text))
    into match_count, matched_candidacy, matched_email, matched_emails
    from app.candidacies c
    join app.roles r on r.id = c.role_id and r.company_id = account.company_id
    join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
    where c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
      and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]))
      and private.booking_match_respects_introduction(account.provider, c.id, start_value);
  end if;
  if match_count = 0 then
    return pg_catalog.jsonb_build_object('outcome', 'dropped');
  end if;
  insert into app.meeting_bookings (
    provider_connection_id, provider, company_id, booking_uid, previous_uid, event_type_ref, status,
    start_at, end_at, attendee_email, attendee_emails, provena_ref, candidacy_id, match_method, match_state,
    provider_updated_at, cancelled_at, correlation_id)
  values (p_connection_id, account.provider, account.company_id, uid_value, previous_value, event_type_value,
    status_value, start_value, end_value, matched_email,
    case when match_count > 1 then matched_emails else null end,
    case when match_method_value = 'ref' then ref_value else null end,
    case when match_count = 1 then matched_candidacy else null end, match_method_value,
    case when match_count = 1 then 'matched' else 'ambiguous' end,
    updated_value, case when status_value = 'cancelled' then now_value else null end, p_correlation_id)
  returning id into booking_id;
  -- An accepted booking moves only an introduced candidacy, and only to
  -- scheduled. Any later stage is recorded on the booking and left alone.
  if match_count = 1 and status_value = 'accepted' then
    transitioned := private.schedule_candidacy_from_booking(matched_candidacy, booking_id, 'provider',
      null, p_connection_id, match_method_value, p_correlation_id);
  end if;
  return pg_catalog.jsonb_build_object('outcome', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'bookingId', booking_id, 'candidacyId', case when match_count = 1 then matched_candidacy else null end,
    'matchState', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'transitioned', transitioned);
end
$function$;

comment on function private.apply_meeting_booking(uuid, jsonb, uuid) is
  'Worker door. Applies one booking in the common shape, or a tombstone, from a live connection of any provider: matches by reference then attendee email, drops anything unmatched before a write, and moves an introduced candidacy to scheduled whenever a matched or linked booking becomes accepted. A rescheduled booking that names its successorUid moves a stored booking onto the successor uid with its old time until the successor arrives, and is dropped when nothing is stored. A Google Calendar email match counts only for a candidacy introduced before the event starts. Outcomes: matched, ambiguous, updated, stale, dropped, connection_unavailable, invalid. Worker only.';

-- Google may show its own error page and never return when a Workspace admin
-- blocks the app, so an attempt that outlived its state is the only signal.
create function private.load_abandoned_booking_oauth(p_token_hash text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select s.provider
  from app.booking_connect_invitations i
  join lateral (
    select o.provider, o.consumed_at, o.expires_at from app.oauth_states o
    where o.booking_invitation_id = i.id
    order by o.created_at desc, o.id desc
    limit 1
  ) s on true
  where p_token_hash ~ '^[a-f0-9]{64}$' and i.token_hash = p_token_hash
    and i.status in ('pending', 'failed') and i.expires_at > pg_catalog.statement_timestamp()
    and s.consumed_at is null and s.expires_at <= pg_catalog.statement_timestamp()
$function$;

comment on function private.load_abandoned_booking_oauth(text) is
  'Public bearer read. The provider of a pending or failed invitation''s latest sign-in attempt when that attempt expired without returning, else null. Google shows its own page when a Workspace admin blocks the app. Web only.';

-- A refused sign-in returns with the provider's error and no code; closing its
-- state keeps a hiring manager who pressed Cancel from reading as blocked.
create function private.close_booking_oauth(p_provider text, p_state_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare state_id uuid;
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' then
    return 'unavailable';
  end if;
  update app.oauth_states set consumed_at = pg_catalog.transaction_timestamp(),
    pkce_verifier_ciphertext_or_secret_ref = null
  where state_hash = p_state_hash and provider = p_provider and consumed_at is null
  returning id into state_id;
  return case when state_id is null then 'unavailable' else 'closed' end;
end
$function$;

comment on function private.close_booking_oauth(text, text) is
  'Public callback door. Closes the provider''s unconsumed sign-in state after the provider refused it or the hiring manager came back after it expired, so it neither completes later nor reads as an admin block. Returns closed or unavailable. Web only.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.booking_match_respects_introduction(text,uuid,timestamptz)',
    'private.request_booking_sync(uuid,text)',
    'private.claim_google_calendar_sync(uuid,uuid,integer)',
    'private.request_due_google_calendar_syncs(integer)',
    'private.load_google_calendar_sync_filter(uuid,uuid)',
    'private.reset_google_calendar_sync_token(uuid,uuid)',
    'private.apply_meeting_booking(uuid,jsonb,uuid)',
    'private.load_abandoned_booking_oauth(text)',
    'private.close_booking_oauth(text,text)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.request_booking_sync(uuid, text),
  private.claim_google_calendar_sync(uuid, uuid, integer),
  private.request_due_google_calendar_syncs(integer),
  private.load_google_calendar_sync_filter(uuid, uuid),
  private.reset_google_calendar_sync_token(uuid, uuid),
  private.apply_meeting_booking(uuid, jsonb, uuid)
to provena_worker;
grant execute on function
  private.load_abandoned_booking_oauth(text),
  private.close_booking_oauth(text, text)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211022300', '20261130133859', null);

reset search_path;
reset role;

commit;
