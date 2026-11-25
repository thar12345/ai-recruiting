begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

alter table app.calcom_accounts
  add column booking_cursor timestamptz,
  add column reconcile_claim_token uuid,
  add column reconcile_claimed_at timestamptz,
  add column reconciled_at timestamptz,
  add constraint calcom_accounts_reconcile_claim_check check (
    (reconcile_claim_token is null) = (reconcile_claimed_at is null));
comment on column app.calcom_accounts.booking_cursor is
  'The latest cal.com booking update time hourly reconciliation has applied. Bookings updated at or after it are re-read.';

create table app.calcom_bookings (
  id uuid not null default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  company_id uuid not null,
  booking_uid text not null,
  previous_uid text,
  event_type_id bigint,
  status text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  attendee_email text,
  provena_ref text,
  candidacy_id uuid,
  match_method text not null,
  match_state text not null,
  provider_updated_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint calcom_bookings_pkey primary key (id),
  constraint calcom_bookings_connection_fkey foreign key (provider_connection_id)
    references app.calcom_accounts (provider_connection_id) on delete restrict,
  constraint calcom_bookings_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint calcom_bookings_candidacy_fkey foreign key (candidacy_id)
    references app.candidacies (id) on delete restrict,
  constraint calcom_bookings_uid_key unique (provider_connection_id, booking_uid),
  constraint calcom_bookings_uid_check check (
    booking_uid ~ '^[A-Za-z0-9_-]{1,128}$'
    and (previous_uid is null or previous_uid ~ '^[A-Za-z0-9_-]{1,128}$')),
  constraint calcom_bookings_status_check check (status in ('accepted', 'pending', 'cancelled', 'rejected')),
  constraint calcom_bookings_time_check check (end_at >= start_at),
  constraint calcom_bookings_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null)),
  constraint calcom_bookings_email_check check (
    attendee_email is null or (attendee_email = pg_catalog.lower(attendee_email)
      and pg_catalog.length(attendee_email) <= 254)),
  constraint calcom_bookings_ref_check check (provena_ref is null or provena_ref ~ '^[A-Za-z0-9_-]{22}$'),
  constraint calcom_bookings_match_method_check check (match_method in ('ref', 'email')),
  constraint calcom_bookings_match_state_check check (
    (match_state = 'matched' and candidacy_id is not null)
    or (match_state in ('ambiguous', 'dismissed') and candidacy_id is null)
    or (match_state = 'linked' and candidacy_id is not null))
);
create index calcom_bookings_candidacy_idx on app.calcom_bookings (candidacy_id, start_at desc)
  where candidacy_id is not null;
create index calcom_bookings_ambiguous_idx on app.calcom_bookings (company_id, start_at)
  where match_state = 'ambiguous';
comment on table app.calcom_bookings is
  'cal.com bookings that are provably Provena candidates: a valid reference or an attendee email of a candidate introduced at the same Company. Every other booking is dropped before any write. Holds no notes, names or raw payload.';

do $tables$
begin
  execute 'alter table app.calcom_bookings enable row level security';
  execute 'revoke all on app.calcom_bookings from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup';
  execute 'grant select on app.calcom_bookings to provena_backup';
  execute 'create policy backup_select on app.calcom_bookings for select to provena_backup using (true)';
end
$tables$;

