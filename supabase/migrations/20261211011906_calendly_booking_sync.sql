-- PRO-828: Calendly booking sync. The booking door learns Calendly's
-- reschedule, which arrives as a cancellation naming its successor and a
-- creation naming its original, in either order. The worker gains a webhook
-- target read that tells a removed connection from an unknown one, and a sync
-- context read for the Calendly catch-up. A reconnect that fails after it may
-- have removed the live subscription leaves that connection degraded and
-- marks the subscription lost, which keeps a catch-up from reporting it healthy
-- until a setup or repair replaces it. A Calendly connection is never settled
-- without its subscription's creator.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.meeting_bookings') is null
    or pg_catalog.to_regclass('app.booking_accounts') is null
    or pg_catalog.to_regclass('app.candidacy_booking_refs') is null
    or pg_catalog.to_regprocedure('private.apply_meeting_booking(uuid,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.settle_booking_connection_work(uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.finish_booking_sync(uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.booking_identifier_is_valid(text,text,text)') is null
    or pg_catalog.to_regprocedure('private.schedule_candidacy_from_booking(uuid,uuid,app.actor_kind,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_booking_webhook_secret(text,uuid)') is null then
    raise exception 'Calendly booking sync prerequisites are missing';
  end if;
end
$check$;

alter table app.booking_accounts add column subscription_lost_at timestamptz;

comment on column app.booking_accounts.subscription_lost_at is
  'When a reconnect that removes the old subscription before creating its own failed, so the subscription the row names may be gone. While set, a catch-up never reports the connection healthy. A successful setup, a teardown or a subscription repair clears it.';

-- Calendly cancels the original invitee of a reschedule and names the new
-- one. A stored row moves onto the successor's uid at once, keeping its time
-- and provider update time, so the successor's own creation, whichever order
-- it arrives in, finds the row by uid and is never older than what it holds.
-- A report that finds nothing stored is dropped, never inserted: after a
-- second reschedule the stored row has moved past this uid, and the catch-up
-- re-reads every earlier invitee of the chain, so inserting would keep a
-- phantom booking per hop. The successor's own creation matches as usual.
create function private.apply_meeting_booking_successor(
  p_connection_id uuid, p_uid text, p_previous_uid text, p_successor_uid text, p_event_type_ref text,
  p_updated_at timestamptz, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare existing app.meeting_bookings%rowtype;
begin
  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id and booking_uid = p_successor_uid
  limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;
  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id
    and (booking_uid = p_uid or (p_previous_uid is not null and booking_uid = p_previous_uid))
  order by (booking_uid = p_uid) desc limit 1 for update;
  if existing.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'dropped');
  end if;
  if existing.provider_updated_at is not null and p_updated_at is not null
    and p_updated_at < existing.provider_updated_at then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;
  update app.meeting_bookings set
    booking_uid = p_successor_uid,
    previous_uid = p_uid,
    event_type_ref = coalesce(p_event_type_ref, event_type_ref),
    status = 'rescheduled',
    cancelled_at = null,
    updated_at = p_now
  where id = existing.id;
  return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
    'candidacyId', existing.candidacy_id, 'matchState', existing.match_state, 'transitioned', false);
end
$function$;

comment on function private.apply_meeting_booking_successor(uuid, text, text, text, text, timestamptz, timestamptz) is
  'Internal. The stored-row half of a reschedule that names its successor: stale when a row already follows the successor, otherwise moves the stored original onto the successor uid as rescheduled with its time kept; dropped when nothing is stored. No grant.';

-- The common booking shape: uid, previousUid, successorUid, status, startAt,
-- endAt, eventTypeRef, attendeeEmails, provenaRef, providerUpdatedAt. A
-- tombstone is uid and status cancelled only, and applies only to a stored
-- uid. successorUid names the booking that replaces a rescheduled one.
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
      and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]));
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
  'Worker door. Applies one booking in the common shape, or a tombstone, from a live connection of any provider: matches by reference then attendee email, drops anything unmatched before a write, and moves an introduced candidacy to scheduled whenever a matched or linked booking becomes accepted. A rescheduled booking that names its successorUid moves a stored booking onto the successor uid with its old time until the successor arrives, and is dropped when nothing is stored. Outcomes: matched, ambiguous, updated, stale, dropped, connection_unavailable, invalid. Worker only.';