-- The webhook route verifies cal.com's HMAC with the connection's own secret
-- before it parses or stores anything, so it needs the encrypted secret first.
create function private.load_calcom_webhook_secret(p_connection_public_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object('connectionId', c.id, 'secretEnvelope', a.webhook_secret_envelope)
  from app.provider_connections c join app.calcom_accounts a on a.provider_connection_id = c.id
  where c.public_id = p_connection_public_id and c.provider = 'calcom'
    and c.status in ('connected', 'degraded') and c.revoked_at is null
    and a.webhook_secret_envelope is not null
$function$;
comment on function private.load_calcom_webhook_secret(uuid) is
  'Worker read for the cal.com webhook route: the encrypted webhook secret of a live connection, or null. A disconnected or revoked connection has none.';

create function private.accept_calcom_webhook(
  p_connection_public_id uuid, p_event_type text, p_payload jsonb, p_payload_sha256 text,
  p_dedupe_key text, p_authenticated_at timestamptz, p_received_at timestamptz, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare accepted record;
begin
  if p_event_type is null or p_event_type not in ('BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED')
    or p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object'
    or p_dedupe_key is null or p_dedupe_key !~ '^[a-f0-9]{64}$'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.provider_connections where public_id = p_connection_public_id
    and provider = 'calcom' and status in ('connected', 'degraded') and revoked_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_not_found');
  end if;
  select * into accepted from private.accept_webhook_event('calcom', p_connection_public_id, p_event_type,
    p_payload, p_payload_sha256, p_dedupe_key, p_authenticated_at, p_received_at, p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome', accepted.outcome);
end
$function$;
comment on function private.accept_calcom_webhook(uuid, text, jsonb, text, text, timestamptz, timestamptz, uuid) is
  'Worker door for the cal.com webhook route after HMAC verification. Stores the minimized booking projection in app.webhook_inbox and its process event; refuses a connection that is not live. Outcomes: accepted, duplicate, connection_not_found, invalid_request.';

-- One door for webhooks and reconciliation. Relevance is decided before any
-- write: a booking is kept only when it is already ours, or its attendee email
-- belongs to exactly one or more candidates introduced at this connection's
-- Company. Everything else returns `dropped` and writes nothing.
create function private.apply_calcom_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  account app.calcom_accounts%rowtype;
  existing app.calcom_bookings%rowtype;
  uid_value text := p_booking->>'uid';
  previous_value text := nullif(p_booking->>'previousUid', '');
  status_value text := p_booking->>'status';
  start_value timestamptz;
  end_value timestamptz;
  updated_value timestamptz;
  event_type_value bigint;
  emails text[];
  match_count integer;
  matched_candidacy uuid;
  matched_email text;
  booking_id uuid;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_connection_id is null or p_correlation_id is null or pg_catalog.jsonb_typeof(p_booking) <> 'object'
    or uid_value is null or uid_value !~ '^[A-Za-z0-9_-]{1,128}$'
    or (previous_value is not null and previous_value !~ '^[A-Za-z0-9_-]{1,128}$')
    or status_value is null or status_value not in ('accepted', 'pending', 'cancelled', 'rejected')
    or pg_catalog.jsonb_typeof(p_booking->'attendeeEmails') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_booking->'attendeeEmails') > 50 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  begin
    start_value := (p_booking->>'startAt')::timestamptz;
    end_value := (p_booking->>'endAt')::timestamptz;
    updated_value := (p_booking->>'providerUpdatedAt')::timestamptz;
    event_type_value := (p_booking->>'eventTypeId')::bigint;
  exception when others then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end;
  if start_value is null or end_value is null or end_value < start_value then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  select * into account from app.calcom_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or not exists (select 1 from app.provider_connections
    where id = p_connection_id and provider = 'calcom' and status in ('connected', 'degraded')) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_unavailable');
  end if;
  select pg_catalog.array_agg(distinct pg_catalog.lower(pg_catalog.btrim(value)))
  into emails from pg_catalog.jsonb_array_elements_text(p_booking->'attendeeEmails') as value
  where pg_catalog.length(value) between 3 and 254;

  -- The original of a rescheduled booking reports itself cancelled; the row
  -- already follows the new uid, so that report is stale.
  select * into existing from app.calcom_bookings
  where provider_connection_id = p_connection_id and previous_uid = uid_value and booking_uid <> uid_value
  limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;
  select * into existing from app.calcom_bookings
  where provider_connection_id = p_connection_id
    and (booking_uid = uid_value or (previous_value is not null and booking_uid = previous_value))
  order by (booking_uid = uid_value) desc limit 1 for update;
  if existing.id is not null then
    if existing.provider_updated_at is not null and updated_value is not null
      and updated_value < existing.provider_updated_at then
      return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
    end if;
    update app.calcom_bookings set
      booking_uid = uid_value,
      previous_uid = case when booking_uid <> uid_value then booking_uid else previous_uid end,
      event_type_id = coalesce(event_type_value, event_type_id),
      status = status_value, start_at = start_value, end_at = end_value,
      cancelled_at = case when status_value = 'cancelled' then coalesce(cancelled_at, now_value) else null end,
      provider_updated_at = coalesce(updated_value, provider_updated_at),
      updated_at = now_value
    where id = existing.id;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state);
  end if;

  -- Candidates introduced (or later) on this Company's Roles whose email is an
  -- attendee. A Role of another Company never matches.
  select pg_catalog.count(distinct c.id), (pg_catalog.array_agg(distinct c.id))[1],
    (pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text)))[1]
  into match_count, matched_candidacy, matched_email
  from app.candidacies c
  join app.roles r on r.id = c.role_id and r.company_id = account.company_id
  join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
  where c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
    and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]));
  if match_count = 0 then
    return pg_catalog.jsonb_build_object('outcome', 'dropped');
  end if;
  insert into app.calcom_bookings (
    provider_connection_id, company_id, booking_uid, previous_uid, event_type_id, status,
    start_at, end_at, attendee_email, candidacy_id, match_method, match_state,
    provider_updated_at, cancelled_at, correlation_id)
  values (p_connection_id, account.company_id, uid_value, previous_value, event_type_value, status_value,
    start_value, end_value, matched_email,
    case when match_count = 1 then matched_candidacy else null end, 'email',
    case when match_count = 1 then 'matched' else 'ambiguous' end,
    updated_value, case when status_value = 'cancelled' then now_value else null end, p_correlation_id)
  returning id into booking_id;
  return pg_catalog.jsonb_build_object('outcome', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'bookingId', booking_id, 'candidacyId', case when match_count = 1 then matched_candidacy else null end,
    'matchState', case when match_count = 1 then 'matched' else 'ambiguous' end);
end
$function$;
comment on function private.apply_calcom_booking(uuid, jsonb, uuid) is
  'Worker door shared by cal.com webhooks and reconciliation. Keeps a booking only when it is already stored or matches a candidate introduced at the connection''s Company; anything else is dropped with no write. Reschedules move the stored row to the new uid; older updates are ignored. Outcomes: matched, ambiguous, updated, stale, dropped, connection_unavailable, invalid.';

-- Applying, finalizing and redacting happen in one transaction, so a dropped
-- stranger's booking never outlives its processing in the inbox.
create function private.process_calcom_webhook(p_webhook_inbox_id uuid, p_claim_token uuid, p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare inbox app.webhook_inbox%rowtype; applied jsonb; inbox_outcome text;
begin
  select * into inbox from app.webhook_inbox where id = p_webhook_inbox_id and provider = 'calcom' for update;
  if inbox.id is null or inbox.claim_token is distinct from p_claim_token or inbox.status <> 'processing' then
    return pg_catalog.jsonb_build_object('outcome', 'claim_lost');
  end if;
  applied := private.apply_calcom_booking(inbox.provider_connection_id, inbox.payload_json, inbox.correlation_id);
  inbox_outcome := case applied->>'outcome'
    when 'matched' then 'applied' when 'ambiguous' then 'applied' when 'updated' then 'applied'
    when 'stale' then 'informational' when 'dropped' then 'unmatched'
    when 'connection_unavailable' then 'unmatched' else 'unknown_event' end;
  update app.webhook_inbox set status = 'succeeded', outcome_code = inbox_outcome, processed_at = p_now,
    claimed_by = null, claim_token = null, lease_expires_at = null, last_error_code = null,
    payload_json = case when inbox_outcome = 'applied' then payload_json else '{"redacted":true}'::jsonb end,
    payload_redacted_at = case when inbox_outcome = 'applied' then payload_redacted_at else p_now end
  where id = inbox.id;
  return applied || pg_catalog.jsonb_build_object('inboxOutcome', inbox_outcome);
end
$function$;
comment on function private.process_calcom_webhook(uuid, uuid, timestamptz) is
  'Worker door fenced on the inbox claim. Applies one cal.com delivery through apply_calcom_booking, finalizes it, and redacts the stored projection at once unless the booking was kept.';

create function private.claim_calcom_reconcile(p_claim_token uuid, p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare claimed jsonb;
begin
  if p_claim_token is null or p_limit is null or p_limit not between 1 and 50 then
    return '[]'::jsonb;
  end if;
  with due as (
    select a.provider_connection_id from app.calcom_accounts a
    join app.provider_connections c on c.id = a.provider_connection_id
    where c.provider = 'calcom' and c.status in ('connected', 'degraded') and a.work_operation is null
      and a.access_token_envelope is not null
      and (a.reconciled_at is null or a.reconciled_at <= pg_catalog.transaction_timestamp() - interval '50 minutes')
      and (a.reconcile_claimed_at is null or a.reconcile_claimed_at <= pg_catalog.transaction_timestamp() - interval '10 minutes')
    order by a.reconciled_at nulls first, a.provider_connection_id
    limit p_limit for update of a skip locked
  ), updated as (
    update app.calcom_accounts a set reconcile_claim_token = p_claim_token,
      reconcile_claimed_at = pg_catalog.transaction_timestamp()
    from due where a.provider_connection_id = due.provider_connection_id
    returning a.*
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'connectionId', u.provider_connection_id, 'authKind', u.auth_kind,
    'accessTokenEnvelope', u.access_token_envelope, 'refreshTokenEnvelope', u.refresh_token_envelope,
    'accessTokenExpiresAt', u.access_token_expires_at,
    'cursor', coalesce(u.booking_cursor, pg_catalog.transaction_timestamp() - interval '7 days'))
    order by u.provider_connection_id), '[]'::jsonb)
  into claimed from updated u;
  return claimed;