-- The webhook route answers a delivery for a removed connection differently
-- from one for a connection it has never seen or that is still being set up,
-- so it needs the two told apart. Live uses the same rule as
-- private.load_booking_webhook_secret.
create function private.load_booking_webhook_target(p_provider text, p_connection_public_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (select pg_catalog.jsonb_build_object('outcome', 'live', 'connectionId', c.id,
        'secretEnvelope', a.webhook_secret_envelope, 'subscriptionCreator', a.subscription_creator)
      from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
      where c.public_id = p_connection_public_id and c.provider = p_provider
        and p_provider in ('calcom', 'calendly', 'google_calendar')
        and c.status in ('connected', 'degraded') and c.revoked_at is null
        and a.webhook_secret_envelope is not null),
    (select pg_catalog.jsonb_build_object('outcome', 'gone')
      from app.provider_connections c left join app.booking_accounts a on a.provider_connection_id = c.id
      where c.public_id = p_connection_public_id and c.provider = p_provider
        and p_provider in ('calcom', 'calendly', 'google_calendar')
        and (c.status in ('disconnected', 'revoked') or c.revoked_at is not null or a.retired_at is not null)),
    pg_catalog.jsonb_build_object('outcome', 'unknown'))
$function$;

comment on function private.load_booking_webhook_target(text, uuid) is
  'Worker door. Where a booking webhook for a connection public id goes: live with the connection id, signing secret envelope and Calendly subscription creator for a connected or degraded connection holding a secret; gone for a disconnected, revoked or retired connection of that provider; unknown otherwise, a connection still being set up included. Worker only.';