end
$function$;
comment on function private.claim_calcom_reconcile(uuid, integer) is
  'Worker claim of live cal.com connections due for hourly reconciliation, with a ten-minute lease. Returns encrypted envelopes and the booking cursor; a first run reads the last seven days.';

create function private.finish_calcom_reconcile(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text language plpgsql security definer set search_path = '' as $function$
declare account app.calcom_accounts%rowtype; now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.calcom_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.reconcile_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'calcom reconcile error code is invalid';
  end if;
  if p_result->>'outcome' = 'reconciled' then
    if p_result ? 'accessTokenEnvelope' and not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope') then
      raise exception 'calcom reconcile token is malformed';
    end if;
    update app.calcom_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
      reconciled_at = now_value,
      booking_cursor = greatest(booking_cursor, (p_result->>'cursor')::timestamptz),
      access_token_envelope = coalesce(p_result->>'accessTokenEnvelope', access_token_envelope),
      refresh_token_envelope = case when p_result ? 'accessTokenEnvelope'
        and private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else refresh_token_envelope end,
      access_token_expires_at = case when p_result ? 'accessTokenEnvelope'
        then (p_result->>'accessTokenExpiresAt')::timestamptz else access_token_expires_at end,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', last_health_check_at = now_value,
      last_error_code = null, updated_at = now_value
    where id = p_connection_id and status in ('connected', 'degraded');
    return 'settled';
  end if;
  update app.calcom_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
    reconciled_at = now_value, updated_at = now_value
  where provider_connection_id = p_connection_id;
  update app.provider_connections set
    status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
      else 'degraded'::app.connection_status end,
    revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
    last_health_check_at = now_value, last_error_code = coalesce(error_code, 'calcom_reconcile_failed'),
    updated_at = now_value
  where id = p_connection_id and status in ('connected', 'degraded');
  return 'settled';
end
$function$;
comment on function private.finish_calcom_reconcile(uuid, uuid, jsonb) is
  'Worker settlement of one reconciliation, fenced on its claim. Advances the cursor and stores refreshed token envelopes; a rejected credential turns the connection revoked and any other failure degraded.';

create function private.load_calcom_reconcile_claim(p_connection_id uuid, p_claim_token uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'connectionId', a.provider_connection_id, 'authKind', a.auth_kind,
    'accessTokenEnvelope', a.access_token_envelope, 'refreshTokenEnvelope', a.refresh_token_envelope,
    'accessTokenExpiresAt', a.access_token_expires_at,
    'cursor', coalesce(a.booking_cursor, a.reconcile_claimed_at - interval '7 days'))
  from app.calcom_accounts a
  where a.provider_connection_id = p_connection_id and a.reconcile_claim_token = p_claim_token
    and a.access_token_envelope is not null
    and a.reconcile_claimed_at > pg_catalog.statement_timestamp() - interval '10 minutes'
$function$;
comment on function private.load_calcom_reconcile_claim(uuid, uuid) is
  'Worker read of one claimed reconciliation inside the step that uses it, so encrypted envelopes never enter step output. Null once the claim is lost.';

-- The shared inbox claim learns the calcom provider; the body is otherwise
-- unchanged from 20260923010000_slack_channels_and_delivery.sql.
create or replace function private.claim_webhook_deliveries(p_provider text, p_worker_id text, p_batch_size integer,
  p_lease_seconds integer, p_claim_token uuid, p_now timestamptz)
returns table(webhook_inbox_id uuid, provider_connection_id uuid, provider text, event_type text, payload_json jsonb,
  attempt_count integer, correlation_id uuid, received_at timestamptz, provider_workspace_id text)
language plpgsql security definer set search_path = '' as $function$
begin
  if p_provider is null or p_provider not in ('instantly', 'slack', 'calcom') then
    raise exception using errcode = '22023',
      message = 'Webhook claim provider is invalid.';
  end if;
  return query
  with claimable as (
    select inbox.id
    from app.webhook_inbox as inbox
    inner join app.provider_connections as connection
      on connection.id = inbox.provider_connection_id
      and connection.provider = inbox.provider
      and connection.revoked_at is null
    where inbox.provider = p_provider
      and inbox.status in ('pending', 'processing')
      and inbox.next_attempt_at <= p_now
      -- An expired lease is reclaimable. A crashed worker must not hold work
      -- for ever, and this is the only path that re-drives it.
      and (inbox.lease_expires_at is null or inbox.lease_expires_at <= p_now)
    order by inbox.next_attempt_at, inbox.id
    limit greatest(p_batch_size, 0)
    for update skip locked
  ), claimed as (
    update app.webhook_inbox as inbox
    set status = 'processing',
        claimed_by = p_worker_id,
        claim_token = p_claim_token,
        lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds),
        last_attempt_at = p_now,
        attempt_count = inbox.attempt_count + 1
    from claimable
    where inbox.id = claimable.id
    returning inbox.*
  )
  select claimed.id, claimed.provider_connection_id, claimed.provider,
    claimed.event_type, claimed.payload_json, claimed.attempt_count,
    claimed.correlation_id, claimed.received_at,
    nullif(connection.config_json ->> 'workspace_id', '')
  from claimed
  inner join app.provider_connections as connection
    on connection.id = claimed.provider_connection_id
    and connection.provider = claimed.provider
    and connection.revoked_at is null;
end
$function$;

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.load_calcom_webhook_secret(uuid)',
    'private.accept_calcom_webhook(uuid,text,jsonb,text,text,timestamp with time zone,timestamp with time zone,uuid)',
    'private.apply_calcom_booking(uuid,jsonb,uuid)',
    'private.process_calcom_webhook(uuid,uuid,timestamp with time zone)',
    'private.claim_calcom_reconcile(uuid,integer)',
    'private.load_calcom_reconcile_claim(uuid,uuid)',
    'private.finish_calcom_reconcile(uuid,uuid,jsonb)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
    execute pg_catalog.format('grant execute on function %s to provena_worker', f);
  end loop;
end
$grants$;

do $check$
begin
  if pg_catalog.to_regclass('app.calcom_accounts') is null
    or pg_catalog.to_regprocedure('private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamp with time zone,timestamp with time zone,uuid)') is null
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.claim_webhook_deliveries(text,text,integer,integer,uuid,timestamp with time zone)', 'EXECUTE') then
    raise exception 'cal.com booking prerequisites are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261125075609', '20261117030958', null);

reset search_path;
reset role;
commit;