-- The Calendly catch-up lists the connected user's invitees and keeps only
-- those whose email belongs to a candidate the booking door could match, so
-- it asks for those addresses instead of fetching every attendee it is shown.
create function private.load_booking_sync_context(p_connection_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object('connectionPublicId', pc.public_id,
    'providerUserId', a.provider_user_id, 'subscriptionId', a.subscription_id,
    'subscriptionCreator', a.subscription_creator,
    'candidateEmails', coalesce((
      select pg_catalog.jsonb_agg(candidate.email order by candidate.email collate pg_catalog."C")
      from (
        select distinct pg_catalog.lower(m.normalized_value::text) collate pg_catalog."C" as email
        from app.roles r
        join app.candidacies c on c.role_id = r.id
        join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
        where r.company_id = a.company_id
          and (c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
            or (c.current_pipeline_state = 'client_approved'
              and exists (select 1 from app.candidacy_booking_refs ref_row where ref_row.candidacy_id = c.id)))
        order by 1
        limit 1000) candidate), '[]'::jsonb))
  from app.provider_connections pc join app.booking_accounts a on a.provider_connection_id = pc.id
  where pc.id = p_connection_id and pc.provider = a.provider
    and pc.status in ('connected', 'degraded') and pc.revoked_at is null
    and a.retired_at is null and a.provider_user_id is not null
$function$;

comment on function private.load_booking_sync_context(uuid) is
  'Worker door. For a live booking connection: its public id, the provider user id, subscription id and subscription creator, and up to 1000 sorted candidate emails a booking at that Company could match (candidacies introduced or later, or client approved with a booking reference). Carries personal data: the emails stay inside the worker step that filters the catch-up and are never logged, stored or sent in an event. Null for any other connection. Worker only.';

create or replace function private.settle_booking_connection_work(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  outcome_value text := p_result->>'outcome';
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts
  where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.work_status <> 'claimed'
    or account.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking settlement error code is invalid';
  end if;

  if outcome_value = 'connected' and account.work_operation in ('setup', 'teardown') then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope')
      or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope')
      or not private.booking_identifier_is_valid(account.provider, 'subscription', p_result->>'subscriptionId')
      or (p_result->>'subscriptionCreator' is not null and (account.provider <> 'calendly'
        or p_result->>'subscriptionCreator' !~ '^https://api[.]calendly[.]com/(users|organizations)/[A-Za-z0-9_-]{1,64}$'))
      -- A Calendly delivery is checked against its creator, so one without
      -- a creator would refuse every delivery.
      or (account.provider = 'calendly' and p_result->>'subscriptionCreator' is null)
      or (p_result->>'subscriptionResourceId' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'subscriptionResourceId' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'subscriptionResourceId') <= 512)))
      or (p_result->>'subscriptionExpiresAt' is not null and account.provider <> 'google_calendar')
      or (p_result->>'syncToken' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048))) then
      raise exception 'booking settlement is malformed';
    end if;
  end if;

  if account.work_operation = 'setup' and outcome_value = 'connected' then
    if (p_result->>'refreshTokenEnvelope' is not null
        and not private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope'))
      or not private.booking_identifier_is_valid(account.provider, 'user', p_result->>'providerUserId') then
      raise exception 'booking settlement is malformed';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0, last_error_code = null,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = p_result->>'refreshTokenEnvelope',
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      provider_user_id = p_result->>'providerUserId',
      provider_email = nullif(pg_catalog.lower(pg_catalog.btrim(p_result->>'providerEmail')), ''),
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      sync_token = p_result->>'syncToken', subscription_lost_at = null,
      -- A catch-up still running holds the replaced credential, so it loses its
      -- claim rather than writing that credential over this one.
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', connected_at = now_value,
      revoked_at = null, last_health_check_at = now_value, last_error_code = null, updated_at = now_value
    where id = p_connection_id;
    update app.booking_connect_invitations set status = 'connected'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;

  -- A disconnect that arrived while setup was in flight: keep what setup
  -- created so the teardown can remove it, then let the teardown run.
  if account.work_operation = 'teardown' and outcome_value = 'connected' then
    update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = now_value, attempt_count = 0,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = case when private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else null end,
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      subscription_lost_at = null,
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'teardown' and outcome_value in ('torn_down', 'failed') then
    -- With no access token there is nothing a retry could remove.
    if outcome_value = 'failed' and coalesce((p_result->>'retryable')::boolean, false)
      and account.attempt_count < 5 and account.access_token_envelope is not null then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 5 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    -- After the last attempt the secrets go regardless: the hiring manager can
    -- still revoke Provena's access at the provider, and Provena keeps nothing usable.
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0,
      last_error_code = case when outcome_value = 'failed' then 'teardown_incomplete' else null end,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = null, refresh_token_envelope = null, access_token_expires_at = null,
      subscription_id = null, webhook_secret_envelope = null, subscription_creator = null,
      subscription_resource_id = null, subscription_expires_at = null, sync_token = null,
      subscription_lost_at = null, token_lease_token = null, token_lease_expires_at = null,
      -- A catch-up still running loses its claim, so it cannot write a token
      -- back once the secrets are gone.
      reconcile_claim_token = null, reconcile_claimed_at = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'setup' and outcome_value = 'failed' then
    -- A consumed OAuth code cannot be exchanged twice, so only an untouched
    -- credential is retried.
    if coalesce((p_result->>'retryable')::boolean, false) and account.attempt_count < 5
      and not coalesce((p_result->>'credentialConsumed')::boolean, false) then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 2 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, last_error_code = coalesce(error_code, 'setup_failed'),
      pending_credential_envelope = null, pending_verifier_envelope = null,
      -- A catch-up that read the old subscription before it was removed loses
      -- its claim, so it cannot report the connection healthy afterwards.
      reconcile_claim_token = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then null else reconcile_claim_token end,
      reconcile_claimed_at = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then null else reconcile_claimed_at end,
      subscription_lost_at = case when coalesce((p_result->>'subscriptionAtRisk')::boolean, false)
        then coalesce(subscription_lost_at, now_value) else subscription_lost_at end,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set
      -- A rejected new credential leaves an earlier working connection as it
      -- was: its own token and subscription are untouched. A reconnect that
      -- may have removed that subscription leaves it degraded instead, so the
      -- hiring manager is asked to reconnect rather than shown a connection
      -- that receives nothing. Only a connected connection is degraded. A
      -- reconnect of any other connection reads pending, and that cannot tell
      -- a degraded connection from one whose disconnect was still queued.
      status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
        when coalesce((p_result->>'subscriptionAtRisk')::boolean, false) and status = 'connected'
          then 'degraded'::app.connection_status
        else status end,
      revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
      last_health_check_at = now_value, last_error_code = coalesce(error_code, 'setup_failed'),
      updated_at = now_value
    where id = p_connection_id;
    -- A setup that failed for good on a connection that is not working and
    -- holds no token (a first attempt, or a reconnect after its teardown
    -- finished) releases the hiring manager to try another provider. A row that
    -- still holds a token stays live, so it can still be seen and disconnected.
    update app.booking_accounts set retired_at = now_value
    where provider_connection_id = p_connection_id and retired_at is null
      and access_token_envelope is null
      and not exists (select 1 from app.provider_connections
        where id = p_connection_id and status = 'connected');
    -- A retired connection no longer needs a new link, so its unhealthy task closes.
    if found then
      perform private.complete_calcom_task('booking_connection_unhealthy:' || p_connection_id::text);
    end if;
    update app.booking_connect_invitations set status = 'failed'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;
  raise exception 'booking settlement outcome does not match the claimed work';
end
$function$;

comment on function private.settle_booking_connection_work(uuid, uuid, jsonb) is
  'Worker door. Fenced on the claim token: records a finished setup (tokens, provider user and email, subscription and its provider-specific detail), a teardown, or a failure; a failed reconnect that may have removed the live subscription leaves the connection degraded and marks the subscription lost, and a successful setup or a teardown clears that mark. Returns settled or claim_lost. Worker only.';

create or replace function private.finish_booking_sync(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.reconcile_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking sync error code is invalid';
  end if;
  if p_result->>'outcome' = 'reconciled' then
    if p_result->>'syncToken' is not null and (account.provider <> 'google_calendar'
      or not (p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048)) then
      raise exception 'booking sync token is malformed';
    end if;
    update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
      reconciled_at = now_value,
      booking_cursor = greatest(booking_cursor, (p_result->>'cursor')::timestamptz),
      sync_token = coalesce(p_result->>'syncToken', sync_token),
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    -- Reading bookings says nothing of the subscription: one marked lost keeps
    -- the connection degraded with its error until a setup or repair replaces it.
    update app.provider_connections set
      status = case when account.subscription_lost_at is null then 'connected'::app.connection_status
        else status end,
      last_health_check_at = now_value,
      last_error_code = case when account.subscription_lost_at is null then null else last_error_code end,
      updated_at = now_value
    where id = p_connection_id and status in ('connected', 'degraded');
    return 'settled';
  end if;
  update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
    reconciled_at = now_value, updated_at = now_value
  where provider_connection_id = p_connection_id;
  update app.provider_connections set
    status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
      else 'degraded'::app.connection_status end,
    revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
    last_health_check_at = now_value, last_error_code = coalesce(error_code, 'booking_sync_failed'),
    updated_at = now_value
  where id = p_connection_id and status in ('connected', 'degraded');
  return 'settled';
end
$function$;

comment on function private.finish_booking_sync(uuid, uuid, jsonb) is
  'Worker door. Fenced on the catch-up claim: advances the cursor (and Google sync token) and marks the connection healthy unless its subscription is marked lost, or marks it degraded or revoked. Tokens are saved only through store_booking_tokens. Returns settled or claim_lost. Worker only.';

revoke all on function private.apply_meeting_booking_successor(uuid, text, text, text, text, timestamptz, timestamptz)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
revoke all on function private.load_booking_webhook_target(text, uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
revoke all on function private.load_booking_sync_context(uuid)
  from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker,
    provena_release_operator, provena_backup;
grant execute on function
  private.load_booking_webhook_target(text, uuid),
  private.load_booking_sync_context(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261211011906', '20261130133859', null);

reset search_path;
reset role;
commit;
